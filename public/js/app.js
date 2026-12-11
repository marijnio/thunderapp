import {
  apiFetch,
  clearQueue,
  flushQueue,
  getInitialAppVersion,
  getQueuedTrackIds,
  hasNewAppVersion,
  onQueueFlushed,
  onUnauthorized,
  startQueueWorker,
} from './api.js';
import {
  clearCacheAndReload,
  consumePostRefreshNotice,
  stripRefreshParamFromLocation,
} from './cacheRefresh.js';
import { renderAdmin } from './components/admin.js';
import { openAvatarModal, renderAvatar } from './components/avatar.js';
import { renderBpm, stopBpm, updateBpmLiveView } from './components/bpm.js';
import { renderLeaderboard } from './components/leaderboard.js';
import { renderLogin } from './components/login.js';
import { renderMyTracks } from './components/myTracks.js';
import {
  dismissStatusToast,
  dismissUndoToast,
  enqueueScoreBanners,
  showStatusToast,
} from './components/notifications.js';
import {
  renderFloorplan,
  stopFloorplan,
  updateFloorplanMarkers,
} from './components/floorplan.js';
import {
  renderPullToRefreshIndicator,
  setupPullToRefresh,
} from './components/pullToRefresh.js';
import { closeSpotifyPlayer } from './components/spotifyPlayer.js';
import {
  renderTimetable,
  stopTimetableClock,
  updateTimetableView,
} from './components/timetable.js';
import { store } from './state.js';
import { escapeHtml, getTrackPoints } from './utils.js';

const POLL_INTERVAL_MS = 12000;
const ACTIVE_TAB_KEY = 'thunderapp_active_tab';
let pollTimer = null;
let ptrController = null;
let activeRefreshPromise = null;
let activeCacheRefreshPromise = null;
let cacheRefreshFallbackTimer = null;
let lastRenderedSignature = '';
let lastRenderedTab = '';
let lastRenderedAvatarUrl = '';
let lastRenderedDisplayName = '';

function setAppShellMode(enabled) {
  document.documentElement.classList.toggle('has-app-shell', enabled);
  document.body.classList.toggle('has-app-shell', enabled);
}

function saveActiveTab(tab) {
  try {
    sessionStorage.setItem(ACTIVE_TAB_KEY, tab);
  } catch {
    // Ignore storage failures
  }
}

function clearSavedTab() {
  try {
    sessionStorage.removeItem(ACTIVE_TAB_KEY);
  } catch {
    // Ignore storage failures
  }
}

