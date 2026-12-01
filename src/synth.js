// The checker and the browser use this exact mono renderer. Rendered samples
// remain signed 32-bit integers so over-range output stays visible to the check.
export const SAMPLE_RATE = 16000;
export const SAMPLES_PER_MS = 16;
export const MAX_MS = 2000;
export const MAX_SOURCES = 8;
export const PEAK_LIMIT = 32767;
export const ID = /^x(?:00[1-9]|0[12][0-9]|03[0-3])(?![\s\S])/;
export const KINDS = Object.freeze(['click', 'coin', 'jump', 'alarm', 'door', 'impact']);

const PATCH_FIELDS = ['id', 'title', 'kind', 'duration_ms', 'filter', 'sources'];
const SOURCE_FIELDS = ['wave', 'gain', 'start_hz', 'end_hz', 'delay_ms', 'attack_ms', 'hold_ms', 'release_ms'];
const WAVES = new Set(['triangle', 'square', 'saw', 'noise']);
const STRIDES = [0, 1, 3, 8];

export function exactFields(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}

export function inRange(value, low, high) {
  return Number.isInteger(value) && value >= low && value <= high;
}

export function validatePatch(patch, expectedId) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return 'the file must be a JSON object';
  if (!exactFields(patch, PATCH_FIELDS)) return `use exactly these fields: ${PATCH_FIELDS.join(', ')}`;
  if (typeof patch.id !== 'string' || !ID.test(patch.id)) return 'id must be a string from x001 to x033';
  if (expectedId !== undefined && patch.id !== expectedId) return `id must equal the file name (${expectedId})`;
  if (typeof patch.title !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 '()&-]{0,59}(?![\s\S])/.test(patch.title)
      || patch.title.endsWith(' ')) {
    return 'title must be 1 to 60 characters, start with an ASCII letter or digit, and use only ASCII letters, digits, spaces, apostrophes, parentheses, ampersands and hyphens, with no trailing space';
  }
  if (!KINDS.includes(patch.kind)) return `kind must be one of ${KINDS.join(', ')}`;
  if (!inRange(patch.duration_ms, 40, MAX_MS)) return 'duration_ms must be an integer from 40 to 2000';
  if (!inRange(patch.filter, 0, 3)) return 'filter must be an integer from 0 to 3';
  if (!Array.isArray(patch.sources) || !inRange(patch.sources.length, 1, MAX_SOURCES)) {
    return 'sources must be an array of 1 to 8 sources';
  }
  for (const [index, source] of patch.sources.entries()) {
    const label = `source ${index + 1}`;
    if (!exactFields(source, SOURCE_FIELDS)) return `${label} must have exactly these fields: ${SOURCE_FIELDS.join(', ')}`;
    if (!WAVES.has(source.wave)) return `${label} wave must be triangle, square, saw or noise`;
    const fields = [['gain', 1, PEAK_LIMIT], ['delay_ms', 0, 2000], ['attack_ms', 1, 2000],
      ['hold_ms', 0, 2000], ['release_ms', 1, 2000]];
    for (const [field, low, high] of fields) {
      if (!inRange(source[field], low, high)) return `${label} ${field} must be an integer from ${low} to ${high}`;
    }
    for (const field of ['start_hz', 'end_hz']) {
      if (source.wave === 'noise') {
        if (source[field] !== 0) return `${label} ${field} must be 0 for noise`;
      } else if (!inRange(source[field], 40, 4000)) {
        return `${label} ${field} must be an integer from 40 to 4000`;
      }
    }
    if (source.delay_ms + source.attack_ms + source.hold_ms + source.release_ms > patch.duration_ms) {
      return `${label} envelope must fit inside duration_ms; shorten the envelope or increase duration_ms`;
    }
  }
  return null;
}

function mixSource(mix, source) {
  const { wave, gain, start_hz: startHz, end_hz: endHz } = source;
  const delay = source.delay_ms * SAMPLES_PER_MS;
  const attack = source.attack_ms * SAMPLES_PER_MS;
  const holdEnd = attack + source.hold_ms * SAMPLES_PER_MS;
  const release = source.release_ms * SAMPLES_PER_MS;
  const length = holdEnd + release;
  let phase = 0;
  let noise = 0x51f15e5d;
  for (let i = 0; i < length; i++) {
    let shape;
    if (wave === 'noise') {
      noise = (Math.imul(1664525, noise) + 1013904223) >>> 0;
      shape = (noise >>> 16) - 32768;
    } else {
      if (wave === 'triangle') shape = 32768 - Math.floor(65536 * Math.abs(8000 - phase) / 8000);
      if (wave === 'square') shape = phase < 8000 ? 32767 : -32767;
      if (wave === 'saw') shape = Math.floor(phase * 65536 / SAMPLE_RATE) - 32768;
      phase = (phase + startHz + Math.trunc((endHz - startHz) * i / (length - 1))) % SAMPLE_RATE;
    }
    const level = i < attack ? Math.trunc(gain * i / attack)
      : i < holdEnd ? gain
      : Math.trunc(gain * (length - i) / release);
    mix[i + delay] += Math.trunc(shape * level / 32768);
  }
}

// Call only after validatePatch. At most 8 x 32,000 source iterations and
// 32,000 filter iterations. Outside the mix buffer the input to the FIR is zero.
export function render(patch) {
  const mix = new Int32Array(patch.duration_ms * SAMPLES_PER_MS);
  for (const source of patch.sources) mixSource(mix, source);
  const stride = STRIDES[patch.filter];
  if (stride === 0) return mix;
  return mix.map((value, i) => Math.trunc((2 * value + (mix[i - stride] ?? 0) + (mix[i + stride] ?? 0)) / 4));
}

export function measure(samples) {
  let peak = 0;
  let energy = 0;
  let sum = 0;
  let first = -1;
  let last = -1;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i];
    if (value !== 0) {
      if (first === -1) first = i;
      last = i;
    }
    peak = Math.max(peak, Math.abs(value));
    energy += value * value;
    sum += value;
  }
  return { peak, energy, sum, first, last, frames: samples.length };
}

export function statsFor(patch, { energy, frames, peak }) {
  return { duration_ms: patch.duration_ms, rms: Math.floor(Math.sqrt(energy / frames)), peak, sources: patch.sources.length };
}
