import { Router } from 'express';
import { avatarUrlFromFile } from '../avatars.js';
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  SESSION_COOKIE,
  setSessionCookie,
  verifyPassword,
} from '../auth.js';

export function createAuthRouter(db, config, { requireAuth }) {
  const router = Router();

  router.post('/login', (req, res) => {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');

    if (!username || !password) {
      return res
        .status(400)
        .json({ error: 'Username and password are required' });
    }

    const user = db
      .prepare(
        'SELECT id, username, display_name, password_hash, role, avatar_file FROM users WHERE username = ?'
      )
      .get(username);

    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const token = createSession(db, user.id);
    setSessionCookie(req, res, token, config.cookieSecure);

    return res.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: (user.display_name || '').trim() || user.username,
        role: user.role,
        avatarUrl: avatarUrlFromFile(user.avatar_file),
      },
    });
  });

  router.post('/logout', (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) {
      deleteSession(db, token);
    }
    clearSessionCookie(req, res, config.cookieSecure);
    return res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    return res.json({ user: req.user });
  });

  return router;
}
