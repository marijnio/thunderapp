import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { parseSpotifyInput, SpotifyError } from '../src/spotify.js';

const MOCK_TRACKS = {
  '4cOdK2wGLETKBW3PvgPWqT': {
    artist: 'Panic',
    title: 'Cold As Ice',
    albumArtUrl: 'https://i.scdn.co/image/coldasice',
  },
  '4cOdK2wGLETKBW3PvgPWqU': {
    artist: 'panic',
    title: 'Cold As Ice!',
    albumArtUrl: 'https://i.scdn.co/image/coldasice2',
  },
  '5xYzK2wGLETKBW3PvgPWqT': {
    artist: 'Promo',
    title: 'Phreak Ya Speaka',
    albumArtUrl: 'https://i.scdn.co/image/promo',
  },
  '6aBcK2wGLETKBW3PvgPWqT': {
    artist: 'Temp',
    title: 'To Delete',
    albumArtUrl: 'https://i.scdn.co/image/temp1',
  },
  '7dEfK2wGLETKBW3PvgPWqT': {
    artist: 'Temp2',
    title: 'Updated',
    albumArtUrl: 'https://i.scdn.co/image/temp2',
  },
  '8aBcK2wGLETKBW3PvgPWqT': {
    artist: 'Angerfist',
    title: 'Incoming',
    albumArtUrl: 'https://i.scdn.co/image/incoming1',
  },
  '8bCdK2wGLETKBW3PvgPWqT': {
    artist: 'Angerfist',
    title: 'Incoming - Radio Edit',
    albumArtUrl: 'https://i.scdn.co/image/incoming2',
  },
  '8cDeK2wGLETKBW3PvgPWqT': {
    artist: 'Angerfist',
    title: 'Incoming (Partyraiser Remix)',
    albumArtUrl: 'https://i.scdn.co/image/incoming3',
  },
};

function makeFakeTrackId(n) {
  return `99999999999999999999${String(n).padStart(2, '0')}`;
}

async function mockSpotifyResolver(rawUrl) {
  const parsed = parseSpotifyInput(rawUrl);
  const trackId = parsed.trackId;
  if (!trackId) {
    throw new SpotifyError('Short link not supported in mock', 400);
  }
  const canonicalUrl = `https://open.spotify.com/track/${trackId}`;
  if (MOCK_TRACKS[trackId]) {
    return {
      spotifyTrackId: trackId,
      canonicalUrl,
      ...MOCK_TRACKS[trackId],
    };
  }
  const numMatch = /^99999999999999999999(\d{2})$/.exec(trackId);
  if (numMatch) {
    const n = Number(numMatch[1]);
    return {
      spotifyTrackId: trackId,
      canonicalUrl,
      artist: `Artist ${n}`,
      title: `Track ${n}`,
      albumArtUrl: `https://i.scdn.co/image/track${n}`,
    };
  }
  throw new SpotifyError('Spotify track not found.', 400);
}

