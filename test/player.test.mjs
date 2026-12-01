import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const file = (path) => new URL(path, root);
const source = { wave: 'triangle', gain: 8500, start_hz: 640, end_hz: 320,
  delay_ms: 0, attack_ms: 2, hold_ms: 9, release_ms: 54 };
const patch = { id: 'x001', title: 'Soft Toggle', kind: 'click', duration_ms: 90, filter: 1, sources: [source] };
const record = { patch, author: '~maker', stats: { duration_ms: 90, rms: 2345, peak: 6543, sources: 1 } };
async function player() {
  const html = readFileSync(file('index.html'), 'utf8');
  assert.match(html, /<title>Sound Bank<\/title>/);
  return import('../src/main.js');
}

test('static page provides a keyboard-operable soundboard with local URLs', async () => {
  await player();
  const html = readFileSync(file('index.html'), 'utf8');
  assert.match(html, /<script type="module" src="\.\/src\/main.js"/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(html, /<button[^>]+id="feature-play"/);
  assert.match(html, /role="status"/);
  assert.match(html, /href="https:\/\/loopfunder\.com\/help-build\/sound-bank"[^>]*>Add a piece with your own agent</);
  for (const [, value] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.ok(value.startsWith('./') || value.startsWith('#') || value === 'https://loopfunder.com/help-build/sound-bank');
  }
});

test('catalogue uses generated credit and preserves a valid empty bank', async () => {
  const { loadBank } = await player();
  const reply = (sounds) => async (path) => {
    assert.equal(path, './sounds/index.json');
    return { ok: true, json: async () => ({ version: 1, sounds }) };
  };
  assert.deepEqual(await loadBank(reply([record])), { sounds: [record], fallback: false });
  assert.deepEqual(await loadBank(reply([])), { sounds: [], fallback: false });
  const requested = [];
  const result = await loadBank(async (path) => {
    requested.push(path);
    if (path === './sounds/index.json') return { ok: true, json: async () => ({ version: 1, sounds: [record, record] }) };
    if (path !== './sounds/x001.json') return { ok: false };
    return { ok: true, json: async () => patch };
  });
  assert.equal(result.fallback, true);
  assert.equal(result.sounds.length, 1);
  assert.equal(result.sounds[0].patch.id, 'x001');
  assert.equal(result.sounds[0].author, 'Sound Bank');
  assert.deepEqual(requested, ['./sounds/index.json', './sounds/x001.json', './sounds/x002.json', './sounds/x003.json']);
});

test('waveform bins preserve positive and negative extrema including a one-sample transient', async () => {
  const { waveform } = await player();
  assert.deepEqual(waveform(new Int32Array([1, 10, -24, 2, 3, 4, -40, -9]), 3),
    [[1, 10], [-24, 3], [-40, 4]]);
});

test('sound links reveal the feature, preserve selection on the bank shortcut, and replay history', async () => {
  const { connectSoundLinks } = await player();
  const win = new EventTarget();
  win.location = new URL('https://example.invalid/preview/sound-bank/#x003');
  const cards = new Map(['x001', 'x002', 'x003'].map((id) => [id, { link: new EventTarget() }]));
  let selected;
  let focused = 0;
  connectSoundLinks(win, cards, (id) => { selected = id; }, { focus: () => focused++ });
  assert.equal(selected, 'x003');
  assert.equal(focused, 0);
  win.location.hash = 'bank';
  win.dispatchEvent(new Event('hashchange'));
  assert.equal(selected, 'x003');
  cards.get('x002').link.dispatchEvent(Object.assign(new Event('click'), { button: 0 }));
  assert.equal(selected, 'x002');
  assert.equal(focused, 1);
  cards.get('x001').link.dispatchEvent(Object.assign(new Event('click'), { button: 0, metaKey: true }));
  assert.equal(selected, 'x002');
  assert.equal(focused, 1);
  win.location.hash = 'x003';
  win.dispatchEvent(new Event('hashchange'));
  assert.equal(selected, 'x003');
  assert.equal(focused, 1);
  win.location.hash = '';
  win.dispatchEvent(new Event('hashchange'));
  assert.equal(selected, 'x001');
  assert.match(readFileSync(file('index.html'), 'utf8'), /id="feature-title" tabindex="-1"/);
});

test('narrow layouts allow long playback status words to wrap', () => {
  const css = readFileSync(file('src/style.css'), 'utf8');
  assert.match(css, /\.status\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test('catalogue, starter fallback, modules and page assets resolve inside a nested mount', async () => {
  const { loadBank } = await player();
  const url = new URL('https://example.invalid/preview/sound-bank/index.html#x002');
  const localResource = (relative) => {
    const path = new URL(relative, url).pathname;
    assert.ok(path.startsWith('/preview/sound-bank/'), path);
    return file(path.slice('/preview/sound-bank/'.length));
  };
  const html = readFileSync(file('index.html'), 'utf8');
  for (const [, path] of html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)) {
    assert.ok(existsSync(localResource(path)), path);
  }
  for (const serveIndex of [true, false]) {
    const result = await loadBank(async (path) => {
      const target = localResource(path);
      if (path.endsWith('index.json')) return { ok: serveIndex, json: async () => ({ version: 1, sounds: [record] }) };
      return { ok: existsSync(target), json: async () => JSON.parse(readFileSync(target, 'utf8')) };
    });
    assert.equal(result.fallback, !serveIndex);
    assert.equal(result.sounds.length, serveIndex ? 1 : 3);
  }
});

test('playback uses integer render samples with headroom, stops previous sound, and discards a stale audio unlock', async () => {
  const { createPlayback } = await player();
  let release;
  const audio = {
    state: 'suspended',
    destination: {},
    resume: () => new Promise((resolve) => { release = resolve; }),
    createBuffer(channels, size, rate) {
      assert.deepEqual([channels, size, rate], [1, 4, 16000]);
      return { getChannelData: () => this.samples };
    },
    samples: new Float32Array(4),
    voices: [],
    createBufferSource() {
      const voice = {
        start() { this.started = true; },
        stop() { this.stopped = true; },
        connect: (destination) => assert.equal(destination, audio.destination),
      };
      this.voices.push(voice);
      return voice;
    },
  };
  const sounds = new Int32Array([0, 16384, -16384, 0]);
  const playback = createPlayback(() => audio);
  const stale = playback.play(sounds, () => assert.fail('stale playback'));
  playback.stop();
  release();
  await stale;
  assert.equal(audio.voices.length, 0);
  audio.state = 'running';
  let ended = 0;
  await playback.play(sounds, () => assert.fail('stopped voice'));
  assert.deepEqual([...audio.samples], [0, 0.25, -0.25, 0]);
  await playback.play(sounds, () => ended++);
  assert.equal(audio.voices[0].stopped, true);
  assert.equal(audio.voices[1].started, true);
  audio.voices[0].onended();
  audio.voices[1].onended();
  assert.equal(ended, 1);
});

test('registry tooling indexes all valid entries and preserves attribution rules', async () => {
  const path = file('tools/registry/build-sounds-index.mjs');
  assert.ok(existsSync(path));
  const { buildSoundsIndex, authorFrom, parseLog } = await import(path);
  const desk = '363262555+loopfunder-desk[bot]@users.noreply.github.com';
  const message = 'Added sound\n\nBuilder: ~Ada';
  const ada = parseLog(`${desk}\0desk\0${message}\x1e\nolder@example.invalid\0Older\0Old\x1e`);
  assert.equal(authorFrom(ada), '~ada');
  const bob = { email: '22+bob@users.noreply.github.com', message };
  assert.equal(authorFrom(bob), 'bob');
  const spec = { kind: 'click', min_ms: 40, max_ms: 260, min_rms: 900, max_rms: 7600 };
  const index = buildSoundsIndex([{ file: 'x002.json', text: JSON.stringify({ ...patch, id: 'x002' }), ...bob },
    { file: 'x001.json', text: JSON.stringify(patch), ...ada }], () => spec);
  assert.deepEqual(index.sounds.map(({ patch, author }) => [patch.id, author]), [['x001', '~ada'], ['x002', 'bob']]);
  assert.ok(index.sounds.every(({ stats }) => stats.rms >= 900 && stats.peak < 32768));
  assert.throws(() => buildSoundsIndex([{ file: 'x001.json', text: '{}' }], () => spec), /x001/);
});
