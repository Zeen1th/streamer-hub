import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LAYOUT,
  LAYOUT_PRESETS,
  WIDGETS,
  normalizeLayout,
  addWidget,
  removeWidget,
  resizeWidget,
  moveWidget,
  nudgeWidget,
  setWidgetConfig,
  availableWidgets,
} from './homeLayout.ts';

const ids = (items) => items.map((i) => i.id);

test('default layout and presets only use known widgets once each, at sizes the widget supports', () => {
  const known = new Set(WIDGETS.map((w) => w.id));
  for (const layout of [DEFAULT_LAYOUT, ...LAYOUT_PRESETS.map((p) => p.items)]) {
    assert.equal(new Set(ids(layout)).size, layout.length);
    for (const i of layout) {
      assert.ok(known.has(i.id), i.id);
      assert.ok(WIDGETS.find((w) => w.id === i.id).sizes.includes(i.size), `${i.id} @ ${i.size}`);
    }
  }
});

test('normalizeLayout drops unknown and duplicate widgets and repairs bad sizes', () => {
  const out = normalizeLayout([
    { id: 'counter', size: 8 },
    { id: 'counter', size: 4 },
    { id: 'nope', size: 4 },
    { id: 'title', size: 5 },
    null,
    { id: 'feed', size: 4, config: { tab: 'x', bad: 3 } },
  ]);
  assert.deepEqual(ids(out), ['counter', 'title', 'feed']);
  assert.equal(out[0].size, 8);
  assert.equal(out[1].size, 4);
  assert.deepEqual(out[2].config, { tab: 'x' });
});

test('normalizeLayout falls back to the default for non-arrays but keeps an empty layout empty', () => {
  assert.deepEqual(ids(normalizeLayout(undefined)), ids(DEFAULT_LAYOUT));
  assert.deepEqual(ids(normalizeLayout('x')), ids(DEFAULT_LAYOUT));
  assert.deepEqual(normalizeLayout([]), []);
});

test('add, remove, resize and configure widgets', () => {
  let items = [{ id: 'counter', size: 6 }];
  items = addWidget(items, 'feed');
  items = addWidget(items, 'feed');
  assert.deepEqual(ids(items), ['counter', 'feed']);
  assert.equal(items[1].size, 4);
  items = resizeWidget(items, 'feed', 8);
  assert.equal(items[1].size, 8);
  items = setWidgetConfig(items, 'feed', { a: '1' });
  items = setWidgetConfig(items, 'feed', { b: '2' });
  assert.deepEqual(items[1].config, { a: '1', b: '2' });
  items = removeWidget(items, 'counter');
  assert.deepEqual(ids(items), ['feed']);
  assert.ok(availableWidgets(items).every((w) => w.id !== 'feed'));
  assert.equal(availableWidgets(items).length, WIDGETS.length - 1);
});

test('move and nudge reorder without losing widgets', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, size: 4 }));
  assert.deepEqual(ids(moveWidget(items, 'd', 'b')), ['a', 'd', 'b', 'c']);
  assert.deepEqual(ids(moveWidget(items, 'a', 'c')), ['b', 'c', 'a', 'd']);
  assert.deepEqual(ids(moveWidget(items, 'a', 'a')), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(nudgeWidget(items, 'b', -1)), ['b', 'a', 'c', 'd']);
  assert.deepEqual(ids(nudgeWidget(items, 'a', -1)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(nudgeWidget(items, 'd', 1)), ['a', 'b', 'c', 'd']);
});

import {
  normalizeCustomPresets as ncp,
  saveCustomPreset,
  renameCustomPreset,
  removeCustomPreset,
  sameLayout,
  MAX_CUSTOM_PRESETS,
} from './homeLayout.ts';

const lay = [{ id: 'pulse', size: 12 }, { id: 'feed', size: 4, config: { tab: 'x' } }];

test('custom presets: save, overwrite by name, rename, remove', () => {
  let list = saveCustomPreset([], '  Late   night ', lay, 'a');
  assert.deepEqual(list.map((p) => [p.id, p.name]), [['a', 'Late night']]);
  assert.deepEqual(list[0].items[1].config, { tab: 'x' });
  list = saveCustomPreset(list, 'late NIGHT', [{ id: 'title', size: 4 }], 'b');
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].items.map((i) => i.id), ['title']);
  list = saveCustomPreset(list, 'Games', lay, 'c');
  assert.equal(renameCustomPreset(list, 'c', 'late night')[1].name, 'Games', 'cannot take another preset name');
  assert.equal(renameCustomPreset(list, 'c', '   ')[1].name, 'Games');
  assert.equal(renameCustomPreset(list, 'c', 'Ranked')[1].name, 'Ranked');
  assert.deepEqual(removeCustomPreset(list, 'a').map((p) => p.id), ['c']);
});

test('custom presets: empty names are refused and the list has a limit', () => {
  assert.deepEqual(saveCustomPreset([], '   ', lay, 'a'), []);
  let list = [];
  for (let i = 0; i < MAX_CUSTOM_PRESETS + 3; i++) list = saveCustomPreset(list, `P${i}`, lay, `id${i}`);
  assert.equal(list.length, MAX_CUSTOM_PRESETS);
});

test('custom presets: stored junk is cleaned', () => {
  const out = ncp([null, { id: 'a', name: 'A', items: [{ id: 'nope' }, { id: 'feed', size: 4 }] }, { id: 'a', name: 'dup', items: [] }, { id: 'b', name: '', items: [] }, 'x']);
  assert.deepEqual(out, [{ id: 'a', name: 'A', items: [{ id: 'feed', size: 4 }] }]);
  assert.deepEqual(ncp('nope'), []);
});

test('sameLayout ignores widget settings', () => {
  assert.equal(sameLayout(lay, [{ id: 'pulse', size: 12 }, { id: 'feed', size: 4 }]), true);
  assert.equal(sameLayout(lay, [{ id: 'pulse', size: 8 }, { id: 'feed', size: 4 }]), false);
});
