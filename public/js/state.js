const CACHE_KEY = 'thunderapp_state_cache_v1';

const initialState = {
  user: null,
  activeTab: 'tracks',
  trackMode: 'draft', // 'draft' | 'rave'
  raveFilter: 'all', // 'all' | 'left' | 'played'
  draftLocked: false,
  liveMode: false,
  maxTracks: 10,
  eventConfig: {
    eventName: 'Friday Timetable — ORDER',
    eventDate: '2026-12-11',
    eventTimezone: 'Europe/Amsterdam',
    partyTimeOverrideMin: null,
  },
  serverTimeOffsetMs: 0,
  myTracks: [],
  leaderboard: [],
  timetableSlots: [],
  setRatings: {},
  timetableView: 'timeline', // 'timeline' | 'ratings'
  ratingsSort: 'top', // 'top' | 'order'
  memes: [],
  mapMarkers: [],
  bpmLogs: [],
  timetable: null,
  latestEventId: null,
  pendingQueueCount: 0,
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  lastSyncAt: null,
};

export const store = {
  state: {
    ...initialState,
    eventConfig: { ...initialState.eventConfig },
    setRatings: {},
  },
  listeners: new Set(),

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  },

  setState(patch) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) {
      fn(this.state);
    }
  },

  saveSnapshot() {
    try {
      const {
        user,
        draftLocked,
        liveMode,
        maxTracks,
        eventConfig,
        myTracks,
        leaderboard,
        timetableSlots,
        setRatings,
        timetable,
        memes,
        mapMarkers,
        bpmLogs,
      } = this.state;
      if (!user) return;
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          userId: user.id,
          draftLocked,
          liveMode,
          maxTracks,
          eventConfig,
          myTracks,
          leaderboard,
          timetableSlots,
          setRatings,
          timetable,
          memes,
          mapMarkers,
          bpmLogs,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  },

  loadSnapshot(userId) {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.userId === userId) {
        this.setState({
          draftLocked: Boolean(parsed.draftLocked),
          liveMode: Boolean(parsed.liveMode),
          maxTracks:
            Number.isInteger(parsed.maxTracks) && parsed.maxTracks > 0
              ? parsed.maxTracks
              : this.state.maxTracks,
          eventConfig: {
            ...initialState.eventConfig,
            ...(parsed.eventConfig || {}),
          },
          myTracks: Array.isArray(parsed.myTracks) ? parsed.myTracks : [],
          leaderboard: Array.isArray(parsed.leaderboard) ? parsed.leaderboard : [],
          timetableSlots: Array.isArray(parsed.timetableSlots)
            ? parsed.timetableSlots
            : [],
          setRatings:
            parsed.setRatings && typeof parsed.setRatings === 'object'
              ? parsed.setRatings
              : {},
          timetable: parsed.timetable || null,
          memes: Array.isArray(parsed.memes) ? parsed.memes : [],
          mapMarkers: Array.isArray(parsed.mapMarkers) ? parsed.mapMarkers : [],
          bpmLogs: Array.isArray(parsed.bpmLogs) ? parsed.bpmLogs : [],
          trackMode: parsed.draftLocked ? 'rave' : this.state.trackMode,
        });
      }
    } catch {
      // Ignore malformed cache
    }
  },

  clearSnapshot() {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {
      // Ignore
    }
  },

  reset() {
    this.clearSnapshot();
    this.state = {
      ...initialState,
      eventConfig: { ...initialState.eventConfig },
      setRatings: {},
    };
    for (const fn of this.listeners) {
      fn(this.state);
    }
  },
};
