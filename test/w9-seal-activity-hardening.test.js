import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { rockArchiveReader } from '../lib/rock-trees.js';
import { activityGraphic } from '../tools/activity-graphic.mjs';
import { measure, summarize } from '../tools/flywheel-activity.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SEAL_TOOL = join(REPO_ROOT, 'tools', 'seal-rock-trees.mjs');

function makeTempDir(t, prefix = 'w9-seal-act-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFifo(fifoPath) {
  return spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' }).status === 0;
}

function runSeal(args, timeout = 5000) {
  return spawnSync(process.execPath, [SEAL_TOOL, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout,
  });
}

function extractRedactSecrets(relPath) {
  const src = readFileSync(join(REPO_ROOT, relPath), 'utf8');
  const lines = src.split('\n');
  const start = lines.findIndex(line => line.startsWith('function redactSecrets('));
  assert.ok(start >= 0, `${relPath} missing redactSecrets`);
  let depth = 0;
  const chunks = [];
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
    }
    chunks.push(lines[i]);
    if (depth === 0) break;
  }
  chunks.push('redactSecrets');
  return vm.runInNewContext(chunks.join('\n'), Object.create(null), { filename: relPath });
}

function baseRow(overrides = {}) {
  return {
    commits: 1,
    added: 4,
    removed: 2,
    binaryFiles: 0,
    bulkCommits: 0,
    bulkLines: 0,
    testLines: 2,
    docLines: 1,
    otherLines: 3,
    time: 1_700_000_000,
    ...overrides,
  };
}

function baseReport(overrides = {}) {
  const bin = {
    commits: 2,
    added: 12,
    removed: 4,
    binaryFiles: 0,
    bulkCommits: 1,
    bulkLines: 10,
    testLines: 2,
    docLines: 1,
    otherLines: 3,
  };
  return {
    base: '0'.repeat(40),
    tip: 'f'.repeat(40),
    first: 1_700_000_000,
    last: 1_700_000_900,
    start: 1_699_999_200,
    binSeconds: 900,
    authorRate: 8,
    totals: { ...bin },
    bins: [{ ...bin }],
    ...overrides,
  };
}

test('W9-1: rock-trees and seal-rock-trees use parseUniqueJson and reject duplicate keys', t => {
  for (const rel of ['lib/rock-trees.js', 'tools/seal-rock-trees.mjs']) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.match(src, /import\s*\{[^}]*\bparseUniqueJson\b[^}]*\}\s*from\s*['"](?:\.\/|\.\.\/lib\/)native-artwork\.js['"]/);
    assert.equal(src.includes('JSON.parse('), false, `${rel} must not call raw JSON.parse`);
  }

  const work = makeTempDir(t);
  const archives = join(work, 'archives');
  mkdirSync(archives);
  const dupManifest = '{"shards":[],"shards":[]}';
  writeFileSync(join(archives, 'pbr_orm_sidecar_manifest.json'), dupManifest);
  const receipt = join(work, 'receipt.json');
  const res = runSeal([archives, receipt]);
  assert.equal(res.status, 1);
  assert.equal(res.stderr.trim(), 'Unrecognized HD archive set');
  assert.equal(existsSync(receipt), false);

  // rockArchiveReader also rejects duplicate-key receipts (including unicode escape duplicates).
  const dupReceipt = '{"version":1,"\\u0076ersion":1,"root":"' + archives.replace(/\\/g, '\\\\') + '","files":{}}';
  writeFileSync(receipt, dupReceipt);
  const reader = rockArchiveReader(archives, receipt, []);
  assert.equal(reader('w4_rock_endr_mossyrock_lg_l0'), undefined);
});

