#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ITEMS_DIR = fileURLToPath(new URL('../../desk/items/', import.meta.url));

const tiers = [
  {
    name: 'starter', points: 1,
    bounds: { min_ms: 40, max_ms: 260, min_rms: 900, max_rms: 7600 },
    quality: { min_voices: 3, min_onsets: 1, min_length_ratio: 150, min_distance: 6 },
    effort: { minutes: 6, model: 'light', why: 'One gesture fits the pad. Balance its short accent against two supporting voices and check the tail.' },
  },
  {
    name: 'standard', points: 3,
    bounds: { min_ms: 120, max_ms: 650, min_rms: 1300, max_rms: 6900 },
    quality: { min_voices: 3, min_onsets: 2, min_length_ratio: 170, min_distance: 8 },
    effort: { minutes: 15, model: 'standard', why: 'Time the handoff between gestures, then adjust their overlap and level against the rendered bank.' },
  },
  {
    name: 'showcase', points: 6,
    bounds: { min_ms: 260, max_ms: 2000, min_rms: 1800, max_rms: 6000 },
    quality: { min_voices: 4, min_onsets: 3, min_length_ratio: 195, min_distance: 10 },
    effort: { minutes: 30, model: 'heavy', why: 'Compose a sequence in several registers and iterate on individual attacks, decay lengths and the overall level.' },
  },
];

const seeds = [
  [0, 'click', 'Ceramic Switch', 'Set a grainy contact against two falling triangle tones. The crack of the switch and the hollow ceramic housing should both fit inside a single button press.'],
  [1, 'coin', 'Copper pickup', 'Strike one bright note and answer it higher while the first is still ringing. A short upper partial on the answer gives the pickup its copper edge.'],
  [2, 'alarm', 'Cabin Beacon', 'Send three pitched calls across a cabin and let the third dip toward a steady low reply. Their changing registers make a warning a player can recognize through a wall.'],
];

