import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { normalizeTrackKey } from './normalize.js';
import { BASE_TRACK_POINTS } from './scoring.js';

export function initDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('admin', 'player')),
      display_name TEXT NOT NULL DEFAULT '',
      avatar_file TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS map_markers (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      x REAL NOT NULL CHECK (x >= 0 AND x <= 1),
      y REAL NOT NULL CHECK (y >= 0 AND y <= 1),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS timetable_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage TEXT NOT NULL DEFAULT 'ORDER',
      artist TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      start_offset_min INTEGER NOT NULL,
      end_offset_min INTEGER NOT NULL,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tracks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      artist TEXT NOT NULL,
      title TEXT NOT NULL,
      listen_url TEXT NOT NULL DEFAULT '',
      spotify_track_id TEXT NOT NULL DEFAULT '',
      album_art_url TEXT NOT NULL DEFAULT '',
      track_key TEXT NOT NULL,
      expected_slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL,
      played INTEGER NOT NULL DEFAULT 0 CHECK (played IN (0, 1)),
      played_at TEXT,
      played_event_id TEXT UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, track_key)
    );

    CREATE TABLE IF NOT EXISTS score_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      artist TEXT NOT NULL,
      title TEXT NOT NULL,
      event_type TEXT NOT NULL CHECK (event_type IN ('played', 'unplayed')),
      points INTEGER NOT NULL DEFAULT ${BASE_TRACK_POINTS},
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bpm_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      bpm INTEGER NOT NULL CHECK (bpm >= 40 AND bpm <= 400),
      tap_count INTEGER,
      slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL,
      artist_name TEXT NOT NULL DEFAULT '',
      slot_start_time TEXT NOT NULL DEFAULT '',
      slot_end_time TEXT NOT NULL DEFAULT '',
      party_clock TEXT NOT NULL DEFAULT '',
      party_offset_min INTEGER,
      is_simulated_time INTEGER NOT NULL DEFAULT 0 CHECK (is_simulated_time IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS set_ratings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 10),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(slot_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_tracks_user ON tracks(user_id);
    CREATE INDEX IF NOT EXISTS idx_tracks_key ON tracks(track_key);
    CREATE INDEX IF NOT EXISTS idx_score_events_id ON score_events(id);
    CREATE INDEX IF NOT EXISTS idx_bpm_logs_created ON bpm_logs(id DESC);
    CREATE INDEX IF NOT EXISTS idx_set_ratings_slot ON set_ratings(slot_id);
    CREATE INDEX IF NOT EXISTS idx_set_ratings_user ON set_ratings(user_id);
  `);

  const trackColumns = new Set(
    db.prepare('PRAGMA table_info(tracks)').all().map((col) => col.name)
  );
  if (!trackColumns.has('spotify_track_id')) {
    db.exec(
      "ALTER TABLE tracks ADD COLUMN spotify_track_id TEXT NOT NULL DEFAULT ''"
    );
  }
  if (!trackColumns.has('album_art_url')) {
    db.exec(
      "ALTER TABLE tracks ADD COLUMN album_art_url TEXT NOT NULL DEFAULT ''"
    );
  }
  if (!trackColumns.has('expected_slot_id')) {
    db.exec(
      'ALTER TABLE tracks ADD COLUMN expected_slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL'
    );
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_tracks_expected_slot ON tracks(expected_slot_id)'
  );

  const userColumns = new Set(
    db.prepare('PRAGMA table_info(users)').all().map((col) => col.name)
  );
  if (!userColumns.has('avatar_file')) {
    db.exec(
      "ALTER TABLE users ADD COLUMN avatar_file TEXT NOT NULL DEFAULT ''"
    );
  }
  if (!userColumns.has('display_name')) {
    db.exec(
      "ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''"
    );
  }

  const scoreEventColumns = new Set(
    db.prepare('PRAGMA table_info(score_events)').all().map((col) => col.name)
  );
  if (!scoreEventColumns.has('points')) {
    db.exec(
      `ALTER TABLE score_events ADD COLUMN points INTEGER NOT NULL DEFAULT ${BASE_TRACK_POINTS}`
    );
  }

  const trackRows = db
    .prepare('SELECT id, user_id, artist, title, track_key FROM tracks')
    .all();
  const pendingKeyUpdates = [];
  for (const row of trackRows) {
    const nextKey = normalizeTrackKey(row.artist, row.title);
    if (nextKey && nextKey !== row.track_key) {
      pendingKeyUpdates.push({ id: row.id, userId: row.user_id, nextKey });
    }
  }
  if (pendingKeyUpdates.length > 0) {
    const findConflict = db.prepare(
      'SELECT id FROM tracks WHERE user_id = ? AND track_key = ? AND id != ?'
    );
    const updateTrackKey = db.prepare(
      'UPDATE tracks SET track_key = ? WHERE id = ?'
    );
    db.transaction(() => {
      for (const item of pendingKeyUpdates) {
        const conflict = findConflict.get(item.userId, item.nextKey, item.id);
        if (!conflict) {
          updateTrackKey.run(item.nextKey, item.id);
        }
      }
    })();
  }

  return db;
}

export const DEFAULT_MAX_TRACKS = 10;
export const MIN_MAX_TRACKS = 1;
export const MAX_MAX_TRACKS = 100;
export const PARTY_TOTAL_MINUTES = 660;
export const MIN_BPM = 40;
export const MAX_BPM = 400;
export const MIN_SET_RATING = 1;
export const MAX_SET_RATING = 10;

export function getSetting(db, key, fallback = null) {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(key);
  return row ? row.value : fallback;
}

export function setSetting(db, key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}

export function getMaxTracks(db) {
  const raw = getSetting(db, 'max_tracks', String(DEFAULT_MAX_TRACKS));
  const parsed = Number(raw);
  if (
    Number.isInteger(parsed) &&
    parsed >= MIN_MAX_TRACKS &&
    parsed <= MAX_MAX_TRACKS
  ) {
    return parsed;
  }
  return DEFAULT_MAX_TRACKS;
}

export function getPartyTimeOverrideMin(db) {
  const raw = getSetting(db, 'party_time_override_min', '');
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (trimmed === '' || !/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (
    Number.isInteger(parsed) &&
    parsed >= 0 &&
    parsed <= PARTY_TOTAL_MINUTES
  ) {
    return parsed;
  }
  return null;
}

export function setPartyTimeOverrideMin(db, value) {
  if (value === null || value === undefined || value === '') {
    setSetting(db, 'party_time_override_min', '');
  } else {
    setSetting(db, 'party_time_override_min', String(value));
  }
}
