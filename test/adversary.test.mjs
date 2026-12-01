import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkSound, fingerprint, judgeSamples, looksSame, parseSound } from '../tools/desk-check/sound.mjs';
import { render } from '../src/synth.js';

const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
const format = readFileSync(new URL('../docs/FORMAT.md', import.meta.url), 'utf8');
const example = JSON.parse(format.split('```json\n')[1].split('```')[0]);
const kinds = ['click', 'coin', 'jump', 'alarm', 'door', 'impact'];
const waves = ['square', 'triangle', 'noise', 'saw'];
const limits = { kind: 'click', min_ms: 40, max_ms: 2000, min_rms: 900, max_rms: 7600 };

// Construct three independent timelines for each voice: gain, oscillator and
// placement. Use an ordinary (exact, <= 53 bits) unsigned LCG product.
function voice(source) {
  const ramp = source.attack_ms * 16;
  const sustain = source.hold_ms * 16;
  const decay = source.release_ms * 16;
  const count = ramp + sustain + decay;
  const levels = Array.from({ length: count }, (_, t) =>
    Math.min(Math.floor(source.gain * t / ramp), source.gain, Math.floor(source.gain * (count - t) / decay)));
  let phase = 0;
  let state = 0x51f15e5d;
  return levels.map((level, t) => {
    let shape;
    switch (source.wave) {
      case 'square': shape = phase * 2 < 16000 ? 32767 : -32767; break;
      case 'saw': shape = Math.floor(phase * 4096 / 1000) - 32768; break;
      case 'triangle': {
        const rise = Math.min(phase, 16000 - phase);
        shape = Math.ceil(65536 * rise / 8000) - 32768;
        break;
      }
      case 'noise':
        state = (state * 1664525 + 1013904223) % 2 ** 32;
        shape = Math.floor(state / 65536) - 32768;
        break;
    }
    const delta = source.end_hz - source.start_hz;
    phase = (phase + source.start_hz + Math.sign(delta) * Math.floor(Math.abs(delta) * t / (count - 1))) % 16000;
    return Math.trunc(shape * level / 32768);
  });
}

function referenceRender(patch) {
  const layers = patch.sources.map(s => ({ start: s.delay_ms * 16, values: voice(s) }));
  const mix = Array.from({ length: patch.duration_ms * 16 }, (_, t) =>
    layers.reduce((sum, layer) => sum + (layer.values[t - layer.start] ?? 0), 0));
  const distance = [0, 1, 3, 8][patch.filter];
  return Int32Array.from(mix, (v, t) =>
    Math.trunc(((mix[t - distance] || 0) + v + v + (mix[t + distance] || 0)) / 4));
}

const total = a => a.reduce((sum, x) => sum + x, 0);
const squares = a => a.reduce((sum, x) => sum + x * x, 0);
const peakOf = a => a.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0);

function referenceKey(samples) {
  const peak = peakOf(samples);
  const audible = x => Math.abs(x) * 32 >= peak;
  const span = samples.slice(samples.findIndex(audible), samples.findLastIndex(audible) + 1);
  const split = n => Array.from({ length: n }, (_, i) =>
    span.subarray(span.length * i / n, span.length * (i + 1) / n));
  const envelope = split(12).map(a => a.length ? Number(8n * BigInt(squares(a)) / BigInt(a.length * peak * peak)) : 0);
  const color = split(4).flatMap(a => [1, 2, 4, 8, 16, 32, 64].map(lag => {
    const left = a.subarray(0, Math.max(0, a.length - lag));
    const right = a.subarray(lag);
    const norm = squares(left) + squares(right);
    const dot = left.reduce((sum, x, i) => sum + x * right[i], 0);
    return norm ? Number(16n * BigInt(dot) / BigInt(norm)) : 0;
  }));
  return { length: span.length, envelope, color };
}

function referenceCopy(a, b) {
  const lengthGap = Math.abs(a.length - b.length);
  const gap = (x, y) => total(x.map((v, i) => Math.abs(v - y[i])));
  return (lengthGap <= 128 || lengthGap * 20 <= Math.max(a.length, b.length))
    && gap(a.envelope, b.envelope) <= 9 && gap(a.color, b.color) <= 12;
}

