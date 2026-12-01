// End-to-end gate runs against real git repositories built in a temp folder,
// the way CI uses it: a merge commit whose first parent is base, a name-status
// listing written to a file, and the gate CLI reading the repository as data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'gate.mjs');
const SOUND = join(dirname(fileURLToPath(import.meta.url)), '..', 'sound.mjs');
const FINAL = join(dirname(fileURLToPath(import.meta.url)), '..', 'final.mjs');

const hasGit = process.env.SOUND_BANK_NO_GIT !== '1' && spawnSync('git', ['--version']).status === 0;
const skipGit = !hasGit && 'real Git fixture disabled or unavailable';

const project = {
  slug: 'test-project',
  check_name: 'desk-check',
  slots: [{ pattern: '^sounds/(?<item>x[0-9]{3})\\.json$', item_id: '{item}', max_bytes: 4096 }],
  protected: ['tools/**', '.github/**', 'desk/**', 'package.json'],
};

const ROOT = new URL('../../../', import.meta.url);
const BASE_SOUND = JSON.parse(readFileSync(new URL('sounds/x001.json', ROOT), 'utf8'));
const GOOD_SOUND = { ...BASE_SOUND, id: 'x002', title: 'Test sound', sources: [
  { wave: 'triangle', gain: 8500, start_hz: 640, end_hz: 320, delay_ms: 0, attack_ms: 2, hold_ms: 9, release_ms: 54 },
], duration_ms: 90 };

const spec = { kind: 'click', min_ms: 40, max_ms: 260, min_rms: 900, max_rms: 7600 };
const item = (id) => ({ item_id: id, slot_path: `sounds/${id}.json`, spec });

