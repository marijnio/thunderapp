import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../src/server.js';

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

test('full game flow: 15-track draft, shared picks, lock, idempotent played, polling, timetable, recap, and admin overrides', async () => {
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

    // Sander adds 15 tracks (15th succeeds, 16th fails)
    const sharedCreate = await p1.post('/api/tracks', {
      artist: 'Panic',
      title: 'Cold As Ice',
      listenUrl: 'https://open.spotify.com/track/cold',
    });
    assert.equal(sharedCreate.status, 201);
    const sanderSharedTrackId = sharedCreate.json.track.id;

    // Duplicate same track for Sander rejected (409)
    const dupP1 = await p1.post('/api/tracks', {
      artist: 'PANIC!',
      title: 'Cold as Ice',
    });
    assert.equal(dupP1.status, 409);

    for (let i = 2; i <= 15; i++) {
      const r = await p1.post('/api/tracks', {
        artist: `Artist ${i}`,
        title: `Track ${i}`,
      });
      assert.equal(r.status, 201);
    }

    const overLimit = await p1.post('/api/tracks', {
      artist: 'Extra',
      title: 'Too Many',
    });
    assert.equal(overLimit.status, 400);

    // Lotte picks the same track ("Panic" / "Cold As Ice") plus one unplayed Promo track
    const p2Shared = await p2.post('/api/tracks', {
      artist: 'panic',
      title: 'Cold As Ice!',
    });
    assert.equal(p2Shared.status, 201);
    assert.equal(p2Shared.json.track.pickedByCount, 2);
    assert.deepEqual(p2Shared.json.track.pickedByUsers.sort(), ['Lotte', 'Sander']);

    const p2Promo = await p2.post('/api/tracks', {
      artist: 'Promo',
      title: 'Phreak Ya Speaka',
    });
    assert.equal(p2Promo.status, 201);

    // Edit & Delete works while unlocked
    const p2Temp = await p2.post('/api/tracks', {
      artist: 'Temp',
      title: 'To Delete',
    });
    assert.equal(p2Temp.status, 201);
    const p2Edit = await p2.put(`/api/tracks/${p2Temp.json.track.id}`, {
      artist: 'Temp2',
      title: 'Updated',
    });
    assert.equal(p2Edit.status, 200);
    assert.equal(p2Edit.json.track.artist, 'Temp2');
    const p2Del = await p2.del(`/api/tracks/${p2Temp.json.track.id}`);
    assert.equal(p2Del.status, 200);

    // Initial poll state for Lotte captures latestEventId = 0
    const initialLotteState = await p2.get('/api/state');
    assert.equal(initialLotteState.status, 200);
    const sinceId = initialLotteState.json.latestEventId;

    // Admin locks draft
    const lockRes = await admin.put('/api/admin/settings', {
      draftLocked: true,
    });
    assert.equal(lockRes.status, 200);
    assert.equal(lockRes.json.draftLocked, true);

    // Player edits are now blocked (403)
    const blockedEdit = await p2.put(`/api/tracks/${p2Promo.json.track.id}`, {
      artist: 'Promo',
      title: 'Changed',
    });
    assert.equal(blockedEdit.status, 403);
    const blockedAdd = await p2.post('/api/tracks', {
      artist: 'Drokz',
      title: 'Blocked',
    });
    assert.equal(blockedAdd.status, 403);

    // Sander marks shared track PLAYED with offline clientEventId twice (idempotent)
    const eventUuid = 'evt-1234-5678';
    const play1 = await p1.post(`/api/tracks/${sanderSharedTrackId}/played`, {
      clientEventId: eventUuid,
      playedAt: '2026-12-11T21:30:00.000Z',
    });
    assert.equal(play1.status, 200);
    assert.equal(play1.json.alreadyPlayed, false);
    assert.equal(play1.json.track.played, true);

    const playRetry = await p1.post(`/api/tracks/${sanderSharedTrackId}/played`, {
      clientEventId: eventUuid,
      playedAt: '2026-12-11T21:30:00.000Z',
    });
    assert.equal(playRetry.status, 200);
    assert.equal(playRetry.json.alreadyPlayed, true);

    // Polling: Sander should NOT receive own banner event; Lotte SHOULD receive exactly 1 banner event!
    const sanderPoll = await p1.get(`/api/state?since=${sinceId}`);
    assert.equal(sanderPoll.json.newEvents.length, 0);

    const lottePoll = await p2.get(`/api/state?since=${sinceId}`);
    assert.equal(lottePoll.json.newEvents.length, 1);
    assert.equal(lottePoll.json.newEvents[0].username, 'Sander');
    assert.equal(lottePoll.json.newEvents[0].title, 'Cold As Ice');

    // Inspect Sander's tracks via player inspection endpoint
    const inspectSander = await p2.get(`/api/players/${createP1.json.user.id}/tracks`);
    assert.equal(inspectSander.status, 200);
    assert.equal(inspectSander.json.player.score, 1);
    assert.equal(inspectSander.json.tracks.length, 15);

    // Timetable returns 14 ORDER slots (including 02:00-02:30 Thunderdome Show) with matched group picks
    const tt = await p2.get('/api/timetable');
    assert.equal(tt.status, 200);
    assert.equal(tt.json.slots.length, 14);
    const panicSlot = tt.json.slots.find((s) =>
      s.artist.includes('PANIC VS. THE DARKRAVER')
    );
    assert.ok(panicSlot);
    assert.equal(panicSlot.matchingPicks.length, 1);
    assert.equal(panicSlot.matchingPicks[0].title, 'Cold As Ice');
    assert.equal(panicSlot.matchingPicks[0].playedCount, 1);

    const promoSlot = tt.json.slots.find((s) => s.artist === 'PROMO');
    assert.ok(promoSlot);
    assert.equal(promoSlot.startOffsetMin, 245);
    assert.equal(promoSlot.matchingPicks.length, 1);

    const showSlot = tt.json.slots.find((s) => s.artist === 'THUNDERDOME SHOW');
    assert.ok(showSlot);
    assert.equal(showSlot.startTime, '02:00');
    assert.equal(showSlot.endTime, '02:30');
    assert.equal(showSlot.startOffsetMin, 360);
    assert.equal(showSlot.endOffsetMin, 390);
    assert.equal(showSlot.isShow, true);
    assert.equal(showSlot.matchingPicks.length, 0);

    // Recap: Sander is sole winner with 1, Promo track is in Unplayed Tracks
    const recap = await p2.get('/api/recap');
    assert.equal(recap.status, 200);
    assert.equal(recap.json.winners.length, 1);
    assert.equal(recap.json.winners[0].username, 'Sander');
    assert.equal(recap.json.topScore, 1);
    assert.ok(
      recap.json.unplayedTracks.some(
        (u) => u.artist === 'Promo' && u.title === 'Phreak Ya Speaka'
      )
    );
    assert.match(recap.json.shareText, /THUNDERAPP — NIGHT RECAP/);
    assert.match(recap.json.shareText, /WINNER: Sander \(1\/15\)/);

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
