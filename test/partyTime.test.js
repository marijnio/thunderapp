import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatOffsetToClock as formatClientClock,
  getSlotStatus as getClientSlotStatus,
  isSlotDone as isClientSlotDone,
  resolvePartyTime as resolveClientPartyTime,
} from '../public/js/partyTime.js';
import {
  formatOffsetToClock as formatServerClock,
  getSlotStatus as getServerSlotStatus,
  isSlotDone as isServerSlotDone,
  resolvePartyTime as resolveServerPartyTime,
} from '../src/partyTime.js';
import { FRIDAY_ORDER_SLOTS } from '../src/seed.js';

const SLOTS = FRIDAY_ORDER_SLOTS.map((s, idx) => ({
  id: idx + 1,
  ...s,
}));

function assertSameResolution(args, expected) {
  const serverRes = resolveServerPartyTime(args);
  const clientRes = resolveClientPartyTime(args);
  assert.deepEqual(serverRes, clientRes);
  for (const [k, v] of Object.entries(expected)) {
    assert.deepEqual(serverRes[k], v, `Mismatch on ${k}`);
  }
}

test('formatOffsetToClock clamps and maps 0..660 to 20:00..07:00', () => {
  assert.equal(formatServerClock(0), '20:00');
  assert.equal(formatClientClock(0), '20:00');
  assert.equal(formatServerClock(240), '00:00');
  assert.equal(formatClientClock(240), '00:00');
  assert.equal(formatServerClock(375), '02:15');
  assert.equal(formatClientClock(375), '02:15');
  assert.equal(formatServerClock(660), '07:00');
  assert.equal(formatClientClock(660), '07:00');
  assert.equal(formatServerClock(-10), '20:00');
  assert.equal(formatServerClock(999), '07:00');
});

test('resolvePartyTime handles real event clock, timezone conversion, gaps, mystery show, pre/post event, and missing date', () => {
  const base = {
    eventDate: '2026-12-11',
    eventTimezone: 'Europe/Amsterdam', // CET = UTC+1 in December
    partyTimeOverrideMin: null,
    slots: SLOTS,
  };

  // Before doors open: 2026-12-11 19:59 CET = 18:59 UTC
  assertSameResolution(
    { ...base, nowMs: Date.parse('2026-12-11T18:59:00.000Z') },
    {
      mode: 'before',
      isOverride: false,
      offsetMin: null,
      clock: '19:59',
      artistName: 'PRE-PARTY',
      slotId: null,
      isShow: false,
    }
  );

  // Exact start 20:00 CET = 19:00 UTC -> PUBLIC DOMAIN
  assertSameResolution(
    { ...base, nowMs: Date.parse('2026-12-11T19:00:00.000Z') },
    {
      mode: 'live',
      isOverride: false,
      offsetMin: 0,
      clock: '20:00',
      artistName: 'PUBLIC DOMAIN',
      slotId: 1,
      slotStartTime: '20:00',
      slotEndTime: '21:00',
      isShow: false,
    }
  );

  // Mid-night 22:45 CET = 21:45 UTC -> MARC ACARDIPANE [LIVE]
  assertSameResolution(
    { ...base, nowMs: Date.parse('2026-12-11T21:45:00.000Z') },
    {
      mode: 'live',
      isOverride: false,
      offsetMin: 165,
      clock: '22:45',
      artistName: 'MARC ACARDIPANE [LIVE]',
      slotId: 3,
      isShow: false,
    }
  );

  // 00:02 CET on 2026-12-12 = 23:02 UTC on 2026-12-11 -> CHANGEOVER gap
  assertSameResolution(
    { ...base, nowMs: Date.parse('2026-12-11T23:02:00.000Z') },
    {
      mode: 'live',
      isOverride: false,
      offsetMin: 242,
      clock: '00:02',
      artistName: 'CHANGEOVER',
      slotId: null,
      isShow: false,
    }
  );

  // 02:15 CET on 2026-12-12 = 01:15 UTC on 2026-12-12 -> ??? mystery show
  assertSameResolution(
    { ...base, nowMs: Date.parse('2026-12-12T01:15:00.000Z') },
    {
      mode: 'live',
      isOverride: false,
      offsetMin: 375,
      clock: '02:15',
      artistName: '???',
      slotId: 8,
      slotStartTime: '02:00',
      slotEndTime: '02:30',
      isShow: true,
    }
  );

  // 06:59 CET -> DROKZ [GABBER SET]
  assertSameResolution(
    { ...base, nowMs: Date.parse('2026-12-12T05:59:00.000Z') },
    {
      mode: 'live',
      isOverride: false,
      offsetMin: 659,
      clock: '06:59',
      artistName: 'DROKZ [GABBER SET]',
      slotId: 14,
      isShow: false,
    }
  );

  // 07:00 CET -> AFTERPARTY
  assertSameResolution(
    { ...base, nowMs: Date.parse('2026-12-12T06:00:00.000Z') },
    {
      mode: 'after',
      isOverride: false,
      offsetMin: 660,
      clock: '07:00',
      artistName: 'AFTERPARTY',
      slotId: null,
      isShow: false,
    }
  );

  // Empty eventDate -> OFF-SCHEDULE
  assertSameResolution(
    {
      eventDate: '',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: null,
      nowMs: Date.parse('2026-12-11T21:45:00.000Z'),
      slots: SLOTS,
    },
    {
      mode: 'unknown',
      isOverride: false,
      offsetMin: null,
      clock: '22:45',
      artistName: 'OFF-SCHEDULE',
      slotId: null,
    }
  );
});

