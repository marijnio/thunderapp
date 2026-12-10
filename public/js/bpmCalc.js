export const MIN_BPM = 40;
export const MAX_BPM = 400;
export const MIN_TAPS_TO_LOG = 4;
export const MAX_TAP_WINDOW = 16;
export const TAP_RESET_GAP_MS = 2500;
export const MIN_TAP_INTERVAL_MS = 100;

export function createTapSession() {
  return {
    windowTaps: [],
    totalTaps: 0,
  };
}

export function recordTap(session, timestampMs) {
  const baseSession = session && Array.isArray(session.windowTaps)
    ? session
    : createTapSession();

  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) {
    return {
      session: baseSession,
      ignored: true,
      restarted: false,
    };
  }

  const prevTaps = baseSession.windowTaps;
  if (prevTaps.length > 0) {
    const dt = timestampMs - prevTaps[prevTaps.length - 1];
    if (dt >= 0 && dt < MIN_TAP_INTERVAL_MS) {
      return {
        session: baseSession,
        ignored: true,
        restarted: false,
      };
    }
    if (dt < 0 || dt > TAP_RESET_GAP_MS) {
      return {
        session: {
          windowTaps: [timestampMs],
          totalTaps: 1,
        },
        ignored: false,
        restarted: true,
      };
    }
  }

  const nextWindow = [...prevTaps, timestampMs].slice(-MAX_TAP_WINDOW);
  return {
    session: {
      windowTaps: nextWindow,
      totalTaps: (baseSession.totalTaps || prevTaps.length) + 1,
    },
    ignored: false,
    restarted: false,
  };
}

function computeMedian(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeBpmStats(session) {
  const taps = Array.isArray(session?.windowTaps) ? session.windowTaps : [];
  const totalTaps =
    typeof session?.totalTaps === 'number' ? session.totalTaps : taps.length;

  if (taps.length === 0) {
    return {
      tapCount: 0,
      bpm: null,
      rawBpm: null,
      inRange: false,
      readyToLog: false,
      stability: 'idle',
    };
  }

  if (taps.length === 1) {
    return {
      tapCount: totalTaps,
      bpm: null,
      rawBpm: null,
      inRange: false,
      readyToLog: false,
      stability: 'starting',
    };
  }

  const intervals = [];
  for (let i = 1; i < taps.length; i++) {
    const dt = taps[i] - taps[i - 1];
    if (dt > 0) {
      intervals.push(dt);
    }
  }

  if (intervals.length === 0) {
    return {
      tapCount: totalTaps,
      bpm: null,
      rawBpm: null,
      inRange: false,
      readyToLog: false,
      stability: 'starting',
    };
  }

  let used = intervals;
  if (intervals.length >= 4) {
    const median = computeMedian(intervals);
    const clean = intervals.filter((dt) => dt >= median * 0.6 && dt <= median * 1.6);
    if (clean.length >= 2) {
      used = clean;
    }
  }

  const avgInterval = used.reduce((sum, dt) => sum + dt, 0) / used.length;
  const rawBpm = 60000 / avgInterval;
  const bpm = Math.round(rawBpm);
  const inRange = bpm >= MIN_BPM && bpm <= MAX_BPM;
  const readyToLog = totalTaps >= MIN_TAPS_TO_LOG && inRange;

  let stability;
  if (!inRange) {
    stability = 'out_of_range';
  } else if (totalTaps < MIN_TAPS_TO_LOG) {
    stability = 'measuring';
  } else if (totalTaps >= 8) {
    stability = 'locked';
  } else {
    stability = 'ready';
  }

  return {
    tapCount: totalTaps,
    bpm,
    rawBpm,
    inRange,
    readyToLog,
    stability,
  };
}
