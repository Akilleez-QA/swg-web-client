import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const FLYWHEEL_SRC = join(REPO_ROOT, 'tools', 'flywheel-eval.mjs');
const REMOTES_SRC = join(REPO_ROOT, 'tools', 'flywheel-remotes.mjs');
const VALID_FORK_URL = 'https://github.com/Akilleez-QA/swg-web-client.git';
const MAX_INPUT_FILE_BYTES = 8 * 1024 * 1024;

const CPU_ENV = {
  ...process.env,
  CUDA_VISIBLE_DEVICES: '',
  HIP_VISIBLE_DEVICES: '',
  LIBGL_ALWAYS_SOFTWARE: '1',
  __GLX_VENDOR_LIBRARY_NAME: 'mesa',
};

function makeTempDir(t, prefix = 'w10-eval-harden-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function runGit(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', env: CPU_ENV });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
}

function makeFakeRepo(t, { testSrc, testName = 'smoke.test.js' } = {}) {
  const root = makeTempDir(t);
  const repo = join(root, 'repo');
  const out = join(root, 'out');
  mkdirSync(join(repo, 'tools'), { recursive: true });
  mkdirSync(join(repo, 'test'), { recursive: true });
  mkdirSync(out, { recursive: true });

  const script = join(repo, 'tools', 'flywheel-eval.mjs');
  copyFileSync(FLYWHEEL_SRC, script);
  copyFileSync(REMOTES_SRC, join(repo, 'tools', 'flywheel-remotes.mjs'));
  symlinkSync(join(REPO_ROOT, 'package.json'), join(repo, 'package.json'));
  symlinkSync(join(REPO_ROOT, 'server.js'), join(repo, 'server.js'));
  symlinkSync(join(REPO_ROOT, 'lib'), join(repo, 'lib'));
  symlinkSync(join(REPO_ROOT, 'public'), join(repo, 'public'));

  writeFileSync(
    join(repo, 'test', testName),
    testSrc ?? "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('smoke', () => assert.equal(1, 1));\n",
    'utf8',
  );

  runGit(repo, ['init', '-b', 'hd-remaster-64bit']);
  runGit(repo, ['config', 'user.name', 'Test User']);
  runGit(repo, ['config', 'user.email', 'test@example.invalid']);
  runGit(repo, ['commit', '--allow-empty', '-m', 'init synthetic repo']);
  runGit(repo, ['remote', 'add', 'origin', 'https://github.com/Cekis/swg-web-client.git']);
  runGit(repo, ['remote', 'set-url', '--push', 'origin', 'no_push']);
  runGit(repo, ['remote', 'add', 'fork', VALID_FORK_URL]);

  return { root, repo, out, script, reportPath: join(out, 'latest.json') };
}

function runEval(cwd, script, args, extraEnv = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...CPU_ENV, ...extraEnv },
    timeout: 15_000,
  });
}

