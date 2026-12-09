import assert from 'node:assert/strict';
import test from 'node:test';
import {
  matchArtistToTimetable,
  normalizeTrackKey,
  stripEditionSuffixes,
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

test('stripEditionSuffixes and normalizeTrackKey strip unambiguous edition tags while preserving remixes and real titles', () => {
  assert.equal(stripEditionSuffixes('Incoming - Radio Edit'), 'Incoming');
  assert.equal(stripEditionSuffixes('Incoming (Original Mix)'), 'Incoming');
  assert.equal(stripEditionSuffixes('Incoming [Extended Mix]'), 'Incoming');
  assert.equal(stripEditionSuffixes('Incoming - Album Version'), 'Incoming');
  assert.equal(stripEditionSuffixes('Incoming (Single Edit)'), 'Incoming');
  assert.equal(stripEditionSuffixes('Incoming - 2024 Remaster'), 'Incoming');
  assert.equal(stripEditionSuffixes('Incoming (Remastered 2021)'), 'Incoming');
  assert.equal(
    stripEditionSuffixes('Incoming - Original Mix (2021 Remastered Version)'),
    'Incoming'
  );

  assert.equal(
    normalizeTrackKey('Angerfist', 'Incoming'),
    normalizeTrackKey('Angerfist', 'Incoming - Radio Edit')
  );
  assert.equal(
    normalizeTrackKey('Angerfist', 'Incoming (Original Mix)'),
    normalizeTrackKey('Angerfist', 'Incoming [Extended Mix]')
  );

  // Remixes, VIP, Live, year edits, featured artists, and standalone titles must remain distinct
  assert.equal(
    stripEditionSuffixes('Incoming (Angerfist Remix)'),
    'Incoming (Angerfist Remix)'
  );
  assert.equal(stripEditionSuffixes('Incoming (VIP)'), 'Incoming (VIP)');
  assert.equal(stripEditionSuffixes('Incoming - Live Edit'), 'Incoming - Live Edit');
  assert.equal(stripEditionSuffixes('Incoming (2024 Edit)'), 'Incoming (2024 Edit)');
  assert.equal(stripEditionSuffixes('Incoming (Feat. MC)'), 'Incoming (Feat. MC)');
  assert.equal(stripEditionSuffixes('Original Mix'), 'Original Mix');
  assert.equal(stripEditionSuffixes('(Original Mix)'), '(Original Mix)');

  assert.notEqual(
    normalizeTrackKey('Angerfist', 'Incoming'),
    normalizeTrackKey('Angerfist', 'Incoming (Partyraiser Remix)')
  );
  assert.notEqual(
    normalizeTrackKey('Angerfist', 'Incoming'),
    normalizeTrackKey('Angerfist', 'Incoming (VIP)')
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
