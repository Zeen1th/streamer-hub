import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dropTimedVip,
  renameInPerks,
  emptyPerks,
  expiredVips,
  firstChatterFrom,
  grantTimedVip,
  isFirstChatterShielded,
  normalizePerks,
  noteLiveStream,
  pickNewerPerks,
  streamsLeft,
} from './streamPerks.ts';

const S1 = 1_000_000;
const S2 = 2_000_000;
const S3 = 3_000_000;
const S4 = 4_000_000;

test('VIP bought during a stream: that stream counts, removed when the third stream ends', () => {
  let p = grantTimedVip(emptyPerks(), '@Noura', 'Noura', 3, S1, 10);
  assert.deepEqual(p.timedVips[0].counted, [S1]);
  assert.equal(streamsLeft(p.timedVips[0], S1), 3);
  assert.deepEqual(expiredVips(p, S1), []);
  assert.deepEqual(expiredVips(p, null), [], 'one stream down, two to go');
  p = noteLiveStream(p, S2, 20);
  p = noteLiveStream(p, S2, 21);
  assert.deepEqual(p.timedVips[0].counted, [S1, S2], 'a stream is counted once');
  p = noteLiveStream(p, S3, 30);
  assert.equal(streamsLeft(p.timedVips[0], S3), 1);
  assert.deepEqual(expiredVips(p, S3), [], 'still live on the last stream');
  assert.deepEqual(expiredVips(p, null).map((v) => v.login), ['noura'], 'removed once the last stream is over');
});

test('VIP bought while offline: the next stream is the first one', () => {
  let p = grantTimedVip(emptyPerks(), 'khalid', 'Khalid', 3, null, 1);
  assert.deepEqual(p.timedVips[0].counted, []);
  assert.equal(streamsLeft(p.timedVips[0], null), 3);
  for (const s of [S1, S2, S3]) p = noteLiveStream(p, s, s);
  assert.deepEqual(expiredVips(p, null).length, 1);
});

test('the app was closed when the last stream ended: the VIP goes when the next stream starts', () => {
  let p = grantTimedVip(emptyPerks(), 'a', 'A', 1, S1, 1);
  p = noteLiveStream(p, S2, 2);
  assert.deepEqual(p.timedVips[0].counted, [S1], 'a full count takes no more streams');
  assert.deepEqual(expiredVips(p, S2).map((v) => v.login), ['a']);
});

test('buying again restarts the count; drop removes the record', () => {
  let p = grantTimedVip(emptyPerks(), 'a', 'A', 2, S1, 1);
  p = noteLiveStream(p, S2, 2);
  p = grantTimedVip(p, 'A', 'A', 3, S3, 3);
  assert.equal(p.timedVips.length, 1);
  assert.deepEqual(p.timedVips[0].counted, [S3]);
  assert.equal(p.timedVips[0].streams, 3);
  assert.equal(dropTimedVip(p, '@a', 4).timedVips.length, 0);
  assert.equal(dropTimedVip(p, 'nobody', 4), p);
});

test('first chatter: one per stream, not the streamer, the app, or ignored accounts, and only while live and on', () => {
  let p = emptyPerks();
  const msg = { id: 'm1', userLogin: 'noura', username: 'noura', displayName: 'Noura' };
  assert.equal(firstChatterFrom(p, msg, S1, 5), null, 'off by default');
  p = { ...p, settings: { ...p.settings, enabled: true } };
  assert.equal(firstChatterFrom(p, msg, null, 5), null, 'offline');
  assert.equal(firstChatterFrom(p, { ...msg, isBroadcaster: true }, S1, 5), null);
  assert.equal(firstChatterFrom(p, { ...msg, isSelf: true }, S1, 5), null);
  assert.equal(firstChatterFrom(p, { ...msg, id: 'self-1' }, S1, 5), null);
  assert.equal(firstChatterFrom(p, { ...msg, userLogin: 'nightbot' }, S1, 5, (l) => l === 'nightbot'), null);
  const first = firstChatterFrom(p, msg, S1, 5);
  assert.deepEqual(first, { streamStartedAt: S1, login: 'noura', displayName: 'Noura', messageId: 'm1', at: 5 });
  p = { ...p, firstChatter: first };
  assert.equal(firstChatterFrom(p, { ...msg, userLogin: 'khalid' }, S1, 6), null, 'already taken this stream');
  assert.equal(firstChatterFrom(p, { ...msg, userLogin: 'khalid' }, S2, 7)?.login, 'khalid', 'a new stream has a new first chatter');
});

test('the first chatter shield lasts only for their stream and only when switched on', () => {
  let p = { ...emptyPerks(), settings: { enabled: true, pin: true, shield: true } };
  p = { ...p, firstChatter: { streamStartedAt: S1, login: 'noura', displayName: 'Noura', at: 1 } };
  assert.equal(isFirstChatterShielded(p, '@NOURA', S1), true);
  assert.equal(isFirstChatterShielded(p, 'noura', S2), false, 'next stream');
  assert.equal(isFirstChatterShielded(p, 'noura', null), false, 'offline');
  assert.equal(isFirstChatterShielded(p, 'khalid', S1), false);
  assert.equal(isFirstChatterShielded({ ...p, settings: { ...p.settings, shield: false } }, 'noura', S1), false);
});

test('stored perks are cleaned and the newer copy wins', () => {
  const raw = {
    updatedAt: 9,
    settings: { enabled: true, pin: 'yes' },
    firstChatter: { streamStartedAt: S1, login: '@Noura' },
    timedVips: [
      { login: 'A', streams: 3.7, counted: [S1, S1, 'x', S2, S3, S4], grantedAt: 1 },
      { login: 'a', streams: 2 },
      { login: '', streams: 1 },
      { login: 'b', streams: 0 },
      null,
    ],
  };
  const p = normalizePerks(raw);
  assert.deepEqual(p.settings, { enabled: true, pin: true, shield: true });
  assert.equal(p.firstChatter?.login, 'noura');
  assert.equal(p.firstChatter?.displayName, 'noura');
  assert.deepEqual(p.timedVips.map((v) => [v.login, v.streams, v.counted]), [['a', 3, [S1, S2, S3]]]);
  assert.deepEqual(normalizePerks('junk'), emptyPerks());
  assert.equal(pickNewerPerks(p, null), p);
  assert.equal(pickNewerPerks(p, { ...p, updatedAt: 10 }).updatedAt, 10);
  assert.equal(pickNewerPerks(p, { ...p, updatedAt: 1 }).updatedAt, 9);
});

test('a name change moves the first chatter spot and the timed VIP', () => {
  let p = grantTimedVip(emptyPerks(), 'oldname', 'OldName', 3, null, 1);
  p = { ...p, firstChatter: { streamStartedAt: 5, login: 'oldname', displayName: 'OldName', at: 6 } };
  const next = renameInPerks(p, 'OldName', 'newname', 'NewName', 9);
  assert.equal(next.firstChatter.login, 'newname');
  assert.deepEqual(next.timedVips.map((v) => [v.login, v.displayName, v.streams]), [['newname', 'NewName', 3]]);
  assert.equal(next.updatedAt, 9);
  assert.equal(renameInPerks(p, 'someone', 'else', 'Else', 9), p, 'nothing of theirs here');
});
