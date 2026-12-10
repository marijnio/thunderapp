import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth.js';
import { DEFAULT_MAX_TRACKS, getSetting, setSetting } from './db.js';
import { listMemes } from './memes.js';

export const FRIDAY_ORDER_SLOTS = [
  {
    stage: 'ORDER',
    artist: 'PUBLIC DOMAIN',
    startTime: '20:00',
    endTime: '21:00',
    startOffsetMin: 0,
    endOffsetMin: 60,
    sortOrder: 1,
  },
  {
    stage: 'ORDER',
    artist: 'PANIC VS. THE DARKRAVER',
    startTime: '21:00',
    endTime: '22:30',
    startOffsetMin: 60,
    endOffsetMin: 150,
    sortOrder: 2,
  },
  {
    stage: 'ORDER',
    artist: 'MARC ACARDIPANE [LIVE]',
    startTime: '22:30',
    endTime: '23:00',
    startOffsetMin: 150,
    endOffsetMin: 180,
    sortOrder: 3,
  },
  {
    stage: 'ORDER',
    artist: 'PAINBRINGER VS. PREDATOR',
    startTime: '23:00',
    endTime: '00:00',
    startOffsetMin: 180,
    endOffsetMin: 240,
    sortOrder: 4,
  },
  {
    stage: 'ORDER',
    artist: 'PROMO',
    startTime: '00:05',
    endTime: '01:00',
    startOffsetMin: 245,
    endOffsetMin: 300,
    sortOrder: 5,
  },
  {
    stage: 'ORDER',
    artist: 'MENACE II SOCIETY',
    startTime: '01:00',
    endTime: '01:30',
    startOffsetMin: 300,
    endOffsetMin: 330,
    sortOrder: 6,
  },
  {
    stage: 'ORDER',
    artist: 'ART OF FIGHTERS',
    startTime: '01:30',
    endTime: '02:00',
    startOffsetMin: 330,
    endOffsetMin: 360,
    sortOrder: 7,
  },
  {
    stage: 'ORDER',
    artist: '???',
    startTime: '02:00',
    endTime: '02:30',
    startOffsetMin: 360,
    endOffsetMin: 390,
    sortOrder: 8,
  },
  {
    stage: 'ORDER',
    artist: 'UNEXIST',
    startTime: '02:30',
    endTime: '03:00',
    startOffsetMin: 390,
    endOffsetMin: 420,
    sortOrder: 9,
  },
  {
    stage: 'ORDER',
    artist: 'THA PLAYAH',
    startTime: '03:00',
    endTime: '04:00',
    startOffsetMin: 420,
    endOffsetMin: 480,
    sortOrder: 10,
  },
  {
    stage: 'ORDER',
    artist: 'ENDYMION',
    startTime: '04:00',
    endTime: '05:00',
    startOffsetMin: 480,
    endOffsetMin: 540,
    sortOrder: 11,
  },
  {
    stage: 'ORDER',
    artist: 'TYMON [LIVE]',
    startTime: '05:00',
    endTime: '05:30',
    startOffsetMin: 540,
    endOffsetMin: 570,
    sortOrder: 12,
  },
  {
    stage: 'ORDER',
    artist: 'PARTYRAISER',
    startTime: '05:30',
    endTime: '06:30',
    startOffsetMin: 570,
    endOffsetMin: 630,
    sortOrder: 13,
  },
  {
    stage: 'ORDER',
    artist: 'DROKZ [GABBER SET]',
    startTime: '06:30',
    endTime: '07:00',
    startOffsetMin: 630,
    endOffsetMin: 660,
    sortOrder: 14,
  },
];

function seedUsersFromFile(db, usersFile) {
  if (!usersFile || !fs.existsSync(usersFile)) return;
  const raw = fs.readFileSync(usersFile, 'utf8').trim();
  if (!raw) return;

  const parsed = JSON.parse(raw);
  const entries = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.users)
      ? parsed.users
      : [];

  const insertUser = db.prepare(
    `INSERT OR IGNORE INTO users (username, password_hash, role)
     VALUES (?, ?, ?)`
  );

  const tx = db.transaction(() => {
    for (const entry of entries) {
      const username = String(entry?.username ?? '').trim();
      const password = String(entry?.password ?? '');
      const role = entry?.role === 'admin' ? 'admin' : 'player';
      if (!username || !password) continue;
      insertUser.run(username, hashPassword(password), role);
    }
  });
  tx();
}

export function seedDatabase(db, config) {
  const defaultSettings = {
    draft_locked: '0',
    live_mode: '0',
    max_tracks: String(DEFAULT_MAX_TRACKS),
    event_name: 'Friday Timetable — ORDER',
    event_date: config.eventDate,
    event_timezone: config.eventTimezone,
    party_time_override_min: '',
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [key, value] of Object.entries(defaultSettings)) {
    insertSetting.run(key, value);
  }

  seedUsersFromFile(db, config.usersFile);

  const adminCount = db
    .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'")
    .get().cnt;
  if (adminCount === 0) {
    const existingSameName = db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(config.adminUsername);
    if (existingSameName) {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(
        existingSameName.id
      );
    } else {
      db.prepare(
        `INSERT INTO users (username, password_hash, role)
         VALUES (?, ?, 'admin')`
      ).run(config.adminUsername, hashPassword(config.adminPassword));
    }
  }

  const slotCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM timetable_slots')
    .get().cnt;
  if (slotCount === 0) {
    const insertSlot = db.prepare(
      `INSERT INTO timetable_slots
       (stage, artist, start_time, end_time, start_offset_min, end_offset_min, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const tx = db.transaction(() => {
      for (const s of FRIDAY_ORDER_SLOTS) {
        insertSlot.run(
          s.stage,
          s.artist,
          s.startTime,
          s.endTime,
          s.startOffsetMin,
          s.endOffsetMin,
          s.sortOrder
        );
      }
    });
    tx();
  } else {
    const hasShowSlot = db
      .prepare(
        'SELECT id, artist FROM timetable_slots WHERE start_offset_min = 360 AND end_offset_min = 390'
      )
      .get();
    if (!hasShowSlot) {
      const tx = db.transaction(() => {
        db.prepare(
          'UPDATE timetable_slots SET sort_order = sort_order + 1 WHERE sort_order >= 8'
        ).run();
        db.prepare(
          `INSERT INTO timetable_slots
           (stage, artist, start_time, end_time, start_offset_min, end_offset_min, sort_order)
           VALUES ('ORDER', '???', '02:00', '02:30', 360, 390, 8)`
        ).run();
      });
      tx();
    } else if (hasShowSlot.artist === 'THUNDERDOME SHOW') {
      db.prepare('UPDATE timetable_slots SET artist = ? WHERE id = ?').run(
        '???',
        hasShowSlot.id
      );
    }
  }

  if (getSetting(db, 'starter_memes_seeded') !== '1') {
    fs.mkdirSync(config.memesDir, { recursive: true });
    const existing = listMemes(config.memesDir);
    if (
      existing.length === 0 &&
      config.starterMemesDir &&
      path.resolve(config.starterMemesDir) !== path.resolve(config.memesDir) &&
      fs.existsSync(config.starterMemesDir)
    ) {
      const starterFiles = listMemes(config.starterMemesDir);
      for (const file of starterFiles) {
        fs.copyFileSync(
          path.join(config.starterMemesDir, file),
          path.join(config.memesDir, file)
        );
      }
    }
    setSetting(db, 'starter_memes_seeded', '1');
  }
}