function createHttpClient(baseUrl) {
  let cookieHeader = '';

  async function request(method, urlPath, body = undefined) {
    const headers = {};
    if (cookieHeader) headers.Cookie = cookieHeader;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')]
          : [];

    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const [name, val] = pair.split('=');
      if (name === 'thunderapp_sid') {
        cookieHeader = val ? `${name}=${val}` : '';
      }
    }

    const ct = res.headers.get('content-type') || '';
    const json = ct.includes('application/json') ? await res.json() : null;
    const text = json === null ? await res.text() : null;
    return { status: res.status, json, text, headers: res.headers };
  }

  return {
    get: (p) => request('GET', p),
    post: (p, b) => request('POST', p, b),
    put: (p, b) => request('PUT', p, b),
    del: (p) => request('DELETE', p),
    async putRaw(p, contentType, rawBody) {
      const headers = { 'Content-Type': contentType };
      if (cookieHeader) headers.Cookie = cookieHeader;
      const res = await fetch(`${baseUrl}${p}`, {
        method: 'PUT',
        headers,
        body: rawBody,
      });
      const ct = res.headers.get('content-type') || '';
      const json = ct.includes('application/json') ? await res.json() : null;
      return { status: res.status, json };
    },
    clearCookie: () => {
      cookieHeader = '';
    },
  };
}

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'thunderapp-test-'));
  const dataDir = path.join(root, 'data');
  const memesDir = path.join(root, 'memes');
  const starterDir = path.join(root, 'starter-memes');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(memesDir, { recursive: true });
  fs.mkdirSync(starterDir, { recursive: true });

  // Fake 1x1 PNG header bytes for meme serving tests
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
  fs.writeFileSync(path.join(starterDir, 'starter_test.png'), pngBytes);

  return {
    root,
    dataDir,
    memesDir,
    starterDir,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

async function bootServer(overrides = {}) {
  const env = makeTempEnv();
  const instance = createApp({
    dataDir: env.dataDir,
    memesDir: env.memesDir,
    starterMemesDir: env.starterDir,
    adminUsername: 'BossAdmin',
    adminPassword: 'secret-password',
    eventDate: '2026-12-11',
    eventTimezone: 'Europe/Amsterdam',
    spotifyResolver: mockSpotifyResolver,
    ...overrides,
  });

  const server = await new Promise((resolve) => {
    const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    env,
    instance,
    baseUrl,
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      instance.close();
      env.cleanup();
    },
  };
}

test('health, env seeding, users.json seeding, and meme Synology filtering', async () => {
  const env = makeTempEnv();
  const usersFile = path.join(env.dataDir, 'users.json');
  fs.writeFileSync(
    usersFile,
    JSON.stringify([
      { username: 'Sander', password: 'pw1', role: 'player' },
      { username: 'Lotte', password: 'pw2', role: 'player' },
    ])
  );

  // Add Synology junk + disallowed files into memesDir after starter seed or before
  const instance = createApp({
    dataDir: env.dataDir,
    memesDir: env.memesDir,
    starterMemesDir: env.starterDir,
    usersFile,
    adminUsername: 'BossAdmin',
    adminPassword: 'secret-password',
  });
  const server = await new Promise((resolve) => {
    const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Starter meme should be copied once
    assert.equal(fs.existsSync(path.join(env.memesDir, 'starter_test.png')), true);

    // Put Synology junk inside memesDir
    fs.mkdirSync(path.join(env.memesDir, '@eaDir'), { recursive: true });
    fs.writeFileSync(path.join(env.memesDir, '@eaDir', 'thumb.png'), 'junk');
    fs.mkdirSync(path.join(env.memesDir, '#recycle'), { recursive: true });
    fs.writeFileSync(path.join(env.memesDir, '.DS_Store'), 'junk');
    fs.writeFileSync(path.join(env.memesDir, 'Thumbs.db'), 'junk');
    fs.writeFileSync(path.join(env.memesDir, 'notes.txt'), 'not an image');

    const admin = createHttpClient(baseUrl);
    const health = await admin.get('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.status, 'ok');

    // Unauthenticated rejected
    const unauth = await admin.get('/api/tracks/mine');
    assert.equal(unauth.status, 401);

    // Login as seeded admin (case-insensitive username check)
    const loginAdmin = await admin.post('/api/auth/login', {
      username: 'bossadmin',
      password: 'secret-password',
    });
    assert.equal(loginAdmin.status, 200);
    assert.equal(loginAdmin.json.user.role, 'admin');

    // Memes list ignores Synology junk and txt
    const memesRes = await admin.get('/api/memes');
    assert.equal(memesRes.status, 200);
    assert.deepEqual(memesRes.json.memes, ['/memes/starter_test.png']);

    // Fetch valid meme
    const memeFetch = await admin.get('/memes/starter_test.png');
    assert.equal(memeFetch.status, 200);

    // Reject traversal
    const traversal = await admin.get('/memes/..%2Fdata%2Fusers.json');
    assert.equal(traversal.status, 404);

    // Seeded users.json user can log in and cannot access admin routes
    const sander = createHttpClient(baseUrl);
    const loginSander = await sander.post('/api/auth/login', {
      username: 'Sander',
      password: 'pw1',
    });
    assert.equal(loginSander.status, 200);
    assert.equal(loginSander.json.user.role, 'player');

    const forbidden = await sander.get('/api/admin/users');
    assert.equal(forbidden.status, 403);

    // Delete starter meme and verify restart does NOT recreate it
    fs.unlinkSync(path.join(env.memesDir, 'starter_test.png'));
    await new Promise((resolve) => server.close(resolve));
    instance.close();

    const rebooted = createApp({
      dataDir: env.dataDir,
      memesDir: env.memesDir,
      starterMemesDir: env.starterDir,
      usersFile,
      adminUsername: 'BossAdmin',
      adminPassword: 'secret-password',
    });
    assert.equal(
      fs.existsSync(path.join(env.memesDir, 'starter_test.png')),
      false
    );
    rebooted.close();
  } finally {
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    env.cleanup();
  }
});

test('full game flow: 10-track draft, shared picks, lock, idempotent played, polling, timetable, floorplan, and admin overrides', async () => {
  const srv = await bootServer();
  try {
    const admin = createHttpClient(srv.baseUrl);
    const p1 = createHttpClient(srv.baseUrl);
    const p2 = createHttpClient(srv.baseUrl);

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });

    // Admin creates 2 players
    const createP1 = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'pass1',
      role: 'player',
    });
    assert.equal(createP1.status, 201);
    const createP2 = await admin.post('/api/admin/users', {
      username: 'Lotte',
      password: 'pass2',
      role: 'player',
    });
    assert.equal(createP2.status, 201);

    await p1.post('/api/auth/login', { username: 'Sander', password: 'pass1' });
    await p2.post('/api/auth/login', { username: 'Lotte', password: 'pass2' });

    // Verify Spotify resolve endpoint validates and returns metadata
    const resolveBad = await p1.post('/api/tracks/spotify/resolve', {
      spotifyUrl: 'https://www.youtube.com/watch?v=123',
    });
    assert.equal(resolveBad.status, 400);

    const resolveGood = await p1.post('/api/tracks/spotify/resolve', {
      spotifyUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=share',
    });
    assert.equal(resolveGood.status, 200);
    assert.equal(resolveGood.json.track.artist, 'Panic');
    assert.equal(resolveGood.json.track.title, 'Cold As Ice');
    assert.equal(
      resolveGood.json.track.albumArtUrl,
      'https://i.scdn.co/image/coldasice'
    );

    // Non-Spotify URL rejected when creating a track
    const badCreate = await p1.post('/api/tracks', {
      spotifyUrl: 'https://example.com/not-spotify',
    });
    assert.equal(badCreate.status, 400);

    // Sander adds 10 tracks via Spotify URLs (10th succeeds, 11th fails)
    const sharedCreate = await p1.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=xyz',
    });
    assert.equal(sharedCreate.status, 201);
    assert.equal(sharedCreate.json.track.artist, 'Panic');
    assert.equal(sharedCreate.json.track.title, 'Cold As Ice');
    assert.equal(
      sharedCreate.json.track.spotifyTrackId,
      '4cOdK2wGLETKBW3PvgPWqT'
    );
    assert.equal(
      sharedCreate.json.track.albumArtUrl,
      'https://i.scdn.co/image/coldasice'
    );
    assert.equal(
      sharedCreate.json.track.listenUrl,
      'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT'
    );
    const sanderSharedTrackId = sharedCreate.json.track.id;

    // Duplicate same track for Sander rejected (409) by Spotify track ID or normalized artist/title
    const dupP1ById = await p1.post('/api/tracks', {
      spotifyUrl: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
    });
    assert.equal(dupP1ById.status, 409);

    const dupP1ByKey = await p1.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqU',
    });
    assert.equal(dupP1ByKey.status, 409);

    for (let i = 2; i <= 10; i++) {
      const r = await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(i)}`,
      });
      assert.equal(r.status, 201);
    }

    const overLimit = await p1.post('/api/tracks', {
      spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(11)}`,
    });
    assert.equal(overLimit.status, 400);

    // Lotte picks the same track ("Panic" / "Cold As Ice") plus one unplayed Promo track
    const p2Shared = await p2.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqU',
    });
    assert.equal(p2Shared.status, 201);
    assert.equal(p2Shared.json.track.pickedByCount, 2);
    assert.deepEqual(p2Shared.json.track.pickedByUsers.sort(), ['Lotte', 'Sander']);

    const p2Promo = await p2.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/5xYzK2wGLETKBW3PvgPWqT',
    });
    assert.equal(p2Promo.status, 201);

    // Edit & Delete works while unlocked
    const p2Temp = await p2.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/6aBcK2wGLETKBW3PvgPWqT',
    });
    assert.equal(p2Temp.status, 201);
    const p2Edit = await p2.put(`/api/tracks/${p2Temp.json.track.id}`, {
      spotifyUrl: 'https://open.spotify.com/track/7dEfK2wGLETKBW3PvgPWqT',
    });
    assert.equal(p2Edit.status, 200);
    assert.equal(p2Edit.json.track.artist, 'Temp2');
    assert.equal(p2Edit.json.track.title, 'Updated');
    assert.equal(
      p2Edit.json.track.spotifyTrackId,
      '7dEfK2wGLETKBW3PvgPWqT'
    );
    assert.equal(
      p2Edit.json.track.albumArtUrl,
      'https://i.scdn.co/image/temp2'
    );
    const p2Del = await p2.del(`/api/tracks/${p2Temp.json.track.id}`);
    assert.equal(p2Del.status, 200);

    // Initial poll state for Lotte captures latestEventId = 0, liveMode = false, maxTracks = 10, baseTrackPoints = 100, omits groupSuggestions, and includes all 14 timetable slots
    const initialLotteState = await p2.get('/api/state');
    assert.equal(initialLotteState.status, 200);
    assert.equal(initialLotteState.json.liveMode, false);
    assert.equal(initialLotteState.json.maxTracks, 10);
    assert.equal(initialLotteState.json.baseTrackPoints, 100);
    assert.equal(initialLotteState.json.groupSuggestions, undefined);
    for (const row of initialLotteState.json.leaderboard) {
      assert.equal(row.maxTracks, 10);
      assert.equal(row.maxPossibleScore, 1000);
    }
    const initialLotteMine = await p2.get('/api/tracks/mine');
    assert.equal(initialLotteMine.status, 200);
    assert.equal(initialLotteMine.json.liveMode, false);
    assert.equal(initialLotteMine.json.maxTracks, 10);
    const sinceId = initialLotteState.json.latestEventId;
    const stateSlots = initialLotteState.json.timetableSlots;
    assert.equal(stateSlots.length, 14);
    const promoStateSlot = stateSlots.find((s) => s.artist === 'PROMO');
    const showStateSlot = stateSlots.find((s) => s.artist === '???');
    assert.ok(promoStateSlot);
    assert.ok(showStateSlot);

    // Users explicitly assign predicted sets (cross-artist predictions allowed, including ???)
    // Invalid expectedSlotId is rejected with 400
    const badSlotRes = await p1.put(`/api/tracks/${sanderSharedTrackId}`, {
      expectedSlotId: 999999,
    });
    assert.equal(badSlotRes.status, 400);

    // Sander updates expectedSlotId alone (without re-sending spotifyUrl) to PROMO even though track artist is Panic
    const p1SetSlot = await p1.put(`/api/tracks/${sanderSharedTrackId}`, {
      expectedSlotId: promoStateSlot.id,
    });
    assert.equal(p1SetSlot.status, 200);
    assert.equal(p1SetSlot.json.track.expectedSlotId, promoStateSlot.id);
    assert.equal(p1SetSlot.json.track.expectedSlot.artist, 'PROMO');

    // Lotte assigns her Cold As Ice pick to PROMO too, and her Promo track to the ??? mystery slot
    const p2SetSharedSlot = await p2.put(`/api/tracks/${p2Shared.json.track.id}`, {
      expectedSlotId: promoStateSlot.id,
    });
    assert.equal(p2SetSharedSlot.status, 200);
    assert.equal(p2SetSharedSlot.json.track.expectedSlotId, promoStateSlot.id);

    const p2SetShowSlot = await p2.put(`/api/tracks/${p2Promo.json.track.id}`, {
      expectedSlotId: showStateSlot.id,
    });
    assert.equal(p2SetShowSlot.status, 200);
    assert.equal(p2SetShowSlot.json.track.expectedSlotId, showStateSlot.id);

    // Clearing expectedSlotId back to null and re-setting works cleanly
    const p2ClearShow = await p2.put(`/api/tracks/${p2Promo.json.track.id}`, {
      expectedSlotId: null,
    });
    assert.equal(p2ClearShow.status, 200);
    assert.equal(p2ClearShow.json.track.expectedSlotId, null);
    assert.equal(p2ClearShow.json.track.expectedSlot, null);

    const p2ReassignShow = await p2.put(`/api/tracks/${p2Promo.json.track.id}`, {
      spotifyUrl: 'https://open.spotify.com/track/5xYzK2wGLETKBW3PvgPWqT',
      expectedSlotId: showStateSlot.id,
    });
    assert.equal(p2ReassignShow.status, 200);
    assert.equal(p2ReassignShow.json.track.expectedSlotId, showStateSlot.id);

    // Admin locks draft
    const lockRes = await admin.put('/api/admin/settings', {
      draftLocked: true,
    });
    assert.equal(lockRes.status, 200);
    assert.equal(lockRes.json.draftLocked, true);
    assert.equal(lockRes.json.liveMode, false);

    // Player edits (including set predictions) are now blocked (403)
    const blockedEdit = await p2.put(`/api/tracks/${p2Promo.json.track.id}`, {
      spotifyUrl: 'https://open.spotify.com/track/7dEfK2wGLETKBW3PvgPWqT',
    });
    assert.equal(blockedEdit.status, 403);
    const blockedSlotEdit = await p2.put(`/api/tracks/${p2Promo.json.track.id}`, {
      expectedSlotId: promoStateSlot.id,
    });
    assert.equal(blockedSlotEdit.status, 403);
    const blockedAdd = await p2.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/7dEfK2wGLETKBW3PvgPWqT',
    });
    assert.equal(blockedAdd.status, 403);

    // Scoring is locked until admin activates Live Mode
    const lockedPlay = await p1.post(`/api/tracks/${sanderSharedTrackId}/played`, {
      clientEventId: 'evt-locked-before-live',
      playedAt: '2026-12-11T21:25:00.000Z',
    });
    assert.equal(lockedPlay.status, 403);

    // Admin activates Live Mode
    const liveOnRes = await admin.put('/api/admin/settings', {
      liveMode: true,
    });
    assert.equal(liveOnRes.status, 200);
    assert.equal(liveOnRes.json.liveMode, true);
    assert.equal(liveOnRes.json.draftLocked, true);

    const p1LiveState = await p1.get('/api/state');
    assert.equal(p1LiveState.status, 200);
    assert.equal(p1LiveState.json.liveMode, true);
    const p1LiveMine = await p1.get('/api/tracks/mine');
    assert.equal(p1LiveMine.status, 200);
    assert.equal(p1LiveMine.json.liveMode, true);

    // Sander marks shared track PLAYED with offline clientEventId twice (idempotent)
    const eventUuid = 'evt-1234-5678';
    const play1 = await p1.post(`/api/tracks/${sanderSharedTrackId}/played`, {
      clientEventId: eventUuid,
      playedAt: '2026-12-11T21:30:00.000Z',
    });
    assert.equal(play1.status, 200);
    assert.equal(play1.json.alreadyPlayed, false);
    assert.equal(play1.json.track.played, true);
    assert.equal(play1.json.track.points, 50);

    const playRetry = await p1.post(`/api/tracks/${sanderSharedTrackId}/played`, {
      clientEventId: eventUuid,
      playedAt: '2026-12-11T21:30:00.000Z',
    });
    assert.equal(playRetry.status, 200);
    assert.equal(playRetry.json.alreadyPlayed, true);

    // Polling: Sander should NOT receive own banner event; Lotte SHOULD receive exactly 1 banner event with 50 pts!
    const sanderPoll = await p1.get(`/api/state?since=${sinceId}`);
    assert.equal(sanderPoll.json.newEvents.length, 0);

    const lottePoll = await p2.get(`/api/state?since=${sinceId}`);
    assert.equal(lottePoll.json.newEvents.length, 1);
    assert.equal(lottePoll.json.newEvents[0].username, 'Sander');
    assert.equal(lottePoll.json.newEvents[0].title, 'Cold As Ice');
    assert.equal(lottePoll.json.newEvents[0].points, 50);

    // Inspect Sander's tracks via player inspection endpoint (includes Split-Pot score, Spotify metadata, and expectedSlot)
    const inspectSander = await p2.get(`/api/players/${createP1.json.user.id}/tracks`);
    assert.equal(inspectSander.status, 200);
    assert.equal(inspectSander.json.player.score, 50);
    assert.equal(inspectSander.json.player.playedCount, 1);
    assert.equal(inspectSander.json.player.potentialScore, 950);
    assert.equal(inspectSander.json.player.maxTracks, 10);
    assert.equal(inspectSander.json.tracks.length, 10);
    const inspectedShared = inspectSander.json.tracks.find(
      (t) => t.id === sanderSharedTrackId
    );
    assert.equal(inspectedShared.points, 50);
    assert.equal(inspectedShared.albumArtUrl, 'https://i.scdn.co/image/coldasice');
    assert.equal(inspectedShared.spotifyTrackId, '4cOdK2wGLETKBW3PvgPWqT');
    assert.equal(inspectedShared.expectedSlotId, promoStateSlot.id);
    assert.equal(inspectedShared.expectedSlot.artist, 'PROMO');

    // Verify /api/tracks/mine also includes expectedSlot metadata
    const sanderMine = await p1.get('/api/tracks/mine');
    assert.equal(sanderMine.status, 200);
    const mineShared = sanderMine.json.tracks.find(
      (t) => t.id === sanderSharedTrackId
    );
    assert.equal(mineShared.expectedSlotId, promoStateSlot.id);
    assert.equal(mineShared.expectedSlot.artist, 'PROMO');

    // Timetable returns 14 ORDER slots (including 02:00-02:30 ??? mystery slot) with user-selected predictions (no automatic artist matching)
    const tt = await p2.get('/api/timetable');
    assert.equal(tt.status, 200);
    assert.equal(tt.json.slots.length, 14);
    const panicSlot = tt.json.slots.find((s) =>
      s.artist.includes('PANIC VS. THE DARKRAVER')
    );
    assert.ok(panicSlot);
    assert.equal(panicSlot.matchingPicks.length, 0);

    const promoSlot = tt.json.slots.find((s) => s.artist === 'PROMO');
    assert.ok(promoSlot);
    assert.equal(promoSlot.startOffsetMin, 245);
    assert.equal(promoSlot.matchingPicks.length, 1);
    assert.equal(promoSlot.matchingPicks[0].artist, 'Panic');
    assert.equal(promoSlot.matchingPicks[0].title, 'Cold As Ice');
    assert.equal(promoSlot.matchingPicks[0].pickedByCount, 2);
    assert.equal(promoSlot.matchingPicks[0].globalPickedByCount, 2);
    assert.equal(promoSlot.matchingPicks[0].points, 50);
    assert.deepEqual(promoSlot.matchingPicks[0].pickedByUsers, ['Lotte', 'Sander']);
    assert.equal(promoSlot.matchingPicks[0].playedCount, 1);
    assert.equal(
      promoSlot.matchingPicks[0].spotifyTrackId,
      '4cOdK2wGLETKBW3PvgPWqT'
    );
    assert.equal(
      promoSlot.matchingPicks[0].albumArtUrl,
      'https://i.scdn.co/image/coldasice'
    );

    const showSlot = tt.json.slots.find((s) => s.artist === '???');
    assert.ok(showSlot);
    assert.equal(showSlot.startTime, '02:00');
    assert.equal(showSlot.endTime, '02:30');
    assert.equal(showSlot.startOffsetMin, 360);
    assert.equal(showSlot.endOffsetMin, 390);
    assert.equal(showSlot.isShow, true);
    assert.equal(showSlot.matchingPicks.length, 1);
    assert.equal(showSlot.matchingPicks[0].artist, 'Promo');
    assert.equal(showSlot.matchingPicks[0].title, 'Phreak Ya Speaka');
    assert.equal(showSlot.matchingPicks[0].globalPickedByCount, 1);
    assert.equal(showSlot.matchingPicks[0].points, 100);
    assert.deepEqual(showSlot.matchingPicks[0].pickedByUsers, ['Lotte']);

    // Recap endpoint removed; floorplan asset is served
    const recap = await p2.get('/api/recap');
    assert.equal(recap.status, 404);

    const floorplanRes = await fetch(`${srv.baseUrl}/img/floorplan.png`);
    assert.equal(floorplanRes.status, 200);
    assert.match(floorplanRes.headers.get('content-type') || '', /image\/png/);

    // Admin deactivates Live Mode -> player scoring is locked again (403), while admin overrides still work
    const liveOffRes = await admin.put('/api/admin/settings', {
      liveMode: false,
    });
    assert.equal(liveOffRes.status, 200);
    assert.equal(liveOffRes.json.liveMode, false);

    const blockedAfterDeactivate = await p2.post(
      `/api/tracks/${p2Promo.json.track.id}/played`,
      {
        clientEventId: 'evt-after-live-off',
        playedAt: '2026-12-11T22:00:00.000Z',
      }
    );
    assert.equal(blockedAfterDeactivate.status, 403);

    // Admin overrides Sander's PLAYED back to unplayed
    const undoRes = await admin.put(
      `/api/admin/tracks/${sanderSharedTrackId}/played`,
      { played: false }
    );
    assert.equal(undoRes.status, 200);
    assert.equal(undoRes.json.track.played, false);

    // Verify Sander's score dropped back to 0
    const afterUndo = await p1.get('/api/tracks/mine');
    assert.equal(
      afterUndo.json.tracks.filter((t) => t.played).length,
      0
    );

    // Admin resets Lotte's password -> Lotte's existing session is invalidated!
    const resetPw = await admin.put(
      `/api/admin/users/${createP2.json.user.id}/password`,
      { password: 'new-pw-lotte' }
    );
    assert.equal(resetPw.status, 200);

    const oldLotteSession = await p2.get('/api/auth/me');
    assert.equal(oldLotteSession.status, 401);

    // Lotte logs in with new password
    const lotteRelogin = await p2.post('/api/auth/login', {
      username: 'Lotte',
      password: 'new-pw-lotte',
    });
    assert.equal(lotteRelogin.status, 200);

    // Admin cannot delete self or last admin
    const meAdmin = await admin.get('/api/auth/me');
    const delSelf = await admin.del(`/api/admin/users/${meAdmin.json.user.id}`);
    assert.equal(delSelf.status, 400);

    // Admin deletes Lotte cleanly
    const delLotte = await admin.del(`/api/admin/users/${createP2.json.user.id}`);
    assert.equal(delLotte.status, 200);
  } finally {
    await srv.stop();
  }
});

