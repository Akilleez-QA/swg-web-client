import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { indexToc } from '../lib/assets.js';
import { release } from '../lib/hd-release.js';
import { parseReleaseIndex } from '../lib/native-release-artwork.js';


function detachedPair() {
  const ab = new ArrayBuffer(16);
  const buf = Buffer.from(ab);
  const u8 = new Uint8Array(ab);
  const dv = new DataView(ab);
  structuredClone(ab, { transfer: [ab] });
  assert.equal(ab.detached, true);
  assert.equal(Buffer.isBuffer(buf), true);
  return { ab, buf, u8, dv };
}

test('W10 lib/assets.js: indexToc refuses detached buffers', () => {
  const { buf, u8 } = detachedPair();
  const entries = new Map();
  assert.equal(indexToc(buf, entries, 0, true), undefined);
  assert.equal(indexToc(u8, entries, 0, true), undefined);
  assert.equal(entries.size, 0);
});

test('W10 lib/native-release-artwork.js: rejects circular/BigInt/malformed rows before JSON.stringify', () => {
  const pack = release.core[0];
  const file = Buffer.alloc(136);
  file.write('DDS ');
  const sha256 = createHash('sha256').update(file).digest('hex');
  const baseRow = {
    name: 'texture/probe.dds',
    archive: pack.name,
    offset: 46,
    packed: file.length,
    method: 0,
    bytes: file.length,
    sha256,
  };
  const expected = { name: 'Error', message: 'Invalid artwork release index or member.' };

  const circular = {};
  circular.self = circular;
  for (const badRow of [
    { ...baseRow, name: circular },
    { ...baseRow, archive: circular },
    { ...baseRow, sha256: circular },
    { ...baseRow, bytes: 136n },
    { ...baseRow, offset: 46n },
    { ...baseRow, packed: 136n },
    { ...baseRow, method: 0n },
    { ...baseRow, name: 42 },
    { ...baseRow, sha256: 42 },
    { ...baseRow, archive: 42 },
    { ...baseRow, bytes: '136' },
  ]) {
    assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: [badRow] }), expected);
  }

  // Sparse array must not skip holes.
  const sparse = new Array(1);
  assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: sparse }), expected);

  // Non-enumerable toJSON on row/index must not throw TypeError or be invoked.
  const withToJson = { ...baseRow };
  Object.defineProperty(withToJson, 'toJSON', {
    value() { throw new TypeError('toJSON must not run'); },
  });
  const parsed = parseReleaseIndex({ version: 2, tag: release.tag, files: [withToJson] });
  assert.equal(parsed.selection.files.length, 1);

  const indexWithToJson = { version: 2, tag: release.tag, files: [baseRow] };
  Object.defineProperty(indexWithToJson, 'toJSON', {
    value() { throw new TypeError('index toJSON must not run'); },
  });
  assert.equal(parseReleaseIndex(indexWithToJson).selection.files.length, 1);
});
