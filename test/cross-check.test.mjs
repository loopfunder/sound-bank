import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

const spec = { kind: 'click', min_ms: 40, max_ms: 2000, min_rms: 900, max_rms: 7600 };
const tone = { wave: 'triangle', gain: 8500, start_hz: 640, end_hz: 320, delay_ms: 0, attack_ms: 2, hold_ms: 9, release_ms: 54 };
const patch = { id: 'x004', title: 'Soft Toggle', kind: 'click', duration_ms: 90, filter: 1, sources: [tone] };

// Direct sample formula instead of accumulating phase. Deliberately use BigInt
// for the noise recurrence, and build each complete voice before summing.
function reference(p) {
  const samples = p.duration_ms * 16;
  const voices = p.sources.map((source) => {
    const { wave, gain, start_hz, end_hz } = source;
    const delay = source.delay_ms * 16;
    const ramp = source.attack_ms * 16;
    const hold = source.hold_ms * 16;
    const fade = source.release_ms * 16;
    const length = ramp + hold + fade;
    let random = 0x51f15e5dn;
    return Array.from({ length }, (_, i) => {
      let shape;
      if (wave === 'noise') {
        random = (1664525n * random + 1013904223n) % 4294967296n;
        shape = Number(random / 65536n) - 32768;
      } else {
        const phase = Array.from({ length: i }, (_, j) =>
          start_hz + Math.trunc((end_hz - start_hz) * j / (length - 1)))
          .reduce((sum, hz) => sum + hz, 0) % 16000;
        if (wave === 'triangle') shape = 32768 - Math.floor(65536 * Math.abs(8000 - phase) / 8000);
        if (wave === 'square') shape = phase < 8000 ? 32767 : -32767;
        if (wave === 'saw') shape = Math.floor(phase * 65536 / 16000) - 32768;
      }
      const level = i < ramp ? Math.trunc(gain * i / ramp)
        : i < ramp + hold ? gain
          : Math.trunc(gain * (length - i) / fade);
      return [i + delay, Math.trunc(shape * level / 32768)];
    });
  });
  const mix = Array(samples).fill(0);
  for (const voice of voices) for (const [i, value] of voice) mix[i] += value;
  const stride = [0, 1, 3, 8][p.filter];
  return mix.map((value, i) => stride ? (Math.trunc((value * 2 + (mix[i - stride] ?? 0) + (mix[i + stride] ?? 0)) / 4) || 0) : value);
}

async function implementations() {
  for (const path of ['../src/synth.js', '../tools/desk-check/sound.mjs']) {
    assert.ok(existsSync(new URL(path, import.meta.url)), `Missing ${path}`);
  }
  return { ...await import('../src/synth.js'), ...await import('../tools/desk-check/sound.mjs') };
}

test('independent renderer and measurement agree on 360 small complete patches', async () => {
  const { render, checkSound } = await implementations();
  let state = 97;
  function pick(n) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 12) % n;
  }
  let accepted = 0;
  let rejected = 0;
  for (let i = 0; i < 360; i++) {
    const p = { ...patch, duration_ms: 50, filter: pick(4), sources: Array.from({ length: 1 + pick(4) }, () => {
      const wave = ['triangle', 'square', 'saw', 'noise'][pick(4)];
      return { ...tone, wave, gain: 1 + pick(32767),
        start_hz: wave === 'noise' ? 0 : 40 + pick(3961),
        end_hz: wave === 'noise' ? 0 : 40 + pick(3961),
        attack_ms: 1 + pick(3), hold_ms: 11 + pick(4), release_ms: 8 + pick(4), delay_ms: 1 + pick(3) };
    }) };
    const pcm = reference(p);
    assert.deepEqual([...render(p)], pcm, `sample equality in case ${i}`);
    const top = Math.max(...pcm.map(Math.abs));
    const rms = Math.hypot(...pcm) / Math.sqrt(pcm.length);
    const mean = pcm.reduce((a, b) => a + b, 0) / pcm.length;
    const first = pcm.findIndex(Boolean);
    const last = pcm.findLastIndex(Boolean);
    const expected = top <= 32767 && first >= 0 && first <= 640 && last - first + 1 >= 320
      && pcm.length - 1 - last >= 320 && pcm.length - 1 - last <= 1600
      && Math.abs(mean) <= 768 && rms >= 900 && rms <= 7600;
    const result = checkSound(JSON.stringify(p), { expectedId: p.id, spec, existing: [] });
    assert.equal(result.ok, expected, `case ${i}: ${result.errors.join(', ')}`);
    if (result.ok) accepted++;
    else rejected++;
  }
  assert.ok(accepted >= 25 && rejected >= 25, { accepted, rejected });
});

