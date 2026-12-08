import assert from 'node:assert/strict';
import test from 'node:test';
import {
  matchArtistToTimetable,
  normalizeTrackKey,
  validateListenUrl,
} from '../src/normalize.js';

test('normalizeTrackKey handles casing, accents, punctuation, and feat/& aliases', () => {
  assert.equal(
    normalizeTrackKey('Neophyte', 'Braincracking!'),
    normalizeTrackKey('  neophyte  ', 'Braincracking')
  );
  assert.equal(
    normalizeTrackKey('DJ Promo & Catscan', 'Track (Feat. MC)'),
    normalizeTrackKey('DJ Promo and Catscan', 'Track ft. MC')
  );
  assert.equal(
    normalizeTrackKey('Mëtal Café', 'Hákken'),
    normalizeTrackKey('Metal Cafe', 'Hakken')
  );
});

test('validateListenUrl allows empty or http/https URLs and rejects unsafe schemes', () => {
  assert.equal(validateListenUrl(''), '');
  assert.equal(validateListenUrl('   '), '');
  assert.equal(
    validateListenUrl('https://open.spotify.com/track/123'),
    'https://open.spotify.com/track/123'
  );
  assert.equal(
    validateListenUrl('http://example.com/mix.mp3'),
    'http://example.com/mix.mp3'
  );

  assert.throws(() => validateListenUrl('javascript:alert(1)'));
  assert.throws(() => validateListenUrl('data:text/html,<h1>x</h1>'));
  assert.throws(() => validateListenUrl('ftp://nas.local/track.mp3'));
  assert.throws(() => validateListenUrl('not a url'));
  assert.throws(() =>
    validateListenUrl(`https://example.com/${'a'.repeat(500)}`)
  );
});

test('matchArtistToTimetable handles VS sets, live tags, and avoids false positives', () => {
  assert.equal(
    matchArtistToTimetable('Panic', 'PANIC VS. THE DARKRAVER'),
    true
  );
  assert.equal(
    matchArtistToTimetable('Darkraver', 'PANIC VS. THE DARKRAVER'),
    true
  );
  assert.equal(
    matchArtistToTimetable('The Darkraver', 'PANIC VS. THE DARKRAVER'),
    true
  );
  assert.equal(
    matchArtistToTimetable('Marc Acardipane', 'MARC ACARDIPANE [LIVE]'),
    true
  );
  assert.equal(
    matchArtistToTimetable('Drokz', 'DROKZ [GABBER SET]'),
    true
  );
  assert.equal(
    matchArtistToTimetable('Tha Playah & Evil Activities', 'THA PLAYAH'),
    true
  );
  assert.equal(
    matchArtistToTimetable('Tha Playah, Evil Activities', 'THA PLAYAH'),
    true
  );
  assert.equal(
    matchArtistToTimetable('Panic, The Darkraver', 'PANIC VS. THE DARKRAVER'),
    true
  );
  assert.equal(matchArtistToTimetable('Promo', 'PUBLIC DOMAIN'), false);
  assert.equal(matchArtistToTimetable('Neophyte', 'PROMO'), false);
});
