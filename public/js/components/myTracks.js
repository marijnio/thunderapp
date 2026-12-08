import {
  apiFetch,
  cancelQueuedPlayed,
  enqueuePlayed,
  getQueuedTrackIds,
} from '../api.js';
import { store } from '../state.js';
import { escapeHtml, generateUuid, safeExternalUrl } from '../utils.js';
import { closeMemeModal, showMemeModal } from './memeModal.js';
import { showUndoToast } from './notifications.js';

function openPickersModal(track) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  const users = Array.isArray(track.pickedByUsers) ? track.pickedByUsers : [];
  root.innerHTML = `
    <div class="modal-backdrop" id="pickers-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="modal-title">PICKED BY ${users.length}</h3>
          <button id="pickers-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>
        <div style="margin-bottom:12px;">
          <div class="track-artist">${escapeHtml(track.artist)}</div>
          <div class="track-title">${escapeHtml(track.title)}</div>
        </div>
        <div class="track-list">
          ${users
            .map(
              (u) => `
            <div class="track-card" style="padding:12px 14px;display:flex;align-items:center;justify-content:space-between;">
              <span class="font-display" style="font-size:20px;font-weight:800;">${escapeHtml(u)}</span>
              <span class="badge badge-yellow-outline">LOCKED IN</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  const close = () => {
    root.innerHTML = '';
  };
  root.querySelector('#pickers-close')?.addEventListener('click', close);
  root.querySelector('#pickers-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'pickers-backdrop') close();
  });
}

