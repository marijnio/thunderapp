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

  let passwordFormOpen = false;

  const renderModal = ({
    statusMsg = '',
    errorMsg = '',
    busyAction = '',
    pwErrorMsg = '',
  } = {}) => {
    const user = store.state.user;
    if (!user) return;
    const displayName = user.displayName || user.username;
    const isBusy = Boolean(busyAction);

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
                  ${busyAction === 'name' ? 'SAVING...' : 'SAVE'}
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
                ${busyAction === 'avatar' ? 'UPLOADING...' : 'UPLOAD PHOTO'}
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

            <div class="profile-password-section">
              ${
                passwordFormOpen
                  ? `
                <form id="profile-password-form" class="profile-password-form" novalidate>
                  <div class="profile-password-header">
                    <span class="field-label" style="margin:0;">Change Password</span>
                    <button
                      id="profile-pw-cancel-btn"
                      type="button"
                      class="btn btn-dark btn-sm"
                      ${isBusy ? 'disabled' : ''}
                    >
                      CANCEL
                    </button>
                  </div>
                  <div id="profile-pw-error" class="form-error" ${pwErrorMsg ? '' : 'hidden'}>${escapeHtml(pwErrorMsg)}</div>
                  <div class="field-group">
                    <label class="field-label" for="profile-current-password">Current Password</label>
                    <input
                      id="profile-current-password"
                      type="password"
                      class="field-input"
                      autocomplete="current-password"
                      required
                      placeholder="Enter current password"
                      ${isBusy ? 'disabled' : ''}
                    />
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="profile-new-password">New Password (min 4 chars)</label>
                    <input
                      id="profile-new-password"
                      type="password"
                      class="field-input"
                      autocomplete="new-password"
                      minlength="4"
                      required
                      placeholder="Enter new password"
                      ${isBusy ? 'disabled' : ''}
                    />
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="profile-confirm-password">Confirm New Password</label>
                    <input
                      id="profile-confirm-password"
                      type="password"
                      class="field-input"
                      autocomplete="new-password"
                      minlength="4"
                      required
                      placeholder="Re-enter new password"
                      ${isBusy ? 'disabled' : ''}
                    />
                  </div>
                  <button
                    id="profile-pw-submit-btn"
                    type="submit"
                    class="btn btn-yellow btn-block"
                    ${isBusy ? 'disabled' : ''}
                  >
                    ${busyAction === 'password' ? 'UPDATING...' : 'UPDATE PASSWORD'}
                  </button>
                </form>
              `
                  : `
                <button
                  id="profile-change-pw-toggle"
                  type="button"
                  class="btn btn-dark btn-block"
                  ${isBusy ? 'disabled' : ''}
                >
                  CHANGE PASSWORD
                </button>
              `
              }
            </div>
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
      renderModal({ busyAction: 'name' });
      try {
        const res = await apiFetch('/api/profile/display-name', {
          method: 'PUT',
          body: { displayName: nextName },
        });
        const savedName = res.displayName || user.username;
        syncUserProfileInStore({ displayName: savedName });
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({
            statusMsg: nextName ? 'DISPLAY NAME UPDATED' : 'DISPLAY NAME RESET',
          });
        }
        onUpdated?.();
      } catch (err) {
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({
            errorMsg: err.message || 'Could not update display name.',
          });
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
      renderModal({ busyAction: 'avatar' });
      try {
        const blob = await prepareAvatarBlob(file);
        const res = await apiFetch('/api/profile/avatar', {
          method: 'PUT',
          headers: { 'Content-Type': blob.type || 'image/jpeg' },
          body: blob,
        });
        syncUserProfileInStore({ avatarUrl: res.avatarUrl || '' });
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({ statusMsg: 'AVATAR UPDATED' });
        }
        onUpdated?.();
      } catch (err) {
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({ errorMsg: err.message || 'Could not upload avatar.' });
        }
      }
    });

    root.querySelector('#avatar-remove-btn')?.addEventListener('click', async () => {
      renderModal({ busyAction: 'avatar' });
      try {
        await apiFetch('/api/profile/avatar', { method: 'DELETE' });
        syncUserProfileInStore({ avatarUrl: '' });
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({ statusMsg: 'AVATAR REMOVED' });
        }
        onUpdated?.();
      } catch (err) {
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({ errorMsg: err.message || 'Could not remove avatar.' });
        }
      }
    });

    root.querySelector('#profile-change-pw-toggle')?.addEventListener('click', () => {
      passwordFormOpen = true;
      renderModal();
      root.querySelector('#profile-password-form')?.scrollIntoView({ block: 'end' });
      root.querySelector('#profile-current-password')?.focus({ preventScroll: true });
    });

    root.querySelector('#profile-pw-cancel-btn')?.addEventListener('click', () => {
      passwordFormOpen = false;
      renderModal();
    });

    root.querySelector('#profile-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pwErrBox = root.querySelector('#profile-pw-error');
      const currentPassword = String(
        root.querySelector('#profile-current-password')?.value ?? ''
      );
      const newPassword = String(
        root.querySelector('#profile-new-password')?.value ?? ''
      );
      const confirmPassword = String(
        root.querySelector('#profile-confirm-password')?.value ?? ''
      );

      const showPwError = (msg) => {
        if (pwErrBox) {
          pwErrBox.textContent = msg;
          pwErrBox.hidden = false;
        }
      };

      if (pwErrBox) {
        pwErrBox.hidden = true;
        pwErrBox.textContent = '';
      }

      if (!currentPassword) {
        showPwError('Enter your current password.');
        return;
      }
      if (newPassword.length < 4) {
        showPwError('New password must be at least 4 characters.');
        return;
      }
      if (newPassword !== confirmPassword) {
        showPwError('New passwords do not match.');
        return;
      }
      if (newPassword === currentPassword) {
        showPwError('New password must be different from current password.');
        return;
      }

      renderModal({ busyAction: 'password' });
      try {
        await apiFetch('/api/auth/password', {
          method: 'PUT',
          body: { currentPassword, newPassword },
        });
        passwordFormOpen = false;
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({ statusMsg: 'PASSWORD UPDATED' });
        }
      } catch (err) {
        passwordFormOpen = true;
        if (root.querySelector('#avatar-modal-backdrop')) {
          renderModal({
            pwErrorMsg: err.message || 'Could not update password.',
          });
        }
      }
    });
  };

  renderModal();
}
