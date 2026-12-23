import test from 'node:test';
import assert from 'node:assert/strict';
import { Reader, LoginError } from '../lib/login.js';
import { LoginChannel, OP } from '../lib/udp.js';

function offsetUint8(buf, pad = 3) {
  const backing = new Uint8Array(pad + buf.length + 2);
  backing.fill(0xee);
  backing.set(buf, pad);
  return backing.subarray(pad, pad + buf.length);
}

test('Reader accepts plain Uint8Array and non-zero byteOffset views without crashing', () => {
  const parts = [];
  const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const str = 'hi';
  parts.push(u16(0x1234), u32(0x89abcdef), Buffer.of(7));
  parts.push(u16(str.length), Buffer.from(str, 'utf8'));
  const raw = Buffer.concat(parts);

  for (const input of [new Uint8Array(raw), offsetUint8(raw, 5)]) {
    const r = new Reader(input);
    assert.equal(r.u16(), 0x1234);
    assert.equal(r.u32(), 0x89abcdef);
    assert.equal(r.byte(), 7);
    assert.equal(r.text(), 'hi');
    assert.equal(r.pos, raw.length);
  }
});

test('Reader.take rejects negative, NaN, Infinity, non-integer lengths and preserves pos on failure', () => {
  const r = new Reader(Buffer.from([1, 2, 3, 4]));
  assert.equal(r.take(2).length, 2);
  assert.equal(r.pos, 2);

  for (const bad of [-1, -2, NaN, Infinity, -Infinity, 1.5, '1', null, undefined]) {
    assert.throws(
      () => r.take(bad),
      err => err instanceof LoginError && err.code === 'protocol',
      `expected LoginError(protocol) for take(${String(bad)})`,
    );
    assert.equal(r.pos, 2);
  }

  assert.throws(() => r.take(3), err => err instanceof LoginError && err.code === 'protocol');
  assert.equal(r.pos, 2);

  assert.throws(() => new Reader(null), err => err instanceof LoginError && err.code === 'protocol');
  assert.throws(() => new Reader('bytes'), err => err instanceof LoginError && err.code === 'protocol');
});

test('udp.LoginChannel rejects truncated OP.ack, OP.ackAll, OP.group, and OP.fragment with LoginError(protocol)', () => {
  const malformed = [
    Buffer.from([0, OP.ack]),
    Buffer.from([0, OP.ack, 0]),
    Buffer.from([0, OP.ackAll]),
    Buffer.from([0, OP.ackAll, 0]),
    Buffer.from([0, OP.group, 0xff]),
    Buffer.from([0, OP.group, 0xff, 0xff]),
    Buffer.from([0, OP.group, 0xff, 0xff, 0xff]),
    Buffer.from([0, OP.group, 0xff, 0xff, 0xff, 0xff]),
    Buffer.from([0, OP.group, 0xff, 0xff, 0xff, 0xff, 0x00]),
    Buffer.from([0, OP.fragment, 0, 0, 0x01]),
    Buffer.from([0, OP.fragment, 0, 0, 0x01, 0x02]),
    Buffer.from([0, OP.fragment, 0, 0, 0x01, 0x02, 0x03]),
  ];

  for (const pkt of malformed) {
    const channel = new LoginChannel(() => {}, () => {});
    assert.throws(
      () => channel.process(pkt),
      err => err instanceof LoginError && err.code === 'protocol',
      `expected LoginError(protocol) for ${pkt.toString('hex')}`,
    );
  }
});

