import { store } from '../state.js';
import { escapeHtml } from '../utils.js';

const SLOGANS = [
  'HAKKEN! +1 POINT',
  'STAMPEN! +1 POINT',
  'NO MERCY! +1 POINT',
  '180 BPM! +1 POINT',
  'PURE GABBER! +1 POINT',
];

let lastMemeUrl = null;
let keyHandler = null;

function pickRandomMeme(memes) {
  if (!Array.isArray(memes) || memes.length === 0) return null;
  if (memes.length === 1) {
    lastMemeUrl = memes[0];
    return memes[0];
  }
  const pool = memes.filter((m) => m !== lastMemeUrl);
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  lastMemeUrl = chosen;
  return chosen;
}

export function closeMemeModal() {
  if (keyHandler) {
    document.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  const root = document.getElementById('meme-modal-root');
  if (root) root.innerHTML = '';
}

export function showMemeModal({ artist, title }) {
  closeMemeModal();
  const root = document.getElementById('meme-modal-root');
  if (!root) return;

  const slogan = SLOGANS[Math.floor(Math.random() * SLOGANS.length)];
  const memeUrl = pickRandomMeme(store.state.memes);

  const fallbackMarkup = `
    <div class="meme-fallback">
      <img src="/img/td-logo.png" alt="Thunderdome Wizard" style="width:110px;height:auto;" />
      <div class="font-display" style="font-size:28px;color:var(--yellow);">ZERO MERCY</div>
      <div style="font-size:13px;color:var(--muted);">Drop custom GIFs/images in /memes via Synology File Station</div>
    </div>
  `;

  root.innerHTML = `
    <div class="meme-overlay" id="meme-backdrop" role="dialog" aria-modal="true" aria-label="Track played celebration">
      <div class="meme-kicker">${escapeHtml(slogan)}</div>
      <div class="meme-frame" id="meme-frame">
        ${
          memeUrl
            ? `<img src="${escapeHtml(memeUrl)}" alt="Celebration meme" class="meme-img" id="meme-img" />`
            : fallbackMarkup
        }
      </div>
      <div class="meme-track-caption">
        ${escapeHtml(artist)} — ${escapeHtml(title)}
      </div>
      <button id="meme-dismiss-btn" type="button" class="btn btn-yellow" style="min-width:220px;">
        LET'S GO
      </button>
    </div>
  `;

  const img = root.querySelector('#meme-img');
  if (img) {
    img.addEventListener('error', () => {
      const frame = root.querySelector('#meme-frame');
      if (frame) frame.innerHTML = fallbackMarkup;
    });
  }

  root.querySelector('#meme-dismiss-btn')?.addEventListener('click', closeMemeModal);
  root.querySelector('#meme-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'meme-backdrop') closeMemeModal();
  });

  keyHandler = (e) => {
    if (e.key === 'Escape') closeMemeModal();
  };
  document.addEventListener('keydown', keyHandler);
}