const prompts = [
  ['click', 'Soft toggle', 'Press a felt-lined toggle until it seats with a falling, muted thock. Keep the contact crisp enough that a player can tell exactly when the setting changed.'],
  ['click', 'Glass tap', 'Tap a thin glass rim and separate the bright point of contact from the quieter resonances behind it. A short decay makes this a light touch cue for a delicate control.'],
  ['click', 'Keycap return', 'Let a spring lift a keycap into a hollow plastic stop. A faint second contact makes the release distinguishable from a key press.'],
  ['coin', 'Single pickup', 'Lift a small bright note out of a softer, lower attack. Make the rise quick enough to mark one collected object even when a player touches several in succession.'],
  ['coin', 'Washer drop', 'Drop a metal washer on a hard surface with a brief edge strike and a lower vibrating tail. Let the tail settle so the listener can hear when the washer lies flat.'],
  ['jump', 'Small hop', 'Sketch a low tuck and a light upward flick inside one short gesture. The little lift should suit a character clearing a curb.'],
  ['jump', 'Spring release', 'Give a compressed spring a dull starting note and a thinner overtone as it uncoils. The leap into the upper register marks the instant of release.'],
  ['door', 'Small latch', 'Slide a small catch into its keeper with a brush, a tick and a little frame resonance. Keep the texture dry enough to use on a close-up cabinet door.'],
  ['impact', 'Wooden knock', 'Strike a hollow panel with a hard knuckle and let two wood tones speak underneath. The short strike gives a player the contact frame while the lower tone suggests the material.'],
  ['impact', 'Rubber bounce', 'Round the attack of a rubber ball and bend the body tone down as it compresses. Let a smaller rebound turn this impact into a soft landing cue.'],
  ['coin', 'Twin glint', 'Sound two bright pitches that overlap just as the second one rises. Keep their attacks distinct so a listener hears a pair of pickups in a single sweep.'],
  ['coin', 'Chute return', 'Roll a descending pair of notes through a chute with a dry clack between them. Finish lower than the opening to mark the object coming back to rest.'],
  ['jump', 'Rocket hop', 'Ignite a short noisy motor, then hand its energy to a clean rising whistle. Leave a little exhaust under the whistle so the launch feels propelled.'],
  ['jump', 'Double jump', 'Build two launches with different heights and a dip between them. Let the second start above the first so the extra midair push is easy to place.'],
  ['alarm', 'Panel warning', 'Give a panel two warning notes with an urgent first attack and a quieter answer. The uneven emphasis should leave room for a second warning to follow.'],
  ['alarm', 'Airlock ping', 'Ping an airlock sensor and let a longer reply descend behind the first note. The contrast in decay suggests a reflection inside a narrow chamber.'],
  ['door', 'Slide bolt', 'Pull a metal bolt along its guide and stop it with a short positive impact. Align the loudest contact with the end of the scrape so the locked state is audible.'],
  ['door', 'Heavy latch', 'Close a heavy latch with a sharp catch followed by a lower frame vibration. Delay the body just enough to give the door a sense of weight.'],
  ['impact', 'Tin shield', 'Hit a thin shield with a hard attack and let two nearby pitches clash in the tail. The brief beating after contact should suggest flexing metal.'],
  ['impact', 'Padded hit', 'Land a padded blow with a soft fabric burst wrapped around a low body tone. Give the compressed pad a small release so the player hears the surface give.'],
  ['alarm', 'Relay fault', 'Send three uneven relay calls and drop the last into a lower register. Add a separate contact accent so the warning carries the character of a failing mechanism.'],
  ['alarm', 'Overheat signal', 'Build successive warning voices into one swelling band and cut back to a short cooling tail. Let the rising pressure announce an overheat before the cutoff arrives.'],
  ['alarm', 'Distant siren', 'Cross a rising call with a falling answer and soften their leading edges. A later, quieter return should place the alarm beyond the immediate scene.'],
  ['door', 'Cargo hatch', 'Start a long gritty slide, hit a low end stop, then close a smaller catch. Separate those contacts in time so a player can follow the hatch from motion to lock.'],
  ['door', 'Rusty hinge', 'Cross two bending creaks at different rates as a stiff hinge turns. Finish with a quieter dry contact that reveals when the door has reached its stop.'],
  ['door', 'Vault seal', 'Seat a heavy door low in the register, compress its seal and throw a final high latch. Keep the latch clear of the lingering body so the closed state reads immediately.'],
  ['impact', 'Metal debris', 'Scatter short metallic strikes at uneven intervals and pitches. Let a last isolated rattle land after the cluster so a listener can follow the debris settling.'],
  ['impact', 'Loose drum', 'Strike a slack drumhead hard, then let loosely related low tones sag and die at different rates. A later rim vibration should expose the shell beneath the head.'],
  ['jump', 'Charged launch', 'Gather energy in a slow low rise before breaking sharply into a higher register. Carry a fading trace of the charge past liftoff so the buildup and launch feel connected.'],
  ['coin', 'Pickup cascade', 'Scatter bright pitches up a staircase and let the last one ring across the earlier decays. Vary the spacing and emphasis so the run reads as a cluster of collected objects.'],
];

function makeItem(number, tierIndex, [kind, title, summary]) {
  const id = `x${String(number).padStart(3, '0')}`;
  const tier = tiers[tierIndex];
  const slot = `sounds/${id}.json`;
  const quality = tier.quality;
  const spec = { kind, ...tier.bounds, quality };
  const needs = [
    `Use the ${kind} category. Aim for ${spec.min_ms}–${spec.max_ms} ms, with RMS ${spec.min_rms}–${spec.max_rms} PCM units.`,
    `Mix at least ${quality.min_voices} distinct audible voices.`,
    quality.min_onsets === 1 ? 'Give the sound at least one clear onset.'
      : `Place voices in at least ${quality.min_onsets} onset groups separated by 8 ms or more.`,
    `Make the longest qualifying envelope at least ${quality.min_length_ratio}% of the shortest.`,
    `Keep distance at least ${quality.min_distance}/100 from each accepted sound, or its slot minimum if higher.`,
    'Leave 20–100 ms of exact silence after the last nonzero sample.',
  ];
  const command = `node tools/desk-check/local.mjs ${slot}`;
  return {
    item_id: id,
    title,
    brief: `${summary} This is a ${tier.name} pad. ${needs.join(' ')} See docs/QUALITY.md and docs/FORMAT.md. Run ${command}. Submit the sound file alone in a pull request titled ${id}.`,
    acceptance: `For this ${tier.name} pad add one file at ${slot}, at most 4096 bytes. ${needs.join(' ')} All format, signal and copy checks apply. ${command} must print ACCEPTED.`,
    points: tier.points,
    slot_path: slot,
    check_kind: 'auto',
    depends_on: [],
    spec,
    detail: { summary, tier: tier.name, effort: tier.effort, preview: `thumbs/${number <= 3 ? '' : 'slot-'}${id}.svg`, needs },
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
