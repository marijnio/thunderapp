import fs from 'node:fs';
import path from 'node:path';

export const ALLOWED_MEME_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
]);

function isIgnoredEntry(name) {
  if (!name) return true;
  if (name.startsWith('.') || name.startsWith('@') || name.startsWith('#')) {
    return true;
  }
  if (name.toLowerCase() === 'thumbs.db') {
    return true;
  }
  return false;
}

export function listMemes(memesDir) {
  fs.mkdirSync(memesDir, { recursive: true });
  const entries = fs.readdirSync(memesDir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (isIgnoredEntry(entry.name)) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_MEME_EXTENSIONS.has(ext)) continue;

    if (entry.isFile()) {
      files.push(entry.name);
    } else if (entry.isSymbolicLink()) {
      try {
        const stat = fs.statSync(path.join(memesDir, entry.name));
        if (stat.isFile()) {
          files.push(entry.name);
        }
      } catch {
        // Ignore broken symlinks
      }
    }
  }

  return files.sort((a, b) => a.localeCompare(b));
}

export function resolveMemePath(memesDir, filename) {
  if (typeof filename !== 'string' || !filename) return null;
  if (path.basename(filename) !== filename) return null;
  if (isIgnoredEntry(filename)) return null;

  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_MEME_EXTENSIONS.has(ext)) return null;

  const baseDir = path.resolve(memesDir);
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) return null;

  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;
    return resolved;
  } catch {
    return null;
  }
}