test('malformed patches fail at the input boundary with field-specific feedback', async () => {
  const { checkSound } = await implementations();
  const source = (change) => ({ sources: [{ ...tone, ...change }] });
  const cases = [
    ['', /empty/], [' '.repeat(4097), /4096/], ['[]', /object/],
    ['{broken', /JSON/], ['{} {}', /JSON/], ['{"kind":0,"k\\u0069nd":1}', /duplicate/],
    ['{"__proto__":{}}', /forbidden/], ['{"constructor":{}}', /forbidden/],
    ['{"prototype":{}}', /forbidden/], ['{"any":[[[[[]]]]]}', /nesting/],
    [JSON.stringify(patch).replace('"filter":1', '"filter":1.00000000000000001'), /integer/],
    [JSON.stringify(patch).replace('"filter":1', '"filter":1e-999'), /integer/],
    [JSON.stringify(patch).replace('"filter":1', '"filter":-0'), /integer/],
    [{ extra: 1 }, /fields/], [{ title: undefined }, /fields/],
    [{ id: 'x034' }, /id/], [{ id: ['x004'] }, /id/], [{ id: 'x005' }, /file name/],
    [{ title: '' }, /title/], [{ title: 'A'.repeat(61) }, /title/],
    [{ title: 'Ends\n' }, /title/], [{ title: 'Gui\u202e' }, /title/],
    [{ title: '  Spaced' }, /title/], [{ title: '<b>Evil</b>' }, /title/],
    [{ title: 'a.example' }, /title/], [{ kind: 'ambient' }, /kind/],
    [{ kind: 'coin' }, /requires kind click/],
    [{ duration_ms: 2001 }, /duration_ms/], [{ duration_ms: 39 }, /duration_ms/],
    [{ filter: true }, /filter/], [{ filter: 4 }, /filter/],
    [{ sources: [] }, /sources/], [{ sources: 'triangle' }, /sources/],
    [{ sources: Array(9).fill(tone) }, /sources/], [{ sources: [null] }, /source 1/],
    [source({ url: 'a' }), /source 1/], [source({ wave: 'sine' }), /wave/],
    [source({ gain: 0 }), /gain/], [source({ gain: 32768 }), /gain/],
    [source({ delay_ms: -1 }), /integer/], [source({ attack_ms: 0 }), /attack_ms/],
    [source({ hold_ms: '5' }), /hold_ms/], [source({ release_ms: 0 }), /release_ms/],
    [source({ start_hz: 39 }), /start_hz/], [source({ end_hz: 4001 }), /end_hz/],
    [source({ wave: 'noise' }), /must be 0/], [source({ release_ms: 127 }), /fit/],
  ];
  for (const [input, error] of cases) {
    const text = typeof input === 'string' ? input : JSON.stringify({ ...patch, ...input });
    const result = checkSound(text, { expectedId: patch.id, spec, existing: [] });
    assert.equal(result.ok, false, JSON.stringify(input));
    assert.match(result.errors[0], error, JSON.stringify(input));
    assert.doesNotMatch(result.errors[0], /[\r\n]/);
  }
});

test('a hostile key cannot inject its text into checker diagnostics', async () => {
  const { checkSound } = await implementations();
  const key = 'reportOnlyMe\u202e';
  const input = `{${JSON.stringify(key)}:0,${JSON.stringify(key)}:1}`;
  const result = checkSound(input, { expectedId: patch.id, spec, existing: [] });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /duplicate/);
  assert.doesNotMatch(result.errors[0], /reportOnlyMe|\u202e/);
});

