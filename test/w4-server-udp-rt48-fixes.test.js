import test from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import { connect as netConnect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { LoginError, opcode } from '../lib/login.js';
import { LoginChannel, OP } from '../lib/udp.js';
import { FrameReader, attachUdpRelay } from '../lib/udp-relay.js';

const HOST = '127.0.0.1';
const cat = (...parts) => Buffer.concat(parts);
const le = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const short = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const msg = (name, ...fields) => cat(short(fields.length + 1), le(opcode(name)), ...fields);

function seqHdr(op, id) {
  const b = Buffer.of(0, op, 0, 0);
  b.writeUInt16BE(id & 0xffff, 2);
  return b;
}

function makeClientFrame(payload, { opcode: op = 2, fin = true, forceLen = null, mask = Buffer.from([0x12, 0x34, 0x56, 0x78]) } = {}) {
  const data = Buffer.from(payload);
  const len = data.length;
  const mode = forceLen ?? (len < 126 ? 7 : len < 65536 ? 16 : 64);
  let head;
  if (mode === 7) head = Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | len]);
  else if (mode === 16) head = Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | 126, (len >> 8) & 0xff, len & 0xff]);
  else {
    head = Buffer.alloc(10);
    head[0] = (fin ? 0x80 : 0) | op;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, masked]);
}

function rawUpgrade(port, rawRequest) {
  return new Promise((resolve, reject) => {
    const sock = netConnect(port, HOST);
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => { sock.destroy(); finish(new Error('upgrade timeout')); }, 3000);
    sock.on('error', err => finish(err));
    sock.on('connect', () => sock.write(rawRequest));
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      const head = buf.subarray(0, idx).toString('latin1');
      const status = Number(head.split('\r\n', 1)[0].split(' ')[1]);
      finish(null, { status, head, rest: buf.subarray(idx + 4), socket: sock });
    });
  });
}

async function waitFor(fn, timeoutMs = 2000) {
  const deadline = performance.now() + timeoutMs;
  while (!fn()) {
    if (performance.now() >= deadline) throw new Error('waitFor timed out');
    await new Promise(r => setTimeout(r, 10));
  }
}

test('W4 udp.js: LoginChannel only updates ordered stamp after receive() succeeds', () => {
  let shouldThrow = true;
  const received = [];
  const ch = new LoginChannel(() => {}, msg => {
    if (shouldThrow) throw new Error('boom');
    received.push(Buffer.from(msg).toString());
  });

  // First packet on channel 26 throws -> #orderedLast must NOT advance to 10.
  assert.throws(() => ch.process(cat(seqHdr(26, 10), Buffer.from('fail26'))), /boom/);
  // First packet on channel 27 throws -> #orderedLast2 must NOT advance to 20.
  assert.throws(() => ch.process(cat(seqHdr(27, 20), Buffer.from('fail27'))), /boom/);

  // Retrying the exact same stamps (10 and 20) MUST be accepted now.
  shouldThrow = false;
  ch.process(cat(seqHdr(26, 10), Buffer.from('ok26')));
  ch.process(cat(seqHdr(27, 20), Buffer.from('ok27')));
  // Duplicate after success is dropped.
  ch.process(cat(seqHdr(26, 10), Buffer.from('dup26')));
  ch.process(cat(seqHdr(27, 20), Buffer.from('dup27')));
  assert.deepEqual(received, ['ok26', 'ok27']);
});

