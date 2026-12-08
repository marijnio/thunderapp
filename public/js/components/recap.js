import { apiFetch } from '../api.js';
import { store } from '../state.js';
import { escapeHtml, safeExternalUrl } from '../utils.js';

async function copyTextSafe(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for non-HTTPS LAN access
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

function drawRecap(container, data) {
  const { winners, topScore, standings, stats, popularHits, unplayedTracks, shareText } = data;

  let winnerHeadline = 'NO SCORE YET';
  if (winners.length === 1) {
    winnerHeadline = winners[0].username;
  } else if (winners.length > 1) {
    winnerHeadline = winners.map((w) => w.username).join(' & ');
  }

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">NIGHT RECAP</h1>
        <p class="page-subtitle">Post-event standings & unplayed tracks</p>
      </div>
    </div>

    <div class="winner-card">
      <div class="winner-kicker">
        ${winners.length > 1 ? '🏆 TIE WINNERS' : '🏆 CHAMPION'}
      </div>
      <div class="winner-names">${escapeHtml(winnerHeadline)}</div>
      <div class="font-mono" style="font-size:18px;color:var(--yellow);font-weight:700;">
        ${topScore} / 15 TRACKS PLAYED
      </div>
    </div>

    <div style="margin-bottom:14px;">
      <button id="recap-copy-btn" type="button" class="btn btn-yellow btn-block">
        COPY FOR GROUP CHAT
      </button>
    </div>

    <div class="stats-grid">
      <div class="stat-tile">
        <div class="stat-value">${stats.groupHitRatePct}%</div>
        <div class="stat-label">Group Hit Rate (${stats.totalPlayed}/${stats.totalPicks})</div>
      </div>
      <div class="stat-tile">
        <div class="stat-value">${stats.uniqueHitRatePct}%</div>
        <div class="stat-label">Unique Hits (${stats.uniqueTracksPlayed}/${stats.uniqueTracksPicked})</div>
      </div>
    </div>

    <h2 class="section-heading">FINAL STANDINGS</h2>
    <div class="leaderboard-list" style="margin-bottom:16px;">
      ${standings
        .map(
          (p) => `
        <div class="leader-row" style="cursor:default;">
          <div class="leader-top">
            <div class="leader-left">
              <span class="leader-rank ${p.rank === 1 && p.score > 0 ? 'leader-rank--top' : ''}">#${p.rank}</span>
              <span class="leader-name">${escapeHtml(p.username)}</span>
            </div>
            <span class="leader-score">${p.score}/${p.maxTracks}</span>
          </div>
        </div>
      `
        )
        .join('')}
    </div>

    ${
      popularHits.length > 0
        ? `
      <h2 class="section-heading">CROWD FAVORITES PLAYED (${popularHits.length})</h2>
      <div class="track-list" style="margin-bottom:16px;">
        ${popularHits
          .map(
            (t) => `
          <div class="track-card track-card--played" style="padding:12px 14px;">
            <div class="track-main">
              <div>
                <div class="track-artist" style="font-size:19px;">${escapeHtml(t.artist)}</div>
                <div class="track-title">${escapeHtml(t.title)}</div>
              </div>
              <span class="badge badge-yellow">HIT BY ${t.playedBy.length}/${t.pickedBy.length}</span>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `
        : ''
    }

    <h2 class="section-heading">UNPLAYED TRACKS (${unplayedTracks.length})</h2>
    ${
      unplayedTracks.length === 0
        ? `
      <div class="empty-state">
        <div class="empty-state-title">ZERO UNPLAYED TRACKS</div>
        <p style="margin:0;">Every predicted track got dropped (or no tracks drafted yet).</p>
      </div>
    `
        : `
      <div class="track-list">
        ${unplayedTracks
          .map((t) => {
            const safeUrl = safeExternalUrl(t.listenUrl);
            return `
            <div class="track-card" style="padding:12px 14px;">
              <div class="track-main">
                <div style="min-width:0;">
                  <div class="track-artist" style="font-size:19px;">${escapeHtml(t.artist)}</div>
                  <div class="track-title">${escapeHtml(t.title)}</div>
                </div>
                <span class="badge badge-dark">0 PTS</span>
              </div>
              <div class="track-meta-row">
                <span class="badge badge-yellow-outline">
                  PICKED BY ${escapeHtml(t.pickedBy.join(', '))}
                </span>
                ${
                  safeUrl
                    ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="badge badge-dark">▶ LISTEN ↗</a>`
                    : ''
                }
              </div>
            </div>
          `;
          })
          .join('')}
      </div>
    `
    }

    <h2 class="section-heading">SHAREABLE TEXT</h2>
    <pre id="recap-share-preview" class="form-card font-mono" style="white-space:pre-wrap;font-size:12px;color:#d6d6dc;margin:0;">${escapeHtml(shareText)}</pre>
  `;

  const copyBtn = container.querySelector('#recap-copy-btn');
  copyBtn?.addEventListener('click', async () => {
    const ok = await copyTextSafe(shareText);
    copyBtn.textContent = ok ? '✓ COPIED TO CLIPBOARD!' : 'SELECT & COPY TEXT BELOW';
    setTimeout(() => {
      if (copyBtn.isConnected) {
        copyBtn.textContent = 'COPY FOR GROUP CHAT';
      }
    }, 2500);
  });
}

export async function renderRecap(container) {
  container.innerHTML = `
    <div class="page-title-row">
      <h1 class="page-title">NIGHT RECAP</h1>
    </div>
    <div class="empty-state">Crunching Thunderdome numbers...</div>
  `;

  try {
    const data = await apiFetch('/api/recap');
    store.setState({ recap: data });
    if (store.state.activeTab === 'recap') {
      drawRecap(container, data);
    }
  } catch (err) {
    container.innerHTML = `<div class="form-error">${escapeHtml(err.message || 'Could not load recap')}</div>`;
  }
}
