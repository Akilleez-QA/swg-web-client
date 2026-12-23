import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { artworkReader } from '../lib/native-artwork.js';
import { createScreenshotExporter } from '../public/native/screenshots.mjs';


test('native-artwork: catches feed throws/bad returns and compares against realpath(directory)', async t => {
  const base = {
    edition: 'hd',
    manifest: Buffer.from(JSON.stringify({ version: 1, loose: [] })),
    lookup: new Map(),
  };
  const opts = {
    identity: s => `${s.dev}:${s.ino}:${s.size}`,
    readAt: async (record, start, len) => readFileSync(record.path).subarray(start, start + len),
    validateLoose: () => {},
  };

  // Throwing feed returns offline.
  const throwingReader = artworkReader('/unused', base, {
    ...opts,
    feed: async () => { throw new Error('feed boom'); },
  });
  assert.equal((await throwingReader()).status, 'offline');

  // Non-object / malformed feed returns offline.
  for (const bad of [null, undefined, 'bad', 42, { directory: 123, status: 'cached' }]) {
    const badReader = artworkReader('/unused', base, { ...opts, feed: async () => bad });
    assert.equal((await badReader()).status, 'offline');
  }

  // Per locked F5-478 contract, symlinked parent directory containing .swg-artwork is rejected.
  const tmp = mkdtempSync(join(tmpdir(), 'rt55-art-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const realDir = join(tmp, 'real');
  const linkDir = join(tmp, 'link');
  const artRoot = join(realDir, '.swg-artwork');
  const blobs = join(artRoot, 'blobs');
  mkdirSync(blobs, { recursive: true });
  symlinkSync(realDir, linkDir);

  const mesh = Buffer.alloc(36);
  mesh.write('FORM');
  mesh.writeUInt32BE(28, 4);
  mesh.write('MESH', 8);
  const sha = createHash('sha256').update(mesh).digest('hex');
  writeFileSync(join(blobs, sha), mesh);
  writeFileSync(join(artRoot, 'active.json'), JSON.stringify({
    version: 1,
    files: [{ name: 'appearance/test.msh', bytes: mesh.length, sha256: sha }],
  }));

  const linkReader = artworkReader(linkDir, base, {
    ...opts,
    feed: async () => ({ directory: linkDir, status: 'cached' }),
  });
  assert.equal((await linkReader()).status, 'offline');

  // Symlinked active.json inside .swg-artwork is still rejected.
  const outsideIndex = join(tmp, 'outside.json');
  writeFileSync(outsideIndex, readFileSync(join(artRoot, 'active.json')));
  rmSync(join(artRoot, 'active.json'));
  symlinkSync(outsideIndex, join(artRoot, 'active.json'));
  const badSymReader = artworkReader(realDir, base, {
    ...opts,
    feed: async () => ({ directory: realDir, status: 'cached' }),
  });
  assert.equal((await badSymReader()).status, 'offline');
});

test('screenshots: enforces maxBytes and preserves throwing triggerDownload contract', () => {
  const doc = { createElement: () => ({ click() { throw new Error('click boom'); } }) };
  const url = { createObjectURL: () => 'blob:test/1', revokeObjectURL() {} };
  class FakeBlob { constructor(parts, opts) { this.parts = parts; this.type = opts?.type; } }

  const exp = createScreenshotExporter({
    document: doc,
    url,
    Blob: FakeBlob,
  });

  // Per locked native-screenshots-edge contract, triggerDownload errors propagate.
  assert.throws(() => exp.capture('/swg/screenshots/fail.jpg', new Uint8Array([1, 2, 3])), /click boom/);

  // maxBytes enforcement (default 64 MiB and custom limit).
  assert.throws(() => createScreenshotExporter({ maxBytes: 0 }), RangeError);
  const capped = createScreenshotExporter({ maxBytes: 4, autoDownload: false });
  assert.equal(capped.capture('/swg/screenshots/big.jpg', new Uint8Array(5)), null);
  assert.equal(capped.capture('/swg/screenshots/ok.jpg', new Uint8Array(4)).bytes, 4);

  const defaultOver = exp.capture('/swg/screenshots/huge.bmp', new Uint8Array(64 * 1024 * 1024 + 1));
  assert.equal(defaultOver, null);
});