function openTrackFormModal({ track = null, onSaved }) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  const isEdit = Boolean(track);
  const myKeys = new Set(store.state.myTracks.map((t) => t.trackKey));
  const suggestions = (store.state.groupSuggestions || []).filter(
    (s) => !myKeys.has(s.trackKey)
  );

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
            <label class="field-label" for="track-artist-input">Artist *</label>
            <input
              id="track-artist-input"
              type="text"
              class="field-input"
              maxlength="120"
              required
              value="${escapeHtml(track?.artist || '')}"
              placeholder="e.g. Neophyte"
            />
          </div>

          <div class="field-group">
            <label class="field-label" for="track-title-input">Track Title *</label>
            <input
              id="track-title-input"
              type="text"
              class="field-input"
              maxlength="160"
              required
              value="${escapeHtml(track?.title || '')}"
              placeholder="e.g. Braincracking"
            />
          </div>

          <div class="field-group">
            <label class="field-label" for="track-url-input">Listen URL (Optional)</label>
            <input
              id="track-url-input"
              type="url"
              class="field-input"
              maxlength="500"
              value="${escapeHtml(track?.listenUrl || '')}"
              placeholder="https://open.spotify.com/... or YouTube"
            />
          </div>

          ${
            !isEdit && suggestions.length > 0
              ? `
            <div class="field-group">
              <div class="field-label">Or Copy a Friend's Pick</div>
              <div class="suggestion-chips">
                ${suggestions
                  .slice(0, 10)
                  .map(
                    (s, idx) => `
                  <button type="button" class="suggestion-chip" data-suggest-idx="${idx}">
                    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                      <strong class="font-display" style="font-size:16px;">${escapeHtml(s.artist)}</strong>
                      <span style="color:var(--muted);font-size:13px;"> — ${escapeHtml(s.title)}</span>
                    </span>
                    <span class="badge badge-yellow-outline" style="flex-shrink:0;">
                      PICKED BY ${s.pickedByCount}
                    </span>
                  </button>
                `
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <button id="track-modal-submit" type="submit" class="btn btn-yellow btn-block">
            ${isEdit ? 'SAVE CHANGES' : 'ADD TO MY 15'}
          </button>
        </form>
      </div>
    </div>
  `;

  const close = () => {
    root.innerHTML = '';
  };

  const artistInput = root.querySelector('#track-artist-input');
  const titleInput = root.querySelector('#track-title-input');
  const urlInput = root.querySelector('#track-url-input');
  const errorBox = root.querySelector('#track-modal-error');
  const submitBtn = root.querySelector('#track-modal-submit');

  root.querySelector('#track-modal-close')?.addEventListener('click', close);
  root.querySelector('#track-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'track-modal-backdrop') close();
  });

  root.querySelectorAll('[data-suggest-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.suggestIdx);
      const item = suggestions[idx];
      if (!item) return;
      artistInput.value = item.artist;
      titleInput.value = item.title;
      urlInput.value = item.listenUrl || '';
    });
  });

  root.querySelector('#track-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    const artist = artistInput.value.trim();
    const title = titleInput.value.trim();
    const listenUrl = urlInput.value.trim();

    if (!artist || !title) {
      errorBox.textContent = 'Artist and Track Title are required.';
      errorBox.hidden = false;
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'SAVING...';

    try {
      if (isEdit) {
        await apiFetch(`/api/tracks/${track.id}`, {
          method: 'PUT',
          body: { artist, title, listenUrl },
        });
      } else {
        await apiFetch('/api/tracks', {
          method: 'POST',
          body: { artist, title, listenUrl },
        });
      }
      close();
      await onSaved();
    } catch (err) {
      errorBox.textContent = err.message || 'Could not save track.';
      errorBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'SAVE CHANGES' : 'ADD TO MY 15';
    }
  });

  artistInput?.focus();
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
          Remove <strong>${escapeHtml(track.artist)} — ${escapeHtml(track.title)}</strong> from your 15 picks?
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
          <h3 class="modal-title" id="confirm-played-title" style="color:var(--yellow);">TRACK PLAYED?</h3>
          <button id="confirm-played-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>
        <div class="track-card" style="padding:12px 14px;margin-bottom:14px;">
          <div class="track-artist" style="font-size:20px;">${escapeHtml(track.artist)}</div>
          <div class="track-title">${escapeHtml(track.title)}</div>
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
  const latest = store.state.myTracks.find((t) => t.id === track.id);
  if (!latest || latest.played) return;
  const clientEventId = generateUuid();
  const playedAt = new Date().toISOString();

  // Optimistic update
  const updatedTracks = store.state.myTracks.map((t) =>
    t.id === track.id ? { ...t, played: true, playedAt } : t
  );
  const myId = store.state.user?.id;
  const updatedBoard = store.state.leaderboard.map((row) =>
    row.id === myId ? { ...row, score: row.score + 1 } : row
  );
  store.setState({ myTracks: updatedTracks, leaderboard: updatedBoard });
  store.saveSnapshot();

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate([45, 30, 80]);
  }

  // Defer server sync for 5 seconds so accidental taps undone in time never trigger friends' banners
  enqueuePlayed(track.id, clientEventId, playedAt, 5000);

  showMemeModal({ artist: track.artist, title: track.title });
  showUndoToast({
    artist: track.artist,
    title: track.title,
    durationMs: 5000,
    onUndo: () => {
      cancelQueuedPlayed(clientEventId);
      closeMemeModal();
      const revertedTracks = store.state.myTracks.map((t) =>
        t.id === track.id ? { ...t, played: false, playedAt: null } : t
      );
      const revertedBoard = store.state.leaderboard.map((row) =>
        row.id === myId ? { ...row, score: Math.max(0, row.score - 1) } : row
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
    maxTracks,
    trackMode,
    raveFilter,
    pendingQueueCount,
    isOffline,
  } = store.state;

  const effectiveMode = draftLocked ? 'rave' : trackMode;
  const totalCount = myTracks.length;
  const playedCount = myTracks.filter((t) => t.played).length;
  const queuedIds = getQueuedTrackIds();

  let filteredRaveTracks = myTracks;
  if (raveFilter === 'left') {
    filteredRaveTracks = myTracks.filter((t) => !t.played);
  } else if (raveFilter === 'played') {
    filteredRaveTracks = myTracks.filter((t) => t.played);
  }

  const counterLabel =
    effectiveMode === 'draft' ? 'PRE-EVENT DRAFT' : 'LIVE SCORE';
  const counterText =
    effectiveMode === 'draft'
      ? `${totalCount} / ${maxTracks}`
      : `${playedCount} / ${totalCount || maxTracks}`;
  const pct =
    effectiveMode === 'draft'
      ? Math.min(100, Math.round((totalCount / maxTracks) * 100))
      : totalCount > 0
        ? Math.min(100, Math.round((playedCount / totalCount) * 100))
        : 0;

  const modeDescription =
    effectiveMode === 'draft'
      ? `Pick up to ${maxTracks} tracks you expect to hear at Thunderdome. When the event starts, switch to Game and tap a track whenever you hear it played live to score a point.`
      : 'Hear one of your tracks being played live? Tap it below and confirm to score a point.';

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">MY TRACKS</h1>
      </div>
      ${
        draftLocked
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
        ⚡ GAME
      </button>
    </div>

    ${
      isOffline || pendingQueueCount > 0
        ? `
      <div class="status-strip ${isOffline ? 'status-strip--danger' : 'status-strip--dark'}" style="margin-bottom:12px;">
        <span>
          ${
            isOffline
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
    </div>

    ${
      effectiveMode === 'draft'
        ? `
      <div style="margin-bottom:14px;">
        <button
          id="add-track-btn"
          type="button"
          class="btn btn-yellow btn-block"
          ${totalCount >= maxTracks ? 'disabled' : ''}
        >
          ${totalCount >= maxTracks ? `${maxTracks} / ${maxTracks} — LOCKED & LOADED` : '+ ADD TRACK'}
        </button>
      </div>

      ${
        myTracks.length === 0
          ? `
        <div class="empty-state">
          <div class="empty-state-title">NO TRACKS PICKED YET</div>
          <p style="margin:0;">Tap <strong>+ ADD TRACK</strong> above to build your 15-track Thunderdome bingo sheet.</p>
        </div>
      `
          : `
        <div class="track-list">
          ${myTracks
            .map((track) => {
              const safeUrl = safeExternalUrl(track.listenUrl);
              return `
              <div class="track-card track-card--draft ${track.played ? 'track-card--played' : ''}">
                <div class="track-main">
                  <div style="min-width:0;">
                    <div class="track-artist">${escapeHtml(track.artist)}</div>
                    <div class="track-title">${escapeHtml(track.title)}</div>
                  </div>
                  ${track.played ? `<span class="played-stamp">PLAYED</span>` : ''}
                </div>

                <div class="track-meta-row">
                  <button
                    type="button"
                    class="badge ${track.pickedByCount > 1 ? 'badge-yellow' : 'badge-dark'}"
                    data-show-pickers="${track.id}"
                  >
                    PICKED BY ${track.pickedByCount}
                  </button>
                  ${
                    safeUrl
                      ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="badge badge-yellow-outline">▶ LISTEN ↗</a>`
                      : ''
                  }
                </div>

                <div class="track-actions-row">
                  <span style="font-size:12px;color:var(--muted);">
                    ${track.pickedByCount > 1 ? 'Shared with crew' : 'Unique pick'}
                  </span>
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
          PLAYED (${playedCount})
        </button>
      </div>

      ${
        filteredRaveTracks.length === 0
          ? `
        <div class="empty-state">
          <div class="empty-state-title">
            ${totalCount === 0 ? 'NO TRACKS DRAFTED' : raveFilter === 'left' ? 'ALL TRACKS PLAYED! 🔥' : 'NO PLAYED TRACKS YET'}
          </div>
          <p style="margin:0;">
            ${totalCount === 0 ? 'Switch to DRAFT mode before lock to add your 15 tracks.' : 'Tap any track card when you hear it live and confirm to score.'}
          </p>
        </div>
      `
          : `
        <div class="track-list">
          ${filteredRaveTracks
            .map((track) => {
              const safeUrl = safeExternalUrl(track.listenUrl);
              const isQueued = queuedIds.has(track.id);
              return `
              <div
                class="track-card track-card--rave ${track.played ? 'track-card--played' : ''}"
                data-rave-card="${track.id}"
                tabindex="${track.played ? '-1' : '0'}"
                role="button"
                aria-label="${escapeHtml(track.artist)} ${escapeHtml(track.title)}${track.played ? ' (already played)' : ' (tap to confirm played)'}"
              >
                <div class="track-card-inner">
                  <div class="track-main">
                    <div style="min-width:0;">
                      <div class="track-artist">${escapeHtml(track.artist)}</div>
                      <div class="track-title">${escapeHtml(track.title)}</div>
                    </div>
                    ${
                      track.played
                        ? `<span class="played-stamp">PLAYED +1</span>`
                        : `<span class="badge badge-yellow-outline">TAP TO SCORE</span>`
                    }
                  </div>
                  <div class="track-meta-row">
                    <button
                      type="button"
                      class="badge ${track.pickedByCount > 1 ? 'badge-yellow' : 'badge-dark'}"
                      data-no-card-click
                      data-show-pickers="${track.id}"
                    >
                      PICKED BY ${track.pickedByCount}
                    </button>
                    ${
                      safeUrl
                        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="badge badge-yellow-outline" data-no-card-click>▶ LISTEN ↗</a>`
                        : ''
                    }
                    ${
                      isQueued
                        ? `<span class="badge badge-danger">SYNC QUEUED</span>`
                        : ''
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

  container.querySelectorAll('[data-show-pickers]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.showPickers);
      const track = myTracks.find((t) => t.id === id);
      if (track) openPickersModal(track);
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
    if (!track || track.played) return;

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
