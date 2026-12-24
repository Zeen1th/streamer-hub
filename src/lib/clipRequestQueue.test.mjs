import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIP_REQUEST_MESSAGE_KINDS,
  DEFAULT_CLIP_REQUEST_MESSAGES,
  DEFAULT_CLIP_REQUEST_SKIP_COMMAND,
  EMPTY_CLIP_COOLDOWNS,
  EMPTY_CLIP_QUEUE,
  addClipRequest,
  buildClipRequest,
  checkClipCooldown,
  checkClipDetails,
  checkClipRoom,
  cleanChannelList,
  clearClipQueue,
  clipPlaySeconds,
  clipRequestMessageTemplate,
  clipRequestSettings,
  clipSafetyDeadline,
  clipsBy,
  fillClipRequestMessage,
  finishClip,
  isClipChannelBlocked,
  isClipRequestCommand,
  mayRequestClip,
  matchClipRequestSkip,
  moveClipRequest,
  pauseClipQueue,
  recordClipCooldown,
  removeClipRequest,
  restoreClipQueue,
  resumeClipQueue,
  skipClip,
  startNextClip,
} from './clipRequestQueue.ts';

let n = 0;
const clip = (extra = {}) => ({
  id: `Slug${++n}`,
  title: `Clip ${n}`,
  broadcasterName: 'OtherStreamer',
  broadcasterLogin: 'otherstreamer',
  isOwnChannel: false,
  creatorName: 'Clipper',
  durationSeconds: 28.4,
  ...extra,
});
const settings = (config = {}) => clipRequestSettings(config);
const req = (name, extra = {}) =>
  buildClipRequest(clip(extra.clip), settings(extra.config), 'now {title}', {
    id: `r${++n}`,
    username: name,
    login: name.toLowerCase(),
    at: extra.at ?? n,
  });
const viewer = (login, extra = {}) => ({ login, isMod: false, isBroadcaster: false, ...extra });

test('only the chosen roles may request; the streamer always may', () => {
  const may = (allowedRoles, who) => mayRequestClip(settings({ allowedRoles }), viewer('amy', who));
  assert.equal(may(undefined, {}), true, 'commands made before this setting stay open to everyone');
  assert.equal(may(['subscriber'], {}), false);
  assert.equal(may(['subscriber'], { isSubscriber: true }), true);
  assert.equal(may(['subscriber'], { isMod: true }), false, 'exactly the ticked roles, a mod is not a subscriber');
  assert.equal(may(['vip', 'moderator'], { isMod: true }), true);
  assert.equal(may(['vip', 'moderator'], { isVip: true }), true);
  assert.equal(may([], { isMod: true, isVip: true, isSubscriber: true }), false);
  assert.equal(may([], { isBroadcaster: true }), true);
  assert.deepEqual(settings({ allowedRoles: ['vip', 'king', 'subscriber'] }).allowedRoles, ['subscriber', 'vip']);
});

test('settings fill defaults and keep numbers in range', () => {
  const s = settings();
  assert.equal(s.input, '{input}');
  assert.equal(s.maxQueue, 20);
  assert.equal(s.maxPerUser, 2);
  assert.equal(s.maxSeconds, 60);
  assert.equal(s.channels, 'any');
  assert.equal(s.userCooldownSeconds, 60);
  assert.equal(s.globalCooldownSeconds, 0);
  assert.equal(s.skipCommand, DEFAULT_CLIP_REQUEST_SKIP_COMMAND);
  assert.equal(s.skipWho, 'requester_mods');
  assert.equal(s.showCaption, true);

  const wild = settings({ maxQueue: 5000, maxPerUser: -3, maxSeconds: 2, volume: 7, size: 1, userCooldownSeconds: -1, channels: 'nope', position: 'moon' });
  assert.equal(wild.maxQueue, 100);
  assert.equal(wild.maxPerUser, 0);
  assert.equal(wild.maxSeconds, 5);
  assert.equal(wild.volume, 1);
  assert.equal(wild.size, 10);
  assert.equal(wild.userCooldownSeconds, 0);
  assert.equal(wild.channels, 'any');
  assert.equal(wild.position, 'center');
});

test('blocked channel lists are cleaned: @, case, commas and repeats', () => {
  assert.deepEqual(cleanChannelList('@Foo, bar  baz،Bar ; bad-name'), ['foo', 'bar', 'baz']);
  assert.deepEqual(settings({ blockedChannels: ['@Rude_Guy', 'rude_guy'] }).blockedChannels, ['rude_guy']);
});

