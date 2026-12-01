#!/usr/bin/env node
// Same command line as the desk kit. Both the catalogue and item specs come
// from fixed base checkout paths in the workflow.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { decodeUtf8, readBoundedBytes, finish, safeText, summary } from './lib/common.mjs';
import { parseStrictJson } from './lib/strict-json.mjs';
import { ID, KINDS, MAX_MS, MAX_SOURCES, PEAK_LIMIT, SAMPLES_PER_MS, exactFields, inRange, measure, render, statsFor, validatePatch } from '../../src/synth.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SPEC_FIELDS = ['kind', 'min_ms', 'max_ms', 'min_rms', 'max_rms'];
const MAX_BYTES = 4096;
const SLOT_COUNT = 33;
const MAX_FRAMES = MAX_MS * SAMPLES_PER_MS;
const LAGS = [1, 2, 4, 8, 16, 32, 64];
const MAX_WORK = MAX_FRAMES * (MAX_SOURCES + 12);

function requireId(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('item id must be x001 to x033');
}

export function validateSpec(spec, { requireQuality = false } = {}) {
  const hasQuality = Object.hasOwn(spec ?? {}, 'quality');
  const fields = hasQuality ? [...SPEC_FIELDS, 'quality'] : SPEC_FIELDS;
  if (!exactFields(spec, fields) || !KINDS.includes(spec.kind)
      || !inRange(spec.min_ms, 40, MAX_MS) || !inRange(spec.max_ms, spec.min_ms, MAX_MS)
      || !inRange(spec.min_rms, 1, PEAK_LIMIT) || !inRange(spec.max_rms, spec.min_rms, PEAK_LIMIT)) {
    return `invalid item spec; expected ${SPEC_FIELDS.join(', ')} with valid ordered bounds`;
  }
  if (hasQuality || requireQuality) {
    const q = spec.quality;
    if (!exactFields(q, ['min_voices', 'min_onsets', 'min_length_ratio', 'min_distance'])
        || !inRange(q.min_voices, 1, 8) || !inRange(q.min_onsets, 1, 8)
        || !inRange(q.min_length_ratio, 100, 100000) || !inRange(q.min_distance, 1, 100)) {
      return 'invalid item spec quality; supply whole-number voice, onset, length ratio and distance limits';
    }
  }
  return null;
}

export function readData(file, maxBytes = MAX_BYTES) {
  const result = decodeUtf8(readBoundedBytes(file, maxBytes));
  if (result.reason) throw new Error(result.reason);
  return result.text;
}

export function loadSpec(dir, id) {
  requireId(id);
  let item;
  try {
    item = JSON.parse(readData(join(dir, `${id}.json`), 16384));
  } catch (error) {
    throw new Error(`cannot read base desk/items/${id}.json: ${error.code === 'ENOENT' ? 'missing item spec' : safeText(error.message)}`);
  }
  if (item?.item_id !== id || item.slot_path !== `sounds/${id}.json`) throw new Error('base item id and slot_path must match the slot');
  const reason = validateSpec(item.spec, { requireQuality: true });
  if (reason) throw new Error(`base desk/items/${id}.json has an ${reason}`);
  return item.spec;
}

// Only the catalogue reader requests this lookup. The submission path always
// takes the current slot limits, including when the desk reopens an archived pad.
export function publicationSpec(text, id, spec, specsDir) {
  let archive;
  try {
    archive = JSON.parse(readData(join(specsDir, '../legacy.json'), 16384));
  } catch (error) {
    if (error.code === 'ENOENT') return spec;
    throw error;
  }
  const entry = archive[id];
  if (!entry || entry.sha256 !== createHash('sha256').update(text).digest('hex')) return spec;
  const error = validateSpec(entry.spec);
  if (error) throw new Error('invalid archived sound bounds for ' + id);
  return entry.spec;
}

