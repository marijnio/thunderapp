import {
  apiFetch,
  cancelQueuedPlayed,
  enqueuePlayed,
  getQueuedTrackIds,
} from '../api.js';
import { store } from '../state.js';
import {
  BASE_TRACK_POINTS,
  escapeHtml,
  formatPts,
  generateUuid,
  getOtherPickers,
  getTrackPoints,
  safeExternalUrl,
  sortTracksByAppearance,
} from '../utils.js';
import { closeMemeModal, showMemeModal } from './memeModal.js';
import { showUndoToast } from './notifications.js';
import {
  bindPlayButtons,
  renderTrackArt,
  syncPlayButtons,
} from './spotifyPlayer.js';

function looksLikeSpotifyUrl(value) {
  const trimmed = String(value ?? '').trim();
  return /^(https?:\/\/)?(open\.spotify\.com|play\.spotify\.com|spotify\.link|spotify\.app\.link)\//i.test(
    trimmed
  ) || /^spotify:track:[A-Za-z0-9]{22}$/i.test(trimmed);
}

function renderVerifiedPreview(previewTrack, { isExisting = false } = {}) {
  const alreadyPickedByMe = Boolean(previewTrack?.alreadyPickedByMe);
  const otherPickers = Array.isArray(previewTrack?.otherPickers)
    ? previewTrack.otherPickers
    : getOtherPickers(previewTrack, store.state.user);
  const pts = Number.isFinite(Number(previewTrack?.pointsIfPicked))
    ? Number(previewTrack.pointsIfPicked)
    : getTrackPoints(previewTrack);

  let bannerHtml = '';
  if (alreadyPickedByMe) {
    bannerHtml = `
      <div class="verify-uniqueness-banner verify-uniqueness-banner--dup">
        ALREADY IN YOUR LIST
      </div>
    `;
  } else if (otherPickers.length === 0) {
    bannerHtml = `
      <div class="verify-uniqueness-banner verify-uniqueness-banner--solo">
        SOLO PICK · WORTH ${formatPts(pts, { signed: true })}
      </div>
    `;
  } else {
    bannerHtml = `
      <div class="verify-uniqueness-banner verify-uniqueness-banner--shared">
        SHARED WITH ${escapeHtml(otherPickers.join(', '))} · WORTH ${formatPts(pts, { signed: true })}${isExisting ? '' : ' IF ADDED'}
      </div>
    `;
  }

  return `
    <div class="spotify-preview-card">
      ${renderTrackArt(previewTrack, { size: 64 })}
      <div class="spotify-preview-info">
        <div class="badge badge-yellow" style="margin-bottom:4px;">✓ VERIFIED</div>
        <div class="track-artist" style="font-size:20px;">${escapeHtml(previewTrack.artist)}</div>
        <div class="track-title" style="font-size:14px;">${escapeHtml(previewTrack.title)}</div>
      </div>
    </div>
    ${bannerHtml}
  `;
}

function renderPlayActionButton(track, { stopCardClick = false } = {}) {
  const trackId = String(track?.spotifyTrackId || '').trim();
  if (trackId) {
    return `
      <button
        type="button"
        class="badge badge-yellow-outline track-play-btn"
        data-play-spotify="${escapeHtml(trackId)}"
        ${stopCardClick ? 'data-no-card-click' : ''}
      >
        ▶ SPOTIFY PREVIEW
      </button>
    `;
  }
  const safeUrl = safeExternalUrl(track?.listenUrl);
  if (safeUrl) {
    return `
      <a
        href="${escapeHtml(safeUrl)}"
        target="_blank"
        rel="noopener noreferrer"
        class="badge badge-yellow-outline"
        ${stopCardClick ? 'data-no-card-click' : ''}
      >
        ▶ LISTEN ↗
      </a>
    `;
  }
  return '';
}

function getAvailableSlots() {
  if (
    Array.isArray(store.state.timetableSlots) &&
    store.state.timetableSlots.length > 0
  ) {
    return store.state.timetableSlots;
  }
  return Array.isArray(store.state.timetable?.slots)
    ? store.state.timetable.slots
    : [];
}