function getRestoredTab(isAdmin) {
  const validTabs = [
    'tracks',
    'leaderboard',
    'timetable',
    'floorplan',
    'bpm',
    ...(isAdmin ? ['admin'] : []),
  ];
  try {
    const saved = sessionStorage.getItem(ACTIVE_TAB_KEY);
    if (saved && validTabs.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage failures
  }
  return 'tracks';
}

function stopPullToRefresh() {
  if (ptrController) {
    ptrController.cleanup();
    ptrController = null;
  }
}

const ICONS = {
  tracks: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  leaderboard: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>`,
  timetable: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><rect x="3" y="4" width="18" height="18"/><path d="M8 2v4M16 2v4M3 10h18M8 14h4M8 18h8"/></svg>`,
  floorplan: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>`,
  bpm: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter"><polyline points="2 12 6 12 9 4 13 20 16 12 22 12"/></svg>`,
  admin: `<svg width="18" height="18" viewBox="-0.5 -0.5 25 25" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  cacheRefresh: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M21 21v-5h-5"/></svg>`,
  logout: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
};

function mergeQueuedOptimisticTracks(serverTracks) {
  const queuedIds = getQueuedTrackIds();
  if (queuedIds.size === 0) return serverTracks;
  return serverTracks.map((t) =>
    queuedIds.has(t.id) && !t.played
      ? { ...t, played: true, playedAt: t.playedAt || new Date().toISOString() }
      : t
  );
}

async function fetchMemes() {
  try {
    const data = await apiFetch('/api/memes');
    store.setState({ memes: data.memes || [] });
    store.saveSnapshot();
  } catch {
    // Keep cached memes when offline
  }
}

async function pollState() {
  if (!store.state.user) return false;
  try {
    const sinceParam =
      store.state.latestEventId !== null
        ? `?since=${encodeURIComponent(store.state.latestEventId)}`
        : '';
    const data = await apiFetch(`/api/state${sinceParam}`);

    const serverTracks = data.myTracks || [];
    const mergedTracks = mergeQueuedOptimisticTracks(serverTracks);
    let queuedCountForMe = 0;
    let queuedPointsForMe = 0;
    mergedTracks.forEach((t, idx) => {
      if (t.played && !(serverTracks[idx]?.played)) {
        queuedCountForMe += 1;
        queuedPointsForMe += getTrackPoints(t);
      }
    });

    const myId = store.state.user.id;
    const leaderboard = (data.leaderboard || []).map((row) =>
      row.id === myId
        ? {
            ...row,
            score: row.score + queuedPointsForMe,
            playedCount: (row.playedCount ?? 0) + queuedCountForMe,
          }
        : row
    );

    const prevLocked = store.state.draftLocked;
    const nextTrackMode =
      data.draftLocked && !prevLocked ? 'rave' : store.state.trackMode;
    const nextUser =
      data.user && store.state.user && data.user.id === store.state.user.id
        ? {
            ...store.state.user,
            displayName: data.user.displayName || data.user.username,
            avatarUrl: data.user.avatarUrl || '',
          }
        : store.state.user;

    store.setState({
      user: nextUser,
      draftLocked: Boolean(data.draftLocked),
      liveMode: Boolean(data.liveMode),
      maxTracks: data.maxTracks || 10,
      eventConfig: data.eventConfig
        ? { ...store.state.eventConfig, ...data.eventConfig }
        : store.state.eventConfig,
      serverTimeOffsetMs:
        new Date(data.serverTime).getTime() - Date.now(),
      leaderboard,
      myTracks: mergedTracks,
      timetableSlots: Array.isArray(data.timetableSlots)
        ? data.timetableSlots
        : store.state.timetableSlots,
      setRatings:
        data.setRatings && typeof data.setRatings === 'object'
          ? data.setRatings
          : store.state.setRatings,
      mapMarkers: Array.isArray(data.mapMarkers)
        ? data.mapMarkers
        : store.state.mapMarkers,
      bpmLogs: Array.isArray(data.bpmLogs)
        ? data.bpmLogs
        : store.state.bpmLogs,
      latestEventId: data.latestEventId ?? store.state.latestEventId,
      trackMode: nextTrackMode,
      lastSyncAt: new Date().toISOString(),
    });
    store.saveSnapshot();

    if (Array.isArray(data.newEvents) && data.newEvents.length > 0) {
      enqueueScoreBanners(data.newEvents);
    }
    return true;
  } catch {
    // Silent retry on next poll interval; store already tracks offline flag
    return false;
  }
}

function syncHeaderRefreshButton(root = document) {
  const refreshBtn = root.querySelector('#header-cache-refresh-btn');
  if (!refreshBtn) return;
  const updateAvailable = hasNewAppVersion();
  refreshBtn.classList.toggle('has-update', updateAvailable);
  const label = updateAvailable
    ? 'Update available — clear cache and reload'
    : 'Clear cache and reload';
  refreshBtn.setAttribute('aria-label', label);
  refreshBtn.setAttribute('title', label);
}

async function performCacheRefresh({
  reason = 'manual',
  showProgressToast = false,
} = {}) {
  if (activeCacheRefreshPromise) return activeCacheRefreshPromise;

  const refreshBtn = document.getElementById('header-cache-refresh-btn');
  if (cacheRefreshFallbackTimer) {
    clearTimeout(cacheRefreshFallbackTimer);
    cacheRefreshFallbackTimer = null;
  }

  refreshBtn?.classList.add('spinning');
  if (refreshBtn) refreshBtn.disabled = true;

  if (showProgressToast) {
    showStatusToast('CLEARING CACHE & RELOADING...', {
      variant: 'info',
      durationMs: 0,
    });
  }

  const runPromise = (async () => {
    let result;
    try {
      result = await clearCacheAndReload({
        flushQueue,
        clearSnapshot: () => store.clearSnapshot(),
        saveActiveTab,
        activeTab: store.state.activeTab,
        previousVersion: getInitialAppVersion(),
        reason,
      });
    } catch {
      result = { ok: false, reloading: false, error: 'server_error' };
    }

    if (result?.reloading) {
      cacheRefreshFallbackTimer = setTimeout(() => {
        cacheRefreshFallbackTimer = null;
        const btn = document.getElementById('header-cache-refresh-btn');
        btn?.classList.remove('spinning');
        if (btn) btn.disabled = false;
        activeCacheRefreshPromise = null;
        if (showProgressToast) {
          dismissStatusToast();
        }
      }, 8000);
      return result;
    }

    const btn = document.getElementById('header-cache-refresh-btn');
    btn?.classList.remove('spinning');
    if (btn) btn.disabled = false;
    activeCacheRefreshPromise = null;

    if (showProgressToast) {
      showStatusToast(
        result?.error === 'offline'
          ? "OFFLINE — CAN'T CLEAR CACHE"
          : 'REFRESH FAILED — TRY AGAIN',
        { variant: 'error', durationMs: 3200 }
      );
    }

    return result;
  })();

  activeCacheRefreshPromise = runPromise;
  return runPromise;
}

async function refreshAppData({ allowReload = true } = {}) {
  if (activeRefreshPromise) return activeRefreshPromise;

  activeRefreshPromise = (async () => {
    try {
      await flushQueue();
      const [stateOk] = await Promise.all([pollState(), fetchMemes()]);

      if (
        stateOk &&
        allowReload &&
        hasNewAppVersion() &&
        !document.querySelector('.undo-toast')
      ) {
        const reloadResult = await performCacheRefresh({
          reason: 'update',
          showProgressToast: false,
        });
        if (reloadResult?.reloading) {
          return { ok: true, reloading: true };
        }
      }

      if (stateOk) {
        if (
          store.state.activeTab === 'timetable' ||
          store.state.activeTab === 'admin'
        ) {
          await renderCurrentTab();
        } else if (store.state.activeTab === 'floorplan') {
          updateFloorplanMarkers();
        } else if (store.state.activeTab === 'bpm') {
          updateBpmLiveView();
        }
      }

      return { ok: Boolean(stateOk), reloading: false };
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && !ptrController?.isActive()) {
      pollState();
    }
  }, POLL_INTERVAL_MS);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function renderShell(state) {
  const app = document.getElementById('app');
  if (!app) return;

  if (!state.user) {
    stopPullToRefresh();
    setAppShellMode(false);
    lastRenderedTab = '';
    if (lastRenderedSignature !== 'login' || !app.querySelector('#login-form')) {
      lastRenderedSignature = 'login';
      renderLogin(app, {
        onLoginSuccess: async (user) => {
          await bootstrapSession(user);
        },
      });
    }
    return;
  }

  setAppShellMode(true);

  const isAdmin = state.user.role === 'admin';
  const tabs = [
    { id: 'tracks', label: 'MY TRACKS', icon: ICONS.tracks },
    { id: 'leaderboard', label: 'BOARD', icon: ICONS.leaderboard },
    { id: 'timetable', label: 'LINEUP', icon: ICONS.timetable },
    { id: 'floorplan', label: 'MAP', icon: ICONS.floorplan },
    { id: 'bpm', label: 'BPM', icon: ICONS.bpm },
  ];

  const myScore = state.myTracks
    .filter((t) => t.played)
    .reduce((sum, t) => sum + getTrackPoints(t), 0);
  const shellSignature = JSON.stringify({
    userId: state.user.id,
    role: state.user.role,
  });

  if (shellSignature !== lastRenderedSignature || !app.querySelector('#main-content')) {
    stopPullToRefresh();
    const displayName = state.user.displayName || state.user.username;
    lastRenderedSignature = shellSignature;
    lastRenderedTab = state.activeTab;
    lastRenderedAvatarUrl = state.user.avatarUrl || '';
    lastRenderedDisplayName = displayName;
    app.innerHTML = `
      <div class="app-shell">
        <header class="top-header">
          <div class="top-header-inner">
            <div class="header-left">
              <button id="header-profile-btn" type="button" class="user-pill user-pill--btn" title="Edit profile" aria-label="Edit profile">
                <span id="header-user-avatar">${renderAvatar({
                  username: displayName,
                  avatarUrl: state.user.avatarUrl || '',
                  size: 24,
                  isMe: true,
                })}</span>
                <span id="header-user-name" style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(displayName)}</span>
                <span id="header-score-pill" class="user-pill-score">${myScore} PTS</span>
              </button>
            </div>
            <div class="header-center">
              <img src="/img/td-logo.png" alt="Thunderapp" class="header-logo" />
            </div>
            <div class="header-right">
              ${
                isAdmin
                  ? `
                <button
                  id="header-admin-btn"
                  type="button"
                  class="icon-circle-btn icon-circle-btn--admin ${state.activeTab === 'admin' ? 'active' : ''}"
                  data-tab="admin"
                  aria-label="Admin panel"
                  title="Admin panel"
                  aria-current="${state.activeTab === 'admin' ? 'page' : 'false'}"
                >
                  ${ICONS.admin}
                </button>
              `
                  : ''
              }
              <button id="header-cache-refresh-btn" type="button" class="icon-circle-btn icon-circle-btn--refresh ${hasNewAppVersion() ? 'has-update' : ''}" aria-label="${hasNewAppVersion() ? 'Update available — clear cache and reload' : 'Clear cache and reload'}" title="${hasNewAppVersion() ? 'Update available — clear cache and reload' : 'Clear cache and reload'}">
                ${ICONS.cacheRefresh}
              </button>
              <button id="header-logout-btn" type="button" class="icon-circle-btn" aria-label="Log out" title="Log out">
                ${ICONS.logout}
              </button>
            </div>
          </div>
        </header>

        <div id="main-scroll" class="main-scroll">
          ${renderPullToRefreshIndicator()}
          <main id="main-content" class="main-content"></main>
        </div>

        <nav class="bottom-nav" aria-label="Primary navigation">
          <div class="bottom-nav-inner">
            ${tabs
              .map(
                (tab) => `
              <button
                type="button"
                class="nav-item ${state.activeTab === tab.id ? 'active' : ''}"
                data-tab="${tab.id}"
                aria-current="${state.activeTab === tab.id ? 'page' : 'false'}"
              >
                <span class="nav-icon-pill">${tab.icon}</span>
                <span class="nav-label">${tab.label}</span>
              </button>
            `
              )
              .join('')}
          </div>
        </nav>
      </div>
    `;

    window.scrollTo(0, 0);

    ptrController = setupPullToRefresh({
      scrollEl: app.querySelector('#main-scroll'),
      contentEl: app.querySelector('#main-content'),
      indicatorEl: app.querySelector('#ptr-indicator'),
      triggerEls: [app.querySelector('.top-header')],
      onRefresh: () => refreshAppData({ allowReload: true }),
    });

    app.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.tab;
        if (nextTab === store.state.activeTab) return;
        stopTimetableClock();
        stopFloorplan();
        stopBpm();
        saveActiveTab(nextTab);
        store.setState({ activeTab: nextTab });
      });
    });

    app.querySelector('#header-profile-btn')?.addEventListener('click', () => {
      openAvatarModal({
        onUpdated: () => {
          pollState();
        },
      });
    });

    app
      .querySelector('#header-cache-refresh-btn')
      ?.addEventListener('click', () => {
        performCacheRefresh({ reason: 'manual', showProgressToast: true });
      });

    app.querySelector('#header-logout-btn')?.addEventListener('click', async () => {
      stopPolling();
      stopPullToRefresh();
      stopTimetableClock();
      stopFloorplan();
      stopBpm();
      closeSpotifyPlayer();
      dismissUndoToast();
      dismissStatusToast();
      clearQueue();
      clearSavedTab();
      try {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      } catch {
        // Clear local state regardless
      }
      store.reset();
    });

    renderCurrentTab();
    return;
  }

  // Update header score pill & avatar without rebuilding the entire shell
  const scorePill = app.querySelector('#header-score-pill');
  if (scorePill) {
    scorePill.textContent = `${myScore} PTS`;
  }

  const nextAvatarUrl = state.user.avatarUrl || '';
  const nextDisplayName = state.user.displayName || state.user.username;
  if (
    nextAvatarUrl !== lastRenderedAvatarUrl ||
    nextDisplayName !== lastRenderedDisplayName
  ) {
    lastRenderedAvatarUrl = nextAvatarUrl;
    lastRenderedDisplayName = nextDisplayName;
    const avatarWrap = app.querySelector('#header-user-avatar');
    if (avatarWrap) {
      avatarWrap.innerHTML = renderAvatar({
        username: nextDisplayName,
        avatarUrl: nextAvatarUrl,
        size: 24,
        isMe: true,
      });
    }
    const nameWrap = app.querySelector('#header-user-name');
    if (nameWrap) {
      nameWrap.textContent = nextDisplayName;
    }
  }

  syncHeaderRefreshButton(app);

  if (state.activeTab !== lastRenderedTab) {
    lastRenderedTab = state.activeTab;
    app.querySelectorAll('[data-tab]').forEach((btn) => {
      const isActive = btn.dataset.tab === state.activeTab;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-current', isActive ? 'page' : 'false');
    });
    const mainScroll = app.querySelector('#main-scroll');
    if (mainScroll) {
      mainScroll.scrollTop = 0;
    }
    renderCurrentTab();
    return;
  }

  // Only live-reactive tabs auto-re-render on state polls so active forms/sliders stay intact
  if (state.activeTab === 'tracks' || state.activeTab === 'leaderboard') {
    renderCurrentTab();
  } else if (state.activeTab === 'floorplan') {
    updateFloorplanMarkers();
  } else if (state.activeTab === 'bpm') {
    updateBpmLiveView();
  } else if (state.activeTab === 'timetable') {
    updateTimetableView();
  }
}

