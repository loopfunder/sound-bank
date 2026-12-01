import { PEAK_LIMIT, SAMPLE_RATE, inRange, measure, render, statsFor, validatePatch } from './synth.js';

export function displayTitle(patch) {
  if (patch.id === 'x002' && patch.title === 'Copper Token') return 'Copper Pickup';
  return patch.title;
}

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
    return { sounds: index.sounds, fallback: false, ...(Array.isArray(index.openItems) && { openItems: index.openItems }) };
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

export function patchUrl(address, id) {
  const url = new URL(address);
  url.hash = id;
  return url.href;
}

function draw(canvas, samples, color, detailed = false) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const center = height / 2;
  const bins = detailed ? 300 : 130;
  const step = width / bins;
  ctx.clearRect(0, 0, width, height);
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
    if (!id || cards.has(id)) select(id || first);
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

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function thumbnail(path, alt) {
  const image = element('img', undefined, 'thumbnail');
  image.src = './' + path;
  image.alt = alt;
  image.loading = 'lazy';
  image.width = 240;
  image.height = 96;
  return image;
}

export function showBriefs(items, byId) {
  if (!items) return;
  const list = byId('briefs');
  const select = byId('tier-filter');
  function filter() {
    list.replaceChildren();
    const matching = items.filter(item => select.value === 'all' || item.detail.tier === select.value);
    byId('brief-count').textContent = matching.length ? `${matching.length} open ${matching.length === 1 ? 'pad' : 'pads'}` : 'No open pads in this selection.';
    for (const item of matching) {
      const { detail } = item;
      const li = element('li', undefined, 'pad brief');
      const heading = element('h3', item.title);
      const figure = thumbnail(detail.preview, `Suggested level over time for ${item.title}`);
      const label = element('p', `${item.item_id} / ${item.spec.kind} · ${detail.tier}`, 'patch-tag');
      const effort = element('p', `${detail.effort.minutes} min · ${detail.effort.model} compute`, 'effort');
      const details = element('details');
      const needs = element('ul');
      for (const line of detail.needs) needs.append(element('li', line));
      details.append(element('summary', 'Patch requirements'), needs, element('p', detail.effort.why));
      const add = element('a', 'Add this piece with your own agent');
      add.href = 'https://loopfunder.com/help-build/sound-bank';
      li.append(figure, label, heading, element('p', detail.summary), effort, details, add);
      list.append(li);
    }
  }
  select.addEventListener('change', filter);
  filter();
  byId('commissions').hidden = false;
}

export function showLayers(patch, byId) {
  const ordered = [...patch.sources].sort((a,b) => a.delay_ms - b.delay_ms);
  const end = source => source.delay_ms + source.attack_ms + source.hold_ms + source.release_ms;
  const tail = ordered.reduce((last, source) => end(source) > end(last) ? source : last);
  const describe = source => source.wave === 'noise' ? 'unpitched noise' : `${source.wave} tone at ${source.start_hz} Hz`;
  const pitched = tail.wave === 'noise' ? 'with unpitched noise' : `on a ${tail.end_hz} Hz ${tail.wave} tone`;
  byId('patch-note').textContent = `The first attack is ${describe(ordered[0])} at ${ordered[0].delay_ms} ms. The last envelope closes at ${end(tail)} ms ${pitched}.`;
  const list = byId('layer-list');
  list.replaceChildren();
  for (const source of ordered) {
    const item = element('li');
    const pitch = source.wave === 'noise' ? 'broadband' : `${source.start_hz} → ${source.end_hz} Hz`;
    item.append(element('strong', `${source.delay_ms}–${end(source)} ms · ${source.wave}`),
      element('span', `${pitch} · gain ${source.gain} · attack ${source.attack_ms} / hold ${source.hold_ms} / release ${source.release_ms} ms`));
    list.append(item);
  }
}

