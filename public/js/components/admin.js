import { apiFetch } from '../api.js';
import {
  formatOffsetToClock,
  PARTY_TOTAL_MINUTES,
  resolvePartyTime,
} from '../partyTime.js';
import { store } from '../state.js';
import { escapeHtml, getTrackPoints, sortTracksByAppearance } from '../utils.js';
import { renderAvatar } from './avatar.js';
import { showMemeModal } from './memeModal.js';
import { renderTrackArt } from './spotifyPlayer.js';

let adminFilterUserId = '';
let adminPlayedOnly = true;
let lastOverrideMin = 315; // 01:15 default when enabling override

function formatMemeLabel(url) {
  const raw = String(url || '').split('/').pop() || String(url || '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function openResetPasswordModal(user, onDone) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" id="pw-modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="modal-title">RESET PW: ${escapeHtml(user.username)}</h3>
          <button id="pw-modal-close" type="button" class="icon-circle-btn">✕</button>
        </div>
        <form id="pw-modal-form" novalidate>
          <div id="pw-modal-error" class="form-error" hidden></div>
          <div class="field-group">
            <label class="field-label" for="pw-new-input">New Password (min 4 chars)</label>
            <input id="pw-new-input" type="password" class="field-input" minlength="4" required placeholder="Enter new password" />
          </div>
          <button id="pw-submit-btn" type="submit" class="btn btn-yellow btn-block">
            UPDATE PASSWORD
          </button>
        </form>
      </div>
    </div>
  `;

  const close = () => {
    root.innerHTML = '';
  };
  root.querySelector('#pw-modal-close')?.addEventListener('click', close);
  root.querySelector('#pw-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'pw-modal-backdrop') close();
  });

  root.querySelector('#pw-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = root.querySelector('#pw-modal-error');
    const pwInput = root.querySelector('#pw-new-input');
    const btn = root.querySelector('#pw-submit-btn');
    errBox.hidden = true;

    const password = pwInput.value;
    if (password.length < 4) {
      errBox.textContent = 'Password must be at least 4 characters.';
      errBox.hidden = false;
      return;
    }

    btn.disabled = true;
    btn.textContent = 'SAVING...';
    try {
      await apiFetch(`/api/admin/users/${user.id}/password`, {
        method: 'PUT',
        body: { password },
      });
      close();
      onDone(`Password updated for ${user.username}`);
    } catch (err) {
      errBox.textContent = err.message || 'Could not update password';
      errBox.hidden = false;
      btn.disabled = false;
      btn.textContent = 'UPDATE PASSWORD';
    }
  });

  root.querySelector('#pw-new-input')?.focus();
}

function openDeleteUserModal(user, onDone) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" id="del-user-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" style="border-color:var(--danger);">
        <div class="modal-header">
          <h3 class="modal-title" style="color:var(--danger);">DELETE PLAYER?</h3>
          <button id="del-user-close" type="button" class="icon-circle-btn">✕</button>
        </div>
        <p style="margin:0 0 16px;">
          Delete <strong>${escapeHtml(user.username)}</strong> and all of their ${user.trackCount} drafted tracks?
        </p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button id="del-user-cancel" type="button" class="btn btn-dark">CANCEL</button>
          <button id="del-user-confirm" type="button" class="btn btn-danger">DELETE</button>
        </div>
      </div>
    </div>
  `;

  const close = () => {
    root.innerHTML = '';
  };
  root.querySelector('#del-user-close')?.addEventListener('click', close);
  root.querySelector('#del-user-cancel')?.addEventListener('click', close);
  root.querySelector('#del-user-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'del-user-backdrop') close();
  });
  root.querySelector('#del-user-confirm')?.addEventListener('click', async () => {
    const btn = root.querySelector('#del-user-confirm');
    btn.disabled = true;
    btn.textContent = 'DELETING...';
    try {
      await apiFetch(`/api/admin/users/${user.id}`, { method: 'DELETE' });
      close();
      onDone(`Deleted user ${user.username}`);
    } catch (err) {
      close();
      alert(err.message || 'Could not delete user');
    }
  });
}

