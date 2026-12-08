const ALLOWED_REDIRECT_HOSTS = new Set([
  'spotify.link',
  'spotify.app.link',
  'open.spotify.com',
  'play.spotify.com',
  'spotify.com',
]);

const SPOTIFY_TRACK_TYPES = new Set([
  'album',
  'playlist',
  'artist',
  'episode',
  'show',
  'collection',
]);

const DEFAULT_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'User-Agent':
    'Mozilla/5.0 (compatible; Thunderapp/1.0; +https://open.spotify.com)',
};

export class SpotifyError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'SpotifyError';
    this.statusCode = statusCode;
  }
}

export function parseSpotifyInput(input) {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) {
    throw new SpotifyError('Spotify track URL is required.', 400);
  }
  if (trimmed.length > 500) {
    throw new SpotifyError('Spotify URL must be 500 characters or less.', 400);
  }

  const uriMatch = /^spotify:track:([A-Za-z0-9]{22})$/i.exec(trimmed);
  if (uriMatch) {
    return { trackId: uriMatch[1], isShortLink: false };
  }
  if (/^spotify:(album|playlist|artist|episode|show):/i.test(trimmed)) {
    throw new SpotifyError(
      'Please paste a Spotify track link (not an album, playlist, or artist).',
      400
    );
  }

  let candidate = trimmed;
  if (
    /^(open\.spotify\.com|play\.spotify\.com|spotify\.link|spotify\.app\.link)\//i.test(
      candidate
    )
  ) {
    candidate = `https://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new SpotifyError(
      'Please enter a valid Spotify track URL (e.g. https://open.spotify.com/track/...).',
      400
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SpotifyError(
      'Please enter a valid Spotify track URL (e.g. https://open.spotify.com/track/...).',
      400
    );
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'open.spotify.com' || host === 'play.spotify.com') {
    let idx = 0;
    if (segments[idx] && /^intl-[a-z-]+$/i.test(segments[idx])) {
      idx += 1;
    }
    if (segments[idx] && segments[idx].toLowerCase() === 'embed') {
      idx += 1;
    }

    const kind = (segments[idx] || '').toLowerCase();
    const id = segments[idx + 1] || '';

    if (kind === 'track' && /^[A-Za-z0-9]{22}$/.test(id)) {
      return { trackId: id, isShortLink: false };
    }
    if (SPOTIFY_TRACK_TYPES.has(kind)) {
      throw new SpotifyError(
        'Please paste a Spotify track link (not an album, playlist, or artist).',
        400
      );
    }
    throw new SpotifyError(
      'Please enter a valid Spotify track URL (e.g. https://open.spotify.com/track/...).',
      400
    );
  }

  if (host === 'spotify.link' || host === 'spotify.app.link') {
    if (segments.length > 0) {
      return {
        trackId: null,
        isShortLink: true,
        shortUrl: parsed.toString(),
      };
    }
    throw new SpotifyError(
      'Please enter a valid Spotify track URL (e.g. https://open.spotify.com/track/...).',
      400
    );
  }

  throw new SpotifyError(
    'Please enter a valid Spotify track URL (e.g. https://open.spotify.com/track/...).',
    400
  );
}

export function extractSpotifyTrackId(input) {
  try {
    const parsed = parseSpotifyInput(input);
    return parsed.trackId || '';
  } catch {
    return '';
  }
}

function decodeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function selectAlbumArtUrl(entity) {
  const candidates = [];

  if (Array.isArray(entity?.visualIdentity?.image)) {
    for (const img of entity.visualIdentity.image) {
      if (img?.url && String(img.url).startsWith('https://')) {
        candidates.push({
          url: String(img.url),
          width: Number(img.maxWidth || img.width || 0),
        });
      }
    }
  }

  if (Array.isArray(entity?.coverArt?.sources)) {
    for (const src of entity.coverArt.sources) {
      if (src?.url && String(src.url).startsWith('https://')) {
        candidates.push({
          url: String(src.url),
          width: Number(src.width || src.maxWidth || 0),
        });
      }
    }
  }

  if (candidates.length === 0) return '';

  const largeEnough = candidates
    .filter((c) => c.width >= 300)
    .sort((a, b) => a.width - b.width);
  if (largeEnough.length > 0) {
    return largeEnough[0].url;
  }

  candidates.sort((a, b) => b.width - a.width);
  return candidates[0].url;
}

function parseMetaTag(html, propertyOrName) {
  const escaped = propertyOrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const forward = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`,
    'i'
  );
  const reverse = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`,
    'i'
  );
  const match = forward.exec(html) || reverse.exec(html);
  return match ? decodeHtmlEntities(match[1]).trim() : '';
}

function parseTrackHtmlMetadata(html) {
  let title = parseMetaTag(html, 'og:title');
  let albumArtUrl = parseMetaTag(html, 'og:image');
  if (!albumArtUrl.startsWith('https://')) {
    albumArtUrl = '';
  }

  let artist = '';
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch) {
    const docTitle = decodeHtmlEntities(titleMatch[1]).trim();
    const byMatch =
      /^(.+?)\s*-\s*song(?:\s+and\s+lyrics)?\s+by\s+(.+?)\s*\|\s*Spotify$/i.exec(
        docTitle
      );
    if (byMatch) {
      if (!title) title = byMatch[1].trim();
      artist = byMatch[2].trim();
    }
  }

  if (!artist) {
    const ogDesc = parseMetaTag(html, 'og:description');
    if (ogDesc) {
      const parts = ogDesc
        .split(/\s*[·•]\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      const songIdx = parts.findIndex((p) => /^song$/i.test(p));
      if (songIdx > 0) {
        artist = parts.slice(0, songIdx).join(', ');
      }
    }
  }

  return { title, artist, albumArtUrl };
}

function safeHttpsUrl(url) {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

export function createSpotifyResolver({
  fetchImpl = fetch,
  cacheTtlMs = 24 * 60 * 60 * 1000,
  maxCacheSize = 500,
} = {}) {
  const cache = new Map();

  function getCached(trackId) {
    const entry = cache.get(trackId);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      cache.delete(trackId);
      return null;
    }
    return entry.value;
  }

  function setCached(trackId, value) {
    if (cache.has(trackId)) {
      cache.delete(trackId);
    } else if (cache.size >= maxCacheSize) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
    cache.set(trackId, {
      value,
      expiresAt: Date.now() + cacheTtlMs,
    });
  }

  async function expandShortUrl(shortUrl) {
    let currentUrl = shortUrl;
    for (let hop = 0; hop < 4; hop += 1) {
      let res;
      try {
        res = await fetchImpl(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: DEFAULT_HEADERS,
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        throw new SpotifyError(
          'Could not reach Spotify right now. Please try again in a moment.',
          502
        );
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.get?.('location');
        if (!location) break;

        let nextUrl;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          throw new SpotifyError(
            'Could not resolve Spotify short link to a valid track.',
            400
          );
        }

        const host = nextUrl.hostname.toLowerCase();
        if (nextUrl.protocol !== 'https:' || !ALLOWED_REDIRECT_HOSTS.has(host)) {
          throw new SpotifyError(
            'Spotify short link redirected to an unexpected host.',
            400
          );
        }

        if (host === 'open.spotify.com' || host === 'play.spotify.com') {
          const parsed = parseSpotifyInput(nextUrl.toString());
          if (parsed.trackId) return parsed.trackId;
        }

        currentUrl = nextUrl.toString();
        continue;
      }

      if (res.ok) {
        const html = await res.text();
        const scanMatch =
          /https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})/i.exec(
            html
          );
        if (scanMatch) {
          return scanMatch[1];
        }
      }
      break;
    }

    throw new SpotifyError(
      'Could not resolve Spotify short link to a track. Try pasting the full open.spotify.com/track/... URL.',
      400
    );
  }

  return async function resolveSpotifyTrack(rawInput) {
    const parsed = parseSpotifyInput(rawInput);
    const trackId = parsed.isShortLink
      ? await expandShortUrl(parsed.shortUrl)
      : parsed.trackId;

    const cached = getCached(trackId);
    if (cached) return cached;

    const canonicalUrl = `https://open.spotify.com/track/${trackId}`;
    let title = '';
    let artist = '';
    let albumArtUrl = '';
    let reachedSpotify = false;

    // 1. Primary: Spotify Embed page __NEXT_DATA__
    try {
      const embedRes = await fetchImpl(
        `https://open.spotify.com/embed/track/${trackId}`,
        {
          method: 'GET',
          headers: DEFAULT_HEADERS,
          signal: AbortSignal.timeout(8000),
        }
      );

      if (embedRes.status === 404 || embedRes.status === 400) {
        throw new SpotifyError(
          'Spotify track not found. Check the URL and try again.',
          400
        );
      }

      if (embedRes.ok) {
        reachedSpotify = true;
        const html = await embedRes.text();
        const nextMatch =
          /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
        if (nextMatch) {
          try {
            const nextData = JSON.parse(nextMatch[1]);
            const entity = nextData?.props?.pageProps?.state?.data?.entity;
            if (entity) {
              if (entity.type && entity.type !== 'track') {
                throw new SpotifyError(
                  'Please paste a Spotify track link.',
                  400
                );
              }
              title = String(entity.name || entity.title || '').trim();
              if (Array.isArray(entity.artists)) {
                artist = entity.artists
                  .map((a) => String(a?.name || '').trim())
                  .filter(Boolean)
                  .join(', ');
              }
              if (!artist && entity.subtitle) {
                artist = String(entity.subtitle).trim();
              }
              albumArtUrl = selectAlbumArtUrl(entity);
            }
          } catch (err) {
            if (err instanceof SpotifyError) throw err;
          }
        }
      }
    } catch (err) {
      if (err instanceof SpotifyError) throw err;
    }

    // 2. Fallback A: Spotify oEmbed for missing title / albumArtUrl
    if (!title || !albumArtUrl) {
      try {
        const oembedRes = await fetchImpl(
          `https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`,
          {
            method: 'GET',
            headers: DEFAULT_HEADERS,
            signal: AbortSignal.timeout(8000),
          }
        );

        if (oembedRes.status === 404 || oembedRes.status === 400) {
          throw new SpotifyError(
            'Spotify track not found. Check the URL and try again.',
            400
          );
        }

        if (oembedRes.ok) {
          reachedSpotify = true;
          const oembed = await oembedRes.json();
          if (!title && oembed?.title) {
            title = String(oembed.title).trim();
          }
          if (!albumArtUrl && oembed?.thumbnail_url) {
            albumArtUrl = safeHttpsUrl(oembed.thumbnail_url);
          }
        }
      } catch (err) {
        if (err instanceof SpotifyError) throw err;
      }
    }

    // 3. Fallback B: Main track page HTML metadata (for artist or missing fields)
    if (!artist || !title || !albumArtUrl) {
      try {
        const trackRes = await fetchImpl(canonicalUrl, {
          method: 'GET',
          headers: DEFAULT_HEADERS,
          signal: AbortSignal.timeout(8000),
        });

        if (trackRes.status === 404 || trackRes.status === 400) {
          throw new SpotifyError(
            'Spotify track not found. Check the URL and try again.',
            400
          );
        }

        if (trackRes.ok) {
          reachedSpotify = true;
          const html = await trackRes.text();
          const meta = parseTrackHtmlMetadata(html);
          if (!title && meta.title) title = meta.title;
          if (!artist && meta.artist) artist = meta.artist;
          if (!albumArtUrl && meta.albumArtUrl) albumArtUrl = meta.albumArtUrl;
        }
      } catch (err) {
        if (err instanceof SpotifyError) throw err;
      }
    }

    if (!reachedSpotify) {
      throw new SpotifyError(
        'Could not reach Spotify right now. Please try again in a moment.',
        502
      );
    }

    if (!artist || !title) {
      throw new SpotifyError(
        'Could not read track artist and title from Spotify. Please try again.',
        502
      );
    }

    const result = {
      spotifyTrackId: trackId,
      canonicalUrl,
      artist: artist.slice(0, 120),
      title: title.slice(0, 160),
      albumArtUrl: safeHttpsUrl(albumArtUrl),
    };

    setCached(trackId, result);
    return result;
  };
}

export const resolveSpotifyTrack = createSpotifyResolver();
