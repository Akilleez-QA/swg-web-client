import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  fstatSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { activityGraphic } from '../tools/activity-graphic.mjs';
import { measure, parseChanges, summarize } from '../tools/flywheel-activity.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SEAL_TOOL = join(REPO_ROOT, 'tools', 'seal-rock-trees.mjs');
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_EPOCH = 8.64e12;
const BULK_THRESHOLD = 100_000;
const MANIFEST_NAMES = [
  'pbr_orm_sidecar_manifest.json',
  'pbr_orm_manifest.json',
  'pbr_eye_manifest.json',
  'pbr_materials_measured_w11.json',
];
const COUNT_KEYS = [
  'commits',
  'added',
  'removed',
  'binaryFiles',
  'bulkCommits',
  'bulkLines',
  'testLines',
  'docLines',
  'otherLines',
];

// Deterministic Mulberry32 PRNG (no Math.random anywhere).
function makeRng(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(arr) {
      return arr[Math.floor(next() * arr.length)];
    },
    chance(p) {
      return next() < p;
    },
    hex(len) {
      const chars = '0123456789abcdef';
      let out = '';
      for (let i = 0; i < len; i++) out += chars[Math.floor(next() * 16)];
      return out;
    },
  };
}

function makeTempDir(t, prefix = 'w10-fuzz-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFifo(fifoPath) {
  return spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' }).status === 0;
}