test('W9 #9: runGateTests strips LD_PRELOAD, LD_LIBRARY_PATH, NODE_PATH, NODE_OPTIONS, and NODE_TEST_CONTEXT', (t) => {
  const { repo, script, reportPath } = makeFakeRepo(t, {
    testSrc: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "test('env sanitized', () => {",
      "  for (const key of ['LD_PRELOAD', 'LD_LIBRARY_PATH', 'NODE_PATH', 'NODE_OPTIONS']) {",
      "    assert.equal(process.env[key], undefined, `${key} leaked into test child`);",
      "  }",
      "  // node --test sets NODE_TEST_CONTEXT=child-v8 for isolated children, so verify caller sentinel was stripped.",
      "  assert.notEqual(process.env.NODE_TEST_CONTEXT, 'sentinel-from-caller', 'NODE_TEST_CONTEXT leaked from caller');",
      "});",
    ].join('\n') + '\n',
  });

  const src = readFileSync(FLYWHEEL_SRC, 'utf8');
  for (const key of ['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'NODE_PATH', 'LD_PRELOAD', 'LD_LIBRARY_PATH']) {
    assert.match(src, new RegExp(`delete env\\.${key};`));
  }

  const res = runEval(repo, script, ['--report', reportPath], {
    LD_PRELOAD: '/nonexistent/preload.so',
    LD_LIBRARY_PATH: '/nonexistent/lib',
    NODE_PATH: '/nonexistent/node_modules',
    NODE_OPTIONS: '--max-old-space-size=512',
    NODE_TEST_CONTEXT: 'sentinel-from-caller',
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const sc = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(sc.ok, true);
  assert.equal(sc.gates.tests.ok, true);
  assert.equal(sc.gates.tests.pass, 1);
});

test('W9 #11: rejects symlinked and non-directory parent dirs on reportPath/historyPath before mkdirSync or writes', (t) => {
  const { root, repo, script } = makeFakeRepo(t);
  const realDir = join(root, 'real-dir');
  mkdirSync(realDir, { recursive: true });
  const symDir = join(root, 'sym-dir');
  symlinkSync(realDir, symDir, 'dir');

  // 1. Direct symlinked parent dir.
  const directReport = join(symDir, 'latest.json');
  const r1 = runEval(repo, script, ['--report', directReport]);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /parent directory must not be a symlink/);
  assert.deepEqual(readdirSync(realDir), []);

  // 2. Nonexistent nested subdir under symlinked parent must fail before mkdirSync.
  const nestedReport = join(symDir, 'nested', 'deep', 'latest.json');
  const r2 = runEval(repo, script, ['--report', nestedReport]);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /parent directory must not be a symlink/);
  assert.equal(existsSync(join(realDir, 'nested')), false);

  // 3. Regular file as parent path must fail cleanly.
  const blockerFile = join(root, 'blocker');
  writeFileSync(blockerFile, 'nope\n', 'utf8');
  const r3 = runEval(repo, script, ['--report', join(blockerFile, 'latest.json')]);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /parent path is not a directory/);

  // 4. Default report path rejects symlinked .local inside repo.
  const externalLocal = join(root, 'ext-local');
  mkdirSync(externalLocal, { recursive: true });
  symlinkSync(externalLocal, join(repo, '.local'), 'dir');
  const r4 = runEval(repo, script, []);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /parent directory must not be a symlink/);
  assert.deepEqual(readdirSync(externalLocal), []);

  // 5. Locked guards remain present and parent check runs both before tests and before mkdirSync.
  const src = readFileSync(FLYWHEEL_SRC, 'utf8');
  assert.match(src, /constants\.O_NOFOLLOW/);
  assert.match(src, /constants\.O_NONBLOCK/);
  assert.match(src, /openSync\(tmp,\s*'wx',\s*0o666\)/);
  assert.match(src, /OS_ROOT_PREFIX_DIRS/);
  assert.equal((src.match(/assertNoSymlinkParent\(reportPath,/g) || []).length, 2);
});

