import test from 'node:test';
import assert from 'node:assert/strict';
import { boardPayload, buildFirstBoard, electFirst, pushCandidate, shouldCreditFirst, shouldPublish, FIRST_BUFFER_MAX, FIRST_BUFFER_MS } from './firstChatter.ts';
import { emptyUser } from './stats.ts';

const candidate = (login, sentAt) => ({ login, name: login.toUpperCase(), sentAt });

test('elects the earliest message at or after the stream start', () => {
  const buffer = [candidate('a', 900), candidate('b', 1200), candidate('c', 1100)];
  assert.equal(electFirst(buffer, 1000, 500)?.login, 'c');
});

test('credits nobody when the app was not watching before the start', () => {
  assert.equal(electFirst([candidate('a', 1200)], 1000, 1500), null);
  assert.equal(electFirst([candidate('a', 1200)], 1000, null), null);
  assert.equal(electFirst([], 1000, 500), null);
});

test('one credit per stream, never mid-stream, and only while connected', () => {
  assert.equal(shouldCreditFirst(1000, null, 500, 1200), true);
  assert.equal(shouldCreditFirst(1000, 1000, 500, 1200), false);
  assert.equal(shouldCreditFirst(1000, null, 1500, 1700), false);
  assert.equal(shouldCreditFirst(1000, null, null, 1700), false);
});

test('the buffer drops old lines and stays bounded', () => {
  const buffer = [];
  pushCandidate(buffer, candidate('old', 1), FIRST_BUFFER_MS + 10);
  assert.equal(buffer.length, 0, 'a line older than the window is dropped');
  for (let i = 0; i < FIRST_BUFFER_MAX + 50; i++) pushCandidate(buffer, candidate(`v${i}`, 9000 + i), 10_000);
  assert.equal(buffer.length, FIRST_BUFFER_MAX);
  assert.equal(buffer.at(-1).login, `v${FIRST_BUFFER_MAX + 49}`);
});

test('the board keeps only credited viewers, ordered by count then recency, capped', () => {
  const users = {
    a: { ...emptyUser('a'), firsts: 3, lastSeen: 1 },
    b: { ...emptyUser('b'), firsts: 1, lastSeen: 2 },
    c: { ...emptyUser('c'), firsts: 1, lastSeen: 3 },
    d: emptyUser('d'),
  };
  const rows = buildFirstBoard(users, 2, (login) => `https://img/${login}`);
  assert.deepEqual(rows.map((r) => [r.login, r.count, r.avatarUrl]), [
    ['a', 3, 'https://img/a'],
    ['c', 1, 'https://img/c'],
  ]);
});

test('a viewer without an avatar still appears', () => {
  const users = { a: { ...emptyUser('a'), firsts: 1 } };
  assert.deepEqual(buildFirstBoard(users, 8), [{ login: 'a', name: 'a', count: 1 }]);
});

test('the published payload is just the top rows and the timestamp', () => {
  assert.deepEqual(boardPayload({}, 42), { rows: [], at: 42 });
  const users = { a: { ...emptyUser('a'), firsts: 2 } };
  const payload = boardPayload(users, 42, () => 'https://img/a');
  assert.equal(payload.rows[0].avatarUrl, 'https://img/a');
  assert.equal(payload.rows.length, 1);
});

test('an unchanged board is not republished', () => {
  assert.equal(shouldPublish('[]', '[]'), false);
  assert.equal(shouldPublish('[1]', '[]'), true);
  assert.equal(shouldPublish('[1]', null), true);
});
