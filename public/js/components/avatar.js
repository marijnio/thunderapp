import { apiFetch } from '../api.js';
import { store } from '../state.js';
import { escapeHtml, getAvatarColor, getUserInitials } from '../utils.js';

const AVATAR_OUTPUT_SIZE = 256;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const MAX_GIF_PASSTHROUGH_BYTES = 1.5 * 1024 * 1024;

export function renderAvatar({
  username,
  avatarUrl = '',
  size = 32,
  className = '',
  isMe = false,
} = {}) {
  const initials = getUserInitials(username);
  const bg = getAvatarColor(username);
  const fontSize = Math.max(10, Math.round(size * 0.4));
  const classes = [
    'avatar-circle',
    isMe ? 'avatar-circle--me' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return `
    <span
      class="${classes}"
      style="width:${size}px;height:${size}px;--avatar-bg:${bg};font-size:${fontSize}px;"
    >
      <span class="avatar-initials" aria-hidden="true">${escapeHtml(initials)}</span>
      ${
        avatarUrl
          ? `<img src="${escapeHtml(avatarUrl)}" alt="" class="avatar-img" loading="lazy" />`
          : ''
      }
    </span>
  `;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

export async function prepareAvatarBlob(file) {
  if (!file) {
    throw new Error('No file selected.');
  }

  if (file.type === 'image/gif' && file.size <= MAX_GIF_PASSTHROUGH_BYTES) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Could not decode image. Try a PNG, JPEG, or WebP file.'));
      el.src = objectUrl;
    });

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) {
      throw new Error('Image dimensions could not be read.');
    }

    const side = Math.min(w, h);
    const sx = Math.floor((w - side) / 2);
    const sy = Math.floor((h - side) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_OUTPUT_SIZE;
    canvas.height = AVATAR_OUTPUT_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable.');
    }
    ctx.drawImage(
      img,
      sx,
      sy,
      side,
      side,
      0,
      0,
      AVATAR_OUTPUT_SIZE,
      AVATAR_OUTPUT_SIZE
    );

    let blob = await canvasToBlob(canvas, 'image/webp', 0.86);
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
    }

    if (!blob) {
      throw new Error('Could not encode image.');
    }
    if (blob.size > MAX_AVATAR_BYTES) {
      throw new Error('Processed image is still larger than 2MB.');
    }
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function syncUserProfileInStore(updates) {
  const currentUser = store.state.user;
  if (!currentUser) return;
  const userId = currentUser.id;
  const nextUser = { ...currentUser, ...updates };

  store.setState({
    user: nextUser,
    leaderboard: (store.state.leaderboard || []).map((row) =>
      row.id === userId ? { ...row, ...updates } : row
    ),
    mapMarkers: (store.state.mapMarkers || []).map((marker) =>
      marker.userId === userId ? { ...marker, ...updates } : marker
    ),
  });
  store.saveSnapshot();
}

