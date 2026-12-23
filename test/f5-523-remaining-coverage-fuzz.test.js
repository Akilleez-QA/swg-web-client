import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { release } from '../lib/hd-release.js';
import { parseReleaseIndex } from '../lib/native-release-artwork.js';
import { stageReleaseArtwork } from '../tools/stage-release-artwork.mjs';

const nativeArtworkCli = fileURLToPath(new URL('../tools/native-artwork.mjs', import.meta.url));

function makeTempDir(t, prefix = 'f5-523-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// ---------------------------------------------------------------------------
// 3. lib/hd-release.js & lib/native-release-artwork.js snapshot isolation
// ---------------------------------------------------------------------------
test('lib/native-release-artwork: parseReleaseIndex snapshots shipped archive bounds against live release mutation', () => {
  const starter = release.starter[0];
  const origBytes = starter.bytes;
  try {
    starter.bytes = origBytes + 1024;
    assert.throws(() => parseReleaseIndex({
      version: 2,
      tag: release.starterTag,
      files: [{
        name: 'texture/test.dds',
        bytes: 136,
        sha256: '0'.repeat(64),
        archive: starter.name,
        offset: origBytes - 10,
        packed: 136,
        method: 0,
      }],
    }), /Invalid artwork release index or member/);
  } finally {
    starter.bytes = origBytes;
  }

  const seen = new Set();
  for (const row of [...release.starter, ...release.core, ...release.materials]) {
    assert.ok(!seen.has(row.name), `duplicate archive ${row.name}`);
    seen.add(row.name);
    assert.match(row.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes >= 36);
    assert.ok(Number.isSafeInteger(row.files) && row.files > 0);
  }
});

// ---------------------------------------------------------------------------
// 10. tools/stage-release-artwork.mjs
// ---------------------------------------------------------------------------
test('tools/stage-release-artwork: rejects null options, non-safe-integer budgets & invalid names cleanly', async t => {
  const dir = makeTempDir(t, 'f5-523-stage-');
  for (const bad of [null, undefined, [], 'str', 42]) {
    await assert.rejects(() => stageReleaseArtwork(bad), /Use --app/);
  }
  const lib = join(dir, 'library.json');
  await assert.rejects(
    () => stageReleaseArtwork({ app: dir, library: lib, names: ['texture/dup.dds', 'texture/dup.dds'] }),
    /unique lowercase/,
  );
  await assert.rejects(
    () => stageReleaseArtwork({ app: dir, library: lib, names: ['texture/../evil.dds'] }),
    /unique lowercase/,
  );

  // Verify non-safe-integer bytes/packed guard is present in source.
  const stageSrc = readFileSync(new URL('../tools/stage-release-artwork.mjs', import.meta.url), 'utf8');
  assert.match(stageSrc, /Number\.isSafeInteger\(bytes\)/);
  assert.match(stageSrc, /Number\.isSafeInteger\(packed\)/);
});

// ---------------------------------------------------------------------------
// 11. tools/native-artwork.mjs CLI
// ---------------------------------------------------------------------------
test('tools/native-artwork CLI: rejects missing/unknown actions, odd args, duplicate & prototype flags', () => {
  for (const args of [
    [],
    ['bogus', '--app', '/tmp'],
    ['status'],
    ['status', '--app'],
    ['status', '--app', '/tmp', '--app', '/tmp'],
    ['status', '--app', '/tmp', '--from', '/tmp'],
    ['clear', '--app', '/tmp', '--from', '/tmp'],
    ['stage', '--app', '/tmp'],
    ['status', '--__proto__', 'x'],
    ['status', '--constructor', 'x'],
  ]) {
    const res = spawnSync(process.execPath, [nativeArtworkCli, ...args], { encoding: 'utf8', timeout: 5000 });
    assert.equal(res.status, 1, `Expected exit 1 for ${JSON.stringify(args)}, got ${res.status}`);
  }
});
