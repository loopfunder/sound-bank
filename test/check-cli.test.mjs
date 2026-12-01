import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { evaluateGate } from '../tools/desk-check/gate.mjs';
import { loadProject } from '../tools/desk-check/lib/common.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = loadProject(join(root, 'desk/project.json'));
const contents = (file) => readFileSync(join(root, file), 'utf8');

function run(script, args, env) {
  return spawnSync(process.execPath, [join(root, 'tools/desk-check', script), ...args], {
    cwd: root, env: { ...process.env, GITHUB_STEP_SUMMARY: '', ...env }, encoding: 'utf8', timeout: 30000,
  });
}

test('all three starter sounds pass through the contributor command', () => {
  const temp = mkdtempSync(join(root, 'scratch-sound-'));
  try {
    for (const id of ['x001', 'x002', 'x003']) {
      const result = run('local.mjs', [`sounds/${id}.json`], { TMPDIR: temp });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, new RegExp(`ACCEPTED: ${id} \\(\\d+ ms, RMS \\d+, peak \\d+, \\d+ sources\\)`));
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('real sound slot passes gate and the checker and verdict fail closed on changed base limits, copy, malformed bytes, and missing catalogue', () => {
  const scratch = mkdtempSync(join(root, 'scratch-sound-'));
  const specDir = join(scratch, 'base-specs');
  const catalog = join(scratch, 'base-sounds');
  const gateFile = join(scratch, 'gate.json');
  const submission = join(scratch, 'submission.json');
  const slot = 'sounds/x004.json';
  const seed = JSON.parse(contents('sounds/x001.json'));
  const example = contents('docs/FORMAT.md').match(/\x60\x60\x60json\n([\s\S]*?)\x60\x60\x60/)[1];
  const base = JSON.parse(contents('desk/items/x004.json'));
  function fileAt(text) {
    const bytes = Buffer.from(text);
    const git = {
      entryAt: (path) => path === slot ? { mode: '100644', type: 'blob', oid: 'test' } : null,
      existsOnBase: () => false,
      size: () => bytes.length,
      read: () => bytes,
    };
    const result = evaluateGate({ project, nameStatus: `A\0${slot}\0`, title: 'x004', git });
    assert.equal(result.ok, true, result.reason);
    writeFileSync(gateFile, JSON.stringify({ kind: result.kind, path: result.path, item_id: result.itemId, file: 'submission.json' }));
    writeFileSync(submission, result.bytes);
  }
  function check(status, expected, dir = catalog) {
    const result = run('sound.mjs', ['--gate', gateFile, '--existing', dir, '--specs', specDir, '--out', scratch]);
    assert.equal(result.status, status, result.stdout + result.stderr);
    assert.match(result.stdout, expected);
    const final = run('final.mjs', ['--out', scratch, '--stage', 'sound']);
    assert.equal(final.status, status, final.stdout + final.stderr);
    assert.match(final.stdout, status ? /^REJECTED:/ : /^ACCEPTED: x004/);
  }
  try {
    mkdirSync(specDir);
    mkdirSync(catalog);
    writeFileSync(join(catalog, 'x001.json'), JSON.stringify(seed));
    writeFileSync(join(specDir, 'x001.json'), contents('desk/items/x001.json'));
    writeFileSync(join(specDir, 'x004.json'), JSON.stringify(base));
    fileAt(example);
    check(1, /^REJECTED:.*voice/);
    fileAt(contents('test/fixtures/patches/x004.json'));
    check(0, /^ACCEPTED: x004 \(135 ms, RMS 2303, peak 7235, 3 sources\)/);
    check(1, /^REJECTED:/, join(scratch, 'missing-catalogue'));
    writeFileSync(join(specDir, 'x004.json'), JSON.stringify({ ...base, spec: { ...base.spec, min_ms: 136 } }));
    check(1, /^REJECTED: duration_ms/);
    writeFileSync(join(specDir, 'x004.json'), JSON.stringify(base));
    fileAt(JSON.stringify({ ...seed, id: 'x004', title: 'Different Name' }));
    check(1, /^REJECTED:.*copy of sounds\/x001\.json/);
    writeFileSync(join(catalog, 'x001.json'), '{}');
    fileAt(example);
    check(1, /^REJECTED: invalid base sounds\/x001\.json/);
    writeFileSync(submission, Buffer.from([0xc0, 0xaf]));
    check(1, /^REJECTED: file is not valid UTF-8/);

    const removal = evaluateGate({
      project, nameStatus: 'D\0sounds/x004.json\0', title: 'remove x004',
      pr: { authorId: String(project.desk_bot_id), baseRepo: 'loopfunder/sound-bank', headRepo: 'loopfunder/sound-bank', headRef: 'desk/remove-x004-deadbeef' },
      git: { existsOnBase: () => true, entryAt: () => null },
    });
    assert.equal(removal.ok, true, removal.reason);
    writeFileSync(gateFile, JSON.stringify({ kind: removal.kind, item_id: removal.itemId, path: removal.path }));
    check(0, /^ACCEPTED: removal of sounds\/x004\.json by the desk/);
    const wrongStage = run('final.mjs', ['--out', scratch, '--stage', 'gate']);
    assert.equal(wrongStage.status, 1);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('standalone sound and final verdict require an unambiguous slot name and stage', () => {
  const scratch = mkdtempSync(join(root, 'scratch-sound-'));
  try {
    const bytes = contents('sounds/x001.json');
    for (const [name, args] of [['x001', []], ['x002.json', ['--id', 'x001']]]) {
      const input = join(scratch, name);
      writeFileSync(input, bytes);
      const result = run('sound.mjs', [input, ...args, '--existing', scratch]);
      assert.equal(result.status, 1);
      assert.match(result.stdout, /file name/);
      rmSync(input);
    }
    writeFileSync(join(scratch, 'verdict.json'), JSON.stringify({ accepted: true, item_id: 'x001' }));
    const final = run('final.mjs', ['--out', scratch]);
    assert.equal(final.status, 1);
    assert.match(final.stdout, /^REJECTED:/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('binary input and change-list reads enforce their budgets before processing', async () => {
  const { readData } = await import('../tools/desk-check/sound.mjs');
  const { readBoundedBytes } = await import('../tools/desk-check/lib/common.mjs');
  const scratch = mkdtempSync(join(root, 'scratch-sound-'));
  try {
    const path = join(scratch, 'input');
    for (const [bytes, reason] of [[Buffer.from([0xff]), /UTF-8/],
      [Buffer.from([0xef, 0xbb, 0xbf, 0x20]), /byte order/], [Buffer.from([0]), /NUL/]]) {
      writeFileSync(path, bytes);
      assert.throws(() => readData(path), reason);
    }
    writeFileSync(path, Buffer.alloc(4096, 0x20));
    assert.equal(readBoundedBytes(path, 4096).length, 4096);
    // Sparse file: exercise the on-disk size check without allocating 64 MiB.
    truncateSync(path, 64 * 1024 * 1024);
    assert.throws(() => readData(path), /4096/);
    const result = run('gate.mjs', ['--name-status', path, '--out', scratch, '--repo', scratch,
      '--project', join(root, 'desk/project.json')]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /REJECTED:.*203/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