test('samples catch cancellation, sparse impulses, biased output, clipping, padding and budget exhaustion', async () => {
  const { checkSound, measure, judgeSamples } = await implementations();
  const data = (length, first, last, sample) => Int32Array.from({ length }, (_, i) =>
    i < first || i >= last ? 0 : sample(i - first));
  const normal = (i) => i % 2 ? 3500 : -3500;
  const cases = [
    [new Int32Array(1440), /silent/],
    [data(1440, 0, 1000, (i) => i === 0 ? 32768 : normal(i)), /clips/],
    [data(1440, 0, 1000, (i) => i === 0 ? -32768 : normal(i)), /clips/],
    [data(1440, 0, 1121, normal), /must end/],
    [data(2400, 641, 1300, normal), /leading/],
    [data(2400, 1, 799, normal), /trailing/],
    [data(1440, 1, 320, normal), /active/],
    [data(1440, 1, 1000, () => 4000), /DC/],
    [data(1440, 0, 1000, (i) => i % 2 || -1), /quiet/],
    [data(1440, 0, 1000, (i) => i % 2 ? 19000 : -19000), /loud/],
  ];
  for (const [samples, error] of cases) assert.match(judgeSamples(measure(samples), spec), error);
  assert.equal(judgeSamples(measure(data(1440, 0, 1120, normal)), spec), null);
  const edges = data(1440, 0, 360, normal);
  const exact = 1000;
  for (const [ms, amp, error] of [[90, exact, null], [89, exact, /duration/], [91, exact, /duration/],
    [90, exact - 1, /quiet/], [90, exact + 1, /loud/]]) {
    const samples = Int32Array.from({ length: ms * 16 }, (_, i) => i < 360 ? amp * Math.sign(edges[i]) : 0);
    const result = judgeSamples(measure(samples), { ...spec, min_ms: 90, max_ms: 90, min_rms: 500, max_rms: 500 });
    if (error) assert.match(result, error);
    else assert.equal(result, null);
  }

  const check = (p, extra) => checkSound(JSON.stringify(p), { expectedId: p.id, spec, existing: [], ...extra });
  const casesAsPatches = [
    [{ duration_ms: 140, sources: [{ ...tone, delay_ms: 48 }] }, /leading/],
    [{ duration_ms: 250 }, /trailing/],
    [{ duration_ms: 80 }, /must end/],
    [{ sources: [{ ...tone, hold_ms: 0, release_ms: 6 }] }, /active/],
    [{ filter: 0, sources: [{ ...tone, wave: 'square', gain: 14000,
      start_hz: 40, end_hz: 40, attack_ms: 1, hold_ms: 0, release_ms: 22 }] }, /DC/],
    [{ sources: [{ ...tone, wave: 'square', gain: 1 }] }, /silent/],
    [{ sources: [{ ...tone, gain: 700 }] }, /quiet/],
    [{ sources: [{ ...tone, wave: 'square', gain: 20000 }] }, /loud/],
    [{ sources: Array(8).fill({ ...tone, gain: 32767 }) }, /clips/],
  ];
  for (const [change, error] of casesAsPatches) assert.match(check({ ...patch, ...change }).errors[0], error);
  assert.match(check(patch, { workLimit: 0 }).errors[0], /too large to verify/);
  assert.match(check(patch, { spec: { ...spec, min_rms: 8000 } }).errors[0], /spec/);
  assert.match(check(patch, { existing: Array(34).fill({}) }).errors[0], /too large to verify/);
});

test('duplicate screening ignores source order, metadata, level, polarity and zero padding', async () => {
  const { checkSound, fingerprint, looksSame, render } = await implementations();
  const second = { ...tone, wave: 'noise', start_hz: 0, end_hz: 0, gain: 1600 };
  const original = { ...patch, sources: [tone, second] };
  const samples = render(original);
  const fp = fingerprint(samples);
  const existing = [{ name: 'x001.json', key: fp }];
  const check = (p) => checkSound(JSON.stringify(p), { expectedId: p.id, spec, existing });
  assert.match(check({ ...original, title: 'Fresh Name', sources: [second, tone] }).errors[0], /sounds\/x001\.json/);
  assert.match(check({ ...original, duration_ms: 100, sources: original.sources.map((s) => ({ ...s, delay_ms: 4,
    gain: Math.floor(s.gain * 0.9) })) }).errors[0], /copy/);
  const inverted = new Int32Array(samples.length + 320);
  inverted.set(samples.map((s) => -s), 160);
  assert.equal(looksSame(fp, fingerprint(inverted)), true);
  const distinct = check({ ...patch, sources: [{ ...tone, wave: 'square', start_hz: 1600, end_hz: 2300 }] });
  assert.equal(distinct.ok, true, distinct.errors.join(', '));
});