test('initDb migrates legacy tracks, score_events, and track_key edition suffixes safely', () => {
  const env = makeTempEnv();
  try {
    const dbPath = path.join(env.dataDir, 'legacy.db');
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'player',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE tracks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        artist TEXT NOT NULL,
        title TEXT NOT NULL,
        listen_url TEXT NOT NULL DEFAULT '',
        track_key TEXT NOT NULL,
        played INTEGER NOT NULL DEFAULT 0,
        played_at TEXT,
        played_event_id TEXT UNIQUE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, track_key)
      );
      CREATE TABLE score_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        artist TEXT NOT NULL,
        title TEXT NOT NULL,
        event_type TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO users (id, username, password_hash) VALUES
        (1, 'Sander', 'hash1'),
        (2, 'Lotte', 'hash2');
      INSERT INTO tracks (id, user_id, artist, title, track_key) VALUES
        (1, 1, 'Angerfist', 'Incoming - Radio Edit', 'angerfist::incoming radio edit'),
        (2, 2, 'Angerfist', 'Incoming', 'angerfist::incoming'),
        (3, 2, 'Angerfist', 'Incoming - Radio Edit', 'angerfist::incoming radio edit');
    `);
    legacy.close();

    const migrated = initDb(dbPath);
    const cols = migrated
      .prepare('PRAGMA table_info(tracks)')
      .all()
      .map((c) => c.name);
    assert.equal(cols.includes('spotify_track_id'), true);
    assert.equal(cols.includes('album_art_url'), true);
    assert.equal(cols.includes('expected_slot_id'), true);
    const userCols = migrated
      .prepare('PRAGMA table_info(users)')
      .all()
      .map((c) => c.name);
    assert.equal(userCols.includes('avatar_file'), true);
    const scoreEventCols = migrated
      .prepare('PRAGMA table_info(score_events)')
      .all()
      .map((c) => c.name);
    assert.equal(scoreEventCols.includes('points'), true);
    const tables = migrated
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((t) => t.name);
    assert.equal(tables.includes('map_markers'), true);
    assert.equal(tables.includes('bpm_logs'), true);
    assert.equal(tables.includes('set_ratings'), true);

    const t1 = migrated.prepare('SELECT track_key FROM tracks WHERE id = 1').get();
    assert.equal(t1.track_key, 'angerfist::incoming');

    // Conflicting duplicate for User 2 is safely left intact rather than throwing UNIQUE error
    const t3 = migrated.prepare('SELECT track_key FROM tracks WHERE id = 3').get();
    assert.equal(t3.track_key, 'angerfist::incoming radio edit');

    migrated.close();
  } finally {
    env.cleanup();
  }
});

test('COOKIE_SECURE=auto respects X-Forwarded-Proto and API responses disable edge caching', async () => {
  const srv = await bootServer({ cookieSecure: 'auto' });
  try {
    const health = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('cache-control'), 'no-store');

    const httpLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'BossAdmin',
        password: 'secret-password',
      }),
    });
    assert.equal(httpLogin.status, 200);
    const httpCookie = httpLogin.headers.get('set-cookie') || '';
    assert.match(httpCookie, /HttpOnly/i);
    assert.doesNotMatch(httpCookie, /;\s*Secure\b/i);

    const httpsLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({
        username: 'BossAdmin',
        password: 'secret-password',
      }),
    });
    assert.equal(httpsLogin.status, 200);
    const httpsCookie = httpsLogin.headers.get('set-cookie') || '';
    assert.match(httpsCookie, /;\s*Secure\b/i);
  } finally {
    await srv.stop();
  }
});

test('admin can configure maxTracks limit and lowering preserves existing tracks', async () => {
  const env = makeTempEnv();
  const instance = createApp({
    dataDir: env.dataDir,
    memesDir: env.memesDir,
    starterMemesDir: env.starterDir,
    adminUsername: 'BossAdmin',
    adminPassword: 'secret-password',
    spotifyResolver: mockSpotifyResolver,
  });
  const server = await new Promise((resolve) => {
    const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const admin = createHttpClient(baseUrl);
    const p1 = createHttpClient(baseUrl);

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });
    const createdP1 = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'pass1',
      role: 'player',
    });
    assert.equal(createdP1.status, 201);
    const p1Id = createdP1.json.user.id;

    await p1.post('/api/auth/login', { username: 'Sander', password: 'pass1' });

    // Default maxTracks is 10 everywhere
    const stateDefault = await p1.get('/api/state');
    assert.equal(stateDefault.status, 200);
    assert.equal(stateDefault.json.maxTracks, 10);
    assert.equal(stateDefault.json.leaderboard[0].maxTracks, 10);
    const mineDefault = await p1.get('/api/tracks/mine');
    assert.equal(mineDefault.status, 200);
    assert.equal(mineDefault.json.maxTracks, 10);

    // Non-admin cannot update settings
    const forbidden = await p1.put('/api/admin/settings', { maxTracks: 12 });
    assert.equal(forbidden.status, 403);

    // Invalid maxTracks values rejected cleanly without mutating other settings
    for (const badValue of [0, -5, 101, 1.5, 'abc', '', null, true]) {
      const badRes = await admin.put('/api/admin/settings', {
        draftLocked: true,
        maxTracks: badValue,
      });
      assert.equal(badRes.status, 400);
    }
    const stateUnchanged = await p1.get('/api/state');
    assert.equal(stateUnchanged.json.draftLocked, false);
    assert.equal(stateUnchanged.json.maxTracks, 10);

    // Draft 10 tracks; 11th fails
    for (let i = 1; i <= 10; i++) {
      const addRes = await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(i)}`,
      });
      assert.equal(addRes.status, 201);
    }
    const eleventhFail = await p1.post('/api/tracks', {
      spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(11)}`,
    });
    assert.equal(eleventhFail.status, 400);

    // Admin increases maxTracks to 12
    const upRes = await admin.put('/api/admin/settings', { maxTracks: 12 });
    assert.equal(upRes.status, 200);
    assert.equal(upRes.json.maxTracks, 12);

    const stateUp = await p1.get('/api/state');
    assert.equal(stateUp.json.maxTracks, 12);
    for (const row of stateUp.json.leaderboard) {
      assert.equal(row.maxTracks, 12);
    }
    const mineUp = await p1.get('/api/tracks/mine');
    assert.equal(mineUp.json.maxTracks, 12);
    const inspectUp = await admin.get(`/api/players/${p1Id}/tracks`);
    assert.equal(inspectUp.json.player.maxTracks, 12);

    // Player can now add tracks 11 and 12; 13th fails
    for (const n of [11, 12]) {
      const r = await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(n)}`,
      });
      assert.equal(r.status, 201);
    }
    const thirteenthFail = await p1.post('/api/tracks', {
      spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(13)}`,
    });
    assert.equal(thirteenthFail.status, 400);

    // Admin lowers maxTracks to 5 -> all 12 existing tracks preserved, new adds blocked, edit/delete still work
    const downRes = await admin.put('/api/admin/settings', { maxTracks: 5 });
    assert.equal(downRes.status, 200);
    assert.equal(downRes.json.maxTracks, 5);

    const mineDown = await p1.get('/api/tracks/mine');
    assert.equal(mineDown.json.maxTracks, 5);
    assert.equal(mineDown.json.tracks.length, 12);

    const addWhileOver = await p1.post('/api/tracks', {
      spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(13)}`,
    });
    assert.equal(addWhileOver.status, 400);
    assert.match(addWhileOver.json.error, /5/);

    const lastTrackId = mineDown.json.tracks[11].id;
    const editWhileOver = await p1.put(`/api/tracks/${lastTrackId}`, {
      spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(14)}`,
    });
    assert.equal(editWhileOver.status, 200);

    const delWhileOver = await p1.del(`/api/tracks/${lastTrackId}`);
    assert.equal(delWhileOver.status, 200);

    // Restart app against same dataDir and verify maxTracks persists as 5
    await new Promise((resolve) => server.close(resolve));
    instance.close();

    const rebooted = createApp({
      dataDir: env.dataDir,
      memesDir: env.memesDir,
      starterMemesDir: env.starterDir,
      adminUsername: 'BossAdmin',
      adminPassword: 'secret-password',
      spotifyResolver: mockSpotifyResolver,
    });
    const rebootServer = await new Promise((resolve) => {
      const s = rebooted.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const rebootBaseUrl = `http://127.0.0.1:${rebootServer.address().port}`;
    try {
      const p1Reboot = createHttpClient(rebootBaseUrl);
      await p1Reboot.post('/api/auth/login', {
        username: 'Sander',
        password: 'pass1',
      });
      const rebootState = await p1Reboot.get('/api/state');
      assert.equal(rebootState.status, 200);
      assert.equal(rebootState.json.maxTracks, 5);
    } finally {
      await new Promise((resolve) => rebootServer.close(resolve));
      rebooted.close();
    }
  } finally {
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    env.cleanup();
  }
});

