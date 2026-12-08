import crypto from 'node:crypto';
import { avatarUrlFromFile } from './avatars.js';

export const SESSION_COOKIE = 'thunderapp_sid';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  try {
    const derived = crypto.scryptSync(String(password), salt, 64);
    const keyBuf = Buffer.from(hexKey, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare(
    'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)'
  ).run(token, userId, expiresAt);
  return token;
}

export function getSessionUser(db, token) {
  if (!token || typeof token !== 'string') return null;
  const row = db
    .prepare(
      `SELECT s.token, s.expires_at, u.id, u.username, u.display_name, u.role, u.avatar_file
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!row) return null;

  if (row.expires_at <= new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    displayName: (row.display_name || '').trim() || row.username,
    role: row.role,
    avatarUrl: avatarUrlFromFile(row.avatar_file),
  };
}

export function deleteSession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function deleteUserSessions(db, userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function resolveCookieSecure(req, cookieSecure) {
  if (cookieSecure === true || cookieSecure === 'true') return true;
  if (cookieSecure === false || cookieSecure === 'false') return false;
  if (req?.secure) return true;
  const proto = String(req?.headers?.['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

export function setSessionCookie(req, res, token, cookieSecure) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: resolveCookieSecure(req, cookieSecure),
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

export function clearSessionCookie(req, res, cookieSecure) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: resolveCookieSecure(req, cookieSecure),
    path: '/',
  });
}

export function createAuthMiddleware(db) {
  function requireAuth(req, res, next) {
    const token = req.cookies?.[SESSION_COOKIE];
    const user = getSessionUser(db, token);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    req.user = user;
    req.sessionToken = token;
    return next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    return next();
  }

  return { requireAuth, requireAdmin };
}
