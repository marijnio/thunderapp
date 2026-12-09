import { escapeHtml } from '../utils.js';

let activeUndoTimer = null;
const bannerQueue = [];
let bannerShowing = false;
let bannerTimer = null;

export function dismissUndoToast() {
  if (activeUndoTimer) {
    clearTimeout(activeUndoTimer);
    activeUndoTimer = null;
  }
  const root = document.getElementById('undo-toast-root');
  if (root) root.innerHTML = '';
}

export function showUndoToast({
  artist,
  title,
  points = 100,
  durationMs = 5000,
  onUndo,
}) {
  dismissUndoToast();
  const root = document.getElementById('undo-toast-root');
  if (!root) return;

  const pts = Math.max(1, Math.round(Number(points) || 100));
  const unit = pts === 1 ? 'PT' : 'PTS';

  root.innerHTML = `
    <div class="undo-toast-wrap">
      <div class="undo-toast" role="status">
        <div class="undo-toast-body">
          <div class="undo-toast-text">
            <div class="font-display" style="color:var(--yellow);font-size:17px;letter-spacing:0.05em;">
              HEARD IT! (+${pts} ${unit})
            </div>
            <div style="color:#fff;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:240px;">
              ${escapeHtml(artist)} — ${escapeHtml(title)}
            </div>
          </div>
          <button id="undo-toast-btn" type="button" class="btn btn-danger btn-sm">
            UNDO
          </button>
        </div>
        <div id="undo-toast-bar" class="undo-toast-progress"></div>
      </div>
    </div>
  `;

  const bar = root.querySelector('#undo-toast-bar');
  if (bar) {
    bar.style.transition = `transform ${durationMs}ms linear`;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        bar.style.transform = 'scaleX(0)';
      });
    });
  }

  const undoBtn = root.querySelector('#undo-toast-btn');
  undoBtn?.addEventListener('click', () => {
    dismissUndoToast();
    if (onUndo) onUndo();
  });

  activeUndoTimer = setTimeout(() => {
    dismissUndoToast();
  }, durationMs);
}

function showNextBanner() {
  if (bannerShowing) return;
  const next = bannerQueue.shift();
  const root = document.getElementById('live-banner-root');
  if (!next || !root) return;

  const pts = Number(next.points);
  const hasPts = Number.isFinite(pts) && pts > 0;
  const roundedPts = hasPts ? Math.round(pts) : 0;
  const headline = hasPts
    ? `🔥 ${escapeHtml(next.username)} SCORED +${roundedPts} ${roundedPts === 1 ? 'PT' : 'PTS'}!`
    : `🔥 ${escapeHtml(next.username)} JUST SCORED!`;

  bannerShowing = true;
  root.innerHTML = `
    <div class="live-banner-wrap">
      <div class="live-banner" role="status">
        <div style="min-width:0;">
          <div class="font-display" style="color:var(--yellow);font-size:17px;letter-spacing:0.04em;">
            ${headline}
          </div>
          <div style="font-size:13px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(next.artist)} — ${escapeHtml(next.title)}
          </div>
        </div>
        <button id="live-banner-close" type="button" class="icon-circle-btn" aria-label="Dismiss notification">
          ✕
        </button>
      </div>
    </div>
  `;

  const dismiss = () => {
    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }
    root.innerHTML = '';
    bannerShowing = false;
    showNextBanner();
  };

  root.querySelector('#live-banner-close')?.addEventListener('click', dismiss);
  bannerTimer = setTimeout(dismiss, 4500);
}

export function enqueueScoreBanners(events) {
  if (!Array.isArray(events) || events.length === 0) return;
  for (const ev of events) {
    bannerQueue.push(ev);
  }
  showNextBanner();
}

let statusToastTimer = null;

export function dismissStatusToast() {
  if (statusToastTimer) {
    clearTimeout(statusToastTimer);
    statusToastTimer = null;
  }
  const root = document.getElementById('status-toast-root');
  if (root) root.innerHTML = '';
}

export function showStatusToast(
  message,
  { variant = 'info', durationMs = 2800 } = {}
) {
  dismissStatusToast();
  const root = document.getElementById('status-toast-root');
  if (!root) return;

  const safeVariant = ['info', 'success', 'error'].includes(variant)
    ? variant
    : 'info';

  root.innerHTML = `
    <div class="status-toast-wrap">
      <div class="status-toast status-toast--${safeVariant}" role="status">
        ${safeVariant === 'info' ? '<span class="status-toast-spinner" aria-hidden="true"></span>' : ''}
        <span>${escapeHtml(message)}</span>
      </div>
    </div>
  `;

  if (durationMs > 0) {
    statusToastTimer = setTimeout(dismissStatusToast, durationMs);
  }
}
