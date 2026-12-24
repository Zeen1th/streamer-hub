// The stream-credit identity. Its own liveStartedAt (from OBS or Twitch, set only when the app learns the channel
// is live, see liveTracker.ts) is the stream key — never the app's "this stream" session clock, which the Start new stream button resets.

import { electFirst, pushCandidate, shouldCreditFirst, type FirstCandidate, type StreamClock } from './firstChatter.ts';

export interface StreamCreditIdentity {
  /** Start of the stream that is live now, or null when not live. */
  liveStartedAt: number | null;
  /** Whose clock liveStartedAt is on. */
  clock?: StreamClock;
  /** The stream whose first chatter was already credited. */
  firstStreamAt: number | null;
  /** When the app's chat connection came up, on the same clock as the send times. */
  watchingSince: number | null;
}

export interface StreamCredit {
  markWatching(at: number | null): void;
  enterLive(startedAt: number, clock?: StreamClock): void;
  leaveLive(): void;
  /** Buffers a counted line and returns the one to credit now, if any. */
  observe(candidate: FirstCandidate, now: number): FirstCandidate | null;
  /** Elects from what is already buffered (after a poll learns the stream is live). */
  elect(now: number): FirstCandidate | null;
  /** Records that this stream is credited. */
  credit(startedAt: number): void;
  /** Wipes the buffer and treats the current stream as already credited (Reset everything). */
  reset(): void;
  clearBuffer(): void;
}

export function createStreamCredit(identity: StreamCreditIdentity): StreamCredit {
  const buffer: FirstCandidate[] = [];

  const elect = (now: number): FirstCandidate | null => {
    if (identity.liveStartedAt === null) return null;
    if (!shouldCreditFirst(identity.liveStartedAt, identity.firstStreamAt, identity.watchingSince, now)) return null;
    return electFirst(buffer, identity.liveStartedAt, identity.watchingSince, identity.clock);
  };

  return {
    markWatching(at) {
      identity.watchingSince = at;
    },
    enterLive(startedAt, clock = 'twitch') {
      identity.liveStartedAt = startedAt;
      identity.clock = clock;
    },
    leaveLive() {
      identity.liveStartedAt = null;
    },
    observe(candidate, now) {
      pushCandidate(buffer, candidate, now);
      return elect(now);
    },
    elect,
    credit(startedAt) {
      identity.firstStreamAt = startedAt;
    },
    reset() {
      buffer.length = 0;
      identity.firstStreamAt = identity.liveStartedAt;
    },
    clearBuffer() {
      buffer.length = 0;
    },
  };
}