test('resolvePartyTime applies universal partyTimeOverrideMin including 0, changeover, mystery show, 660, and null fallback', () => {
  const base = {
    eventDate: '2026-12-11',
    eventTimezone: 'Europe/Amsterdam',
    nowMs: Date.parse('2026-12-09T12:00:00.000Z'),
    slots: SLOTS,
  };

  // 0 (falsy boundary!) -> 20:00 PUBLIC DOMAIN
  assertSameResolution(
    { ...base, partyTimeOverrideMin: 0 },
    {
      mode: 'live',
      isOverride: true,
      offsetMin: 0,
      clock: '20:00',
      artistName: 'PUBLIC DOMAIN',
      slotId: 1,
      isShow: false,
    }
  );

  // 240 -> 00:00 CHANGEOVER
  assertSameResolution(
    { ...base, partyTimeOverrideMin: 240 },
    {
      mode: 'live',
      isOverride: true,
      offsetMin: 240,
      clock: '00:00',
      artistName: 'CHANGEOVER',
      slotId: null,
      isShow: false,
    }
  );

  // 375 -> 02:15 ??? (Show)
  assertSameResolution(
    { ...base, partyTimeOverrideMin: 375 },
    {
      mode: 'live',
      isOverride: true,
      offsetMin: 375,
      clock: '02:15',
      artistName: '???',
      slotId: 8,
      isShow: true,
    }
  );

  // 660 -> 07:00 AFTERPARTY
  assertSameResolution(
    { ...base, partyTimeOverrideMin: 660 },
    {
      mode: 'after',
      isOverride: true,
      offsetMin: 660,
      clock: '07:00',
      artistName: 'AFTERPARTY',
      slotId: null,
      isShow: false,
    }
  );

  // null -> falls back to real time (PRE-PARTY on 2026-12-09)
  assertSameResolution(
    { ...base, partyTimeOverrideMin: null },
    {
      mode: 'before',
      isOverride: false,
      offsetMin: null,
      clock: '13:00',
      artistName: 'PRE-PARTY',
      slotId: null,
    }
  );
});

test('getSlotStatus and isSlotDone agree across pre-party, boundaries, gaps, after-party, unknown date, and override', () => {
  const assertSameStatus = (slot, partyTime, expectedStatus) => {
    const serverStatus = getServerSlotStatus(slot, partyTime);
    const clientStatus = getClientSlotStatus(slot, partyTime);
    assert.equal(serverStatus, expectedStatus);
    assert.equal(clientStatus, expectedStatus);
    assert.equal(isServerSlotDone(slot, partyTime), expectedStatus === 'done');
    assert.equal(isClientSlotDone(slot, partyTime), expectedStatus === 'done');
  };

  const base = {
    eventDate: '2026-12-11',
    eventTimezone: 'Europe/Amsterdam',
    partyTimeOverrideMin: null,
    slots: SLOTS,
  };

  const slot1 = SLOTS[0]; // PUBLIC DOMAIN 20:00-21:00 (0..60)
  const slot2 = SLOTS[1]; // PANIC VS. THE DARKRAVER 21:00-22:30 (60..150)
  const slot5 = SLOTS[4]; // PROMO 00:05-01:00 (245..300)
  const slot14 = SLOTS[13]; // DROKZ [GABBER SET] 06:30-07:00 (630..660)

  // Pre-party
  const preParty = resolveServerPartyTime({
    ...base,
    nowMs: Date.parse('2026-12-11T18:59:00.000Z'), // 19:59 CET
  });
  assertSameStatus(slot1, preParty, 'upcoming');
  assertSameStatus(slot14, preParty, 'upcoming');

  // Unknown eventDate
  const unknown = resolveServerPartyTime({
    ...base,
    eventDate: '',
    nowMs: Date.parse('2026-12-11T21:00:00.000Z'),
  });
  assertSameStatus(slot1, unknown, 'upcoming');

  // Exact boundary 21:00 CET (offsetMin 60): slot1 done, slot2 live, slot5 upcoming
  const at2100 = resolveServerPartyTime({
    ...base,
    nowMs: Date.parse('2026-12-11T20:00:00.000Z'), // 21:00 CET
  });
  assertSameStatus(slot1, at2100, 'done');
  assertSameStatus(slot2, at2100, 'live');
  assertSameStatus(slot5, at2100, 'upcoming');

  // Changeover gap 00:02 CET (offsetMin 242): slots 1..4 done, slot 5 upcoming
  const gap = resolveServerPartyTime({
    ...base,
    nowMs: Date.parse('2026-12-11T23:02:00.000Z'),
  });
  assertSameStatus(slot2, gap, 'done');
  assertSameStatus(slot5, gap, 'upcoming');

  // Real post-party 07:00 CET: all slots including DROKZ (630..660) are done
  const afterReal = resolveServerPartyTime({
    ...base,
    nowMs: Date.parse('2026-12-12T06:00:00.000Z'),
  });
  for (const s of SLOTS) {
    assertSameStatus(s, afterReal, 'done');
  }

  // Override 660 (07:00): all slots are done; override 0 (20:00): slot1 live, rest upcoming
  const overrideEnd = resolveServerPartyTime({
    ...base,
    nowMs: Date.parse('2026-12-09T12:00:00.000Z'),
    partyTimeOverrideMin: 660,
  });
  for (const s of SLOTS) {
    assertSameStatus(s, overrideEnd, 'done');
  }

  const overrideStart = resolveServerPartyTime({
    ...base,
    nowMs: Date.parse('2026-12-09T12:00:00.000Z'),
    partyTimeOverrideMin: 0,
  });
  assertSameStatus(slot1, overrideStart, 'live');
  assertSameStatus(slot2, overrideStart, 'upcoming');
});
