import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFolder,
  allFolders,
  cleanFolderName,
  groupRowsByFolder,
  nextFolderName,
  nudgeFolder,
  removeFolderFromList,
  renameFolderInList,
  rowsInFolder,
} from './commandFolders.ts';

const rows = [
  { id: 'a', folder: 'Games' },
  { id: 'b' },
  { id: 'c', folder: 'games ' },
  { id: 'd', folder: 'Sounds' },
  { id: 'e', folder: '' },
];

test('names are trimmed, spaces collapsed, length capped', () => {
  assert.equal(cleanFolderName('  My    games  '), 'My games');
  assert.equal(cleanFolderName(42), '');
  assert.equal(cleanFolderName('x'.repeat(60)).length, 40);
});

test('folders a command names show up even when the page never saved them, without case twins', () => {
  assert.deepEqual(allFolders(['Empty', 'GAMES'], rows), ['Empty', 'GAMES', 'Sounds']);
});

test('rows are split into folders and loose rows; a folder matches without case', () => {
  const { sections, loose } = groupRowsByFolder(['Empty', 'Games', 'Sounds'], rows);
  assert.deepEqual(sections.map((s) => [s.name, s.rows.map((r) => r.id)]), [['Empty', []], ['Games', ['a', 'c']], ['Sounds', ['d']]]);
  assert.deepEqual(loose.map((r) => r.id), ['b', 'e']);
  assert.deepEqual(groupRowsByFolder(['Empty', 'Games'], rows, true).sections.map((s) => s.name), ['Games']);
});

test('a command whose folder is not in the list stays loose', () => {
  assert.deepEqual(groupRowsByFolder([], rows).loose.length, rows.length);
});

test('add, unique default names, rename, remove, reorder', () => {
  assert.deepEqual(addFolder(['A'], ' a '), ['A']);
  assert.deepEqual(addFolder(['A'], 'B'), ['A', 'B']);
  assert.deepEqual(addFolder(['A'], '  '), ['A']);
  assert.equal(nextFolderName(['New folder', 'New folder 2'], 'New folder'), 'New folder 3');
  assert.equal(nextFolderName([], 'مجلد جديد'), 'مجلد جديد');
  assert.deepEqual(renameFolderInList(['A', 'B'], 'a', 'C'), ['C', 'B']);
  assert.deepEqual(renameFolderInList(['A', 'B'], 'A', 'a'), ['a', 'B'], 'changing only the case is allowed');
  assert.equal(renameFolderInList(['A', 'B'], 'A', 'b'), null);
  assert.equal(renameFolderInList(['A'], 'A', ' '), null);
  assert.deepEqual(removeFolderFromList(['A', 'B'], 'b'), ['A']);
  assert.deepEqual(nudgeFolder(['A', 'B', 'C'], 'C', -1), ['A', 'C', 'B']);
  assert.deepEqual(nudgeFolder(['A', 'B'], 'A', -1), ['A', 'B']);
});

test('rowsInFolder finds the members to rename or empty', () => {
  assert.deepEqual(rowsInFolder(rows, 'GAMES').map((r) => r.id), ['a', 'c']);
});
