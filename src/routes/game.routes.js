import express, { Router } from 'express';
import {
  avatarUrlFromFile,
  deleteAvatarFile,
  detectImageFormat,
  MAX_AVATAR_BYTES,
  saveAvatarFile,
} from '../avatars.js';
import {
  getMaxTracks,
  getPartyTimeOverrideMin,
  getSetting,
  MAX_BPM,
  MAX_SET_RATING,
  MIN_BPM,
  MIN_SET_RATING,
} from '../db.js';
import { listMemes } from '../memes.js';
import { getSlotStatus, resolvePartyTime } from '../partyTime.js';
import {
  buildLeaderboard,
  buildPickMap,
  createEmptyRatingSummary,
  listBpmLogs,
  listMapMarkers,
  listSetRatingsBySlot,
  listTimetableSlots,
  listUserTracks,
} from '../queries.js';
import { BASE_TRACK_POINTS, calculateTrackPoints } from '../scoring.js';
import { extractSpotifyTrackId } from '../spotify.js';

function getEventConfig(db, config) {
  return {
    eventName: getSetting(db, 'event_name', 'Friday Timetable — ORDER'),
    eventDate: getSetting(db, 'event_date', config.eventDate),
    eventTimezone: getSetting(db, 'event_timezone', config.eventTimezone),
    partyTimeOverrideMin: getPartyTimeOverrideMin(db),
  };
}

