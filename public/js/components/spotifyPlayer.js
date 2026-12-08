import { escapeHtml, safeExternalUrl } from '../utils.js';

let activeTrack = null;

const NOTE_ICON_SVG = `<svg class="track-art-fallback" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;

export function getActiveSpotifyTrackId() {
  return activeTrack?.spotifyTrackId || '';
}

export function renderTrackArt(track, { size = 58 } = {}) {
  const safeArt = safeExternalUrl(track?.albumArtUrl);

  return `
    <div class="track-art-wrap" style="width:${size}px;height:${size}px;">
      ${NOTE_ICON_SVG}
      ${
        safeArt
          ? `<img src="${escapeHtml(safeArt)}" alt="" class="track-art-img" loading="lazy" onerror="this.remove()" />`
          : ''
      }
    </div>
  `;
}

export function syncPlayButtons() {
  const currentId = getActiveSpotifyTrackId();
  document.querySelectorAll('[data-play-spotify]').forEach((btn) => {
    const id = btn.dataset.playSpotify || '';
    const isPlaying = Boolean(currentId && id === currentId);
    btn.classList.toggle('is-playing', isPlaying);
    btn.textContent = isPlaying ? '✕ CLOSE PREVIEW' : '▶ SPOTIFY PREVIEW';
  });
}

export function closeSpotifyPlayer() {
  activeTrack = null;
  document.body.classList.remove('has-spotify-player');
  const root = document.getElementById('spotify-player-root');
  if (root) root.innerHTML = '';
  syncPlayButtons();
}

export function openSpotifyPlayer(track) {
  const trackId = String(track?.spotifyTrackId || '').trim();
  if (!trackId) return;

  if (activeTrack?.spotifyTrackId === trackId) {
    closeSpotifyPlayer();
    return;
  }

  const root = document.getElementById('spotify-player-root');
  if (!root) return;

  activeTrack = {
    spotifyTrackId: trackId,
    artist: track.artist || '',
    title: track.title || '',
    listenUrl:
      safeExternalUrl(track.listenUrl) ||
      `https://open.spotify.com/track/${encodeURIComponent(trackId)}`,
  };

  document.body.classList.add('has-spotify-player');

  const embedUrl = `https://open.spotify.com/embed/track/${encodeURIComponent(
    trackId
  )}?utm_source=generator&theme=0`;

  root.innerHTML = `
    <div class="spotify-player-dock" role="region" aria-label="Spotify track preview">
      <div class="spotify-player-inner">
        <div class="spotify-player-bar">
          <span class="spotify-player-label">SPOTIFY PREVIEW</span>
          <div class="spotify-player-actions">
            <a
              href="${escapeHtml(activeTrack.listenUrl)}"
              target="_blank"
              rel="noopener noreferrer"
              class="badge badge-yellow-outline"
            >
              OPEN IN SPOTIFY ↗
            </a>
            <button
              id="spotify-player-close"
              type="button"
              class="icon-circle-btn spotify-player-close"
              aria-label="Close player"
            >
              ✕
            </button>
          </div>
        </div>
        <iframe
          class="spotify-player-iframe"
          src="${escapeHtml(embedUrl)}"
          width="100%"
          height="80"
          frameborder="0"
          allowfullscreen=""
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          loading="lazy"
          title="Spotify preview: ${escapeHtml(activeTrack.artist)} — ${escapeHtml(activeTrack.title)}"
        ></iframe>
      </div>
    </div>
  `;

  root
    .querySelector('#spotify-player-close')
    ?.addEventListener('click', closeSpotifyPlayer);
  syncPlayButtons();
}

export function bindPlayButtons(rootEl, tracks) {
  if (!rootEl) return;
  const bySpotifyId = new Map();
  if (Array.isArray(tracks)) {
    for (const t of tracks) {
      if (t?.spotifyTrackId && !bySpotifyId.has(t.spotifyTrackId)) {
        bySpotifyId.set(t.spotifyTrackId, t);
      }
    }
  } else if (tracks instanceof Map) {
    for (const [k, v] of tracks.entries()) {
      bySpotifyId.set(k, v);
    }
  }

  rootEl.querySelectorAll('[data-play-spotify]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = btn.dataset.playSpotify || '';
      const track = bySpotifyId.get(id) || { spotifyTrackId: id };
      openSpotifyPlayer(track);
    });
  });

  syncPlayButtons();
}
