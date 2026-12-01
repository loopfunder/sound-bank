import { PEAK_LIMIT, SAMPLE_RATE, inRange, measure, render, statsFor, validatePatch } from './synth.js';

function validRecord(entry) {
  if (!entry || validatePatch(entry.patch) || typeof entry.author !== 'string' || !entry.author.trim()
      || entry.author.length > 60 || !entry.stats) return false;
  const { patch, stats } = entry;
  return stats.duration_ms === patch.duration_ms && stats.sources === patch.sources.length
    && inRange(stats.peak, 1, PEAK_LIMIT) && inRange(stats.rms, 1, stats.peak);
}

async function readJson(fetcher, path) {
  const response = await fetcher(path);
  if (!response.ok) throw new Error('Cannot load ' + path);
  return response.json();
}

export async function loadBank(fetcher = fetch) {
  try {
    const index = await readJson(fetcher, './sounds/index.json');
    if (index.version !== 1 || !Array.isArray(index.sounds) || index.sounds.length > 33
        || !index.sounds.every(validRecord)
        || new Set(index.sounds.map(({ patch }) => patch.id)).size !== index.sounds.length) {
      throw new Error('Bank catalogue has invalid entries');
    }
    return { sounds: index.sounds, fallback: false };
  } catch {
    const sounds = await Promise.all(['x001', 'x002', 'x003'].map(async (id) => {
      try {
        const patch = await readJson(fetcher, `./sounds/${id}.json`);
        if (validatePatch(patch, id)) return null;
        const entry = { patch, author: 'Sound Bank', stats: statsFor(patch, measure(render(patch))) };
        return validRecord(entry) ? entry : null;
      } catch {
        return null;
      }
    }));
    return { sounds: sounds.filter(Boolean), fallback: true };
  }
}

export function waveform(samples, bins) {
  const extrema = [];
  for (let bin = 0; bin < bins; bin++) {
    const start = Math.floor(bin * samples.length / bins);
    const end = Math.floor((bin + 1) * samples.length / bins);
    let bottom = Infinity;
    let top = -Infinity;
    for (let i = start; i < end; i++) {
      bottom = Math.min(bottom, samples[i]);
      top = Math.max(top, samples[i]);
    }
    extrema.push(start === end ? [0, 0] : [bottom, top]);
  }
  return extrema;
}

function draw(canvas, samples, color, detailed = false) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const center = height / 2;
  const bins = detailed ? 225 : 112;
  const step = width / bins;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#354033';
  for (let bar = 0; bar <= 4; bar++) ctx.fillRect(Math.min(width - 1, bar * width / 4), 0, 1, height);
  ctx.fillRect(0, center, width, 1);
  const data = waveform(samples, bins);
  const peak = data.reduce((max, [low, high]) => Math.max(max, Math.abs(low), Math.abs(high)), 1);
  const scale = (center - 6) / peak;
  ctx.fillStyle = color;
  for (const [i, [low, high]] of data.entries()) {
    ctx.fillRect(i * step, center - high * scale, Math.max(1, step - 1.2), Math.max(1, (high - low) * scale));
  }
}

export function createPlayback(makeContext = () => new AudioContext()) {
  let context;
  let voice;
  let generation = 0;

  function stop() {
    generation++;
    if (voice) voice.stop();
    voice = undefined;
  }

  async function play(samples, ended) {
    stop();
    const started = generation;
    context ??= makeContext();
    if (context.state !== 'running') await context.resume();
    if (started !== generation) return;
    const buffer = context.createBuffer(1, samples.length, SAMPLE_RATE);
    const output = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) output[i] = samples[i] / 65536;
    const next = context.createBufferSource();
    next.buffer = buffer;
    next.connect(context.destination);
    next.onended = () => {
      if (voice !== next) return;
      voice = undefined;
      ended();
    };
    next.start();
    voice = next;
  }

  return { play, stop };
}

export function connectSoundLinks(win, cards, select, heading) {
  const first = cards.keys().next().value;
  function followHash() {
    const id = win.location.hash.slice(1);
    if (id !== 'bank') select(cards.has(id) ? id : first);
  }

  for (const [id, { link }] of cards) {
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      win.location.hash = id;
      select(id);
      heading.focus();
    });
  }
  win.addEventListener('hashchange', followHash);
  const initial = win.location.hash.slice(1);
  select(cards.has(initial) ? initial : first);
}

