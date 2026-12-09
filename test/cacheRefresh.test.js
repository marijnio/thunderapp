import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getInitialAppVersion,
  getLatestAppVersion,
  hasNewAppVersion,
  readDocumentAppVersion,
  recordServerAppVersion,
  resetAppVersionTracking,
} from '../public/js/api.js';
import {
  buildCacheBustedUrl,
  clearBrowserCaches,
  clearCacheAndReload,
  consumePostRefreshNotice,
  markPostRefreshNotice,
  POST_REFRESH_MAX_AGE_MS,
  POST_REFRESH_STORAGE_KEY,
  REFRESH_PARAM,
  stripRefreshParamFromLocation,
} from '../public/js/cacheRefresh.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    has(key) {
      return map.has(key);
    },
  };
}

test('buildCacheBustedUrl adds or replaces _r while preserving query params and hash', () => {
  const first = buildCacheBustedUrl('https://thunderapp.marijn.site/?tab=board#top', {
    timestamp: 123456,
    version: 'abc123',
  });
  assert.equal(
    first,
    `https://thunderapp.marijn.site/?tab=board&${REFRESH_PARAM}=abc123-123456#top`
  );

  const replaced = buildCacheBustedUrl(first, {
    timestamp: 789000,
    version: '',
  });
  assert.equal(
    replaced,
    `https://thunderapp.marijn.site/?tab=board&${REFRESH_PARAM}=789000#top`
  );
});

test('stripRefreshParamFromLocation removes _r via replaceState and preserves other params and hash', () => {
  const replaceCalls = [];
  const hist = {
    replaceState(state, title, url) {
      replaceCalls.push({ state, title, url });
    },
  };

  assert.equal(
    stripRefreshParamFromLocation({
      loc: { href: `https://example.com/app?foo=bar&${REFRESH_PARAM}=v2-100#sec` },
      hist,
    }),
    true
  );
  assert.deepEqual(replaceCalls, [
    { state: null, title: '', url: '/app?foo=bar#sec' },
  ]);

  assert.equal(
    stripRefreshParamFromLocation({
      loc: { href: 'https://example.com/?foo=bar#sec' },
      hist,
    }),
    false
  );
  assert.equal(replaceCalls.length, 1);
});

test('markPostRefreshNotice and consumePostRefreshNotice track version changes, consume once, and expire stale notices', () => {
  const storage = createMemoryStorage();
  let fakeNow = 10_000;
  const now = () => fakeNow;

  markPostRefreshNotice({
    previousVersion: 'v1',
    reason: 'manual',
    storage,
    now,
  });
  assert.equal(storage.has(POST_REFRESH_STORAGE_KEY), true);

  const updated = consumePostRefreshNotice({
    currentVersion: 'v2',
    storage,
    now,
  });
  assert.deepEqual(updated, {
    updated: true,
    previousVersion: 'v1',
    currentVersion: 'v2',
    reason: 'manual',
  });
  assert.equal(storage.has(POST_REFRESH_STORAGE_KEY), false);
  assert.equal(
    consumePostRefreshNotice({ currentVersion: 'v2', storage, now }),
    null
  );

  markPostRefreshNotice({
    previousVersion: 'v2',
    reason: 'manual',
    storage,
    now,
  });
  const same = consumePostRefreshNotice({
    currentVersion: 'v2',
    storage,
    now,
  });
  assert.deepEqual(same, {
    updated: false,
    previousVersion: 'v2',
    currentVersion: 'v2',
    reason: 'manual',
  });

  markPostRefreshNotice({
    previousVersion: 'v1',
    reason: 'update',
    storage,
    now,
  });
  fakeNow += POST_REFRESH_MAX_AGE_MS + 1;
  assert.equal(
    consumePostRefreshNotice({ currentVersion: 'v2', storage, now }),
    null
  );
});

test('clearBrowserCaches deletes all CacheStorage keys, unregisters service workers, and tolerates errors/missing APIs', async () => {
  const deletedKeys = [];
  const unregistered = [];

  await clearBrowserCaches({
    cachesApi: {
      async keys() {
        return ['v1-assets', 'v1-pages'];
      },
      async delete(key) {
        deletedKeys.push(key);
        if (key === 'v1-pages') throw new Error('delete failed');
        return true;
      },
    },
    nav: {
      serviceWorker: {
        async getRegistrations() {
          return [
            {
              async unregister() {
                unregistered.push('sw-1');
                return true;
              },
            },
            {
              async unregister() {
                unregistered.push('sw-2');
                throw new Error('unregister failed');
              },
            },
          ];
        },
      },
    },
  });

  assert.deepEqual(deletedKeys, ['v1-assets', 'v1-pages']);
  assert.deepEqual(unregistered, ['sw-1', 'sw-2']);

  // Missing APIs or throwing getters do not throw
  await clearBrowserCaches({ cachesApi: null, nav: null });
  await clearBrowserCaches({
    cachesApi: {
      async keys() {
        throw new Error('boom');
      },
      async delete() {},
    },
    nav: {
      serviceWorker: {
        async getRegistrations() {
          throw new Error('boom');
        },
      },
    },
  });
});

