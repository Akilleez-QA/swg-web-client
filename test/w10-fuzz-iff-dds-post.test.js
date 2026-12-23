import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { indexToc } from '../lib/assets.js';
import { release } from '../lib/hd-release.js';
import { parseReleaseIndex } from '../lib/native-release-artwork.js';

// Deterministic Mulberry32 PRNG (no Math.random anywhere).
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, maxInclusive) {
  return min + Math.floor(rng() * (maxInclusive - min + 1));
}

function pick(rng, items) {
  return items[Math.floor(rng() * items.length)];
}

function randBytes(rng, length) {
  const out = Buffer.allocUnsafe(length);
  for (let i = 0; i < length; i++) out[i] = Math.floor(rng() * 256);
  return out;
}


function makeDetachedSet(size = 256) {
  const ab = new ArrayBuffer(size);
  const buf = Buffer.from(ab);
  const u8 = new Uint8Array(ab);
  const sub = new Uint8Array(ab, 8, Math.max(0, size - 16));
  const dv = new DataView(ab);
  const dvSub = new DataView(ab, 8, Math.max(0, size - 16));
  const u16 = new Uint16Array(ab);
  const i32 = new Int32Array(ab);
  const f32 = new Float32Array(ab);
  structuredClone(ab, { transfer: [ab] });
  assert.equal(ab.detached, true);
  return { ab, buf, u8, sub, dv, dvSub, u16, i32, f32 };
}

describe('W10 fuzz: lib/assets.js', () => {
  it('indexToc handles malformed, truncated and detached tables without touching valid entries', () => {
    const rng = mulberry32(0xa55e7501);
    const d = makeDetachedSet(128);
    // Detached/malformed buffers in indexToc.
    const entries = new Map();
    for (const badToc of [d.buf, d.u8, d.sub, null, undefined, ' COT1000', Buffer.alloc(12), randBytes(rng, 64)]) {
      assert.equal(indexToc(badToc, entries, 0, true), undefined);
    }
    const evilToc = new Uint8Array(64);
    Object.defineProperty(evilToc, 'buffer', { get() { throw new RangeError('detached'); } });
    assert.equal(indexToc(evilToc, entries, 0, true), undefined);
    assert.equal(indexToc(Buffer.alloc(64), {}, 0, true), undefined);
    assert.equal(entries.size, 0);

    // One entry from a sound table. Damaged tables must leave it alone.
    const soundHead = Buffer.alloc(36);
    soundHead.write(' COT1000', 0, 'latin1');
    soundHead.writeUInt32LE(1, 12);
    const soundArchive = Buffer.from('data_sku0_00.tre\0', 'latin1');
    soundHead.writeUInt32LE(soundArchive.length, 32);
    const soundRow = Buffer.alloc(24);
    soundRow.writeUInt32LE(64, 12);
    soundRow.writeUInt32LE(10, 16);
    const soundToc = Buffer.concat([soundHead, soundArchive, soundRow, Buffer.from('texture/sound.dds\0', 'latin1')]);
    assert.equal(indexToc(soundToc, entries, 0, true), true);
    const sound = [['texture/sound.dds',
      { sku: 0, archive: 'data_sku0_00.tre', method: 0, offset: 64, length: 10, packed: 10 }]];
    assert.deepEqual([...entries], sound);

    for (let i = 0; i < 200; i++) {
      const tocLen = randInt(rng, 0, 128);
      const raw = randBytes(rng, tocLen);
      if (tocLen >= 8 && rng() < 0.7) raw.write(' COT1000', 0, 'latin1');
      if (tocLen >= 12 && rng() < 0.7) raw.writeUInt32LE(0, 8);
      if (tocLen >= 16 && rng() < 0.5) raw.writeUInt32LE(randInt(rng, 0, 10), 12);
      indexToc(raw, entries, 0, true);
    }
    // Random corrupt TOCs with garbage names must not pollute valid archive entries.
    assert.deepEqual([...entries], sound);
    // Nor may a table that ends inside its last name add the names before it.
    const cut = Buffer.concat([soundHead, soundArchive, soundRow, soundRow, Buffer.from('texture/other.dds\0texture/cut', 'latin1')]);
    cut.writeUInt32LE(2, 12);
    indexToc(cut, entries, 0, true);
    assert.deepEqual([...entries], sound);
  });
});

