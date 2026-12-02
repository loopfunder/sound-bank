import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeThumbs } from '../tools/make-thumbs.mjs';

test('a commissioned preview becomes the rendered sound and returns to a sketch on reopening', () => {
  const root = mkdtempSync(join(tmpdir(), 'patch-plate-'));
  const item = { item_id: 'x008', title: 'Test bell', spec: { kind: 'coin' },
    detail: { preview: 'thumbs/slot-x008.svg', tier: 'starter' } };
  const patch = { id: 'x008', title: 'Bell & Tap', kind: 'coin', duration_ms: 90, filter: 0,
    sources: [{ wave: 'triangle', gain: 9000, delay_ms: 1, start_hz: 300, end_hz: 600,
      attack_ms: 1, hold_ms: 10, release_ms: 40 }] };
  const read = (name) => readFileSync(join(root, 'thumbs', name), 'utf8');
  try {
    makeThumbs(root, [item], []);
    const ghost = read('slot-x008.svg');
    assert.match(ghost, /starter/i);
    assert.match(ghost, /x008 \/ pickup/);
    makeThumbs(root, [item], [{patch}]);
    const plate = read('x008.svg');
    assert.equal(plate, read('slot-x008.svg'));
    assert.match(plate, /x008 \/ pickup/);
    assert.notEqual(plate, ghost);
    assert.ok(Buffer.byteLength(plate) < 20000);
    makeThumbs(root, [item], [{patch}], {check:true});
    const delayed = {...patch, sources: [{...patch.sources[0], delay_ms: 15}]};
    makeThumbs(root, [item], [{patch:delayed}]);
    assert.notEqual(read('x008.svg'), plate);
    makeThumbs(root, [item], []);
    assert.equal(read('slot-x008.svg'), ghost);
    assert.throws(() => read('x008.svg'), /ENOENT/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
