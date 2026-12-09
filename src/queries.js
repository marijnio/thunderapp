import { avatarUrlFromFile } from './avatars.js';
import { getMaxTracks } from './db.js';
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
  const rows = db
    .prepare(
      `SELECT
         u.id,
         u.username,
         COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS displayName,
         u.role,
         u.avatar_file AS avatarFile,
         COUNT(t.id) AS totalTracks,
         COALESCE(SUM(CASE WHEN t.played = 1 THEN 1 ELSE 0 END), 0) AS score,
         MAX(CASE WHEN t.played = 1 THEN t.played_at ELSE NULL END) AS lastScoredAt
       FROM users u
       LEFT JOIN tracks t ON t.user_id = u.id
       GROUP BY u.id
       ORDER BY score DESC, totalTracks DESC, displayName COLLATE NOCASE ASC`
    )
    .all();

  const maxTracks = getMaxTracks(db);
  let currentRank = 0;
  let lastScore = null;
  return rows.map((row, index) => {
    if (row.score !== lastScore) {
      currentRank = index + 1;
      lastScore = row.score;
    }
    return {
      rank: currentRank,
      id: row.id,
      username: row.username,
      displayName: row.displayName,
      role: row.role,
      avatarUrl: avatarUrlFromFile(row.avatarFile),
      score: row.score,
      totalTracks: row.totalTracks,
      maxTracks,
      lastScoredAt: row.lastScoredAt || null,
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
