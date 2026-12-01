import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildSoundsIndex } from '../tools/registry/registry-format.mjs';

const seedText = readFileSync(new URL('../sounds/x001.json', import.meta.url), 'utf8');
const spec = { kind: 'click', min_ms: 40, max_ms: 260, min_rms: 900, max_rms: 7600 };
const listed = ['x001','x004'].map(item_id => ({ item_id, detail: { summary: 'An illustrated pad for a collection test.' } }));

test('catalogue attaches the matching brief and lists only unfilled non-seed pads', () => {
  const entries = [{ file: 'x004.json', text: seedText.replace('x001','x004') }];
  const full = buildSoundsIndex(entries, () => spec, listed);
  assert.deepEqual(full.sounds[0].detail, listed[1].detail);
  assert.deepEqual(full.openItems, []);
  const reopened = buildSoundsIndex([], () => spec, listed);
  assert.deepEqual(reopened.openItems, [listed[1]]);
});
