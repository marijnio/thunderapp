import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

export function loadConfig(overrides = {}) {
  const dataDir = path.resolve(
    overrides.dataDir ?? process.env.DATA_DIR ?? path.join(ROOT_DIR, 'data')
  );
  const memesDir = path.resolve(
    overrides.memesDir ?? process.env.MEMES_DIR ?? path.join(ROOT_DIR, 'memes')
  );
  const avatarsDir = path.resolve(
    overrides.avatarsDir ??
      process.env.AVATARS_DIR ??
      path.join(dataDir, 'avatars')
  );
  const starterMemesDir = path.resolve(
    overrides.starterMemesDir ??
      process.env.STARTER_MEMES_DIR ??
      path.join(ROOT_DIR, 'memes')
  );
  const usersFile = path.resolve(
    overrides.usersFile ??
      process.env.USERS_FILE ??
      path.join(dataDir, 'users.json')
  );

  const port = Number(overrides.port ?? process.env.PORT ?? 9134);

  return {
    port: Number.isFinite(port) && port > 0 ? port : 9134,
    dataDir,
    dbPath: path.resolve(
      overrides.dbPath ?? path.join(dataDir, 'thunderapp.db')
    ),
    memesDir,
    avatarsDir,
    starterMemesDir,
    usersFile,
    adminUsername:
      String(
        overrides.adminUsername ?? process.env.ADMIN_USERNAME ?? 'admin'
      ).trim() || 'admin',
    adminPassword: String(
      overrides.adminPassword ??
        process.env.ADMIN_PASSWORD ??
        'changeme-thunderdome'
    ),
    eventDate: String(
      overrides.eventDate ?? process.env.EVENT_DATE ?? '2026-12-11'
    ).trim(),
    eventTimezone: String(
      overrides.eventTimezone ??
        process.env.EVENT_TIMEZONE ??
        'Europe/Amsterdam'
    ).trim(),
    cookieSecure: (() => {
      const raw = overrides.cookieSecure ?? process.env.COOKIE_SECURE ?? 'auto';
      if (typeof raw === 'boolean') return raw;
      const val = String(raw).trim().toLowerCase();
      if (val === 'true') return true;
      if (val === 'false') return false;
      return 'auto';
    })(),
    publicDir: path.join(ROOT_DIR, 'public'),
  };
}
