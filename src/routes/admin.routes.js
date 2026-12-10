import { Router } from 'express';
import { deleteUserSessions, hashPassword } from '../auth.js';
import { avatarUrlFromFile, deleteAvatarFile } from '../avatars.js';
import {
  getMaxTracks,
  getPartyTimeOverrideMin,
  getSetting,
  MAX_MAX_TRACKS,
  MIN_MAX_TRACKS,
  PARTY_TOTAL_MINUTES,
  setPartyTimeOverrideMin,
  setSetting,
} from '../db.js';
import { buildLeaderboard, buildPickMap, enrichTracks } from '../queries.js';
import { calculateTrackPoints } from '../scoring.js';

function isValidTimeZone(tz) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isValidEventDate(dateStr) {
  if (dateStr === '') return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function createAdminRouter(db, config, { requireAuth, requireAdmin }) {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get('/users', (req, res) => {
    const rows = db
      .prepare(
        `SELECT
           u.id,
           u.username,
           COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName,
           u.role,
           u.avatar_file AS avatarFile,
           u.created_at AS createdAt,
           COUNT(t.id) AS trackCount,
           COALESCE(SUM(CASE WHEN t.played = 1 THEN 1 ELSE 0 END), 0) AS playedCount
         FROM users u
         LEFT JOIN tracks t ON t.user_id = u.id
         GROUP BY u.id
         ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, displayName COLLATE NOCASE ASC`
      )
      .all();

    const scoreByUserId = new Map(
      buildLeaderboard(db).map((row) => [row.id, row.score])
    );

    const users = rows.map(({ avatarFile, ...rest }) => ({
      ...rest,
      score: scoreByUserId.get(rest.id) ?? 0,
      avatarUrl: avatarUrlFromFile(avatarFile),
    }));

    return res.json({ users });
  });

  router.post('/users', (req, res) => {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');
    const role = req.body?.role === 'admin' ? 'admin' : 'player';

    if (username.length < 2 || username.length > 32) {
      return res
        .status(400)
        .json({ error: 'Username must be between 2 and 32 characters' });
    }
    if (!/^[a-zA-Z0-9_.\-\s]+$/.test(username)) {
      return res.status(400).json({
        error:
          'Username may only contain letters, numbers, spaces, dots, underscores, or hyphens',
      });
    }
    if (password.length < 4) {
      return res
        .status(400)
        .json({ error: 'Password must be at least 4 characters' });
    }

    const existing = db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(username);
    if (existing) {
      return res.status(409).json({ error: 'Username already exists' });
    }

    const info = db
      .prepare(
        `INSERT INTO users (username, password_hash, role)
         VALUES (?, ?, ?)`
      )
      .run(username, hashPassword(password), role);

    const created = db
      .prepare(
        'SELECT id, username, role, created_at AS createdAt FROM users WHERE id = ?'
      )
      .get(info.lastInsertRowid);

    return res.status(201).json({
      user: {
        ...created,
        displayName: created.username,
        trackCount: 0,
        playedCount: 0,
      },
    });
  });

  router.put('/users/:id/password', (req, res) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const password = String(req.body?.password ?? '');
    if (password.length < 4) {
      return res
        .status(400)
        .json({ error: 'Password must be at least 4 characters' });
    }

    const user = db
      .prepare('SELECT id, username FROM users WHERE id = ?')
      .get(targetId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
        hashPassword(password),
        targetId
      );
      deleteUserSessions(db, targetId);
    })();

    return res.json({ ok: true });
  });

  router.delete('/users/:id', (req, res) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    if (targetId === req.user.id) {
      return res
        .status(400)
        .json({ error: 'You cannot delete your own active admin account' });
    }

    const result = db.transaction(() => {
      const target = db
        .prepare('SELECT id, role, avatar_file FROM users WHERE id = ?')
        .get(targetId);
      if (!target) {
        return { status: 404, body: { error: 'User not found' } };
      }

      if (target.role === 'admin') {
        const adminCount = db
          .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'")
          .get().cnt;
        if (adminCount <= 1) {
          return {
            status: 400,
            body: { error: 'Cannot delete the last admin account' },
          };
        }
      }

      db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
      return {
        status: 200,
        avatarFile: target.avatar_file || '',
        body: { ok: true },
      };
    })();

    if (result.status === 200 && result.avatarFile) {
      deleteAvatarFile(config.avatarsDir, result.avatarFile);
    }

    return res.status(result.status).json(result.body);
  });

  router.put('/settings', (req, res) => {
    const body = req.body ?? {};

    let nextEventDate;
    if (body.eventDate !== undefined) {
      const dateStr = String(body.eventDate ?? '').trim();
      if (!isValidEventDate(dateStr)) {
        return res
          .status(400)
          .json({ error: 'Event date must be YYYY-MM-DD or empty' });
      }
      nextEventDate = dateStr;
    }

    let nextEventTimezone;
    if (body.eventTimezone !== undefined) {
      const tz = String(body.eventTimezone ?? '').trim();
      if (!tz || !isValidTimeZone(tz)) {
        return res
          .status(400)
          .json({ error: 'Invalid IANA timezone (e.g. Europe/Amsterdam)' });
      }
      nextEventTimezone = tz;
    }

    let nextMaxTracks;
    if (body.maxTracks !== undefined) {
      const isValidType =
        typeof body.maxTracks === 'number' ||
        (typeof body.maxTracks === 'string' &&
          /^\d+$/.test(body.maxTracks.trim()));
      const parsedMax = isValidType ? Number(body.maxTracks) : NaN;
      if (
        !Number.isInteger(parsedMax) ||
        parsedMax < MIN_MAX_TRACKS ||
        parsedMax > MAX_MAX_TRACKS
      ) {
        return res.status(400).json({
          error: `Track limit must be a whole number between ${MIN_MAX_TRACKS} and ${MAX_MAX_TRACKS}`,
        });
      }
      nextMaxTracks = parsedMax;
    }

    let nextPartyTimeOverrideMin;
    if (body.partyTimeOverrideMin !== undefined) {
      if (
        body.partyTimeOverrideMin === null ||
        body.partyTimeOverrideMin === ''
      ) {
        nextPartyTimeOverrideMin = null;
      } else {
        const isValidType =
          typeof body.partyTimeOverrideMin === 'number' ||
          (typeof body.partyTimeOverrideMin === 'string' &&
            /^\d+$/.test(body.partyTimeOverrideMin.trim()));
        const parsedOverride = isValidType
          ? Number(body.partyTimeOverrideMin)
          : NaN;
        if (
          !Number.isInteger(parsedOverride) ||
          parsedOverride < 0 ||
          parsedOverride > PARTY_TOTAL_MINUTES
        ) {
          return res.status(400).json({
            error:
              'Party time override must be a whole number between 0 and 660 (20:00 to 07:00) or null',
          });
        }
        nextPartyTimeOverrideMin = parsedOverride;
      }
    }

    if (typeof body.draftLocked === 'boolean') {
      setSetting(db, 'draft_locked', body.draftLocked ? '1' : '0');
    }

    if (typeof body.liveMode === 'boolean') {
      setSetting(db, 'live_mode', body.liveMode ? '1' : '0');
    }

    if (nextEventDate !== undefined) {
      setSetting(db, 'event_date', nextEventDate);
    }

    if (nextEventTimezone !== undefined) {
      setSetting(db, 'event_timezone', nextEventTimezone);
    }

    if (nextMaxTracks !== undefined) {
      setSetting(db, 'max_tracks', String(nextMaxTracks));
    }

    if (nextPartyTimeOverrideMin !== undefined) {
      setPartyTimeOverrideMin(db, nextPartyTimeOverrideMin);
    }

    return res.json({
      draftLocked: getSetting(db, 'draft_locked', '0') === '1',
      liveMode: getSetting(db, 'live_mode', '0') === '1',
      maxTracks: getMaxTracks(db),
      eventDate: getSetting(db, 'event_date', config.eventDate),
      eventTimezone: getSetting(db, 'event_timezone', config.eventTimezone),
      partyTimeOverrideMin: getPartyTimeOverrideMin(db),
    });
  });

  router.get('/tracks', (req, res) => {
    const conditions = [];
    const params = [];

    if (req.query.userId) {
      const uid = Number(req.query.userId);
      if (Number.isInteger(uid) && uid > 0) {
        conditions.push('t.user_id = ?');
        params.push(uid);
      }
    }

    if (req.query.playedOnly === '1') {
      conditions.push('t.played = 1');
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const rows = db
      .prepare(
        `SELECT t.*, u.username,
                COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName
         FROM tracks t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN timetable_slots s ON s.id = t.expected_slot_id
         ${where}
         ORDER BY
           CASE WHEN s.id IS NULL THEN 1 ELSE 0 END ASC,
           s.start_offset_min ASC,
           s.sort_order ASC,
           displayName COLLATE NOCASE ASC,
           t.created_at ASC,
           t.id ASC`
      )
      .all(...params);

    const enriched = enrichTracks(db, rows);
    const tracks = enriched.map((track, idx) => ({
      ...track,
      username: rows[idx].username,
      displayName: rows[idx].displayName,
    }));

    return res.json({ tracks });
  });

  router.put('/tracks/:id/played', (req, res) => {
    const trackId = Number(req.params.id);
    if (!Number.isInteger(trackId) || trackId <= 0) {
      return res.status(400).json({ error: 'Invalid track ID' });
    }

    if (typeof req.body?.played !== 'boolean') {
      return res.status(400).json({ error: 'played boolean is required' });
    }

    const targetPlayed = req.body.played ? 1 : 0;

    const result = db.transaction(() => {
      const existing = db
        .prepare(
          `SELECT t.*, u.username,
                  COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName
           FROM tracks t
           JOIN users u ON u.id = t.user_id
           WHERE t.id = ?`
        )
        .get(trackId);

      if (!existing) {
        return { status: 404, body: { error: 'Track not found' } };
      }

      if (existing.played !== targetPlayed) {
        const nextPlayedAt = targetPlayed === 1 ? new Date().toISOString() : null;
        const trackPoints = calculateTrackPoints(
          (buildPickMap(db).get(existing.track_key) ?? []).length || 1
        );
        db.prepare(
          `UPDATE tracks
           SET played = ?, played_at = ?, played_event_id = NULL, updated_at = datetime('now')
           WHERE id = ?`
        ).run(targetPlayed, nextPlayedAt, trackId);

        db.prepare(
          `INSERT INTO score_events (user_id, track_id, username, artist, title, event_type, points)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          existing.user_id,
          trackId,
          existing.displayName || existing.username,
          existing.artist,
          existing.title,
          targetPlayed === 1 ? 'played' : 'unplayed',
          trackPoints
        );
      }

      const updated = db
        .prepare('SELECT * FROM tracks WHERE id = ?')
        .get(trackId);

      return {
        status: 200,
        body: {
          track: {
            ...enrichTracks(db, [updated])[0],
            username: existing.username,
            displayName: existing.displayName || existing.username,
          },
        },
      };
    })();

    return res.status(result.status).json(result.body);
  });

  return router;
}
