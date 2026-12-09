export const REFRESH_PARAM = '_r';
export const POST_REFRESH_STORAGE_KEY = 'thunderapp_post_cache_refresh_v1';
export const POST_REFRESH_MAX_AGE_MS = 60000;

export function buildCacheBustedUrl(
  currentHref,
  { timestamp = Date.now(), version = '' } = {}
) {
  const url = new URL(currentHref);
  url.searchParams.set(
    REFRESH_PARAM,
    version ? `${version}-${timestamp}` : String(timestamp)
  );
  return url.toString();
}

export function stripRefreshParamFromLocation({
  loc = typeof window !== 'undefined' ? window.location : null,
  hist = typeof window !== 'undefined' ? window.history : null,
} = {}) {
  if (!loc?.href || typeof hist?.replaceState !== 'function') return false;
  try {
    const url = new URL(loc.href);
    if (!url.searchParams.has(REFRESH_PARAM)) return false;
    url.searchParams.delete(REFRESH_PARAM);
    hist.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    return true;
  } catch {
    return false;
  }
}

export function markPostRefreshNotice({
  previousVersion = null,
  reason = 'manual',
  storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  now = Date.now,
} = {}) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    storage.setItem(
      POST_REFRESH_STORAGE_KEY,
      JSON.stringify({
        previousVersion: previousVersion || null,
        reason,
        at: now(),
      })
    );
  } catch {
    // Ignore storage failures
  }
}

export function consumePostRefreshNotice({
  currentVersion = null,
  storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  now = Date.now,
} = {}) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(POST_REFRESH_STORAGE_KEY);
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(POST_REFRESH_STORAGE_KEY);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Number.isFinite(parsed.at)) {
      return null;
    }
    if (now() - parsed.at > POST_REFRESH_MAX_AGE_MS) {
      return null;
    }
    const previousVersion = parsed.previousVersion || null;
    const resolvedCurrent = currentVersion || null;
    return {
      updated: Boolean(
        previousVersion &&
          resolvedCurrent &&
          previousVersion !== resolvedCurrent
      ),
      previousVersion,
      currentVersion: resolvedCurrent,
      reason: parsed.reason || 'manual',
    };
  } catch {
    return null;
  }
}

export async function clearBrowserCaches({
  cachesApi = typeof caches !== 'undefined' ? caches : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  if (
    cachesApi &&
    typeof cachesApi.keys === 'function' &&
    typeof cachesApi.delete === 'function'
  ) {
    try {
      const keys = await cachesApi.keys();
      if (Array.isArray(keys) && keys.length > 0) {
        await Promise.allSettled(keys.map((key) => cachesApi.delete(key)));
      }
    } catch {
      // Ignore CacheStorage errors
    }
  }

  if (
    nav?.serviceWorker &&
    typeof nav.serviceWorker.getRegistrations === 'function'
  ) {
    try {
      const registrations = await nav.serviceWorker.getRegistrations();
      if (Array.isArray(registrations) && registrations.length > 0) {
        await Promise.allSettled(registrations.map((reg) => reg.unregister()));
      }
    } catch {
      // Ignore ServiceWorker unregistration errors
    }
  }
}

export async function clearCacheAndReload({
  flushQueue,
  clearSnapshot,
  saveActiveTab,
  activeTab,
  previousVersion = null,
  reason = 'manual',
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  cachesApi = typeof caches !== 'undefined' ? caches : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  loc = typeof window !== 'undefined' ? window.location : null,
  storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  now = Date.now,
  timeoutMs = 8000,
} = {}) {
  try {
    await flushQueue?.();
  } catch {
    // Best-effort queue flush; offline queue in localStorage remains untouched
  }

  if (typeof fetchImpl !== 'function') {
    return { ok: false, reloading: false, error: 'offline' };
  }

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timeoutId = null;
  if (controller && timeoutMs > 0) {
    timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  }

  let res;
  try {
    res = await fetchImpl('/api/cache/clear', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch {
    return { ok: false, reloading: false, error: 'offline' };
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }

  if (!res || !res.ok) {
    return { ok: false, reloading: false, error: 'server_error' };
  }

  let serverVersion = res.headers?.get?.('x-app-version') || '';
  if (!serverVersion && typeof res.json === 'function') {
    try {
      const data = await res.json();
      if (data?.appVersion) {
        serverVersion = String(data.appVersion);
      }
    } catch {
      // Ignore JSON parse failures
    }
  }

  saveActiveTab?.(activeTab);
  markPostRefreshNotice({
    previousVersion,
    reason,
    storage,
    now,
  });
  clearSnapshot?.();

  await clearBrowserCaches({ cachesApi, nav });

  const targetUrl = buildCacheBustedUrl(loc?.href || '/', {
    timestamp: now(),
    version: serverVersion || '',
  });
  if (typeof loc?.replace === 'function') {
    loc.replace(targetUrl);
  } else if (loc && 'href' in loc) {
    loc.href = targetUrl;
  }

  return {
    ok: true,
    reloading: true,
    url: targetUrl,
    serverVersion: serverVersion || null,
  };
}
