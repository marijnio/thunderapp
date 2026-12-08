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

export function normalizeTrackKey(artist, title) {
  return `${normalizeText(artist)}::${normalizeText(title)}`;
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
