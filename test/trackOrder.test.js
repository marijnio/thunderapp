import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMyTracks } from '../public/js/components/myTracks.js';
import { store } from '../public/js/state.js';
import { sortTracksByAppearance } from '../public/js/utils.js';

function createMockContainer() {
  return {
    innerHTML: '',
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
}

const SLOTS = [
  { id: 1, artist: 'PUBLIC DOMAIN', startTime: '20:00', endTime: '21:00', startOffsetMin: 0, sortOrder: 1 },
  { id: 2, artist: 'PANIC VS. THE DARKRAVER', startTime: '21:00', endTime: '22:30', startOffsetMin: 60, sortOrder: 2 },
  { id: 5, artist: 'PROMO', startTime: '00:05', endTime: '01:00', startOffsetMin: 245, sortOrder: 5 },
  { id: 14, artist: 'DROKZ [GABBER SET]', startTime: '06:30', endTime: '07:00', startOffsetMin: 630, sortOrder: 14 },
];

test('sortTracksByAppearance sorts earliest linked artists first, keeps ties stable, and puts unlinked last', () => {
  const tracks = [
    { id: 10, artist: 'Drokz', title: 'Late', expectedSlotId: 14, expectedSlot: SLOTS[3] },
    { id: 11, artist: 'Unknown', title: 'Unlinked A', expectedSlotId: null, expectedSlot: null },
    { id: 12, artist: 'Promo', title: 'Mid 1', expectedSlotId: 5, expectedSlot: SLOTS[2] },
    { id: 13, artist: 'Public Domain', title: 'Opener', expectedSlotId: 1, expectedSlot: SLOTS[0] },
    { id: 14, artist: 'Promo', title: 'Mid 2', expectedSlotId: 5, expectedSlot: SLOTS[2] },
    { id: 15, artist: 'Unknown 2', title: 'Unlinked B', expectedSlotId: null, expectedSlot: null },
  ];

  const sorted = sortTracksByAppearance(tracks, SLOTS);
  assert.deepEqual(
    sorted.map((t) => t.id),
    [13, 12, 14, 10, 11, 15]
  );
  // Original array is not mutated
  assert.deepEqual(
    tracks.map((t) => t.id),
    [10, 11, 12, 13, 14, 15]
  );
});

test('sortTracksByAppearance falls back to timetableSlots when legacy cached expectedSlot lacks offsets', () => {
  const legacyTracks = [
    { id: 1, expectedSlotId: 14, expectedSlot: { id: 14, artist: 'DROKZ [GABBER SET]', startTime: '06:30', endTime: '07:00' } },
    { id: 2, expectedSlotId: null, expectedSlot: null },
    { id: 3, expectedSlotId: 2, expectedSlot: { id: 2, artist: 'PANIC VS. THE DARKRAVER', startTime: '21:00', endTime: '22:30' } },
  ];

  const sorted = sortTracksByAppearance(legacyTracks, SLOTS);
  assert.deepEqual(
    sorted.map((t) => t.id),
    [3, 1, 2]
  );
});

test('renderMyTracks renders tracks in order of appearance in both Draft and Live modes', (t) => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    querySelectorAll() {
      return [];
    },
  };
  t.after(() => {
    store.reset();
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
  });

  const myTracks = [
    {
      id: 1,
      artist: 'Drokz',
      title: 'Closer Track',
      expectedSlotId: 14,
      expectedSlot: SLOTS[3],
      played: false,
      pickedByCount: 1,
      pickedByUsers: ['Marijn'],
      points: 100,
      spotifyTrackId: '',
      listenUrl: '',
      albumArtUrl: '',
    },
    {
      id: 2,
      artist: 'No Set Artist',
      title: 'Unlinked Track',
      expectedSlotId: null,
      expectedSlot: null,
      played: false,
      pickedByCount: 2,
      pickedByUsers: ['Lotte', 'Marijn'],
      points: 50,
      spotifyTrackId: '',
      listenUrl: '',
      albumArtUrl: '',
    },
    {
      id: 3,
      artist: 'Public Domain',
      title: 'Opening Track',
      expectedSlotId: 1,
      expectedSlot: SLOTS[0],
      played: true,
      pickedByCount: 1,
      pickedByUsers: ['Marijn'],
      points: 100,
      spotifyTrackId: '',
      listenUrl: '',
      albumArtUrl: '',
    },
    {
      id: 4,
      artist: 'Promo',
      title: 'Midnight Track',
      expectedSlotId: 5,
      expectedSlot: SLOTS[2],
      played: false,
      pickedByCount: 1,
      pickedByUsers: ['Marijn'],
      points: 100,
      spotifyTrackId: '',
      listenUrl: '',
      albumArtUrl: '',
    },
  ];

  store.setState({
    user: { id: 1, username: 'marijn', displayName: 'Marijn' },
    draftLocked: false,
    liveMode: true,
    trackMode: 'draft',
    raveFilter: 'all',
    maxTracks: 10,
    timetableSlots: SLOTS,
    myTracks,
  });

  const draftContainer = createMockContainer();
  renderMyTracks(draftContainer, { refreshState: async () => {} });
  const draftOrder = [
    draftContainer.innerHTML.indexOf('Opening Track'),
    draftContainer.innerHTML.indexOf('Midnight Track'),
    draftContainer.innerHTML.indexOf('Closer Track'),
    draftContainer.innerHTML.indexOf('Unlinked Track'),
  ];
  assert.ok(draftOrder.every((idx) => idx !== -1));
  assert.ok(
    draftOrder[0] < draftOrder[1] &&
      draftOrder[1] < draftOrder[2] &&
      draftOrder[2] < draftOrder[3]
  );
  assert.match(draftContainer.innerHTML, /100 PTS · SOLO/);
  assert.match(draftContainer.innerHTML, /50 PTS · 2 PICKS/);
  assert.match(draftContainer.innerHTML, /Shared with Lotte/);
  assert.match(draftContainer.innerHTML, /MAX POTENTIAL: 350 PTS · 3 SOLO · 1 SHARED/);

  // Live mode (ALL) keeps appearance order even when Opening Track is already played
  store.setState({ trackMode: 'rave', raveFilter: 'all' });
  const liveContainer = createMockContainer();
  renderMyTracks(liveContainer, { refreshState: async () => {} });
  const liveOrder = [
    liveContainer.innerHTML.indexOf('Opening Track'),
    liveContainer.innerHTML.indexOf('Midnight Track'),
    liveContainer.innerHTML.indexOf('Closer Track'),
    liveContainer.innerHTML.indexOf('Unlinked Track'),
  ];
  assert.ok(liveOrder.every((idx) => idx !== -1));
  assert.ok(
    liveOrder[0] < liveOrder[1] &&
      liveOrder[1] < liveOrder[2] &&
      liveOrder[2] < liveOrder[3]
  );
  assert.match(liveContainer.innerHTML, /HEARD IT! \+100/);
  assert.match(liveContainer.innerHTML, /100 PTS/);
  assert.match(liveContainer.innerHTML, /1 \/ 4 HEARD · MAX 350 PTS/);

  // Live mode (LEFT) keeps appearance order for unplayed tracks
  store.setState({ trackMode: 'rave', raveFilter: 'left' });
  const leftContainer = createMockContainer();
  renderMyTracks(leftContainer, { refreshState: async () => {} });
  assert.equal(leftContainer.innerHTML.indexOf('Opening Track'), -1);
  const leftOrder = [
    leftContainer.innerHTML.indexOf('Midnight Track'),
    leftContainer.innerHTML.indexOf('Closer Track'),
    leftContainer.innerHTML.indexOf('Unlinked Track'),
  ];
  assert.ok(leftOrder.every((idx) => idx !== -1));
  assert.ok(leftOrder[0] < leftOrder[1] && leftOrder[1] < leftOrder[2]);
});