test('user avatars and floorplan map markers: upload, validation, placement, polling, and cleanup', async () => {
  const srv = await bootServer();
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
  const jpegBytes = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
  ]);

  try {
    const admin = createHttpClient(srv.baseUrl);
    const p1 = createHttpClient(srv.baseUrl);
    const p2 = createHttpClient(srv.baseUrl);

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });

    const c1 = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'pass1',
      role: 'player',
    });
    const c2 = await admin.post('/api/admin/users', {
      username: 'Lotte',
      password: 'pass2',
      role: 'player',
    });
    assert.equal(c1.status, 201);
    assert.equal(c2.status, 201);
    const sanderId = c1.json.user.id;
    const lotteId = c2.json.user.id;

    await p1.post('/api/auth/login', { username: 'Sander', password: 'pass1' });
    await p2.post('/api/auth/login', { username: 'Lotte', password: 'pass2' });

    // Reject spoofed/non-image content even with image/png header
    const spoofRes = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: '<html>not an image</html>',
    });
    assert.equal(spoofRes.status, 401); // unauthenticated first

    // Login cookie from p1 via fetch for binary upload
    const p1LoginRaw = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Sander', password: 'pass1' }),
    });
    const p1Cookie = p1LoginRaw.headers.get('set-cookie').split(';')[0];

    const p2LoginRaw = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Lotte', password: 'pass2' }),
    });
    const p2Cookie = p2LoginRaw.headers.get('set-cookie').split(';')[0];

    const spoofAuthRes = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
        Cookie: p1Cookie,
      },
      body: '<html>not an image</html>',
    });
    assert.equal(spoofAuthRes.status, 400);

    // Reject >2MB payload with JSON 413
    const hugeBuf = Buffer.alloc(2 * 1024 * 1024 + 128, 0);
    pngBytes.copy(hugeBuf, 0);
    const hugeRes = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
        Cookie: p1Cookie,
      },
      body: hugeBuf,
    });
    assert.equal(hugeRes.status, 413);
    const hugeJson = await hugeRes.json();
    assert.match(hugeJson.error, /2MB/);

    // Upload valid PNG avatar for Sander
    const uploadPng = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
        Cookie: p1Cookie,
      },
      body: pngBytes,
    });
    assert.equal(uploadPng.status, 200);
    const pngData = await uploadPng.json();
    assert.match(pngData.avatarUrl, /^\/avatars\/u\d+-.+\.png$/);
    const firstFilename = decodeURIComponent(pngData.avatarUrl.replace('/avatars/', ''));
    const avatarsDir = path.join(srv.env.dataDir, 'avatars');
    assert.equal(fs.existsSync(path.join(avatarsDir, firstFilename)), true);

    // Avatar URL propagates to /api/auth/me, /api/state, /api/players/:id/tracks, /api/admin/users
    const me1 = await p1.get('/api/auth/me');
    assert.equal(me1.json.user.avatarUrl, pngData.avatarUrl);

    const state1 = await p1.get('/api/state');
    assert.equal(state1.json.user.avatarUrl, pngData.avatarUrl);
    const sanderLb = state1.json.leaderboard.find((u) => u.id === sanderId);
    assert.equal(sanderLb.avatarUrl, pngData.avatarUrl);

    const inspect1 = await p2.get(`/api/players/${sanderId}/tracks`);
    assert.equal(inspect1.json.player.avatarUrl, pngData.avatarUrl);

    const adminUsers = await admin.get('/api/admin/users');
    const sanderAdminRow = adminUsers.json.users.find((u) => u.id === sanderId);
    assert.equal(sanderAdminRow.avatarUrl, pngData.avatarUrl);

    // Authenticated fetch succeeds; unauthenticated rejected; traversal rejected
    const avatarFetch = await p2.get(pngData.avatarUrl);
    assert.equal(avatarFetch.status, 200);

    const unauthAvatar = await fetch(`${srv.baseUrl}${pngData.avatarUrl}`);
    assert.equal(unauthAvatar.status, 401);

    const traversalAvatar = await p1.get('/avatars/..%2Fthunderapp.db');
    assert.equal(traversalAvatar.status, 404);

    // Re-uploading replaces avatar and deletes old file
    const uploadJpg = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/jpeg',
        Cookie: p1Cookie,
      },
      body: jpegBytes,
    });
    assert.equal(uploadJpg.status, 200);
    const jpgData = await uploadJpg.json();
    assert.match(jpgData.avatarUrl, /^\/avatars\/u\d+-.+\.jpg$/);
    const secondFilename = decodeURIComponent(jpgData.avatarUrl.replace('/avatars/', ''));
    assert.equal(fs.existsSync(path.join(avatarsDir, firstFilename)), false);
    assert.equal(fs.existsSync(path.join(avatarsDir, secondFilename)), true);

    // Upload avatar for Lotte too (for cascade delete test later)
    const lotteUpload = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
        Cookie: p2Cookie,
      },
      body: pngBytes,
    });
    assert.equal(lotteUpload.status, 200);
    const lotteAvatarData = await lotteUpload.json();
    const lotteFilename = decodeURIComponent(
      lotteAvatarData.avatarUrl.replace('/avatars/', '')
    );

    // Map markers: reject invalid coordinates
    for (const badCoords of [
      { x: -0.1, y: 0.5 },
      { x: 1.2, y: 0.5 },
      { x: 0.5, y: '0.5' },
      { x: null, y: 0.5 },
    ]) {
      const badMarker = await p1.put('/api/map/marker', badCoords);
      assert.equal(badMarker.status, 400);
    }

    // Sander places and moves marker
    const m1 = await p1.put('/api/map/marker', { x: 0.25123, y: 0.75987 });
    assert.equal(m1.status, 200);
    assert.equal(m1.json.marker.x, 0.2512);
    assert.equal(m1.json.marker.y, 0.7599);

    const m1Move = await p1.put('/api/map/marker', { x: 0.4, y: 0.6 });
    assert.equal(m1Move.status, 200);
    assert.equal(m1Move.json.markers.length, 1);
    assert.equal(m1Move.json.markers[0].x, 0.4);
    assert.equal(m1Move.json.markers[0].avatarUrl, jpgData.avatarUrl);

    // Lotte places marker -> both appear in /api/map/markers and /api/state
    const m2 = await p2.put('/api/map/marker', { x: 0.8, y: 0.2 });
    assert.equal(m2.status, 200);
    assert.equal(m2.json.markers.length, 2);

    const markersRes = await p1.get('/api/map/markers');
    assert.equal(markersRes.status, 200);
    assert.equal(markersRes.json.markers.length, 2);

    const stateAfterMarkers = await p1.get('/api/state');
    assert.equal(stateAfterMarkers.json.mapMarkers.length, 2);

    // Sander deletes own marker; Lotte's remains
    const delOwnMarker = await p1.del('/api/map/marker');
    assert.equal(delOwnMarker.status, 200);
    assert.equal(delOwnMarker.json.markers.length, 1);
    assert.equal(delOwnMarker.json.markers[0].userId, lotteId);

    // Sander removes own avatar
    const delAvatar = await p1.del('/api/profile/avatar');
    assert.equal(delAvatar.status, 200);
    assert.equal(delAvatar.json.avatarUrl, '');
    assert.equal(fs.existsSync(path.join(avatarsDir, secondFilename)), false);

    // Admin deletes Lotte -> cascades Lotte's map marker and removes Lotte's avatar file
    const delLotte = await admin.del(`/api/admin/users/${lotteId}`);
    assert.equal(delLotte.status, 200);
    assert.equal(fs.existsSync(path.join(avatarsDir, lotteFilename)), false);
    const markersAfterDel = await p1.get('/api/map/markers');
    assert.equal(markersAfterDel.json.markers.length, 0);
  } finally {
    await srv.stop();
  }
});

