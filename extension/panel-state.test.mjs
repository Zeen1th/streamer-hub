import test from 'node:test';
import assert from 'node:assert/strict';
import { initials, viewState, STALE_MS } from './panel-state.js';

test('a channel without a linked board is explained, not shown as empty', () => {
  assert.equal(viewState({ linked: false }, 1), 'unlinked');
  assert.equal(viewState(null, 1), 'unlinked');
});

test('linked but nobody credited yet reads as empty', () => {
  assert.equal(viewState({ linked: true, rows: [], at: 1 }, 2), 'empty');
});

test('an old board is marked stale, a fresh one shows the rows', () => {
  assert.equal(viewState({ linked: true, rows: [{}], at: 1 }, STALE_MS + 2), 'stale');
  assert.equal(viewState({ linked: true, rows: [{}], at: 1 }, 2), 'rows');
});

test('initials fall back to the first letter of the name', () => {
  assert.equal(initials('IIBARNE'), 'II');
  assert.equal(initials('  '), '?');
  assert.equal(initials('a'), 'A');
});
