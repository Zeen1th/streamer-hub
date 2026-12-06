import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoardSender } from './boardSender.ts';

const rows = (count) => [{ login: 'a', name: 'A', count }];

function senderWith(failures, sent) {
  return createBoardSender({
    send: async (payload) => {
      sent.push(payload);
      return { ok: sent.length > failures };
    },
    setTimer: () => 0,
    clearTimer: () => {},
  });
}

test('an unchanged board is not sent twice', async () => {
  const sent = [];
  const sender = senderWith(0, sent);
  sender.publish(rows(1), 10);
  assert.equal(await sender.flush(), true);
  sender.publish(rows(1), 20);
  assert.equal(await sender.flush(), true);
  assert.equal(sent.length, 1);
});

test('a newer board replaces a queued one', async () => {
  const sent = [];
  const sender = senderWith(0, sent);
  sender.publish(rows(1), 10);
  sender.publish(rows(2), 20);
  await sender.flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].rows[0].count, 2);
});

test('a failed publish is not marked as sent and is retried', async () => {
  const sent = [];
  const sender = senderWith(1, sent);
  sender.publish(rows(3), 10);
  assert.equal(await sender.flush(), false);
  assert.equal(sender.lastSent, null);
  assert.equal(await sender.flush(), true);
  assert.equal(sender.lastSent !== null, true);
  sender.publish(rows(3), 30);
  await sender.flush();
  assert.equal(sent.length, 2, 'after success the same board is not resent');
});

test('an empty board is still published when it differs from the last one', async () => {
  const sent = [];
  const sender = senderWith(0, sent);
  sender.publish(rows(5), 10);
  await sender.flush();
  sender.publish([], 20);
  await sender.flush();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1].rows, []);
});
