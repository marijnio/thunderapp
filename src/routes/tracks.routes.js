import { Router } from 'express';
import { getMaxTracks, getSetting } from '../db.js';
import {
  normalizeText,
  normalizeTrackKey,
  validateListenUrl,
} from '../normalize.js';
import { buildPickMap, enrichTracks, listUserTracks } from '../queries.js';
import { calculateTrackPoints } from '../scoring.js';
import {
  extractSpotifyTrackId,
  resolveSpotifyTrack,
  SpotifyError,
} from '../spotify.js';

function parseExpectedSlotId(db, rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return { ok: true, slotId: null };
  }
  const slotId = Number(rawValue);
  if (!Number.isInteger(slotId) || slotId <= 0) {
    return { ok: false, error: 'Invalid lineup set ID' };
  }
  const exists = db
    .prepare('SELECT id FROM timetable_slots WHERE id = ?')
    .get(slotId);
  if (!exists) {
    return { ok: false, error: 'Selected lineup set not found' };
  }
  return { ok: true, slotId };
}

async function resolveAndValidateSpotifyTrack(rawUrl, spotifyResolver) {
  let resolved;
  try {
    resolved = await spotifyResolver(rawUrl);
  } catch (err) {
    if (err instanceof SpotifyError) {
      throw err;
    }
    throw new SpotifyError(
      err?.message || 'Could not verify Spotify track URL.',
      502
    );
  }

  const artist = String(resolved?.artist ?? '').trim().slice(0, 120);
  const title = String(resolved?.title ?? '').trim().slice(0, 160);
  if (!artist || !title || !normalizeText(artist) || !normalizeText(title)) {
    throw new SpotifyError(
      'Could not read track artist and title from Spotify.',
      502
    );
  }

  const listenUrl = validateListenUrl(resolved?.canonicalUrl || '');
  const spotifyTrackId = String(resolved?.spotifyTrackId ?? '').trim();
  const albumArtUrl = String(resolved?.albumArtUrl ?? '').trim();
  const trackKey = normalizeTrackKey(artist, title);

  return {
    artist,
    title,
    listenUrl,
    spotifyTrackId,
    albumArtUrl,
    trackKey,
  };
}