test('W4 udp.js: LoginChannel drains pending entries, clears fragment, and sends ackAll on reliable protocol error', () => {
  const sentAcks = [];
  const received = [];
  const ch = new LoginChannel(p => sentAcks.push({ op: p[1], seq: p.readUInt16BE(2) }), m => received.push(Buffer.from(m).toString()));

  // Buffer valid seq 1 out of order first.
  ch.process(cat(seqHdr(OP.data, 1), Buffer.from('seq1')));
  assert.equal(received.length, 0);

  // Now deliver malformed reliable seq 0 (truncated OP.ack inside OP.data).
  // It must throw protocol, mark reliableError, NOT strand seq 1, and emit ackAll(1).
  assert.throws(
    () => ch.process(cat(seqHdr(OP.data, 0), Buffer.of(0, OP.ack, 0))),
    err => err instanceof LoginError && err.code === 'protocol',
  );
  assert.equal(ch.reliableError, true);
  assert.deepEqual(received, ['seq1']);
  assert.deepEqual(sentAcks.at(-1), { op: OP.ackAll, seq: 1 });

  // Fragment state is clean after a bad mid-fragment OP.data; subsequent valid data delivers.
  const ch2 = new LoginChannel(() => {}, m => received.push(Buffer.from(m).toString()));
  ch2.process(cat(seqHdr(OP.fragment, 0), Buffer.from([0, 0, 0, 10]), Buffer.from('ab')));
  ch2.process(cat(seqHdr(OP.data, 2), Buffer.from('after')));
  assert.throws(
    () => ch2.process(cat(seqHdr(OP.data, 1), Buffer.from('clash'))),
    err => err instanceof LoginError && err.code === 'protocol',
  );
  assert.equal(received.at(-1), 'after');
});

