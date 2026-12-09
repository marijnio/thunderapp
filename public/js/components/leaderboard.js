import { apiFetch } from '../api.js';
import { store } from '../state.js';
import {
  escapeHtml,
  safeExternalUrl,
  sortTracksByAppearance,
} from '../utils.js';
import { renderAvatar } from './avatar.js';
import {
  bindPlayButtons,
  renderTrackArt,
  syncPlayButtons,
} from './spotifyPlayer.js';

async function openPlayerModal(playerId, fallbackName) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" id="player-modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="modal-title">${escapeHtml(fallbackName)}</h3>
          <button id="player-modal-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>
        <div style="padding:20px;text-align:center;color:var(--muted);">Loading tracklist...</div>
      </div>
    </div>
  `;

  const close = () => {
    root.innerHTML = '';
  };
  root.querySelector('#player-modal-close')?.addEventListener('click', close);
  root.querySelector('#player-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'player-modal-backdrop') close();
  });

  try {
    const data = await apiFetch(`/api/players/${playerId}/tracks`);
    if (!root.querySelector('#player-modal-backdrop')) return;

    const { player } = data;
    const slots =
      Array.isArray(store.state.timetableSlots) && store.state.timetableSlots.length > 0
        ? store.state.timetableSlots
        : store.state.timetable?.slots || [];
    const tracks = sortTracksByAppearance(data.tracks || [], slots);
    root.innerHTML = `
      <div class="modal-backdrop" id="player-modal-backdrop">
        <div class="modal-panel" role="dialog" aria-modal="true">
          <div class="modal-header">
            <div style="display:flex;align-items:center;gap:12px;min-width:0;">
              ${renderAvatar({
                username: player.displayName || player.username,
                avatarUrl: player.avatarUrl || '',
                size: 42,
                isMe: store.state.user?.id === player.id,
              })}
              <div style="min-width:0;">
                <h3 class="modal-title">${escapeHtml(player.displayName || player.username)}</h3>
                <div class="font-mono" style="font-size:13px;color:var(--yellow);">
                  SCORE ${player.score} / ${player.maxTracks} · ${player.totalTracks} PICKED
                </div>
              </div>
            </div>
            <button id="player-modal-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
          </div>

          ${
            tracks.length === 0
              ? `
            <div class="empty-state">
              <div class="empty-state-title">NO TRACKS YET</div>
              <p style="margin:0;">${escapeHtml(player.displayName || player.username)} hasn't picked any tracks yet.</p>
            </div>
          `
              : `
            <div class="track-list">
              ${tracks
                .map((t) => {
                  const safeUrl = safeExternalUrl(t.listenUrl);
                  const playBtn = t.spotifyTrackId
                    ? `<button type="button" class="badge badge-yellow-outline track-play-btn" data-play-spotify="${escapeHtml(t.spotifyTrackId)}">▶ SPOTIFY PREVIEW</button>`
                    : safeUrl
                      ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="badge badge-yellow-outline">▶ LISTEN ↗</a>`
                      : '';
                  const setBadge = t.expectedSlot
                    ? `<span class="badge badge-dark">SET: ${escapeHtml(t.expectedSlot.artist)} · ${escapeHtml(t.expectedSlot.startTime)}</span>`
                    : '';
                  return `
                  <div class="track-card ${t.played ? 'track-card--played' : ''}" style="padding:12px;">
                    <div class="track-main">
                      <div class="track-row-with-art" style="flex:1;">
                        ${renderTrackArt(t, { size: 52 })}
                        <div style="min-width:0;flex:1;">
                          <div class="track-artist" style="font-size:19px;">${escapeHtml(t.artist)}</div>
                          <div class="track-title" style="font-size:14px;">${escapeHtml(t.title)}</div>
                          ${
                            playBtn || setBadge
                              ? `<div class="track-meta-row" style="margin-top:6px;">${setBadge}${playBtn}</div>`
                              : ''
                          }
                        </div>
                      </div>
                      ${t.played ? `<span class="played-stamp" style="font-size:14px;">HEARD IT!</span>` : ''}
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          `
          }
        </div>
      </div>
    `;

    bindPlayButtons(root, tracks);
    syncPlayButtons();
    root.querySelector('#player-modal-close')?.addEventListener('click', close);
    root.querySelector('#player-modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'player-modal-backdrop') close();
    });
  } catch (err) {
    const panel = root.querySelector('.modal-panel');
    if (panel) {
      panel.innerHTML = `
        <div class="modal-header">
          <h3 class="modal-title">${escapeHtml(fallbackName)}</h3>
          <button id="player-modal-close" type="button" class="icon-circle-btn">✕</button>
        </div>
        <div class="form-error">${escapeHtml(err.message || 'Could not load player tracks')}</div>
      `;
      root.querySelector('#player-modal-close')?.addEventListener('click', close);
    }
  }
}

export function renderLeaderboard(container) {
  const { leaderboard, user, maxTracks, isOffline } = store.state;

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">LEADERBOARD</h1>
        <p class="page-subtitle">Tap any player to inspect their ${maxTracks} tracks</p>
      </div>
      ${
        isOffline
          ? `<span class="badge badge-danger leaderboard-status-badge">OFFLINE</span>`
          : ''
      }
    </div>

    ${
      leaderboard.length === 0
        ? `
      <div class="empty-state">
        <div class="empty-state-title">NO PLAYERS FOUND</div>
      </div>
    `
        : `
      <div class="leaderboard-list">
        ${leaderboard
          .map((player) => {
            const rowMaxTracks = player.maxTracks || maxTracks || 10;
            const pct = Math.min(
              100,
              Math.round((player.score / rowMaxTracks) * 100)
            );
            const isMe = user && player.id === user.id;
            return `
            <button
              type="button"
              class="leader-row ${isMe ? 'leader-row--me' : ''}"
              data-player-id="${player.id}"
              data-player-name="${escapeHtml(player.displayName || player.username)}"
            >
              <div class="leader-top">
                <div class="leader-left">
                  <span class="leader-rank ${player.rank === 1 && player.score > 0 ? 'leader-rank--top' : ''}">
                    #${player.rank}
                  </span>
                  ${renderAvatar({
                    username: player.displayName || player.username,
                    avatarUrl: player.avatarUrl || '',
                    size: 36,
                    isMe,
                  })}
                  <div class="leader-info">
                    <div class="leader-name">
                      ${escapeHtml(player.displayName || player.username)}
                      ${isMe ? `<span class="badge badge-yellow" style="vertical-align:middle;margin-left:6px;">YOU</span>` : ''}
                    </div>
                    <div class="leader-meta">
                      ${player.totalTracks} / ${rowMaxTracks} tracks picked · Tap to inspect
                    </div>
                  </div>
                </div>
                <div class="leader-score-block">
                  <span class="leader-score-label">SCORE</span>
                  <span class="leader-score">${player.score}/${rowMaxTracks}</span>
                </div>
              </div>
              <div class="leader-bar">
                <div class="leader-bar-fill" style="width:${pct}%"></div>
              </div>
            </button>
          `;
          })
          .join('')}
      </div>
    `
    }
  `;

  container.querySelectorAll('[data-player-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openPlayerModal(Number(btn.dataset.playerId), btn.dataset.playerName);
    });
  });
}