test('W9 #13: main() uses process.exitCode while preserving double-signal process.exit inside runGateNativeProbe', (t) => {
  const src = readFileSync(FLYWHEEL_SRC, 'utf8');
  const mainStart = src.indexOf('async function main()');
  assert.ok(mainStart > 0);
  const mainTail = src.slice(mainStart);
  assert.doesNotMatch(mainTail, /process\.exit\(/);
  assert.match(mainTail, /process\.exitCode = testsGate\.parentSignal === 'SIGINT' \? 130 : 143;\s*return;/);
  assert.match(mainTail, /process\.exitCode = ok \? 0 : 1;/);
  assert.match(mainTail, /main\(\)\.catch\([\s\S]*process\.exitCode = 1;/);

  // Double-signal process.exit inside runGateNativeProbe stays intact.
  const probeStart = src.indexOf('async function runGateNativeProbe()');
  const probeEnd = src.indexOf('function runGatePins(', probeStart);
  assert.ok(probeStart > 0 && probeEnd > probeStart);
  const probeSrc = src.slice(probeStart, probeEnd);
  assert.match(probeSrc, /process\.exit\(interruptedSignal === 'SIGINT' \? 130 : 143\)/);

  // End-to-end exitCode=0 on healthy run.
  const { repo, script, reportPath } = makeFakeRepo(t);
  const res = runEval(repo, script, ['--report', reportPath]);
  assert.equal(res.status, 0, res.stderr || res.stdout);
});

test('W9 #14: --loose and --counts use parseUniqueJson and reject duplicate keys', (t) => {
  const { root, repo, script, reportPath } = makeFakeRepo(t);

  const dupLoose = join(root, 'dup-loose.json');
  writeFileSync(dupLoose, '[{"name":"a","name":"b","bytes":1,"sha256":"' + '0'.repeat(64) + '"}]', 'utf8');
  const rLoose = runEval(repo, script, ['--loose', dupLoose, '--report', reportPath]);
  assert.equal(rLoose.status, 1);
  assert.match(rLoose.stderr, /flywheel error:/);
  assert.equal(existsSync(reportPath), false);

  const dupCounts = join(root, 'dup-counts.json');
  writeFileSync(dupCounts, '{"owned":1,"owned":2}', 'utf8');
  const rCounts = runEval(repo, script, ['--counts', dupCounts, '--report', reportPath]);
  assert.equal(rCounts.status, 1);
  assert.match(rCounts.stderr, /flywheel error:/);
  assert.equal(existsSync(reportPath), false);

  const nestedDupCounts = join(root, 'nested-dup-counts.json');
  writeFileSync(nestedDupCounts, '{"meta":{"a":1,"a":2}}', 'utf8');
  const rNested = runEval(repo, script, ['--counts', nestedDupCounts, '--report', reportPath]);
  assert.equal(rNested.status, 1);
  assert.match(rNested.stderr, /flywheel error:/);
  assert.equal(existsSync(reportPath), false);

  // Valid unique-key JSON for --counts still succeeds.
  const okCounts = join(root, 'ok-counts.json');
  writeFileSync(okCounts, '{"owned":10,"unowned":2}', 'utf8');
  const rOk = runEval(repo, script, ['--counts', okCounts, '--report', reportPath]);
  assert.equal(rOk.status, 0, rOk.stderr || rOk.stdout);
  const sc = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.deepEqual(sc.parity, { owned: 10, unowned: 2 });
});

test('W9 #15: readRegularFileUtf8 enforces size cap, chunked readSync, and fatal UTF-8 decode', (t) => {
  const { root, repo, script, reportPath } = makeFakeRepo(t);
  const src = readFileSync(FLYWHEEL_SRC, 'utf8');
  assert.match(src, /new TextDecoder\('utf-8', \{ fatal: true, ignoreBOM: true \}\)/);
  assert.match(src, /readSync\(fd, block, 0, Math\.min\(block\.length, maxBytes \+ 1 - total\), total\)/);
  assert.doesNotMatch(src, /\breadFileSync\b/);

  // Oversized input files are rejected before reading or writing report.
  const bigFile = join(root, 'big.json');
  writeFileSync(bigFile, '', 'utf8');
  truncateSync(bigFile, MAX_INPUT_FILE_BYTES + 1);
  for (const flag of ['--indices', '--loose', '--counts']) {
    const res = runEval(repo, script, [flag, bigFile, '--report', reportPath]);
    assert.equal(res.status, 1, `${flag} should reject oversized file`);
    assert.match(res.stderr, new RegExp(`${flag} file exceeds ${MAX_INPUT_FILE_BYTES} bytes`));
    assert.equal(existsSync(reportPath), false);
  }

  // Invalid UTF-8 bytes are rejected via fatal TextDecoder.
  const badUtf8 = join(root, 'bad-utf8.json');
  writeFileSync(badUtf8, Buffer.from([0x7b, 0xff, 0xfe, 0x7d]));
  for (const flag of ['--indices', '--loose', '--counts']) {
    const res = runEval(repo, script, [flag, badUtf8, '--report', reportPath]);
    assert.equal(res.status, 1, `${flag} should reject invalid UTF-8`);
    assert.match(res.stderr, new RegExp(`${flag} file contains invalid UTF-8`));
    assert.equal(existsSync(reportPath), false);
  }
});

test('W9 #20: unused spawnSync import is removed while pass > 0 gate semantics stay intact', (t) => {
  const src = readFileSync(FLYWHEEL_SRC, 'utf8');
  assert.doesNotMatch(src, /\bspawnSync\b/);
  assert.match(src, /&& pass > 0;/);

  // A suite with 1 skipped test and 0 passed tests must still fail the gate.
  const { repo, script, reportPath } = makeFakeRepo(t, {
    testSrc: "import test from 'node:test';\ntest('only skip', { skip: true }, () => {});\n",
  });
  const res = runEval(repo, script, ['--report', reportPath]);
  assert.equal(res.status, 1);
  const sc = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(sc.ok, false);
  assert.equal(sc.gates.tests.ok, false);
  assert.equal(sc.gates.tests.tests, 1);
  assert.equal(sc.gates.tests.pass, 0);
  assert.equal(sc.gates.tests.skipped, 1);
});
