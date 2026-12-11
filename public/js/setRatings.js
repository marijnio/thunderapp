import { isSlotDone } from './partyTime.js';

export const MIN_SET_RATING = 1;
export const MAX_SET_RATING = 10;

const RATING_LABELS = {
  10: 'LEGENDARY',
  9: 'INSANE',
  8: 'BANGER',
  7: 'SOLID',
  6: 'GOOD',
  5: 'DECENT',
  4: 'MID',
  3: 'ROUGH',
  2: 'WEAK',
  1: 'SKIP',
};

export function getEmptyRatingSummary() {
  return {
    average: null,
    count: 0,
    myRating: null,
    ratings: [],
  };
}

export function getSlotRatingSummary(slot, setRatingsMap) {
  const slotId = slot?.id;
  if (setRatingsMap && slotId !== undefined && slotId !== null) {
    const mapped = setRatingsMap[slotId] ?? setRatingsMap[String(slotId)];
    if (mapped && typeof mapped === 'object') {
      return {
        average: mapped.average ?? null,
        count: Number(mapped.count) || 0,
        myRating: mapped.myRating ?? null,
        ratings: Array.isArray(mapped.ratings) ? mapped.ratings : [],
      };
    }
  }
  if (slot?.ratingSummary && typeof slot.ratingSummary === 'object') {
    return {
      average: slot.ratingSummary.average ?? null,
      count: Number(slot.ratingSummary.count) || 0,
      myRating: slot.ratingSummary.myRating ?? null,
      ratings: Array.isArray(slot.ratingSummary.ratings)
        ? slot.ratingSummary.ratings
        : [],
    };
  }
  return getEmptyRatingSummary();
}

export function formatRatingAverage(average) {
  if (average === null || average === undefined || average === '') {
    return '--';
  }
  const num = Number(average);
  if (!Number.isFinite(num)) {
    return '--';
  }
  const rounded = Math.round(num * 10) / 10;
  return rounded === 10 ? '10' : rounded.toFixed(1);
}

export function getRatingLabel(rating) {
  const num = Number(rating);
  if (!Number.isInteger(num)) return '';
  return RATING_LABELS[num] || '';
}

export function buildFinishedSetRankings(
  slots,
  partyTime,
  setRatingsMap,
  sortMode = 'top'
) {
  if (!Array.isArray(slots) || slots.length === 0) return [];

  const doneItems = slots
    .filter((slot) => isSlotDone(slot, partyTime))
    .map((slot) => ({
      slot,
      ratingSummary: getSlotRatingSummary(slot, setRatingsMap),
      rank: null,
    }));

  if (doneItems.length === 0) return [];

  const rated = doneItems
    .filter(
      (item) =>
        item.ratingSummary.count > 0 &&
        item.ratingSummary.average !== null &&
        Number.isFinite(Number(item.ratingSummary.average))
    )
    .sort(
      (a, b) =>
        Number(b.ratingSummary.average) - Number(a.ratingSummary.average) ||
        b.ratingSummary.count - a.ratingSummary.count ||
        a.slot.startOffsetMin - b.slot.startOffsetMin ||
        a.slot.sortOrder - b.slot.sortOrder
    );

  let currentRank = 0;
  let lastAvg = null;
  rated.forEach((item, index) => {
    const avg = Number(item.ratingSummary.average);
    if (avg !== lastAvg) {
      currentRank = index + 1;
      lastAvg = avg;
    }
    item.rank = currentRank;
  });

  if (sortMode === 'order') {
    return [...doneItems].sort(
      (a, b) =>
        a.slot.startOffsetMin - b.slot.startOffsetMin ||
        a.slot.sortOrder - b.slot.sortOrder
    );
  }

  const unrated = doneItems
    .filter((item) => item.rank === null)
    .sort(
      (a, b) =>
        b.slot.endOffsetMin - a.slot.endOffsetMin ||
        b.slot.sortOrder - a.slot.sortOrder
    );

  return [...rated, ...unrated];
}

export function getUnratedDoneSlots(slots, partyTime, setRatingsMap) {
  if (!Array.isArray(slots) || slots.length === 0) return [];
  return slots
    .filter((slot) => {
      if (!isSlotDone(slot, partyTime)) return false;
      const summary = getSlotRatingSummary(slot, setRatingsMap);
      return summary.myRating === null || summary.myRating === undefined;
    })
    .sort(
      (a, b) =>
        b.endOffsetMin - a.endOffsetMin || b.sortOrder - a.sortOrder
    );
}
