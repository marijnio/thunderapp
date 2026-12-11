import { avatarUrlFromFile } from './avatars.js';
import { getMaxTracks } from './db.js';
import { BASE_TRACK_POINTS, calculateTrackPoints } from './scoring.js';
import { extractSpotifyTrackId } from './spotify.js';

export function listTimetableSlots(db) {
  return db
    .prepare(
      `SELECT id, stage, artist, start_time AS startTime, end_time AS endTime,
              start_offset_min AS startOffsetMin, end_offset_min AS endOffsetMin,
              sort_order AS sortOrder
       FROM timetable_slots
       ORDER BY sort_order ASC`
    )
    .all();
}

export function buildSlotMap(db) {
  const slots = listTimetableSlots(db);
  const map = new Map();
  for (const slot of slots) {
    map.set(slot.id, slot);
  }
  return map;
}

export function buildPickMap(db) {
  const rows = db
    .prepare(
      `SELECT t.track_key,
              COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName
       FROM tracks t
       JOIN users u ON u.id = t.user_id
       ORDER BY displayName COLLATE NOCASE ASC`
    )
    .all();

  const map = new Map();
  for (const row of rows) {
    let list = map.get(row.track_key);
    if (!list) {
      list = [];
      map.set(row.track_key, list);
    }
    list.push(row.displayName);
  }
  return map;
}

export function mapTrackRow(row, pickMap, slotMap = null) {
  const pickedByUsers = pickMap.get(row.track_key) ?? [];
  const points = calculateTrackPoints(pickedByUsers.length || 1);
  const expectedSlotId = row.expected_slot_id ?? null;
  const matchedSlot =
    expectedSlotId && slotMap ? slotMap.get(expectedSlotId) ?? null : null;
  const expectedSlot = matchedSlot
    ? {
        id: matchedSlot.id,
        artist: matchedSlot.artist,
        startTime: matchedSlot.startTime,
        endTime: matchedSlot.endTime,
        startOffsetMin: matchedSlot.startOffsetMin,
        sortOrder: matchedSlot.sortOrder,
      }
    : null;

  return {
    id: row.id,
    userId: row.user_id,
    artist: row.artist,
    title: row.title,
    listenUrl: row.listen_url || '',
    spotifyTrackId:
      row.spotify_track_id || extractSpotifyTrackId(row.listen_url),
    albumArtUrl: row.album_art_url || '',
    trackKey: row.track_key,
    expectedSlotId,
    expectedSlot,
    played: Boolean(row.played),
    playedAt: row.played_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    pickedByCount: pickedByUsers.length,
    pickedByUsers,
    points,
  };
}

export function enrichTracks(db, rows) {
  const pickMap = buildPickMap(db);
  const slotMap = buildSlotMap(db);
  return rows.map((row) => mapTrackRow(row, pickMap, slotMap));
}

export function listUserTracks(db, userId) {
  const rows = db
    .prepare(
      `SELECT t.*
       FROM tracks t
       LEFT JOIN timetable_slots s ON s.id = t.expected_slot_id
       WHERE t.user_id = ?
       ORDER BY
         CASE WHEN s.id IS NULL THEN 1 ELSE 0 END ASC,
         s.start_offset_min ASC,
         s.sort_order ASC,
         t.created_at ASC,
         t.id ASC`
    )
    .all(userId);
  return enrichTracks(db, rows);
}

export function buildLeaderboard(db) {
  const users = db
    .prepare(
      `SELECT
         u.id,
         u.username,
         COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName,
         u.role,
         u.avatar_file AS avatarFile
       FROM users u`
    )
    .all();

  const tracks = db
    .prepare(
      `SELECT user_id AS userId, track_key AS trackKey, played, played_at AS playedAt
       FROM tracks`
    )
    .all();

  const pickCountByKey = new Map();
  for (const t of tracks) {
    pickCountByKey.set(t.trackKey, (pickCountByKey.get(t.trackKey) || 0) + 1);
  }

  const statsByUser = new Map();
  for (const u of users) {
    statsByUser.set(u.id, {
      totalTracks: 0,
      playedCount: 0,
      score: 0,
      potentialScore: 0,
      soloCount: 0,
      lastScoredAt: null,
    });
  }

  for (const t of tracks) {
    const stats = statsByUser.get(t.userId);
    if (!stats) continue;
    const pickCount = pickCountByKey.get(t.trackKey) || 1;
    const pts = calculateTrackPoints(pickCount);
    stats.totalTracks += 1;
    stats.potentialScore += pts;
    if (pickCount === 1) {
      stats.soloCount += 1;
    }
    if (t.played === 1) {
      stats.playedCount += 1;
      stats.score += pts;
      if (t.playedAt && (!stats.lastScoredAt || t.playedAt > stats.lastScoredAt)) {
        stats.lastScoredAt = t.playedAt;
      }
    }
  }

  const maxTracks = getMaxTracks(db);
  const maxPossibleScore = maxTracks * BASE_TRACK_POINTS;

  const aggregated = users.map((u) => {
    const stats = statsByUser.get(u.id);
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      avatarUrl: avatarUrlFromFile(u.avatarFile),
      score: stats.score,
      playedCount: stats.playedCount,
      potentialScore: stats.potentialScore,
      soloCount: stats.soloCount,
      totalTracks: stats.totalTracks,
      maxTracks,
      maxPossibleScore,
      lastScoredAt: stats.lastScoredAt,
    };
  });

  aggregated.sort(
    (a, b) =>
      b.score - a.score ||
      b.playedCount - a.playedCount ||
      b.totalTracks - a.totalTracks ||
      a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' })
  );

  let currentRank = 0;
  let lastScore = null;
  return aggregated.map((row, index) => {
    if (row.score !== lastScore) {
      currentRank = index + 1;
      lastScore = row.score;
    }
    return {
      rank: currentRank,
      ...row,
    };
  });
}

