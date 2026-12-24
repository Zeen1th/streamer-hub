import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveTracker, sameStream } from './liveTracker.ts';

const T = 1_800_000_000_000;
const MIN = 60_000;

test('OBS starting makes the channel live at that moment, before Twitch knows', () => {
  const t = createLiveTracker();
  t.twitch(false, null, T - 1000);
  assert.deepEqual(t.obs({ live: true, startedAt: T, fresh: true }, T), { status: 'live', startedAt: T, source: 'obs' });
  // Twitch's late "offline" and its own slightly different start change nothing
  assert.equal(t.twitch(false, null, T + 5000).status, 'live');
  assert.equal(t.twitch(true, T + 9000, T + 70_000).startedAt, T);
});

test('OBS stopping ends the stream even while Twitch still says live', () => {
  const t = createLiveTracker();
  t.obs({ live: true, startedAt: T, fresh: true }, T);
  t.twitch(true, T + 9000, T + MIN);
  assert.equal(t.obs({ live: false }, T + 60 * MIN).status, 'offline');
  assert.equal(t.twitch(true, T + 9000, T + 61 * MIN).status, 'offline', 'old news');
});

test('a quick OBS restart is the same stream, a later one is new', () => {
  const t = createLiveTracker();
  t.obs({ live: true, startedAt: T, fresh: true }, T);
  t.obs({ live: false }, T + 30 * MIN);
  assert.equal(t.obs({ live: true, startedAt: T + 31 * MIN, fresh: true }, T + 31 * MIN).startedAt, T);
  t.obs({ live: false }, T + 60 * MIN);
  const next = T + 70 * MIN;
  assert.equal(t.obs({ live: true, startedAt: next, fresh: true }, next).startedAt, next);
});

test('losing the OBS connection keeps the stream; Twitch decides when it is over', () => {
  const t = createLiveTracker();
  t.obs({ live: true, startedAt: T, fresh: true }, T);
  assert.equal(t.obs({ live: null }, T + 10 * MIN).status, 'live');
  assert.equal(t.twitch(true, T + 8000, T + 11 * MIN).startedAt, T);
  assert.equal(t.obs({ live: true, startedAt: T + 100, fresh: false }, T + 12 * MIN).startedAt, T, 'back again');
  t.obs({ live: null }, T + 20 * MIN);
  assert.equal(t.twitch(false, null, T + 21 * MIN).status, 'offline');
});

test('app opened mid-stream: either source first gives the same stream', () => {
  const a = createLiveTracker();
  a.twitch(true, T, T + 40 * MIN);
  assert.equal(a.obs({ live: true, startedAt: T - 8000, fresh: false }, T + 40 * MIN).startedAt, T);
  const b = createLiveTracker();
  b.obs({ live: true, startedAt: T - 8000, fresh: false }, T + 40 * MIN);
  assert.ok(sameStream(b.twitch(true, T, T + 41 * MIN).startedAt, T));
});

test('without OBS, or with OBS idle, Twitch alone decides', () => {
  const t = createLiveTracker();
  t.obs({ live: false }, T);
  assert.equal(t.state().status, 'unknown', 'an idle OBS does not prove the channel is offline');
  assert.deepEqual(t.twitch(true, T, T + MIN), { status: 'live', startedAt: T, source: 'twitch' });
  assert.equal(t.twitch(true, T + 60 * MIN, T + 61 * MIN).startedAt, T + 60 * MIN, 'a new Twitch stream');
  assert.equal(t.twitchLost().status, 'unknown');
});

test('a start we saw replaces an old stream Twitch still reports', () => {
  const t = createLiveTracker();
  t.twitch(true, T, T + 60 * MIN);
  const start = T + 63 * MIN;
  assert.equal(t.obs({ live: true, startedAt: start, fresh: true }, start).startedAt, start);
});