test('users can update and reset their display name while preserving login username', async () => {
  const srv = await bootServer();
  try {
    const admin = createHttpClient(srv.baseUrl);
    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });

    const createdUser = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'password123',
      role: 'player',
    });
    assert.equal(createdUser.status, 201);
    assert.equal(createdUser.json.user.displayName, 'Sander');
    const sanderId = createdUser.json.user.id;

    const p1 = createHttpClient(srv.baseUrl);
    const loginRes = await p1.post('/api/auth/login', {
      username: 'Sander',
      password: 'password123',
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.json.user.displayName, 'Sander');

    // Reject invalid display names
    assert.equal(
      (await p1.put('/api/profile/display-name', { displayName: 'A' })).status,
      400
    );
    assert.equal(
      (
        await p1.put('/api/profile/display-name', {
          displayName: 'x'.repeat(33),
        })
      ).status,
      400
    );
    assert.equal(
      (await p1.put('/api/profile/display-name', { displayName: 'Bad\nName' }))
        .status,
      400
    );
    assert.equal(
      (await p1.put('/api/profile/display-name', { displayName: 123 })).status,
      400
    );

    // Update display name
    const updateRes = await p1.put('/api/profile/display-name', {
      displayName: '  DJ Gabber Sander  ',
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.displayName, 'DJ Gabber Sander');
    assert.equal(updateRes.json.user.username, 'Sander');
    assert.equal(updateRes.json.user.displayName, 'DJ Gabber Sander');

    // Draft a track and place a map marker to verify propagation
    const trackRes = await p1.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=xyz',
    });
    assert.equal(trackRes.status, 201);
    assert.deepEqual(trackRes.json.track.pickedByUsers, ['DJ Gabber Sander']);

    const markerRes = await p1.put('/api/map/marker', { x: 0.5, y: 0.5 });
    assert.equal(markerRes.status, 200);
    assert.equal(markerRes.json.marker.displayName, 'DJ Gabber Sander');
    assert.equal(markerRes.json.markers[0].displayName, 'DJ Gabber Sander');

    // Verify /api/auth/me, /api/state, /api/players/:id/tracks, and /api/admin/users
    const meRes = await p1.get('/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.json.user.username, 'Sander');
    assert.equal(meRes.json.user.displayName, 'DJ Gabber Sander');

    const stateRes = await p1.get('/api/state');
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.json.user.displayName, 'DJ Gabber Sander');
    const sanderLb = stateRes.json.leaderboard.find((u) => u.id === sanderId);
    assert.equal(sanderLb.username, 'Sander');
    assert.equal(sanderLb.displayName, 'DJ Gabber Sander');

    const playerRes = await p1.get(`/api/players/${sanderId}/tracks`);
    assert.equal(playerRes.status, 200);
    assert.equal(playerRes.json.player.displayName, 'DJ Gabber Sander');

    const adminUsersRes = await admin.get('/api/admin/users');
    assert.equal(adminUsersRes.status, 200);
    const adminSander = adminUsersRes.json.users.find((u) => u.id === sanderId);
    assert.equal(adminSander.username, 'Sander');
    assert.equal(adminSander.displayName, 'DJ Gabber Sander');

    // Login still works with original username
    const p1Relogin = createHttpClient(srv.baseUrl);
    const reloginRes = await p1Relogin.post('/api/auth/login', {
      username: 'Sander',
      password: 'password123',
    });
    assert.equal(reloginRes.status, 200);
    assert.equal(reloginRes.json.user.displayName, 'DJ Gabber Sander');

    // Clearing display name resets back to username
    const resetRes = await p1.put('/api/profile/display-name', {
      displayName: '   ',
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json.displayName, 'Sander');
    assert.equal(resetRes.json.user.displayName, 'Sander');
  } finally {
    await srv.stop();
  }
});

test('non-admin users can change their own password and rotate sessions', async () => {
  const srv = await bootServer();
  try {
    const anon = createHttpClient(srv.baseUrl);
    const unauthRes = await anon.put('/api/auth/password', {
      currentPassword: 'password123',
      newPassword: 'newpass456',
    });
    assert.equal(unauthRes.status, 401);

    const admin = createHttpClient(srv.baseUrl);
    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });

    const createdUser = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'password123',
      role: 'player',
    });
    assert.equal(createdUser.status, 201);
    const sanderId = createdUser.json.user.id;

    const p1 = createHttpClient(srv.baseUrl);
    assert.equal(
      (
        await p1.post('/api/auth/login', {
          username: 'Sander',
          password: 'password123',
        })
      ).status,
      200
    );

    const p1Other = createHttpClient(srv.baseUrl);
    assert.equal(
      (
        await p1Other.post('/api/auth/login', {
          username: 'Sander',
          password: 'password123',
        })
      ).status,
      200
    );

    // Validation errors return 400 and do not log p1 out
    assert.equal(
      (
        await p1.put('/api/auth/password', {
          currentPassword: '',
          newPassword: 'newpass456',
        })
      ).status,
      400
    );

    const wrongCurRes = await p1.put('/api/auth/password', {
      currentPassword: 'wrong-password',
      newPassword: 'newpass456',
    });
    assert.equal(wrongCurRes.status, 400);
    assert.match(wrongCurRes.json.error, /incorrect/i);
    assert.equal((await p1.get('/api/auth/me')).status, 200);

    assert.equal(
      (
        await p1.put('/api/auth/password', {
          currentPassword: 'password123',
          newPassword: 'abc',
        })
      ).status,
      400
    );

    assert.equal(
      (
        await p1.put('/api/auth/password', {
          currentPassword: 'password123',
          newPassword: 'password123',
        })
      ).status,
      400
    );

    assert.equal(
      (
        await p1.put('/api/auth/password', {
          currentPassword: 1234,
          newPassword: 'newpass456',
        })
      ).status,
      400
    );

    // Non-admin successfully changes own password
    const changeRes = await p1.put('/api/auth/password', {
      currentPassword: 'password123',
      newPassword: 'newpass456',
    });
    assert.equal(changeRes.status, 200);
    assert.equal(changeRes.json.ok, true);

    // Active session stays logged in via rotated cookie
    const meAfter = await p1.get('/api/auth/me');
    assert.equal(meAfter.status, 200);
    assert.equal(meAfter.json.user.username, 'Sander');

    // Other existing session is revoked
    const otherAfter = await p1Other.get('/api/auth/me');
    assert.equal(otherAfter.status, 401);

    // Old password rejected, new password works
    const oldLogin = createHttpClient(srv.baseUrl);
    assert.equal(
      (
        await oldLogin.post('/api/auth/login', {
          username: 'Sander',
          password: 'password123',
        })
      ).status,
      401
    );

    const newLogin = createHttpClient(srv.baseUrl);
    assert.equal(
      (
        await newLogin.post('/api/auth/login', {
          username: 'Sander',
          password: 'newpass456',
        })
      ).status,
      200
    );

    // Non-admin still forbidden from admin password endpoint
    const adminEndpointRes = await p1.put(
      `/api/admin/users/${sanderId}/password`,
      { password: 'hacked123' }
    );
    assert.equal(adminEndpointRes.status, 403);

    // Admin can also change own password via PUT /api/auth/password
    const adminChangeRes = await admin.put('/api/auth/password', {
      currentPassword: 'secret-password',
      newPassword: 'admin-new-secret',
    });
    assert.equal(adminChangeRes.status, 200);
    assert.equal((await admin.get('/api/auth/me')).status, 200);

    const adminRelogin = createHttpClient(srv.baseUrl);
    assert.equal(
      (
        await adminRelogin.post('/api/auth/login', {
          username: 'BossAdmin',
          password: 'admin-new-secret',
        })
      ).status,
      200
    );
  } finally {
    await srv.stop();
  }
});

test('API exposes X-App-Version header and health appVersion', async () => {
  const srv = await bootServer();
  try {
    const admin = createHttpClient(srv.baseUrl);
    const health = await admin.get('/api/health');
    assert.equal(health.status, 200);
    assert.equal(typeof health.json.appVersion, 'string');
    assert.ok(health.json.appVersion.length >= 6);
    assert.equal(health.headers.get('x-app-version'), health.json.appVersion);

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });
    const state = await admin.get('/api/state');
    assert.equal(state.status, 200);
    assert.equal(state.headers.get('x-app-version'), health.json.appVersion);
  } finally {
    await srv.stop();
  }

  const customSrv = await bootServer({ appVersion: 'custom-v42' });
  try {
    const client = createHttpClient(customSrv.baseUrl);
    const health = await client.get('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.appVersion, 'custom-v42');
    assert.equal(health.headers.get('x-app-version'), 'custom-v42');
  } finally {
    await customSrv.stop();
  }
});

test('track lists sort by linked artist order of appearance across mine, state, player inspect, and admin', async () => {
  const srv = await bootServer();
  try {
    const admin = createHttpClient(srv.baseUrl);
    const p1 = createHttpClient(srv.baseUrl);

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });

    const createdP1 = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'pass1',
      role: 'player',
    });
    assert.equal(createdP1.status, 201);
    const sanderId = createdP1.json.user.id;

    await p1.post('/api/auth/login', { username: 'Sander', password: 'pass1' });

    const state0 = await p1.get('/api/state');
    const slots = state0.json.timetableSlots;
    const publicDomain = slots.find((s) => s.artist === 'PUBLIC DOMAIN');
    const panic = slots.find((s) => s.artist.includes('PANIC'));
    const promo = slots.find((s) => s.artist === 'PROMO');
    const drokz = slots.find((s) => s.artist.includes('DROKZ'));
    assert.ok(publicDomain && panic && promo && drokz);

    // Add tracks intentionally out of chronological order, including ties and unlinked tracks
    const tDrokz = (
      await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(1)}`,
        expectedSlotId: drokz.id,
      })
    ).json.track;
    const tUnlinked1 = (
      await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(2)}`,
      })
    ).json.track;
    const tPromo1 = (
      await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(3)}`,
        expectedSlotId: promo.id,
      })
    ).json.track;
    const tPublicDomain = (
      await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(4)}`,
        expectedSlotId: publicDomain.id,
      })
    ).json.track;
    const tPromo2 = (
      await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(5)}`,
        expectedSlotId: promo.id,
      })
    ).json.track;
    const tUnlinked2 = (
      await p1.post('/api/tracks', {
        spotifyUrl: `https://open.spotify.com/track/${makeFakeTrackId(6)}`,
      })
    ).json.track;

    const expectedOrder = [
      tPublicDomain.id,
      tPromo1.id,
      tPromo2.id,
      tDrokz.id,
      tUnlinked1.id,
      tUnlinked2.id,
    ];

    // Verify expectedSlot exposes startOffsetMin and sortOrder
    assert.equal(tPublicDomain.expectedSlot.startOffsetMin, publicDomain.startOffsetMin);
    assert.equal(tPublicDomain.expectedSlot.sortOrder, publicDomain.sortOrder);

    const mine1 = await p1.get('/api/tracks/mine');
    assert.deepEqual(
      mine1.json.tracks.map((t) => t.id),
      expectedOrder
    );

    const state1 = await p1.get('/api/state');
    assert.deepEqual(
      state1.json.myTracks.map((t) => t.id),
      expectedOrder
    );

    const inspect1 = await admin.get(`/api/players/${sanderId}/tracks`);
    assert.deepEqual(
      inspect1.json.tracks.map((t) => t.id),
      expectedOrder
    );

    const adminTracks1 = await admin.get(`/api/admin/tracks?userId=${sanderId}`);
    assert.deepEqual(
      adminTracks1.json.tracks.map((t) => t.id),
      expectedOrder
    );

    // Re-linking unlinked track to PANIC (21:00) moves it right after PUBLIC DOMAIN (20:00)
    const relinkRes = await p1.put(`/api/tracks/${tUnlinked2.id}`, {
      expectedSlotId: panic.id,
    });
    assert.equal(relinkRes.status, 200);

    // Clearing PUBLIC DOMAIN moves it to the bottom (after tUnlinked1? No, tUnlinked1 has lower id)
    const clearRes = await p1.put(`/api/tracks/${tPublicDomain.id}`, {
      expectedSlotId: null,
    });
    assert.equal(clearRes.status, 200);

    const expectedAfterRelink = [
      tUnlinked2.id, // PANIC (21:00)
      tPromo1.id, // PROMO (00:05)
      tPromo2.id, // PROMO (00:05)
      tDrokz.id, // DROKZ (06:30)
      tUnlinked1.id, // unlinked (id 2)
      tPublicDomain.id, // unlinked (id 4)
    ];

    const mine2 = await p1.get('/api/tracks/mine');
    assert.deepEqual(
      mine2.json.tracks.map((t) => t.id),
      expectedAfterRelink
    );

    // Marking a later track and an earlier track played preserves appearance order everywhere
    await admin.put('/api/admin/settings', { liveMode: true });
    assert.equal(
      (await p1.post(`/api/tracks/${tDrokz.id}/played`, {})).status,
      200
    );
    assert.equal(
      (await p1.post(`/api/tracks/${tUnlinked2.id}/played`, {})).status,
      200
    );

    const statePlayed = await p1.get('/api/state');
    assert.deepEqual(
      statePlayed.json.myTracks.map((t) => t.id),
      expectedAfterRelink
    );

    const inspectPlayed = await admin.get(`/api/players/${sanderId}/tracks`);
    assert.deepEqual(
      inspectPlayed.json.tracks.map((t) => t.id),
      expectedAfterRelink
    );

    const adminPlayedOnly = await admin.get(
      `/api/admin/tracks?userId=${sanderId}&playedOnly=1`
    );
    assert.deepEqual(
      adminPlayedOnly.json.tracks.map((t) => t.id),
      [tUnlinked2.id, tDrokz.id]
    );
  } finally {
    await srv.stop();
  }
});