test('user and global cooldowns hold viewers back, mods and the streamer are never held', () => {
  const s = settings({ userCooldownSeconds: 60, globalCooldownSeconds: 10 });
  const now = 1_000_000;
  assert.deepEqual(checkClipCooldown(EMPTY_CLIP_COOLDOWNS, s, viewer('amy'), now), { ok: true });

  const after = recordClipCooldown(EMPTY_CLIP_COOLDOWNS, 'Amy', now);
  // Amy waits for her own cooldown
  assert.deepEqual(checkClipCooldown(after, s, viewer('amy'), now + 5_000), { ok: false, reason: 'cooldown', seconds: 55 });
  // Bob only waits for the global one
  assert.deepEqual(checkClipCooldown(after, s, viewer('bob'), now + 5_000), { ok: false, reason: 'cooldown', seconds: 5 });
  assert.deepEqual(checkClipCooldown(after, s, viewer('bob'), now + 10_000), { ok: true });
  assert.deepEqual(checkClipCooldown(after, s, viewer('amy'), now + 60_000), { ok: true });
  // Mods and the streamer
  assert.deepEqual(checkClipCooldown(after, s, viewer('amy', { isMod: true }), now + 1), { ok: true });
  assert.deepEqual(checkClipCooldown(after, s, viewer('amy', { isBroadcaster: true }), now + 1), { ok: true });
  // Cooldowns switched off
  assert.deepEqual(checkClipCooldown(after, settings({ userCooldownSeconds: 0, globalCooldownSeconds: 0 }), viewer('amy'), now + 1), { ok: true });
});

test('a full queue and the per-viewer cap refuse before Twitch is asked; the streamer is never limited', () => {
  const s = settings({ maxQueue: 3, maxPerUser: 2 });
  let state = EMPTY_CLIP_QUEUE;
  state = addClipRequest(state, req('Amy')).state;
  state = addClipRequest(state, req('Amy')).state;
  assert.equal(clipsBy(state, 'AMY'), 2);
  assert.deepEqual(checkClipRoom(state, s, viewer('amy')), { ok: false, reason: 'userLimit', max: 2 });
  assert.deepEqual(checkClipRoom(state, s, viewer('bob')), { ok: true });

  state = addClipRequest(state, req('Bob')).state;
  assert.deepEqual(checkClipRoom(state, s, viewer('cat')), { ok: false, reason: 'queueFull', max: 3 });
  assert.deepEqual(checkClipRoom(state, s, viewer('me', { isBroadcaster: true })), { ok: true });

  // The clip on screen counts for its viewer but not for the queue size
  state = startNextClip(state, 1).state; // Amy's first one plays
  assert.equal(state.queue.length, 2);
  assert.deepEqual(checkClipRoom(state, s, viewer('amy')), { ok: false, reason: 'userLimit', max: 2 });
  assert.deepEqual(checkClipRoom(state, s, viewer('cat')), { ok: true });
  // 0 = no per-viewer cap
  assert.deepEqual(checkClipRoom(state, settings({ maxPerUser: 0 }), viewer('amy')), { ok: true });
});

test('channel filters: own channel only, and the blocked list by login or display name', () => {
  const own = settings({ channels: 'own' });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, own, clip({ isOwnChannel: false })), { ok: false, reason: 'channelNotAllowed' });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, own, clip({ isOwnChannel: true })), { ok: true });

  const blocked = settings({ blockedChannels: ['badguy', 'Some_Name'] });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, blocked, clip({ broadcasterLogin: 'BadGuy' })), { ok: false, reason: 'channelNotAllowed' });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, blocked, clip({ broadcasterLogin: undefined, broadcasterName: 'Some_Name' })), { ok: false, reason: 'channelNotAllowed' });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, blocked, clip()), { ok: true });
  assert.equal(isClipChannelBlocked({ broadcasterLogin: 'x', broadcasterName: 'X' }, []), false);
});

test('clip length: longer clips are refused, 60 lets every clip in, half a second of slack', () => {
  const short = settings({ maxSeconds: 30 });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, short, clip({ durationSeconds: 30.4 })), { ok: true });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, short, clip({ durationSeconds: 45 })), { ok: false, reason: 'tooLong', max: 30 });
  assert.deepEqual(checkClipDetails(EMPTY_CLIP_QUEUE, settings(), clip({ durationSeconds: 60 })), { ok: true });
});