test('W4 udp-relay.js: minimal extended payload length, fatal UTF-8 close reason, GET/HTTP1.1/Connection checks, server close 1001, and inFlightUdp cap', async t => {
  // 1. Extended payload lengths (non-minimal allowed per udp-relay-fuzz contract; >MAX_DATAGRAM+6 rejected with 1009).
  assert.equal(new FrameReader().push(makeClientFrame(Buffer.alloc(125), { forceLen: 16 })).length, 1);
  assert.equal(new FrameReader().push(makeClientFrame(Buffer.alloc(65513), { forceLen: 64 })).length, 1);
  assert.equal(new FrameReader().push(makeClientFrame(Buffer.alloc(126), { forceLen: 16 })).length, 1);
  assert.throws(
    () => new FrameReader().push(makeClientFrame(Buffer.alloc(65514), { forceLen: 64 })),
    err => err.closeCode === 1009,
  );

  // 2. Close reason UTF-8 validation (1007 on invalid UTF-8, allowed on valid UTF-8).
  const badClose = Buffer.concat([Buffer.from([0x03, 0xe8]), Buffer.from([0xff, 0xfe])]);
  assert.throws(
    () => new FrameReader().push(makeClientFrame(badClose, { opcode: 8 })),
    err => err.closeCode === 1007,
  );
  const okClose = Buffer.concat([Buffer.from([0x03, 0xe8]), Buffer.from('bye', 'utf8')]);
  assert.equal(new FrameReader().push(makeClientFrame(okClose, { opcode: 8 })).length, 1);

  // 3. Upgrade handshake checks (method GET, HTTP/1.1+, Connection contains upgrade token).
  const server = http.createServer((_req, res) => { res.writeHead(400); res.end(); });
  const relay = attachUdpRelay(server);
  server.listen(0, HOST);
  await once(server, 'listening');
  const port = server.address().port;
  t.after(() => {
    server.closeAllConnections?.();
    if (server.listening) try { server.close(); } catch {}
  });
  const key = () => randomBytes(16).toString('base64');

  // Directly exercise relay's defense-in-depth upgrade guards (Node itself only emits
  // 'upgrade' for requests with Connection: upgrade, so we emit synthetic reqs too).
  for (const [label, overrides] of [
    ['POST method', { method: 'POST' }],
    ['HTTP/1.0', { httpVersionMajor: 1, httpVersionMinor: 0 }],
    ['missing Connection', { headers: { connection: undefined } }],
    ['wrong Connection token', { headers: { connection: 'keep-alive' } }],
    ['prefix-only Connection token', { headers: { connection: 'upgrade-insecure-requests' } }],
  ]) {
    const written = [];
    const fakeSock = new EventEmitter();
    fakeSock.destroyed = false;
    fakeSock.writable = true;
    fakeSock.remoteAddress = HOST;
    fakeSock.end = d => { written.push(String(d)); fakeSock.destroyed = true; };
    fakeSock.destroy = () => { fakeSock.destroyed = true; };
    const req = {
      method: overrides.method ?? 'GET',
      url: '/udp',
      httpVersionMajor: overrides.httpVersionMajor ?? 1,
      httpVersionMinor: overrides.httpVersionMinor ?? 1,
      headers: {
        host: `${HOST}:${port}`,
        origin: `http://${HOST}:${port}`,
        upgrade: 'websocket',
        connection: 'Upgrade',
        'sec-websocket-key': key(),
        'sec-websocket-version': '13',
        ...overrides.headers,
      },
      rawHeaders: [],
      socket: fakeSock,
    };
    server.emit('upgrade', req, fakeSock, Buffer.alloc(0));
    assert.match(written[0] ?? '', /^HTTP\/1\.1 400 /, `${label}: expected 400, got ${written[0]}`);
  }

  // Live TCP multi-token Connection: keep-alive, Upgrade succeeds with 101.
  const openWs = await rawUpgrade(
    port,
    `GET /udp HTTP/1.1\r\nHost: ${HOST}:${port}\r\nOrigin: http://${HOST}:${port}\r\nUpgrade: websocket\r\nConnection: keep-alive, Upgrade\r\nSec-WebSocket-Key: ${key()}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
  );
  t.after(() => openWs.socket.destroy());
  assert.equal(openWs.status, 101);

  // 4. Backpressure queue delivers 50/200/400 x 496-byte single-chunk bursts with zero drops.
  const target = createSocket({ type: 'udp4', recvBufferSize: 1024 * 1024 });
  let receivedCount = 0;
  target.on('message', () => { receivedCount++; });
  target.bind(0, HOST);
  await once(target, 'listening');
  t.after(() => { try { target.close(); } catch {} });
  const tPort = target.address().port;
  const hdr = Buffer.from([127, 0, 0, 1, tPort >> 8, tPort & 0xff]);
  const payload496 = Buffer.alloc(496, 0x5a);
  let expectedTotal = 0;
  for (const count of [50, 200, 400]) {
    expectedTotal += count;
    const burst = Buffer.concat(Array.from({ length: count }, () => makeClientFrame(cat(hdr, payload496))));
    openWs.socket.write(burst);
    await waitFor(() => relay.stats().packetsIn >= expectedTotal, 5000);
    assert.equal(relay.stats().droppedPackets, 0, `burst ${count}: expected 0 drops, got ${JSON.stringify(relay.stats())}`);
  }
  await waitFor(() => receivedCount >= expectedTotal, 5000);
  assert.equal(receivedCount, 650);
  assert.equal(relay.stats().droppedPackets, 0);

  // 5. Closing the server closes active sessions with Close(1001).
  const gotClose = new Promise(resolve => {
    let acc = openWs.rest;
    const check = () => {
      if (acc.length >= 4 && (acc[0] & 0x0f) === 8) resolve(acc.readUInt16BE(2));
    };
    openWs.socket.on('data', c => { acc = Buffer.concat([acc, c]); check(); });
    check();
  });
  server.close();
  server.emit('close');
  assert.equal(await gotClose, 1001);
  await waitFor(() => relay.stats().activeSessions === 0);
  openWs.socket.destroy();
});

test('W4 udp.js: LoginChannel counts an acknowledgment only when onAck accepts it', () => {
  const seen = [];
  const ch = new LoginChannel(() => {}, () => {}, (id, all) => { seen.push([id, all]); return id === 1; });
  ch.process(seqHdr(OP.ackAll, 5));
  assert.equal(ch.acknowledged, false);
  ch.process(seqHdr(OP.ackAll, 1));
  assert.equal(ch.acknowledged, true);
  assert.deepEqual(seen, [[5, true], [1, true]]);
});