test('versioned HTML, immutable /v/:version assets, strict no-store unversioned assets, and POST /api/cache/clear', async () => {
  const srv = await bootServer({
    appVersion: 'build-99a',
    nodeEnv: 'production',
  });
  try {
    const client = createHttpClient(srv.baseUrl);
    const expectedNoStore = 'no-store, no-cache, must-revalidate, max-age=0';

    for (const htmlPath of ['/', '/index.html', '/some-spa-route']) {
      const page = await client.get(htmlPath);
      assert.equal(page.status, 200);
      assert.equal(page.headers.get('cache-control'), expectedNoStore);
      assert.equal(page.headers.get('pragma'), 'no-cache');
      assert.equal(page.headers.get('expires'), '0');
      assert.equal(page.headers.get('x-app-version'), 'build-99a');
      assert.match(page.text, /<meta name="app-version" content="build-99a" \/>/);
      assert.match(page.text, /href="\/v\/build-99a\/css\/styles\.css"/);
      assert.match(page.text, /src="\/v\/build-99a\/js\/app\.js"/);
      assert.match(page.text, /<div id="status-toast-root"/);
    }

    // Current versioned assets in production are immutable
    const versionedJs = await client.get('/v/build-99a/js/app.js');
    assert.equal(versionedJs.status, 200);
    assert.equal(
      versionedJs.headers.get('cache-control'),
      'public, max-age=31536000, immutable'
    );
    assert.match(versionedJs.text, /clearCacheAndReload/);

    const versionedCss = await client.get('/v/build-99a/css/styles.css');
    assert.equal(versionedCss.status, 200);
    assert.equal(
      versionedCss.headers.get('cache-control'),
      'public, max-age=31536000, immutable'
    );

    // Mismatched /v/old-build/* does not get immutable cache headers
    const staleVersionJs = await client.get('/v/old-build/js/app.js');
    assert.equal(staleVersionJs.status, 200);
    assert.equal(staleVersionJs.headers.get('cache-control'), expectedNoStore);

    // Missing file under /v/:version returns 404 plain text, not SPA HTML
    const missingVersioned = await client.get('/v/build-99a/js/does-not-exist.js');
    assert.equal(missingVersioned.status, 404);
    assert.equal(missingVersioned.text, 'Not found');

    // Unversioned JS/CSS/manifest stay strictly no-store
    for (const assetPath of ['/js/app.js', '/css/styles.css', '/manifest.json']) {
      const asset = await client.get(assetPath);
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get('cache-control'), expectedNoStore);
      assert.equal(asset.headers.get('pragma'), 'no-cache');
    }

    // POST /api/cache/clear works unauthenticated
    const unauthClear = await client.post('/api/cache/clear');
    assert.equal(unauthClear.status, 200);
    assert.deepEqual(unauthClear.json, { ok: true, appVersion: 'build-99a' });
    assert.equal(unauthClear.headers.get('clear-site-data'), '"cache"');
    assert.equal(unauthClear.headers.get('cache-control'), expectedNoStore);
    assert.equal(unauthClear.headers.get('x-app-version'), 'build-99a');

    // Authenticated user session survives POST /api/cache/clear
    const login = await client.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });
    assert.equal(login.status, 200);

    const authClear = await client.post('/api/cache/clear');
    assert.equal(authClear.status, 200);
    assert.deepEqual(authClear.json, { ok: true, appVersion: 'build-99a' });
    assert.equal(authClear.headers.get('clear-site-data'), '"cache"');
    assert.equal(authClear.headers.get('cache-control'), expectedNoStore);
    assert.equal(authClear.headers.get('x-app-version'), 'build-99a');

    const me = await client.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.json.user.username, 'BossAdmin');
  } finally {
    await srv.stop();
  }
});

test('split-pot uniqueness scoring: dynamic points, resolve preview, timetable global counts, edition normalization, and leaderboard ranking', async () => {
  const srv = await bootServer();
  try {
    const admin = createHttpClient(srv.baseUrl);
    const p1 = createHttpClient(srv.baseUrl);
    const p2 = createHttpClient(srv.baseUrl);
    const p3 = createHttpClient(srv.baseUrl);

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });

    const u1 = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'pass1',
      role: 'player',
    });
    const u2 = await admin.post('/api/admin/users', {
      username: 'Lotte',
      password: 'pass2',
      role: 'player',
    });
    const u3 = await admin.post('/api/admin/users', {
      username: 'Bram',
      password: 'pass3',
      role: 'player',
    });
    assert.equal(u1.status, 201);
    assert.equal(u2.status, 201);
    assert.equal(u3.status, 201);

    await p1.post('/api/auth/login', { username: 'Sander', password: 'pass1' });
    await p2.post('/api/auth/login', { username: 'Lotte', password: 'pass2' });
    await p3.post('/api/auth/login', { username: 'Bram', password: 'pass3' });

    const initialState = await p1.get('/api/state');
    const slots = initialState.json.timetableSlots;
    const promoSlot = slots.find((s) => s.artist === 'PROMO');
    const drokzSlot = slots.find((s) => s.artist.includes('DROKZ'));
    assert.ok(promoSlot && drokzSlot);

    // Resolving unpicked track returns solo preview (100 pts)
    const resolveSolo = await p1.post('/api/tracks/spotify/resolve', {
      spotifyUrl: 'https://open.spotify.com/track/8aBcK2wGLETKBW3PvgPWqT',
    });
    assert.equal(resolveSolo.status, 200);
    assert.deepEqual(resolveSolo.json.track.otherPickers, []);
    assert.equal(resolveSolo.json.track.otherPickerCount, 0);
    assert.equal(resolveSolo.json.track.pointsIfPicked, 100);
    assert.equal(resolveSolo.json.track.alreadyPickedByMe, false);

    // Sander picks Angerfist - Incoming (solo -> 100 pts)
    const sanderAdd = await p1.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/8aBcK2wGLETKBW3PvgPWqT',
      expectedSlotId: promoSlot.id,
    });
    assert.equal(sanderAdd.status, 201);
    assert.equal(sanderAdd.json.track.points, 100);
    assert.equal(sanderAdd.json.track.pickedByCount, 1);
    const sanderTrackId = sanderAdd.json.track.id;

    // Resolving own track reports alreadyPickedByMe: true unless excludeTrackId matches
    const resolveDup = await p1.post('/api/tracks/spotify/resolve', {
      spotifyUrl: 'https://open.spotify.com/track/8aBcK2wGLETKBW3PvgPWqT',
    });
    assert.equal(resolveDup.json.track.alreadyPickedByMe, true);

    const resolveEditSelf = await p1.post('/api/tracks/spotify/resolve', {
      spotifyUrl: 'https://open.spotify.com/track/8aBcK2wGLETKBW3PvgPWqT',
      excludeTrackId: sanderTrackId,
    });
    assert.equal(resolveEditSelf.json.track.alreadyPickedByMe, false);
    assert.equal(resolveEditSelf.json.track.pointsIfPicked, 100);

    // Lotte resolves "Incoming - Radio Edit" -> detects Sander via edition-suffix normalization!
    const resolveLotte = await p2.post('/api/tracks/spotify/resolve', {
      spotifyUrl: 'https://open.spotify.com/track/8bCdK2wGLETKBW3PvgPWqT',
    });
    assert.equal(resolveLotte.status, 200);
    assert.deepEqual(resolveLotte.json.track.otherPickers, ['Sander']);
    assert.equal(resolveLotte.json.track.otherPickerCount, 1);
    assert.equal(resolveLotte.json.track.pointsIfPicked, 50);
    assert.equal(resolveLotte.json.track.alreadyPickedByMe, false);

    // Lotte adds "Incoming - Radio Edit" assigned to DROKZ slot -> both drop to 50 pts
    const lotteAdd = await p2.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/8bCdK2wGLETKBW3PvgPWqT',
      expectedSlotId: drokzSlot.id,
    });
    assert.equal(lotteAdd.status, 201);
    assert.equal(lotteAdd.json.track.pickedByCount, 2);
    assert.equal(lotteAdd.json.track.points, 50);

    const sanderAfter2 = await p1.get('/api/tracks/mine');
    assert.equal(sanderAfter2.json.tracks[0].pickedByCount, 2);
    assert.equal(sanderAfter2.json.tracks[0].points, 50);

    // Bram adds "Incoming" (unlinked) -> all 3 drop to 33 pts
    const bramAddShared = await p3.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/8aBcK2wGLETKBW3PvgPWqT',
    });
    assert.equal(bramAddShared.status, 201);
    assert.equal(bramAddShared.json.track.pickedByCount, 3);
    assert.equal(bramAddShared.json.track.points, 33);

    // Bram also adds "Incoming (Partyraiser Remix)" -> stays distinct solo pick worth 100 pts!
    const bramAddRemix = await p3.post('/api/tracks', {
      spotifyUrl: 'https://open.spotify.com/track/8cDeK2wGLETKBW3PvgPWqT',
    });
    assert.equal(bramAddRemix.status, 201);
    assert.equal(bramAddRemix.json.track.pickedByCount, 1);
    assert.equal(bramAddRemix.json.track.points, 100);

    // Timetable uses global pick count (3 -> 33 pts) even though each player assigned different slots
    const tt = await p1.get('/api/timetable');
    assert.equal(tt.status, 200);
    const ttPromo = tt.json.slots.find((s) => s.id === promoSlot.id);
    assert.equal(ttPromo.matchingPicks.length, 1);
    assert.equal(ttPromo.matchingPicks[0].pickedByCount, 1);
    assert.equal(ttPromo.matchingPicks[0].globalPickedByCount, 3);
    assert.equal(ttPromo.matchingPicks[0].points, 33);

    // Bram deletes his shared "Incoming" pick -> Sander & Lotte immediately rebound to 50 pts
    const bramDel = await p3.del(`/api/tracks/${bramAddShared.json.track.id}`);
    assert.equal(bramDel.status, 200);

    const sanderAfterDel = await p1.get('/api/tracks/mine');
    assert.equal(sanderAfterDel.json.tracks[0].pickedByCount, 2);
    assert.equal(sanderAfterDel.json.tracks[0].points, 50);

    // Lock draft and activate Live Mode
    await admin.put('/api/admin/settings', { draftLocked: true, liveMode: true });

    // Sander marks shared Incoming (50 pts) played; Bram marks solo Partyraiser Remix (100 pts) played
    const p1Play = await p1.post(`/api/tracks/${sanderTrackId}/played`, {
      clientEventId: 'split-pot-p1',
    });
    assert.equal(p1Play.status, 200);
    assert.equal(p1Play.json.track.points, 50);

    const p3Play = await p3.post(`/api/tracks/${bramAddRemix.json.track.id}/played`, {
      clientEventId: 'split-pot-p3',
    });
    assert.equal(p3Play.status, 200);
    assert.equal(p3Play.json.track.points, 100);

    // Leaderboard ranks Bram #1 (100 pts) > Sander #2 (50 pts) > Lotte #3 (0 pts, potentialScore 50)
    const liveState = await p2.get('/api/state');
    const board = liveState.json.leaderboard.filter((r) => r.role === 'player');
    assert.equal(board.length, 3);

    assert.equal(board[0].username, 'Bram');
    assert.equal(board[0].rank, 1);
    assert.equal(board[0].score, 100);
    assert.equal(board[0].playedCount, 1);
    assert.equal(board[0].potentialScore, 100);
    assert.equal(board[0].soloCount, 1);

    assert.equal(board[1].username, 'Sander');
    assert.equal(board[1].rank, 2);
    assert.equal(board[1].score, 50);
    assert.equal(board[1].playedCount, 1);
    assert.equal(board[1].potentialScore, 50);
    assert.equal(board[1].soloCount, 0);

    assert.equal(board[2].username, 'Lotte');
    assert.equal(board[2].rank, 3);
    assert.equal(board[2].score, 0);
    assert.equal(board[2].playedCount, 0);
    assert.equal(board[2].potentialScore, 50);
    assert.equal(board[2].soloCount, 0);

    // Admin users endpoint reflects identical Split-Pot scores
    const adminUsers = await admin.get('/api/admin/users');
    assert.equal(adminUsers.status, 200);
    const bramAdmin = adminUsers.json.users.find((u) => u.username === 'Bram');
    const sanderAdmin = adminUsers.json.users.find((u) => u.username === 'Sander');
    assert.equal(bramAdmin.score, 100);
    assert.equal(sanderAdmin.score, 50);
  } finally {
    await srv.stop();
  }
});

