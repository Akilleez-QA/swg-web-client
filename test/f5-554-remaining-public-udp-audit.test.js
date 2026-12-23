import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { LoginError, opcode } from '../lib/login.js';
import { LoginChannel, OP } from '../lib/udp.js';
import { FrameReader, attachUdpRelay } from '../lib/udp-relay.js';
import { nativeCoverage } from '../lib/native-coverage.js';

function makeClientFrame(payload, { opcode = 2, fin = true, mask = Buffer.from([0x11, 0x22, 0x33, 0x44]) } = {}) {
  const len = payload.length;
  const first = (fin ? 0x80 : 0) | opcode;
  let head;
  if (len < 126) head = Buffer.from([first, 0x80 | len]);
  else if (len < 65536) head = Buffer.from([first, 0x80 | 126, len >> 8, len & 0xff]);
  else {
    head = Buffer.alloc(10);
    head[0] = first;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
  return Buffer.concat([head, mask, masked]);
}
function seqHeader(op, id) {
  const h = Buffer.from([0, op, 0, 0]);
  h.writeUInt16BE(id & 0xffff, 2);
  return h;
}
function makeMulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('F5-554: LoginChannel clears partial fragment buffer after overflow or unexpected OP.data', () => {
  const received = [];
  const sent = [];
  const ch = new LoginChannel(p => sent.push(p), m => received.push(m));
  const total = Buffer.alloc(4);
  total.writeUInt32BE(10);
  // Fragment 0 opens a 10-byte reassembly with 4 payload bytes (6 remaining).
  ch.process(Buffer.concat([seqHeader(OP.fragment, 0), total, Buffer.from('abcd')]));
  // Fragment 1 overflows (8 bytes > 6 remaining) -> protocol error and clears state.
  assert.throws(
    () => ch.process(Buffer.concat([seqHeader(OP.fragment, 1), Buffer.from('12345678')])),
    { code: 'protocol' },
  );
  // Subsequent valid OP.data at seq 2 must succeed because stale #fragment was cleared.
  ch.process(Buffer.concat([seqHeader(OP.data, 2), Buffer.of(1, 2, 3)]));
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], Buffer.of(1, 2, 3));

  // Verify OP.data mid-fragment also clears #fragment cleanly.
  const total2 = Buffer.alloc(4);
  total2.writeUInt32BE(8);
  ch.process(Buffer.concat([seqHeader(OP.fragment, 3), total2, Buffer.from('ab')]));
  assert.throws(
    () => ch.process(Buffer.concat([seqHeader(OP.data, 4), Buffer.of(9, 9)])),
    { code: 'protocol' },
  );
  ch.process(Buffer.concat([seqHeader(OP.data, 5), Buffer.of(4, 5)]));
  assert.equal(received.length, 2);
  assert.deepEqual(received[1], Buffer.of(4, 5));

  // Fuzz malformed ACK/ackAll/group/fragment packets with deterministic PRNG.
  const rand = makeMulberry32(554);
  for (let i = 0; i < 300; i++) {
    const chFuzz = new LoginChannel(() => {}, () => {});
    const len = 1 + Math.floor(rand() * 24);
    const buf = Buffer.alloc(len);
    buf[0] = 0;
    buf[1] = [OP.ack, OP.ackAll, OP.group, OP.multi, OP.fragment, OP.data][Math.floor(rand() * 6)];
    for (let j = 2; j < len; j++) buf[j] = Math.floor(rand() * 256);
    try { chFuzz.process(buf); } catch (err) {
      assert.ok(err instanceof LoginError, `unexpected error type: ${err}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 3. lib/udp-relay.js — chunk validation, backing slab copy, upgrade teardown
// ---------------------------------------------------------------------------
test('F5-554: FrameReader rejects non-byte chunks and detaches trailing slice buffer', () => {
  const reader = new FrameReader();
  for (const bad of [null, undefined, 'hello', 123, {}, []]) {
    assert.throws(() => reader.push(bad), err => err.closeCode === 1002);
  }
  // Uint8Array view (non-Buffer) works identically.
  const frame = makeClientFrame(Buffer.from('abc'));
  const backing = new Uint8Array(frame.length + 10);
  backing.set(frame, 5);
  const view = backing.subarray(5, 5 + frame.length);
  const out = reader.push(view);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].data, Buffer.from('abc'));
  // Trailing partial byte detaches cleanly and reassembles next frame.
  const f1 = makeClientFrame(Buffer.alloc(4096, 0xaa));
  const f2 = makeClientFrame(Buffer.from('ok'));
  const r2 = new FrameReader();
  assert.deepEqual(r2.push(Buffer.concat([f1, f2.subarray(0, 1)])).length, 1);
  assert.deepEqual(r2.push(f2.subarray(1))[0].data, Buffer.from('ok'));
});

test('F5-554: attachUdpRelay guards null server.address() and destroyed/throwing sockets without leaking activeSessions', async () => {
  // 1. Server closing (address() === null) rejects upgrade without throwing TypeError.
  const fakeServer = new EventEmitter();
  fakeServer.address = () => null;
  const relay = attachUdpRelay(fakeServer);
  const ended = [];
  const fakeSock = new EventEmitter();
  fakeSock.end = data => ended.push(data);
  fakeSock.destroy = () => {};
  fakeSock.destroyed = false;
  fakeSock.writable = true;
  assert.doesNotThrow(() => fakeServer.emit('upgrade', { url: '/udp', headers: {}, socket: { remoteAddress: '127.0.0.1' } }, fakeSock));
  assert.match(ended[0], /^HTTP\/1\.1 400 /);
  assert.equal(relay.stats().activeSessions, 0);

  // 2. Already-destroyed socket during valid upgrade does not allocate UDP socket or leak activeSessions.
  const realServer = createServer();
  const realRelay = attachUdpRelay(realServer);
  await new Promise(r => realServer.listen(0, '127.0.0.1', r));
  const port = realServer.address().port;
  try {
    const dead = new EventEmitter();
    dead.destroyed = true;
    dead.writable = false;
    dead.write = () => { throw new Error('should not write'); };
    dead.setNoDelay = () => {};
    dead.destroy = () => {};
    realServer.emit('upgrade', {
      url: '/udp',
      socket: { remoteAddress: '127.0.0.1' },
      headers: {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': Buffer.alloc(16, 1).toString('base64'),
      },
    }, dead);
    assert.equal(realRelay.stats().activeSessions, 0);

    // 3. Socket that throws synchronously on 101 write cleans up with zero session leak.
    const boom = new EventEmitter();
    boom.destroyed = false;
    boom.writable = true;
    boom.write = () => { throw new Error('EPIPE'); };
    boom.setNoDelay = () => {};
    boom.destroy = () => { boom.destroyed = true; };
    realServer.emit('upgrade', {
      url: '/udp',
      socket: { remoteAddress: '127.0.0.1' },
      headers: {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': Buffer.alloc(16, 2).toString('base64'),
      },
    }, boom);
    assert.equal(realRelay.stats().activeSessions, 0);
    assert.equal(boom.destroyed, true);
  } finally {
    await new Promise(r => realServer.close(r));
  }
});

// ---------------------------------------------------------------------------
// 4. lib/native-coverage.js — overflow-safe member bounds & missing row/bytes
// ---------------------------------------------------------------------------
test('F5-554: nativeCoverage rejects invalid loose bytes and missing archive rows cleanly', () => {
  const cov = nativeCoverage(['texture/test.dds']);
  const fileObj = { length: 100 };
  cov.start({
    edition: 'hd',
    files: [{ name: 'pack.tre', id: 'f1' }],
    lookup: new Map([['f1', fileObj]]),
    manifest: JSON.stringify({ loose: [{ name: 'texture/test.dds', id: 'f1', bytes: -1 }] }),
  }, [{ name: 'pack.tre', role: 'hd', priority: null, head: 0 }]);
  assert.equal(cov.report(), 'Coverage unavailable: incomplete or changed archive index');

  const cov2 = nativeCoverage(['texture/test.dds']);
  cov2.start({
    edition: 'hd',
    files: [{ name: 'missing.tre', id: 'f1' }],
    lookup: new Map([['f1', fileObj]]),
    manifest: JSON.stringify({ loose: [] }),
  }, []);
  assert.equal(cov2.report(), 'Coverage unavailable: incomplete or changed archive index');
});