test('a clip already waiting or on screen is refused as a duplicate (slug case does not matter)', () => {
  let state = addClipRequest(EMPTY_CLIP_QUEUE, req('Amy', { clip: { id: 'FunnyClip' } })).state;
  assert.deepEqual(checkClipDetails(state, settings(), clip({ id: 'funnyclip' })), { ok: false, reason: 'duplicate' });
  state = startNextClip(state, 5).state;
  assert.deepEqual(checkClipDetails(state, settings(), clip({ id: 'FunnyClip' })), { ok: false, reason: 'duplicate' });
});

test('requests line up in the order asked, and the position counts the clip on screen', () => {
  let state = EMPTY_CLIP_QUEUE;
  const a = req('Amy', { at: 100 });
  const b = req('Bob', { at: 300 });
  const late = req('Cat', { at: 200 }); // asked before Bob, but Twitch answered later
  let res = addClipRequest(state, a);
  assert.equal(res.position, 1);
  state = res.state;
  state = addClipRequest(state, b).state;
  res = addClipRequest(state, late);
  assert.equal(res.position, 2);
  assert.deepEqual(res.state.queue.map((r) => r.requestedBy), ['Amy', 'Cat', 'Bob']);

  state = startNextClip(res.state, 1).state;
  assert.equal(state.playing.requestedBy, 'Amy');
  assert.equal(addClipRequest(state, req('Dan', { at: 999 })).position, 4);
});

test('reorder, remove and clear act on the waiting list only', () => {
  let state = EMPTY_CLIP_QUEUE;
  for (const name of ['Amy', 'Bob', 'Cat']) state = addClipRequest(state, req(name)).state;
  const [amy, bob, cat] = state.queue;

  state = moveClipRequest(state, cat.id, -1);
  assert.deepEqual(state.queue.map((r) => r.requestedBy), ['Amy', 'Cat', 'Bob']);
  state = moveClipRequest(state, amy.id, -1); // already first
  assert.deepEqual(state.queue.map((r) => r.requestedBy), ['Amy', 'Cat', 'Bob']);
  state = moveClipRequest(state, amy.id, 5);
  assert.deepEqual(state.queue.map((r) => r.requestedBy), ['Cat', 'Bob', 'Amy']);
  assert.equal(moveClipRequest(state, 'nope', 1), state);

  const removed = removeClipRequest(state, bob.id);
  assert.equal(removed.request.requestedBy, 'Bob');
  assert.deepEqual(removed.state.queue.map((r) => r.requestedBy), ['Cat', 'Amy']);
  assert.equal(removeClipRequest(removed.state, bob.id).request, null);

  state = startNextClip(removed.state, 1).state;
  const cleared = clearClipQueue(state);
  assert.equal(cleared.removed, 1);
  assert.equal(cleared.state.queue.length, 0);
  assert.equal(cleared.state.playing.requestedBy, 'Cat');
});

test('one clip plays at a time; a late or repeated end message is ignored; skip moves on', () => {
  let state = EMPTY_CLIP_QUEUE;
  for (const name of ['Amy', 'Bob']) state = addClipRequest(state, req(name)).state;
  let res = startNextClip(state, 10);
  state = res.state;
  assert.equal(res.started.requestedBy, 'Amy');
  assert.equal(res.started.startedAt, 10);
  assert.equal(startNextClip(state, 11).started, null);

  assert.equal(finishClip(state, 'someone-else').finished, null);
  const finished = finishClip(state, res.started.id);
  assert.equal(finished.finished.requestedBy, 'Amy');
  assert.equal(finishClip(finished.state, res.started.id).finished, null);

  res = startNextClip(finished.state, 20);
  const skipped = skipClip(res.state);
  assert.equal(skipped.skipped.requestedBy, 'Bob');
  assert.equal(skipped.state.playing, null);
  assert.equal(skipClip(skipped.state).skipped, null);
});

test('pause puts the clip on screen back at the front and holds the queue until resumed', () => {
  let state = EMPTY_CLIP_QUEUE;
  for (const name of ['Amy', 'Bob']) state = addClipRequest(state, req(name)).state;
  state = startNextClip(state, 10).state;

  const paused = pauseClipQueue(state);
  assert.equal(paused.stopped.requestedBy, 'Amy');
  assert.equal(paused.state.paused, true);
  assert.equal(paused.state.playing, null);
  assert.deepEqual(paused.state.queue.map((r) => r.requestedBy), ['Amy', 'Bob']);
  assert.equal('startedAt' in paused.state.queue[0], false);
  assert.equal(startNextClip(paused.state, 11).started, null);
  assert.equal(pauseClipQueue(paused.state).stopped, null);

  const resumed = resumeClipQueue(paused.state);
  assert.equal(resumed.paused, false);
  assert.equal(startNextClip(resumed, 12).started.requestedBy, 'Amy');
});