test('universal admin partyTimeOverrideMin and BPM meter/log API (create, context attribution, displayName/avatar, permissions, real-time nowFn)', async () => {
  // Start with controllable clock: 2026-12-09 12:00 UTC (pre-party before 2026-12-11)
  let currentNowMs = Date.parse('2026-12-09T12:00:00.000Z');
  const srv = await bootServer({
    nowFn: () => currentNowMs,
  });

  try {
    const unauth = createHttpClient(srv.baseUrl);
    const admin = createHttpClient(srv.baseUrl);
    const p1 = createHttpClient(srv.baseUrl);
    const p2 = createHttpClient(srv.baseUrl);

    // Unauthenticated BPM endpoints return 401
    assert.equal((await unauth.get('/api/bpm')).status, 401);
    assert.equal((await unauth.post('/api/bpm', { bpm: 180 })).status, 401);
    assert.equal((await unauth.del('/api/bpm/1')).status, 401);

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });
    await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'pass1',
      role: 'player',
    });
    await admin.post('/api/admin/users', {
      username: 'Lotte',
      password: 'pass2',
      role: 'player',
    });

    await p1.post('/api/auth/login', { username: 'Sander', password: 'pass1' });
    await p2.post('/api/auth/login', { username: 'Lotte', password: 'pass2' });

    // Non-admin cannot change partyTimeOverrideMin
    const forbiddenOverride = await p1.put('/api/admin/settings', {
      partyTimeOverrideMin: 255,
    });
    assert.equal(forbiddenOverride.status, 403);

    // Invalid partyTimeOverrideMin values rejected with 400
    for (const bad of [-1, 661, 12.5, 'abc', true]) {
      const badRes = await admin.put('/api/admin/settings', {
        partyTimeOverrideMin: bad,
      });
      assert.equal(badRes.status, 400);
    }

    // Falsy boundary 0 (20:00 -> PUBLIC DOMAIN) persists properly
    const setZero = await admin.put('/api/admin/settings', {
      partyTimeOverrideMin: 0,
    });
    assert.equal(setZero.status, 200);
    assert.equal(setZero.json.partyTimeOverrideMin, 0);

    const stateAtZero = await p1.get('/api/state');
    assert.equal(stateAtZero.json.eventConfig.partyTimeOverrideMin, 0);
    const ttAtZero = await p1.get('/api/timetable');
    assert.equal(ttAtZero.json.partyTimeOverrideMin, 0);

    // Invalid BPM values rejected with 400
    for (const badBpm of [39, 401, 'fast', null, NaN]) {
      const badRes = await p1.post('/api/bpm', { bpm: badBpm });
      assert.equal(badRes.status, 400);
    }
    const badTapCount = await p1.post('/api/bpm', { bpm: 180, tapCount: 1 });
    assert.equal(badTapCount.status, 400);

    // Update Sander's displayName and avatar before logging so we verify live join
    await p1.put('/api/profile/display-name', { displayName: 'Gabber Sander' });
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const avatarUpload = await p1.putRaw('/api/profile/avatar', 'image/png', pngBytes);
    assert.equal(avatarUpload.status, 200);
    const sanderAvatarUrl = avatarUpload.json.avatarUrl;

    // 1. Simulated PROMO (255 -> 00:15)
    await admin.put('/api/admin/settings', { partyTimeOverrideMin: 255 });
    const logPromo = await p1.post('/api/bpm', { bpm: 185.6, tapCount: 8 });
    assert.equal(logPromo.status, 201);
    assert.equal(logPromo.json.log.bpm, 186);
    assert.equal(logPromo.json.log.tapCount, 8);
    assert.equal(logPromo.json.log.artistName, 'PROMO');
    assert.equal(logPromo.json.log.slotStartTime, '00:05');
    assert.equal(logPromo.json.log.slotEndTime, '01:00');
    assert.equal(logPromo.json.log.partyClock, '00:15');
    assert.equal(logPromo.json.log.partyOffsetMin, 255);
    assert.equal(logPromo.json.log.isShow, false);
    assert.equal(logPromo.json.log.isSimulatedTime, true);
    assert.equal(logPromo.json.log.displayName, 'Gabber Sander');
    assert.equal(logPromo.json.log.avatarUrl, sanderAvatarUrl);

    // 2. Simulated Mystery Show ??? (375 -> 02:15)
    await admin.put('/api/admin/settings', { partyTimeOverrideMin: 375 });
    const logShow = await p2.post('/api/bpm', { bpm: 210, tapCount: 12 });
    assert.equal(logShow.status, 201);
    assert.equal(logShow.json.log.artistName, '???');
    assert.equal(logShow.json.log.isShow, true);
    assert.equal(logShow.json.log.partyClock, '02:15');
    assert.equal(logShow.json.log.isSimulatedTime, true);
    assert.equal(logShow.json.log.displayName, 'Lotte');

    // 3. Simulated CHANGEOVER gap (240 -> 00:00)
    await admin.put('/api/admin/settings', { partyTimeOverrideMin: 240 });
    const logGap = await p1.post('/api/bpm', { bpm: 140 });
    assert.equal(logGap.status, 201);
    assert.equal(logGap.json.log.slotId, null);
    assert.equal(logGap.json.log.artistName, 'CHANGEOVER');
    assert.equal(logGap.json.log.partyClock, '00:00');
    assert.equal(logGap.json.log.isSimulatedTime, true);

    // 4. Simulated AFTERPARTY (660 -> 07:00)
    await admin.put('/api/admin/settings', { partyTimeOverrideMin: 660 });
    const logAfter = await p1.post('/api/bpm', { bpm: 165, tapCount: 4 });
    assert.equal(logAfter.status, 201);
    assert.equal(logAfter.json.log.slotId, null);
    assert.equal(logAfter.json.log.artistName, 'AFTERPARTY');
    assert.equal(logAfter.json.log.partyClock, '07:00');
    assert.equal(logAfter.json.log.isSimulatedTime, true);

    // 5. Clear override with empty string / null -> falls back to real time via nowFn
    const clearOverride = await admin.put('/api/admin/settings', {
      partyTimeOverrideMin: '',
    });
    assert.equal(clearOverride.status, 200);
    assert.equal(clearOverride.json.partyTimeOverrideMin, null);

    // Pre-party real time (2026-12-09 13:00 CET)
    const logPreParty = await p1.post('/api/bpm', { bpm: 135, tapCount: 4 });
    assert.equal(logPreParty.status, 201);
    assert.equal(logPreParty.json.log.artistName, 'PRE-PARTY');
    assert.equal(logPreParty.json.log.partyClock, '13:00');
    assert.equal(logPreParty.json.log.isSimulatedTime, false);

    // Real event night: 2026-12-12 01:15 UTC = 02:15 CET (??? mystery show live!)
    currentNowMs = Date.parse('2026-12-12T01:15:00.000Z');
    const clearNull = await admin.put('/api/admin/settings', {
      partyTimeOverrideMin: null,
    });
    assert.equal(clearNull.status, 200);
    assert.equal(clearNull.json.partyTimeOverrideMin, null);

    const logRealShow = await p2.post('/api/bpm', { bpm: 202, tapCount: 6 });
    assert.equal(logRealShow.status, 201);
    assert.equal(logRealShow.json.log.artistName, '???');
    assert.equal(logRealShow.json.log.isShow, true);
    assert.equal(logRealShow.json.log.partyClock, '02:15');
    assert.equal(logRealShow.json.log.isSimulatedTime, false);

    // GET /api/bpm and GET /api/state return newest-first logs with live displayName/avatarUrl
    const bpmGet = await p1.get('/api/bpm');
    assert.equal(bpmGet.status, 200);
    assert.equal(bpmGet.json.logs.length, 6);
    assert.equal(bpmGet.json.logs[0].id, logRealShow.json.log.id);
    assert.equal(bpmGet.json.partyTime.artistName, '???');
    assert.equal(bpmGet.json.partyTime.isSimulatedTime, undefined);
    assert.equal(bpmGet.json.partyTime.isOverride, false);

    const stateCheck = await p1.get('/api/state');
    assert.equal(stateCheck.status, 200);
    assert.equal(stateCheck.json.bpmLogs.length, 6);
    assert.equal(stateCheck.json.bpmLogs[0].id, logRealShow.json.log.id);
    assert.equal(stateCheck.json.eventConfig.partyTimeOverrideMin, null);

    // Delete permissions: author can delete own, other player gets 403, admin can delete any, missing returns 404
    const forbiddenDel = await p1.del(`/api/bpm/${logShow.json.log.id}`);
    assert.equal(forbiddenDel.status, 403);

    const ownDel = await p1.del(`/api/bpm/${logPreParty.json.log.id}`);
    assert.equal(ownDel.status, 200);
    assert.equal(ownDel.json.logs.length, 5);

    const adminDel = await admin.del(`/api/bpm/${logShow.json.log.id}`);
    assert.equal(adminDel.status, 200);
    assert.equal(adminDel.json.logs.length, 4);

    const missingDel = await admin.del('/api/bpm/999999');
    assert.equal(missingDel.status, 404);
  } finally {
    await srv.stop();
  }
});