function referenceAccept(patch, pcm, spec, copies) {
  if (patch.kind !== spec.kind || patch.duration_ms < spec.min_ms || patch.duration_ms > spec.max_ms) return false;
  const peak = peakOf(pcm);
  const first = pcm.findIndex(x => x !== 0);
  const last = pcm.findLastIndex(x => x !== 0);
  const tail = pcm.length - last - 1;
  if (!peak || peak > 32767 || tail < 320 || tail > 1600 || first > 640 || last - first + 1 < 320) return false;
  const power = BigInt(squares(pcm));
  const n = BigInt(pcm.length);
  if (Math.abs(total(pcm)) > 768 * pcm.length || power < BigInt(spec.min_rms) ** 2n * n
      || power > BigInt(spec.max_rms) ** 2n * n) return false;
  const key = referenceKey(pcm);
  return copies.every(other => !referenceCopy(other, key));
}

test('independent PCM, fingerprint and item decisions for 600 deterministic patches', t => {
  let state = 123456789;
  function integer(n) {
    state = state * 48271 % 2147483647;
    return Math.floor(state * n / 2147483647);
  }
  const seeds = ['x001', 'x002', 'x003'].map(id => read('sounds/' + id + '.json'));
  const refs = seeds.map(seed => referenceKey(referenceRender(seed)));
  const existing = seeds.map(seed => ({ name: seed.id + '.json', key: fingerprint(render(seed)) }));
  let accepted = 0;
  for (let i = 0; i < 600; i++) {
    const duration_ms = 70 + integer(111);
    const kind = kinds[i % kinds.length];
    const spec = { ...limits, kind };
    const patch = { ...example, kind, duration_ms, filter: i % 4,
      sources: Array.from({ length: 1 + integer(4) }, () => {
        const wave = waves[integer(4)];
        const delay_ms = integer(26);
        const attack_ms = 1 + integer(9);
        const hold_ms = integer(12);
        const release_ms = 1 + integer(duration_ms - delay_ms - attack_ms - hold_ms);
        return { wave, delay_ms, attack_ms, hold_ms, release_ms, gain: 1 + integer(25000),
          start_hz: wave === 'noise' ? 0 : 40 + integer(3961), end_hz: wave === 'noise' ? 0 : 40 + integer(3961) };
      }) };
    const pcm = referenceRender(patch);
    assert.deepEqual(render(patch), pcm, 'PCM case ' + i);
    if (peakOf(pcm) > 0 && peakOf(pcm) <= 32767) {
      const got = fingerprint(pcm);
      // JS truncation can return -0. Both signed zeroes represent the same integer bin.
      assert.deepEqual({ ...got, color: got.color.map(x => x || 0) }, referenceKey(pcm), 'fingerprint case ' + i);
    }
    const expected = referenceAccept(patch, pcm, spec, refs);
    const actual = checkSound(JSON.stringify(patch), { expectedId: 'x004', spec, existing });
    assert.equal(actual.ok, expected, 'decision case ' + i);
    if (expected) {
      accepted++;
      assert.equal(actual.stats.rms, Math.floor(Math.sqrt(squares(pcm) / pcm.length)));
      assert.equal(actual.stats.peak, peakOf(pcm));
    }
  }
  t.diagnostic(`${accepted} accepted, ${600 - accepted} rejected`);
  assert.ok(accepted >= 100 && 600 - accepted >= 100, 'exercise both verdicts');
});

