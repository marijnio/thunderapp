export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(featuring|feat|ft)\.?\b/g, ' ft ')
    .replace(/\b(versus|vs)\.?\b/g, ' vs ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const EDITION_TAG_PATTERN =
  '(?:radio\\s+(?:edit|mix|version)|original\\s+(?:mix|version)|extended\\s+(?:mix|version)|album\\s+version|single\\s+(?:version|edit)|(?:(?:19|20)\\d{2}\\s+)?remaster(?:ed)?(?:\\s+(?:19|20)\\d{2})?(?:\\s+version)?)';

const TRAILING_BRACKET_EDITION_RE = new RegExp(
  `\\s*(?:\\(\\s*${EDITION_TAG_PATTERN}\\s*\\)|\\[\\s*${EDITION_TAG_PATTERN}\\s*\\])\\s*$`,
  'i'
);

const TRAILING_DASH_EDITION_RE = new RegExp(
  `\\s+[-–—]\\s*${EDITION_TAG_PATTERN}\\s*$`,
  'i'
);

export function stripEditionSuffixes(title) {
  let current = String(title ?? '').trim();
  while (current) {
    let next = current.replace(TRAILING_BRACKET_EDITION_RE, '').trim();
    if (next === current) {
      next = current.replace(TRAILING_DASH_EDITION_RE, '').trim();
    }
    if (next === current || !normalizeText(next)) {
      break;
    }
    current = next;
  }
  return current;
}

export function normalizeTrackKey(artist, title) {
  return `${normalizeText(artist)}::${normalizeText(stripEditionSuffixes(title))}`;
}

export function validateListenUrl(url) {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.length > 500) {
    throw new Error('Listen URL must be 500 characters or less');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Listen URL must be a valid http:// or https:// URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Listen URL must start with http:// or https://');
  }
  return parsed.toString();
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack, needle) {
  if (!haystack || !needle) return false;
  if (haystack === needle) return true;
  const pattern = new RegExp(`(?:^|\\s)${escapeRegex(needle)}(?:$|\\s)`);
  return pattern.test(haystack);
}

export function matchArtistToTimetable(trackArtist, slotArtist) {
  const normTrack = normalizeText(trackArtist);
  if (!normTrack) return false;

  const cleanedSlot = String(slotArtist ?? '').replace(/\[[^\]]*\]/g, ' ');
  const rawParts = cleanedSlot
    .split(/\bvs\.?\b|,|&|\//i)
    .map((part) => normalizeText(part))
    .filter(Boolean);

  const candidates = new Set();
  const fullNormalized = normalizeText(cleanedSlot);
  if (fullNormalized) candidates.add(fullNormalized);

  for (const part of rawParts) {
    candidates.add(part);
    if (part.startsWith('the ') && part.length > 6) {
      candidates.add(part.slice(4));
    }
  }

  for (const candidate of candidates) {
    if (candidate.length < 3) continue;
    if (
      containsWholePhrase(normTrack, candidate) ||
      (normTrack.length >= 3 && containsWholePhrase(candidate, normTrack))
    ) {
      return true;
    }
  }

  return false;
}
