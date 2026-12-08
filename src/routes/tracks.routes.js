import { Router } from 'express';
import { getSetting } from '../db.js';
import {
  normalizeText,
  normalizeTrackKey,
  validateListenUrl,
} from '../normalize.js';
import { enrichTracks } from '../queries.js';

export const MAX_TRACKS_PER_PLAYER = 15;

function parseTrackPayload(body) {
  const artist = String(body?.artist ?? '').trim();
  const title = String(body?.title ?? '').trim();

  if (!artist || !title) {
    throw new Error('Artist and Track Title are required');
  }
  if (artist.length > 120) {
    throw new Error('Artist must be 120 characters or less');
  }
  if (title.length > 160) {
    throw new Error('Track Title must be 160 characters or less');
  }
  if (!normalizeText(artist) || !normalizeText(title)) {
    throw new Error('Artist and Track Title must contain letters or numbers');
  }

  const listenUrl = validateListenUrl(body?.listenUrl ?? '');
  const trackKey = normalizeTrackKey(artist, title);

  return { artist, title, listenUrl, trackKey };
}

export function createTracksRouter(db, { requireAuth }) {
  const router = Router();
  router.use(requireAuth);

  router.get('/mine', (req, res) => {
    const rows = db
      .prepare(
        `SELECT * FROM tracks
         WHERE user_id = ?
         ORDER BY played ASC, created_at ASC, id ASC`
      )
      .all(req.user.id);

    return res.json({
      tracks: enrichTracks(db, rows),
      draftLocked: getSetting(db, 'draft_locked', '0') === '1',
      maxTracks: MAX_TRACKS_PER_PLAYER,
    });
  });

  router.post('/', (req, res) => {
    let payload;
    try {
      payload = parseTrackPayload(req.body);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const result = db.transaction(() => {
      if (getSetting(db, 'draft_locked', '0') === '1') {
        return {
          status: 403,
          body: { error: 'Track editing is locked because the event has started' },
        };
      }

      const count = db
        .prepare('SELECT COUNT(*) AS cnt FROM tracks WHERE user_id = ?')
        .get(req.user.id).cnt;
      if (count >= MAX_TRACKS_PER_PLAYER) {
        return {
          status: 400,
          body: { error: `Maximum of ${MAX_TRACKS_PER_PLAYER} tracks reached` },
        };
      }

      const duplicate = db
        .prepare(
          'SELECT id FROM tracks WHERE user_id = ? AND track_key = ?'
        )
        .get(req.user.id, payload.trackKey);
      if (duplicate) {
        return {
          status: 409,
          body: { error: 'You already picked this track' },
        };
      }

      const info = db
        .prepare(
          `INSERT INTO tracks (user_id, artist, title, listen_url, track_key)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          req.user.id,
          payload.artist,
          payload.title,
          payload.listenUrl,
          payload.trackKey
        );

      const created = db
        .prepare('SELECT * FROM tracks WHERE id = ?')
        .get(info.lastInsertRowid);
      return {
        status: 201,
        body: { track: enrichTracks(db, [created])[0] },
      };
    })();

    return res.status(result.status).json(result.body);
  });

  router.put('/:id', (req, res) => {
    const trackId = Number(req.params.id);
    if (!Number.isInteger(trackId) || trackId <= 0) {
      return res.status(400).json({ error: 'Invalid track ID' });
    }

    let payload;
    try {
      payload = parseTrackPayload(req.body);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const result = db.transaction(() => {
      if (getSetting(db, 'draft_locked', '0') === '1') {
        return {
          status: 403,
          body: { error: 'Track editing is locked because the event has started' },
        };
      }

      const existing = db
        .prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?')
        .get(trackId, req.user.id);
      if (!existing) {
        return { status: 404, body: { error: 'Track not found' } };
      }

      const duplicate = db
        .prepare(
          'SELECT id FROM tracks WHERE user_id = ? AND track_key = ? AND id != ?'
        )
        .get(req.user.id, payload.trackKey, trackId);
      if (duplicate) {
        return {
          status: 409,
          body: { error: 'You already picked this track' },
        };
      }

      db.prepare(
        `UPDATE tracks
         SET artist = ?, title = ?, listen_url = ?, track_key = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`
      ).run(
        payload.artist,
        payload.title,
        payload.listenUrl,
        payload.trackKey,
        trackId,
        req.user.id
      );

      const updated = db
        .prepare('SELECT * FROM tracks WHERE id = ?')
        .get(trackId);
      return {
        status: 200,
        body: { track: enrichTracks(db, [updated])[0] },
      };
    })();

    return res.status(result.status).json(result.body);
  });

  router.delete('/:id', (req, res) => {
    const trackId = Number(req.params.id);
    if (!Number.isInteger(trackId) || trackId <= 0) {
      return res.status(400).json({ error: 'Invalid track ID' });
    }

    const result = db.transaction(() => {
      if (getSetting(db, 'draft_locked', '0') === '1') {
        return {
          status: 403,
          body: { error: 'Track editing is locked because the event has started' },
        };
      }

      const info = db
        .prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?')
        .run(trackId, req.user.id);
      if (info.changes === 0) {
        return { status: 404, body: { error: 'Track not found' } };
      }
      return { status: 200, body: { ok: true } };
    })();

    return res.status(result.status).json(result.body);
  });

  router.post('/:id/played', (req, res) => {
    const trackId = Number(req.params.id);
    if (!Number.isInteger(trackId) || trackId <= 0) {
      return res.status(400).json({ error: 'Invalid track ID' });
    }

    const rawEventId = req.body?.clientEventId;
    const clientEventId =
      typeof rawEventId === 'string' && rawEventId.trim().length > 0
        ? rawEventId.trim().slice(0, 128)
        : null;

    let playedAt = new Date().toISOString();
    if (typeof req.body?.playedAt === 'string' && req.body.playedAt.trim()) {
      const parsedDate = new Date(req.body.playedAt);
      if (!Number.isNaN(parsedDate.getTime())) {
        playedAt = parsedDate.toISOString();
      }
    }

    const result = db.transaction(() => {
      const track = db
        .prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?')
        .get(trackId, req.user.id);

      if (!track) {
        return { status: 404, body: { error: 'Track not found' } };
      }

      if (track.played === 1) {
        return {
          status: 200,
          body: {
            track: enrichTracks(db, [track])[0],
            alreadyPlayed: true,
          },
        };
      }

      let safeEventId = clientEventId;
      if (safeEventId) {
        const collision = db
          .prepare('SELECT id FROM tracks WHERE played_event_id = ?')
          .get(safeEventId);
        if (collision) {
          safeEventId = null;
        }
      }

      db.prepare(
        `UPDATE tracks
         SET played = 1, played_at = ?, played_event_id = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`
      ).run(playedAt, safeEventId, trackId, req.user.id);

      db.prepare(
        `INSERT INTO score_events (user_id, track_id, username, artist, title, event_type)
         VALUES (?, ?, ?, ?, ?, 'played')`
      ).run(req.user.id, trackId, req.user.username, track.artist, track.title);

      const updated = db
        .prepare('SELECT * FROM tracks WHERE id = ?')
        .get(trackId);
      return {
        status: 200,
        body: {
          track: enrichTracks(db, [updated])[0],
          alreadyPlayed: false,
        },
      };
    })();

    return res.status(result.status).json(result.body);
  });

  return router;
}
