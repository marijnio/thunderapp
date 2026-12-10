import { apiFetch } from '../api.js';
import { computeBpmStats, createTapSession, recordTap } from '../bpmCalc.js';
import { resolvePartyTime } from '../partyTime.js';
import { store } from '../state.js';
import { escapeHtml, formatRelativeTime } from '../utils.js';
import { renderAvatar } from './avatar.js';
import { showStatusToast } from './notifications.js';

let tapSession = createTapSession();
let activeContainer = null;
let activeLiveUpdater = null;
let clockTimer = null;
let keyHandler = null;
let pulseTimer = null;
let isSubmitting = false;

function getSlots() {
  return Array.isArray(store.state.timetableSlots) &&
    store.state.timetableSlots.length > 0
    ? store.state.timetableSlots
    : store.state.timetable?.slots || [];
}

function getPartyContext() {
  const eventConfig = store.state.eventConfig || {};
  return resolvePartyTime({
    eventDate: eventConfig.eventDate,
    eventTimezone: eventConfig.eventTimezone || 'Europe/Amsterdam',
    partyTimeOverrideMin: eventConfig.partyTimeOverrideMin ?? null,
    nowMs: Date.now() + (store.state.serverTimeOffsetMs || 0),
    slots: getSlots(),
  });
}

function buildContextCardHtml(ctx) {
  let statusBadge = `<span class="badge badge-dark">${escapeHtml(ctx.artistName)}</span>`;
  if (ctx.isOverride) {
    statusBadge = `<span class="badge badge-yellow">TEST TIME</span>`;
  } else if (ctx.currentSlot) {
    statusBadge = `<span class="badge badge-yellow">LIVE NOW</span>`;
  }

  const artistLabel = ctx.isShow ? '??? · MYSTERY SHOW' : ctx.artistName;

  let subText = 'No event date set — logging with local clock';
  if (ctx.currentSlot) {
    subText = `${escapeHtml(ctx.slotStartTime)} — ${escapeHtml(ctx.slotEndTime)} · ORDER`;
  } else if (ctx.mode === 'live') {
    subText = 'Between sets — logs still count toward changeover';
  } else if (ctx.mode === 'before') {
    subText = 'Before doors open — admin can simulate party time in Admin';
  } else if (ctx.mode === 'after') {
    subText = 'After 07:00 — event hours complete';
  }

  return `
    <div class="bpm-context-top">
      <div class="bpm-context-badges">
        ${statusBadge}
        ${ctx.isShow ? '<span class="badge badge-yellow-outline">SHOW</span>' : ''}
      </div>
      <span class="bpm-context-clock font-mono">${escapeHtml(ctx.clock)}</span>
    </div>
    <div class="bpm-context-artist">${escapeHtml(artistLabel)}</div>
    <div class="bpm-context-sub">${subText}</div>
  `;
}

function getTapStatusText(stats) {
  switch (stats.stability) {
    case 'idle':
      return 'TAP TO THE BEAT (MIN 4 TAPS)';
    case 'starting':
      return 'TAP 1 · KEEP GOING...';
    case 'measuring':
      return `${stats.tapCount} TAPS · ${Math.max(1, 4 - stats.tapCount)} MORE TO LOG`;
    case 'ready':
      return `${stats.tapCount} TAPS · READY TO LOG`;
    case 'locked':
      return `${stats.tapCount} TAPS · LOCKED IN`;
    case 'out_of_range':
      return `${stats.tapCount} TAPS · OUT OF RANGE (40–400 BPM)`;
    default:
      return 'TAP TO THE BEAT (MIN 4 TAPS)';
  }
}