test('W9-2: seal-rock-trees rejects symlinked, FIFO, and hardlinked manifests and keeps hardening invariants', t => {
  const work = makeTempDir(t);
  const outside = makeTempDir(t, 'w9-seal-out-');
  const archives = join(work, 'archives');
  mkdirSync(archives);
  const receipt = join(work, 'receipt.json');
  const manifestPath = join(archives, 'pbr_orm_sidecar_manifest.json');

  // Symlinked manifest.
  const target = join(outside, 'manifest.json');
  writeFileSync(target, JSON.stringify({ shards: Array(10).fill({ filename: 'missing.tre' }) }));
  symlinkSync(target, manifestPath);
  const symRes = runSeal([archives, receipt]);
  assert.equal(symRes.status, 1);
  assert.match(symRes.stderr, /Unexpected input/);
  assert.equal(existsSync(receipt), false);
  rmSync(manifestPath);

  // Hardlinked manifest (nlink === 2).
  const hardOther = join(outside, 'manifest-hard.json');
  writeFileSync(hardOther, JSON.stringify({ shards: Array(10).fill({ filename: 'missing.tre' }) }));
  linkSync(hardOther, manifestPath);
  const hardRes = runSeal([archives, receipt]);
  assert.equal(hardRes.status, 1);
  assert.match(hardRes.stderr, /Unexpected input/);
  assert.equal(existsSync(receipt), false);
  rmSync(manifestPath);

  // FIFO manifest must fail immediately without blocking.
  if (makeFifo(manifestPath)) {
    const fifoRes = runSeal([archives, receipt], 3000);
    assert.equal(fifoRes.error, undefined, 'FIFO manifest must not hang');
    assert.equal(fifoRes.status, 1);
    assert.match(fifoRes.stderr, /Unexpected input/);
    assert.equal(existsSync(receipt), false);
    rmSync(manifestPath);
  }

  // Hardlink and receipt lifecycle guards across seal-rock-trees.mjs, rock-trees.js, and rock-orm.js.
  const sealSrc = readFileSync(join(REPO_ROOT, 'tools', 'seal-rock-trees.mjs'), 'utf8');
  assert.ok((sealSrc.match(/nlink\s*===\s*1n/g) ?? []).length >= 5);
  assert.match(sealSrc, /ensureRoot\(/);
  assert.match(sealSrc, /currentParent === parent/);
  assert.match(sealSrc, /createdStamp/);
  assert.match(sealSrc, /lstatSync\(pendingReceipt/);
  const selectIdx = sealSrc.indexOf('selectRockSource(');
  const chmodIdx = sealSrc.indexOf('file.chmod(0o400)');
  assert.ok(selectIdx > 0 && chmodIdx > selectIdx, 'chmod(0o400) must be deferred until after selectRockSource()');

  const treesSrc = readFileSync(join(REPO_ROOT, 'lib', 'rock-trees.js'), 'utf8');
  assert.equal((treesSrc.match(/nlink===1n/g) ?? []).length, 4);

  const ormSrc = readFileSync(join(REPO_ROOT, 'lib', 'rock-orm.js'), 'utf8');
  assert.equal((ormSrc.match(/nlink!==1n/g) ?? []).length, 4);

  // Hardlinked receipt rejected by rockArchiveReader.
  const receiptOther = join(outside, 'receipt-hard.json');
  writeFileSync(receiptOther, JSON.stringify({ version: 1, root: archives, files: {} }));
  linkSync(receiptOther, receipt);
  assert.equal(rockArchiveReader(archives, receipt, [])('w4_rock_endr_mossyrock_lg_l0'), undefined);
});

test('W9-2: seal-rock-trees redactSecrets handles apostrophe paths cleanly in linear time', () => {
  const redact = extractRedactSecrets('tools/seal-rock-trees.mjs');
  assert.equal(
    redact("ENOENT: no such file or directory, open '/home/o'brien/secret.json'"),
    "ENOENT: no such file or directory, open '[PATH]'",
  );
  assert.equal(
    redact("EACCES: permission denied, rename '/home/o'brien/a' -> '/home/o'brien/b'"),
    "EACCES: permission denied, rename '[PATH]' -> '[PATH]'",
  );

  for (const input of [
    ", open '/" + "a'".repeat(25000),
    ", open '/" + 'a'.repeat(49990),
    ", read '/".repeat(6250),
  ]) {
    const t0 = performance.now();
    const out = redact(input);
    const dt = performance.now() - t0;
    assert.equal(typeof out, 'string');
    assert.ok(dt < 15, `redactSecrets took ${dt.toFixed(2)} ms on len=${input.length}`);
  }
});

test('W9-3: flywheel-activity enforces per-row reconciliation and safe-integer overflow in add()', () => {
  // Valid single row succeeds.
  const ok = summarize([baseRow()]);
  assert.equal(ok.totals.added + ok.totals.removed, 6);

  // Per-row breakdown mismatch.
  assert.throws(() => summarize([baseRow({ otherLines: 2 })]), /Invalid activity row/);
  // Per-row bulkCommits > commits.
  assert.throws(() => summarize([baseRow({ bulkCommits: 2 })]), /Invalid activity row/);
  // Per-row bulkLines > added + removed.
  assert.throws(() => summarize([baseRow({ bulkCommits: 1, bulkLines: 7, otherLines: 0 })]), /Invalid activity row/);

  // Safe-integer overflow across two individually valid rows in the same bin.
  const bigRow = {
    commits: 1,
    added: Number.MAX_SAFE_INTEGER,
    removed: 0,
    binaryFiles: 0,
    bulkCommits: 1,
    bulkLines: Number.MAX_SAFE_INTEGER,
    testLines: 0,
    docLines: 0,
    otherLines: 0,
    time: 1_700_000_000,
  };
  assert.throws(() => summarize([bigRow, { ...bigRow }]), /Line counts did not reconcile/);

  // Safe-integer overflow across two separate bins during totals reduction.
  assert.throws(
    () => summarize([bigRow, { ...bigRow, time: 1_700_003_600 }]),
    /Line counts did not reconcile/,
  );
});

test('W9-3: flywheel-activity measure() isolates GIT_CONFIG_GLOBAL and strips GIT_TRACE* env vars', t => {
  const cwd = makeTempDir(t, 'w9-act-git-');
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  };
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=W9 Test',
    '-c', 'user.email=w9@example.invalid',
    ...args,
  ], { cwd, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '--allow-empty', '-q', '-m', 'base', '--date=2026-12-20T00:00:00Z');
  const from = git('rev-parse', 'HEAD');
  writeFileSync(join(cwd, 'a.js'), 'export const x = 1;\n');
  git('add', '.');
  git('commit', '-q', '-m', 'change', '--date=2026-12-20T01:00:00Z');

  const traceFile = join(cwd, 'git-trace.log');
  const trace2File = join(cwd, 'git-trace2.log');
  const badGlobalCfg = join(cwd, 'bad.gitconfig');
  writeFileSync(badGlobalCfg, '[core]\n  broken = \n[invalid syntax\n');

  const saved = { ...process.env };
  t.after(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
  });

  process.env.GIT_CONFIG_GLOBAL = badGlobalCfg;
  process.env.GIT_TRACE = traceFile;
  process.env.GIT_TRACE2 = trace2File;
  process.env.GIT_TRACE_PACKET = traceFile;
  process.env.GIT_TRACE_SETUP = '1';

  const report = measure({ from, cwd });
  assert.equal(report.totals.commits, 1);
  assert.equal(report.totals.added, 1);
  assert.equal(existsSync(traceFile), false, 'GIT_TRACE must be stripped');
  assert.equal(existsSync(trace2File), false, 'GIT_TRACE2 must be stripped');
});

