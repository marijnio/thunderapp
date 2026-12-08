import { apiFetch } from '../api.js';
import { escapeHtml } from '../utils.js';

export function renderLogin(container, { onLoginSuccess }) {
  container.innerHTML = `
    <div class="login-screen">
      <div class="login-hero">
        <img src="/img/td-logo.png" alt="Thunderdome Wizard" class="login-logo" />
        <h1 class="login-title">THUNDERAPP</h1>
        <p class="login-subtitle">15 tracks. Zero mercy.</p>
      </div>

      <form id="login-form" class="form-card" novalidate>
        <div id="login-error" class="form-error" hidden></div>

        <div class="field-group">
          <label class="field-label" for="login-username">Username</label>
          <input
            id="login-username"
            name="username"
            type="text"
            class="field-input"
            autocomplete="username"
            autocapitalize="none"
            required
            placeholder="Enter your gabber name"
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="login-password">Password</label>
          <input
            id="login-password"
            name="password"
            type="password"
            class="field-input"
            autocomplete="current-password"
            required
            placeholder="••••••••"
          />
        </div>

        <button id="login-submit" type="submit" class="btn btn-yellow btn-block">
          ENTER THE DOME
        </button>
      </form>
    </div>
  `;

  const form = container.querySelector('#login-form');
  const errorBox = container.querySelector('#login-error');
  const submitBtn = container.querySelector('#login-submit');
  const usernameInput = container.querySelector('#login-username');
  const passwordInput = container.querySelector('#login-password');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    const username = usernameInput.value.trim();
    const password = passwordInput.value;

    if (!username || !password) {
      errorBox.textContent = 'Enter both username and password.';
      errorBox.hidden = false;
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'ENTERING...';

    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { username, password },
      });
      onLoginSuccess(data.user);
    } catch (err) {
      errorBox.innerHTML = escapeHtml(err.message || 'Login failed');
      errorBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'ENTER THE DOME';
    }
  });
}