function renderSetBadge(slot) {
  if (!slot) return '';
  return `<span class="badge badge-dark">SET: ${escapeHtml(slot.artist)} · ${escapeHtml(slot.startTime)}</span>`;
}

function openTrackFormModal({ track = null, onSaved }) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  const isEdit = Boolean(track);
  const maxTracks = store.state.maxTracks;
  const slots = getAvailableSlots();
  const initialSlotId = track?.expectedSlotId ?? '';
  const initialUrl = track?.listenUrl || '';

  root.innerHTML = `
    <div class="modal-backdrop" id="track-modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="modal-title">${isEdit ? 'EDIT TRACK' : 'ADD TRACK'}</h3>
          <button id="track-modal-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>

        <form id="track-modal-form" novalidate>
          <div id="track-modal-error" class="form-error" hidden></div>

          <div class="field-group">
            <label class="field-label" for="track-spotify-url-input">Spotify Track URL *</label>
            <div class="spotify-url-row">
              <input
                id="track-spotify-url-input"
                type="url"
                class="field-input"
                maxlength="500"
                required
                value="${escapeHtml(initialUrl)}"
                placeholder="https://open.spotify.com/track/..."
                autocomplete="off"
                spellcheck="false"
              />
              <button id="track-verify-btn" type="button" class="btn btn-dark btn-sm">
                VERIFY
              </button>
            </div>
            <div class="field-hint">
              Paste a Spotify track share link — artist, title, album art, and uniqueness points load automatically.
            </div>
          </div>

          <div id="track-preview-slot" class="field-group" ${isEdit && track?.spotifyTrackId ? '' : 'hidden'
    }>
            ${isEdit && track?.spotifyTrackId ? renderVerifiedPreview(track, { isExisting: true }) : ''}
          </div>

          <div class="field-group">
            <label class="field-label" for="track-slot-select">Expected Set (Optional)</label>
            <select id="track-slot-select" class="field-select">
              <option value="">— Any set / Not sure —</option>
              ${slots
                .map(
                  (s) => `
                <option value="${s.id}" ${Number(initialSlotId) === s.id ? 'selected' : ''}>
                  ${escapeHtml(s.startTime)} — ${escapeHtml(s.endTime)} · ${escapeHtml(s.artist)}
                </option>
              `
                )
                .join('')}
            </select>
            <div class="field-hint">
              Pick whichever lineup artist you think will play this track (any artist can play any track — you still score whoever plays it).
            </div>
          </div>

          <button id="track-modal-submit" type="submit" class="btn btn-yellow btn-block">
            ${isEdit ? 'SAVE CHANGES' : `ADD TO MY ${maxTracks}`}
          </button>
        </form>
      </div>
    </div>
  `;

  let debounceTimer = null;
  let lookupSeq = 0;

  const close = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    lookupSeq += 1;
    root.innerHTML = '';
  };

  const urlInput = root.querySelector('#track-spotify-url-input');
  const verifyBtn = root.querySelector('#track-verify-btn');
  const previewSlot = root.querySelector('#track-preview-slot');
  const slotSelect = root.querySelector('#track-slot-select');
  const errorBox = root.querySelector('#track-modal-error');
  const submitBtn = root.querySelector('#track-modal-submit');

  async function verifyUrl(rawUrl, { silentEmpty = false } = {}) {
    const trimmed = String(rawUrl ?? '').trim();
    if (!trimmed) {
      previewSlot.hidden = true;
      previewSlot.innerHTML = '';
      if (!silentEmpty) {
        errorBox.textContent = 'Please paste a Spotify track URL.';
        errorBox.hidden = false;
      }
      return null;
    }

    const seq = ++lookupSeq;
    errorBox.hidden = true;
    previewSlot.hidden = false;
    previewSlot.innerHTML = `
      <div class="spotify-preview-loading">
        Verifying with Spotify...
      </div>
    `;
    verifyBtn.disabled = true;

    try {
      const data = await apiFetch('/api/tracks/spotify/resolve', {
        method: 'POST',
        body: {
          spotifyUrl: trimmed,
          ...(isEdit && track?.id ? { excludeTrackId: track.id } : {}),
        },
      });
      if (seq !== lookupSeq || !root.querySelector('#track-modal-form')) {
        return null;
      }
      const resolved = data.track;
      previewSlot.hidden = false;
      previewSlot.innerHTML = renderVerifiedPreview(resolved);
      return resolved;
    } catch (err) {
      if (seq !== lookupSeq || !root.querySelector('#track-modal-form')) {
        return null;
      }
      previewSlot.hidden = true;
      previewSlot.innerHTML = '';
      errorBox.textContent = err.message || 'Could not verify Spotify URL.';
      errorBox.hidden = false;
      return null;
    } finally {
      if (seq === lookupSeq && verifyBtn) {
        verifyBtn.disabled = false;
      }
    }
  }

  root.querySelector('#track-modal-close')?.addEventListener('click', close);
  root.querySelector('#track-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'track-modal-backdrop') close();
  });

  verifyBtn?.addEventListener('click', () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    verifyUrl(urlInput.value);
  });

  urlInput?.addEventListener('paste', () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    setTimeout(() => {
      if (looksLikeSpotifyUrl(urlInput.value)) {
        verifyUrl(urlInput.value, { silentEmpty: true });
      }
    }, 0);
  });

  urlInput?.addEventListener('input', () => {
    errorBox.hidden = true;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    const val = urlInput.value.trim();
    if (!val) {
      lookupSeq += 1;
      previewSlot.hidden = true;
      previewSlot.innerHTML = '';
      return;
    }
    if (looksLikeSpotifyUrl(val)) {
      debounceTimer = setTimeout(() => {
        verifyUrl(urlInput.value, { silentEmpty: true });
      }, 400);
    }
  });

  root.querySelector('#track-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    const spotifyUrl = urlInput.value.trim();

    if (!spotifyUrl) {
      errorBox.textContent = 'Please paste a Spotify track URL.';
      errorBox.hidden = false;
      return;
    }

    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'VERIFYING & SAVING...';

    const rawSlotVal = slotSelect ? slotSelect.value.trim() : '';
    const expectedSlotId = rawSlotVal ? Number(rawSlotVal) : null;

    try {
      if (isEdit) {
        await apiFetch(`/api/tracks/${track.id}`, {
          method: 'PUT',
          body: { spotifyUrl, expectedSlotId },
        });
      } else {
        await apiFetch('/api/tracks', {
          method: 'POST',
          body: { spotifyUrl, expectedSlotId },
        });
      }
      store.setState({ timetable: null });
      close();
      await onSaved();
    } catch (err) {
      errorBox.textContent = err.message || 'Could not save track.';
      errorBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'SAVE CHANGES' : `ADD TO MY ${maxTracks}`;
    }
  });

  urlInput?.focus();
}

