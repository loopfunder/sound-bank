import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { buildAllItems } from '../make-items.mjs';
import { loadProject, matchSlot } from '../lib/common.mjs';
import { validateSpec } from '../sound.mjs';

const root = new URL('../../../', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, root), 'utf8'));

test('all item files match generation and define ten contribution pads in each tier', () => {
  const project = loadProject(new URL('desk/project.json', root));
  const items = buildAllItems();
  assert.equal(items.length, 33);
  assert.equal(readdirSync(new URL('desk/items/', root)).length, 33);
  assert.equal(project.slug, 'sound-bank');
  const paths = new Set();
  for (const [i, item] of items.entries()) {
    const id = `x${String(i + 1).padStart(3, '0')}`;
    assert.deepEqual(read(`desk/items/${id}.json`), item);
    assert.equal(item.item_id, id);
    assert.equal(item.slot_path, `sounds/${id}.json`);
    assert.equal(matchSlot(project, item.slot_path).itemId, id);
    assert.equal(paths.has(item.slot_path), false);
    paths.add(item.slot_path);
    assert.equal(validateSpec(item.spec), null);
    assert.ok(item.brief.includes(item.slot_path) && item.acceptance.includes('ACCEPTED'));
    assert.deepEqual(item.depends_on, []);
    assert.equal(item.check_kind, 'auto');
    const tierIndex = i < 3 ? i : Math.floor((i - 3) / 10);
    const { detail } = item;
    assert.deepEqual(Object.keys(detail).sort(), ['effort', 'needs', 'preview', 'summary', 'tier']);
    assert.deepEqual(Object.keys(detail.effort).sort(), ['minutes', 'model', 'why']);
    assert.equal(detail.tier, ['starter', 'standard', 'showcase'][tierIndex]);
    assert.equal(item.points, [1, 3, 6][tierIndex]);
    assert.equal(detail.effort.model, ['light', 'standard', 'heavy'][tierIndex]);
    assert.ok(Number.isInteger(detail.effort.minutes) && detail.effort.minutes >= 1 && detail.effort.minutes <= 600);
    assert.ok(detail.effort.why.length > 0 && detail.effort.why.length <= 200 && !detail.effort.why.includes('\n'));
    assert.ok(detail.summary.length >= 20 && detail.summary.length <= 600);
    assert.ok(item.brief.includes(detail.summary));
    assert.equal(detail.preview, `thumbs/${i < 3 ? '' : 'slot-'}${id}.svg`);
    assert.ok(detail.needs.length >= 1 && detail.needs.length <= 8);
    assert.ok(detail.needs.every(line => line.length > 0 && line.length <= 120 && !line.includes('\n')));
    assert.ok(item.acceptance.includes(detail.tier));
    assert.ok(item.spec.quality.min_distance > 0, 'distance must apply even to starter pads');
  }
  assert.equal(new Set(items.map(item => item.detail.summary)).size, 33);
  for (const path of ['sounds/x000.json', 'sounds/x034.json', 'sounds/index.json', 'sounds/X001.json', 'sounds/x004.json\n']) {
    assert.equal(matchSlot(project, path), null);
  }
});

test('the desk vocabulary meets the desk contract', () => {
  const words = read('desk/words.json');
  assert.deepEqual(Object.keys(words).sort(),
    ['built_many', 'built_one', 'item_many', 'item_one', 'site_label', 'slug', 'summary', 'title', 'whole_name']);
  assert.equal(words.slug, 'sound-bank');
  assert.match(words.summary, /^[A-Za-z0-9 -]+\. [A-Za-z0-9 -]+\.$/);
  for (const [key, value] of Object.entries(words)) {
    if (key === 'summary') continue;
    assert.match(value, /^[A-Za-z0-9 -]+$/);
    assert.ok(value.split(' ').every((word) => word.length >= 1 && word.length <= 30));
    assert.ok(value.length <= (key === 'site_label' ? 40 : 30));
  }
});
