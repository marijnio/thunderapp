import { Router } from 'express';
import { getSetting } from '../db.js';
import { listMemes } from '../memes.js';
import {
  buildLeaderboard,
  enrichTracks,
  listTimetableSlots,
} from '../queries.js';
import { extractSpotifyTrackId } from '../spotify.js';
import { MAX_TRACKS_PER_PLAYER } from './tracks.routes.js';

function getEventConfig(db, config) {
  return {
    eventName: getSetting(db, 'event_name', 'Friday Timetable — ORDER'),
    eventDate: getSetting(db, 'event_date', config.eventDate),
    eventTimezone: getSetting(db, 'event_timezone', config.eventTimezone),
  };
}

function getGroupSuggestions(db) {
  const rows = db
    .prepare(
      `SELECT
         t.track_key AS trackKey,
         t.artist,
         t.title,
         t.listen_url AS listenUrl,
         t.spotify_track_id AS spotifyTrackId,
         t.album_art_url AS albumArtUrl,
         u.username
       FROM tracks t
       JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at ASC, t.id ASC`
    )
    .all();

  const grouped = new Map();
  for (const row of rows) {
    let entry = grouped.get(row.trackKey);
    if (!entry) {
      entry = {
        trackKey: row.trackKey,
        artist: row.artist,
        title: row.title,
        listenUrl: row.listenUrl || '',
        spotifyTrackId:
          row.spotifyTrackId || extractSpotifyTrackId(row.listenUrl),
        albumArtUrl: row.albumArtUrl || '',
        pickedByUsers: [],
      };
      grouped.set(row.trackKey, entry);
    } else {
      if (!entry.listenUrl && row.listenUrl) {
        entry.listenUrl = row.listenUrl;
      }
      if (!entry.spotifyTrackId) {
        entry.spotifyTrackId =
          row.spotifyTrackId || extractSpotifyTrackId(row.listenUrl);
      }
      if (!entry.albumArtUrl && row.albumArtUrl) {
        entry.albumArtUrl = row.albumArtUrl;
      }
    }
    if (!entry.pickedByUsers.includes(row.username)) {
      entry.pickedByUsers.push(row.username);
    }
  }

  return Array.from(grouped.values())
    .map((item) => ({
      ...item,
      pickedByCount: item.pickedByUsers.length,
    }))
    .sort(
      (a, b) =>
        b.pickedByCount - a.pickedByCount ||
        a.artist.localeCompare(b.artist) ||
        a.title.localeCompare(b.title)
    );
}

export function createGameRouter(db, config, { requireAuth }) {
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
            `SELECT id, user_id AS userId, track_id AS trackId, username, artist, title, event_type AS eventType, created_at AS createdAt
             FROM score_events
             WHERE id > ? AND event_type = 'played' AND user_id != ?
             ORDER BY id ASC
             LIMIT 20`
          )
          .all(sinceId, req.user.id);
      }
    }

    const myRows = db
      .prepare(
        `SELECT * FROM tracks
         WHERE user_id = ?
         ORDER BY played ASC, created_at ASC, id ASC`
      )
      .all(req.user.id);

    return res.json({
      draftLocked: getSetting(db, 'draft_locked', '0') === '1',
      liveMode: getSetting(db, 'live_mode', '0') === '1',
      maxTracks: MAX_TRACKS_PER_PLAYER,
      eventConfig: getEventConfig(db, config),
      serverTime: new Date().toISOString(),
      leaderboard: buildLeaderboard(db),
      myTracks: enrichTracks(db, myRows),
      groupSuggestions: getGroupSuggestions(db),
      timetableSlots: listTimetableSlots(db),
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
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(playerId);
    if (!player) {
      return res.status(404).json({ error: 'Player not found' });
    }

    const rows = db
      .prepare(
        `SELECT * FROM tracks
         WHERE user_id = ?
         ORDER BY played DESC, artist COLLATE NOCASE ASC, title COLLATE NOCASE ASC`
      )
      .all(playerId);

    const tracks = enrichTracks(db, rows);
    const score = tracks.filter((t) => t.played).length;

    return res.json({
      player: {
        id: player.id,
        username: player.username,
        role: player.role,
        score,
        totalTracks: tracks.length,
        maxTracks: MAX_TRACKS_PER_PLAYER,
      },
      tracks,
    });
  });

  router.get('/timetable', (req, res) => {
    const slots = listTimetableSlots(db);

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
                u.username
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
      if (!item.pickedByUsers.includes(row.username)) {
        item.pickedByUsers.push(row.username);
      }
      if (row.played === 1 && !item.playedByUsers.includes(row.username)) {
        item.playedByUsers.push(row.username);
      }
    }

    const enrichedSlots = slots.map((slot) => {
      const isShow =
        slot.artist === '???' ||
        (slot.startOffsetMin === 360 && slot.endOffsetMin === 390);
      const slotPicksMap = picksBySlotId.get(slot.id);
      const matchingPicks = slotPicksMap
        ? Array.from(slotPicksMap.values())
            .map((track) => ({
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
              playedCount: track.playedByUsers.length,
            }))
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
      };
    });

    const eventConfig = getEventConfig(db, config);

    return res.json({
      stage: 'ORDER',
      eventName: eventConfig.eventName,
      eventDate: eventConfig.eventDate,
      eventTimezone: eventConfig.eventTimezone,
      serverTime: new Date().toISOString(),
      totalMinutes: 660,
      slots: enrichedSlots,
    });
  });

  router.get('/memes', (req, res) => {
    const files = listMemes(config.memesDir);
    return res.json({
      memes: files.map((file) => `/memes/${encodeURIComponent(file)}`),
    });
  });

  return router;
}
