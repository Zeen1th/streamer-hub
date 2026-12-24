// The first-chatter board: who was first to talk after each stream went live, counted once per Twitch stream.
// The stats store keeps the tally; this module holds the decisions (election, guard, ordering) and is unit tested.

import { sameStream } from './liveTracker.ts';
import { userKey, type UserStatsMap } from './stats.ts';

export interface FirstCandidate {
  login: string;
  userId?: string;
  name: string;
  /** Twitch's own send time in epoch milliseconds (tmi-sent-ts), never the local clock. */
  sentAt: number;
  /** When the line reached this app, on the local clock. */
  arrivedAt?: number;
  messageId?: string;
}

/** Which clock the stream's start time is on: OBS runs on this PC's clock, Twitch on its own. */
export type StreamClock = 'obs' | 'twitch';

/** A line's time on the same clock as the start, so a PC clock that is off cannot pick the wrong person. */
export function candidateTime(entry: FirstCandidate, clock: StreamClock): number {
  return clock === 'obs' ? entry.arrivedAt ?? entry.sentAt : entry.sentAt;
}

/** The earliest buffered line at or after the start. */
export function earliestSince(buffer: readonly FirstCandidate[], startedAt: number, clock: StreamClock = 'twitch'): FirstCandidate | null {
  let best: FirstCandidate | null = null;
  for (const entry of buffer) {
    const at = candidateTime(entry, clock);
    if (at < startedAt) continue;
    if (!best || at < candidateTime(best, clock)) best = entry;
  }
  return best;
}

export interface FirstBoardRow {
  login: string;
  name: string;
  count: number;
  avatarUrl?: string;
}

/** How far back chat lines are remembered, so a late live check can still find the real first. */
export const FIRST_BUFFER_MS = 10 * 60_000;
export const FIRST_BUFFER_MAX = 400;

/** Adds a line to the rolling buffer, dropping anything older than the window and keeping it bounded. */
export function pushCandidate(buffer: FirstCandidate[], candidate: FirstCandidate, now: number): void {
  const cutoff = now - FIRST_BUFFER_MS;
  const kept = buffer.filter((entry) => entry.sentAt >= cutoff);
  if (candidate.sentAt >= cutoff) kept.push(candidate);
  buffer.length = 0;
  for (const entry of kept.slice(-FIRST_BUFFER_MAX)) buffer.push(entry);
}

/**
 * The first counted line at or after the stream started. Null when we were not watching before the start
 * (the app was opened mid-stream), because then the "first" we can see is not the real one.
 */
export function electFirst(
  buffer: FirstCandidate[],
  startedAt: number,
  watchingSince: number | null,
  clock: StreamClock = 'twitch',
): FirstCandidate | null {
  if (watchingSince === null || watchingSince > startedAt) return null;
  return earliestSince(buffer, startedAt, clock);
}

/**
 * Whether this stream may still be credited. One credit per stream (keyed by its start time, so the app's "Start new
 * stream" button cannot mint a second one), and only if we were watching before it began. OBS and Twitch report the
 * start a few seconds apart, so a start close to the credited one is the same stream.
 */
export function shouldCreditFirst(startedAt: number, firstStreamAt: number | null, watchingSince: number | null, now: number): boolean {
  return firstStreamAt !== startedAt && !sameStream(firstStreamAt, startedAt) && watchingSince !== null && watchingSince <= startedAt && startedAt <= now;
}

/** Top viewers by first-chatter count, most first first; ties go to whoever was seen more recently. */
export function buildFirstBoard(users: UserStatsMap, limit: number, avatarOf?: (login: string) => string | undefined): FirstBoardRow[] {
  return Object.values(users)
    .filter((user) => (user.firsts ?? 0) > 0)
    .sort((a, b) => b.firsts - a.firsts || b.lastSeen - a.lastSeen || a.login.localeCompare(b.login))
    .slice(0, Math.max(0, limit))
    .map((user) => {
      const login = userKey(user.login);
      const avatarUrl = avatarOf?.(login);
      return avatarUrl ? { login, name: user.name, count: user.firsts, avatarUrl } : { login, name: user.name, count: user.firsts };
    });
}

/** What gets published: the stored top 20, never more (the Worker caps rows too). */
export function boardPayload(
  users: UserStatsMap,
  at: number,
  avatarOf?: (login: string) => string | undefined,
): { rows: FirstBoardRow[]; at: number } {
  return { rows: buildFirstBoard(users, 20, avatarOf), at };
}

/** Avoids republishing a board that did not change. */
export function shouldPublish(next: string, last: string | null): boolean {
  return next !== last;
}