function buildLogSectionHtml() {
  const logs = Array.isArray(store.state.bpmLogs) ? store.state.bpmLogs : [];
  const currentUser = store.state.user;
  const myId = currentUser?.id;
  const isAdmin = currentUser?.role === 'admin';
  const nowMs = Date.now() + (store.state.serverTimeOffsetMs || 0);

  let peakEntry = null;
  for (const entry of logs) {
    if (!peakEntry || entry.bpm > peakEntry.bpm) {
      peakEntry = entry;
    }
  }

  const peakStripHtml = peakEntry
    ? `
      <div class="bpm-peak-strip">
        <span class="badge badge-yellow">PEAK</span>
        <span class="font-mono" style="font-weight:700;color:var(--yellow);">${peakEntry.bpm} BPM</span>
        <span class="bpm-peak-artist">· ${escapeHtml(peakEntry.artistName)}</span>
      </div>
    `
    : '';

  const listHtml =
    logs.length === 0
      ? `
        <div class="empty-state">
          <div class="empty-state-title">NO BPM LOGGED YET</div>
          <p style="margin:0;">Tap along to the kick and log the first BPM for the crew.</p>
        </div>
      `
      : `
        <div class="bpm-log-list">
          ${logs
            .map((entry) => {
              const isMe = Boolean(myId && entry.userId === myId);
              const canDelete = isMe || isAdmin;
              const displayName = entry.displayName || entry.username;
              const relTime = formatRelativeTime(entry.createdAt, nowMs);
              const artistHtml = entry.slotId
                ? `<span class="bpm-log-artist">${escapeHtml(entry.artistName)}</span>`
                : `<span class="badge badge-dark">${escapeHtml(entry.artistName)}</span>`;
              const showBadge = entry.isShow
                ? `<span class="badge badge-yellow">SHOW</span>`
                : '';
              const slotRange =
                entry.slotStartTime && entry.slotEndTime
                  ? `<span class="bpm-log-slot-time font-mono">${escapeHtml(entry.slotStartTime)}–${escapeHtml(entry.slotEndTime)}</span>`
                  : '';

              return `
                <div class="bpm-log-card ${isMe ? 'bpm-log-card--me' : ''}" data-bpm-id="${entry.id}">
                  <div class="bpm-log-value">
                    <span class="bpm-log-num">${entry.bpm}</span>
                    <span class="bpm-log-unit">BPM</span>
                  </div>
                  <div class="bpm-log-body">
                    <div class="bpm-log-artist-row">
                      ${artistHtml}
                      ${showBadge}
                      ${slotRange}
                    </div>
                    <div class="bpm-log-meta">
                      ${renderAvatar({
                        username: displayName,
                        avatarUrl: entry.avatarUrl || '',
                        size: 22,
                        isMe,
                      })}
                      <span class="bpm-log-user">${escapeHtml(displayName)}</span>
                      ${isMe ? `<span class="badge badge-yellow">YOU</span>` : ''}
                      <span class="bpm-log-time font-mono">@ ${escapeHtml(entry.partyClock || '--:--')}${relTime ? ` · ${escapeHtml(relTime)}` : ''}</span>
                      ${entry.tapCount ? `<span class="bpm-log-taps font-mono">${entry.tapCount} taps</span>` : ''}
                      ${entry.isSimulatedTime ? `<span class="badge badge-yellow-outline">TEST</span>` : ''}
                    </div>
                  </div>
                  ${
                    canDelete
                      ? `<button type="button" class="bpm-delete-btn" data-delete-bpm="${entry.id}" aria-label="Delete BPM entry" title="Delete entry">✕</button>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        </div>
      `;

  return `
    ${peakStripHtml}
    <h2 class="section-heading">CREW BPM LOG (${logs.length})</h2>
    ${listHtml}
  `;
}

function openDeleteBpmModal(entry, onDeleted) {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  let modalKeyHandler = null;
  const close = () => {
    if (modalKeyHandler) {
      document.removeEventListener('keydown', modalKeyHandler);
      modalKeyHandler = null;
    }
    root.innerHTML = '';
  };

  root.innerHTML = `
    <div class="modal-backdrop" id="del-bpm-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" style="border-color:var(--danger);">
        <div class="modal-header">
          <h3 class="modal-title" style="color:var(--danger);">DELETE BPM LOG?</h3>
          <button id="del-bpm-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>
        <p style="margin:0 0 16px;">
          Remove <strong>${entry.bpm} BPM</strong> (${escapeHtml(entry.artistName)}) logged by <strong>${escapeHtml(entry.displayName || entry.username)}</strong>?
        </p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button id="del-bpm-cancel" type="button" class="btn btn-dark">CANCEL</button>
          <button id="del-bpm-confirm" type="button" class="btn btn-danger">DELETE</button>
        </div>
      </div>
    </div>
  `;

  root.querySelector('#del-bpm-close')?.addEventListener('click', close);
  root.querySelector('#del-bpm-cancel')?.addEventListener('click', close);
  root.querySelector('#del-bpm-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'del-bpm-backdrop') close();
  });
  modalKeyHandler = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', modalKeyHandler);

  root.querySelector('#del-bpm-confirm')?.addEventListener('click', async () => {
    const btn = root.querySelector('#del-bpm-confirm');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'DELETING...';
    }
    try {
      const res = await apiFetch(`/api/bpm/${entry.id}`, { method: 'DELETE' });
      if (Array.isArray(res?.logs)) {
        store.setState({ bpmLogs: res.logs });
        store.saveSnapshot();
      }
      close();
      onDeleted?.();
      showStatusToast('BPM ENTRY DELETED', { variant: 'info', durationMs: 2200 });
    } catch (err) {
      close();
      showStatusToast(err.message || 'Could not delete entry', {
        variant: 'error',
        durationMs: 3000,
      });
    }
  });
}

