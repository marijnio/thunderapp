import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSpotifyResolver,
  extractSpotifyTrackId,
  parseSpotifyInput,
  SpotifyError,
} from '../src/spotify.js';

test('parseSpotifyInput parses track URLs and URIs and rejects non-track links', () => {
  assert.deepEqual(
    parseSpotifyInput('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc123'),
    { trackId: '4cOdK2wGLETKBW3PvgPWqT', isShortLink: false }
  );
  assert.deepEqual(
    parseSpotifyInput('https://open.spotify.com/intl-nl/track/4cOdK2wGLETKBW3PvgPWqT'),
    { trackId: '4cOdK2wGLETKBW3PvgPWqT', isShortLink: false }
  );
  assert.deepEqual(
    parseSpotifyInput('https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT'),
    { trackId: '4cOdK2wGLETKBW3PvgPWqT', isShortLink: false }
  );
  assert.deepEqual(
    parseSpotifyInput('https://play.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT'),
    { trackId: '4cOdK2wGLETKBW3PvgPWqT', isShortLink: false }
  );
  assert.deepEqual(
    parseSpotifyInput('open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT'),
    { trackId: '4cOdK2wGLETKBW3PvgPWqT', isShortLink: false }
  );
  assert.deepEqual(
    parseSpotifyInput('spotify:track:4cOdK2wGLETKBW3PvgPWqT'),
    { trackId: '4cOdK2wGLETKBW3PvgPWqT', isShortLink: false }
  );
  assert.deepEqual(parseSpotifyInput('https://spotify.link/xYz123'), {
    trackId: null,
    isShortLink: true,
    shortUrl: 'https://spotify.link/xYz123',
  });

  assert.equal(
    extractSpotifyTrackId('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=1'),
    '4cOdK2wGLETKBW3PvgPWqT'
  );
  assert.equal(extractSpotifyTrackId('https://youtube.com/watch?v=123'), '');

  assert.throws(
    () => parseSpotifyInput('https://open.spotify.com/album/4cOdK2wGLETKBW3PvgPWqT'),
    SpotifyError
  );
  assert.throws(
    () => parseSpotifyInput('https://open.spotify.com/playlist/4cOdK2wGLETKBW3PvgPWqT'),
    SpotifyError
  );
  assert.throws(
    () => parseSpotifyInput('https://open.spotify.com/artist/4cOdK2wGLETKBW3PvgPWqT'),
    SpotifyError
  );
  assert.throws(
    () => parseSpotifyInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    SpotifyError
  );
  assert.throws(() => parseSpotifyInput(''), SpotifyError);
});

test('createSpotifyResolver extracts metadata from __NEXT_DATA__ and caches results', async () => {
  let fetchCalls = 0;
  const resolver = createSpotifyResolver({
    fetchImpl: async (url) => {
      fetchCalls += 1;
      assert.equal(
        url,
        'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT'
      );
      const nextData = {
        props: {
          pageProps: {
            state: {
              data: {
                entity: {
                  type: 'track',
                  name: 'Braincracking',
                  artists: [{ name: 'Neophyte' }, { name: 'Stunned Guys' }],
                  visualIdentity: {
                    image: [
                      { url: 'https://i.scdn.co/image/small64', maxWidth: 64 },
                      { url: 'https://i.scdn.co/image/med300', maxWidth: 300 },
                      { url: 'https://i.scdn.co/image/large640', maxWidth: 640 },
                    ],
                  },
                },
              },
            },
          },
        },
      };
      return new Response(
        `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
          nextData
        )}</script></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    },
  });

  const first = await resolver(
    'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=hello'
  );
  assert.deepEqual(first, {
    spotifyTrackId: '4cOdK2wGLETKBW3PvgPWqT',
    canonicalUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
    artist: 'Neophyte, Stunned Guys',
    title: 'Braincracking',
    albumArtUrl: 'https://i.scdn.co/image/med300',
  });

  const second = await resolver('spotify:track:4cOdK2wGLETKBW3PvgPWqT');
  assert.deepEqual(second, first);
  assert.equal(fetchCalls, 1);
});

test('createSpotifyResolver falls back to oEmbed and track HTML metadata when __NEXT_DATA__ is absent', async () => {
  const resolver = createSpotifyResolver({
    fetchImpl: async (url) => {
      if (url.includes('/embed/track/')) {
        return new Response('<html><body>No next data</body></html>', {
          status: 200,
        });
      }
      if (url.includes('/oembed')) {
        return new Response(
          JSON.stringify({
            title: 'Cold As Ice',
            thumbnail_url: 'https://i.scdn.co/image/oembed300',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://open.spotify.com/track/1111111111111111111111') {
        return new Response(
          `<html><head>
            <title>Cold As Ice - song and lyrics by Panic &amp; Darkraver | Spotify</title>
            <meta property="og:title" content="Cold As Ice" />
            <meta property="og:image" content="https://i.scdn.co/image/og640" />
          </head></html>`,
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    },
  });

  const resolved = await resolver(
    'https://open.spotify.com/track/1111111111111111111111'
  );
  assert.deepEqual(resolved, {
    spotifyTrackId: '1111111111111111111111',
    canonicalUrl: 'https://open.spotify.com/track/1111111111111111111111',
    artist: 'Panic & Darkraver',
    title: 'Cold As Ice',
    albumArtUrl: 'https://i.scdn.co/image/oembed300',
  });
});

test('createSpotifyResolver expands spotify.link redirects and blocks non-Spotify redirects', async () => {
  const resolver = createSpotifyResolver({
    fetchImpl: async (url) => {
      if (url === 'https://spotify.link/good') {
        return {
          status: 302,
          headers: new Headers({
            location: 'https://open.spotify.com/track/2222222222222222222222',
          }),
        };
      }
      if (url === 'https://spotify.link/evil') {
        return {
          status: 302,
          headers: new Headers({
            location: 'http://127.0.0.1:8080/admin',
          }),
        };
      }
      if (
        url === 'https://open.spotify.com/embed/track/2222222222222222222222'
      ) {
        const nextData = {
          props: {
            pageProps: {
              state: {
                data: {
                  entity: {
                    type: 'track',
                    name: 'Phreak Ya Speaka',
                    artists: [{ name: 'Promo' }],
                    coverArt: {
                      sources: [
                        { url: 'https://i.scdn.co/image/promo300', width: 300 },
                      ],
                    },
                  },
                },
              },
            },
          },
        };
        return new Response(
          `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
            nextData
          )}</script>`,
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    },
  });

  const good = await resolver('https://spotify.link/good');
  assert.equal(good.artist, 'Promo');
  assert.equal(good.title, 'Phreak Ya Speaka');

  await assert.rejects(
    () => resolver('https://spotify.link/evil'),
    (err) => err instanceof SpotifyError && err.statusCode === 400
  );
});

test('createSpotifyResolver returns 400 SpotifyError when track is 404', async () => {
  const resolver = createSpotifyResolver({
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
  });

  await assert.rejects(
    () => resolver('https://open.spotify.com/track/3333333333333333333333'),
    (err) => err instanceof SpotifyError && err.statusCode === 400
  );
});
