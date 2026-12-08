import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommandOrder, moveCommands, nudgeCommand } from './commandOrder.ts';

const ids = (rows) => rows.map((r) => r.id);
const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));

test('no saved order keeps the natural order', () => {
  assert.deepEqual(ids(applyCommandOrder(rows, [])), ['a', 'b', 'c', 'd']);
});

test('saved order wins, and commands it does not know (new ones) come last in natural order', () => {
  assert.deepEqual(ids(applyCommandOrder(rows, ['c', 'a'])), ['c', 'a', 'b', 'd']);
});

test('ids of deleted commands in the saved order are ignored', () => {
  assert.deepEqual(ids(applyCommandOrder(rows, ['gone', 'd', 'b'])), ['d', 'b', 'a', 'c']);
});

test('move one before another', () => {
  assert.deepEqual(moveCommands(['a', 'b', 'c', 'd'], ['d'], 'b', 'before'), ['a', 'd', 'b', 'c']);
});

test('move one after another', () => {
  assert.deepEqual(moveCommands(['a', 'b', 'c', 'd'], ['a'], 'c', 'after'), ['b', 'c', 'a', 'd']);
});

test('several move together and keep their own order', () => {
  assert.deepEqual(moveCommands(['a', 'b', 'c', 'd', 'e'], ['d', 'a'], 'c', 'after'), ['b', 'c', 'a', 'd', 'e']);
});

test('dropping onto itself changes nothing', () => {
  assert.deepEqual(moveCommands(['a', 'b', 'c'], ['b'], 'b', 'before'), ['a', 'b', 'c']);
});

test('no target puts them at the end', () => {
  assert.deepEqual(moveCommands(['a', 'b', 'c'], ['a'], null, 'after'), ['b', 'c', 'a']);
});

test('nudge swaps with the neighbour in the same list, not across folders', () => {
  // the order is global, but up/down step over the visible neighbour only
  assert.deepEqual(nudgeCommand(['a', 'x', 'b', 'c'], ['a', 'b', 'c'], 'b', -1), ['b', 'x', 'a', 'c']);
  assert.deepEqual(nudgeCommand(['a', 'b', 'c'], ['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
  assert.deepEqual(nudgeCommand(['a', 'b', 'c'], ['a', 'b', 'c'], 'a', -1), ['a', 'b', 'c']);
});