export function parseSound(text, expectedId) {
  if (typeof text !== 'string' || text.length === 0) throw new Error('file is empty or not text');
  if (text.length > MAX_BYTES || Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new Error(`file exceeds ${MAX_BYTES} bytes`);
  let patch;
  try {
    patch = parseStrictJson(text, { maxDepth: 3, maxLength: MAX_BYTES, integersOnly: true });
  } catch (error) {
    throw new Error(`invalid sound JSON: ${safeText(error.message, 120).replace(/[<>]/g, '')}`);
  }
  const reason = validatePatch(patch, expectedId);
  if (reason) throw new Error(reason);
  return patch;
}

export function judgeSamples({ peak, energy, sum, first, last, frames }, spec) {
  if (frames < spec.min_ms * SAMPLES_PER_MS || frames > spec.max_ms * SAMPLES_PER_MS) {
    return `duration must be ${spec.min_ms} to ${spec.max_ms} ms for this item`;
  }
  if (peak === 0) return 'render is silent; use a louder source or remove cancelling layers';
  if (peak > PEAK_LIMIT) return `render clips (absolute peak ${peak}, max ${PEAK_LIMIT}); lower the source gains`;
  if (frames - 1 - last < 320) return 'render must end with at least 20 ms of exact silence; finish the envelopes earlier';
  if (frames - 1 - last > 1600) return 'render has more than 100 ms of trailing silence; shorten duration_ms';
  if (first > 640) return 'render has more than 40 ms of leading silence; start the first source sooner';
  if (last - first + 1 < 320) return 'render must have at least a 20 ms active span; extend an envelope';
  if (Math.abs(sum) > 768 * frames) return 'render has excessive DC offset; try a longer or higher-pitched envelope';
  if (energy < spec.min_rms ** 2 * frames) return `render is too quiet; raise gains to reach RMS ${spec.min_rms}`;
  if (energy > spec.max_rms ** 2 * frames) return `render is too loud; lower gains to stay at or below RMS ${spec.max_rms}`;
  return null;
}

// 12 time bins for gain-normalized power, and seven autocorrelation lags
// for each quarter. The caller supplies a non-silent, non-clipping render.
export function fingerprint(samples, peak = measure(samples).peak) {
  const cutoff = Math.ceil(peak / 32);
  let begin = 0;
  let end = samples.length;
  while (begin < end && Math.abs(samples[begin]) < cutoff) begin++;
  while (end > begin && Math.abs(samples[end - 1]) < cutoff) end--;
  const length = end - begin;
  const edge = (index, bins) => begin + Math.floor(index * length / bins);
  const envelope = [];
  for (let bin = 0; bin < 12; bin++) {
    const low = edge(bin, 12);
    const high = edge(bin + 1, 12);
    let squares = 0;
    for (let i = low; i < high; i++) squares += samples[i] ** 2;
    envelope.push(high === low ? 0 : Math.floor(8 * squares / ((high - low) * peak ** 2)));
  }
  const color = [];
  for (let bin = 0; bin < 4; bin++) {
    const low = edge(bin, 4);
    const high = edge(bin + 1, 4);
    for (const lag of LAGS) {
      let product = 0;
      let squares = 0;
      for (let i = low; i + lag < high; i++) {
        const a = samples[i];
        const b = samples[i + lag];
        product += a * b;
        squares += a * a + b * b;
      }
      color.push(squares === 0 ? 0 : Math.trunc(16 * product / squares));
    }
  }
  return { length, envelope, color };
}

function distance(left, right) {
  return left.reduce((total, value, i) => total + Math.abs(value - right[i]), 0);
}

export function looksSame(a, b) {
  return Math.abs(a.length - b.length) <= Math.max(128, Math.floor(Math.max(a.length, b.length) / 20))
    && distance(a.envelope, b.envelope) <= 9 && distance(a.color, b.color) <= 12;
}

export function soundDistance(a, b) {
  return 30 * Math.abs(a.length - b.length) / Math.max(a.length, b.length)
    + 30 * distance(a.envelope, b.envelope) / 96
    + 40 * distance(a.color, b.color) / 448;
}

// At most eight isolated renders of 32,000 frames. Solo energy is measured
// after the same filter as the mix, so a filtered-away overtone earns no credit.
export function layerStudy(patch) {
  const solos = patch.sources.map(source => ({
    source, energy: measure(render({ ...patch, sources: [source] })).energy,
  }));
  solos.sort((a, b) => b.energy - a.energy || a.source.delay_ms - b.source.delay_ms
    || a.source.start_hz - b.source.start_hz || a.source.end_hz - b.source.end_hz
    || a.source.attack_ms - b.source.attack_ms || a.source.hold_ms - b.source.hold_ms
    || a.source.release_ms - b.source.release_ms);
  const audible = [];
  const nearPitch = (a, b) => 8 * Math.max(a, b) <= 9 * Math.min(a, b);
  for (const { source, energy } of solos) {
    if (!energy || energy < solos[0].energy / 100) continue;
    const repeated = audible.some(other => source.wave === other.wave
      && Math.abs(source.delay_ms - other.delay_ms) < 8
      && nearPitch(source.start_hz, other.start_hz) && nearPitch(source.end_hz, other.end_hz));
    if (!repeated) audible.push(source);
  }
  let lastOnset = -8;
  let onsets = 0;
  for (const source of audible.sort((a, b) => a.delay_ms - b.delay_ms)) {
    if (source.delay_ms >= lastOnset + 8) {
      lastOnset = source.delay_ms;
      onsets++;
    }
  }
  const lengths = audible.map(s => s.attack_ms + s.hold_ms + s.release_ms);
  const lengthRatio = lengths.length ? Math.floor(100 * Math.max(...lengths) / Math.min(...lengths)) : 0;
  return { voices: audible.length, onsets, lengthRatio };
}

function checkLayers(patch, limits) {
  const study = layerStudy(patch);
  for (const [label, count, floor] of [
    ['distinct audible voice(s)', study.voices, limits.min_voices],
    ['onset group(s)', study.onsets, limits.min_onsets],
    ['percent longest/shortest voice length', study.lengthRatio, limits.min_length_ratio],
  ]) {
    if (count < floor) throw new Error(`${count} ${label}; this slot needs at least ${floor} (short by ${floor - count})`);
  }
}

function inspect(patch, spec, workLimit = MAX_WORK) {
  if (patch.kind !== spec.kind) throw new Error(`this item requires kind ${spec.kind}`);
  if (!inRange(patch.duration_ms, spec.min_ms, spec.max_ms)) {
    throw new Error(`duration_ms must be ${spec.min_ms} to ${spec.max_ms} for this item`);
  }
  // Each frame costs at most one iteration per source and twelve passes:
  // filter, measure, two trim scans, one envelope scan, seven correlation scans.
  const work = patch.duration_ms * SAMPLES_PER_MS * (patch.sources.length + 12);
  if (work > Math.min(MAX_WORK, workLimit)) throw new Error('too large to verify; shorten duration_ms or use fewer sources');
  const samples = render(patch);
  const measured = measure(samples);
  const reason = judgeSamples(measured, spec);
  if (reason) throw new Error(reason);
  return { key: fingerprint(samples, measured.peak), stats: statsFor(patch, measured) };
}

// Enumerate the 33 permitted names instead of scanning an open-ended tree.
// Every existing slot is checked once. An unreadable or invalid base slot
// fails closed rather than hiding a possible duplicate.
export function loadExistingKeys(dir, specs, { skipName } = {}) {
  if (!statSync(dir).isDirectory()) throw new Error('base sounds path must be a directory');
  const keys = [];
  for (let i = 1; i <= SLOT_COUNT; i++) {
    const id = `x${String(i).padStart(3, '0')}`;
    const name = `${id}.json`;
    if (name === skipName) continue;
    let text;
    try {
      text = readData(join(dir, name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw new Error(`cannot read base sounds/${name}: ${safeText(error.message)}`);
    }
    try {
      const patch = parseSound(text, id);
      const current = loadSpec(specs, id);
      const spec = publicationSpec(text, id, current, specs);
      const { key } = inspect(patch, spec);
      if (spec.quality) checkLayers(patch, spec.quality);
      keys.push({ name, key, minDistance: current.quality.min_distance });
    } catch (error) {
      throw new Error(`invalid base sounds/${name}: ${safeText(error.message)}`);
    }
  }
  return keys;
}

export function checkSound(text, { expectedId, spec, existing = [], workLimit = MAX_WORK } = {}) {
  try {
    const patch = parseSound(text, expectedId);
    const specError = validateSpec(spec);
    if (specError) throw new Error(specError);
    if (existing.length > SLOT_COUNT) throw new Error('base catalogue is too large to verify');
    const { key, stats } = inspect(patch, spec, workLimit);
    const copy = existing.find((entry) => looksSame(key, entry.key));
    if (copy) throw new Error(`sounds like a copy of sounds/${copy.name}; change the timing, pitch or texture substantially`);
    if (spec.quality) {
      checkLayers(patch, spec.quality);
      for (const peer of existing) {
        const score = soundDistance(key, peer.key);
        const floor = Math.max(spec.quality.min_distance, peer.minDistance ?? 0);
        if (score < floor) {
          throw new Error(`sound distance ${(Math.floor(score * 100) / 100).toFixed(2)} from sounds/${peer.name}; this pair needs at least ${floor}. Change the rhythm, register or attack.`);
        }
      }
    }
    return { ok: true, errors: [], patch, stats };
  } catch (error) {
    return { ok: false, errors: [safeText(error.message)], stats: null };
  }
}

export function statsSummary(id, stats) {
  return `${id} (${stats.duration_ms} ms, RMS ${stats.rms}, peak ${stats.peak}, ${stats.sources} ${stats.sources === 1 ? 'source' : 'sources'})`;
}

export function runSound({ text, itemId, specs, existing, skipName, publication = false }) {
  try {
    const current = loadSpec(specs, itemId);
    const spec = publication ? publicationSpec(text, itemId, current, specs) : current;
    const copies = loadExistingKeys(existing, specs, { skipName });
    const result = checkSound(text, { expectedId: itemId, spec, existing: copies });
    if (!result.ok) return { stage: 'sound', accepted: false, item_id: itemId, reason: result.errors[0] };
    return { stage: 'sound', accepted: true, item_id: itemId, summary: statsSummary(itemId, result.stats), stats: result.stats };
  } catch (error) {
    return { stage: 'sound', accepted: false, item_id: itemId, reason: safeText(error.message) };
  }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(['gate', 'out', 'id', 'existing', 'specs'].map((name) => [name, { type: 'string' }])),
  });
  const out = values.out ?? null;
  let itemId;
  let verdict;
  try {
    let file = positionals[0];
    let skipName;
    if (values.gate) {
      const gate = JSON.parse(readData(values.gate));
      itemId = gate.item_id;
      requireId(itemId);
      if (gate.path !== `sounds/${itemId}.json`) throw new Error('gate.json path does not match its sound id');
      if (gate.kind === 'remove') {
        verdict = { stage: 'sound', kind: 'remove', accepted: true, item_id: itemId, summary: `removal of ${gate.path} by the desk` };
      } else {
        if (gate.kind !== 'add' || gate.file !== 'submission.json') throw new Error('gate.json has an invalid kind or submission name');
        if (!values.existing || !values.specs) throw new Error('the sound check needs --existing and --specs from base');
        file = join(dirname(values.gate), gate.file);
      }
    } else {
      if (positionals.length !== 1) {
        console.log('usage: node tools/desk-check/sound.mjs <sound.json> [--id x004] [--existing sounds] [--specs desk/items]');
        process.exitCode = 2;
        return;
      }
      itemId = values.id ?? basename(file, '.json');
      requireId(itemId);
      if (basename(file) !== `${itemId}.json`) throw new Error(`file name must be ${itemId}.json`);
      if (resolve(file) === resolve(values.existing ?? join(ROOT, 'sounds'), `${itemId}.json`)) skipName = `${itemId}.json`;
    }

    if (!verdict) verdict = runSound({
      text: readData(file), itemId, specs: values.specs ?? join(ROOT, 'desk/items'),
      existing: values.existing ?? join(ROOT, 'sounds'), skipName,
    });
  } catch (error) {
    verdict = { stage: 'sound', accepted: false, item_id: itemId, reason: safeText(error.message) };
  }
  // The summary includes only trusted ids and numeric stats, never submission
  // text or an attacker-chosen key from a parse error.
  summary(verdict.accepted ? `### desk-check accepted\n\n${verdict.summary}` : '### desk-check rejected\n\nSee the sound check log for the exact reason.');
  process.exitCode = finish(out, verdict);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
