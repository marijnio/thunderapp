import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import { createAuthMiddleware } from './auth.js';
import { resolveAvatarPath } from './avatars.js';
import { loadConfig } from './config.js';
import { initDb } from './db.js';
import { resolveMemePath } from './memes.js';
import { createAdminRouter } from './routes/admin.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createGameRouter } from './routes/game.routes.js';
import { createTracksRouter } from './routes/tracks.routes.js';
import { seedDatabase } from './seed.js';

function collectPublicFiles(rootDir, currentDir = rootDir, files = []) {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectPublicFiles(rootDir, fullPath, files);
    } else if (entry.isFile()) {
      const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
      files.push({ relPath, fullPath });
    }
  }
  return files;
}

export function computePublicAssetVersion(publicDir) {
  try {
    const files = collectPublicFiles(publicDir).sort((a, b) =>
      a.relPath.localeCompare(b.relPath)
    );
    const hash = crypto.createHash('sha256');
    for (const file of files) {
      hash.update(file.relPath);
      hash.update('\0');
      hash.update(fs.readFileSync(file.fullPath));
    }
    return hash.digest('hex').slice(0, 12);
  } catch {
    return 'dev';
  }
}

export function createApp(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const db = initDb(config.dbPath);
  seedDatabase(db, config);
  const appVersion =
    configOverrides.appVersion ?? computePublicAssetVersion(config.publicDir);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const authMiddleware = createAuthMiddleware(db);

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-App-Version', appVersion);
    next();
  });

  app.get('/api/health', (req, res) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      return res.json({ status: 'ok', db: 'ok', appVersion });
    } catch (err) {
      return res.status(500).json({ status: 'error', error: err.message });
    }
  });

  app.use('/api/auth', createAuthRouter(db, config, authMiddleware));
  app.use(
    '/api/tracks',
    createTracksRouter(db, authMiddleware, {
      spotifyResolver: configOverrides.spotifyResolver,
    })
  );
  app.use('/api/admin', createAdminRouter(db, config, authMiddleware));
  app.use('/api', createGameRouter(db, config, authMiddleware));

  app.get('/memes/:filename', authMiddleware.requireAuth, (req, res) => {
    const filePath = resolveMemePath(config.memesDir, req.params.filename);
    if (!filePath) {
      return res.status(404).json({ error: 'Meme not found' });
    }
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.sendFile(filePath);
  });

  app.get('/avatars/:filename', authMiddleware.requireAuth, (req, res) => {
    const filePath = resolveAvatarPath(config.avatarsDir, req.params.filename);
    if (!filePath) {
      return res.status(404).json({ error: 'Avatar not found' });
    }
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    return res.sendFile(filePath);
  });

  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Image too large (max 2MB)' });
    }
    return next(err);
  });

  app.use(
    express.static(config.publicDir, {
      index: 'index.html',
      maxAge: '5m',
      setHeaders(res, filePath) {
        if (
          filePath.endsWith('.html') ||
          filePath.endsWith('.js') ||
          filePath.endsWith('.css')
        ) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/') || req.path === '/api') {
      return res.status(404).json({ error: 'Not found' });
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(config.publicDir, 'index.html'));
  });

  return {
    app,
    db,
    config,
    close() {
      db.close();
    },
  };
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const instance = createApp();
  const server = instance.app.listen(instance.config.port, '0.0.0.0', () => {
    console.log(
      `Thunderapp listening on http://0.0.0.0:${instance.config.port} (DATA_DIR=${instance.config.dataDir}, MEMES_DIR=${instance.config.memesDir})`
    );
  });

  const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down...`);
    server.close(() => {
      instance.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
