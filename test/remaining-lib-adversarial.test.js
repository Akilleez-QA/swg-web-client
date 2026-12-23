import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { indexToc } from '../lib/assets.js';
import { installationFolder, listFolders } from '../lib/game-files.js';
import { openLibrary } from '../lib/hd-library.js';
import { LoginError } from '../lib/login.js';
import { LoginChannel, OP } from '../lib/udp.js';
import { VisualMounts } from '../lib/visual-mounts.js';

const cat = (...parts) => Buffer.concat(parts.map(p => typeof p === 'string' ? Buffer.from(p, 'latin1') : p));
const u32le = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

function withTempDir(t, prefix = 'f5-356-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// ---------------------------------------------------------------------------
// 4. lib/udp.js: LoginChannel protocol errors instead of raw RangeError
// ---------------------------------------------------------------------------
test('LoginChannel throws LoginError("protocol") on truncated ack, group, and fragment packets', () => {
  const makeChannel = () => new LoginChannel(() => {}, () => {});

  // Truncated OP.ack (length 2 and 3)
  for (const pkt of [Buffer.of(0, OP.ack), Buffer.of(0, OP.ack, 0), Buffer.of(0, OP.ackAll), Buffer.of(0, OP.ackAll, 1)]) {
    assert.throws(
      () => makeChannel().process(pkt),
      err => err instanceof LoginError && err.code === 'protocol'
    );
  }

  // Truncated OP.group extended length headers
  for (const pkt of [
    Buffer.of(0, OP.group, 255),
    Buffer.of(0, OP.group, 255, 0),
    Buffer.of(0, OP.group, 255, 255, 255),
    Buffer.of(0, OP.group, 255, 255, 255, 0, 0),
  ]) {
    assert.throws(
      () => makeChannel().process(pkt),
      err => err instanceof LoginError && err.code === 'protocol'
    );
  }

  // Short first OP.fragment (lengths 5, 6, 7 -> payload 1, 2, 3 bytes < 4-byte total length)
  for (const len of [5, 6, 7]) {
    const pkt = Buffer.alloc(len);
    pkt[1] = OP.fragment;
    assert.throws(
      () => makeChannel().process(pkt),
      err => err instanceof LoginError && err.code === 'protocol'
    );
  }
});

test('indexToc ignores entries with unknown compression methods', () => {
  const archive = 'demo.tre\0';
  const name = 'texture/test.dds\0';
  const buildToc = method => cat(
    ' COT1000', u32le(0), u32le(1), Buffer.alloc(16), u32le(archive.length), archive,
    Buffer.of(method, 0, 0, 0), u32le(0), u32le(0), u32le(36), u32le(10), u32le(10),
    name
  );
  const badEntries = new Map();
  indexToc(buildToc(99), badEntries, 0);
  assert.equal(badEntries.size, 0, 'unknown compression method must be rejected');

  const okEntries = new Map();
  indexToc(buildToc(0), okEntries, 0);
  assert.equal(okEntries.size, 1);

  const zEntries = new Map();
  indexToc(buildToc(2), zEntries, 0);
  assert.equal(zEntries.size, 1);
});

// ---------------------------------------------------------------------------
// 6. lib/visual-mounts.js: symlink rejection & safe config reading
// ---------------------------------------------------------------------------
test('VisualMounts ignores symlinked cfg and symlinked tre files', t => {
  const root = withTempDir(t, 'f5-356-mounts-');
  const client = join(root, 'client');
  mkdirSync(client);
  const cfgTarget = join(root, 'ext.cfg');
  writeFileSync(cfgTarget, '[SharedFile]\nsearchTree_00_1=evil.tre\n');
  symlinkSync(cfgTarget, join(client, 'custom.cfg'));

  const mounts = new VisualMounts(client, 1024 * 1024);
  assert.equal(mounts.status.mounted, 0);
  assert.equal(mounts.status.missing, 0);
});

// ---------------------------------------------------------------------------
// 8. lib/hd-library.js: non-object receipt JSON fails with clean requireValid error
// ---------------------------------------------------------------------------
test('openLibrary rejects null/primitive JSON receipt with standard Error (not TypeError)', t => {
  const root = withTempDir(t, 'f5-356-hdlib-');
  const receipt = join(root, 'hd-library.json');
  for (const body of ['null', '123', '[]', '"str"']) {
    writeFileSync(receipt, body);
    assert.throws(
      () => openLibrary(receipt),
      err => !(err instanceof TypeError) && /HD library/i.test(err.message)
    );
  }
});

// ---------------------------------------------------------------------------
// 9. lib/game-files.js: installationFolder traversal & prototype keys
// ---------------------------------------------------------------------------
test('installationFolder rejects traversal, device, and control-char inputs', () => {
  for (const bad of [
    'C:\\..\\Windows',
    'C:\\Games\\..\\..\\Users',
    'C:\\Games\\.',
    'C:\\Games\\COM1',
    'C:\\Games\\LPT9.txt',
    'C:\\Games\\foo\x00bar',
    'C:\\Games\\foo:bar',
    '\\\\?\\C:\\Games',
    '/etc/passwd',
  ]) {
    assert.equal(installationFolder(bad), undefined, String(bad));
  }
});

test('listFolders lists linked folders and leaves out dotfiles', async t => {
  const root = withTempDir(t, 'f5-356-list-');
  const target = join(root, 'outside');
  const base = join(root, 'base');
  mkdirSync(target);
  mkdirSync(join(base, 'Real'), { recursive: true });
  mkdirSync(join(base, '.hidden'), { recursive: true });
  symlinkSync(target, join(base, 'LinkedDir'));
  const res = await listFolders(base);
  assert.deepEqual(res.folders, ['LinkedDir', 'Real']);
});

