#!/usr/bin/env node
// Runs the same checks CI runs, on one local file.
//   node tools/desk-check/local.mjs <path-to-your-file>
//
// What it cannot check locally: that your pull request changes nothing else,
// that the path does not exist on main yet, and the pull request title. It
// prints the title CI will expect.
import { lstatSync, realpathSync } from 'node:fs';
import { join, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSafePath, isProtected, matchSlot, decodeUtf8, readBoundedBytes, loadProject, finish } from './lib/common.mjs';
import { runTemplateCheck } from './template-check.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (args.length !== 1) {
    console.log('usage: node tools/desk-check/local.mjs <path-to-your-file> [--docker]');
    process.exit(2);
  }
  const reject = (reason) => process.exit(finish(null, { accepted: false, reason }));
  const abs = resolve(args[0]);
  let st;
  try {
    st = lstatSync(abs);
  } catch {
    reject(`no such file: ${args[0]}`);
  }
  if (st.isSymbolicLink() || !st.isFile()) reject('the file must be a regular file, not a symlink or folder');
  const rel = relative(realpathSync(ROOT), realpathSync(abs)).split(sep).join('/');
  if (rel.startsWith('..')) reject('the file must be inside this repository, at its slot path');

  const project = loadProject(join(ROOT, 'desk', 'project.json'));
  const unsafe = isSafePath(rel);
  if (unsafe) reject(`bad path: ${unsafe}`);
  if (isProtected(project, rel)) reject(`path ${rel} is protected`);
  const match = matchSlot(project, rel);
  if (!match) reject(`path ${rel} is not a slot this project accepts`);
  if (st.size > match.slot.max_bytes) reject(`file is too large (${st.size} bytes, max ${match.slot.max_bytes})`);
  let bytes;
  try {
    bytes = readBoundedBytes(abs, match.slot.max_bytes);
  } catch (error) {
    reject(error.message);
  }
  if (bytes.length === 0) reject('file is empty');
  const decoded = decodeUtf8(bytes);
  if (decoded.reason) reject(decoded.reason);

  console.log(`path: ${rel}`);
  console.log(`item: ${match.itemId}  (your pull request title must be exactly: ${match.itemId})`);
  console.log('not checked locally: the pull request adds only this file, and the path is not on main yet');

  const verdict = await runTemplateCheck({ text: decoded.text, path: rel, itemId: match.itemId, root: ROOT });
  process.exitCode = finish(null, verdict);
}

main().catch(error => {
  process.exitCode = finish(null, { accepted: false, reason: error.message });
});
