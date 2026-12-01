// The sound list credits the commit that added each file as it exists now. A
// sound can be removed by the desk and later added again by someone else; the
// credit must follow the most recent addition, not the first one ever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedBy, authorFrom } from '../tools/registry/build-sounds-index.mjs';

const hasGit = process.env.SOUND_BANK_NO_GIT !== '1' && spawnSync('git', ['--version']).status === 0;

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'registry-git-'));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'sounds'), { recursive: true });
  const git = (email, name, date, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  git('t@example.invalid', 't', '2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main', '--template=');
  return { root, repo, git };
}

const ALICE = '11+alice@users.noreply.github.com';
const BOB = '22+bob@users.noreply.github.com';
const DESK = '363262555+loopfunder-desk[bot]@users.noreply.github.com';

test('real git: a sound removed by the desk and added again is credited to the newest adder', { skip: !hasGit && 'real Git fixture disabled or unavailable' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    const commit = (email, name, date, msg) => (git(email, name, date, 'add', '-A'), git(email, name, date, 'commit', '-q', '-m', msg));
    writeFileSync(join(repo, 'sounds', 'x004.json'), '{"id":"x004","v":1}');
    commit(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'x004 (#1)');
    assert.equal(authorFrom(addedBy('x004.json', repo)), 'alice');

    rmSync(join(repo, 'sounds', 'x004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-03-01T00:00:00Z', 'Remove x004 (#2)');
    writeFileSync(join(repo, 'sounds', 'x004.json'), '{"id":"x004","v":2}');
    // Credit follows history, not dates: a re-adding commit with an earlier date is still the newest addition.
    commit(BOB, 'Bob', '2026-01-15T00:00:00Z', 'x004 (#3)');
    assert.equal(authorFrom(addedBy('x004.json', repo)), 'bob');

    rmSync(join(repo, 'sounds', 'x004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-04-01T00:00:00Z', 'Remove x004 (#4)');
    writeFileSync(join(repo, 'sounds', 'x004.json'), '{"id":"x004","v":3}');
    commit(DESK, 'loopfunder-desk[bot]', '2026-05-01T00:00:00Z', 'x004 (#5)\n\nBuilder: ~carol');
    assert.equal(authorFrom(addedBy('x004.json', repo)), '~carol');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real git: a sound never removed keeps its only adder, and a missing file gives no author', { skip: !hasGit && 'real Git fixture disabled or unavailable' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    writeFileSync(join(repo, 'sounds', 'x004.json'), '{}');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'add', '-A');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'commit', '-q', '-m', 'x004 (#1)');
    writeFileSync(join(repo, 'sounds', 'x004.json'), '{"edited":true}');
    git(BOB, 'Bob', '2026-03-01T00:00:00Z', 'commit', '-q', '-am', 'edit x004');
    assert.equal(authorFrom(addedBy('x004.json', repo)), 'alice', 'an edit is not an addition');
    assert.deepEqual(addedBy('x099.json', repo), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
