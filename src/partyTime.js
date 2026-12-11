export const PARTY_TOTAL_MINUTES = 660;

export function formatOffsetToClock(offsetMin) {
  const clamped = Math.max(0, Math.min(PARTY_TOTAL_MINUTES, Math.round(offsetMin)));
  const totalMinutesFromMidnight = (20 * 60 + clamped) % (24 * 60);
  const hh = String(Math.floor(totalMinutesFromMidnight / 60)).padStart(2, '0');
  const mm = String(totalMinutesFromMidnight % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getZonedParts(dateMs, timeZone = 'Europe/Amsterdam') {
  const dt = new Date(dateMs);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);

    const map = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const hour = Number(map.hour === '24' ? '0' : map.hour);
    const minute = Number(map.minute);
    const dateStr = `${map.year}-${map.month}-${map.day}`;
    return { dateStr, hour, minute };
  } catch {
    return {
      dateStr: dt.toISOString().slice(0, 10),
      hour: dt.getUTCHours(),
      minute: dt.getUTCMinutes(),
    };
  }
}

export function addDaysYmd(ymd, deltaDays) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isShowSlot(slot) {
  return Boolean(
    slot &&
      (slot.artist === '???' ||
        (slot.startOffsetMin === 360 && slot.endOffsetMin === 390))
  );
}

export function findActiveSlot(slots, offsetMin) {
  if (offsetMin === null || offsetMin === undefined || !Array.isArray(slots)) {
    return null;
  }
  return (
    slots.find(
      (s) => offsetMin >= s.startOffsetMin && offsetMin < s.endOffsetMin
    ) || null
  );
}

export function getSlotStatus(slot, partyTime) {
  if (!slot || !partyTime) return 'upcoming';
  const offsetMin = partyTime.offsetMin;
  if (offsetMin === null || offsetMin === undefined) return 'upcoming';
  if (offsetMin >= slot.endOffsetMin) return 'done';
  if (offsetMin >= slot.startOffsetMin) return 'live';
  return 'upcoming';
}

export function isSlotDone(slot, partyTime) {
  return getSlotStatus(slot, partyTime) === 'done';
}

export function resolvePartyTime({
  eventDate,
  eventTimezone = 'Europe/Amsterdam',
  partyTimeOverrideMin = null,
  nowMs = Date.now(),
  slots = [],
} = {}) {
  let mode = 'unknown';
  let isOverride = false;
  let offsetMin = null;
  let clock = '00:00';
  let currentSlot = null;

  if (
    Number.isInteger(partyTimeOverrideMin) &&
    partyTimeOverrideMin >= 0 &&
    partyTimeOverrideMin <= PARTY_TOTAL_MINUTES
  ) {
    isOverride = true;
    offsetMin = partyTimeOverrideMin;
    clock = formatOffsetToClock(offsetMin);
    mode = offsetMin >= PARTY_TOTAL_MINUTES ? 'after' : 'live';
    currentSlot = mode === 'live' ? findActiveSlot(slots, offsetMin) : null;
  } else {
    const zoned = getZonedParts(nowMs, eventTimezone);
    const realClock = `${String(zoned.hour).padStart(2, '0')}:${String(
      zoned.minute
    ).padStart(2, '0')}`;

    if (!eventDate) {
      mode = 'unknown';
      offsetMin = null;
      clock = realClock;
      currentSlot = null;
    } else {
      const nextDay = addDaysYmd(eventDate, 1);
      if (zoned.dateStr === eventDate) {
        if (zoned.hour >= 20) {
          mode = 'live';
          offsetMin = (zoned.hour - 20) * 60 + zoned.minute;
          clock = formatOffsetToClock(offsetMin);
        } else {
          mode = 'before';
          offsetMin = null;
          clock = realClock;
        }
      } else if (zoned.dateStr === nextDay) {
        const minsAfterMidnight = zoned.hour * 60 + zoned.minute;
        if (minsAfterMidnight < 7 * 60) {
          mode = 'live';
          offsetMin = 240 + minsAfterMidnight;
          clock = formatOffsetToClock(offsetMin);
        } else {
          mode = 'after';
          offsetMin = PARTY_TOTAL_MINUTES;
          clock = realClock;
        }
      } else if (zoned.dateStr < eventDate) {
        mode = 'before';
        offsetMin = null;
        clock = realClock;
      } else {
        mode = 'after';
        offsetMin = PARTY_TOTAL_MINUTES;
        clock = realClock;
      }
      currentSlot = mode === 'live' ? findActiveSlot(slots, offsetMin) : null;
    }
  }

  let artistName;
  let slotId = null;
  let slotStartTime = '';
  let slotEndTime = '';
  let isShow = false;

  if (currentSlot) {
    artistName = currentSlot.artist;
    slotId = currentSlot.id ?? null;
    slotStartTime = currentSlot.startTime || '';
    slotEndTime = currentSlot.endTime || '';
    isShow = isShowSlot(currentSlot);
  } else if (mode === 'live') {
    artistName = 'CHANGEOVER';
  } else if (mode === 'before') {
    artistName = 'PRE-PARTY';
  } else if (mode === 'after') {
    artistName = 'AFTERPARTY';
  } else {
    artistName = 'OFF-SCHEDULE';
  }

  return {
    mode,
    isOverride,
    offsetMin,
    clock,
    currentSlot,
    artistName,
    slotId,
    slotStartTime,
    slotEndTime,
    isShow,
  };
}
