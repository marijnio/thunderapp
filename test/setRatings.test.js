import assert from 'node:assert/strict';
import test from 'node:test';
import { renderTimetable, stopTimetableClock } from '../public/js/components/timetable.js';
import { resolvePartyTime } from '../public/js/partyTime.js';
import {
  buildFinishedSetRankings,
  formatRatingAverage,
  getRatingLabel,
  getSlotRatingSummary,
  getUnratedDoneSlots,
} from '../public/js/setRatings.js';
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

test('formatRatingAverage and getRatingLabel format numbers and edge cases consistently', () => {
  assert.equal(formatRatingAverage(null), '--');
  assert.equal(formatRatingAverage(undefined), '--');
  assert.equal(formatRatingAverage(''), '--');
  assert.equal(formatRatingAverage(Number.NaN), '--');
  assert.equal(formatRatingAverage(10), '10');
  assert.equal(formatRatingAverage(9.96), '10');
  assert.equal(formatRatingAverage(8), '8.0');
  assert.equal(formatRatingAverage(8.5), '8.5');
  assert.equal(formatRatingAverage(7.34), '7.3');

  assert.equal(getRatingLabel(10), 'LEGENDARY');
  assert.equal(getRatingLabel(9), 'INSANE');
  assert.equal(getRatingLabel(8), 'BANGER');
  assert.equal(getRatingLabel(1), 'SKIP');
  assert.equal(getRatingLabel(0), '');
  assert.equal(getRatingLabel(8.5), '');
  assert.equal(getRatingLabel(null), '');
});

test('buildFinishedSetRankings handles tie ranks, sort modes, and unrated ordering', () => {
  // Party time at 00:15 (offsetMin 255 -> slots 1..4 are done, slot 5 PROMO is live)
  const partyTime = resolvePartyTime({
    eventDate: '2026-12-11',
    eventTimezone: 'Europe/Amsterdam',
    partyTimeOverrideMin: 255,
    slots: SLOTS,
  });

  const setRatings = {
    1: {
      average: 8.5,
      count: 2,
      myRating: 9,
      ratings: [
        { userId: 2, username: 'sander', displayName: 'Sander', rating: 9 },
        { userId: 3, username: 'lotte', displayName: 'Lotte', rating: 8 },
      ],
    },
    2: {
      average: 9.0,
      count: 1,
      myRating: null,
      ratings: [
        { userId: 3, username: 'lotte', displayName: 'Lotte', rating: 9 },
      ],
    },
    3: {
      average: 8.5,
      count: 1,
      myRating: 8,
      ratings: [
        { userId: 2, username: 'sander', displayName: 'Sander', rating: 8 },
      ],
    },
    // Slot 4 (PAINBRINGER VS. PREDATOR, 23:00-00:00) is done and unrated
  };

  const topRankings = buildFinishedSetRankings(SLOTS, partyTime, setRatings, 'top');
  assert.equal(topRankings.length, 4);

  // Rank order: #1 slot 2 (9.0), #2 slot 1 (8.5, 2 votes), #2 slot 3 (8.5, 1 vote), null slot 4 (unrated)
  assert.equal(topRankings[0].slot.id, 2);
  assert.equal(topRankings[0].rank, 1);

  assert.equal(topRankings[1].slot.id, 1);
  assert.equal(topRankings[1].rank, 2);

  assert.equal(topRankings[2].slot.id, 3);
  assert.equal(topRankings[2].rank, 2);

  assert.equal(topRankings[3].slot.id, 4);
  assert.equal(topRankings[3].rank, null);

  // Order sort preserves chronological lineup order and computed ranks
  const orderRankings = buildFinishedSetRankings(SLOTS, partyTime, setRatings, 'order');
  assert.deepEqual(
    orderRankings.map((r) => ({ id: r.slot.id, rank: r.rank })),
    [
      { id: 1, rank: 2 },
      { id: 2, rank: 1 },
      { id: 3, rank: 2 },
      { id: 4, rank: null },
    ]
  );

  // Unrated done slots for current user (slots 2 and 4; most recently finished first!)
  const unrated = getUnratedDoneSlots(SLOTS, partyTime, setRatings);
  assert.deepEqual(
    unrated.map((s) => s.id),
    [4, 2]
  );

  // Fallback to slot.ratingSummary when map lacks entry
  const slotWithSummary = {
    id: 99,
    ratingSummary: { average: 7.5, count: 2, myRating: 7, ratings: [] },
  };
  assert.equal(getSlotRatingSummary(slotWithSummary, {}).average, 7.5);
  assert.equal(getSlotRatingSummary(slotWithSummary, { 99: { average: null, count: 0, myRating: null, ratings: [] } }).count, 0);
});