function renderCurrentTab() {
  const main = document.getElementById('main-content');
  if (!main) return undefined;
  const tab = store.state.activeTab;

  if (tab === 'tracks') {
    renderMyTracks(main, { refreshState: pollState });
  } else if (tab === 'leaderboard') {
    renderLeaderboard(main);
  } else if (tab === 'timetable') {
    return renderTimetable(main);
  } else if (tab === 'floorplan') {
    renderFloorplan(main, {
      onOpenAvatar: () =>
        openAvatarModal({
          onUpdated: () => {
            pollState();
          },
        }),
    });
  } else if (tab === 'bpm') {
    return renderBpm(main);
  } else if (tab === 'admin' && store.state.user?.role === 'admin') {
    return renderAdmin(main, { refreshState: pollState });
  }
  return undefined;
}

async function bootstrapSession(user) {
  store.loadSnapshot(user.id);
  const restoredTab = getRestoredTab(user.role === 'admin');
  saveActiveTab(restoredTab);
  store.setState({ user, activeTab: restoredTab });
  await Promise.all([pollState(), fetchMemes()]);
  await flushQueue();
  startPolling();
}

async function init() {
  stripRefreshParamFromLocation();

  const postRefresh = consumePostRefreshNotice({
    currentVersion: getInitialAppVersion(),
  });
  if (postRefresh) {
    showStatusToast(
      postRefresh.updated
        ? 'APP UPDATED TO LATEST VERSION'
        : 'CACHE CLEARED — UP TO DATE',
      { variant: 'success', durationMs: 2800 }
    );
  }

  startQueueWorker();

  onUnauthorized(() => {
    stopPolling();
    stopPullToRefresh();
    stopTimetableClock();
    stopFloorplan();
    stopBpm();
    closeSpotifyPlayer();
    dismissUndoToast();
    dismissStatusToast();
    clearSavedTab();
    store.reset();
  });

  onQueueFlushed(() => {
    pollState();
  });

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      store.state.user &&
      !ptrController?.isActive()
    ) {
      pollState();
    }
  });

  store.subscribe(renderShell);

  try {
    const me = await apiFetch('/api/auth/me');
    await bootstrapSession(me.user);
  } catch {
    renderShell(store.state);
  }
}

init();