export function openAvatarModal({ onUpdated } = {}) {
  const root = document.getElementById('inspect-modal-root');
  if (!root || !store.state.user) return;

  const renderModal = (statusMsg = '', errorMsg = '', isBusy = false) => {
    const user = store.state.user;
    if (!user) return;
    const displayName = user.displayName || user.username;

    root.innerHTML = `
      <div class="modal-backdrop" id="avatar-modal-backdrop">
        <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="avatar-modal-title">
          <div class="modal-header">
            <h3 id="avatar-modal-title" class="modal-title">YOUR PROFILE</h3>
            <button id="avatar-modal-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
          </div>

          <div class="avatar-modal-body">
            <div class="avatar-modal-preview">
              ${renderAvatar({
                username: displayName,
                avatarUrl: user.avatarUrl || '',
                size: 112,
                isMe: true,
              })}
              <div class="font-display" style="font-size:24px;font-weight:800;margin-top:10px;">
                ${escapeHtml(displayName)}
              </div>
              ${
                displayName !== user.username
                  ? `<div class="field-hint" style="margin-top:2px;">@${escapeHtml(user.username)}</div>`
                  : ''
              }
            </div>

            ${
              statusMsg
                ? `<div class="avatar-modal-status">${escapeHtml(statusMsg)}</div>`
                : ''
            }
            ${
              errorMsg
                ? `<div class="form-error" style="margin-bottom:0;width:100%;">${escapeHtml(errorMsg)}</div>`
                : ''
            }

            <form id="profile-display-name-form" class="profile-name-form">
              <label class="field-label" for="profile-display-name-input">Display Name</label>
              <div class="profile-name-row">
                <input
                  id="profile-display-name-input"
                  type="text"
                  class="field-input"
                  maxlength="32"
                  value="${escapeHtml(displayName)}"
                  placeholder="${escapeHtml(user.username)}"
                  ${isBusy ? 'disabled' : ''}
                />
                <button
                  id="profile-display-name-save-btn"
                  type="submit"
                  class="btn btn-yellow btn-sm"
                  ${isBusy ? 'disabled' : ''}
                >
                  SAVE
                </button>
              </div>
              <p class="field-hint">
                2–32 characters, or clear to reset to ${escapeHtml(user.username)}.
              </p>
            </form>

            <input
              id="avatar-file-input"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/*"
              hidden
            />

            <div class="avatar-modal-actions">
              <button
                id="avatar-upload-btn"
                type="button"
                class="btn btn-yellow btn-block"
                ${isBusy ? 'disabled' : ''}
              >
                ${isBusy ? 'UPLOADING...' : 'UPLOAD PHOTO'}
              </button>
              ${
                user.avatarUrl
                  ? `
                <button
                  id="avatar-remove-btn"
                  type="button"
                  class="btn btn-dark btn-block"
                  ${isBusy ? 'disabled' : ''}
                >
                  REMOVE AVATAR
                </button>
              `
                  : ''
              }
            </div>

            <p class="field-hint" style="text-align:center;margin:0;">
              Shown on the floorplan map &amp; leaderboard. Images are cropped to a square.
            </p>
          </div>
        </div>
      </div>
    `;

    const close = () => {
      root.innerHTML = '';
    };

    root.querySelector('#avatar-modal-close')?.addEventListener('click', close);
    root.querySelector('#avatar-modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'avatar-modal-backdrop' && !isBusy) close();
    });

    const nameForm = root.querySelector('#profile-display-name-form');
    const nameInput = root.querySelector('#profile-display-name-input');
    nameForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextName = String(nameInput?.value ?? '').trim();
      renderModal('', '', true);
      try {
        const res = await apiFetch('/api/profile/display-name', {
          method: 'PUT',
          body: { displayName: nextName },
        });
        const savedName = res.displayName || user.username;
        syncUserProfileInStore({ displayName: savedName });
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal(
            nextName ? 'DISPLAY NAME UPDATED' : 'DISPLAY NAME RESET',
            '',
            false
          );
        }
        onUpdated?.();
      } catch (err) {
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal('', err.message || 'Could not update display name.', false);
        }
      }
    });

    const fileInput = root.querySelector('#avatar-file-input');
    root.querySelector('#avatar-upload-btn')?.addEventListener('click', () => {
      fileInput?.click();
    });

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      renderModal('', '', true);
      try {
        const blob = await prepareAvatarBlob(file);
        const res = await apiFetch('/api/profile/avatar', {
          method: 'PUT',
          headers: { 'Content-Type': blob.type || 'image/jpeg' },
          body: blob,
        });
        syncUserProfileInStore({ avatarUrl: res.avatarUrl || '' });
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal('AVATAR UPDATED', '', false);
        }
        onUpdated?.();
      } catch (err) {
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal('', err.message || 'Could not upload avatar.', false);
        }
      }
    });

    root.querySelector('#avatar-remove-btn')?.addEventListener('click', async () => {
      renderModal('', '', true);
      try {
        await apiFetch('/api/profile/avatar', { method: 'DELETE' });
        syncUserProfileInStore({ avatarUrl: '' });
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal('AVATAR REMOVED', '', false);
        }
        onUpdated?.();
      } catch (err) {
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal('', err.message || 'Could not remove avatar.', false);
        }
      }
    });
  };

  renderModal();
}
