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
  },
  serverTimeOffsetMs: 0,
  myTracks: [],
  leaderboard: [],
  groupSuggestions: [],
  timetableSlots: [],
  memes: [],
  mapMarkers: [],
  timetable: null,
  latestEventId: null,
  pendingQueueCount: 0,
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  lastSyncAt: null,
};

export const store = {
  state: { ...initialState },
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
        timetable,
        memes,
        mapMarkers,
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
          timetable,
          memes,
          mapMarkers,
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
          eventConfig: parsed.eventConfig || this.state.eventConfig,
          myTracks: Array.isArray(parsed.myTracks) ? parsed.myTracks : [],
          leaderboard: Array.isArray(parsed.leaderboard) ? parsed.leaderboard : [],
          timetableSlots: Array.isArray(parsed.timetableSlots)
            ? parsed.timetableSlots
            : [],
          timetable: parsed.timetable || null,
          memes: Array.isArray(parsed.memes) ? parsed.memes : [],
          mapMarkers: Array.isArray(parsed.mapMarkers) ? parsed.mapMarkers : [],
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
    this.state = { ...initialState };
    for (const fn of this.listeners) {
      fn(this.state);
    }
  },
};