export async function mount() {
  const byId = (id) => document.getElementById(id);
  const feature = byId('feature');
  const status = byId('status');
  const featurePlay = byId('feature-play');
  const { sounds, fallback, openItems } = await loadBank();
  showBriefs(openItems, byId);
  const featured = sounds.find(entry => entry.detail?.tier === 'showcase');
  if (featured) sounds.unshift(...sounds.splice(sounds.indexOf(featured), 1));
  const bank = new Map(sounds.map((entry) => [entry.patch.id, { ...entry, samples: render(entry.patch) }]));
  const cards = new Map();
  const playback = createPlayback();
  const shelfState = byId('catalogue-state');
  const manual = byId('manual-share');
  let selected;
  let playing;

  byId('count').textContent = `${bank.size} ${bank.size === 1 ? 'sound' : 'sounds'}`;
  shelfState.hidden = !fallback && bank.size > 0;
  shelfState.textContent = fallback ? 'Preview catalogue · Showing available starter patches.' : '';
  if (bank.size === 0) {
    shelfState.textContent = fallback ? 'The library could not be loaded. Reload this page to try again.' : 'The shelf is quiet. The first checked patch will appear here, ready to play.';
    return;
  }

  let feedbackTimer;
  async function share(id) {
    const address = patchUrl(location.href, id);
    try {
      await navigator.clipboard.writeText(address);
      manual.hidden = true;
      status.textContent = `Link copied for ${displayTitle(bank.get(id).patch)}.`;
      const note = byId('copy-note');
      note.textContent = status.textContent;
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => { note.textContent = ''; }, 2500);
    } catch {
      manual.hidden = false;
      const input = manual.querySelector('input');
      input.value = address;
      input.focus();
      input.select();
      status.textContent = 'Clipboard unavailable. Copy the selected patch address.';
    }
  }

  function updatePlaying() {
    for (const [id, card] of cards) {
      const active = id === playing;
      card.button.classList.toggle('is-playing', active);
      card.button.querySelector('span').textContent = active ? '■' : '▶';
      card.button.setAttribute('aria-label', `${active ? 'Stop' : 'Play'} ${displayTitle(bank.get(id).patch)}`);
    }
    const active = selected === playing;
    feature.classList.toggle('is-playing', active);
    featurePlay.firstElementChild.textContent = active ? '■' : '▶';
    featurePlay.lastElementChild.textContent = active ? 'Stop sound' : 'Play sound';
    featurePlay.setAttribute('aria-label', `${active ? 'Stop' : 'Play'} ${displayTitle(bank.get(selected).patch)}`);
  }

  function select(id) {
    if (selected === id) return;
    const { patch, author, samples, stats } = bank.get(id);
    selected = id;
    feature.style.setProperty('--duration', `${stats.duration_ms}ms`);
    byId('feature-kind').textContent = `${id} / ${patch.kind}`;
    byId('feature-title').textContent = displayTitle(patch);
    byId('feature-credit').textContent = `By ${author}`;
    byId('axis-end').textContent = `${stats.duration_ms} ms`;
    byId('feature-stats').replaceChildren();
    for (const [label, value] of [['Duration', `${stats.duration_ms} ms`], ['RMS', stats.rms], ['Peak', stats.peak], ['Sources', stats.sources]]) {
      const field = document.createElement('span');
      const number = document.createElement('strong');
      number.textContent = value.toLocaleString('en-US');
      field.append(label, number);
      byId('feature-stats').append(field);
    }
    showLayers(patch, byId);
    byId('patch-link').href = `./sounds/${id}.json`;
    draw(byId('feature-wave'), samples, '#ffc975', true);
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
      status.textContent = `Stopped ${displayTitle(patch)}.`;
      updatePlaying();
      return;
    }
    playing = id;
    const playbackRequest = ++request;
    status.textContent = `Playing ${displayTitle(patch)}.`;
    updatePlaying();
    try {
      await playback.play(samples, () => {
        playing = undefined;
        status.textContent = `Finished ${displayTitle(patch)}.`;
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
  for (const [id, { patch, author, stats }] of bank) {
    const pad = document.createElement('li');
    pad.className = 'pad';
    const tag = document.createElement('p');
    tag.className = 'patch-tag';
    tag.textContent = `${id} / ${patch.kind}`;
    const top = document.createElement('div');
    top.className = 'pad-top';
    const heading = document.createElement('h3');
    const link = document.createElement('a');
    link.href = `#${id}`;
    link.textContent = displayTitle(patch);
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
    const preview = thumbnail(`thumbs/${id}.svg`, `Rendered waveform of ${displayTitle(patch)}`);
    const details = document.createElement('p');
    details.className = 'pad-stats';
    details.textContent = `${stats.duration_ms} ms · ${stats.sources} ${stats.sources === 1 ? 'source' : 'sources'} · RMS ${stats.rms.toLocaleString('en-US')}`;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'card-copy';
    copy.textContent = 'Copy link';
    copy.setAttribute('aria-label', `Copy link to ${displayTitle(patch)}`);
    copy.addEventListener('click', () => void share(id));
    pad.append(tag, top, credit, preview, details, copy);
    byId('pads').append(pad);
    cards.set(id, { link, button });
  }

  featurePlay.addEventListener('click', () => void toggle(selected));
  byId('feature-copy').addEventListener('click', () => void share(selected));
  feature.hidden = false;
  connectSoundLinks(window, cards, select, byId('feature-title'));
}

if (typeof document !== 'undefined') void mount();