test('renderTimetable renders timeline quick-rate banner, timeline pills, and Set Ratings tab states', async (t) => {
  t.after(() => {
    stopTimetableClock();
    store.reset();
  });

  // 1. Pre-party Set Ratings view shows empty state before opener finishes
  store.setState({
    activeTab: 'timetable',
    timetableView: 'ratings',
    ratingsSort: 'top',
    user: { id: 2, username: 'sander', displayName: 'Sander', role: 'player' },
    eventConfig: {
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 30, // 20:30 -> PUBLIC DOMAIN live, 0 done
    },
    setRatings: {},
    timetable: {
      stage: 'ORDER',
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 30,
      totalMinutes: 660,
      slots: SLOTS,
    },
  });

  const preRatingsContainer = createMockContainer();
  await renderTimetable(preRatingsContainer);
  assert.match(preRatingsContainer.innerHTML, /NO FINISHED SETS YET/);
  assert.match(preRatingsContainer.innerHTML, /starting after 21:00/);
  assert.match(preRatingsContainer.innerHTML, /LIVE NOW: PUBLIC DOMAIN/);
  assert.match(preRatingsContainer.innerHTML, /FINISHED:.*0\/14/);

  // 2. Mid-party at 22:45 (offsetMin 165 -> slots 1 & 2 done, slot 3 MARC ACARDIPANE live)
  store.setState({
    eventConfig: {
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 165,
    },
    setRatings: {
      1: {
        average: 9.0,
        count: 2,
        myRating: 9,
        ratings: [
          {
            userId: 2,
            username: 'sander',
            displayName: 'Sander',
            avatarUrl: '',
            rating: 9,
          },
          {
            userId: 3,
            username: 'lotte',
            displayName: 'Lotte',
            avatarUrl: '',
            rating: 9,
          },
        ],
      },
      2: {
        average: null,
        count: 0,
        myRating: null,
        ratings: [],
      },
    },
    timetable: {
      stage: 'ORDER',
      eventName: 'Friday Timetable — ORDER',
      eventDate: '2026-12-11',
      eventTimezone: 'Europe/Amsterdam',
      partyTimeOverrideMin: 165,
      totalMinutes: 660,
      slots: SLOTS,
    },
  });

  // Timeline view: segmented toggle, single unrated callout, and slot rating pills
  store.setState({ timetableView: 'timeline' });
  const timelineContainer = createMockContainer();
  await renderTimetable(timelineContainer);
  assert.match(timelineContainer.innerHTML, /SET RATINGS \(2\)/);
  assert.match(
    timelineContainer.innerHTML,
    /<strong>PANIC VS\. THE DARKRAVER<\/strong> FINISHED — RATE THIS SET/
  );
  assert.match(timelineContainer.innerHTML, /id="quick-rate-single-btn"/);
  assert.match(timelineContainer.innerHTML, /★ 9\.0 \(2\) · YOU 9/);
  assert.match(timelineContainer.innerHTML, /★ RATE SET/);

  // Set Ratings view: ranked cards, inline 1–10 star buttons with data-no-ptr, CLEAR button, crew chips, and next unlock note
  store.setState({ timetableView: 'ratings' });
  const ratingsContainer = createMockContainer();
  await renderTimetable(ratingsContainer);
  assert.match(ratingsContainer.innerHTML, /FINISHED:.*2\/14/);
  assert.match(ratingsContainer.innerHTML, /YOUR RATINGS:.*1\/2/);
  assert.match(ratingsContainer.innerHTML, /TOP RATED/);
  assert.match(ratingsContainer.innerHTML, /LINEUP ORDER/);
  assert.match(ratingsContainer.innerHTML, /#1/);
  assert.match(ratingsContainer.innerHTML, /★ 9\.0/);
  assert.match(ratingsContainer.innerHTML, /YOUR RATING:.*9\/10 · INSANE/);
  assert.match(ratingsContainer.innerHTML, /data-clear-rating-slot="1"/);
  assert.match(ratingsContainer.innerHTML, /data-rate-slot="1"[^>]*data-rate-value="10"[^>]*data-no-ptr/);
  assert.match(ratingsContainer.innerHTML, /data-rate-slot="2"[^>]*data-rate-value="1"[^>]*data-no-ptr/);
  assert.match(ratingsContainer.innerHTML, /Lotte/);
  assert.match(ratingsContainer.innerHTML, /9★/);
  assert.match(ratingsContainer.innerHTML, /NEXT TO UNLOCK: MARC ACARDIPANE \[LIVE\] finishes at 23:00/);
  assert.doesNotMatch(ratingsContainer.innerHTML, /data-rating-card-slot="3"/);
});
