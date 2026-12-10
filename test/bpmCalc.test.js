import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBpmStats,
  createTapSession,
  MAX_TAP_WINDOW,
  recordTap,
  TAP_RESET_GAP_MS,
} from '../public/js/bpmCalc.js';

function simulateTaps(timestamps) {
  let session = createTapSession();
  for (const ts of timestamps) {
    session = recordTap(session, ts).session;
  }
  return session;
}

test('computeBpmStats handles steady tempos across hardcore BPM range and 4-tap log threshold', () => {
  assert.deepEqual(computeBpmStats(createTapSession()), {
    tapCount: 0,
    bpm: null,
    rawBpm: null,
    inRange: false,
    readyToLog: false,
    stability: 'idle',
  });

  // 180 BPM = 333.333ms per beat
  const step180 = 60000 / 180;
  let session = createTapSession();

  session = recordTap(session, 1000).session;
  assert.equal(computeBpmStats(session).stability, 'starting');
  assert.equal(computeBpmStats(session).readyToLog, false);

  session = recordTap(session, 1000 + step180).session;
  let stats = computeBpmStats(session);
  assert.equal(stats.bpm, 180);
  assert.equal(stats.stability, 'measuring');
  assert.equal(stats.readyToLog, false);

  session = recordTap(session, 1000 + step180 * 2).session;
  stats = computeBpmStats(session);
  assert.equal(stats.tapCount, 3);
  assert.equal(stats.bpm, 180);
  assert.equal(stats.readyToLog, false);

  session = recordTap(session, 1000 + step180 * 3).session;
  stats = computeBpmStats(session);
  assert.equal(stats.tapCount, 4);
  assert.equal(stats.bpm, 180);
  assert.equal(stats.stability, 'ready');
  assert.equal(stats.readyToLog, true);

  for (let i = 4; i < 8; i++) {
    session = recordTap(session, 1000 + step180 * i).session;
  }
  stats = computeBpmStats(session);
  assert.equal(stats.tapCount, 8);
  assert.equal(stats.bpm, 180);
  assert.equal(stats.stability, 'locked');
  assert.equal(stats.readyToLog, true);

  // 140, 220, 260 BPM
  for (const targetBpm of [140, 220, 260]) {
    const dt = 60000 / targetBpm;
    const s = simulateTaps([0, dt, dt * 2, dt * 3, dt * 4]);
    const st = computeBpmStats(s);
    assert.equal(st.bpm, targetBpm);
    assert.equal(st.readyToLog, true);
  }
});

test('computeBpmStats filters single missed beat outlier cleanly', () => {
  // 200 BPM = 300ms per beat, with one missed beat (600ms gap) among 6 taps
  const session = simulateTaps([0, 300, 600, 900, 1500, 1800, 2100]);
  const stats = computeBpmStats(session);
  assert.equal(stats.bpm, 200);
  assert.equal(stats.readyToLog, true);
});

test('recordTap ignores micro-bounce (<100ms), resets after >2.5s pause, and rejects out-of-range BPM', () => {
  let session = createTapSession();
  const step200 = 300;
  session = recordTap(session, 1000).session;

  // Bounce at +50ms is ignored
  const bounce = recordTap(session, 1050);
  assert.equal(bounce.ignored, true);
  assert.equal(bounce.session.totalTaps, 1);

  session = recordTap(session, 1300).session;
  session = recordTap(session, 1600).session;
  session = recordTap(session, 1900).session;
  assert.equal(computeBpmStats(session).bpm, 200);
  assert.equal(computeBpmStats(session).readyToLog, true);

  // Previous stats stay available before next tap; next tap after >2.5s starts a fresh session
  const paused = recordTap(session, 1900 + TAP_RESET_GAP_MS + 100);
  assert.equal(paused.restarted, true);
  assert.equal(paused.ignored, false);
  assert.equal(paused.session.totalTaps, 1);
  assert.equal(computeBpmStats(paused.session).bpm, null);

  // Out-of-range (<40 BPM = >1500ms interval; >400 BPM = <150ms interval)
  const tooSlow = simulateTaps([0, 2000, 4000, 6000]);
  const slowStats = computeBpmStats(tooSlow);
  assert.equal(slowStats.bpm, 30);
  assert.equal(slowStats.inRange, false);
  assert.equal(slowStats.readyToLog, false);
  assert.equal(slowStats.stability, 'out_of_range');

  const tooFast = simulateTaps([0, 120, 240, 360]);
  const fastStats = computeBpmStats(tooFast);
  assert.equal(fastStats.bpm, 500);
  assert.equal(fastStats.inRange, false);
  assert.equal(fastStats.readyToLog, false);
  assert.equal(fastStats.stability, 'out_of_range');
});

test('sliding window tracks recent tempo shifts after MAX_TAP_WINDOW', () => {
  let session = createTapSession();
  let t = 0;
  // Start with 10 taps at 150 BPM (400ms)
  for (let i = 0; i < 10; i++) {
    session = recordTap(session, t).session;
    t += 400;
  }
  assert.equal(computeBpmStats(session).bpm, 150);

  // Shift to 200 BPM (300ms) for MAX_TAP_WINDOW taps
  for (let i = 0; i < MAX_TAP_WINDOW; i++) {
    session = recordTap(session, t).session;
    t += 300;
  }
  const stats = computeBpmStats(session);
  assert.equal(stats.tapCount, 10 + MAX_TAP_WINDOW);
  assert.equal(stats.bpm, 200);
});
