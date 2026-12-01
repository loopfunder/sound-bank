#!/usr/bin/env node
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Build a static catalogue after merges, crediting the most recent addition
// of each slot. --no-history is useful before a repository has been created.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSound, loadSpec, publicationSpec, readData } from '../desk-check/sound.mjs';
import { makeThumbs } from '../make-thumbs.mjs';
import { ID } from '../../src/synth.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export { handleFrom, parseLog } from './history.mjs';
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

const seedIds = new Set(JSON.parse(readFileSync(join(ROOT, 'desk/kit.json'), 'utf8')).seedIds);

export function buildSoundsIndex(entries, specFor, items = []) {
  const details = new Map(items.map(item => [item.item_id, item.detail]));
  const sounds = [...entries].sort((a, b) => a.file.localeCompare(b.file)).map((entry) => {
    const id = entry.file.slice(0, -5);
    if (!entry.file.endsWith('.json') || !ID.test(id)) throw new Error(`invalid slot file ${entry.file}`);
    const result = checkSound(entry.text, { expectedId: id, spec: specFor(id, entry.text) });
    if (!result.ok) throw new Error(`${entry.file}: ${result.errors[0]}`);
    const author = authorFrom(entry) ?? (seedIds.has(id) ? 'Sound Bank' : 'Unknown contributor');
    return { patch: result.patch, author, stats: result.stats, detail: details.get(id) };
  });
  const filled = new Set(sounds.map(({ patch }) => patch.id));
  const openItems = items.filter(item => !filled.has(item.item_id) && !seedIds.has(item.item_id));
  return { version: 1, generated_by: 'tools/registry/build-sounds-index.mjs', sounds, openItems };
}

export function addedBy(file, cwd = ROOT) {
  return addedCredit("sounds/" + file, cwd);
}

export function main() {
  const dir = join(ROOT, 'sounds');
  const withHistory = !process.argv.includes('--no-history');
  const files = readdirSync(dir).filter((file) => file.endsWith('.json') && ID.test(file.slice(0, -5)));
  const entries = files.map((file) => ({
    file, text: readData(join(dir, file)), ...(withHistory ? addedBy(file) : {}),
  }));
  const specDir = join(ROOT, 'desk/items');
  const items = readdirSync(specDir).sort().map(name => JSON.parse(readData(join(specDir, name), 16384)));
  const index = buildSoundsIndex(entries, (id, text) =>
    publicationSpec(text, id, loadSpec(specDir, id), specDir), items);
  makeThumbs(ROOT, items, index.sounds, { check: process.argv.includes('--check') });
  const next = JSON.stringify(index, null, 2) + '\n';
  const target = join(dir, 'index.json');
  if (process.argv.includes('--check')) {
    let previous;
    try { previous = readFileSync(target, 'utf8'); } catch {}
    if (previous !== next) {
      console.error('sounds/index.json is out of date. Run npm run registry.');
      process.exitCode = 1;
    }
    return;
  }
  writeFileSync(target, next);
  console.log(`sounds/index.json: ${index.sounds.length} sounds`);
}