test('a saved queue comes back after a restart; the unfinished clip plays again first', () => {
  let state = EMPTY_CLIP_QUEUE;
  for (const name of ['Amy', 'Bob']) state = addClipRequest(state, req(name)).state;
  state = startNextClip(state, 10).state;
  const saved = JSON.parse(JSON.stringify({ ...state, paused: false }));
  const restored = restoreClipQueue(saved);
  assert.equal(restored.playing, null);
  assert.deepEqual(restored.queue.map((r) => r.requestedBy), ['Amy', 'Bob']);

  assert.deepEqual(restoreClipQueue(null), EMPTY_CLIP_QUEUE);
  assert.deepEqual(restoreClipQueue({ queue: [{ nope: 1 }, 5], playing: 'x', paused: true }), { queue: [], playing: null, paused: true });
});

test('play time and safety deadline follow the clip length', () => {
  assert.equal(clipPlaySeconds({ durationSeconds: 28.4 }), 28.9);
  assert.equal(clipPlaySeconds({ durationSeconds: 0 }), 30);
  assert.equal(clipSafetyDeadline({ startedAt: 1000, durationSeconds: 10 }), 1000 + 10_500 + 15_000);
});

test('the caption takes the title, viewer, channel and creator; it can be turned off', () => {
  const r = buildClipRequest(
    clip({ title: 'Big play', broadcasterName: 'Pro' }),
    settings({ caption: '{title} | {username} | {channel} | {creator}' }),
    '',
    { id: 'x', username: 'Amy', login: 'Amy', at: 1 },
  );
  assert.equal(r.caption, 'Big play | Amy | Pro | Clipper');
  assert.equal(r.requesterLogin, 'amy');
  assert.equal(buildClipRequest(clip(), settings({ showCaption: false }), '', { id: 'y', username: 'A', login: 'a', at: 1 }).caption, '');
});

test('reply text fills every placeholder and leaves unknown ones empty', () => {
  assert.equal(
    fillClipRequestMessage('@{username} "{title}" #{position} {channel} {seconds}s max {max}', {
      username: 'Amy',
      title: 'Big play',
      position: 3,
      channel: 'Pro',
      seconds: 12,
      max: 30,
    }),
    '@Amy "Big play" #3 Pro 12s max 30',
  );
  assert.equal(fillClipRequestMessage('{USERNAME} {Position}{title}', { username: 'Bob' }), 'Bob ');
});

test('each reply has a default in English and Arabic, the command can change it or leave it empty', () => {
  for (const lang of ['en', 'ar']) {
    for (const kind of CLIP_REQUEST_MESSAGE_KINDS) {
      assert.ok(DEFAULT_CLIP_REQUEST_MESSAGES[lang][kind].length > 0, `${lang} ${kind}`);
    }
  }
  assert.equal(clipRequestMessageTemplate(undefined, 'queued', 'ar'), DEFAULT_CLIP_REQUEST_MESSAGES.ar.queued);
  assert.equal(clipRequestMessageTemplate({ messages: { queued: 'mine' } }, 'queued'), 'mine');
  assert.equal(clipRequestMessageTemplate({ messages: { queued: '' } }, 'queued'), '');
  assert.match(DEFAULT_CLIP_REQUEST_MESSAGES.en.queued, /\{position\}/);
  assert.match(DEFAULT_CLIP_REQUEST_MESSAGES.ar.queued, /\{position\}/);
});

test('the skip command comes from enabled clip request commands only', () => {
  const seq = (enabled, clipRequest, type = 'clip_request') => ({ id: 's', name: 'S', enabled, cooldownSeconds: 0, steps: [{ id: 'a', type, clipRequest }] });
  assert.equal(matchClipRequestSkip([seq(true, {})], '  !SkipClip ')?.skipCommand, '!skipclip');
  assert.equal(matchClipRequestSkip([seq(false, {})], '!skipclip'), null);
  assert.equal(matchClipRequestSkip([seq(true, { skipWho: 'off' })], '!skipclip'), null);
  assert.equal(matchClipRequestSkip([seq(true, { skipCommand: '!next' })], '!next')?.skipCommand, '!next');
  assert.equal(matchClipRequestSkip([seq(true, {}, 'video_request')], '!skipclip'), null);
  assert.equal(isClipRequestCommand(seq(true, {})), true);
  assert.equal(isClipRequestCommand(seq(true, {}, 'chat')), false);
});
