#!/usr/bin/env node
// Build a static catalogue after merges, crediting the most recent addition
// of each slot. --no-history is useful before a repository has been created.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSound, loadSpec, readData } from '../desk-check/sound.mjs';
import { ID } from '../../src/synth.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HANDLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NOREPLY_RE = /^(?:[0-9]+\+)?([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})@users\.noreply\.github\.com$/i;
const DESK_APP_RE = /^\d+\+loopfunder-desk\[bot\]@users\.noreply\.github\.com$/;
const BUILDER_LINE_RE = /^Builder: ~([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})$/;

export function handleFrom({ email, name }) {
  const m = NOREPLY_RE.exec(email ?? '');
  if (m) return m[1].toLowerCase();
  if (typeof name === 'string' && HANDLE_RE.test(name)) return name.toLowerCase();
  return null;
}

export function authorFrom({ email, name, message }) {
  if (DESK_APP_RE.test(email ?? '')) {
    for (const line of String(message ?? '').split(/\r?\n/)) {
      const m = BUILDER_LINE_RE.exec(line);
      if (m) return `~${m[1].toLowerCase()}`;
    }
  }
  return handleFrom({ email, name });
}

// git log output, one record per adding commit ("e-mail NUL name NUL message RS"), newest first
// (--topo-order: a commit is listed before its ancestors whatever its date says). The commit that
// added the file as it exists now is the first record.
export function parseLog(out) {
  const records = String(out).split('\x1e').map((r) => r.replace(/^\n/, '')).filter((r) => r.trim());
  const newest = records[0];
  if (!newest) return {};
  const [email, name, message] = newest.split('\0');
  return { email, name, message };
}

export function buildSoundsIndex(entries, specFor) {
  const sounds = [...entries].sort((a, b) => a.file.localeCompare(b.file)).map((entry) => {
    const id = entry.file.slice(0, -5);
    if (!entry.file.endsWith('.json') || !ID.test(id)) throw new Error(`invalid slot file ${entry.file}`);
    const result = checkSound(entry.text, { expectedId: id, spec: specFor(id) });
    if (!result.ok) throw new Error(`${entry.file}: ${result.errors[0]}`);
    const author = authorFrom(entry) ?? (['x001', 'x002', 'x003'].includes(id) ? 'Sound Bank' : 'Unknown contributor');
    return { patch: result.patch, author, stats: result.stats };
  });
  return { version: 1, generated_by: 'tools/registry/build-sounds-index.mjs', sounds };
}

export function addedBy(file, cwd = ROOT) {
  try {
    const path = `sounds/${file}`;
    const out = execFileSync('git', ['log', '--topo-order', '--diff-filter=A', '--format=%ae%x00%an%x00%B%x1e', '--', path],
      { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
    return parseLog(out);
  } catch {
    return {};
  }
}

function main() {
  const dir = join(ROOT, 'sounds');
  const withHistory = !process.argv.includes('--no-history');
  const files = readdirSync(dir).filter((file) => file.endsWith('.json') && ID.test(file.slice(0, -5)));
  const entries = files.map((file) => ({
    file, text: readData(join(dir, file)), ...(withHistory ? addedBy(file) : {}),
  }));
  const index = buildSoundsIndex(entries, (id) => loadSpec(join(ROOT, 'desk/items'), id));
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
