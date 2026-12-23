import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { looseRootSizes } from '../lib/native-app.js';
import { runGateRemotes } from '../tools/flywheel-remotes.mjs';
import {
  SYNTAX_TARGETS,
  checkOriginRemote,
  checkSyntax,
} from '../tools/flywheel-doctor.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const GEN_PINS_SCRIPT = join(REPO_ROOT, 'tools', 'generate-native-pins.mjs');
const SHIP_SCRIPT = join(REPO_ROOT, 'tools', 'flywheel-ship.mjs');

const VALID_FORK = 'https://github.com/Akilleez-QA/swg-web-client.git';
const UPSTREAM_ORIGIN = 'https://github.com/Cekis/swg-web-client.git';

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeRel(root, rel, content) {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

// ---------------------------------------------------------------------------
// RT-16-06: generate-native-pins --base-loose preserves custom size pin
// ---------------------------------------------------------------------------
test('RT-16-06 (contract 0bd15d4f): generate-native-pins --base-loose retains approved custom loose name and rehashes updated size', (t) => {
  const dir = makeTempDir(t, 'swg-rt1606-');
  const looseDir = join(dir, 'loose');
  mkdirSync(join(looseDir, 'texture'), { recursive: true });
  const baseLoose = join(dir, 'base-loose.json');
  const outLoose = join(dir, 'out-loose.json');

  const rootRows = [];
  for (const [rootName, size] of looseRootSizes) {
    writeFileSync(join(looseDir, rootName), Buffer.alloc(size, 0x20));
    rootRows.push({ name: rootName, bytes: size });
  }

  // Non-root, non-program approved name may update bytes during HD refresh per 0bd15d4f.
  const name = 'texture/custom_rt1606.dds';
  const updatedData = Buffer.alloc(96, 0x62);
  writeFileSync(join(looseDir, name), updatedData);
  writeFileSync(baseLoose, JSON.stringify([...rootRows, { name, bytes: 64 }]), 'utf8');

  const okRun = spawnSync(process.execPath, [
    GEN_PINS_SCRIPT,
    '--base-loose', baseLoose,
    '--loose-dir', looseDir,
    '--out-loose', outLoose,
  ], { encoding: 'utf8' });
  assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);
});

// ---------------------------------------------------------------------------
// RT-25-01: Git url.*.insteadOf / pushInsteadOf targeting protected origin
// ---------------------------------------------------------------------------
test('RT-25-01: flywheel guards reject url.*.insteadOf and pushInsteadOf targeting protected origin URL', (t) => {
  const dir = makeTempDir(t, 'swg-rt2501-');
  const repo = join(dir, 'repo');
  const emptyCfg = join(dir, 'empty.gitconfig');
  mkdirSync(repo, { recursive: true });
  writeFileSync(emptyCfg, '', 'utf8');
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: emptyCfg,
    GIT_TERMINAL_PROMPT: '0',
    CUDA_VISIBLE_DEVICES: '',
    HIP_VISIBLE_DEVICES: '',
    LIBGL_ALWAYS_SOFTWARE: '1',
    __GLX_VENDOR_LIBRARY_NAME: 'mesa',
  };
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env });

  writeRel(repo, 'README.md', 'seed\n');
  mkdirSync(join(repo, 'tools'), { recursive: true });
  copyFileSync(SHIP_SCRIPT, join(repo, 'tools', 'flywheel-ship.mjs'));
  git('init', '-q', '-b', 'hd-remaster-64bit');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('add', '-A');
  git('commit', '-q', '-m', 'seed');
  git('remote', 'add', 'origin', UPSTREAM_ORIGIN);
  git('remote', 'set-url', '--push', 'origin', 'no_push');
  git('remote', 'add', 'fork', VALID_FORK);

  // Target origin URL via pushInsteadOf (base points at protected origin).
  git('config', `url.${UPSTREAM_ORIGIN}.pushInsteadOf`, VALID_FORK);
  assert.equal(runGateRemotes(repo).ok, false);
  assert.equal(checkOriginRemote(repo).ok, false);
  const ship1 = spawnSync(process.execPath, [join(repo, 'tools', 'flywheel-ship.mjs')], { cwd: repo, encoding: 'utf8', env });
  assert.notEqual(ship1.status, 0);
  assert.match(ship1.stderr, /ABORT:/);
  assert.doesNotMatch(ship1.stderr, /cekis/i);

  // Explicit fork pushurl bypass attempt: pushInsteadOf targeting origin is still blocked by rewrite guard.
  git('remote', 'set-url', '--push', 'fork', VALID_FORK);
  assert.equal(runGateRemotes(repo).ok, false);
  assert.equal(checkOriginRemote(repo).ok, false);
  const ship1b = spawnSync(process.execPath, [join(repo, 'tools', 'flywheel-ship.mjs')], { cwd: repo, encoding: 'utf8', env });
  assert.notEqual(ship1b.status, 0);
  assert.match(ship1b.stderr, /git url rewrite targets protected origin URL/);
  assert.doesNotMatch(ship1b.stderr, /cekis/i);

  // Reset and test insteadOf rewriting protected origin prefix to another host.
  git('config', '--unset-all', `url.${UPSTREAM_ORIGIN}.pushInsteadOf`);
  git('config', 'url.https://evil.example/.insteadOf', 'https://github.com/Cekis/');
  assert.equal(runGateRemotes(repo).ok, false);
  assert.equal(checkOriginRemote(repo).ok, false);
  const ship2 = spawnSync(process.execPath, [join(repo, 'tools', 'flywheel-ship.mjs')], { cwd: repo, encoding: 'utf8', env });
  assert.notEqual(ship2.status, 0);
  assert.match(ship2.stderr, /git url rewrite targets protected origin URL/);
  assert.doesNotMatch(ship2.stderr, /evil\.example|cekis/i);
});

test('RT-25-03: flywheel-doctor checkSyntax scans lib and public recursively', async (t) => {
  assert.ok(
    SYNTAX_TARGETS.some((entry) => entry.dir === 'public' && entry.ext === '.js'),
    'SYNTAX_TARGETS must include public/*.js',
  );

  const root = makeTempDir(t, 'swg-rt2503-');
  writeRel(root, 'tools/ok.mjs', 'export const a = 1;\n');
  writeRel(root, 'lib/ok.js', 'export const b = 2;\n');
  writeRel(root, 'lib/deeper/bad-one.js', 'export const broken = (\n');
  writeRel(root, 'lib/other/bad-two.js', 'function oops { return 1; }\n');
  writeRel(root, 'public/bad-client.js', 'const x = ;;;\n');
  writeRel(root, 'public/native/ok.mjs', 'export const c = 3;\n');

  const res = await checkSyntax(root);
  assert.equal(res.ok, false);
  const failedFiles = res.failures.map((f) => f.file).sort();
  assert.deepEqual(failedFiles, [
    'lib/deeper/bad-one.js',
    'lib/other/bad-two.js',
    'public/bad-client.js',
  ]);
});
