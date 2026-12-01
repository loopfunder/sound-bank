import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkSound, fingerprint, layerStudy, validateSpec, publicationSpec } from '../tools/desk-check/sound.mjs';
import { render } from '../src/synth.js';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const specFor = id => JSON.parse(read('desk/items/' + id + '.json')).spec;
const fixture = id => read('test/fixtures/patches/' + id + '.json');
const seeds = ['x001', 'x002', 'x003'].map(id => JSON.parse(read('sounds/' + id + '.json')));
const refs = seeds.map(p => ({ name: p.id + '.json', key: fingerprint(render(p)) }));

for (const [id, lazyReason] of [['x007', /1 distinct audible voice/], ['x014', /1 onset group/], ['x024', /2 onset group/]]) {
  test(id + ' meets its current tier against fixed seed references', () => {
    const result = checkSound(fixture(id), { expectedId: id, spec: specFor(id), existing: refs });
    assert.ok(result.ok, result.errors.join(', '));
  });
  test(id + ' underdeveloped arrangement passes acoustic validity then fails its craft requirement', () => {
    const spec = specFor(id);
    const { quality, ...acoustic } = spec;
    assert.ok(checkSound(fixture('lazy-' + id), { expectedId: id, spec: acoustic }).ok);
    const result = checkSound(fixture('lazy-' + id), { expectedId: id, spec });
    assert.match(result.errors[0], lazyReason);
  });
}

test('splitting one oscillator into twins or adding inaudible layers cannot build a chord', () => {
  const patch = JSON.parse(fixture('x007'));
  const original = patch.sources[0];
  patch.sources = [original, { ...original, gain: original.gain - 20, start_hz: original.start_hz + 4 },
    { ...patch.sources[2], gain: 10 }];
  assert.equal(layerStudy(patch).voices, 1);
});

test('base quality fields must be complete and bounded', () => {
  const spec = specFor('x007');
  for (const value of [undefined, 0, 9, 1.5]) {
    assert.match(validateSpec({ ...spec, quality: { ...spec.quality, min_voices: value } }), /quality/);
  }
});

test('only exact archived bytes receive historical limits during publication', () => {
  const id = 'x001';
  const text = read('sounds/' + id + '.json');
  const spec = specFor(id);
  const dir = fileURLToPath(new URL('desk/items/', root));
  assert.equal(publicationSpec(text, id, spec, dir).quality, undefined);
  assert.deepEqual(publicationSpec(text + ' ', id, spec, dir), spec);
});

test('relative duration change outside the original fingerprint window still fails distance', () => {
  const p = JSON.parse(fixture('x024'));
  const reference = { name: 'x031.json', key: fingerprint(render(p)) };
  for (const s of p.sources) for (const key of ['delay_ms','attack_ms','hold_ms','release_ms']) s[key] = Math.round(s[key] * 1.12);
  p.duration_ms = Math.round(p.duration_ms * 1.12);
  const result = checkSound(JSON.stringify(p), { spec: specFor('x024'), existing: [reference] });
  assert.match(result.errors[0], /distance.*x031.*needs at least 10/);
});

test('equal-length voices cannot earn envelope contrast by changing gain', () => {
  const p = JSON.parse(fixture('x007'));
  for (const s of p.sources) {
    s.release_ms = 72 - s.attack_ms - s.hold_ms;
  }
  const result = checkSound(JSON.stringify(p), { spec: specFor('x007') });
  assert.match(result.errors[0], /100 percent.*needs at least 150.*short by 50/);
});

test('a quieter commission must also clear a displayed neighbour’s larger distance minimum', () => {
  const p = JSON.parse(fixture('x007'));
  const key = fingerprint(render(p));
  // An equal-color neighbour with a quarter shorter active span scores 7.5.
  const shorter = { ...key, length: Math.round(0.75 * key.length) };
  const peer = { name: 'x031.json', key: shorter };
  const check = minDistance => checkSound(fixture('x007'), {
    spec: specFor('x007'), existing: [{ ...peer, minDistance }],
  });
  assert.ok(check(6).ok);
  assert.match(check(10).errors[0], /distance.*needs at least 10/);
});
