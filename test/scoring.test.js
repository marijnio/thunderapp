import assert from 'node:assert/strict';
import test from 'node:test';
import { BASE_TRACK_POINTS, calculateTrackPoints } from '../src/scoring.js';

test('calculateTrackPoints implements Split-Pot formula round(100 / k) with minimum 1', () => {
  assert.equal(BASE_TRACK_POINTS, 100);

  const expected = {
    1: 100,
    2: 50,
    3: 33,
    4: 25,
    5: 20,
    6: 17,
    7: 14,
    8: 13,
    9: 11,
    10: 10,
    11: 9,
    12: 8,
    100: 1,
    200: 1,
  };

  for (const [k, pts] of Object.entries(expected)) {
    assert.equal(
      calculateTrackPoints(Number(k)),
      pts,
      `Expected k=${k} to award ${pts} pts`
    );
  }
});

test('calculateTrackPoints clamps invalid, zero, negative, and fractional inputs safely', () => {
  assert.equal(calculateTrackPoints(0), 100);
  assert.equal(calculateTrackPoints(-5), 100);
  assert.equal(calculateTrackPoints(null), 100);
  assert.equal(calculateTrackPoints(undefined), 100);
  assert.equal(calculateTrackPoints(NaN), 100);
  assert.equal(calculateTrackPoints('invalid'), 100);
  assert.equal(calculateTrackPoints(2.9), 50);
  assert.equal(calculateTrackPoints('3'), 33);
});
