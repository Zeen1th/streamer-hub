import assert from 'node:assert/strict';
import test from 'node:test';
import {
  insertByTime,
  passesPlatformSwitches,
  platformIconsVisible,
  platformOf,
  tiktokEventText,
} from './chatPlatforms.ts';
import { applyChatFilters } from './chatOverlayFilters.ts';
import {
  createDefaultChatOverlaySettings,
  createDefaultPlatformSettings,
  normalizeChatOverlayMessage,
  normalizeChatOverlaySettings,
} from './chatOverlay.ts';

const tw = (id, sentAtMs) => ({ id, platform: 'twitch', sentAtMs });
const tt = (id, sentAtMs, extra = {}) => ({ id, platform: 'tiktok', sentAtMs, ...extra });
const ids = (list) => list.map((m) => m.id).join(',');

// --- ordering ---------------------------------------------------------------

test('merges lines in send-time order when a TikTok line arrives late', () => {
  let list = [];
  list = insertByTime(list, tw('a', 1000));
  list = insertByTime(list, tw('c', 3000));
  list = insertByTime(list, tt('b', 2000));
  assert.equal(ids(list), 'a,b,c');
});

test('appends lines without a send time, and lines far older than the newest', () => {
  let list = [tw('a', 100_000), tw('b', 200_000)];
  list = insertByTime(list, { id: 'x', platform: 'tiktok' });
  assert.equal(ids(list), 'a,b,x');
  list = insertByTime([tw('a', 100_000), tw('b', 200_000)], tt('old', 1000));
  assert.equal(ids(list), 'a,b,old', 'older than the 30 s window goes to the end');
});

test('equal send times keep arrival order', () => {
  const list = insertByTime([tw('a', 1000), tw('b', 2000)], tt('c', 2000));
  assert.equal(ids(list), 'a,b,c');
});

test('does not mutate the list it was given', () => {
  const list = [tw('a', 1000), tw('b', 3000)];
  insertByTime(list, tt('c', 2000));
  assert.equal(ids(list), 'a,b');
});

// --- icons ------------------------------------------------------------------

test('platform icons: auto only when the chat is really mixed', () => {
  const none = { twitch: false, tiktok: false };
  assert.equal(platformIconsVisible('auto', { twitch: true, tiktok: false }, [tw('a', 1)]), false);
  assert.equal(platformIconsVisible('auto', { twitch: true, tiktok: true }, []), true);
  assert.equal(platformIconsVisible('auto', none, [tw('a', 1), tt('b', 2)]), true);
  assert.equal(platformIconsVisible('always', none, []), true);
  assert.equal(platformIconsVisible('never', { twitch: true, tiktok: true }, [tw('a', 1), tt('b', 2)]), false);
});

test('a line without a platform is Twitch', () => {
  assert.equal(platformOf({}), 'twitch');
  assert.equal(platformOf(null), 'twitch');
  assert.equal(platformOf({ platform: 'tiktok' }), 'tiktok');
});

// --- event text ---------------------------------------------------------------

test('event lines read naturally in English and Arabic', () => {
  assert.equal(tiktokEventText('gift', { count: 5, label: 'Rose', lang: 'en' }), 'sent Rose ×5');
  assert.equal(tiktokEventText('gift', { count: 1, lang: 'en' }), 'sent a gift');
  assert.equal(tiktokEventText('like', { count: 1, lang: 'en' }), 'sent a like');
  assert.equal(tiktokEventText('gift', { count: 5, label: 'Rose', lang: 'ar' }), 'أرسل «\u2068Rose\u2069» \u2066×5\u2069');
  assert.equal(tiktokEventText('like', { count: 3, lang: 'ar' }), 'أرسل إعجابات \u2066×3\u2069');
  assert.equal(tiktokEventText('follow', { lang: 'ar' }), 'تابع الحساب');
  assert.equal(tiktokEventText('join', { lang: 'ar' }), 'انضم إلى البث');
});

// --- switches and filters ---------------------------------------------------------

test('defaults: TikTok shown, icons auto before the name, only gifts as event lines', () => {
  const p = createDefaultPlatformSettings();
  assert.equal(p.showTikTok, true);
  assert.equal(p.iconMode, 'auto');
  assert.equal(p.iconPosition, 'name');
  assert.deepEqual(p.tiktokEvents, { gifts: true, follows: false, likes: false, joins: false });
  assert.equal(p.twitchNameColor, '');
  assert.equal(p.tiktokNameColor, '');
});

