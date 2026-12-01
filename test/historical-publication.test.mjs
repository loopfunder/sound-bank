import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runTemplateCheck } from '../tools/desk-check/template-check.mjs';

test('an earlier admission can be published but the same patch cannot fill its reopened pad', async t => {
  const root = mkdtempSync(join(tmpdir(), 'sound-publication-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const specs = join(root, 'desk/items');
  mkdirSync(specs, { recursive: true });
  mkdirSync(join(root, 'sounds'));
  const item = JSON.parse(readFileSync(new URL('../desk/items/x007.json', import.meta.url)));
  const text = readFileSync(new URL('./fixtures/patches/lazy-x007.json', import.meta.url), 'utf8');
  writeFileSync(join(specs, 'x007.json'), JSON.stringify(item));
  const { quality, ...oldSpec } = item.spec;
  const sha256 = createHash('sha256').update(text).digest('hex');
  writeFileSync(join(root, 'desk/legacy.json'), JSON.stringify({ x007: { sha256, spec: oldSpec } }));
  const submission = { root, itemId: 'x007', path: item.slot_path, text };
  assert.equal((await runTemplateCheck({ ...submission, publication: true })).accepted, true);
  assert.match((await runTemplateCheck(submission)).reason, /1 distinct audible voice/);
  assert.match((await runTemplateCheck({ ...submission, publication: true, text: text + ' ' })).reason, /1 distinct audible voice/);
  writeFileSync(join(specs, 'x007.json'), JSON.stringify({ ...item, spec: oldSpec }));
  assert.match((await runTemplateCheck(submission)).reason, /quality/);
});
