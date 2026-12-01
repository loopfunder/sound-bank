#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ITEMS_DIR = fileURLToPath(new URL('../../desk/items/', import.meta.url));

const tiers = [
  { points: 10, label: 'A warm-up.', bounds: { min_ms: 40, max_ms: 260, min_rms: 900, max_rms: 7600 },
    tip: 'Start with one source and a short release. A single pitch sweep or filtered noise burst is enough.' },
  { points: 20, label: 'An intermediate pad.', bounds: { min_ms: 120, max_ms: 650, min_rms: 1300, max_rms: 6900 },
    tip: 'Try layering a short transient over a longer tone, or stagger two notes.' },
  { points: 30, label: 'An advanced pad.', bounds: { min_ms: 260, max_ms: 2000, min_rms: 1800, max_rms: 6000 },
    tip: 'Give the effect a distinct beginning, middle and ending. Listen to how separate layers hand the sound off to one another.' },
];

const seeds = [
  [0, 'click', 'Ceramic Switch', 'A short ceramic snap with a soft pitched body.'],
  [1, 'coin', 'Copper Token', 'An ascending two-note token pickup with a bright tick.'],
  [2, 'alarm', 'Cabin Beacon', 'Three radio-like pulses with a soft resolving tail.'],
];

const prompts = [
  ['click', 'Soft toggle', 'Make a muted control press with a falling pitch.'],
  ['click', 'Glass tap', 'Make a high and bright tap with a very short decay.'],
  ['click', 'Keycap return', 'Give the tap a hollow body and quick release.'],
  ['coin', 'Single credit', 'Use a small rising pitch to punctuate a successful pickup.'],
  ['coin', 'Token drop', 'Give the token a low ringing tail.'],
  ['jump', 'Small hop', 'Make a light upward sweep.'],
  ['jump', 'Spring release', 'Start low and accelerate the sense of lift with a bright register.'],
  ['door', 'Small latch', 'Make a dry catch with a hint of texture.'],
  ['impact', 'Wooden knock', 'Put a round low tone under a very short strike.'],
  ['impact', 'Rubber bounce', 'Shape a soft attack and a downward bend.'],
  ['coin', 'Twin glint', 'Let two short pitches overlap into a rising pickup.'],
  ['coin', 'Coin return', 'Use descending tones with a dry transient between them.'],
  ['jump', 'Rocket hop', 'Put a short textured start under a clean ascending trail.'],
  ['jump', 'Double jump', 'Separate two different pitched launches.'],
  ['alarm', 'Panel warning', 'Give a short warning two notes of deliberately uneven emphasis.'],
  ['alarm', 'Airlock ping', 'Use a focused attack and a longer falling reply.'],
  ['door', 'Slide bolt', 'Give a short scrape a firm stop.'],
  ['door', 'Heavy latch', 'Make the low end arrive just after the click.'],
  ['impact', 'Tin shield', 'Make the strike bright with two clashing notes in the tail.'],
  ['impact', 'Padded hit', 'Use a low body and a short soft burst around the attack.'],
  ['alarm', 'Relay fault', 'Make a three-pulse warning with a lower third pulse.'],
  ['alarm', 'Overheat signal', 'Build a swelling warning that drops away cleanly.'],
  ['alarm', 'Distant siren', 'Overlap rising and falling tones with a rounded attack.'],
  ['door', 'Cargo hatch', 'Give the hatch a long scrape, a low stop and a brief catch.'],
  ['door', 'Rusty hinge', 'Cross two bending tones and end with a quieter closing texture.'],
  ['door', 'Vault seal', 'Use a heavy low register and a distinct final latch.'],
  ['impact', 'Metal debris', 'Place several short strikes at uneven times.'],
  ['impact', 'Loose drum', 'Start with a hard strike and let loosely tuned low tones decay.'],
  ['jump', 'Charged launch', 'Build pitch slowly before a short release into a higher register.'],
  ['coin', 'Bonus cascade', 'Stagger several bright pitches so the end rings out.'],
];

function makeItem(number, tierIndex, [kind, title, description]) {
  const id = `x${String(number).padStart(3, '0')}`;
  const tier = tiers[tierIndex];
  const slot = `sounds/${id}.json`;
  const spec = { kind, ...tier.bounds };
  const limits = `Kind ${kind}, ${spec.min_ms} to ${spec.max_ms} ms inclusive, exact RMS ${spec.min_rms} to ${spec.max_rms} in PCM units inclusive.`;
  const command = `node tools/desk-check/local.mjs ${slot}`;
  return {
    item_id: id,
    title,
    brief: [
      `${tier.label} ${description}`,
      limits + ' ' + tier.tip,
      `Use docs/FORMAT.md and save your patch at ${slot}. Run ${command} and open a pull request titled ${id} that adds only the sound file.`,
    ].join('\n\n'),
    acceptance: `One new file at ${slot}, at most 4096 bytes. ${limits} Follow docs/FORMAT.md. The renderer checks silence, clipping, DC offset and similarity to the bank. ${command} must print ACCEPTED.`,
    points: tier.points,
    slot_path: slot,
    check_kind: 'auto',
    depends_on: [],
    spec,
  };
}

export function buildAllItems() {
  return [
    ...seeds.map(([tier, ...prompt], index) => makeItem(index + 1, tier, prompt)),
    ...prompts.map((prompt, index) => makeItem(index + 4, Math.floor(index / 10), prompt)),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(ITEMS_DIR, { recursive: true });
  const items = buildAllItems();
  for (const item of items) writeFileSync(join(ITEMS_DIR, `${item.item_id}.json`), JSON.stringify(item, null, 2) + '\n');
  console.log(`Wrote ${items.length} items to desk/items/`);
}