describe('W10 fuzz: lib/native-release-artwork.js', () => {
  const pack = release.core[0];
  const sampleFile = Buffer.alloc(136);
  sampleFile.write('DDS ', 0, 'latin1');
  const sampleSha = createHash('sha256').update(sampleFile).digest('hex');
  const expectedIndexErr = { name: 'Error', message: 'Invalid artwork release index or member.' };

  const makeRow = (overrides = {}) => ({
    name: 'texture/probe.dds',
    archive: pack.name,
    offset: 46,
    packed: sampleFile.length,
    method: 0,
    bytes: sampleFile.length,
    sha256: sampleSha,
    ...overrides,
  });

  it('rejects circular objects, BigInt, sparse arrays, throwing getters, and TOCTOU getters', () => {
    const circular = {};
    circular.self = circular;
    const circularArr = [];
    circularArr.push(circularArr);

    const badIndices = [
      null,
      undefined,
      42,
      1n,
      '{}',
      [],
      circular,
      { version: 2n, tag: release.tag, files: [makeRow()] },
      { version: 2, tag: circular, files: [makeRow()] },
      { version: 2, tag: 123n, files: [makeRow()] },
      { version: 2, tag: release.tag, files: circularArr },
      { version: 2, tag: release.tag, files: new Array(1) },
      { version: 2, tag: release.tag, files: [, makeRow()] },
      { version: 2, tag: release.tag, files: [makeRow({ name: 'texture/a.dds' }), , makeRow({ name: 'texture/c.dds' })] },
      { version: 2, tag: release.tag, files: new Array(1024) },
      { version: 2, tag: release.tag, files: new Array(1025) },
      { version: 2, tag: release.tag, files: Array.from({ length: 1025 }, (_, i) => makeRow({ name: `texture/f${String(i).padStart(4, '0')}.dds` })) },
    ];
    for (const bad of badIndices) {
      assert.throws(() => parseReleaseIndex(bad), expectedIndexErr);
    }

    // Deleted element leaves a sparse hole.
    const holed = [makeRow({ name: 'texture/a.dds' }), makeRow({ name: 'texture/b.dds' })];
    delete holed[1];
    assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: holed }), expectedIndexErr);

    // Circular / BigInt in every single row field.
    for (const field of ['name', 'bytes', 'sha256', 'archive', 'offset', 'packed', 'method']) {
      assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: [makeRow({ [field]: circular })] }), expectedIndexErr);
      assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: [makeRow({ [field]: 136n })] }), expectedIndexErr);
    }

    // Enumerable toJSON fails exact() check; non-enumerable toJSON must never run.
    const enumToJsonRow = makeRow({ toJSON() { throw new TypeError('must not run'); } });
    assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: [enumToJsonRow] }), expectedIndexErr);

    const nonEnumRow = makeRow();
    Object.defineProperty(nonEnumRow, 'toJSON', { value() { throw new TypeError('row toJSON ran'); } });
    const nonEnumFiles = [nonEnumRow];
    Object.defineProperty(nonEnumFiles, 'toJSON', { value() { throw new TypeError('files toJSON ran'); } });
    const nonEnumIndex = { version: 2, tag: release.tag, files: nonEnumFiles };
    Object.defineProperty(nonEnumIndex, 'toJSON', { value() { throw new TypeError('index toJSON ran'); } });
    assert.equal(parseReleaseIndex(nonEnumIndex).selection.files.length, 1);

    // Throwing getters propagate cleanly without bypassing validation.
    for (const field of ['version', 'tag', 'files']) {
      const obj = { version: 2, tag: release.tag, files: [makeRow()] };
      Object.defineProperty(obj, field, {
        enumerable: true,
        get() { throw new Error('getter-boom-' + field); },
      });
      assert.throws(() => parseReleaseIndex(obj), { message: 'getter-boom-' + field });
    }
    for (const field of ['name', 'bytes', 'sha256', 'archive', 'offset', 'packed', 'method']) {
      const row = makeRow();
      Object.defineProperty(row, field, {
        enumerable: true,
        get() { throw new Error('row-getter-boom-' + field); },
      });
      assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: [row] }), { message: 'row-getter-boom-' + field });
    }

    // TOCTOU flipping getters: valid on first read, circular/BigInt on second read.
    // Because parseReleaseIndex destructures each field once, the second read never happens.
    const flipValues = {
      name: 'texture/probe.dds',
      bytes: sampleFile.length,
      sha256: sampleSha,
      archive: pack.name,
      offset: 46,
      packed: sampleFile.length,
      method: 0,
    };
    const flipRow = {};
    for (const [field, validVal] of Object.entries(flipValues)) {
      let reads = 0;
      Object.defineProperty(flipRow, field, {
        enumerable: true,
        get() { return reads++ === 0 ? validVal : circular; },
      });
    }
    const flippedParsed = parseReleaseIndex({ version: 2, tag: release.tag, files: [flipRow] });
    assert.equal(flippedParsed.selection.files.length, 1);

    // Getter on files[0] that expands files.length past 1024 during loop:
    // Record observed behavior (must throw an Error, never succeed with >1024 files).
    const growing = [makeRow({ name: 'texture/a0000.dds' })];
    let triggered = false;
    const realFirst = makeRow({ name: 'texture/a0000.dds' });
    Object.defineProperty(growing, 0, {
      enumerable: true,
      get() {
        if (!triggered) {
          triggered = true;
          for (let i = 1; i <= 1024; i++) {
            growing.push(makeRow({ name: `texture/a${String(i).padStart(4, '0')}.dds` }));
          }
        }
        return realFirst;
      },
    });
    assert.throws(() => parseReleaseIndex({ version: 2, tag: release.tag, files: growing }), Error);
  });

  it('enforces exact 524288 vs 524289 byte boundary on serialized release index', () => {
    // Construct names (< 260 UTF-16 code units) with '\u0000' escapes (6 JSON bytes each)
    // so the serialized { version: 2, tag, files: rawRows } JSON hits EXACTLY 524288 and 524289 bytes.
    const TARGET = 524288;
    const baseName = 'texture/x.dds';
    const makeSizedRows = targetBytes => {
      const rows = [];
      const makeDoc = () => ({ version: 2, tag: release.tag, files: rows });
      for (let i = 0; i < 1024; i++) {
        const candidate = makeRow({
          name: `t/${String(i).padStart(3, '0')}` + '\x00'.repeat(250),
        });
        rows.push(candidate);
        if (Buffer.byteLength(JSON.stringify(makeDoc())) > targetBytes - 200) {
          rows.pop();
          break;
        }
      }
      // Dial in the exact remaining byte count using one final row with '\x00' (6 JSON bytes) and 'a' (1 JSON byte).
      const probe = makeRow({ name: '' });
      rows.push(probe);
      let rem = targetBytes - Buffer.byteLength(JSON.stringify(makeDoc()));
      if (rem > 1554) {
        // Add one intermediate shorter filler row so rem lands in [0, 1554].
        const mid = makeRow({ name: 'm' });
        rows.splice(rows.length - 1, 0, mid);
        rem = targetBytes - Buffer.byteLength(JSON.stringify(makeDoc()));
      }
      assert.ok(rem >= 0 && rem <= 1554, `remainder out of single-row range: ${rem}`);
      const nulCount = Math.floor(rem / 6);
      const aCount = rem % 6;
      const finalName = '\x00'.repeat(nulCount) + 'a'.repeat(aCount);
      assert.ok(finalName.length < 260);
      probe.name = finalName;
      assert.equal(Buffer.byteLength(JSON.stringify(makeDoc())), targetBytes);
      assert.ok(rows.length <= 1024);
      return makeDoc();
    };

    const at524288 = makeSizedRows(TARGET);
    assert.equal(Buffer.byteLength(JSON.stringify(at524288)), 524288);
    // Passes parseReleaseIndex's <= 524288 guard and reaches parseArtwork, which rejects the invalid name.
    assert.throws(() => parseReleaseIndex(at524288), {
      name: 'Error',
      message: 'Invalid native artwork update.',
    });

    const at524289 = makeSizedRows(TARGET + 1);
    assert.equal(Buffer.byteLength(JSON.stringify(at524289)), 524289);
    // Rejected directly by parseReleaseIndex's <= 524288 guard before parseArtwork runs.
    assert.throws(() => parseReleaseIndex(at524289), expectedIndexErr);

    // Also verify a valid max-count (1024) sorted release index succeeds comfortably below 524288.
    const valid1024 = {
      version: 2,
      tag: release.tag,
      files: Array.from({ length: 1024 }, (_, i) => makeRow({
        name: `texture/f${String(i).padStart(4, '0')}.dds`,
      })),
    };
    const parsed1024 = parseReleaseIndex(valid1024);
    assert.equal(parsed1024.selection.files.length, 1024);
    assert.ok(Buffer.byteLength(JSON.stringify(valid1024)) < 524288);
    assert.ok(baseName.length > 0);
  });

  it('survives 500 Mulberry32-randomized adversarial release index payloads', () => {
    const rng = mulberry32(0x10c2d524);
    const circular = {};
    circular.loop = circular;
    const poisonValues = [
      undefined,
      null,
      true,
      false,
      0,
      -1,
      35,
      36,
      136,
      4194304,
      4194305,
      NaN,
      Infinity,
      -Infinity,
      1.5,
      Number.MAX_SAFE_INTEGER,
      0n,
      136n,
      '',
      'a'.repeat(260),
      'texture/probe.dds',
      'texture/../bad.dds',
      'z'.repeat(64),
      '0'.repeat(64),
      sampleSha,
      pack.name,
      release.tag,
      circular,
      [],
      {},
    ];

    let okCount = 0;
    let errCount = 0;
    for (let i = 0; i < 500; i++) {
      const row = makeRow();
      const mutations = randInt(rng, 1, 4);
      const fields = ['name', 'bytes', 'sha256', 'archive', 'offset', 'packed', 'method'];
      for (let m = 0; m < mutations; m++) {
        const f = pick(rng, fields);
        const mode = randInt(rng, 0, 5);
        if (mode === 0) {
          Object.defineProperty(row, f, { configurable: true, enumerable: true, writable: true, value: pick(rng, poisonValues) });
        } else if (mode === 1) {
          delete row[f];
        } else if (mode === 2) {
          Object.defineProperty(row, 'toJSON', { configurable: true, value() { throw new TypeError('row toJSON'); } });
        } else if (mode === 3) {
          row['extra' + m] = 1;
        } else if (mode === 4) {
          Object.defineProperty(row, f, {
            configurable: true,
            enumerable: true,
            get() { throw new Error('fuzz-getter'); },
          });
        } else {
          Object.defineProperty(row, f, { configurable: true, enumerable: true, writable: true, value: '\x00'.repeat(randInt(rng, 1, 260)) });
        }
      }
      const files = i % 10 === 0 ? [, row] : [row];
      const idx = {
        version: rng() < 0.9 ? 2 : pick(rng, [1, 3, 2n, '2', circular]),
        tag: rng() < 0.9 ? release.tag : pick(rng, [release.starterTag, 'bad-tag', circular, 1n]),
        files,
      };
      try {
        const parsed = parseReleaseIndex(idx);
        assert.equal(parsed.selection.files.length, 1);
        okCount++;
      } catch (err) {
        assert.equal(err?.constructor, Error);
        assert.ok(
          err.message === 'Invalid artwork release index or member.' ||
          err.message === 'Invalid native artwork update.' ||
          err.message === 'fuzz-getter',
          `unexpected error: ${err.message}`,
        );
        errCount++;
      }
    }
    assert.ok(errCount > 400, `expected mostly rejections, got ok=${okCount} err=${errCount}`);
  });
});