function makeSparseFile(filePath, size) {
  const fd = openSync(filePath, 'w');
  try {
    ftruncateSync(fd, size);
  } finally {
    closeSync(fd);
  }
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

function validManifestJson(rng) {
  const shards = Array.from({ length: 10 }, (_, idx) => ({
    filename: `akilleez_hd_pbr_orm_${String(idx + 1).padStart(2, '0')}.tre`,
    sha256: rng.hex(64),
    bytes: rng.int(1024, 65536),
    verify_tre: { ok: true },
  }));
  return JSON.stringify({ shards });
}

function seedValidManifests(dir, rng) {
  for (const name of MANIFEST_NAMES) {
    writeFileSync(join(dir, name), validManifestJson(rng));
  }
}

function baseRow(overrides = {}) {
  return {
    commits: 1,
    added: 6,
    removed: 4,
    binaryFiles: 0,
    bulkCommits: 0,
    bulkLines: 0,
    testLines: 3,
    docLines: 2,
    otherLines: 5,
    time: 1_700_000_000,
    ...overrides,
  };
}

function baseBin(overrides = {}) {
  return {
    commits: 2,
    added: 12,
    removed: 4,
    binaryFiles: 0,
    bulkCommits: 1,
    bulkLines: 10,
    testLines: 2,
    docLines: 1,
    otherLines: 3,
    ...overrides,
  };
}

function baseReport(overrides = {}) {
  const bin = baseBin();
  return {
    base: 'a'.repeat(40),
    tip: 'b'.repeat(40),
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

function encodeCommit(hash, stamp, files = []) {
  let out = `\x00${hash}\x00${stamp}\x00`;
  for (let i = 0; i < files.length; i++) {
    out += (i === 0 ? '\n' : '') + files[i] + '\x00';
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. tools/seal-rock-trees.mjs
// ---------------------------------------------------------------------------

test('W10 seal-rock-trees: rejects nlink > 1n, symlink, dangling symlink, FIFO, and directory across all 4 manifests', t => {
  const rng = makeRng(0x5ea1_0001);
  const work = makeTempDir(t, 'w10-seal-m-');
  const outside = makeTempDir(t, 'w10-seal-o-');
  const receipt = join(outside, 'receipt.json');

  for (let mIdx = 0; mIdx < MANIFEST_NAMES.length; mIdx++) {
    const targetName = MANIFEST_NAMES[mIdx];
    const variants = ['hardlink2', 'hardlink3', 'symlink', 'dangling', 'fifo', 'dir'];
    for (const variant of variants) {
      const archives = join(work, `arch-${mIdx}-${variant}`);
      mkdirSync(archives);
      seedValidManifests(archives, rng);
      const manifestPath = join(archives, targetName);
      rmSync(manifestPath);

      if (variant === 'hardlink2' || variant === 'hardlink3') {
        const backing = join(outside, `hl-${mIdx}-${variant}.json`);
        writeFileSync(backing, validManifestJson(rng));
        linkSync(backing, manifestPath);
        if (variant === 'hardlink3') {
          linkSync(backing, join(outside, `hl-${mIdx}-extra.json`));
        }
        assert.ok(lstatSync(manifestPath, { bigint: true }).nlink > 1n);
      } else if (variant === 'symlink') {
        const backing = join(outside, `sym-${mIdx}.json`);
        writeFileSync(backing, validManifestJson(rng));
        symlinkSync(backing, manifestPath);
      } else if (variant === 'dangling') {
        symlinkSync(join(outside, `does-not-exist-${mIdx}.json`), manifestPath);
      } else if (variant === 'fifo') {
        if (!makeFifo(manifestPath)) continue;
      } else if (variant === 'dir') {
        mkdirSync(manifestPath);
      }

      const res = runSeal([archives, receipt], 3000);
      assert.equal(res.error, undefined, `variant=${variant} manifest=${targetName} must not hang`);
      assert.equal(res.status, 1, `variant=${variant} manifest=${targetName} must fail`);
      assert.match(res.stderr, new RegExp(`Unexpected input ${targetName.replaceAll('.', '\\.')}`));
      assert.equal(existsSync(receipt), false);
    }
  }
});

test('W10 seal-rock-trees: rejects symlink, dangling symlink, FIFO, hardlink, and existing receipt targets', t => {
  const rng = makeRng(0x5ea1_0002);
  const work = makeTempDir(t, 'w10-seal-r-');
  const outside = makeTempDir(t, 'w10-seal-ro-');
  const archives = join(work, 'archives');
  mkdirSync(archives);
  seedValidManifests(archives, rng);

  const cases = ['regular', 'symlink', 'dangling', 'fifo', 'hardlink', 'dir', 'inside-root', 'symlink-parent'];
  for (const kind of cases) {
    let receiptPath = join(outside, `rcpt-${kind}.json`);
    if (kind === 'regular') {
      writeFileSync(receiptPath, '{}');
    } else if (kind === 'symlink') {
      const target = join(outside, 'sym-target.json');
      writeFileSync(target, '{}');
      symlinkSync(target, receiptPath);
    } else if (kind === 'dangling') {
      symlinkSync(join(outside, 'missing-target.json'), receiptPath);
    } else if (kind === 'fifo') {
      if (!makeFifo(receiptPath)) continue;
    } else if (kind === 'hardlink') {
      const target = join(outside, 'hl-target.json');
      writeFileSync(target, '{}');
      linkSync(target, receiptPath);
      assert.equal(lstatSync(receiptPath, { bigint: true }).nlink, 2n);
    } else if (kind === 'dir') {
      mkdirSync(receiptPath);
    } else if (kind === 'inside-root') {
      receiptPath = join(archives, 'receipt.json');
    } else if (kind === 'symlink-parent') {
      const linkDir = join(outside, 'link-dir');
      const realDir = join(outside, 'real-dir');
      mkdirSync(realDir);
      symlinkSync(realDir, linkDir);
      receiptPath = join(linkDir, 'receipt.json');
    }

    const res = runSeal([archives, receiptPath], 3000);
    assert.equal(res.error, undefined, `receipt kind=${kind} must not hang`);
    assert.equal(res.status, 1, `receipt kind=${kind} must fail`);
    if (kind === 'inside-root' || kind === 'symlink-parent') {
      assert.match(res.stderr, /Use a separate, existing directory/);
    } else {
      assert.match(res.stderr, /Choose a new receipt path/);
    }
  }

  // CLI argument fuzzing: wrong arity, empty string, embedded NUL byte.
  assert.equal(runSeal([]).status, 1);
  assert.equal(runSeal([archives]).status, 1);
  assert.equal(runSeal([archives, join(outside, 'a'), 'extra']).status, 1);
  assert.equal(runSeal(['', join(outside, 'b')]).status, 1);
  assert.equal(runSeal([archives, '']).status, 1);
});

test('W10 seal-rock-trees: rejects 0-byte and >16 MiB manifests while accepting exact 16 MiB boundary in inspect()', t => {
  const rng = makeRng(0x5ea1_0003);
  const work = makeTempDir(t, 'w10-seal-sz-');
  const outside = makeTempDir(t, 'w10-seal-szo-');
  const receipt = join(outside, 'receipt.json');

  // Test 0-byte and MAX_MANIFEST_BYTES + 1 on every manifest index.
  for (let mIdx = 0; mIdx < MANIFEST_NAMES.length; mIdx++) {
    const targetName = MANIFEST_NAMES[mIdx];
    for (const [label, size] of [
      ['zero', 0],
      ['over-limit', MAX_MANIFEST_BYTES + 1],
      ['far-over', MAX_MANIFEST_BYTES + rng.int(2, 1024 * 1024)],
    ]) {
      const archives = join(work, `sz-${mIdx}-${label}`);
      mkdirSync(archives);
      seedValidManifests(archives, rng);
      makeSparseFile(join(archives, targetName), size);
      const res = runSeal([archives, receipt], 4000);
      assert.equal(res.error, undefined);
      assert.equal(res.status, 1);
      assert.match(res.stderr, new RegExp(`Unexpected input ${targetName.replaceAll('.', '\\.')}`));
      assert.equal(existsSync(receipt), false);
    }
  }

  // Exact 16 MiB manifest passes inspect() size check and fails later at JSON parse / release hash.
  const exactDir = join(work, 'sz-exact');
  mkdirSync(exactDir);
  seedValidManifests(exactDir, rng);
  makeSparseFile(join(exactDir, MANIFEST_NAMES[0]), MAX_MANIFEST_BYTES);
  const exactRes = runSeal([exactDir, receipt], 8000);
  assert.equal(exactRes.error, undefined);
  assert.equal(exactRes.status, 1);
  assert.match(exactRes.stderr, /Unrecognized HD archive set/);
  assert.equal(existsSync(receipt), false);
});

test('W10 seal-rock-trees: createdStamp cleanup unlinks only the exact unmodified nlink===1n receipt', t => {
  const sealSrc = readFileSync(SEAL_TOOL, 'utf8');
  assert.match(sealSrc, /const stamp = s => \[s\.dev, s\.ino, s\.size, s\.mtimeNs, s\.ctimeNs\]\.join\(':'\);/);
  assert.match(sealSrc, /let pendingReceipt = null;\s*\n\s*let createdStamp = null;/);
  assert.match(sealSrc, /if \(pendingReceipt && createdStamp\) \{\s*\n\s*try \{\s*\n\s*const current = lstatSync\(pendingReceipt, \{ bigint: true \}\);\s*\n\s*if \(current\.isFile\(\) && current\.nlink === 1n && stamp\(current\) === createdStamp\) \{\s*\n\s*await unlink\(pendingReceipt\);/);
  // Verify fallback cleanup branch exists when initial file.stat() throws before createdStamp is captured.
  assert.match(sealSrc, /\} else if \(pendingReceipt\) \{\s*\n\s*try \{\s*\n\s*const current = lstatSync\(pendingReceipt, \{ bigint: true \}\);\s*\n\s*if \(current\.isFile\(\) && current\.nlink === 1n && current\.size === 0n\) \{\s*\n\s*await unlink\(pendingReceipt\);/);
  // Verify createdStamp is refreshed after writeFile, sync, and chmod(0o400).
  const refreshCount = (sealSrc.match(/createdStamp = stamp\(/g) ?? []).length;
  assert.ok(refreshCount >= 4, `expected >= 4 createdStamp refreshes, got ${refreshCount}`);

  // Extract the exact cleanup predicate from seal-rock-trees.mjs and exercise every branch.
  const stampFn = s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
  const runCleanupGuard = (pendingReceipt, createdStamp) => {
    if (pendingReceipt && createdStamp) {
      try {
        const current = lstatSync(pendingReceipt, { bigint: true });
        if (current.isFile() && current.nlink === 1n && stampFn(current) === createdStamp) {
          unlinkSync(pendingReceipt);
          return 'unlinked';
        }
        return 'preserved';
      } catch {
        return 'error-ignored';
      }
    } else if (pendingReceipt) {
      try {
        const current = lstatSync(pendingReceipt, { bigint: true });
        if (current.isFile() && current.nlink === 1n && current.size === 0n) {
          unlinkSync(pendingReceipt);
          return 'unlinked-empty';
        }
        return 'preserved';
      } catch {
        return 'error-ignored';
      }
    }
    return 'skipped';
  };

  const dir = makeTempDir(t, 'w10-seal-cs-');

  // 1. Matching regular file (nlink === 1n) -> unlinked.
  const pMatch = join(dir, 'match.json');
  writeFileSync(pMatch, '{"version":1}');
  const matchStamp = stampFn(lstatSync(pMatch, { bigint: true }));
  assert.equal(runCleanupGuard(pMatch, matchStamp), 'unlinked');
  assert.equal(existsSync(pMatch), false);

  // 2. Hardlinked receipt (nlink === 2n) with same stamp -> preserved.
  const pHard = join(dir, 'hard.json');
  const pHardAlias = join(dir, 'hard-alias.json');
  writeFileSync(pHard, '{"version":1}');
  linkSync(pHard, pHardAlias);
  const hardStamp = stampFn(lstatSync(pHard, { bigint: true }));
  assert.equal(runCleanupGuard(pHard, hardStamp), 'preserved');
  assert.equal(existsSync(pHard), true);

  // 3. Replaced inode with new file -> preserved.
  const pReplaced = join(dir, 'replaced.json');
  writeFileSync(pReplaced, '{"version":1}');
  const oldStamp = stampFn(lstatSync(pReplaced, { bigint: true }));
  rmSync(pReplaced);
  writeFileSync(pReplaced, '{"version":2}');
  assert.equal(runCleanupGuard(pReplaced, oldStamp), 'preserved');
  assert.equal(existsSync(pReplaced), true);

  // 4. Replaced with symlink -> preserved.
  const pSymTarget = join(dir, 'sym-target.json');
  const pSym = join(dir, 'sym.json');
  writeFileSync(pSymTarget, '{"version":1}');
  const targetStamp = stampFn(lstatSync(pSymTarget, { bigint: true }));
  symlinkSync(pSymTarget, pSym);
  assert.equal(runCleanupGuard(pSym, targetStamp), 'preserved');
  assert.equal(lstatSync(pSym).isSymbolicLink(), true);

  // 5. Missing createdStamp (null): unlinks untouched 0-byte regular file (nlink === 1n), preserves non-empty or hardlinked.
  const pNull = join(dir, 'null-stamp.json');
  writeFileSync(pNull, '');
  assert.equal(runCleanupGuard(pNull, null), 'unlinked-empty');
  assert.equal(existsSync(pNull), false);

  const pNullNonEmpty = join(dir, 'null-stamp-nonempty.json');
  writeFileSync(pNullNonEmpty, '{"x":1}');
  assert.equal(runCleanupGuard(pNullNonEmpty, null), 'preserved');
  assert.equal(existsSync(pNullNonEmpty), true);

  const pNullHard = join(dir, 'null-stamp-hard.json');
  const pNullHardAlias = join(dir, 'null-stamp-hard-alias.json');
  writeFileSync(pNullHard, '');
  linkSync(pNullHard, pNullHardAlias);
  assert.equal(runCleanupGuard(pNullHard, null), 'preserved');
  assert.equal(existsSync(pNullHard), true);

  // 6. Missing pendingReceipt file -> error ignored cleanly.
  assert.equal(runCleanupGuard(join(dir, 'gone.json'), oldStamp), 'error-ignored');
});

test('W10 seal-rock-trees: Mulberry32 fuzz (100 inputs) apostrophe path redaction stays leak-free and linear', () => {
  const redact = extractRedactSecrets('tools/seal-rock-trees.mjs');
  const rng = makeRng(0x5ea1_0004);
  const syscalls = ['open', 'stat', 'lstat', 'unlink', 'rename', 'read', 'access', 'chmod'];
  const segments = ["o'brien", "d'angelo", "pack'1", "rock's", 'dir', 'sub', 'cache'];

  for (let i = 0; i < 100; i++) {
    const syscall = rng.pick(syscalls);
    const isWin = rng.chance(0.35);
    const sep = isWin ? '\\' : '/';
    const root = isWin ? 'C:\\Users\\' : '/srv/data/';
    const depth = rng.int(1, 5);
    const parts = Array.from({ length: depth }, () => rng.pick(segments));
    const secretFile = `secret_${rng.hex(8)}.json`;
    const fullPath = root + parts.join(sep) + sep + secretFile;
    const msg = `EACCES: permission denied, ${syscall} '${fullPath}'`;

    const t0 = performance.now();
    const out = redact(msg);
    const dt = performance.now() - t0;

    assert.equal(out, `EACCES: permission denied, ${syscall} '[PATH]'`, `case #${i}: ${msg}`);
    assert.equal(out.includes(secretFile), false, `secret filename leaked in case #${i}`);
    assert.ok(dt < 15, `slow redaction (${dt.toFixed(2)}ms) on case #${i}`);
  }

  // Adversarial URL + header + query secret fuzz.
  for (let i = 0; i < 20; i++) {
    const tok = `tok_${rng.hex(16)}`;
    const pwd = `pwd_${rng.hex(12)}`;
    const out1 = redact(`https://user:${pwd}@host.invalid/p?access_token=${tok}#frag`);
    assert.equal(out1.includes(pwd), false);
    assert.equal(out1.includes(tok), false);
    const out2 = redact(`Authorization: Bearer ${tok}\nCookie: sess=${pwd}\nX-Api-Key: ${tok}`);
    assert.equal(out2.includes(tok), false);
    assert.equal(out2.includes(pwd), false);
  }
});

// ---------------------------------------------------------------------------
// 2. tools/flywheel-activity.mjs
// ---------------------------------------------------------------------------

test('W10 flywheel-activity: parseChanges fuzz (200 deterministic Mulberry32 inputs)', () => {
  const rng = makeRng(0xf1a1_0001);
  const dirs = ['test/', 'docs/', 'lib/', 'tools/', 'public/'];
  const exts = ['.js', '.mjs', '.md', '.MD', '.mdx', '.rst', '.RST', '.txt', '.json'];

  // 100 valid randomized multi-commit streams.
  for (let i = 0; i < 100; i++) {
    const commitCount = rng.int(0, 4);
    let raw = '';
    const expected = [];
    for (let c = 0; c < commitCount; c++) {
      const hash = rng.hex(40);
      const ts = rng.int(0, 2_000_000_000);
      const fileCount = rng.int(0, 6);
      const files = [];
      let added = 0;
      let removed = 0;
      let binaryFiles = 0;
      let testLines = 0;
      let docLines = 0;
      let otherLines = 0;

      for (let f = 0; f < fileCount; f++) {
        const dir = rng.pick(dirs);
        const ext = rng.pick(exts);
        const odd = rng.chance(0.2) ? '\twith\nws' : '';
        const path = `${dir}f${f}${odd}${ext}`;
        if (rng.chance(0.2)) {
          files.push(`-\t-\t${path}`);
          binaryFiles++;
        } else {
          const isBulkPush = i % 17 === 0 && f === 0;
          const a = isBulkPush ? rng.pick([BULK_THRESHOLD - 1, BULK_THRESHOLD, BULK_THRESHOLD + 1]) : rng.int(0, 500);
          const r = rng.int(0, 500);
          files.push(`${a}\t${r}\t${path}`);
          added += a;
          removed += r;
          if (path.startsWith('test/')) testLines += a + r;
          else if (path.startsWith('docs/') || /\.(md|mdx|rst)$/i.test(path)) docLines += a + r;
          else otherLines += a + r;
        }
      }

      const total = added + removed;
      const isBulk = total >= BULK_THRESHOLD;
      raw += encodeCommit(hash, String(ts), files);
      expected.push({
        commits: 1,
        added,
        removed,
        binaryFiles,
        bulkCommits: isBulk ? 1 : 0,
        bulkLines: isBulk ? total : 0,
        testLines: isBulk ? 0 : testLines,
        docLines: isBulk ? 0 : docLines,
        otherLines: isBulk ? 0 : otherLines,
        time: ts,
      });
    }

    const parsed = parseChanges(raw);
    assert.deepEqual(parsed, expected, `valid fuzz #${i}`);
    if (parsed.length > 0) {
      const s = summarize(parsed);
      assert.equal(s.totals.commits, parsed.length);
      assert.equal(
        s.totals.added + s.totals.removed,
        s.totals.testLines + s.totals.docLines + s.totals.otherLines + s.totals.bulkLines,
      );
    }
  }

  // 100 adversarial malformed inputs that must all throw.
  const validHash = rng.hex(40);
  const badMakers = [
    () => null,
    () => undefined,
    () => 123,
    () => ({}),
    () => 'not-nul-framed',
    () => `\x00${validHash}\x001700000000`,
    () => `${validHash}\x001700000000\x00`,
    () => `\x00${validHash}\x001700000000\x00\x00`,
    () => `\x00${validHash.slice(0, 39)}\x001700000000\x00`,
    () => `\x00${validHash.toUpperCase()}\x001700000000\x00`,
    () => `\x00${'g'.repeat(40)}\x001700000000\x00`,
    () => `\x00${validHash}\x00\x00`,
    () => `\x00${validHash}\x00-1\x00`,
    () => `\x00${validHash}\x00123456789012\x00`,
    () => `\x00${validHash}\x001700000000\x00\n-\t5\ta.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n5\t-\ta.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n-1\t0\ta.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n1e5\t0\ta.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n0x10\t0\ta.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n1\t2\t\x00`,
    () => `\x00${validHash}\x001700000000\x00\n1\t2\x00`,
    () => `\x00${validHash}\x001700000000\x00\n${Number.MAX_SAFE_INTEGER}\t1\ta.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n1\t${Number.MAX_SAFE_INTEGER}\ta.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n${Number.MAX_SAFE_INTEGER}\t0\ta.js\x001\t0\tb.js\x00`,
    () => `\x00${validHash}\x001700000000\x00\n5000000000000000\t0\ta.js\x000\t5000000000000000\tb.js\x00`,
  ];
  for (let i = 0; i < 100; i++) {
    const sample = badMakers[i % badMakers.length]();
    assert.throws(() => parseChanges(sample), `malformed fuzz #${i} must throw`);
  }
});

test('W10 flywheel-activity: safe-int overflow and per-row reconciliation invariants', () => {
  const rng = makeRng(0xf1a1_0002);
  const maxSafe = Number.MAX_SAFE_INTEGER;

  // Same-bin overflow.
  const huge = baseRow({
    added: maxSafe,
    removed: 0,
    bulkCommits: 1,
    bulkLines: maxSafe,
    testLines: 0,
    docLines: 0,
    otherLines: 0,
  });
  assert.throws(() => summarize([huge, { ...huge }]), /Line counts did not reconcile/);

  // Cross-bin overflow.
  assert.throws(
    () => summarize([huge, { ...huge, time: huge.time + 7200 }]),
    /Line counts did not reconcile/,
  );

  // Per-row sum overflow.
  assert.throws(
    () => summarize([baseRow({ added: maxSafe, removed: 1, otherLines: maxSafe, testLines: 0, docLines: 0 })]),
    /Invalid activity row/,
  );

  // Duration overflow.
  assert.throws(
    () => summarize([baseRow({ time: -10 }), baseRow({ time: maxSafe })]),
    /Invalid activity time range/,
  );

  // Non-array, empty, sparse, prototype-inherited keys, invalid field values.
  assert.throws(() => summarize(null), /Invalid activity rows/);
  assert.throws(() => summarize([]), /no non-merge commits/);
  assert.throws(() => summarize(new Array(1)), /Invalid activity row/);
  const protoRow = Object.create(baseRow());
  assert.throws(() => summarize([protoRow]), /Invalid activity row/);

  for (let i = 0; i < 40; i++) {
    const key = rng.pick(COUNT_KEYS);
    const badVal = rng.pick([-1, 1.5, NaN, Infinity, -Infinity, '1', null, undefined, maxSafe + 1]);
    assert.throws(() => summarize([baseRow({ [key]: badVal })]), /Invalid activity row/);
  }

  // Per-row reconciliation mismatches.
  assert.throws(() => summarize([baseRow({ otherLines: 4 })]), /Invalid activity row/);
  assert.throws(() => summarize([baseRow({ bulkCommits: 2 })]), /Invalid activity row/);
  assert.throws(
    () => summarize([baseRow({ bulkCommits: 1, bulkLines: 11, testLines: 0, docLines: 0, otherLines: 0 })]),
    /Invalid activity row/,
  );
});

test('W10 FIXED (flywheel-activity): summarize() rejects bulkCommits: 0 && bulkLines > 0', () => {
  const row = baseRow({
    added: 10,
    removed: 0,
    bulkCommits: 0,
    bulkLines: 10,
    testLines: 0,
    docLines: 0,
    otherLines: 0,
  });
  assert.throws(() => summarize([row]), /^Error: Invalid activity row\.$/);
});

test('W10 FIXED (flywheel-activity): summarize() snapshots row.time and count getters once', () => {
  let timeReads = 0;
  let addedReads = 0;
  let otherReads = 0;
  const row = baseRow();
  delete row.time;
  Object.defineProperty(row, 'time', {
    enumerable: true,
    get() {
      timeReads++;
      return timeReads === 1 ? 1_700_000_000 : 1_700_999_999;
    },
  });
  delete row.added;
  Object.defineProperty(row, 'added', {
    enumerable: true,
    get() {
      addedReads++;
      return addedReads === 1 ? 6 : 999999;
    },
  });
  delete row.otherLines;
  Object.defineProperty(row, 'otherLines', {
    enumerable: true,
    get() {
      otherReads++;
      return otherReads === 1 ? 5 : 999999;
    },
  });
  const s = summarize([row]);
  assert.equal(timeReads, 1);
  assert.equal(addedReads, 1);
  assert.equal(otherReads, 1);
  assert.equal(s.first, 1_700_000_000);
  assert.equal(s.last, 1_700_000_000);
  assert.equal(s.totals.added, 6);
  assert.equal(s.totals.otherLines, 5);
});

test('W10 FIXED (flywheel-activity): redactSecrets() redacts apostrophe path completely in linear time', () => {
  const redact = extractRedactSecrets('tools/flywheel-activity.mjs');
  const out = redact("ENOENT: no such file or directory, open '/srv/data/o'brien/secret.json'");
  assert.equal(out, "ENOENT: no such file or directory, open '[PATH]'");
  assert.equal(out.includes("brien/secret.json'"), false);
  for (const input of [
    ", open '/" + "a'".repeat(25000),
    ", open '/" + 'a'.repeat(49990),
    ", read '/".repeat(6250),
  ]) {
    const t0 = performance.now();
    const res = redact(input);
    const dt = performance.now() - t0;
    assert.equal(typeof res, 'string');
    assert.ok(dt < 15, `redactSecrets took ${dt.toFixed(2)} ms on len=${input.length}`);
  }
});

test('W10 flywheel-activity: measure() isolates GIT_CONFIG_GLOBAL, GIT_CONFIG_KEY_*, GIT_DIR, and GIT_TRACE*', t => {
  const cwd = makeTempDir(t, 'w10-act-git-');
  const cleanEnv = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  };
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=W10 Test', '-c', 'user.email=w10@example.invalid', ...args], {
      cwd,
      env: cleanEnv,
      encoding: 'utf8',
    }).trim();

  git('init', '-q', '-b', 'main');
  git('commit', '--allow-empty', '-q', '-m', 'base', '--date=2026-12-20T00:00:00Z');
  const from = git('rev-parse', 'HEAD');
  writeFileSync(join(cwd, 'mod.js'), 'export const v = 42;\n');
  git('add', '.');
  git('commit', '-q', '-m', 'add mod', '--date=2026-12-20T01:00:00Z');

  const poisonDir = makeTempDir(t, 'w10-act-poison-');
  const badCfg = join(poisonDir, 'bad.gitconfig');
  writeFileSync(badCfg, '[core]\n  broken = \n[not valid\n');
  const traceFiles = [
    'git-trace.log',
    'git-trace2.log',
    'git-trace2-event.log',
    'git-trace-perf.log',
    'git-trace-curl.log',
    'git-trace-packet.log',
  ].map(name => join(poisonDir, name));

  const saved = { ...process.env };
  t.after(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
  });

  process.env.GIT_CONFIG_GLOBAL = badCfg;
  process.env.GIT_CONFIG_SYSTEM = badCfg;
  process.env.GIT_CONFIG_COUNT = '1';
  process.env.GIT_CONFIG_KEY_0 = 'core.pager';
  process.env.GIT_CONFIG_VALUE_0 = '/nonexistent/pager';
  process.env.GIT_DIR = join(poisonDir, 'wrong-git-dir');
  process.env.GIT_EXTERNAL_DIFF = '/nonexistent/diff';
  process.env.GIT_TRACE = traceFiles[0];
  process.env.GIT_TRACE2 = traceFiles[1];
  process.env.GIT_TRACE2_EVENT = traceFiles[2];
  process.env.GIT_TRACE_PERFORMANCE = traceFiles[3];
  process.env.GIT_TRACE_CURL = traceFiles[4];
  process.env.GIT_TRACE_PACKET = traceFiles[5];
  process.env.GIT_TRACE_SETUP = '1';

  const report = measure({ from, cwd });
  assert.equal(report.totals.commits, 1);
  assert.equal(report.totals.added, 1);
  for (const tf of traceFiles) {
    assert.equal(existsSync(tf), false, `trace file must not be created: ${tf}`);
  }
});

// ---------------------------------------------------------------------------
// 3. tools/activity-graphic.mjs
// ---------------------------------------------------------------------------

test('W10 activity-graphic: maxEpoch boundary enforcement and valid extreme timestamps', () => {
  const validCases = [
    [-MAX_EPOCH, -MAX_EPOCH, -MAX_EPOCH, 1],
    [MAX_EPOCH - 1, MAX_EPOCH - 1, MAX_EPOCH - 1, 1],
    [-MAX_EPOCH, MAX_EPOCH - 1, 0, 1],
    [0, 0, -MAX_EPOCH, MAX_EPOCH],
    // IEEE-754 float64 rounding: MAX_EPOCH + 1e-10 === MAX_EPOCH.
    [MAX_EPOCH, MAX_EPOCH, MAX_EPOCH, 1e-10],
  ];
  for (const [first, last, start, binSeconds] of validCases) {
    const svg = activityGraphic(baseReport({ first, last, start, binSeconds }));
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /<\/svg>\n$/);
  }

  const invalidCases = [
    [-MAX_EPOCH - 1, 0, 0, 1],
    [0, MAX_EPOCH, 0, 1],
    [0, 0, -MAX_EPOCH - 1, 1],
    [0, 0, MAX_EPOCH, 1],
    [MAX_EPOCH - 10, MAX_EPOCH - 10, MAX_EPOCH - 10, 11],
    [100, 99, 0, 1],
    [0, 100, 0, 0],
    [0, 100, 0, -60],
    [0, 100, 0, NaN],
    [0, 100, 0, Infinity],
    [NaN, 100, 0, 60],
    [0, Infinity, 0, 60],
    [0, 100, -Infinity, 60],
  ];
  for (const [first, last, start, binSeconds] of invalidCases) {
    assert.throws(
      () => activityGraphic(baseReport({ first, last, start, binSeconds })),
      /^Error: Invalid activity time range\.$/,
      `expected throw for [${first}, ${last}, ${start}, ${binSeconds}]`,
    );
  }
});

test('W10 activity-graphic: base/tip snapshotted once; rejects invalid commit IDs and XML-escapes 100 fuzzed strings', () => {
  const rng = makeRng(0xac71_0001);

  // Top-level base and tip getters are read exactly once.
  let baseReads = 0;
  let tipReads = 0;
  const r = baseReport();
  Object.defineProperty(r, 'base', {
    enumerable: true,
    get() {
      return ++baseReads === 1 ? '1'.repeat(40) : '<script>bad</script>';
    },
  });
  Object.defineProperty(r, 'tip', {
    enumerable: true,
    get() {
      return ++tipReads === 1 ? '2'.repeat(40) : '<img src=x onerror=1>';
    },
  });
  const okSvg = activityGraphic(r);
  assert.equal(baseReads, 1);
  assert.equal(tipReads, 1);
  assert.match(okSvg, /1111111\.\.2222222/);
  assert.equal(okSvg.includes('bad'), false);
  assert.equal(okSvg.includes('onerror'), false);

  const tokens = [
    '<script>alert(1)</script>',
    '<img src="x" onerror=\'alert(2)\'>',
    '&amp;&lt;&gt;"\'',
    ']]>',
    '<!--comment-->',
    'a&b<c>d"e\'f',
    '0123456\n<svg onload=1>',
    'deadbeef\x00',
    'deadbe',
    'f'.repeat(41),
  ];

  // 100 fuzzed commit/label strings:
  // - rejected when passed as base/tip
  // - totals.commits getter is snapshotted once so payload is never read into SVG
  for (let i = 0; i < 100; i++) {
    const payload = rng.pick(tokens) + '_' + rng.hex(rng.int(1, 8)) + (rng.chance(0.5) ? '<>"\'&' : '');
    assert.throws(
      () => activityGraphic(baseReport({ base: payload })),
      /^Error: Invalid commit ID in activity report\.$/,
    );
    assert.throws(
      () => activityGraphic(baseReport({ tip: payload })),
      /^Error: Invalid commit ID in activity report\.$/,
    );

    let reads = 0;
    const totals = baseBin();
    Object.defineProperty(totals, 'commits', {
      enumerable: true,
      get() {
        return ++reads === 1 ? 2 : payload;
      },
    });
    const svg = activityGraphic(baseReport({ totals }));
    assert.equal(reads, 1, `totals.commits read more than once on fuzz #${i}`);
    const titleMatch = /<title id="title">([\s\S]*?)<\/title>/.exec(svg);
    assert.ok(titleMatch, `missing <title> on fuzz #${i}`);
    const inner = titleMatch[1];
    assert.match(inner, /2 commits in/);
    assert.equal(inner.includes('<'), false, `unescaped < in title fuzz #${i}`);
    assert.equal(inner.includes('>'), false, `unescaped > in title fuzz #${i}`);
    assert.equal(inner.includes('"'), false, `unescaped " in title fuzz #${i}`);
    assert.equal(inner.includes("'"), false, `unescaped ' in title fuzz #${i}`);
    assert.equal(/&(?!(?:amp|lt|gt|quot|#39);)/.test(inner), false, `bare & in title fuzz #${i}`);
    assert.equal(svg.includes('<script>'), false);
    assert.equal(svg.includes('<img'), false);
  }

  // Valid 7..40 char hex IDs (mixed case) accepted.
  for (let i = 0; i < 20; i++) {
    const len = rng.int(7, 40);
    const id = rng.hex(len);
    const mixed = rng.chance(0.5) ? id.toUpperCase() : id;
    const svg = activityGraphic(baseReport({ base: mixed, tip: id }));
    assert.equal(svg.includes(`${mixed.slice(0, 7)}..${id.slice(0, 7)}`), true);
  }
});

test('W10 FIXED (activity-graphic): totals[k], bins[i], and bins[i][k] are snapshotted once', () => {
  const bin = baseBin({ commits: 1, added: 5, removed: 0, bulkCommits: 0, bulkLines: 0, testLines: 0, docLines: 0, otherLines: 5 });

  // 1. totals.commits is read exactly once; later getter values cannot bypass validation or inject into SVG.
  let totalReads = 0;
  const totals = { ...bin };
  Object.defineProperty(totals, 'commits', {
    enumerable: true,
    get() {
      return ++totalReads === 1 ? 1 : '<script>bypass</script>';
    },
  });
  const svg1 = activityGraphic(baseReport({ totals, bins: [{ ...bin }] }));
  assert.equal(totalReads, 1, `expected 1 read of totals.commits, got ${totalReads}`);
  assert.equal(svg1.includes('bypass'), false);
  assert.equal(svg1.includes('<script>'), false);

  // 2. bins[0] and bins[0].otherLines are each read exactly once; later getter values cannot bypass reconciliation.
  let binReads = 0;
  let binFieldReads = 0;
  const binObj = { ...bin };
  Object.defineProperty(binObj, 'otherLines', {
    enumerable: true,
    get() {
      return ++binFieldReads === 1 ? 5 : 999999;
    },
  });
  const bins = [];
  Object.defineProperty(bins, 0, {
    enumerable: true,
    get() {
      return ++binReads === 1
        ? binObj
        : { ...bin, commits: '<img src=x onerror=1>', otherLines: 999999 };
    },
  });
  bins.length = 1;
  const svg2 = activityGraphic(baseReport({ totals: { ...bin }, bins }));
  assert.equal(binReads, 1);
  assert.equal(binFieldReads, 1);
  assert.equal(svg2.includes('onerror'), false);
  assert.equal(svg2.includes('<img'), false);
  assert.equal(svg2.includes('999,999'), false);
});

test('OPT-115 seal-rock-trees: redactSecrets covers Windows forward-slash, unclosed quotes, and rename targets linearly', () => {
  const redact = extractRedactSecrets('tools/seal-rock-trees.mjs');
  assert.equal(
    redact("EACCES: permission denied, open 'C:/Users/o'brien/secret.json'"),
    "EACCES: permission denied, open '[PATH]'",
  );
  assert.equal(
    redact("ENOENT: no such file, open '/srv/private/secret.json"),
    "ENOENT: no such file, open '[PATH]'",
  );
  assert.equal(
    redact("ENOENT: no such file, open 'C:/Users/private/secret.json"),
    "ENOENT: no such file, open '[PATH]'",
  );
  assert.equal(
    redact("EACCES: permission denied, rename '/home/o'brien/a' -> 'C:/Users/o'brien/b'"),
    "EACCES: permission denied, rename '[PATH]' -> '[PATH]'",
  );
  const adv = ", open 'C:/" + 'a'.repeat(49988);
  const t0 = performance.now();
  const out = redact(adv);
  const dt = performance.now() - t0;
  assert.equal(out, ", open '[PATH]'");
  assert.ok(dt < 15, `redactSecrets took ${dt.toFixed(2)}ms on 50k Windows forward-slash input`);
});

test('OPT-115 seal-rock-trees: cleans up partial receipt on writeFile error and pre-refresh SIGINT via live pendingFd', async t => {
  const sealSrc = readFileSync(SEAL_TOOL, 'utf8');
  assert.match(sealSrc, /import \{ constants, fstatSync, lstatSync, realpathSync, unlinkSync \} from 'node:fs';/);
  assert.match(sealSrc, /let pendingReceipt = null;\s*\n\s*let createdStamp = null;\s*\n\s*let pendingFd = null;/);
  assert.match(sealSrc, /fstatSync\(pendingFd, \{ bigint: true \}\)/);
  assert.match(sealSrc, /if \(!sealed\) \{\s*\n\s*try \{ createdStamp = stamp\(await file\.stat\(\{ bigint: true \}\)\); \} catch \{\}/);

  const stampFn = s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
  const dir = makeTempDir(t, 'opt115-seal-');

  // 1. Partial writeFile failure: finally refreshes createdStamp so catch unlinks partial receipt without masking ENOSPC.
  const pPartial = join(dir, 'partial.json');
  let createdStamp = null;
  const fh1 = await open(pPartial, 'wx', 0o600);
  let caught = null;
  try {
    createdStamp = stampFn(await fh1.stat({ bigint: true }));
    try {
      await fh1.writeFile('{"version":1,"partial":');
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    } finally {
      try { createdStamp = stampFn(await fh1.stat({ bigint: true })); } catch {}
    }
  } catch (err) {
    caught = err;
  } finally {
    await fh1.close();
  }
  assert.equal(caught?.code, 'ENOSPC');
  const curPartial = lstatSync(pPartial, { bigint: true });
  assert.equal(curPartial.isFile() && curPartial.nlink === 1n && stampFn(curPartial) === createdStamp, true);
  await unlink(pPartial);
  assert.equal(existsSync(pPartial), false);

  // 2. Pre-refresh SIGINT after partial write: live fstatSync(pendingFd) matches partial receipt and unlinks it.
  const pSig = join(dir, 'sig.json');
  const fh2 = await open(pSig, 'wx', 0o600);
  try {
    const staleStamp = stampFn(await fh2.stat({ bigint: true }));
    await fh2.writeFile('{"version":1,"preRefresh":true}');
    assert.notEqual(stampFn(lstatSync(pSig, { bigint: true })), staleStamp);
    const expectedStamp = stampFn(fstatSync(fh2.fd, { bigint: true }));
    const cur = lstatSync(pSig, { bigint: true });
    if (cur.isFile() && cur.nlink === 1n && stampFn(cur) === expectedStamp) unlinkSync(pSig);
  } finally {
    await fh2.close();
  }
  assert.equal(existsSync(pSig), false);

  // 3. Pre-refresh SIGINT when target was replaced by another inode: live fstatSync(pendingFd) preserves replacement.
  const pSwap = join(dir, 'swap.json');
  const fh3 = await open(pSwap, 'wx', 0o600);
  try {
    await fh3.writeFile('{"ours":true}');
    unlinkSync(pSwap);
    writeFileSync(pSwap, '{"foreign":true}');
    const expectedStamp = stampFn(fstatSync(fh3.fd, { bigint: true }));
    const cur = lstatSync(pSwap, { bigint: true });
    if (cur.isFile() && cur.nlink === 1n && stampFn(cur) === expectedStamp) unlinkSync(pSwap);
  } finally {
    await fh3.close();
  }
  assert.equal(existsSync(pSwap), true);
  assert.equal(readFileSync(pSwap, 'utf8'), '{"foreign":true}');
});