export function listMapMarkers(db) {
  const rows = db
    .prepare(
      `SELECT
         m.user_id AS userId,
         u.username,
         COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName,
         u.avatar_file AS avatarFile,
         m.x,
         m.y,
         m.updated_at AS updatedAt
       FROM map_markers m
       JOIN users u ON u.id = m.user_id
       ORDER BY m.updated_at DESC, displayName COLLATE NOCASE ASC`
    )
    .all();

  return rows.map((row) => ({
    userId: row.userId,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: avatarUrlFromFile(row.avatarFile),
    x: row.x,
    y: row.y,
    updatedAt: row.updatedAt,
  }));
}

export function listBpmLogs(db, limit = 100) {
  const rows = db
    .prepare(
      `SELECT
         b.id,
         b.user_id AS userId,
         u.username,
         COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName,
         u.avatar_file AS avatarFile,
         b.bpm,
         b.tap_count AS tapCount,
         b.slot_id AS slotId,
         b.artist_name AS artistName,
         b.slot_start_time AS slotStartTime,
         b.slot_end_time AS slotEndTime,
         s.start_offset_min AS slotStartOffsetMin,
         s.end_offset_min AS slotEndOffsetMin,
         b.party_clock AS partyClock,
         b.party_offset_min AS partyOffsetMin,
         b.is_simulated_time AS isSimulatedTime,
         b.created_at AS createdAt
       FROM bpm_logs b
       JOIN users u ON u.id = b.user_id
       LEFT JOIN timetable_slots s ON s.id = b.slot_id
       ORDER BY b.id DESC
       LIMIT ?`
    )
    .all(limit);

  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: avatarUrlFromFile(row.avatarFile),
    bpm: row.bpm,
    tapCount: row.tapCount ?? null,
    slotId: row.slotId ?? null,
    artistName: row.artistName,
    slotStartTime: row.slotStartTime,
    slotEndTime: row.slotEndTime,
    isShow: Boolean(
      row.artistName === '???' ||
        (row.slotStartOffsetMin === 360 && row.slotEndOffsetMin === 390)
    ),
    partyClock: row.partyClock,
    partyOffsetMin: row.partyOffsetMin ?? null,
    isSimulatedTime: Boolean(row.isSimulatedTime),
    createdAt: row.createdAt,
  }));
}

export function createEmptyRatingSummary() {
  return {
    average: null,
    count: 0,
    myRating: null,
    ratings: [],
  };
}

export function listSetRatingsBySlot(db, currentUserId = null) {
  const slots = listTimetableSlots(db);
  const result = {};
  for (const slot of slots) {
    result[slot.id] = createEmptyRatingSummary();
  }

  const rows = db
    .prepare(
      `SELECT
         r.id,
         r.slot_id AS slotId,
         r.user_id AS userId,
         r.rating,
         r.created_at AS createdAt,
         r.updated_at AS updatedAt,
         u.username,
         COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName,
         u.avatar_file AS avatarFile
       FROM set_ratings r
       JOIN users u ON u.id = r.user_id
       ORDER BY r.rating DESC, r.updated_at DESC, displayName COLLATE NOCASE ASC`
    )
    .all();

  const sumsBySlot = new Map();
  for (const row of rows) {
    let summary = result[row.slotId];
    if (!summary) {
      summary = createEmptyRatingSummary();
      result[row.slotId] = summary;
    }

    summary.ratings.push({
      userId: row.userId,
      username: row.username,
      displayName: row.displayName,
      avatarUrl: avatarUrlFromFile(row.avatarFile),
      rating: row.rating,
      updatedAt: row.updatedAt,
    });

    sumsBySlot.set(row.slotId, (sumsBySlot.get(row.slotId) || 0) + row.rating);
    if (currentUserId !== null && row.userId === currentUserId) {
      summary.myRating = row.rating;
    }
  }

  for (const [slotId, summary] of Object.entries(result)) {
    const count = summary.ratings.length;
    summary.count = count;
    if (count > 0) {
      const sum = sumsBySlot.get(Number(slotId)) || 0;
      summary.average = Math.round((sum / count) * 10) / 10;
    }
  }

  return result;
}
