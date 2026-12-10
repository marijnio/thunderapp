import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBpm, stopBpm } from '../public/js/components/bpm.js';
import { renderTimetable, stopTimetableClock } from '../public/js/components/timetable.js';
import { store } from '../public/js/state.js';
import { FRIDAY_ORDER_SLOTS } from '../src/seed.js';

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

const SLOTS = FRIDAY_ORDER_SLOTS.map((s, idx) => ({
  id: idx + 1,
  ...s,
  isShow: s.artist === '???',
  matchingPicks: [],
}));

test('renderBpm renders active artist context, tap pad with data-no-ptr, empty log, and populated crew log with permissions', (t) => {
  t.after(() => {
    stopBpm();
    store.reset();
  });

  store.setState({
    activeTab: 'bpm',
    user: { id: 2, username: 'sander', displayName: 'Sander', role: 'player' },
    eventConfig: {
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 375, // 02:15 -> ??? show
    },
    timetableSlots: SLOTS,
    bpmLogs: [],
  });

  const emptyContainer = createMockContainer();
  renderBpm(emptyContainer);

  assert.match(emptyContainer.innerHTML, /BPM METER/);
  assert.match(emptyContainer.innerHTML, /TEST TIME/);
  assert.match(emptyContainer.innerHTML, /02:15/);
  assert.match(emptyContainer.innerHTML, /\?\?\? · MYSTERY SHOW/);
  assert.match(emptyContainer.innerHTML, /id="bpm-tap-btn"[^>]*data-no-ptr/);
  assert.match(emptyContainer.innerHTML, /NO BPM LOGGED YET/);
  assert.match(emptyContainer.innerHTML, /CREW BPM LOG \(0\)/);

  // Now populate logs (one by Sander, one by Lotte) and verify peak strip, SHOW, TEST, and delete button scoping
  store.setState({
    eventConfig: {
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 255, // 00:15 -> PROMO
    },
    bpmLogs: [
      {
        id: 11,
        userId: 3,
        username: 'lotte',
        displayName: 'Lotte',
        avatarUrl: '',
        bpm: 205,
        tapCount: 8,
        slotId: 8,
        artistName: '???',
        slotStartTime: '02:00',
        slotEndTime: '02:30',
        isShow: true,
        partyClock: '02:15',
        partyOffsetMin: 375,
        isSimulatedTime: true,
        createdAt: new Date().toISOString(),
      },
      {
        id: 10,
        userId: 2,
        username: 'sander',
        displayName: 'Sander',
        avatarUrl: '',
        bpm: 182,
        tapCount: 6,
        slotId: 5,
        artistName: 'PROMO',
        slotStartTime: '00:05',
        slotEndTime: '01:00',
        isShow: false,
        partyClock: '00:15',
        partyOffsetMin: 255,
        isSimulatedTime: false,
        createdAt: new Date().toISOString(),
      },
    ],
  });

  const populatedContainer = createMockContainer();
  renderBpm(populatedContainer);

  assert.match(populatedContainer.innerHTML, /PROMO/);
  assert.match(populatedContainer.innerHTML, /00:05 — 01:00 · ORDER/);
  assert.match(populatedContainer.innerHTML, /CREW BPM LOG \(2\)/);
  assert.match(populatedContainer.innerHTML, /PEAK<\/span>\s*<span[^>]*>205 BPM/);
  assert.match(populatedContainer.innerHTML, /Lotte/);
  assert.match(populatedContainer.innerHTML, /Sander/);
  assert.match(populatedContainer.innerHTML, />SHOW</);
  assert.match(populatedContainer.innerHTML, />TEST</);
  assert.match(populatedContainer.innerHTML, />YOU</);
  // Player Sander can delete own log #10 but NOT Lotte's log #11
  assert.match(populatedContainer.innerHTML, /data-delete-bpm="10"/);
  assert.doesNotMatch(populatedContainer.innerHTML, /data-delete-bpm="11"/);

  // Admin can delete any entry
  store.setState({
    user: { id: 1, username: 'admin', displayName: 'BossAdmin', role: 'admin' },
  });
  const adminContainer = createMockContainer();
  renderBpm(adminContainer);
  assert.match(adminContainer.innerHTML, /data-delete-bpm="10"/);
  assert.match(adminContainer.innerHTML, /data-delete-bpm="11"/);
});

test('renderTimetable removes local preview scrubber and reflects universal admin partyTimeOverrideMin', (t) => {
  t.after(() => {
    stopTimetableClock();
    store.reset();
  });

  store.setState({
    activeTab: 'timetable',
    eventConfig: {
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 255, // 00:15 -> PROMO
    },
    timetable: {
      stage: 'ORDER',
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 255,
      totalMinutes: 660,
      slots: SLOTS,
    },
  });

  const container = createMockContainer();
  renderTimetable(container);

  assert.doesNotMatch(container.innerHTML, /preview-time-toggle/);
  assert.doesNotMatch(container.innerHTML, /preview-time-slider/);
  assert.match(container.innerHTML, /TEST TIME 00:15 — LIVE: PROMO/);
  assert.match(container.innerHTML, /Admin party time override active/);
  assert.match(container.innerHTML, /NOW 00:15/);
});