function openSlotSelectModal(track, { onSaved }) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  const slots = getAvailableSlots();
  let keyHandler = null;
  const close = () => {
    if (keyHandler) {
      document.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    }
    root.innerHTML = '';
  };

  root.innerHTML = `
    <div class="modal-backdrop" id="slot-select-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="slot-select-title">
        <div class="modal-header">
          <div>
            <h3 class="modal-title" id="slot-select-title">WHICH SET PLAYS IT?</h3>
            <div style="font-size:13px;color:var(--muted);">
              ${escapeHtml(track.artist)} — ${escapeHtml(track.title)}
            </div>
          </div>
          <button id="slot-select-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>
        <div id="slot-select-error" class="form-error" hidden></div>
        <div class="slot-picker-list">
          ${
            track.expectedSlotId
              ? `
            <button type="button" class="slot-picker-option" data-choose-slot="">
              <span class="slot-picker-time">CLEAR</span>
              <span class="slot-picker-artist">No specific set selected</span>
            </button>
          `
              : ''
          }
          ${
            slots.length === 0
              ? `
            <div class="empty-state">
              <div class="empty-state-title">LINEUP LOADING</div>
              <p style="margin:0;">Sync once to load the Friday ORDER timetable.</p>
            </div>
          `
              : slots
                  .map((s) => {
                    const isActive = Number(track.expectedSlotId) === s.id;
                    return `
                    <button
                      type="button"
                      class="slot-picker-option ${isActive ? 'slot-picker-option--active' : ''}"
                      data-choose-slot="${s.id}"
                    >
                      <span class="slot-picker-time">${escapeHtml(s.startTime)} — ${escapeHtml(s.endTime)}</span>
                      <span class="slot-picker-artist">${escapeHtml(s.artist)}</span>
                    </button>
                  `;
                  })
                  .join('')
          }
        </div>
      </div>
    </div>
  `;

  root.querySelector('#slot-select-close')?.addEventListener('click', close);
  root.querySelector('#slot-select-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'slot-select-backdrop') close();
  });

  keyHandler = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', keyHandler);

  root.querySelectorAll('[data-choose-slot]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const errBox = root.querySelector('#slot-select-error');
      const raw = btn.dataset.chooseSlot;
      const expectedSlotId = raw ? Number(raw) : null;
      const allBtns = root.querySelectorAll('[data-choose-slot]');
      allBtns.forEach((b) => {
        b.disabled = true;
      });
      try {
        await apiFetch(`/api/tracks/${track.id}`, {
          method: 'PUT',
          body: { expectedSlotId },
        });
        store.setState({ timetable: null });
        close();
        await onSaved();
      } catch (err) {
        allBtns.forEach((b) => {
          b.disabled = false;
        });
        if (errBox) {
          errBox.textContent = err.message || 'Could not update set prediction.';
          errBox.hidden = false;
        }
      }
    });
  });
}