function renderTapperState(container) {
  const stats = computeBpmStats(tapSession);
  const valEl = container.querySelector('#bpm-value');
  if (valEl) {
    valEl.textContent = stats.bpm !== null ? String(stats.bpm) : '---';
    valEl.classList.toggle('is-out-of-range', stats.stability === 'out_of_range');
  }

  const statusEl = container.querySelector('#bpm-status');
  if (statusEl) {
    statusEl.textContent = getTapStatusText(stats);
    statusEl.classList.toggle('is-ready', stats.readyToLog);
    statusEl.classList.toggle('is-error', stats.stability === 'out_of_range');
  }

  const dots = container.querySelectorAll('.bpm-beat-dot');
  dots.forEach((dot, idx) => {
    const filled = idx < Math.min(4, stats.tapCount);
    dot.classList.toggle('is-active', filled);
    dot.classList.toggle('is-locked', stats.readyToLog && filled);
  });

  const resetBtn = container.querySelector('#bpm-reset-btn');
  if (resetBtn) {
    resetBtn.disabled = stats.tapCount === 0 || isSubmitting;
  }

  const logBtn = container.querySelector('#bpm-log-btn');
  if (logBtn) {
    logBtn.disabled = !stats.readyToLog || isSubmitting;
    logBtn.textContent = isSubmitting
      ? 'LOGGING...'
      : stats.readyToLog
        ? `LOG ${stats.bpm} BPM`
        : 'LOG BPM';
  }
}

function renderLogSection(container) {
  const logSection = container.querySelector('#bpm-log-section');
  if (!logSection) return;
  logSection.innerHTML = buildLogSectionHtml();

  logSection.querySelectorAll('[data-delete-bpm]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.deleteBpm);
      const entry = (store.state.bpmLogs || []).find((item) => item.id === id);
      if (entry) {
        openDeleteBpmModal(entry, () => {
          if (activeContainer) {
            renderLogSection(activeContainer);
          }
        });
      }
    });
  });
}

function renderContextSection(container) {
  const ctx = getPartyContext();
  const badge = container.querySelector('#bpm-clock-badge');
  if (badge) {
    badge.textContent = ctx.clock;
  }
  const ctxBar = container.querySelector('#bpm-context-bar');
  if (ctxBar) {
    ctxBar.classList.toggle(
      'bpm-context-card--live',
      Boolean(ctx.currentSlot || ctx.isOverride)
    );
    ctxBar.innerHTML = buildContextCardHtml(ctx);
  }
}