export async function renderAdmin(container, { refreshState }) {
  if (!container.querySelector('#admin-lock-toggle')) {
    container.innerHTML = `
      <div class="page-title-row">
        <h1 class="page-title">ADMIN PANEL</h1>
      </div>
      <div class="empty-state">Loading admin controls...</div>
    `;
  }

  let usersData;
  let tracksData;
  let memesData;
  try {
    const query = new URLSearchParams();
    if (adminFilterUserId) query.set('userId', adminFilterUserId);
    if (adminPlayedOnly) query.set('playedOnly', '1');
    const qs = query.toString() ? `?${query.toString()}` : '';

    [usersData, tracksData, memesData] = await Promise.all([
      apiFetch('/api/admin/users'),
      apiFetch(`/api/admin/tracks${qs}`),
      apiFetch('/api/memes').catch(() => null),
    ]);
  } catch (err) {
    if (store.state.activeTab !== 'admin') return;
    container.innerHTML = `<div class="form-error">${escapeHtml(err.message || 'Could not load admin panel')}</div>`;
    return;
  }

  if (store.state.activeTab !== 'admin') return;

  if (memesData && Array.isArray(memesData.memes)) {
    store.setState({ memes: memesData.memes });
    store.saveSnapshot();
  }

  const { users } = usersData;
  const slots =
    Array.isArray(store.state.timetableSlots) && store.state.timetableSlots.length > 0
      ? store.state.timetableSlots
      : store.state.timetable?.slots || [];
  const tracks = sortTracksByAppearance(tracksData.tracks || [], slots);
  const {
    draftLocked,
    liveMode,
    maxTracks,
    eventConfig,
    memes = [],
    user: currentUser,
  } = store.state;

  const overrideMin = Number.isInteger(eventConfig?.partyTimeOverrideMin)
    ? eventConfig.partyTimeOverrideMin
    : null;
  const overrideEnabled = overrideMin !== null;
  if (overrideEnabled) {
    lastOverrideMin = overrideMin;
  }
  const sliderVal = overrideEnabled ? overrideMin : lastOverrideMin;

  const formatOverrideReadout = (offsetMin) => {
    const resolved = resolvePartyTime({
      eventDate: eventConfig?.eventDate,
      eventTimezone: eventConfig?.eventTimezone || 'Europe/Amsterdam',
      partyTimeOverrideMin: offsetMin,
      slots,
    });
    const suffix = resolved.isShow ? ' (SHOW)' : '';
    return `${resolved.clock} · ${resolved.artistName}${suffix}`;
  };

  const quickJumpOptions = [
    ...slots.map((slot) => ({
      offsetMin: slot.startOffsetMin,
      label: `${slot.startTime} · ${slot.artist}`,
    })),
    { offsetMin: 240, label: '00:00 · CHANGEOVER' },
    { offsetMin: PARTY_TOTAL_MINUTES, label: '07:00 · PARTY END' },
  ].sort((a, b) => a.offsetMin - b.offsetMin);

  const showToastNotice = (msg) => {
    const notice = container.querySelector('#admin-notice');
    if (notice) {
      notice.textContent = msg;
      notice.hidden = false;
    }
  };

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">ADMIN PANEL</h1>
        <p class="page-subtitle">Event locks, live mode, party time override, track limit, crew accounts & score overrides</p>
      </div>
    </div>

    <div id="admin-notice" class="status-strip status-strip--yellow" style="margin-bottom:12px;" hidden></div>

    <div class="settings-band-list">
      <div class="settings-band">
        <div>
          <div class="settings-band-title">LOCK TRACK EDITING</div>
          <div class="settings-band-desc">
            Freezes player drafts and forces Game mode for everyone.
          </div>
        </div>
        <label class="td-switch" aria-label="Lock track editing">
          <input id="admin-lock-toggle" type="checkbox" ${draftLocked ? 'checked' : ''} />
          <span class="td-switch-track"></span>
        </label>
      </div>
      <div class="settings-band">
        <div>
          <div class="settings-band-title">LIVE MODE</div>
          <div class="settings-band-desc">
            Activates tap-to-score for players. When off, players can still view Live mode but scoring is locked.
          </div>
        </div>
        <label class="td-switch" aria-label="Activate live mode">
          <input id="admin-live-toggle" type="checkbox" ${liveMode ? 'checked' : ''} />
          <span class="td-switch-track"></span>
        </label>
      </div>
      <form id="admin-max-tracks-form" class="settings-band settings-band--wrap" novalidate>
        <div>
          <div class="settings-band-title">TRACKS PER PLAYER</div>
          <div class="settings-band-desc">
            Maximum tracks each player can draft (1–100, default 10). Existing tracks above a lower limit are kept.
          </div>
        </div>
        <div class="settings-band-control">
          <input
            id="admin-max-tracks-input"
            type="number"
            min="1"
            max="100"
            step="1"
            inputmode="numeric"
            class="field-input settings-band-number"
            value="${maxTracks}"
            aria-label="Tracks per player"
          />
          <button id="admin-max-tracks-save" type="submit" class="btn btn-yellow btn-sm">
            SAVE
          </button>
        </div>
      </form>
      <div class="settings-band settings-band--wrap">
        <div>
          <div class="settings-band-title">TEST MEME MODAL</div>
          <div class="settings-band-desc">
            Trigger the "Heard It!" modal on command to verify meme loading (${memes.length} ${memes.length === 1 ? 'meme' : 'memes'} loaded).
          </div>
        </div>
        <div class="settings-band-control" style="flex-wrap:wrap;">
          <select
            id="admin-meme-select"
            class="field-select"
            style="min-height:40px;padding:6px 10px;font-size:14px;width:auto;max-width:200px;"
            aria-label="Meme to preview"
          >
            <option value="">Random (${memes.length})</option>
            ${memes
              .map(
                (url) =>
                  `<option value="${escapeHtml(url)}">${escapeHtml(formatMemeLabel(url))}</option>`
              )
              .join('')}
          </select>
          <button id="admin-test-meme-btn" type="button" class="btn btn-yellow btn-sm">
            HEARD IT!
          </button>
        </div>
      </div>
      <div class="settings-band settings-band--column">
        <div class="settings-band-header">
          <div>
            <div class="settings-band-title">PARTY TIME OVERRIDE</div>
            <div class="settings-band-desc">
              Simulate the Friday night clock universally across Lineup, Set Ratings, and BPM for testing. Turn off to use real time.
            </div>
          </div>
          <label class="td-switch" aria-label="Toggle universal party time override">
            <input id="admin-party-time-toggle" type="checkbox" ${overrideEnabled ? 'checked' : ''} />
            <span class="td-switch-track"></span>
          </label>
        </div>
        <div id="admin-party-time-controls" class="party-time-controls" ${overrideEnabled ? '' : 'hidden'}>
          <div class="party-time-readout-row">
            <div id="admin-party-time-readout" class="party-time-readout font-mono">
              ${escapeHtml(formatOverrideReadout(sliderVal))}
            </div>
            <select
              id="admin-party-time-slot-select"
              class="field-select party-time-slot-select"
              aria-label="Jump to lineup set"
            >
              <option value="">Jump to set...</option>
              ${quickJumpOptions
                .map(
                  (opt) =>
                    `<option value="${opt.offsetMin}" ${opt.offsetMin === sliderVal ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`
                )
                .join('')}
            </select>
          </div>
          <input
            id="admin-party-time-slider"
            class="preview-slider"
            type="range"
            min="0"
            max="${PARTY_TOTAL_MINUTES}"
            step="5"
            value="${sliderVal}"
            aria-label="Simulated party time from 20:00 to 07:00"
          />
          <div class="party-time-slider-labels font-mono">
            <span>20:00</span>
            <span id="admin-party-time-clock" style="color:var(--yellow);font-weight:700;">${escapeHtml(formatOffsetToClock(sliderVal))}</span>
            <span>07:00</span>
          </div>
        </div>
      </div>
    </div>

    <h2 class="section-heading">TIMETABLE EVENT CONFIG</h2>
    <form id="admin-event-form" class="form-card" style="margin-bottom:18px;">
      <div class="admin-two-col">
        <div class="field-group" style="margin-bottom:10px;">
          <label class="field-label" for="admin-event-date">Friday Date</label>
          <input
            id="admin-event-date"
            type="date"
            class="field-input"
            value="${escapeHtml(eventConfig.eventDate || '')}"
          />
        </div>
        <div class="field-group" style="margin-bottom:10px;">
          <label class="field-label" for="admin-event-tz">Timezone</label>
          <input
            id="admin-event-tz"
            type="text"
            class="field-input"
            value="${escapeHtml(eventConfig.eventTimezone || 'Europe/Amsterdam')}"
          />
        </div>
      </div>
      <button type="submit" class="btn btn-dark btn-sm btn-block">
        SAVE EVENT DATE & TIMEZONE
      </button>
    </form>

    <h2 class="section-heading">ADD PLAYER</h2>
    <form id="admin-create-user-form" class="form-card" style="margin-bottom:16px;" novalidate>
      <div id="admin-user-error" class="form-error" hidden></div>
      <div class="field-group">
        <label class="field-label" for="new-username">Username</label>
        <input id="new-username" type="text" class="field-input" required placeholder="e.g. Sander" />
      </div>
      <div style="display:grid;grid-template-columns:1fr 130px;gap:10px;">
        <div class="field-group">
          <label class="field-label" for="new-password">Password</label>
          <input id="new-password" type="password" class="field-input" required placeholder="min 4 chars" />
        </div>
        <div class="field-group">
          <label class="field-label" for="new-role">Role</label>
          <select id="new-role" class="field-select">
            <option value="player">Player</option>
            <option value="admin">Admin</option>
          </select>
        </div>
      </div>
      <button id="create-user-submit" type="submit" class="btn btn-yellow btn-block">
        + CREATE ACCOUNT
      </button>
    </form>

    <h2 class="section-heading">CREW ACCOUNTS (${users.length})</h2>
    <div class="track-list" style="margin-bottom:20px;">
      ${users
        .map(
          (u) => `
        <div class="track-card" style="padding:12px 14px;">
          <div class="track-main">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              ${renderAvatar({
                username: u.displayName || u.username,
                avatarUrl: u.avatarUrl || '',
                size: 36,
                isMe: Boolean(currentUser && u.id === currentUser.id),
              })}
              <div style="min-width:0;">
                <div class="track-artist" style="font-size:21px;">
                  ${escapeHtml(u.displayName || u.username)}
                  ${
                    u.displayName && u.displayName !== u.username
                      ? `<span style="font-size:13px;color:var(--muted);font-weight:500;margin-left:4px;">(@${escapeHtml(u.username)})</span>`
                      : ''
                  }
                  ${
                    u.role === 'admin'
                      ? `<span class="badge badge-yellow" style="vertical-align:middle;margin-left:6px;">ADMIN</span>`
                      : ''
                  }
                </div>
                <div style="font-size:12px;color:var(--muted);">
                  ${u.score ?? 0} pts · ${u.trackCount} tracks · ${u.playedCount} heard
                </div>
              </div>
            </div>
            <div class="track-btn-group">
              <button type="button" class="btn btn-dark btn-sm" data-reset-pw="${u.id}">
                RESET PW
              </button>
              <button
                type="button"
                class="btn btn-danger btn-sm"
                data-del-user="${u.id}"
                ${currentUser && u.id === currentUser.id ? 'disabled' : ''}
              >
                DEL
              </button>
            </div>
          </div>
        </div>
      `
        )
        .join('')}
    </div>

    <h2 class="section-heading">HEARD OVERRIDE (${tracks.length})</h2>
    <div class="form-card" style="margin-bottom:10px;padding:12px;">
      <div style="display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;">
        <select id="admin-track-player-filter" class="field-select" style="min-height:42px;">
          <option value="">All Players</option>
          ${users
            .map(
              (u) => `
            <option value="${u.id}" ${String(u.id) === String(adminFilterUserId) ? 'selected' : ''}>
              ${escapeHtml(u.displayName || u.username)}
            </option>
          `
            )
            .join('')}
        </select>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;text-transform:uppercase;">
          <span>Heard Only</span>
          <span class="td-switch">
            <input id="admin-played-only-toggle" type="checkbox" ${adminPlayedOnly ? 'checked' : ''} />
            <span class="td-switch-track"></span>
          </span>
        </label>
      </div>
    </div>

    ${
      tracks.length === 0
        ? `
      <div class="empty-state">
        <div class="empty-state-title">NO MATCHING TRACKS</div>
        <p style="margin:0;">Toggle off "Heard Only" to view or override unheard tracks.</p>
      </div>
    `
        : `
      <div class="track-list">
        ${tracks
          .map(
            (t) => {
              const pts = getTrackPoints(t);
              const pickCount = Math.max(1, t.pickedByCount || 1);
              return `
          <div class="track-card ${t.played ? 'track-card--played' : ''}" style="padding:12px 14px;">
            <div class="track-main">
              <div class="track-row-with-art" style="flex:1;">
                ${renderTrackArt(t, { size: 44 })}
                <div style="min-width:0;flex:1;">
                  <div class="track-meta-row" style="margin-bottom:6px;">
                    <span class="badge badge-dark">${escapeHtml(t.displayName || t.username)}</span>
                    <span class="badge ${pickCount <= 1 ? 'badge-solo' : 'badge-shared'}">${pts} ${pts === 1 ? 'PT' : 'PTS'}</span>
                    ${
                      t.expectedSlot
                        ? `<span class="badge badge-dark">SET: ${escapeHtml(t.expectedSlot.artist)} · ${escapeHtml(t.expectedSlot.startTime)}</span>`
                        : ''
                    }
                  </div>
                  <div class="track-artist" style="font-size:19px;">${escapeHtml(t.artist)}</div>
                  <div class="track-title">${escapeHtml(t.title)}</div>
                </div>
              </div>
              <button
                type="button"
                class="btn btn-sm ${t.played ? 'btn-danger' : 'btn-yellow'}"
                data-override-track="${t.id}"
                data-next-played="${t.played ? '0' : '1'}"
              >
                ${t.played ? 'UNDO HEARD' : 'MARK HEARD'}
              </button>
            </div>
          </div>
        `;
            }
          )
          .join('')}
      </div>
    `
    }
  `;

  container.querySelector('#admin-lock-toggle')?.addEventListener('change', async (e) => {
    const locked = e.target.checked;
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: { draftLocked: locked },
      });
      store.setState({
        draftLocked: locked,
        trackMode: locked ? 'rave' : store.state.trackMode,
      });
      await refreshState();
      showToastNotice(locked ? 'DRAFT LOCKED — GAME MODE ACTIVE' : 'DRAFT UNLOCKED');
    } catch (err) {
      e.target.checked = !locked;
      alert(err.message || 'Could not update draft lock');
    }
  });

  container.querySelector('#admin-live-toggle')?.addEventListener('change', async (e) => {
    const active = e.target.checked;
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: { liveMode: active },
      });
      store.setState({ liveMode: active });
      await refreshState();
      showToastNotice(
        active
          ? 'LIVE MODE ACTIVATED — SCORING UNLOCKED'
          : 'LIVE MODE DEACTIVATED — SCORING LOCKED'
      );
    } catch (err) {
      e.target.checked = !active;
      alert(err.message || 'Could not update live mode');
    }
  });

  container.querySelector('#admin-max-tracks-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = container.querySelector('#admin-max-tracks-input');
    const btn = container.querySelector('#admin-max-tracks-save');
    const raw = input.value.trim();
    const val = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(val) || val < 1 || val > 100) {
      alert('Track limit must be a whole number between 1 and 100');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'SAVING...';
    try {
      const updated = await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: { maxTracks: val },
      });
      store.setState({ maxTracks: updated.maxTracks });
      store.saveSnapshot();
      input.value = String(updated.maxTracks);
      await refreshState();
      showToastNotice(`TRACK LIMIT UPDATED TO ${updated.maxTracks}`);
    } catch (err) {
      alert(err.message || 'Could not update track limit');
    } finally {
      btn.disabled = false;
      btn.textContent = 'SAVE';
    }
  });

  container.querySelector('#admin-test-meme-btn')?.addEventListener('click', () => {
    const selectedMemeUrl = container.querySelector('#admin-meme-select')?.value || null;
    showMemeModal({
      artist: 'THUNDERDOME',
      title: selectedMemeUrl
        ? `Meme Test: ${formatMemeLabel(selectedMemeUrl)}`
        : 'Meme Test (Random)',
      points: 100,
      pickedByCount: 1,
      memeUrl: selectedMemeUrl,
    });
  });

  const partyTimeToggle = container.querySelector('#admin-party-time-toggle');
  const partyTimeControls = container.querySelector('#admin-party-time-controls');
  const partyTimeReadout = container.querySelector('#admin-party-time-readout');
  const partyTimeClock = container.querySelector('#admin-party-time-clock');
  const partyTimeSlider = container.querySelector('#admin-party-time-slider');
  const partyTimeSelect = container.querySelector('#admin-party-time-slot-select');

  const renderPartyTimeReadout = (offsetMin) => {
    if (partyTimeReadout) {
      partyTimeReadout.textContent = formatOverrideReadout(offsetMin);
    }
    if (partyTimeClock) {
      partyTimeClock.textContent = formatOffsetToClock(offsetMin);
    }
    if (partyTimeSlider) {
      partyTimeSlider.value = String(offsetMin);
    }
    if (partyTimeSelect) {
      const targetVal = String(offsetMin);
      const hasMatch = Array.from(partyTimeSelect.options || []).some(
        (opt) => opt.value === targetVal
      );
      partyTimeSelect.value = hasMatch ? targetVal : '';
    }
  };

  const commitPartyTimeOverride = async (nextValue) => {
    const updated = await apiFetch('/api/admin/settings', {
      method: 'PUT',
      body: { partyTimeOverrideMin: nextValue },
    });
    store.setState({
      eventConfig: {
        ...store.state.eventConfig,
        partyTimeOverrideMin: updated.partyTimeOverrideMin,
      },
      timetable: null,
    });
    store.saveSnapshot();
    await refreshState();
    if (Number.isInteger(updated.partyTimeOverrideMin)) {
      const resolved = resolvePartyTime({
        eventDate: store.state.eventConfig?.eventDate,
        eventTimezone: store.state.eventConfig?.eventTimezone || 'Europe/Amsterdam',
        partyTimeOverrideMin: updated.partyTimeOverrideMin,
        slots,
      });
      showToastNotice(
        `PARTY TIME OVERRIDE: ${resolved.clock} (${resolved.artistName})`
      );
    } else {
      showToastNotice('PARTY TIME OVERRIDE OFF — LIVE CLOCK ACTIVE');
    }
  };

  partyTimeToggle?.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    if (partyTimeControls) {
      partyTimeControls.hidden = !enabled;
    }
    if (enabled) {
      renderPartyTimeReadout(lastOverrideMin);
    }
    try {
      await commitPartyTimeOverride(enabled ? lastOverrideMin : null);
    } catch (err) {
      e.target.checked = !enabled;
      if (partyTimeControls) {
        partyTimeControls.hidden = enabled;
      }
      alert(err.message || 'Could not update party time override');
    }
  });

  partyTimeSlider?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (!Number.isInteger(val)) return;
    lastOverrideMin = val;
    renderPartyTimeReadout(val);
  });

  partyTimeSlider?.addEventListener('change', async (e) => {
    const val = Number(e.target.value);
    if (!Number.isInteger(val)) return;
    lastOverrideMin = val;
    try {
      await commitPartyTimeOverride(val);
    } catch (err) {
      alert(err.message || 'Could not update party time override');
    }
  });

  partyTimeSelect?.addEventListener('change', async (e) => {
    if (e.target.value === '') return;
    const val = Number(e.target.value);
    if (!Number.isInteger(val)) return;
    lastOverrideMin = val;
    renderPartyTimeReadout(val);
    try {
      await commitPartyTimeOverride(val);
    } catch (err) {
      alert(err.message || 'Could not update party time override');
    }
  });

  container.querySelector('#admin-event-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const eventDate = container.querySelector('#admin-event-date').value.trim();
    const eventTimezone = container.querySelector('#admin-event-tz').value.trim();
    try {
      const updated = await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: { eventDate, eventTimezone },
      });
      store.setState({
        eventConfig: {
          ...store.state.eventConfig,
          eventDate: updated.eventDate,
          eventTimezone: updated.eventTimezone,
        },
        timetable: null,
      });
      showToastNotice('EVENT TIMETABLE CONFIG SAVED');
    } catch (err) {
      alert(err.message || 'Could not save event config');
    }
  });

  container.querySelector('#admin-create-user-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = container.querySelector('#admin-user-error');
    const submitBtn = container.querySelector('#create-user-submit');
    errBox.hidden = true;

    const username = container.querySelector('#new-username').value.trim();
    const password = container.querySelector('#new-password').value;
    const role = container.querySelector('#new-role').value;

    submitBtn.disabled = true;
    submitBtn.textContent = 'CREATING...';
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: { username, password, role },
      });
      await refreshState();
      await renderAdmin(container, { refreshState });
      showToastNotice(`CREATED ACCOUNT: ${username}`);
    } catch (err) {
      errBox.textContent = err.message || 'Could not create user';
      errBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = '+ CREATE ACCOUNT';
    }
  });

  container.querySelectorAll('[data-reset-pw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.resetPw);
      const user = users.find((u) => u.id === id);
      if (user) {
        openResetPasswordModal(user, (msg) => showToastNotice(msg));
      }
    });
  });

  container.querySelectorAll('[data-del-user]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.delUser);
      const user = users.find((u) => u.id === id);
      if (user) {
        openDeleteUserModal(user, async (msg) => {
          await refreshState();
          await renderAdmin(container, { refreshState });
          showToastNotice(msg);
        });
      }
    });
  });

  container.querySelector('#admin-track-player-filter')?.addEventListener('change', (e) => {
    adminFilterUserId = e.target.value;
    renderAdmin(container, { refreshState });
  });

  container.querySelector('#admin-played-only-toggle')?.addEventListener('change', (e) => {
    adminPlayedOnly = e.target.checked;
    renderAdmin(container, { refreshState });
  });

  container.querySelectorAll('[data-override-track]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.overrideTrack);
      const nextPlayed = btn.dataset.nextPlayed === '1';
      btn.disabled = true;
      try {
        await apiFetch(`/api/admin/tracks/${id}/played`, {
          method: 'PUT',
          body: { played: nextPlayed },
        });
        await refreshState();
        await renderAdmin(container, { refreshState });
      } catch (err) {
        btn.disabled = false;
        alert(err.message || 'Could not override track status');
      }
    });
  });
}