test('set ratings (1-10 stars): time gating after set ends, validation, averages, user-scoped responses, delete, override, and user cascade', async () => {
  // Start before doors open: 2026-12-11 19:30 CET = 18:30 UTC
  let currentNowMs = Date.parse('2026-12-11T18:30:00.000Z');
  const srv = await bootServer({
    nowFn: () => currentNowMs,
  });

  try {
    const unauth = createHttpClient(srv.baseUrl);
    const admin = createHttpClient(srv.baseUrl);
    const p1 = createHttpClient(srv.baseUrl);
    const p2 = createHttpClient(srv.baseUrl);

    // 1. Unauthenticated requests rejected (401)
    assert.equal(
      (await unauth.put('/api/timetable/slots/1/rating', { rating: 8 })).status,
      401
    );
    assert.equal(
      (await unauth.del('/api/timetable/slots/1/rating')).status,
      401
    );

    await admin.post('/api/auth/login', {
      username: 'BossAdmin',
      password: 'secret-password',
    });
    const u1 = await admin.post('/api/admin/users', {
      username: 'Sander',
      password: 'pass1',
      role: 'player',
    });
    const u2 = await admin.post('/api/admin/users', {
      username: 'Lotte',
      password: 'pass2',
      role: 'player',
    });
    assert.equal(u1.status, 201);
    assert.equal(u2.status, 201);
    const sanderId = u1.json.user.id;
    const lotteId = u2.json.user.id;

    await p1.post('/api/auth/login', { username: 'Sander', password: 'pass1' });
    await p2.post('/api/auth/login', { username: 'Lotte', password: 'pass2' });

    const ttInitial = await p1.get('/api/timetable');
    assert.equal(ttInitial.status, 200);
    assert.equal(ttInitial.json.slots.length, 14);
    const slot1 = ttInitial.json.slots.find((s) => s.artist === 'PUBLIC DOMAIN');
    const slot2 = ttInitial.json.slots.find((s) =>
      s.artist.includes('PANIC VS. THE DARKRAVER')
    );
    const showSlot = ttInitial.json.slots.find((s) => s.artist === '???');
    const drokzSlot = ttInitial.json.slots.find((s) =>
      s.artist.includes('DROKZ')
    );
    assert.ok(slot1 && slot2 && showSlot && drokzSlot);
    assert.deepEqual(slot1.ratingSummary, {
      average: null,
      count: 0,
      myRating: null,
      ratings: [],
    });

    // 2. Invalid slot IDs and nonexistent slot IDs
    assert.equal(
      (await p1.put('/api/timetable/slots/abc/rating', { rating: 8 })).status,
      400
    );
    assert.equal(
      (await p1.put('/api/timetable/slots/0/rating', { rating: 8 })).status,
      400
    );
    assert.equal(
      (await p1.put('/api/timetable/slots/999999/rating', { rating: 8 })).status,
      404
    );
    assert.equal(
      (await p1.del('/api/timetable/slots/abc/rating')).status,
      400
    );
    assert.equal(
      (await p1.del('/api/timetable/slots/999999/rating')).status,
      404
    );

    // 3. Invalid ratings (400)
    for (const badRating of [0, 11, -1, 7.5, '8', null, true, undefined]) {
      const badRes = await p1.put(`/api/timetable/slots/${slot1.id}/rating`, {
        rating: badRating,
      });
      assert.equal(badRes.status, 400);
    }

    // 4. Pre-party: upcoming set rejected (403)
    const prePartyRes = await p1.put(`/api/timetable/slots/${slot1.id}/rating`, {
      rating: 9,
    });
    assert.equal(prePartyRes.status, 403);

    // 5. While slot 1 is LIVE (20:30 CET = 19:30 UTC), rating slot 1 is rejected (403)
    currentNowMs = Date.parse('2026-12-11T19:30:00.000Z');
    const liveSlotRes = await p1.put(`/api/timetable/slots/${slot1.id}/rating`, {
      rating: 9,
    });
    assert.equal(liveSlotRes.status, 403);
    assert.match(liveSlotRes.json.error, /finishes at 21:00/);

    // 6. Exact end boundary 21:00 CET (20:00 UTC): slot 1 unlocks (200), slot 2 is now live (403)
    currentNowMs = Date.parse('2026-12-11T20:00:00.000Z');
    const slot2StillLive = await p1.put(`/api/timetable/slots/${slot2.id}/rating`, {
      rating: 8,
    });
    assert.equal(slot2StillLive.status, 403);

    // Update Sander's displayName and avatar to verify live propagation in ratings
    await p1.put('/api/profile/display-name', { displayName: 'Gabber Sander' });
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const avatarUpload = await p1.putRaw(
      '/api/profile/avatar',
      'image/png',
      pngBytes
    );
    assert.equal(avatarUpload.status, 200);
    const sanderAvatarUrl = avatarUpload.json.avatarUrl;

    // 7. Multi-user rating average + upsert + user-scoped myRating
    const p1Rate = await p1.put(`/api/timetable/slots/${slot1.id}/rating`, {
      rating: 8,
    });
    assert.equal(p1Rate.status, 200);
    assert.equal(p1Rate.json.slotId, slot1.id);
    assert.equal(p1Rate.json.rating, 8);
    assert.equal(p1Rate.json.ratingSummary.average, 8);
    assert.equal(p1Rate.json.ratingSummary.count, 1);
    assert.equal(p1Rate.json.ratingSummary.myRating, 8);
    assert.equal(p1Rate.json.ratingSummary.ratings[0].displayName, 'Gabber Sander');
    assert.equal(p1Rate.json.ratingSummary.ratings[0].avatarUrl, sanderAvatarUrl);

    const p2Rate = await p2.put(`/api/timetable/slots/${slot1.id}/rating`, {
      rating: 9,
    });
    assert.equal(p2Rate.status, 200);
    assert.equal(p2Rate.json.ratingSummary.average, 8.5);
    assert.equal(p2Rate.json.ratingSummary.count, 2);
    assert.equal(p2Rate.json.ratingSummary.myRating, 9);

    // Upsert Sander's rating from 8 -> 10 (count stays 2, avg becomes 9.5)
    const p1Update = await p1.put(`/api/timetable/slots/${slot1.id}/rating`, {
      rating: 10,
    });
    assert.equal(p1Update.status, 200);
    assert.equal(p1Update.json.ratingSummary.average, 9.5);
    assert.equal(p1Update.json.ratingSummary.count, 2);
    assert.equal(p1Update.json.ratingSummary.myRating, 10);

    // Verify user-scoped myRating in GET /api/state and GET /api/timetable
    const p1State = await p1.get('/api/state');
    assert.equal(p1State.status, 200);
    assert.equal(p1State.json.setRatings[slot1.id].average, 9.5);
    assert.equal(p1State.json.setRatings[slot1.id].myRating, 10);

    const p2State = await p2.get('/api/state');
    assert.equal(p2State.json.setRatings[slot1.id].average, 9.5);
    assert.equal(p2State.json.setRatings[slot1.id].myRating, 9);

    const p2Timetable = await p2.get('/api/timetable');
    const p2TtSlot1 = p2Timetable.json.slots.find((s) => s.id === slot1.id);
    assert.equal(p2TtSlot1.ratingSummary.average, 9.5);
    assert.equal(p2TtSlot1.ratingSummary.myRating, 9);
    assert.equal(p2Timetable.json.setRatings[slot1.id].myRating, 9);

    // 8. DELETE removes only current user's rating and recalculates average
    const p1Delete = await p1.del(`/api/timetable/slots/${slot1.id}/rating`);
    assert.equal(p1Delete.status, 200);
    assert.equal(p1Delete.json.ok, true);
    assert.equal(p1Delete.json.ratingSummary.average, 9);
    assert.equal(p1Delete.json.ratingSummary.count, 1);
    assert.equal(p1Delete.json.ratingSummary.myRating, null);
    assert.equal(p1Delete.json.ratingSummary.ratings[0].userId, lotteId);

    // Idempotent second delete succeeds without affecting Lotte
    const p1DeleteAgain = await p1.del(`/api/timetable/slots/${slot1.id}/rating`);
    assert.equal(p1DeleteAgain.status, 200);
    assert.equal(p1DeleteAgain.json.ratingSummary.count, 1);

    // 9. Admin universal partyTimeOverrideMin = 660 unlocks all 14 sets (including ??? and DROKZ)
    const overrideRes = await admin.put('/api/admin/settings', {
      partyTimeOverrideMin: 660,
    });
    assert.equal(overrideRes.status, 200);

    const rateShow = await p1.put(`/api/timetable/slots/${showSlot.id}/rating`, {
      rating: 10,
    });
    assert.equal(rateShow.status, 200);
    assert.equal(rateShow.json.ratingSummary.average, 10);

    const rateDrokz = await p1.put(`/api/timetable/slots/${drokzSlot.id}/rating`, {
      rating: 7,
    });
    assert.equal(rateDrokz.status, 200);
    assert.equal(rateDrokz.json.ratingSummary.average, 7);

    // Clearing override at real post-party time (07:00 CET = 06:00 UTC on 2026-12-12) keeps all 14 sets ratable
    currentNowMs = Date.parse('2026-12-12T06:00:00.000Z');
    await admin.put('/api/admin/settings', { partyTimeOverrideMin: null });

    const rateDrokzP2 = await p2.put(`/api/timetable/slots/${drokzSlot.id}/rating`, {
      rating: 9,
    });
    assert.equal(rateDrokzP2.status, 200);
    assert.equal(rateDrokzP2.json.ratingSummary.average, 8);
    assert.equal(rateDrokzP2.json.ratingSummary.count, 2);

    // 10. Deleting user cascades their ratings and updates averages cleanly
    const delSander = await admin.del(`/api/admin/users/${sanderId}`);
    assert.equal(delSander.status, 200);

    const afterCascade = await p2.get('/api/state');
    assert.equal(afterCascade.json.setRatings[drokzSlot.id].average, 9);
    assert.equal(afterCascade.json.setRatings[drokzSlot.id].count, 1);
    assert.deepEqual(afterCascade.json.setRatings[showSlot.id], {
      average: null,
      count: 0,
      myRating: null,
      ratings: [],
    });
  } finally {
    await srv.stop();
  }
});
