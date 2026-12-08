import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export const ALLOWED_AVATAR_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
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

export function avatarUrlFromFile(filename) {
  return filename ? `/avatars/${encodeURIComponent(filename)}` : '';
}

export function detectImageFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }

  // GIF: GIF87a or GIF89a
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: '.gif', mime: 'image/gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }

  return null;
}

export function resolveAvatarPath(avatarsDir, filename) {
  if (typeof filename !== 'string' || !filename) return null;
  if (path.basename(filename) !== filename) return null;
  if (isIgnoredEntry(filename)) return null;

  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_AVATAR_EXTENSIONS.has(ext)) return null;

  const baseDir = path.resolve(avatarsDir);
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

export function saveAvatarFile(avatarsDir, userId, buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_AVATAR_BYTES) {
    return null;
  }
  const fmt = detectImageFormat(buf);
  if (!fmt) return null;

  fs.mkdirSync(avatarsDir, { recursive: true });
  const filename = `u${userId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${fmt.ext}`;
  fs.writeFileSync(path.join(avatarsDir, filename), buf);
  return filename;
}

export function deleteAvatarFile(avatarsDir, filename) {
  const filePath = resolveAvatarPath(avatarsDir, filename);
  if (!filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Ignore missing files
  }
}