async function mount() {
  const byId = (id) => document.getElementById(id);
  const feature = byId('feature');
  const status = byId('status');
  const featurePlay = byId('feature-play');
  const { sounds, fallback } = await loadBank();
  const bank = new Map(sounds.map((entry) => [entry.patch.id, { ...entry, samples: render(entry.patch) }]));
  const cards = new Map();
  const playback = createPlayback();
  let selected;
  let playing;

  byId('count').textContent = `${bank.size} ${bank.size === 1 ? 'sound' : 'sounds'}`;
  status.textContent = fallback ? 'Preview catalogue. Only available starter pads are shown.' : '';
  if (bank.size === 0) {
    status.textContent = fallback ? 'Could not load the sound bank. Try reloading the page.' : 'There are no sounds in the bank yet.';
    return;
  }

  function updatePlaying() {
    for (const [id, card] of cards) {
      const active = id === playing;
      card.button.classList.toggle('is-playing', active);
      card.button.querySelector('span').textContent = active ? '■' : '▶';
      card.button.setAttribute('aria-label', `${active ? 'Stop' : 'Play'} ${bank.get(id).patch.title}`);
    }
    const active = selected === playing;
    featurePlay.firstElementChild.textContent = active ? '■' : '▶';
    featurePlay.lastElementChild.textContent = active ? 'Stop sound' : 'Play sound';
    featurePlay.setAttribute('aria-label', `${active ? 'Stop' : 'Play'} ${bank.get(selected).patch.title}`);
  }

  function select(id) {
    if (selected === id) return;
    const { patch, author, samples, stats } = bank.get(id);
    selected = id;
    byId('feature-kind').textContent = patch.kind;
    byId('feature-title').textContent = patch.title;
    byId('feature-credit').textContent = `By ${author}`;
    byId('axis-end').textContent = `${stats.duration_ms} ms`;
    byId('feature-stats').textContent = `Waveform · ${stats.duration_ms} ms · RMS ${stats.rms} · peak ${stats.peak} · ${stats.sources} ${stats.sources === 1 ? 'source' : 'sources'}`;
    byId('patch-link').href = `./sounds/${id}.json`;
    draw(byId('feature-wave'), samples, '#f2bf65', true);
    for (const [cardId, card] of cards) {
      if (id === cardId) card.link.setAttribute('aria-current', 'true');
      else card.link.removeAttribute('aria-current');
    }
    updatePlaying();
  }

  async function toggle(id) {
    const { patch, samples } = bank.get(id);
    if (playing === id) {
      playback.stop();
      playing = undefined;
      status.textContent = `Stopped ${patch.title}.`;
      updatePlaying();
      return;
    }
    playing = id;
    const playbackRequest = ++request;
    status.textContent = `Playing ${patch.title}.`;
    updatePlaying();
    try {
      await playback.play(samples, () => {
        playing = undefined;
        status.textContent = `Finished ${patch.title}.`;
        updatePlaying();
      });
    } catch {
      if (playing !== id || playbackRequest !== request) return;
      playing = undefined;
      status.textContent = 'Audio could not start. Try the play button again.';
      updatePlaying();
    }
  }

  let request = 0;
  for (const [id, { patch, author, samples, stats }] of bank) {
    const pad = document.createElement('li');
    pad.className = 'pad';
    const top = document.createElement('div');
    top.className = 'pad-top';
    const heading = document.createElement('h3');
    const link = document.createElement('a');
    link.href = `#${id}`;
    link.textContent = patch.title;
    heading.append(link);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pad-play';
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    button.addEventListener('click', () => {
      if (location.hash !== link.hash) location.hash = link.hash;
      select(id);
      void toggle(id);
    });
    top.append(heading, button);
    const credit = document.createElement('p');
    credit.className = 'credit';
    credit.textContent = `By ${author}`;
    const canvas = document.createElement('canvas');
    canvas.width = 448;
    canvas.height = 86;
    canvas.setAttribute('aria-hidden', 'true');
    draw(canvas, samples, '#a9b897');
    const details = document.createElement('p');
    details.className = 'pad-stats';
    details.textContent = `${patch.kind} · ${stats.duration_ms} ms · RMS ${stats.rms}`;
    pad.append(top, credit, canvas, details);
    byId('pads').append(pad);
    cards.set(id, { link, button });
  }

  featurePlay.addEventListener('click', () => void toggle(selected));
  connectSoundLinks(window, cards, select, byId('feature-title'));
  feature.hidden = false;
}

if (typeof document !== 'undefined') void mount();
