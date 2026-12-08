import { Router } from 'express';
import { getSetting } from '../db.js';
import { listMemes } from '../memes.js';
import { matchArtistToTimetable } from '../normalize.js';
import { buildLeaderboard, enrichTracks } from '../queries.js';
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
        pickedByUsers: [],
      };
      grouped.set(row.trackKey, entry);
    } else if (!entry.listenUrl && row.listenUrl) {
      entry.listenUrl = row.listenUrl;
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
      maxTracks: MAX_TRACKS_PER_PLAYER,
      eventConfig: getEventConfig(db, config),
      serverTime: new Date().toISOString(),
      leaderboard: buildLeaderboard(db),
      myTracks: enrichTracks(db, myRows),
      groupSuggestions: getGroupSuggestions(db),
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
    const slots = db
      .prepare(
        `SELECT id, stage, artist, start_time AS startTime, end_time AS endTime,
                start_offset_min AS startOffsetMin, end_offset_min AS endOffsetMin,
                sort_order AS sortOrder
         FROM timetable_slots
         ORDER BY sort_order ASC`
      )
      .all();

    const allTrackRows = db
      .prepare(
        `SELECT t.track_key AS trackKey, t.artist, t.title, t.listen_url AS listenUrl, t.played, u.username
         FROM tracks t
         JOIN users u ON u.id = t.user_id
         ORDER BY t.artist COLLATE NOCASE ASC, t.title COLLATE NOCASE ASC`
      )
      .all();

    const grouped = new Map();
    for (const row of allTrackRows) {
      let item = grouped.get(row.trackKey);
      if (!item) {
        item = {
          trackKey: row.trackKey,
          artist: row.artist,
          title: row.title,
          listenUrl: row.listenUrl || '',
          pickedByUsers: [],
          playedByUsers: [],
        };
        grouped.set(row.trackKey, item);
      } else if (!item.listenUrl && row.listenUrl) {
        item.listenUrl = row.listenUrl;
      }
      if (!item.pickedByUsers.includes(row.username)) {
        item.pickedByUsers.push(row.username);
      }
      if (row.played === 1 && !item.playedByUsers.includes(row.username)) {
        item.playedByUsers.push(row.username);
      }
    }

    const groupedTracks = Array.from(grouped.values());
    const enrichedSlots = slots.map((slot) => {
      const isShow = slot.artist === 'THUNDERDOME SHOW';
      const matchingPicks = isShow
        ? []
        : groupedTracks
            .filter((track) => matchArtistToTimetable(track.artist, slot.artist))
            .map((track) => ({
              artist: track.artist,
              title: track.title,
              listenUrl: track.listenUrl,
              pickedByCount: track.pickedByUsers.length,
              pickedByUsers: track.pickedByUsers,
              playedCount: track.playedByUsers.length,
            }));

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

  router.get('/recap', (req, res) => {
    const standings = buildLeaderboard(db);
    const topScore = standings.length > 0 ? standings[0].score : 0;
    const winners =
      topScore > 0 ? standings.filter((s) => s.score === topScore) : [];

    const allRows = db
      .prepare(
        `SELECT t.track_key AS trackKey, t.artist, t.title, t.listen_url AS listenUrl, t.played, u.username
         FROM tracks t
         JOIN users u ON u.id = t.user_id
         ORDER BY t.artist COLLATE NOCASE ASC, t.title COLLATE NOCASE ASC`
      )
      .all();

    const totalPicks = allRows.length;
    const totalPlayed = allRows.filter((r) => r.played === 1).length;
    const groupHitRatePct =
      totalPicks > 0 ? Math.round((totalPlayed / totalPicks) * 100) : 0;

    const grouped = new Map();
    for (const row of allRows) {
      let item = grouped.get(row.trackKey);
      if (!item) {
        item = {
          trackKey: row.trackKey,
          artist: row.artist,
          title: row.title,
          listenUrl: row.listenUrl || '',
          pickedBy: [],
          playedBy: [],
        };
        grouped.set(row.trackKey, item);
      } else if (!item.listenUrl && row.listenUrl) {
        item.listenUrl = row.listenUrl;
      }
      if (!item.pickedBy.includes(row.username)) {
        item.pickedBy.push(row.username);
      }
      if (row.played === 1 && !item.playedBy.includes(row.username)) {
        item.playedBy.push(row.username);
      }
    }

    const uniqueList = Array.from(grouped.values());
    const uniqueTracksPicked = uniqueList.length;
    const uniqueTracksPlayed = uniqueList.filter(
      (t) => t.playedBy.length > 0
    ).length;
    const uniqueHitRatePct =
      uniqueTracksPicked > 0
        ? Math.round((uniqueTracksPlayed / uniqueTracksPicked) * 100)
        : 0;

    const popularHits = uniqueList
      .filter((t) => t.pickedBy.length >= 2 && t.playedBy.length >= 1)
      .sort(
        (a, b) =>
          b.playedBy.length - a.playedBy.length ||
          b.pickedBy.length - a.pickedBy.length ||
          a.artist.localeCompare(b.artist)
      );

    const unplayedTracks = uniqueList
      .filter((t) => t.playedBy.length === 0)
      .sort(
        (a, b) =>
          b.pickedBy.length - a.pickedBy.length ||
          a.artist.localeCompare(b.artist) ||
          a.title.localeCompare(b.title)
      );

    const lines = [
      '⚡ THUNDERAPP — NIGHT RECAP ⚡',
      '15 tracks. Zero mercy.',
      '',
    ];

    if (winners.length === 1) {
      lines.push(
        `🏆 WINNER: ${winners[0].username} (${winners[0].score}/15)`
      );
    } else if (winners.length > 1) {
      lines.push(
        `🏆 TIE WINNERS: ${winners.map((w) => w.username).join(' & ')} (${topScore}/15)`
      );
    } else {
      lines.push('🏆 WINNER: No tracks confirmed yet');
    }

    lines.push(
      `🎯 GROUP HIT RATE: ${groupHitRatePct}% (${totalPlayed}/${totalPicks} picks played)`
    );
    lines.push('');
    lines.push('📊 FINAL STANDINGS');
    for (const player of standings) {
      lines.push(
        `#${player.rank} ${player.username} — ${player.score}/${player.maxTracks} (${player.totalTracks} picked)`
      );
    }

    if (unplayedTracks.length > 0) {
      lines.push('');
      lines.push(`💀 UNPLAYED TRACKS (${unplayedTracks.length})`);
      for (const track of unplayedTracks) {
        lines.push(
          `• ${track.artist} — ${track.title} (picked by ${track.pickedBy.join(', ')})`
        );
      }
    }

    return res.json({
      winners,
      topScore,
      standings,
      stats: {
        totalPlayers: standings.length,
        totalPicks,
        totalPlayed,
        groupHitRatePct,
        uniqueTracksPicked,
        uniqueTracksPlayed,
        uniqueHitRatePct,
      },
      popularHits,
      unplayedTracks,
      shareText: lines.join('\n'),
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
