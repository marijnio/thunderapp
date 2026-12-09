export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeExternalUrl(url) {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function formatShortTime(isoStr, timeZone = 'Europe/Amsterdam') {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
    }).format(dt);
  } catch {
    return dt.toISOString().slice(11, 16);
  }
}

export function getZonedParts(dateMs, timeZone = 'Europe/Amsterdam') {
  const dt = new Date(dateMs);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);

    const map = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const hour = Number(map.hour === '24' ? '0' : map.hour);
    const minute = Number(map.minute);
    const dateStr = `${map.year}-${map.month}-${map.day}`;
    return { dateStr, hour, minute };
  } catch {
    return {
      dateStr: dt.toISOString().slice(0, 10),
      hour: dt.getUTCHours(),
      minute: dt.getUTCMinutes(),
    };
  }
}

export function addDaysYmd(ymd, deltaDays) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

const AVATAR_PALETTE = [
  '#d946ef',
  '#06b6d4',
  '#f97316',
  '#22c55e',
  '#a855f7',
  '#3b82f6',
  '#ef4444',
  '#14b8a6',
];

export function getUserInitials(username) {
  const trimmed = String(username ?? '').trim();
  if (!trimmed) return '?';
  const parts = trimmed.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export function getAvatarColor(username) {
  const str = String(username ?? '');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function formatRelativeTime(isoStr, nowMs = Date.now()) {
  if (!isoStr) return '';
  const ts = new Date(isoStr).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function sortTracksByAppearance(tracks, slots = []) {
  if (!Array.isArray(tracks) || tracks.length <= 1) {
    return Array.isArray(tracks) ? [...tracks] : [];
  }

  const slotMap = new Map();
  if (Array.isArray(slots)) {
    for (const slot of slots) {
      if (slot && slot.id !== undefined && slot.id !== null) {
        slotMap.set(Number(slot.id), slot);
      }
    }
  }

  const getRank = (track) => {
    const slotId = track?.expectedSlotId ?? track?.expectedSlot?.id ?? null;
    const mapped =
      slotId !== null && slotId !== undefined
        ? slotMap.get(Number(slotId)) ?? null
        : null;
    const slot = track?.expectedSlot || mapped;
    const startOffsetMin = Number.isFinite(slot?.startOffsetMin)
      ? slot.startOffsetMin
      : Number.isFinite(mapped?.startOffsetMin)
        ? mapped.startOffsetMin
        : null;
    const sortOrder = Number.isFinite(slot?.sortOrder)
      ? slot.sortOrder
      : Number.isFinite(mapped?.sortOrder)
        ? mapped.sortOrder
        : null;

    if (startOffsetMin === null && sortOrder === null) {
      return { hasSlot: 1, startOffsetMin: Infinity, sortOrder: Infinity };
    }
    return {
      hasSlot: 0,
      startOffsetMin: startOffsetMin ?? Infinity,
      sortOrder: sortOrder ?? Infinity,
    };
  };

  return [...tracks].sort((a, b) => {
    const ra = getRank(a);
    const rb = getRank(b);
    return (
      ra.hasSlot - rb.hasSlot ||
      ra.startOffsetMin - rb.startOffsetMin ||
      ra.sortOrder - rb.sortOrder
    );
  });
}

export const BASE_TRACK_POINTS = 100;

export function getTrackPoints(track) {
  const explicit = Number(track?.points);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.round(explicit);
  }
  const count = Math.max(1, Math.floor(Number(track?.pickedByCount) || 1));
  return Math.max(1, Math.round(BASE_TRACK_POINTS / count));
}

export function formatPts(points, { signed = false } = {}) {
  const val = Math.round(Number(points) || 0);
  const unit = Math.abs(val) === 1 ? 'PT' : 'PTS';
  const prefix = signed && val > 0 ? '+' : '';
  return `${prefix}${val} ${unit}`;
}

export function getOtherPickers(track, currentUser) {
  const pickers = Array.isArray(track?.pickedByUsers)
    ? track.pickedByUsers
    : [];
  if (!currentUser || pickers.length === 0) return [...pickers];
  const myNames = [currentUser.displayName, currentUser.username]
    .map((s) => String(s ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (myNames.length === 0) return [...pickers];
  let removed = false;
  const result = [];
  for (const name of pickers) {
    const normalized = String(name ?? '').trim().toLowerCase();
    if (!removed && myNames.includes(normalized)) {
      removed = true;
      continue;
    }
    result.push(name);
  }
  return result;
}