function makeRepo(prChange, proj = project) {
  const root = mkdtempSync(join(tmpdir(), 'desk-gate-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const env = {
    ...process.env,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  git('init', '-q', '-b', 'main', '--template=');
  mkdirSync(join(repo, 'sounds'));
  writeFileSync(join(repo, 'sounds', 'x001.json'), JSON.stringify(BASE_SOUND));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'pr');
  prChange(repo, git);
  git('add', '-A');
  git('commit', '-q', '-m', 'pr');
  git('checkout', '-q', '--detach', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
  const scratch = join(root, 'scratch');
  mkdirSync(scratch);
  writeFileSync(join(scratch, 'name-status.z'), execFileSync('git', ['diff', '--name-status', '-z', '--no-renames', 'HEAD^1', 'HEAD'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }));
  writeFileSync(join(root, 'project.json'), JSON.stringify(proj));
  return { root, repo, scratch };
}

function runGate({ root, repo, scratch }, title, facts = {}) {
  const r = spawnSync(process.execPath, [GATE, '--repo', join(repo, '.git'), '--name-status', join(scratch, 'name-status.z'), '--project', join(root, 'project.json'), '--out', scratch], {
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? tmpdir(), HOME: root, ...(title === undefined ? {} : { PR_TITLE: title }), ...facts },
    encoding: 'utf8',
  });
  return r;
}

// The two steps after the gate, as the workflow runs them: the sound step only
// when the gate passed, the verdict step always.
function runRest({ root, scratch }, gateStatus, { existing, specs } = {}) {
  const opts = { env: { PATH: process.env.PATH }, encoding: 'utf8' };
  const baseSounds = join(root, 'base-sounds');
  const baseSpecs = join(root, 'base-specs');
  mkdirSync(baseSounds, { recursive: true });
  mkdirSync(baseSpecs, { recursive: true });
  for (const [name, text] of Object.entries(existing ?? { 'x001.json': JSON.stringify(BASE_SOUND) })) {
    writeFileSync(join(baseSounds, name), text);
  }
  for (const [name, text] of Object.entries(specs ?? { 'x001.json': JSON.stringify(item('x001')), 'x002.json': JSON.stringify(item('x002')) })) {
    writeFileSync(join(baseSpecs, name), text);
  }
  const sound =
    gateStatus === 0
      ? spawnSync(process.execPath, [SOUND, '--gate', join(scratch, 'gate.json'), '--existing', baseSounds, '--specs', baseSpecs, '--out', scratch], opts)
      : null;
  const final = spawnSync(process.execPath, [FINAL, '--out', scratch, '--stage', 'sound'], opts);
  return { sound, final };
}

test('real git: a single added sound passes gate and is extracted as data', { skip: skipGit }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'sounds', 'x002.json'), '{"id":"x002"}'));
  try {
    const r = runGate(ctx, 'x002');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: sounds\/x002\.json -> x002/m);
    assert.equal(readFileSync(join(ctx.scratch, 'submission.json'), 'utf8'), '{"id":"x002"}');
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.item_id, 'x002');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a symlink in the slot is rejected', { skip: skipGit }, () => {
  const ctx = makeRepo((repo) => symlinkSync('/etc/passwd', join(repo, 'sounds', 'x002.json')));
  try {
    const r = runGate(ctx, 'x002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*regular file/m);
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.equal(v.accepted, false);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: modifying an existing sound is rejected', { skip: skipGit }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'sounds', 'x001.json'), '{"id":"x001","x":1}'));
  try {
    const r = runGate(ctx, 'x001');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*must be added/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a file name with a command substitution is rejected and nothing runs', { skip: skipGit }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'sounds', '$(touch PWNED).json'), '{}'));
  try {
    const r = runGate(ctx, 'x002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*path/m);
    assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
    assert.equal(existsSync(join(ctx.scratch, 'PWNED')), false);
    assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: two files are rejected', { skip: skipGit }, () => {
  const ctx = makeRepo((repo) => {
    writeFileSync(join(repo, 'sounds', 'x002.json'), '{}');
    writeFileSync(join(repo, 'package.json'), '{}');
  });
  try {
    const r = runGate(ctx, 'x002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*exactly one file/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('gate CLI fails closed when the title is missing', { skip: skipGit }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'sounds', 'x002.json'), '{}'));
  try {
    const r = runGate(ctx, undefined);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: /m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

// Removals by the desk.
const DESK_BOT_ID = '363262555';
const withBot = { ...project, desk_bot_id: Number(DESK_BOT_ID) };
const deskEnv = () => ({ PR_AUTHOR_ID: DESK_BOT_ID, PR_HEAD_REPO: 'loopfunder/sound-bank', PR_BASE_REPO: 'loopfunder/sound-bank', PR_HEAD_REF: 'desk/remove-x001-0a1b2c3d' });
const removeK001 = (repo) => rmSync(join(repo, 'sounds', 'x001.json'));

test('real git: a removal by the desk is accepted end to end (gate, sound step, verdict)', { skip: skipGit }, () => {
  const ctx = makeRepo(removeK001, withBot);
  try {
    const r = runGate(ctx, 'remove x001', deskEnv());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: removal of sounds\/x001\.json -> x001$/m);
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.kind, 'remove');
    assert.equal(gate.path, 'sounds/x001.json');
    assert.equal(gate.item_id, 'x001');
    assert.equal(gate.file, undefined, 'nothing is extracted for a removal');
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const { sound, final } = runRest(ctx, r.status);
    assert.equal(sound.status, 0, sound.stdout + sound.stderr);
    assert.match(sound.stdout, /^ACCEPTED: removal of sounds\/x001\.json by the desk$/m);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.deepEqual([v.stage, v.accepted, v.kind], ['sound', true, 'remove']);
    assert.equal(final.status, 0, final.stdout + final.stderr);
    assert.match(final.stdout, /^ACCEPTED: x001$/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a removal fails the check when any one condition fails', { skip: skipGit }, () => {
  const cases = [
    ['wrong author id', withBot, { PR_AUTHOR_ID: '1' }, /author/],
    ['missing desk_bot_id', project, {}, /desk_bot_id/],
    ['a fork as head', withBot, { PR_HEAD_REPO: 'mallory/sound-bank' }, /head repository/],
    ['a branch not starting with desk/remove-', withBot, { PR_HEAD_REF: 'remove-x001' }, /branch/],
    ['facts missing from env', withBot, { PR_AUTHOR_ID: undefined, PR_HEAD_REPO: undefined, PR_BASE_REPO: undefined, PR_HEAD_REF: undefined }, /author/],
    ['a malformed author id', withBot, { PR_AUTHOR_ID: `${DESK_BOT_ID}\n::error::forged` }, /author/],
    ['a malformed branch', withBot, { PR_HEAD_REF: 'desk/remove-$(touch PWNED)' }, /branch/],
  ];
  for (const [name, proj, override, reason] of cases) {
    const ctx = makeRepo(removeK001, proj);
    try {
      const env = { ...deskEnv(), ...override };
      for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
      const r = runGate(ctx, 'x001', env);
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1, name);
      assert.ok(!/^::/m.test(r.stdout), `${name}: no workflow command can be started from the output`);
      assert.equal(existsSync(join(ctx.scratch, 'gate.json')), false, name);
      assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
      assert.match(final.stdout, /^REJECTED: /m);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: two deleted files, a deleted non-slot file, and a delete plus an add are rejected', { skip: skipGit }, () => {
  const cases = [
    ['two deleted files', (repo) => (writeFileSync(join(repo, 'sounds', 'x002.json'), '{}'), null), (repo) => (rmSync(join(repo, 'sounds', 'x001.json')), rmSync(join(repo, 'sounds', 'x002.json'))), /exactly one file/],
    ['a deleted file outside a slot', (repo) => writeFileSync(join(repo, 'NOTES.md'), 'x'), (repo) => rmSync(join(repo, 'NOTES.md')), /not a slot/],
    ['a delete plus an add', null, (repo) => (rmSync(join(repo, 'sounds', 'x001.json')), writeFileSync(join(repo, 'sounds', 'x002.json'), '{}')), /exactly one file/],
  ];
  for (const [name, extraBase, change, reason] of cases) {
    const ctx = makeRepo((repo, git) => {
      if (extraBase) {
        extraBase(repo);
        git('add', '-A');
        git('commit', '-q', '-m', 'more base');
        git('checkout', '-q', 'main');
        git('merge', '-q', '--ff-only', 'pr');
        git('checkout', '-q', 'pr');
      }
      change(repo);
    }, withBot);
    try {
      const r = runGate(ctx, 'x001', deskEnv());
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: an ordinary added sound passes end to end (gate, sound check, final)', { skip: skipGit }, () => {
  const text = JSON.stringify(GOOD_SOUND);
  for (const facts of [{}, deskEnv(), { PR_AUTHOR_ID: 'junk', PR_HEAD_REPO: 'mallory/fork', PR_BASE_REPO: '', PR_HEAD_REF: 'main' }]) {
    const ctx = makeRepo((repo) => writeFileSync(join(repo, 'sounds', 'x002.json'), text), withBot);
    try {
      const r = runGate(ctx, 'x002', facts);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /^GATE OK: sounds\/x002\.json -> x002/m);
      assert.equal(JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8')).kind, 'add');
      const rest = runRest(ctx, r.status);
      assert.equal(rest.sound.status, 0, rest.sound.stdout + rest.sound.stderr);
      assert.match(rest.sound.stdout, /^ACCEPTED: x002 \(90 ms, RMS 2681, peak 7776, 1 source\)$/m);
      assert.equal(rest.final.status, 0, rest.final.stdout + rest.final.stderr);
      assert.match(rest.final.stdout, /^ACCEPTED: x002$/m);
      // and the title rule still applies
      const bad = runGate(ctx, 'x003', facts);
      assert.notEqual(bad.status, 0);
      assert.match(bad.stdout, /title/);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: a renamed and reordered copy of a merged sound passes the gate but fails the check', { skip: skipGit }, () => {
  const original = { ...BASE_SOUND, title: 'Original sound' };
  const copy = { ...original, id: 'x002', title: 'New name', sources: [...original.sources].reverse() };
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'sounds', 'x002.json'), JSON.stringify(copy)));
  try {
    const r = runGate(ctx, 'x002');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const { sound, final } = runRest(ctx, r.status, { existing: { 'x001.json': JSON.stringify(original) } });
    assert.notEqual(sound.status, 0, sound.stdout);
    assert.match(sound.stdout, /^REJECTED: .*sounds\/x001\.json/m);
    assert.notEqual(final.status, 0);
    assert.match(final.stdout, /^REJECTED: .*sounds\/x001\.json/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('the sound step refuses a gate.json of an unknown kind', () => {
  const root = mkdtempSync(fileURLToPath(new URL('scratch-sound-', ROOT)));
  try {
    for (const gate of [{ kind: 'weird', item_id: 'x001' }, { kind: 'remove', item_id: 'x001' }, { kind: 'remove', path: 'sounds/x001.json' }]) {
      writeFileSync(join(root, 'gate.json'), JSON.stringify(gate));
      const r = spawnSync(process.execPath, [SOUND, '--gate', join(root, 'gate.json'), '--out', root], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
      assert.notEqual(r.status, 0, JSON.stringify(gate));
      assert.match(r.stdout, /^REJECTED: /m);
      assert.equal(JSON.parse(readFileSync(join(root, 'verdict.json'), 'utf8')).accepted, false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
