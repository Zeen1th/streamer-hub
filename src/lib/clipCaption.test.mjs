import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanHexColor, clipCaptionBackgroundCss, clipCaptionTextShadow, resolveClipCaptionLook } from './clipCaption.ts';

test('a step made before the option keeps the old look: purple band below the clip', () => {
  assert.deepEqual(resolveClipCaptionLook({}), { placement: 'below', background: 'accent', color: '#7c3aed', opacity: 85 });
});

test('fullscreen has no room outside the clip, so above/below go on the matching edge', () => {
  assert.equal(resolveClipCaptionLook({}, true).placement, 'overlay-bottom');
  assert.equal(resolveClipCaptionLook({ placement: 'above' }, true).placement, 'overlay-top');
  assert.equal(resolveClipCaptionLook({ placement: 'overlay-top' }, true).placement, 'overlay-top');
  assert.equal(resolveClipCaptionLook({ placement: 'above' }, false).placement, 'above');
});

test('unknown values fall back, opacity is clamped', () => {
  const look = resolveClipCaptionLook({ placement: 'sideways', background: 'glitter', color: 'red', opacity: 140 });
  assert.equal(look.placement, 'below');
  assert.equal(look.background, 'accent');
  assert.equal(look.color, '#7c3aed');
  assert.equal(look.opacity, 100);
});

test('colors: short hex expands, junk falls back', () => {
  assert.equal(cleanHexColor('#ABC'), '#aabbcc');
  assert.equal(cleanHexColor(' #12ab9F '), '#12ab9f');
  assert.equal(cleanHexColor('rgb(1,2,3)'), '#7c3aed');
});

test('background css: transparent, dark, custom color with opacity', () => {
  assert.equal(clipCaptionBackgroundCss(resolveClipCaptionLook({ background: 'none' })), 'transparent');
  assert.equal(clipCaptionBackgroundCss(resolveClipCaptionLook({ background: 'dark', opacity: 50 })), 'rgba(10, 12, 16, 0.5)');
  assert.equal(clipCaptionBackgroundCss(resolveClipCaptionLook({ background: 'color', color: '#ff0080', opacity: 100 })), 'rgba(255, 0, 128, 1)');
  assert.match(clipCaptionBackgroundCss(resolveClipCaptionLook({})), /linear-gradient/);
});

test('text without a band gets a heavier shadow', () => {
  assert.notEqual(
    clipCaptionTextShadow(resolveClipCaptionLook({ background: 'none' })),
    clipCaptionTextShadow(resolveClipCaptionLook({ background: 'accent' })),
  );
});