test('clearCacheAndReload handles online success, offline error, and server error safely', async () => {
  const storage = createMemoryStorage();
  const events = [];
  const loc = {
    href: 'https://thunderapp.marijn.site/?tab=tracks',
    replace(url) {
      events.push(`replace:${url}`);
    },
  };

  const deletedCaches = [];
  const unregisteredSws = [];
  const fetchCalls = [];

  const resultOk = await clearCacheAndReload({
    flushQueue: async () => {
      events.push('flushQueue');
    },
    clearSnapshot: () => {
      events.push('clearSnapshot');
    },
    saveActiveTab: (tab) => {
      events.push(`saveActiveTab:${tab}`);
    },
    activeTab: 'leaderboard',
    previousVersion: 'v1',
    reason: 'manual',
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      events.push('fetch');
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-app-version': 'v2' }),
        async json() {
          return { ok: true, appVersion: 'v2' };
        },
      };
    },
    cachesApi: {
      async keys() {
        return ['cache-a'];
      },
      async delete(key) {
        deletedCaches.push(key);
        events.push(`cacheDelete:${key}`);
        return true;
      },
    },
    nav: {
      serviceWorker: {
        async getRegistrations() {
          return [
            {
              async unregister() {
                unregisteredSws.push('sw');
                events.push('swUnregister');
                return true;
              },
            },
          ];
        },
      },
    },
    loc,
    storage,
    now: () => 555000,
  });

  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/cache/clear');
  assert.equal(fetchCalls[0].init.method, 'POST');
  assert.equal(fetchCalls[0].init.credentials, 'same-origin');
  assert.equal(fetchCalls[0].init.cache, 'no-store');
  assert.deepEqual(deletedCaches, ['cache-a']);
  assert.deepEqual(unregisteredSws, ['sw']);
  assert.equal(resultOk.ok, true);
  assert.equal(resultOk.reloading, true);
  assert.equal(resultOk.serverVersion, 'v2');
  assert.equal(
    resultOk.url,
    `https://thunderapp.marijn.site/?tab=tracks&${REFRESH_PARAM}=v2-555000`
  );
  assert.deepEqual(events, [
    'flushQueue',
    'fetch',
    'saveActiveTab:leaderboard',
    'clearSnapshot',
    'cacheDelete:cache-a',
    'swUnregister',
    `replace:https://thunderapp.marijn.site/?tab=tracks&${REFRESH_PARAM}=v2-555000`,
  ]);
  assert.deepEqual(
    consumePostRefreshNotice({ currentVersion: 'v2', storage, now: () => 555100 }),
    {
      updated: true,
      previousVersion: 'v1',
      currentVersion: 'v2',
      reason: 'manual',
    }
  );

  // Offline path: must not clear snapshot, caches, or navigate
  let offlineSnapshotCleared = false;
  let offlineCachesChecked = false;
  let offlineNavigated = false;
  const offlineRes = await clearCacheAndReload({
    flushQueue: async () => {},
    clearSnapshot: () => {
      offlineSnapshotCleared = true;
    },
    saveActiveTab: () => {},
    activeTab: 'tracks',
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
    cachesApi: {
      async keys() {
        offlineCachesChecked = true;
        return [];
      },
      async delete() {},
    },
    loc: {
      href: 'https://thunderapp.marijn.site/',
      replace() {
        offlineNavigated = true;
      },
    },
    storage,
  });
  assert.deepEqual(offlineRes, {
    ok: false,
    reloading: false,
    error: 'offline',
  });
  assert.equal(offlineSnapshotCleared, false);
  assert.equal(offlineCachesChecked, false);
  assert.equal(offlineNavigated, false);

  // Server error path (HTTP 502): must not clear snapshot or navigate
  let errorSnapshotCleared = false;
  let errorNavigated = false;
  const serverErrRes = await clearCacheAndReload({
    flushQueue: async () => {},
    clearSnapshot: () => {
      errorSnapshotCleared = true;
    },
    saveActiveTab: () => {},
    activeTab: 'tracks',
    fetchImpl: async () => ({
      ok: false,
      status: 502,
      headers: new Headers(),
    }),
    loc: {
      href: 'https://thunderapp.marijn.site/',
      replace() {
        errorNavigated = true;
      },
    },
    storage,
  });
  assert.deepEqual(serverErrRes, {
    ok: false,
    reloading: false,
    error: 'server_error',
  });
  assert.equal(errorSnapshotCleared, false);
  assert.equal(errorNavigated, false);
});

test('api.js version tracking detects stale cached HTML on first server response and supports legacy fallback', () => {
  const mockDoc = {
    querySelector(selector) {
      if (selector !== 'meta[name="app-version"]') return null;
      return {
        getAttribute(attr) {
          return attr === 'content' ? ' v1 ' : null;
        },
      };
    },
  };

  assert.equal(readDocumentAppVersion(mockDoc), 'v1');
  assert.equal(readDocumentAppVersion({ querySelector: () => null }), null);

  resetAppVersionTracking(readDocumentAppVersion(mockDoc));
  assert.equal(getInitialAppVersion(), 'v1');
  assert.equal(getLatestAppVersion(), 'v1');
  assert.equal(hasNewAppVersion(), false);

  // Matching version does not trigger update
  recordServerAppVersion('v1');
  assert.equal(hasNewAppVersion(), false);

  // First response from newer backend triggers immediate update detection
  recordServerAppVersion('v2');
  assert.equal(getInitialAppVersion(), 'v1');
  assert.equal(getLatestAppVersion(), 'v2');
  assert.equal(hasNewAppVersion(), true);

  // Legacy fallback when meta tag is missing
  resetAppVersionTracking(null);
  assert.equal(getInitialAppVersion(), null);
  assert.equal(hasNewAppVersion(), false);
  recordServerAppVersion('v2');
  assert.equal(getInitialAppVersion(), 'v2');
  assert.equal(hasNewAppVersion(), false);
  recordServerAppVersion('v3');
  assert.equal(hasNewAppVersion(), true);

  // Clean module state
  resetAppVersionTracking(null);
});