test('schema endpoint values survive parsing together with the envelope constraint', () => {
  function parse(changes = {}, source = {}) {
    const p = { ...example, duration_ms: 2000, sources: [{ ...example.sources[0], ...source }], ...changes };
    return parseSound(JSON.stringify(p), p.id);
  }
  for (const id of ['x001', 'x033']) assert.equal(parse({ id }).id, id);
  for (const title of ['0', "Abc 012'()&-", 'T'.repeat(60)]) assert.equal(parse({ title }).title, title);
  for (const title of ['A ', '-A', '0'.repeat(61)]) assert.throws(() => parse({ title }), /title/);
  for (const kind of kinds) assert.equal(parse({ kind }).kind, kind);
  for (const filter of [0, 1, 2, 3]) assert.equal(parse({ filter }).filter, filter);
  const shortest = { attack_ms: 1, hold_ms: 0, release_ms: 1, delay_ms: 0 };
  for (const duration_ms of [40, 2000]) assert.equal(parse({ duration_ms }, shortest).duration_ms, duration_ms);
  for (const wave of waves) {
    for (const hz of wave === 'noise' ? [0] : [40, 4000]) {
      for (const gain of [1, 32767]) parse({}, { wave, start_hz: hz, end_hz: hz, gain });
    }
  }
  for (const field of ['start_hz', 'end_hz']) {
    for (const bad of [39, 4001]) assert.throws(() => parse({}, { [field]: bad }), new RegExp(field));
    assert.throws(() => parse({}, { wave: 'noise', start_hz: 0, end_hz: 0, [field]: 1 }), new RegExp(field));
  }
  for (const count of [1, 8]) parse({ sources: Array(count).fill(example.sources[0]) });
  for (const [field, max] of Object.entries({ attack_ms: 1999, release_ms: 1999, hold_ms: 1998, delay_ms: 1998 })) {
    parse({}, { ...shortest, [field]: max });
    assert.throws(() => parse({}, { ...shortest, [field]: max + 1 }), /envelope/);
    assert.throws(() => parse({}, { ...shortest, [field]: 2001 }), new RegExp(field));
  }
  for (const object of [example, example.sources[0]]) {
    for (const field of Object.keys(object)) {
      const fields = { ...object };
      delete fields[field];
      const p = object === example ? fields : { ...example, sources: [fields] };
      assert.throws(() => parseSound(JSON.stringify(p), 'x004'), /fields/);
    }
  }
  const json = JSON.stringify(example);
  for (const size of [4095, 4096]) assert.equal(parseSound(json.padEnd(size), 'x004').id, 'x004');
  assert.throws(() => parseSound(json.padEnd(4097), 'x004'), /4096/);
  for (const token of ['01', '+1', '-1', '1.0', '1E0']) {
    assert.throws(() => parseSound(json.replace('"filter":1', '"filter":' + token), 'x004'));
  }
});

test('each inclusive sample threshold accepts equality and rejects the adjacent outside unit', () => {
  const frames = 2560;
  const measure = { frames, first: 100, last: 1700, sum: 0, energy: 3000 ** 2 * frames, peak: 10000 };
  function edge(change, outside, reason, spec = limits) {
    assert.equal(judgeSamples({ ...measure, ...change }, spec), null);
    assert.match(judgeSamples({ ...measure, ...change, ...outside }, spec), reason);
  }
  edge({ peak: 32767 }, { peak: 32768 }, /clips/);
  edge({ first: 640 }, { first: 641 }, /leading/);
  edge({ frames: 2400, first: 640, last: 959 }, { last: 958 }, /active/);
  edge({ last: frames - 321 }, { last: frames - 320 }, /at least 20/);
  edge({ last: frames - 1601 }, { last: frames - 1602 }, /more than 100/);
  for (const sign of [-1, 1]) edge({ sum: sign * frames * 768 }, { sum: sign * (frames * 768 + 1) }, /DC/);
  edge({ energy: frames * 900 ** 2 }, { energy: frames * 900 ** 2 - 1 }, /quiet/);
  edge({ energy: frames * 7600 ** 2 }, { energy: frames * 7600 ** 2 + 1 }, /loud/);
  const fixed = { ...limits, min_ms: frames / 16, max_ms: frames / 16 };
  edge({}, { frames: frames - 16 }, /duration/, fixed);
  edge({}, { frames: frames + 16 }, /duration/, fixed);
});

test('fingerprint inequalities on both sides of the 128-sample and 5 percent crossover', () => {
  const key = { length: 1600, envelope: Array(12).fill(0), color: Array(28).fill(0) };
  const different = (a, changes) => ({ ...a, ...changes });
  for (const [long, short, expected] of [[2000, 1872, true], [2000, 1871, false],
    [2560, 2432, true], [2579, 2450, false], [2600, 2470, true], [2600, 2469, false]]) {
    const a = different(key, { length: long });
    const b = different(key, { length: short });
    assert.equal(looksSame(a, b), expected);
    assert.equal(looksSame(b, a), expected);
  }
  for (const [field, limit] of [['envelope', 9], ['color', 12]]) {
    for (const d of [limit - 1, limit, limit + 1]) {
      const candidate = different(key, { [field]: key[field].map((_, i) => i < d ? 1 : 0) });
      assert.equal(looksSame(key, candidate), d <= limit);
    }
  }
});