test('W9-4: activityGraphic snapshots base/tip once and rejects bulkCommits === 0 with bulkLines > 0', () => {
  const valid = baseReport();

  // Getter bypass check: base and tip must each be read exactly once.
  let baseReads = 0;
  let tipReads = 0;
  const getterReport = { ...valid };
  Object.defineProperty(getterReport, 'base', {
    enumerable: true,
    get() {
      baseReads++;
      return baseReads === 1 ? 'a'.repeat(40) : '<script>badBase</script>';
    },
  });
  Object.defineProperty(getterReport, 'tip', {
    enumerable: true,
    get() {
      tipReads++;
      return tipReads === 1 ? 'b'.repeat(40) : '<script>badTip</script>';
    },
  });
  const svg = activityGraphic(getterReport);
  assert.equal(baseReads, 1, 'base getter must only be read once');
  assert.equal(tipReads, 1, 'tip getter must only be read once');
  assert.match(svg, /aaaaaaa\.\.bbbbbbb/);
  assert.equal(svg.includes('badBase'), false);
  assert.equal(svg.includes('badTip'), false);

  // bulkCommits === 0 && bulkLines > 0 rejected in totals and bins.
  const badTotals = {
    commits: 2,
    added: 10,
    removed: 0,
    binaryFiles: 0,
    bulkCommits: 0,
    bulkLines: 5,
    testLines: 2,
    docLines: 1,
    otherLines: 2,
  };
  assert.throws(
    () => activityGraphic({ ...valid, totals: badTotals, bins: [{ ...badTotals }] }),
    /^Error: Invalid activity totals\.$/,
  );

  // Valid totals with a bad bin that has bulkCommits: 0, bulkLines: 5 alongside another bin.
  const binBad = {
    commits: 1,
    added: 5,
    removed: 0,
    binaryFiles: 0,
    bulkCommits: 0,
    bulkLines: 5,
    testLines: 0,
    docLines: 0,
    otherLines: 0,
  };
  const binOther = {
    commits: 1,
    added: 5,
    removed: 0,
    binaryFiles: 0,
    bulkCommits: 1,
    bulkLines: 0,
    testLines: 2,
    docLines: 1,
    otherLines: 2,
  };
  const matchingTotals = {
    commits: 2,
    added: 10,
    removed: 0,
    binaryFiles: 0,
    bulkCommits: 1,
    bulkLines: 5,
    testLines: 2,
    docLines: 1,
    otherLines: 2,
  };
  assert.throws(
    () => activityGraphic({ ...valid, totals: matchingTotals, bins: [binBad, binOther] }),
    /^Error: Invalid activity bins\.$/,
  );
});
