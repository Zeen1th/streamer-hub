// Decides whether the channel is live and since when, from two sources: OBS (instant, over its WebSocket) and Twitch
// (a poll and an event, which can lag a minute or more). OBS leads while it is connected and streaming; Twitch covers
// everyone who streams another way. The start time is the stream's identity (first chatter, "this stream" numbers), so
// it must not move once a stream is on. Pure and unit tested; streamStatus.ts feeds it.

/**
 * Two start times closer than this are the same stream seen by two clocks (OBS and Twitch). A stream that restarts
 * within this time is also the same one (Twitch keeps a broadcast open about 90 seconds after the encoder drops), so
 * two different streams always start further apart than this.
 */
export const SAME_STREAM_MS = 2 * 60_000;
/** After OBS stops, Twitch's API can keep saying "live" for a few minutes. That answer is old, not a new stream. */
export const TWITCH_LAG_MS = 5 * 60_000;

export function sameStream(a: number | null | undefined, b: number | null | undefined): boolean {
  return a != null && b != null && Math.abs(a - b) < SAME_STREAM_MS;
}

export interface LiveState {
  status: 'unknown' | 'live' | 'offline';
  startedAt: number | null;
  /** Whose clock startedAt is on. */
  source: 'obs' | 'twitch' | null;
}

export interface ObsStreamInput {
  /** null = OBS is not connected. */
  live: boolean | null;
  startedAt?: number | null;
  /** The start was seen happening, as opposed to "already streaming" on connect. */
  fresh?: boolean;
}

export interface LiveTracker {
  state(): LiveState;
  obs(input: ObsStreamInput, now: number): LiveState;
  twitch(live: boolean, startedAt: number | null, now: number): LiveState;
  /** The Twitch connection is down, so its last answer no longer counts. */
  twitchLost(): LiveState;
}

export function createLiveTracker(): LiveTracker {
  let state: LiveState = { status: 'unknown', startedAt: null, source: null };
  let obsLive: boolean | null = null;
  /** When OBS last stopped or dropped while it was streaming. */
  let obsLeftAt: number | null = null;
  /** The stream that ended last, to pick it up again after a quick restart. */
  let last: { live: LiveState; endedAt: number; byObs: boolean } | null = null;

  const end = (now: number, byObs: boolean) => {
    if (state.status === 'live') last = { live: state, endedAt: now, byObs };
    state = { status: 'offline', startedAt: null, source: null };
  };
  const resumable = (now: number) => (last && now - last.endedAt < SAME_STREAM_MS ? last.live : null);

  return {
    state: () => state,

    obs({ live, startedAt, fresh }, now) {
      const was = obsLive;
      obsLive = live;
      if (live) {
        if (was === true && state.status === 'live') return state;
        const start = startedAt && startedAt > 0 ? startedAt : now;
        if (state.status === 'live' && state.startedAt !== null) {
          // Already live because of Twitch, or OBS dropped for a moment. Only a start we saw happen, well after the
          // known one, is a new stream (Twitch was still reporting the previous one).
          const cameBack = obsLeftAt !== null && now - obsLeftAt < SAME_STREAM_MS;
          if (!fresh || cameBack || sameStream(state.startedAt, start)) return state;
        }
        state = (fresh ? resumable(now) : null) ?? { status: 'live', startedAt: start, source: 'obs' };
        return state;
      }
      if (was !== true) return state;
      obsLeftAt = now;
      // Dropped connection: OBS may still be streaming, so Twitch decides from here
      if (live === false) end(now, true);
      return state;
    },

    twitch(live, startedAt, now) {
      if (obsLive === true) return state;
      if (!live) {
        if (state.status !== 'offline') end(now, false);
        return state;
      }
      if (last?.byObs && now - last.endedAt < TWITCH_LAG_MS && (startedAt === null || startedAt <= last.endedAt)) return state;
      if (state.status === 'live' && (startedAt === null || startedAt < (state.startedAt ?? 0) + SAME_STREAM_MS)) return state;
      if (startedAt === null) return state;
      state = { status: 'live', startedAt, source: 'twitch' };
      return state;
    },

    twitchLost() {
      if (obsLive !== true) state = { status: 'unknown', startedAt: null, source: null };
      return state;
    },
  };
}