function showBpmError(container, message) {
  const box = container.querySelector('#bpm-error');
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.textContent = '';
    return;
  }
  box.textContent = message;
  box.hidden = false;
}

export function stopBpm() {
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
  if (pulseTimer) {
    clearTimeout(pulseTimer);
    pulseTimer = null;
  }
  if (keyHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  activeContainer = null;
  activeLiveUpdater = null;
}

export function updateBpmLiveView() {
  if (typeof activeLiveUpdater === 'function') {
    activeLiveUpdater();
  }
}

export async function renderBpm(container) {
  stopBpm();
  activeContainer = container;

  const ctx = getPartyContext();
  const stats = computeBpmStats(tapSession);

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">BPM METER</h1>
        <p class="page-subtitle">Tap to the kick, measure tempo & log for the crew</p>
      </div>
      <span id="bpm-clock-badge" class="badge badge-yellow-outline font-mono">${escapeHtml(ctx.clock)}</span>
    </div>

    <div id="bpm-context-bar" class="bpm-context-card ${ctx.currentSlot || ctx.isOverride ? 'bpm-context-card--live' : ''}">
      ${buildContextCardHtml(ctx)}
    </div>

    <div class="bpm-meter-card">
      <div class="bpm-readout">
        <span id="bpm-value" class="bpm-readout-num ${stats.stability === 'out_of_range' ? 'is-out-of-range' : ''}">${stats.bpm !== null ? stats.bpm : '---'}</span>
        <span class="bpm-readout-unit">BPM</span>
      </div>

      <div id="bpm-beat-dots" class="bpm-beat-dots" aria-hidden="true">
        ${[0, 1, 2, 3]
          .map((idx) => {
            const filled = idx < Math.min(4, stats.tapCount);
            return `<span class="bpm-beat-dot ${filled ? 'is-active' : ''} ${stats.readyToLog && filled ? 'is-locked' : ''}"></span>`;
          })
          .join('')}
      </div>

      <div id="bpm-status" class="bpm-status-line font-mono ${stats.readyToLog ? 'is-ready' : ''} ${stats.stability === 'out_of_range' ? 'is-error' : ''}">
        ${escapeHtml(getTapStatusText(stats))}
      </div>

      <button
        id="bpm-tap-btn"
        type="button"
        class="bpm-tap-pad"
        data-no-ptr
        aria-label="Tap tempo beat button"
      >
        <span class="bpm-tap-pad-title">TAP BEAT</span>
        <span class="bpm-tap-pad-sub font-mono">TAP OR PRESS SPACE · AUTO-RESETS AFTER 2.5S PAUSE</span>
      </button>

      <div id="bpm-error" class="form-error" style="margin-top:10px;margin-bottom:0;" hidden></div>

      <div class="bpm-actions-row">
        <button
          id="bpm-reset-btn"
          type="button"
          class="btn btn-dark"
          ${stats.tapCount === 0 || isSubmitting ? 'disabled' : ''}
        >
          RESET
        </button>
        <button
          id="bpm-log-btn"
          type="button"
          class="btn btn-yellow btn-block"
          ${!stats.readyToLog || isSubmitting ? 'disabled' : ''}
        >
          ${isSubmitting ? 'LOGGING...' : stats.readyToLog ? `LOG ${stats.bpm} BPM` : 'LOG BPM'}
        </button>
      </div>
    </div>

    <section id="bpm-log-section">
      ${buildLogSectionHtml()}
    </section>
  `;

  const tapBtn = container.querySelector('#bpm-tap-btn');
  const resetBtn = container.querySelector('#bpm-reset-btn');
  const logBtn = container.querySelector('#bpm-log-btn');

  const triggerPulse = () => {
    if (!tapBtn) return;
    tapBtn.classList.remove('is-pulsing');
    void tapBtn.offsetWidth;
    tapBtn.classList.add('is-pulsing');
    if (pulseTimer) clearTimeout(pulseTimer);
    pulseTimer = setTimeout(() => {
      tapBtn.classList.remove('is-pulsing');
      pulseTimer = null;
    }, 110);
  };

  const handleTap = () => {
    const nowMs =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const res = recordTap(tapSession, nowMs);
    if (res.ignored) return;
    tapSession = res.session;
    showBpmError(container, '');
    triggerPulse();
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      navigator.vibrate(12);
    }
    renderTapperState(container);
  };

  tapBtn?.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') {
      return;
    }
    e.preventDefault();
    handleTap();
  });

  resetBtn?.addEventListener('click', () => {
    tapSession = createTapSession();
    showBpmError(container, '');
    renderTapperState(container);
  });

  logBtn?.addEventListener('click', async () => {
    if (isSubmitting) return;
    const currentStats = computeBpmStats(tapSession);
    if (!currentStats.readyToLog) return;

    isSubmitting = true;
    showBpmError(container, '');
    renderTapperState(container);

    try {
      const res = await apiFetch('/api/bpm', {
        method: 'POST',
        body: {
          bpm: currentStats.bpm,
          tapCount: currentStats.tapCount,
        },
      });
      if (Array.isArray(res?.logs)) {
        store.setState({ bpmLogs: res.logs });
        store.saveSnapshot();
      }
      tapSession = createTapSession();
      isSubmitting = false;
      if (activeContainer === container) {
        renderTapperState(container);
        renderLogSection(container);
        renderContextSection(container);
      }
      const artistLabel = res?.log?.artistName || getPartyContext().artistName;
      const loggedBpm = res?.log?.bpm ?? currentStats.bpm;
      showStatusToast(`LOGGED ${loggedBpm} BPM · ${artistLabel}`, {
        variant: 'success',
        durationMs: 2600,
      });
    } catch (err) {
      isSubmitting = false;
      if (activeContainer === container) {
        renderTapperState(container);
        showBpmError(container, err.message || 'Could not log BPM right now');
      }
    }
  });

  // Bind delete buttons on initially rendered log items
  container.querySelectorAll('[data-delete-bpm]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.deleteBpm);
      const entry = (store.state.bpmLogs || []).find((item) => item.id === id);
      if (entry) {
        openDeleteBpmModal(entry, () => {
          if (activeContainer) {
            renderLogSection(activeContainer);
          }
        });
      }
    });
  });

  if (typeof document !== 'undefined') {
    keyHandler = (e) => {
      if (e.code !== 'Space' || e.repeat) return;
      if (store.state.activeTab !== 'bpm') return;
      if (document.querySelector('.modal-backdrop, .meme-overlay')) return;
      const tag = e.target?.tagName?.toUpperCase?.() || '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        tag === 'A'
      ) {
        return;
      }
      e.preventDefault();
      handleTap();
    };
    document.addEventListener('keydown', keyHandler);
  }

  activeLiveUpdater = () => {
    if (activeContainer !== container || store.state.activeTab !== 'bpm') return;
    renderContextSection(container);
    renderLogSection(container);
  };

  clockTimer = setInterval(() => {
    if (activeContainer === container && store.state.activeTab === 'bpm') {
      renderContextSection(container);
      renderLogSection(container);
    }
  }, 15000);

  try {
    const fresh = await apiFetch('/api/bpm');
    if (activeContainer !== container || store.state.activeTab !== 'bpm') return;
    if (Array.isArray(fresh?.logs)) {
      store.setState({ bpmLogs: fresh.logs });
      store.saveSnapshot();
      renderContextSection(container);
      renderLogSection(container);
    }
  } catch {
    // Keep cached logs if offline or unconfigured in unit tests
  }
}