export function createTracksRouter(
  db,
  { requireAuth },
  { spotifyResolver = resolveSpotifyTrack } = {}
) {
  const router = Router();
  router.use(requireAuth);

  router.post('/spotify/resolve', async (req, res) => {
    const rawUrl = req.body?.spotifyUrl ?? req.body?.url ?? '';
    const rawExcludeId = Number(req.body?.excludeTrackId);
    const excludeTrackId =
      Number.isInteger(rawExcludeId) && rawExcludeId > 0 ? rawExcludeId : null;

    try {
      const track = await spotifyResolver(rawUrl);
      const trackKey = normalizeTrackKey(track.artist, track.title);
      const spotifyTrackId = String(track.spotifyTrackId ?? '').trim();

      const matchingRows = db
        .prepare(
          `SELECT t.id, t.user_id AS userId,
                  COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName
           FROM tracks t
           JOIN users u ON u.id = t.user_id
           WHERE t.track_key = ? OR (? != '' AND t.spotify_track_id = ?)`
        )
        .all(trackKey, spotifyTrackId, spotifyTrackId);

      let alreadyPickedByMe = false;
      const otherPickersSet = new Set();
      for (const row of matchingRows) {
        if (row.userId === req.user.id) {
          if (!excludeTrackId || row.id !== excludeTrackId) {
            alreadyPickedByMe = true;
          }
        } else if (row.displayName) {
          otherPickersSet.add(row.displayName);
        }
      }

      const otherPickers = Array.from(otherPickersSet).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' })
      );
      const otherPickerCount = otherPickers.length;
      const pointsIfPicked = calculateTrackPoints(otherPickerCount + 1);

      return res.json({
        track: {
          ...track,
          trackKey,
          alreadyPickedByMe,
          otherPickers,
          otherPickerCount,
          pointsIfPicked,
        },
      });
    } catch (err) {
      const status = err instanceof SpotifyError ? err.statusCode : 502;
      return res.status(status).json({ error: err.message });
    }
  });

  router.get('/mine', (req, res) => {
    return res.json({
      tracks: listUserTracks(db, req.user.id),
      draftLocked: getSetting(db, 'draft_locked', '0') === '1',
      liveMode: getSetting(db, 'live_mode', '0') === '1',
      maxTracks: getMaxTracks(db),
    });
  });

  router.post('/', async (req, res) => {
    if (getSetting(db, 'draft_locked', '0') === '1') {
      return res.status(403).json({
        error: 'Track editing is locked because the event has started',
      });
    }

    const maxTracks = getMaxTracks(db);
    const preCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM tracks WHERE user_id = ?')
      .get(req.user.id).cnt;
    if (preCount >= maxTracks) {
      return res.status(400).json({
        error: `Maximum of ${maxTracks} tracks reached`,
      });
    }

    const parsedSlot = parseExpectedSlotId(db, req.body?.expectedSlotId);
    if (!parsedSlot.ok) {
      return res.status(400).json({ error: parsedSlot.error });
    }

    const rawUrl =
      req.body?.spotifyUrl ?? req.body?.url ?? req.body?.listenUrl ?? '';
    let payload;
    try {
      payload = await resolveAndValidateSpotifyTrack(rawUrl, spotifyResolver);
    } catch (err) {
      const status = err instanceof SpotifyError ? err.statusCode : 400;
      return res.status(status).json({ error: err.message });
    }

    const result = db.transaction(() => {
      if (getSetting(db, 'draft_locked', '0') === '1') {
        return {
          status: 403,
          body: { error: 'Track editing is locked because the event has started' },
        };
      }

      const currentMaxTracks = getMaxTracks(db);
      const count = db
        .prepare('SELECT COUNT(*) AS cnt FROM tracks WHERE user_id = ?')
        .get(req.user.id).cnt;
      if (count >= currentMaxTracks) {
        return {
          status: 400,
          body: { error: `Maximum of ${currentMaxTracks} tracks reached` },
        };
      }

      const duplicate = db
        .prepare(
          `SELECT id FROM tracks
           WHERE user_id = ?
             AND (track_key = ? OR (spotify_track_id != '' AND spotify_track_id = ?))`
        )
        .get(req.user.id, payload.trackKey, payload.spotifyTrackId);
      if (duplicate) {
        return {
          status: 409,
          body: { error: 'You already picked this track' },
        };
      }

      const info = db
        .prepare(
          `INSERT INTO tracks (user_id, artist, title, listen_url, track_key, spotify_track_id, album_art_url, expected_slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          req.user.id,
          payload.artist,
          payload.title,
          payload.listenUrl,
          payload.trackKey,
          payload.spotifyTrackId,
          payload.albumArtUrl,
          parsedSlot.slotId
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

  router.put('/:id', async (req, res) => {
    const trackId = Number(req.params.id);
    if (!Number.isInteger(trackId) || trackId <= 0) {
      return res.status(400).json({ error: 'Invalid track ID' });
    }

    if (getSetting(db, 'draft_locked', '0') === '1') {
      return res.status(403).json({
        error: 'Track editing is locked because the event has started',
      });
    }

    const preExisting = db
      .prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?')
      .get(trackId, req.user.id);
    if (!preExisting) {
      return res.status(404).json({ error: 'Track not found' });
    }

    const body = req.body ?? {};
    const hasSlotField = Object.prototype.hasOwnProperty.call(
      body,
      'expectedSlotId'
    );
    let parsedSlot = { ok: true, slotId: preExisting.expected_slot_id ?? null };
    if (hasSlotField) {
      parsedSlot = parseExpectedSlotId(db, body.expectedSlotId);
      if (!parsedSlot.ok) {
        return res.status(400).json({ error: parsedSlot.error });
      }
    }

    const hasUrlField =
      body.spotifyUrl !== undefined ||
      body.url !== undefined ||
      body.listenUrl !== undefined;

    if (!hasUrlField && !hasSlotField) {
      return res
        .status(400)
        .json({ error: 'Provide a Spotify track URL or lineup set' });
    }

    const rawUrl = String(
      body.spotifyUrl ?? body.url ?? body.listenUrl ?? ''
    ).trim();
    const urlUnchanged =
      !hasUrlField ||
      (rawUrl.length > 0 &&
        (rawUrl === preExisting.listen_url ||
          (preExisting.spotify_track_id &&
            extractSpotifyTrackId(rawUrl) === preExisting.spotify_track_id)));

    let payload = null;
    if (!urlUnchanged) {
      try {
        payload = await resolveAndValidateSpotifyTrack(rawUrl, spotifyResolver);
      } catch (err) {
        const status = err instanceof SpotifyError ? err.statusCode : 400;
        return res.status(status).json({ error: err.message });
      }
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

      const nextExpectedSlotId = hasSlotField
        ? parsedSlot.slotId
        : existing.expected_slot_id;

      if (payload) {
        const duplicate = db
          .prepare(
            `SELECT id FROM tracks
             WHERE user_id = ? AND id != ?
               AND (track_key = ? OR (spotify_track_id != '' AND spotify_track_id = ?))`
          )
          .get(req.user.id, trackId, payload.trackKey, payload.spotifyTrackId);
        if (duplicate) {
          return {
            status: 409,
            body: { error: 'You already picked this track' },
          };
        }

        db.prepare(
          `UPDATE tracks
           SET artist = ?, title = ?, listen_url = ?, track_key = ?,
               spotify_track_id = ?, album_art_url = ?, expected_slot_id = ?,
               updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(
          payload.artist,
          payload.title,
          payload.listenUrl,
          payload.trackKey,
          payload.spotifyTrackId,
          payload.albumArtUrl,
          nextExpectedSlotId,
          trackId,
          req.user.id
        );
      } else {
        db.prepare(
          `UPDATE tracks
           SET expected_slot_id = ?, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(nextExpectedSlotId, trackId, req.user.id);
      }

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
      if (getSetting(db, 'live_mode', '0') !== '1') {
        return {
          status: 403,
          body: {
            error: 'Live mode is not active yet — scoring is currently locked',
          },
        };
      }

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

      const trackPoints = calculateTrackPoints(
        (buildPickMap(db).get(track.track_key) ?? []).length || 1
      );

      db.prepare(
        `UPDATE tracks
         SET played = 1, played_at = ?, played_event_id = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`
      ).run(playedAt, safeEventId, trackId, req.user.id);

      db.prepare(
        `INSERT INTO score_events (user_id, track_id, username, artist, title, event_type, points)
         VALUES (?, ?, ?, ?, ?, 'played', ?)`
      ).run(
        req.user.id,
        trackId,
        req.user.displayName || req.user.username,
        track.artist,
        track.title,
        trackPoints
      );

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
