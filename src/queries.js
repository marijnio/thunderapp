import { extractSpotifyTrackId } from './spotify.js';

export function buildPickMap(db) {
  const rows = db
    .prepare(
      `SELECT t.track_key, u.username
       FROM tracks t
       JOIN users u ON u.id = t.user_id
       ORDER BY u.username COLLATE NOCASE ASC`
    )
    .all();

  const map = new Map();
  for (const row of rows) {
    let list = map.get(row.track_key);
    if (!list) {
      list = [];
      map.set(row.track_key, list);
    }
    list.push(row.username);
  }
  return map;
}

export function mapTrackRow(row, pickMap) {
  const pickedByUsers = pickMap.get(row.track_key) ?? [];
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
  return rows.map((row) => mapTrackRow(row, pickMap));
}

export function buildLeaderboard(db) {
  const rows = db
    .prepare(
      `SELECT
         u.id,
         u.username,
         u.role,
         COUNT(t.id) AS totalTracks,
         COALESCE(SUM(CASE WHEN t.played = 1 THEN 1 ELSE 0 END), 0) AS score,
         MAX(CASE WHEN t.played = 1 THEN t.played_at ELSE NULL END) AS lastScoredAt
       FROM users u
       LEFT JOIN tracks t ON t.user_id = u.id
       GROUP BY u.id
       ORDER BY score DESC, totalTracks DESC, u.username COLLATE NOCASE ASC`
    )
    .all();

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
      role: row.role,
      score: row.score,
      totalTracks: row.totalTracks,
      maxTracks: 15,
      lastScoredAt: row.lastScoredAt || null,
    };
  });
}