test('settings saved before TikTok existed get the platform defaults', () => {
  const old = createDefaultChatOverlaySettings();
  delete old.platforms;
  const normalized = normalizeChatOverlaySettings(old);
  assert.deepEqual(normalized.platforms, createDefaultPlatformSettings());
});

test('bad platform values fall back to defaults', () => {
  const s = normalizeChatOverlaySettings({
    ...createDefaultChatOverlaySettings(),
    platforms: { showTikTok: 'yes', iconMode: 'sometimes', iconPosition: 'top', tiktokEvents: { likes: true } },
  });
  assert.equal(s.platforms.showTikTok, true);
  assert.equal(s.platforms.iconMode, 'auto');
  assert.equal(s.platforms.iconPosition, 'name');
  assert.equal(s.platforms.tiktokEvents.likes, true);
  assert.equal(s.platforms.tiktokEvents.gifts, true);
});

test('platform switches: show TikTok and per-event toggles', () => {
  const p = createDefaultPlatformSettings();
  assert.equal(passesPlatformSwitches(tw('a', 1), { ...p, showTikTok: false }), true);
  assert.equal(passesPlatformSwitches(tt('a', 1), { ...p, showTikTok: false }), false);
  assert.equal(passesPlatformSwitches(tt('a', 1), p), true);
  assert.equal(passesPlatformSwitches(tt('g', 1, { eventKind: 'gift' }), p), true);
  assert.equal(passesPlatformSwitches(tt('j', 1, { eventKind: 'join' }), p), false);
  assert.equal(passesPlatformSwitches(tt('j', 1, { eventKind: 'join' }), { ...p, tiktokEvents: { ...p.tiktokEvents, joins: true } }), true);
});

test('chat filters hide TikTok when it is off, and event lines skip word filters', () => {
  const settings = createDefaultChatOverlaySettings();
  const filters = { ...settings.filters, hideBots: false, hideCommands: true, blockedWords: ['rose'] };
  const off = applyChatFilters({ username: 'a', message: 'hi', platform: 'tiktok' }, filters, { ...settings.platforms, showTikTok: false });
  assert.equal(off.visible, false);
  const gift = applyChatFilters({ username: 'a', message: 'sent Rose x5', platform: 'tiktok', eventKind: 'gift' }, filters, settings.platforms);
  assert.equal(gift.visible, true);
  const like = applyChatFilters({ username: 'a', message: 'sent 3 likes', platform: 'tiktok', eventKind: 'like' }, filters, settings.platforms);
  assert.equal(like.visible, false);
  const blocked = applyChatFilters(
    { username: 'troll', message: 'sent Rose', platform: 'tiktok', eventKind: 'gift' },
    { ...filters, blockedUsernames: ['troll'] },
    settings.platforms,
  );
  assert.equal(blocked.visible, false);
});

test('Twitch lines are untouched by the TikTok switches', () => {
  const settings = createDefaultChatOverlaySettings();
  const result = applyChatFilters({ username: 'a', message: 'hello' }, { ...settings.filters, hideBots: false }, { ...settings.platforms, showTikTok: false });
  assert.equal(result.visible, true);
});

// --- message normalization ---------------------------------------------------------

test('normalizes the TikTok fields of a chat line', () => {
  const m = normalizeChatOverlayMessage({
    id: 'tt-1',
    username: 'Khaled',
    message: 'sent Rose x5',
    platform: 'tiktok',
    eventKind: 'gift',
    eventCount: 5,
    eventLabel: 'Rose',
    eventImageUrl: 'https://p16.example/rose.png',
    sentAtMs: 1_765_000_000_000,
  });
  assert.equal(m.platform, 'tiktok');
  assert.equal(m.eventKind, 'gift');
  assert.equal(m.eventCount, 5);
  assert.equal(m.eventLabel, 'Rose');
  assert.equal(m.sentAtMs, 1_765_000_000_000);
});

test('a line without a platform is normalized as Twitch with no event', () => {
  const m = normalizeChatOverlayMessage({ id: '1', username: 'a', message: 'hi', eventKind: 'explode' });
  assert.equal(m.platform, 'twitch');
  assert.equal(m.eventKind, undefined);
});
