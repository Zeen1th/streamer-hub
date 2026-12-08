import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTimerInterval, resumeTimerAfterGap, shouldFireTimer } from './sequenceTimers.ts';

const MIN = 60_000;
const base = { intervalMinutes: 30, minChatMessages: 5, lastFiredAt: 0, now: 30 * MIN, chatLinesSince: 5 };

test('fires once the interval has passed and chat has been active enough', () => {
  assert.equal(shouldFireTimer(base), true);
  assert.equal(shouldFireTimer({ ...base, now: 30 * MIN - 1 }), false);
});

test('waits for chat activity, then fires as soon as it arrives', () => {
  assert.equal(shouldFireTimer({ ...base, chatLinesSince: 4 }), false);
  assert.equal(shouldFireTimer({ ...base, now: 90 * MIN, chatLinesSince: 5 }), true);
});

test('a minimum of 0 messages sends even in a silent chat', () => {
  assert.equal(shouldFireTimer({ ...base, minChatMessages: 0, chatLinesSince: 0 }), true);
});

test('interval is clamped to a sane range and defaults when missing', () => {
  assert.equal(shouldFireTimer({ ...base, intervalMinutes: 0, now: 29 * MIN }), false); // 0 -> default 30
  assert.equal(shouldFireTimer({ ...base, intervalMinutes: 0, now: 30 * MIN }), true);
  assert.equal(shouldFireTimer({ ...base, intervalMinutes: -5, now: 0.5 * MIN }), false); // clamped up to 1 min
  assert.equal(shouldFireTimer({ ...base, intervalMinutes: -5, now: 1 * MIN }), true);
  assert.equal(shouldFireTimer({ ...base, intervalMinutes: 99999, now: 24 * 60 * MIN }), true); // capped at 24 h
});

test('formats intervals for lists', () => {
  assert.equal(formatTimerInterval(30), '30 min');
  assert.equal(formatTimerInterval(60), '1 h');
  assert.equal(formatTimerInterval(90), '1 h 30 min');
});

test('a short chat drop pauses a timer instead of starting it over', () => {
  // 92-minute timer, 80 minutes waited, then a 2-minute reconnect: 80 minutes stay waited
  const now = 82 * MIN;
  const resumed = resumeTimerAfterGap(0, 2 * MIN, 92, now);
  assert.equal(resumed, 2 * MIN);
  assert.equal(shouldFireTimer({ intervalMinutes: 92, minChatMessages: 0, lastFiredAt: resumed, now: now + 12 * MIN, chatLinesSince: 0 }), true);
});

test('a drop longer than the interval starts the timer over without a backlog', () => {
  assert.equal(resumeTimerAfterGap(0, 61 * MIN, 60, 100 * MIN), 100 * MIN);
  assert.equal(resumeTimerAfterGap(5 * MIN, 0, 60, 10 * MIN), 5 * MIN);
});
