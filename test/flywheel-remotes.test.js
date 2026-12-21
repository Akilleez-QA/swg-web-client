import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGateRemotes } from '../tools/flywheel-remotes.mjs';

test('flywheel accepts a fresh fork clone and the read-only upstream layout', t => {
  const root = mkdtempSync(join(tmpdir(), 'fork-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false',
    '-c', 'core.hooksPath=disabled', 'commit', '-q', '--allow-empty', '-m', 'fixture');
  const check = () => runGateRemotes(root);
  assert.equal(check().ok, false);
  git('remote', 'add', 'origin', 'https://github.com/Akilleez-QA/swg-web-client.git');
  assert.equal(check().ok, true);
  git('remote', 'rename', 'origin', 'fork');
  assert.equal(check().ok, true);
  git('remote', 'add', 'origin', 'https://example.invalid/another-repo');
  assert.equal(check().ok, false);
  git('remote', 'set-url', '--push', 'origin', 'no_push');
  assert.equal(check().ok, true);
  git('remote', 'set-url', '--push', 'fork', 'git@github.com:Akilleez-QA/swg-web-client.git');
  assert.equal(check().ok, true);
  git('remote', 'set-url', '--add', '--push', 'fork', 'https://example.invalid/second-target');
  const result = check();
  assert.equal(result.ok, false);
  assert.doesNotMatch(JSON.stringify(result), /github|example\.invalid|second-target/);
});
