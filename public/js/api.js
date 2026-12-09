import { store } from './state.js';

const QUEUE_KEY = 'thunderapp_offline_queue_v1';

let unauthorizedHandler = null;
let flushSuccessHandler = null;
let isFlushing = false;
let flushTimer = null;

export function readDocumentAppVersion(
  doc = typeof document !== 'undefined' ? document : null
) {
  const raw = doc
    ?.querySelector?.('meta[name="app-version"]')
    ?.getAttribute?.('content');
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed || null;
}

let initialAppVersion = readDocumentAppVersion();
let latestAppVersion = initialAppVersion;

export function getInitialAppVersion() {
  return initialAppVersion;
}

export function getLatestAppVersion() {
  return latestAppVersion;
}

export function recordServerAppVersion(serverVersion) {
  if (!serverVersion) return;
  if (!initialAppVersion) {
    initialAppVersion = serverVersion;
  }
  latestAppVersion = serverVersion;
}

export function resetAppVersionTracking(
  initialVersion = readDocumentAppVersion()
) {
  initialAppVersion = initialVersion || null;
  latestAppVersion = initialAppVersion;
}

export function hasNewAppVersion() {
  return Boolean(
    initialAppVersion &&
      latestAppVersion &&
      latestAppVersion !== initialAppVersion
  );
}

export function onUnauthorized(handler) {
  unauthorizedHandler = handler;
}

export function onQueueFlushed(handler) {
  flushSuccessHandler = handler;
}

export async function apiFetch(url, options = {}) {
  const isBinaryBody =
    options.body instanceof Blob ||
    options.body instanceof ArrayBuffer ||
    ArrayBuffer.isView(options.body);

  const fetchOptions = {
    ...options,
    credentials: 'same-origin',
    headers: {
      ...(isBinaryBody ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {}),
    },
  };

  if (
    fetchOptions.body &&
    !isBinaryBody &&
    typeof fetchOptions.body !== 'string'
  ) {
    fetchOptions.body = JSON.stringify(fetchOptions.body);
  }

  let response;
  try {
    response = await fetch(url, fetchOptions);
  } catch (err) {
    store.setState({ isOffline: true });
    const networkErr = new Error('Network unavailable');
    networkErr.isNetwork = true;
    throw networkErr;
  }

  recordServerAppVersion(response.headers?.get?.('x-app-version'));

  store.setState({ isOffline: false });

  if (response.status === 401 && url !== '/api/auth/login') {
    if (unauthorizedHandler) unauthorizedHandler();
    const authErr = new Error('Session expired');
    authErr.status = 401;
    throw authErr;
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : null;

  if (!response.ok) {
    const err = new Error(data?.error || `Request failed (${response.status})`);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

export function getQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQueue(items) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage failures
  }
  store.setState({ pendingQueueCount: items.length });
}

export function initQueueCount() {
  store.setState({ pendingQueueCount: getQueue().length });
}

export function enqueuePlayed(trackId, clientEventId, playedAt, delayMs = 5000) {
  const queue = getQueue();
  queue.push({
    trackId,
    clientEventId,
    playedAt,
    syncAfter: Date.now() + delayMs,
    attempts: 0,
    nextAttemptAt: Date.now() + delayMs,
  });
  saveQueue(queue);
}

export function cancelQueuedPlayed(clientEventId) {
  const queue = getQueue();
  const next = queue.filter((item) => item.clientEventId !== clientEventId);
  saveQueue(next);
}

export function clearQueue() {
  saveQueue([]);
}

export function getQueuedTrackIds() {
  return new Set(getQueue().map((item) => item.trackId));
}

export async function flushQueue() {
  if (isFlushing) return;
  const queue = getQueue();
  if (queue.length === 0) return;

  const now = Date.now();
  const ready = queue.some((item) => now >= item.syncAfter && now >= item.nextAttemptAt);
  if (!ready) return;

  isFlushing = true;
  let changed = false;
  let syncedAny = false;
  let discardedAny = false;

  try {
    const remaining = [];
    for (const item of getQueue()) {
      const currentNow = Date.now();
      if (currentNow < item.syncAfter || currentNow < item.nextAttemptAt) {
        remaining.push(item);
        continue;
      }

      try {
        await apiFetch(`/api/tracks/${item.trackId}/played`, {
          method: 'POST',
          body: {
            clientEventId: item.clientEventId,
            playedAt: item.playedAt,
          },
        });
        changed = true;
        syncedAny = true;
      } catch (err) {
        if (err.status && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          // Terminal client error (e.g., deleted track or live mode locked) — discard
          changed = true;
          discardedAny = true;
        } else {
          const attempts = (item.attempts || 0) + 1;
          const backoffMs = Math.min(60000, 3000 * Math.pow(2, Math.min(attempts, 4)));
          remaining.push({
            ...item,
            attempts,
            nextAttemptAt: Date.now() + backoffMs,
          });
          changed = true;
        }
      }
    }

    if (changed) {
      saveQueue(remaining);
    }
    if ((syncedAny || discardedAny) && flushSuccessHandler) {
      flushSuccessHandler();
    }
  } finally {
    isFlushing = false;
  }
}

export function startQueueWorker() {
  initQueueCount();
  if (flushTimer) clearInterval(flushTimer);
  flushTimer = setInterval(() => {
    flushQueue();
  }, 2000);

  window.addEventListener('online', () => {
    store.setState({ isOffline: false });
    flushQueue();
  });
  window.addEventListener('offline', () => {
    store.setState({ isOffline: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      flushQueue();
    }
  });
}
