import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTwitchClipLink, parseTwitchClipUrl, twitchClipUrl } from './twitchClipLink.ts';

const OLD = 'AwkwardHelplessSalamanderSwiftRage';
const NEW = 'BrightTenderOkapiKappa-x9Yz_AbCdEf12';

test('every Twitch clip link form gives the slug', () => {
  const forms = [
    `https://clips.twitch.tv/${OLD}`,
    `http://clips.twitch.tv/${OLD}`,
    `clips.twitch.tv/${OLD}`,
    `https://clips.twitch.tv/${OLD}?tt_medium=clips_api`,
    `https://clips.twitch.tv/embed?clip=${OLD}&parent=example.com`,
    `https://www.twitch.tv/somechannel/clip/${OLD}`,
    `https://twitch.tv/somechannel/clip/${OLD}?filter=clips&range=7d&sort=time`,
    `https://m.twitch.tv/somechannel/clip/${OLD}`,
    `https://m.twitch.tv/clip/${OLD}`,
    `m.twitch.tv/clip/${OLD}/`,
    `<https://clips.twitch.tv/${OLD}>`,
    `https://clips.twitch.tv/${OLD}.`,
  ];
  for (const form of forms) {
    assert.equal(parseTwitchClipUrl(form)?.slug, OLD, form);
  }
});

test('new style slugs with dashes and underscores are kept whole', () => {
  assert.equal(parseTwitchClipUrl(`https://clips.twitch.tv/${NEW}`)?.slug, NEW);
  assert.equal(parseTwitchClipUrl(`https://www.twitch.tv/x_streamer_99/clip/${NEW}`)?.slug, NEW);
});

test('the channel in the link is read, in lower case', () => {
  assert.deepEqual(parseTwitchClipUrl(`https://www.twitch.tv/SomeChannel/clip/${OLD}`), { slug: OLD, channel: 'somechannel' });
  assert.equal(parseTwitchClipUrl(`https://clips.twitch.tv/${OLD}`)?.channel, undefined);
});

test('links that are not clips are refused', () => {
  const bad = [
    '',
    'hello there',
    'https://www.twitch.tv/somechannel',
    'https://www.twitch.tv/videos/123456789',
    'https://www.twitch.tv/somechannel/videos',
    'https://www.twitch.tv/somechannel/clips',
    'https://clips.twitch.tv/',
    'https://clips.twitch.tv/create',
    'https://clips.twitch.tv/embed',
    'https://clips.twitch.tv/embed?clip=',
    `https://clips.twitch.tv/${OLD}/extra`,
    `https://youtube.com/watch?v=${OLD}`,
    `https://youtu.be/dQw4w9WgXcQ`,
    `https://evil-twitch.tv/somechannel/clip/${OLD}`,
    `https://clips.twitch.tv.evil.com/${OLD}`,
    `ftp://clips.twitch.tv/${OLD}`,
    'https://clips.twitch.tv/a',
    `https://clips.twitch.tv/${'x'.repeat(120)}`,
    `https://clips.twitch.tv/bad%20slug`,
  ];
  for (const text of bad) {
    assert.equal(parseTwitchClipLink(text), null, text);
  }
});

test('the first clip link in a chat line wins, with text around it', () => {
  assert.equal(parseTwitchClipLink(`look at this https://clips.twitch.tv/${OLD} lol`)?.slug, OLD);
  assert.equal(parseTwitchClipLink(`https://youtu.be/dQw4w9WgXcQ then clips.twitch.tv/${NEW}`)?.slug, NEW);
  assert.equal(parseTwitchClipLink(undefined), null);
});

test('the clip page url is built from the slug', () => {
  assert.equal(twitchClipUrl(OLD), `https://clips.twitch.tv/${OLD}`);
});