export function createGameRouter(
  db,
  config,
  { requireAuth },
  { nowFn = () => Date.now() } = {}
) {
  const router = Router();
  router.use(requireAuth);

  router.get('/state', (req, res) => {
    const latestRow = db
      .prepare('SELECT COALESCE(MAX(id), 0) AS latestId FROM score_events')
      .get();
    const latestEventId = latestRow.latestId;

    let newEvents = [];
    if (req.query.since !== undefined && req.query.since !== '') {
      const sinceId = Number(req.query.since);
      if (Number.isInteger(sinceId) && sinceId >= 0) {
        newEvents = db
          .prepare(
            `SELECT id, user_id AS userId, track_id AS trackId, username, artist, title, event_type AS eventType, points, created_at AS createdAt
             FROM score_events
             WHERE id > ? AND event_type = 'played' AND user_id != ?
             ORDER BY id ASC
             LIMIT 20`
          )
          .all(sinceId, req.user.id);
      }
    }

    return res.json({
      user: req.user,
      draftLocked: getSetting(db, 'draft_locked', '0') === '1',
      liveMode: getSetting(db, 'live_mode', '0') === '1',
      maxTracks: getMaxTracks(db),
      baseTrackPoints: BASE_TRACK_POINTS,
      eventConfig: getEventConfig(db, config),
      serverTime: new Date(nowFn()).toISOString(),
      leaderboard: buildLeaderboard(db),
      myTracks: listUserTracks(db, req.user.id),
      timetableSlots: listTimetableSlots(db),
      setRatings: listSetRatingsBySlot(db, req.user.id),
      mapMarkers: listMapMarkers(db),
      bpmLogs: listBpmLogs(db),
      newEvents,
      latestEventId,
    });
  });

  router.get('/players/:id/tracks', (req, res) => {
    const playerId = Number(req.params.id);
    if (!Number.isInteger(playerId) || playerId <= 0) {
      return res.status(400).json({ error: 'Invalid player ID' });
    }

    const player = db
      .prepare(
        `SELECT id, username,
                COALESCE(NULLIF(TRIM(display_name), ''), username) AS displayName,
                role, avatar_file
         FROM users WHERE id = ?`
      )
      .get(playerId);
    if (!player) {
      return res.status(404).json({ error: 'Player not found' });
    }

    const tracks = listUserTracks(db, playerId);
    const playedTracks = tracks.filter((t) => t.played);
    const score = playedTracks.reduce((sum, t) => sum + t.points, 0);
    const playedCount = playedTracks.length;
    const potentialScore = tracks.reduce((sum, t) => sum + t.points, 0);
    const maxTracks = getMaxTracks(db);

    return res.json({
      player: {
        id: player.id,
        username: player.username,
        displayName: player.displayName,
        role: player.role,
        avatarUrl: avatarUrlFromFile(player.avatar_file),
        score,
        playedCount,
        potentialScore,
        totalTracks: tracks.length,
        maxTracks,
        maxPossibleScore: maxTracks * BASE_TRACK_POINTS,
      },
      tracks,
    });
  });

  router.get('/timetable', (req, res) => {
    const slots = listTimetableSlots(db);
    const globalPickMap = buildPickMap(db);

    const assignedTrackRows = db
      .prepare(
        `SELECT t.expected_slot_id AS expectedSlotId,
                t.track_key AS trackKey,
                t.artist,
                t.title,
                t.listen_url AS listenUrl,
                t.spotify_track_id AS spotifyTrackId,
                t.album_art_url AS albumArtUrl,
                t.played,
                COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName
         FROM tracks t
         JOIN users u ON u.id = t.user_id
         WHERE t.expected_slot_id IS NOT NULL
         ORDER BY t.created_at ASC, t.id ASC`
      )
      .all();

    const picksBySlotId = new Map();
    for (const row of assignedTrackRows) {
      let slotMap = picksBySlotId.get(row.expectedSlotId);
      if (!slotMap) {
        slotMap = new Map();
        picksBySlotId.set(row.expectedSlotId, slotMap);
      }

      let item = slotMap.get(row.trackKey);
      if (!item) {
        item = {
          trackKey: row.trackKey,
          artist: row.artist,
          title: row.title,
          listenUrl: row.listenUrl || '',
          spotifyTrackId:
            row.spotifyTrackId || extractSpotifyTrackId(row.listenUrl),
          albumArtUrl: row.albumArtUrl || '',
          pickedByUsers: [],
          playedByUsers: [],
        };
        slotMap.set(row.trackKey, item);
      } else {
        if (!item.listenUrl && row.listenUrl) {
          item.listenUrl = row.listenUrl;
        }
        if (!item.spotifyTrackId) {
          item.spotifyTrackId =
            row.spotifyTrackId || extractSpotifyTrackId(row.listenUrl);
        }
        if (!item.albumArtUrl && row.albumArtUrl) {
          item.albumArtUrl = row.albumArtUrl;
        }
      }
      if (!item.pickedByUsers.includes(row.displayName)) {
        item.pickedByUsers.push(row.displayName);
      }
      if (row.played === 1 && !item.playedByUsers.includes(row.displayName)) {
        item.playedByUsers.push(row.displayName);
      }
    }

    const setRatings = listSetRatingsBySlot(db, req.user.id);

    const enrichedSlots = slots.map((slot) => {
      const isShow =
        slot.artist === '???' ||
        (slot.startOffsetMin === 360 && slot.endOffsetMin === 390);
      const slotPicksMap = picksBySlotId.get(slot.id);
      const matchingPicks = slotPicksMap
        ? Array.from(slotPicksMap.values())
            .map((track) => {
              const globalPickedByCount = (
                globalPickMap.get(track.trackKey) ?? track.pickedByUsers
              ).length;
              return {
                trackKey: track.trackKey,
                artist: track.artist,
                title: track.title,
                listenUrl: track.listenUrl,
                spotifyTrackId: track.spotifyTrackId,
                albumArtUrl: track.albumArtUrl,
                pickedByCount: track.pickedByUsers.length,
                pickedByUsers: [...track.pickedByUsers].sort((a, b) =>
                  a.localeCompare(b, undefined, { sensitivity: 'base' })
                ),
                globalPickedByCount,
                points: calculateTrackPoints(globalPickedByCount || 1),
                playedCount: track.playedByUsers.length,
              };
            })
            .sort(
              (a, b) =>
                b.pickedByCount - a.pickedByCount ||
                a.artist.localeCompare(b.artist) ||
                a.title.localeCompare(b.title)
            )
        : [];

      return {
        ...slot,
        isShow,
        matchingPicks,
        ratingSummary: setRatings[slot.id] || createEmptyRatingSummary(),
      };
    });

    const eventConfig = getEventConfig(db, config);

    return res.json({
      stage: 'ORDER',
      eventName: eventConfig.eventName,
      eventDate: eventConfig.eventDate,
      eventTimezone: eventConfig.eventTimezone,
      partyTimeOverrideMin: eventConfig.partyTimeOverrideMin,
      serverTime: new Date(nowFn()).toISOString(),
      totalMinutes: 660,
      slots: enrichedSlots,
      setRatings,
    });
  });

  router.put('/timetable/slots/:id/rating', (req, res) => {
    const slotId = Number(req.params.id);
    if (!Number.isInteger(slotId) || slotId <= 0) {
      return res.status(400).json({ error: 'Invalid lineup set ID' });
    }

    const rawRating = req.body?.rating;
    if (
      typeof rawRating !== 'number' ||
      !Number.isInteger(rawRating) ||
      rawRating < MIN_SET_RATING ||
      rawRating > MAX_SET_RATING
    ) {
      return res.status(400).json({
        error: 'Rating must be a whole number between 1 and 10',
      });
    }

    const slots = listTimetableSlots(db);
    const slot = slots.find((s) => s.id === slotId);
    if (!slot) {
      return res.status(404).json({ error: 'Lineup set not found' });
    }

    const eventConfig = getEventConfig(db, config);
    const nowMs = nowFn();
    const partyTime = resolvePartyTime({
      eventDate: eventConfig.eventDate,
      eventTimezone: eventConfig.eventTimezone,
      partyTimeOverrideMin: eventConfig.partyTimeOverrideMin,
      nowMs,
      slots,
    });

    const slotStatus = getSlotStatus(slot, partyTime);
    if (slotStatus !== 'done') {
      const error =
        slotStatus === 'live'
          ? `You can rate ${slot.artist} once the set finishes at ${slot.endTime}`
          : `You can only rate ${slot.artist} after the set is done (${slot.endTime})`;
      return res.status(403).json({ error });
    }

    const nowIso = new Date(nowMs).toISOString();
    db.prepare(
      `INSERT INTO set_ratings (slot_id, user_id, rating, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(slot_id, user_id) DO UPDATE SET
         rating = excluded.rating,
         updated_at = excluded.updated_at`
    ).run(slotId, req.user.id, rawRating, nowIso, nowIso);

    const setRatings = listSetRatingsBySlot(db, req.user.id);
    return res.json({
      slotId,
      rating: rawRating,
      ratingSummary: setRatings[slotId] || createEmptyRatingSummary(),
      setRatings,
    });
  });

  router.delete('/timetable/slots/:id/rating', (req, res) => {
    const slotId = Number(req.params.id);
    if (!Number.isInteger(slotId) || slotId <= 0) {
      return res.status(400).json({ error: 'Invalid lineup set ID' });
    }

    const slot = db
      .prepare('SELECT id FROM timetable_slots WHERE id = ?')
      .get(slotId);
    if (!slot) {
      return res.status(404).json({ error: 'Lineup set not found' });
    }

    db.prepare('DELETE FROM set_ratings WHERE slot_id = ? AND user_id = ?').run(
      slotId,
      req.user.id
    );

    const setRatings = listSetRatingsBySlot(db, req.user.id);
    return res.json({
      ok: true,
      slotId,
      ratingSummary: setRatings[slotId] || createEmptyRatingSummary(),
      setRatings,
    });
  });

  router.get('/memes', (req, res) => {
    const files = listMemes(config.memesDir);
    return res.json({
      memes: files.map((file) => `/memes/${encodeURIComponent(file)}`),
    });
  });

  router.get('/map/markers', (req, res) => {
    return res.json({ markers: listMapMarkers(db) });
  });

  router.put('/map/marker', (req, res) => {
    const rawX = req.body?.x;
    const rawY = req.body?.y;
    if (
      typeof rawX !== 'number' ||
      !Number.isFinite(rawX) ||
      rawX < 0 ||
      rawX > 1 ||
      typeof rawY !== 'number' ||
      !Number.isFinite(rawY) ||
      rawY < 0 ||
      rawY > 1
    ) {
      return res.status(400).json({
        error: 'Valid normalized coordinates x and y (0 to 1) are required',
      });
    }

    const x = Math.round(rawX * 10000) / 10000;
    const y = Math.round(rawY * 10000) / 10000;
    const updatedAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO map_markers (user_id, x, y, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         x = excluded.x,
         y = excluded.y,
         updated_at = excluded.updated_at`
    ).run(req.user.id, x, y, updatedAt);

    return res.json({
      marker: {
        userId: req.user.id,
        username: req.user.username,
        displayName: req.user.displayName || req.user.username,
        avatarUrl: req.user.avatarUrl || '',
        x,
        y,
        updatedAt,
      },
      markers: listMapMarkers(db),
    });
  });

  router.delete('/map/marker', (req, res) => {
    db.prepare('DELETE FROM map_markers WHERE user_id = ?').run(req.user.id);
    return res.json({ ok: true, markers: listMapMarkers(db) });
  });

  router.put(
    '/profile/avatar',
    express.raw({
      type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
      limit: MAX_AVATAR_BYTES,
    }),
    (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({
          error: 'Please upload a PNG, JPEG, WebP, or GIF image (max 2MB)',
        });
      }

      if (!detectImageFormat(req.body)) {
        return res.status(400).json({
          error: 'Invalid or unsupported image format. Use PNG, JPEG, WebP, or GIF.',
        });
      }

      const prevRow = db
        .prepare('SELECT avatar_file FROM users WHERE id = ?')
        .get(req.user.id);
      const prevFile = prevRow?.avatar_file || '';

      const filename = saveAvatarFile(config.avatarsDir, req.user.id, req.body);
      if (!filename) {
        return res.status(400).json({
          error: 'Could not save image. Please try another PNG, JPEG, WebP, or GIF.',
        });
      }

      db.prepare('UPDATE users SET avatar_file = ? WHERE id = ?').run(
        filename,
        req.user.id
      );

      if (prevFile && prevFile !== filename) {
        deleteAvatarFile(config.avatarsDir, prevFile);
      }

      const avatarUrl = avatarUrlFromFile(filename);
      return res.json({
        avatarUrl,
        user: {
          ...req.user,
          avatarUrl,
        },
      });
    }
  );

  router.delete('/profile/avatar', (req, res) => {
    const prevRow = db
      .prepare('SELECT avatar_file FROM users WHERE id = ?')
      .get(req.user.id);
    const prevFile = prevRow?.avatar_file || '';

    db.prepare("UPDATE users SET avatar_file = '' WHERE id = ?").run(req.user.id);

    if (prevFile) {
      deleteAvatarFile(config.avatarsDir, prevFile);
    }

    return res.json({
      avatarUrl: '',
      user: {
        ...req.user,
        avatarUrl: '',
      },
    });
  });

  router.put('/profile/display-name', (req, res) => {
    const raw = req.body?.displayName;
    if (raw !== undefined && raw !== null && typeof raw !== 'string') {
      return res.status(400).json({ error: 'Display name must be a string' });
    }

    const displayName = String(raw ?? '').trim();
    if (/[\u0000-\u001F\u007F]/.test(displayName)) {
      return res.status(400).json({
        error: 'Display name cannot contain control characters',
      });
    }

    if (displayName.length > 0 && (displayName.length < 2 || displayName.length > 32)) {
      return res.status(400).json({
        error: 'Display name must be between 2 and 32 characters',
      });
    }

    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(
      displayName,
      req.user.id
    );

    const effectiveName = displayName || req.user.username;
    return res.json({
      displayName: effectiveName,
      user: {
        ...req.user,
        displayName: effectiveName,
      },
    });
  });

  router.get('/bpm', (req, res) => {
    const eventConfig = getEventConfig(db, config);
    const slots = listTimetableSlots(db);
    const nowMs = nowFn();
    const partyTime = resolvePartyTime({
      eventDate: eventConfig.eventDate,
      eventTimezone: eventConfig.eventTimezone,
      partyTimeOverrideMin: eventConfig.partyTimeOverrideMin,
      nowMs,
      slots,
    });

    return res.json({
      logs: listBpmLogs(db),
      partyTime,
      serverTime: new Date(nowMs).toISOString(),
    });
  });

  router.post('/bpm', (req, res) => {
    const rawBpm = req.body?.bpm;
    if (typeof rawBpm !== 'number' || !Number.isFinite(rawBpm)) {
      return res
        .status(400)
        .json({ error: 'BPM must be a number between 40 and 400' });
    }
    const bpm = Math.round(rawBpm);
    if (bpm < MIN_BPM || bpm > MAX_BPM) {
      return res
        .status(400)
        .json({ error: 'BPM must be a number between 40 and 400' });
    }

    const rawTapCount = req.body?.tapCount;
    let tapCount = null;
    if (rawTapCount !== undefined && rawTapCount !== null) {
      if (
        typeof rawTapCount !== 'number' ||
        !Number.isInteger(rawTapCount) ||
        rawTapCount < 2 ||
        rawTapCount > 9999
      ) {
        return res.status(400).json({ error: 'Invalid tap count' });
      }
      tapCount = rawTapCount;
    }

    const eventConfig = getEventConfig(db, config);
    const slots = listTimetableSlots(db);
    const nowMs = nowFn();
    const partyTime = resolvePartyTime({
      eventDate: eventConfig.eventDate,
      eventTimezone: eventConfig.eventTimezone,
      partyTimeOverrideMin: eventConfig.partyTimeOverrideMin,
      nowMs,
      slots,
    });
    const createdAt = new Date(nowMs).toISOString();

    const info = db
      .prepare(
        `INSERT INTO bpm_logs (
           user_id, bpm, tap_count, slot_id, artist_name,
           slot_start_time, slot_end_time, party_clock,
           party_offset_min, is_simulated_time, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user.id,
        bpm,
        tapCount,
        partyTime.slotId,
        partyTime.artistName,
        partyTime.slotStartTime,
        partyTime.slotEndTime,
        partyTime.clock,
        partyTime.offsetMin,
        partyTime.isOverride ? 1 : 0,
        createdAt
      );

    const insertedId = Number(info.lastInsertRowid);
    const logs = listBpmLogs(db);
    const log = logs.find((item) => item.id === insertedId) || null;

    return res.status(201).json({ log, logs });
  });

  router.delete('/bpm/:id', (req, res) => {
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      return res.status(400).json({ error: 'Invalid BPM entry ID' });
    }

    const existing = db
      .prepare('SELECT id, user_id FROM bpm_logs WHERE id = ?')
      .get(entryId);
    if (!existing) {
      return res.status(404).json({ error: 'BPM entry not found' });
    }

    if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
      return res
        .status(403)
        .json({ error: 'You can only delete your own BPM entries' });
    }

    db.prepare('DELETE FROM bpm_logs WHERE id = ?').run(entryId);
    return res.json({ ok: true, logs: listBpmLogs(db) });
  });

  return router;
}