function openDeleteConfirmModal(track, onDeleted) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" id="del-modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" style="border-color:var(--danger);">
        <div class="modal-header">
          <h3 class="modal-title" style="color:var(--danger);">REMOVE TRACK?</h3>
          <button id="del-modal-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>
        <p style="margin:0 0 16px;">
          Remove <strong>${escapeHtml(track.artist)} — ${escapeHtml(track.title)}</strong> from your ${store.state.maxTracks} picks?
        </p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button id="del-cancel" type="button" class="btn btn-dark">CANCEL</button>
          <button id="del-confirm" type="button" class="btn btn-danger">DELETE</button>
        </div>
      </div>
    </div>
  `;

  const close = () => {
    root.innerHTML = '';
  };

  root.querySelector('#del-modal-close')?.addEventListener('click', close);
  root.querySelector('#del-cancel')?.addEventListener('click', close);
  root.querySelector('#del-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'del-modal-backdrop') close();
  });
  root.querySelector('#del-confirm')?.addEventListener('click', async () => {
    const btn = root.querySelector('#del-confirm');
    btn.disabled = true;
    btn.textContent = 'DELETING...';
    try {
      await apiFetch(`/api/tracks/${track.id}`, { method: 'DELETE' });
      close();
      await onDeleted();
    } catch (err) {
      close();
      alert(err.message || 'Could not delete track');
    }
  });
}

function openConfirmPlayedModal(track, { onConfirm }) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  const pts = getTrackPoints(track);
  const pickCount = Math.max(1, track.pickedByCount || 1);
  const otherPickers = getOtherPickers(track, store.state.user);
  const payoutText =
    pickCount <= 1
      ? `WORTH ${formatPts(pts, { signed: true })} · SOLO PICK!`
      : `WORTH ${formatPts(pts, { signed: true })} · SHARED BY ${pickCount} PLAYERS${
          otherPickers.length > 0 ? ` (${escapeHtml(otherPickers.join(', '))})` : ''
        }`;

  let keyHandler = null;
  const close = () => {
    if (keyHandler) {
      document.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    }
    root.innerHTML = '';
  };

  root.innerHTML = `
    <div class="modal-backdrop" id="confirm-played-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="confirm-played-title">
        <div class="modal-header">
          <h3 class="modal-title" id="confirm-played-title" style="color:var(--yellow);">HEARD IT LIVE?</h3>
          <button id="confirm-played-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>
        <div class="track-card" style="padding:12px 14px;margin-bottom:10px;">
          <div class="track-row-with-art">
            ${renderTrackArt(track, { size: 48 })}
            <div style="min-width:0;flex:1;">
              <div class="track-artist" style="font-size:20px;">${escapeHtml(track.artist)}</div>
              <div class="track-title">${escapeHtml(track.title)}</div>
            </div>
          </div>
        </div>
        <div class="verify-uniqueness-banner ${pickCount <= 1 ? 'verify-uniqueness-banner--solo' : 'verify-uniqueness-banner--shared'}" style="margin-bottom:14px;">
          ${payoutText}
        </div>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.45;">
          Press yes to confirm you heard this song being played live just now.
        </p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button id="confirm-played-no" type="button" class="btn btn-dark">NO</button>
          <button id="confirm-played-yes" type="button" class="btn btn-yellow">YES</button>
        </div>
      </div>
    </div>
  `;

  root.querySelector('#confirm-played-close')?.addEventListener('click', close);
  root.querySelector('#confirm-played-no')?.addEventListener('click', close);
  root.querySelector('#confirm-played-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'confirm-played-backdrop') close();
  });
  root.querySelector('#confirm-played-yes')?.addEventListener('click', () => {
    close();
    onConfirm();
  });

  keyHandler = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', keyHandler);
}

function triggerMarkPlayed(track, { onSyncNeeded }) {
  if (!store.state.liveMode) return;
  const latest = store.state.myTracks.find((t) => t.id === track.id);
  if (!latest || latest.played) return;
  const clientEventId = generateUuid();
  const playedAt = new Date().toISOString();
  const pts = getTrackPoints(track);
  const pickedByCount = Math.max(1, track.pickedByCount || 1);

  // Optimistic update
  const updatedTracks = store.state.myTracks.map((t) =>
    t.id === track.id ? { ...t, played: true, playedAt } : t
  );
  const myId = store.state.user?.id;
  const updatedBoard = store.state.leaderboard.map((row) =>
    row.id === myId
      ? {
          ...row,
          score: row.score + pts,
          playedCount: (row.playedCount ?? 0) + 1,
        }
      : row
  );
  store.setState({ myTracks: updatedTracks, leaderboard: updatedBoard });
  store.saveSnapshot();

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate([45, 30, 80]);
  }

  // Defer server sync for 5 seconds so accidental taps undone in time never trigger friends' banners
  enqueuePlayed(track.id, clientEventId, playedAt, 5000);

  showMemeModal({
    artist: track.artist,
    title: track.title,
    points: pts,
    pickedByCount,
  });
  showUndoToast({
    artist: track.artist,
    title: track.title,
    points: pts,
    durationMs: 5000,
    onUndo: () => {
      cancelQueuedPlayed(clientEventId);
      closeMemeModal();
      const revertedTracks = store.state.myTracks.map((t) =>
        t.id === track.id ? { ...t, played: false, playedAt: null } : t
      );
      const revertedBoard = store.state.leaderboard.map((row) =>
        row.id === myId
          ? {
              ...row,
              score: Math.max(0, row.score - pts),
              playedCount: Math.max(0, (row.playedCount ?? 1) - 1),
            }
          : row
      );
      store.setState({ myTracks: revertedTracks, leaderboard: revertedBoard });
      store.saveSnapshot();
      onSyncNeeded();
    },
  });
}

export function renderMyTracks(container, { refreshState }) {
  const {
    myTracks,
    draftLocked,
    liveMode,
    maxTracks,
    trackMode,
    raveFilter,
    pendingQueueCount,
    isOffline,
  } = store.state;

  const sortedTracks = sortTracksByAppearance(myTracks, getAvailableSlots());
  const effectiveMode = draftLocked ? 'rave' : trackMode;
  const totalCount = sortedTracks.length;
  const playedCount = sortedTracks.filter((t) => t.played).length;
  const earnedPoints = sortedTracks
    .filter((t) => t.played)
    .reduce((sum, t) => sum + getTrackPoints(t), 0);
  const potentialPoints = sortedTracks.reduce(
    (sum, t) => sum + getTrackPoints(t),
    0
  );
  const soloCount = sortedTracks.filter(
    (t) => Math.max(1, t.pickedByCount || 1) <= 1
  ).length;
  const sharedCount = totalCount - soloCount;
  const queuedIds = getQueuedTrackIds();

  let filteredRaveTracks = sortedTracks;
  if (raveFilter === 'left') {
    filteredRaveTracks = sortedTracks.filter((t) => !t.played);
  } else if (raveFilter === 'played') {
    filteredRaveTracks = sortedTracks.filter((t) => t.played);
  }

  const counterLabel =
    effectiveMode === 'draft' ? 'PRE-EVENT DRAFT' : 'LIVE SCORE';
  const counterText =
    effectiveMode === 'draft'
      ? `${totalCount} / ${maxTracks}`
      : `${earnedPoints} PTS`;
  const pct =
    effectiveMode === 'draft'
      ? Math.min(100, Math.round((totalCount / maxTracks) * 100))
      : potentialPoints > 0
        ? Math.min(100, Math.round((earnedPoints / potentialPoints) * 100))
        : 0;
  const counterSub =
    effectiveMode === 'draft'
      ? totalCount > 0
        ? `MAX POTENTIAL: ${potentialPoints} PTS · ${soloCount} SOLO · ${sharedCount} SHARED`
        : `${BASE_TRACK_POINTS} PTS SOLO · SHARED PICKS SPLIT ${BASE_TRACK_POINTS} PTS`
      : `${playedCount} / ${totalCount || maxTracks} HEARD · MAX ${potentialPoints} PTS`;

  const modeDescription =
    effectiveMode === 'draft'
      ? `Paste Spotify links for up to ${maxTracks} tracks you expect to hear at Thunderdome. Solo picks score ${BASE_TRACK_POINTS} PTS — shared picks split ${BASE_TRACK_POINTS} PTS among everyone who picked them. Anyone can play any track!`
      : liveMode
        ? 'Hear one of your tracks being played live? Tap it below and confirm to score its points.'
        : 'Live mode is currently locked by the admin. You can browse your tracks here — tap-to-score unlocks once live mode is activated.';

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">MY TRACKS</h1>
      </div>
      ${draftLocked
      ? `<span class="badge badge-danger">🔒 DRAFT LOCKED</span>`
      : ''
    }
    </div>
    <p class="page-description">${escapeHtml(modeDescription)}</p>

    <div class="segmented-toggle" role="tablist" aria-label="Track view mode">
      <button
        id="mode-draft-btn"
        type="button"
        class="segmented-btn ${effectiveMode === 'draft' ? 'active' : ''}"
        ${draftLocked ? 'disabled title="Admin locked track editing for the event"' : ''}
      >
        ${draftLocked ? '🔒 DRAFT LOCKED' : 'DRAFT'}
      </button>
      <button
        id="mode-rave-btn"
        type="button"
        class="segmented-btn ${effectiveMode === 'rave' ? 'active' : ''}"
      >
        LIVE
      </button>
    </div>

    ${effectiveMode === 'rave' && !liveMode
      ? `
      <div class="status-strip status-strip--dark" style="margin-bottom:12px;">
        <span>🔒 LIVE MODE LOCKED — TAP TO SCORE DISABLED</span>
      </div>
    `
      : ''
    }

    ${isOffline || pendingQueueCount > 0
      ? `
      <div class="status-strip ${isOffline ? 'status-strip--danger' : 'status-strip--dark'}" style="margin-bottom:12px;">
        <span>
          ${isOffline
        ? `OFFLINE — ${pendingQueueCount} TAP${pendingQueueCount === 1 ? '' : 'S'} QUEUED`
        : `PENDING SYNC (${pendingQueueCount}) — AUTO-RETRY ACTIVE`
      }
        </span>
      </div>
    `
      : ''
    }

    <div class="counter-panel">
      <div class="counter-top">
        <span class="counter-label">${counterLabel}</span>
        <span class="counter-value">${counterText}</span>
      </div>
      <div class="counter-bar-track">
        <div class="counter-bar-fill" style="width:${pct}%"></div>
      </div>
      <div class="counter-sub">${counterSub}</div>
    </div>

    ${effectiveMode === 'draft'
      ? `
      <div style="margin-bottom:14px;">
        <button
          id="add-track-btn"
          type="button"
          class="btn btn-yellow btn-block"
          ${totalCount >= maxTracks ? 'disabled' : ''}
        >
          ${totalCount > maxTracks ? `${totalCount} / ${maxTracks} — OVER LIMIT` : totalCount === maxTracks ? `${maxTracks} / ${maxTracks} — LOCKED & LOADED` : '+ ADD TRACK'}
        </button>
      </div>

      ${sortedTracks.length === 0
        ? `
        <div class="empty-state">
          <div class="empty-state-title">NO TRACKS PICKED YET</div>
          <p style="margin:0;">Tap <strong>+ ADD TRACK</strong> above and paste Spotify track links to build your ${maxTracks}-track Thunderdome bingo sheet.</p>
        </div>
      `
        : `
        <div class="track-list">
          ${sortedTracks
          .map((track) => {
            const playBtn = renderPlayActionButton(track);
            const pts = getTrackPoints(track);
            const pickCount = Math.max(1, track.pickedByCount || 1);
            const otherPickers = getOtherPickers(track, store.state.user);
            const ptsBadge = `<span class="badge ${pickCount <= 1 ? 'badge-solo' : 'badge-shared'}">${pts} ${pts === 1 ? 'PT' : 'PTS'} · ${pickCount <= 1 ? 'SOLO' : `${pickCount} PICKS`}</span>`;
            const sharedNote =
              otherPickers.length > 0
                ? `<div class="shared-with-note">Shared with ${escapeHtml(otherPickers.join(', '))}</div>`
                : '';
            return `
              <div class="track-card track-card--draft ${track.played ? 'track-card--played' : ''}">
                <div class="track-main">
                  <div class="track-row-with-art" style="flex:1;">
                    ${renderTrackArt(track, { size: 60 })}
                    <div style="min-width:0;flex:1;">
                      <div class="track-artist">${escapeHtml(track.artist)}</div>
                      <div class="track-title">${escapeHtml(track.title)}</div>
                      <div class="track-meta-row" style="margin-top:6px;">
                        ${ptsBadge}
                      </div>
                      ${sharedNote}
                    </div>
                  </div>
                  ${track.played ? `<span class="played-stamp">HEARD IT! +${pts}</span>` : ''}
                </div>

                <div class="track-actions-row">
                  <div class="track-btn-group" style="flex-wrap:wrap;">
                    ${playBtn}
                    <button
                      type="button"
                      class="badge ${track.expectedSlot ? 'badge-yellow-outline' : 'badge-dark'} track-slot-btn"
                      data-pick-slot="${track.id}"
                    >
                      ${
                        track.expectedSlot
                          ? `SET: ${escapeHtml(track.expectedSlot.artist)} · ${escapeHtml(track.expectedSlot.startTime)} ▾`
                          : '+ PREDICT SET'
                      }
                    </button>
                  </div>
                  <div class="track-btn-group">
                    <button type="button" class="btn btn-dark btn-sm" data-edit-track="${track.id}">
                      EDIT
                    </button>
                    <button type="button" class="btn btn-danger btn-sm" data-delete-track="${track.id}">
                      DEL
                    </button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}
        </div>
      `
      }
    `
      : `
      <div class="segmented-toggle" style="margin-bottom:12px;" role="tablist" aria-label="Game track filter">
        <button type="button" class="segmented-btn ${raveFilter === 'all' ? 'active' : ''}" data-rave-filter="all">
          ALL (${totalCount})
        </button>
        <button type="button" class="segmented-btn ${raveFilter === 'left' ? 'active' : ''}" data-rave-filter="left">
          LEFT (${totalCount - playedCount})
        </button>
        <button type="button" class="segmented-btn ${raveFilter === 'played' ? 'active' : ''}" data-rave-filter="played">
          HEARD (${playedCount})
        </button>
      </div>

      ${filteredRaveTracks.length === 0
        ? `
        <div class="empty-state">
          <div class="empty-state-title">
            ${totalCount === 0 ? 'NO TRACKS DRAFTED' : raveFilter === 'left' ? 'ALL TRACKS HEARD! 🔥' : 'NO TRACKS HEARD YET'}
          </div>
          <p style="margin:0;">
            ${totalCount === 0 ? `Switch to DRAFT mode before lock to add your ${maxTracks} tracks.` : liveMode ? 'Tap any track card when you hear it live and confirm to score.' : 'Live mode is locked — scoring unlocks when the admin activates live mode.'}
          </p>
        </div>
      `
        : `
        <div class="track-list">
          ${filteredRaveTracks
          .map((track) => {
            const isQueued = queuedIds.has(track.id);
            const canTapToScore = liveMode && !track.played;
            const playBtn = renderPlayActionButton(track, { stopCardClick: true });
            const pts = getTrackPoints(track);
            const pickCount = Math.max(1, track.pickedByCount || 1);
            const otherPickers = getOtherPickers(track, store.state.user);
            const ptsBadge = `<span class="badge ${pickCount <= 1 ? 'badge-solo' : 'badge-shared'}">${pts} ${pts === 1 ? 'PT' : 'PTS'} · ${pickCount <= 1 ? 'SOLO' : `${pickCount} PICKS`}</span>`;
            const sharedNote =
              otherPickers.length > 0
                ? `<div class="shared-with-note">Shared with ${escapeHtml(otherPickers.join(', '))}</div>`
                : '';
            return `
              <div
                class="track-card track-card--rave ${track.played ? 'track-card--played' : !liveMode ? 'track-card--locked' : ''}"
                data-rave-card="${track.id}"
                tabindex="${canTapToScore ? '0' : '-1'}"
                ${canTapToScore ? 'role="button"' : ''}
                ${!track.played && !liveMode ? 'aria-disabled="true"' : ''}
                aria-label="${escapeHtml(track.artist)} ${escapeHtml(track.title)}${track.played ? ' (heard it)' : liveMode ? ' (tap to confirm heard)' : ' (scoring locked)'}"
              >
                <div class="track-card-inner">
                  <div class="track-main">
                    <div class="track-row-with-art" style="flex:1;">
                      ${renderTrackArt(track, { size: 58 })}
                      <div style="min-width:0;flex:1;">
                        <div class="track-artist">${escapeHtml(track.artist)}</div>
                        <div class="track-title">${escapeHtml(track.title)}</div>
                        <div class="track-meta-row" style="margin-top:6px;">
                          ${ptsBadge}
                          ${renderSetBadge(track.expectedSlot)}
                          ${playBtn}
                          ${isQueued
                  ? `<span class="badge badge-danger">SYNC QUEUED</span>`
                  : ''
                }
                        </div>
                        ${sharedNote}
                      </div>
                    </div>
                    ${track.played
                ? `<span class="played-stamp">HEARD IT! +${pts}</span>`
                : liveMode
                  ? `<span class="badge badge-yellow-outline">HEARD IT!</span>`
                  : `<span class="badge badge-dark">🔒 LOCKED</span>`
              }
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}
        </div>
      `
      }
    `
    }
  `;

  container.querySelector('#mode-draft-btn')?.addEventListener('click', () => {
    if (!store.state.draftLocked) {
      store.setState({ trackMode: 'draft' });
    }
  });
  container.querySelector('#mode-rave-btn')?.addEventListener('click', () => {
    store.setState({ trackMode: 'rave' });
  });

  container.querySelector('#add-track-btn')?.addEventListener('click', () => {
    openTrackFormModal({ onSaved: refreshState });
  });

  bindPlayButtons(container, myTracks);
  syncPlayButtons();

  container.querySelectorAll('[data-pick-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.pickSlot);
      const track = myTracks.find((t) => t.id === id);
      if (track) openSlotSelectModal(track, { onSaved: refreshState });
    });
  });

  container.querySelectorAll('[data-edit-track]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.editTrack);
      const track = myTracks.find((t) => t.id === id);
      if (track) openTrackFormModal({ track, onSaved: refreshState });
    });
  });

  container.querySelectorAll('[data-delete-track]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.deleteTrack);
      const track = myTracks.find((t) => t.id === id);
      if (track) openDeleteConfirmModal(track, refreshState);
    });
  });

  container.querySelectorAll('[data-rave-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.setState({ raveFilter: btn.dataset.raveFilter });
    });
  });

  // Tap-to-confirm modal on Game cards
  container.querySelectorAll('[data-rave-card]').forEach((card) => {
    const id = Number(card.dataset.raveCard);
    const track = myTracks.find((t) => t.id === id);
    if (!liveMode || !track || track.played) return;

    const openConfirm = () => {
      openConfirmPlayedModal(track, {
        onConfirm: () => triggerMarkPlayed(track, { onSyncNeeded: refreshState }),
      });
    };

    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-no-card-click]')) return;
      openConfirm();
    });

    // Keyboard accessibility
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openConfirm();
      }
    });
  });
}