test('maximum work reservation accepts equality and rejects one fewer iteration', () => {
  const source = { ...example.sources[0], gain: 800, hold_ms: 1900, release_ms: 60 };
  const text = JSON.stringify({ ...example, duration_ms: 2000, sources: Array(8).fill(source) }).padEnd(4096);
  const args = { expectedId: example.id, spec: limits };
  assert.equal(checkSound(text, { ...args, workLimit: 640000 }).ok, true);
  assert.match(checkSound(text, { ...args, workLimit: 639999 }).errors[0], /too large to verify/);
});

test('a real 40 ms patch can meet both 20 ms minima at the same time', () => {
  const patch = { ...example, duration_ms: 40, filter: 1, sources: [{
    ...example.sources[0], attack_ms: 1, hold_ms: 17, release_ms: 2, start_hz: 138, end_hz: 138,
  }] };
  const pcm = referenceRender(patch);
  assert.equal(pcm.findIndex(Boolean), 0);
  assert.equal(pcm.findLastIndex(Boolean), 319);
  const result = checkSound(JSON.stringify(patch), { expectedId: 'x004', spec: read('desk/items/x004.json').spec });
  assert.equal(result.ok, true, result.errors.join(', '));
});

test('all three seed fingerprints are invariant to polarity and allowed metadata and layer ordering', () => {
  for (const id of ['x001', 'x002', 'x003']) {
    const seed = read('sounds/' + id + '.json');
    const original = referenceRender(seed);
    const key = referenceKey(original);
    const padded = new Int32Array(original.length + 32);
    padded.set(original.map(v => -v), 16);
    assert.ok(looksSame(fingerprint(padded), key));
    const copy = { ...seed, id: 'x004', title: 'Pad', sources: [...seed.sources].reverse() };
    const options = { expectedId: copy.id, spec: read('desk/items/' + id + '.json').spec };
    assert.ok(checkSound(JSON.stringify(copy), options).ok);
    const result = checkSound(JSON.stringify(copy), { ...options, existing: [{ name: id + '.json', key }] });
    assert.match(result.errors[0], /copy/);
  }
});

test('honest renders at both duration endpoints of every open item', () => {
  const existing = ['x001', 'x002', 'x003'].map(id => ({
    name: id + '.json', key: referenceKey(referenceRender(read('sounds/' + id + '.json'))),
  }));
  for (let i = 4; i <= 33; i++) {
    const id = 'x' + String(i).padStart(3, '0');
    const spec = read('desk/items/' + id + '.json').spec;
    for (const duration_ms of [spec.min_ms, spec.max_ms]) {
      // The shortest patch uses exactly 20 ms for the tone and 20 ms for its tail.
      const short = duration_ms === 40;
      const source = { ...example.sources[0], attack_ms: 1, hold_ms: short ? 17 : duration_ms - 40,
        release_ms: short ? 2 : 10, start_hz: 138, end_hz: short ? 138 : 480 };
      const patch = { ...example, id, kind: spec.kind, duration_ms, sources: [source] };
      assert.ok(referenceAccept(patch, referenceRender(patch), spec, existing.map(e => e.key)), id + ' reference');
      const result = checkSound(JSON.stringify(patch), { expectedId: id, spec, existing });
      assert.ok(result.ok, id + ' ' + result.errors.join(', '));
    }
  }
});

test('trimming includes the first exact cutoff sample and bins short quarters independently', () => {
  for (const peak of [31, 32, 33, 64, 32767]) {
    const cutoff = Math.ceil(peak / 32);
    const samples = Int32Array.of(cutoff - 1, cutoff, 0, -peak, 0, 0, -cutoff, 1 - cutoff);
    const expected = referenceKey(samples);
    assert.equal(expected.length, 6);
    const got = fingerprint(samples);
    assert.deepEqual({ ...got, color: got.color.map(x => x || 0) }, expected);
  }
});

test('allowed JSON escapes and whitespace retain meaning; out-of-schema depth stops at level four', () => {
  const json = JSON.stringify(example);
  const escaped = json.replace('"id"', '"\\u0069d"').replace('"Soft Toggle"', '"Soft\\u0020Toggle"');
  assert.deepEqual(parseSound(' \r\n\t' + escaped, 'x004'), example);
  for (const depth of [4, 16, 512]) {
    const json = '['.repeat(depth) + '0' + ']'.repeat(depth);
    assert.throws(() => parseSound(json, 'x004'), /nesting deeper than 3 at character 3/);
  }
});
