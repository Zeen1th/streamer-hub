import test from 'node:test';
import assert from 'node:assert/strict';
import { createStreamCredit } from './streamCredit.ts';

const identity = (over = {}) => ({ liveStartedAt: null, firstStreamAt: null, watchingSince: null, ...over });
const chat = (login, sentAt) => ({ login, name: login.toUpperCase(), sentAt });

test('the first counted line after the start is elected once per stream', () => {
  const id = identity({ watchingSince: 500 });
  const credit = createStreamCredit(id);
  credit.enterLive(1000);
  const first = credit.observe(chat('alice', 1200), 1300);
  assert.equal(first?.login, 'alice');
  credit.credit(1000);
  assert.equal(credit.observe(chat('bob', 1500), 1600), null, 'one credit per stream');
  credit.enterLive(1000);
  assert.equal(credit.elect(1700), null, 'a later poll re-reads the same stream start and must not credit again');
});

test('Start new stream cannot mint a second first for the same Twitch stream', () => {
  const id = identity({ watchingSince: 500 });
  const credit = createStreamCredit(id);
  credit.enterLive(1000);
  credit.observe(chat('alice', 1200), 1300);
  credit.credit(1000);
  // The store's newStream() only resets the app session; the tracker is untouched, as it should be
  assert.equal(credit.observe(chat('bob', 7200), 7300), null);
});

test('a stream that started before we were watching credits nobody', () => {
  const id = identity({ watchingSince: 1500 });
  const credit = createStreamCredit(id);
  credit.enterLive(1000);
  assert.equal(credit.observe(chat('late', 1600), 1700), null);
});

test('reset clears the buffer and keeps the current stream from being credited again', () => {
  const id = identity({ watchingSince: 500 });
  const credit = createStreamCredit(id);
  credit.enterLive(1000);
  credit.observe(chat('alice', 1200), 1300);
  credit.credit(1000);
  credit.reset();
  assert.equal(id.firstStreamAt, 1000);
  assert.equal(credit.observe(chat('dave', 7400), 7500), null);
  assert.equal(credit.elect(7600), null);
});

test('leaving live stops election until a new stream start', () => {
  const id = identity({ watchingSince: 500 });
  const credit = createStreamCredit(id);
  credit.enterLive(1000);
  credit.leaveLive();
  assert.equal(credit.observe(chat('alice', 2100), 2200), null, 'not electing while offline');
  credit.enterLive(2000);
  assert.equal(credit.elect(2300)?.login, 'alice', 'the buffered line qualifies for the new stream start');
});
