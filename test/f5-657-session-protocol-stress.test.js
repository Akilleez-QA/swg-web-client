import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { crc32 } from 'node:zlib';
import { gateway } from '../server.js';
import { LoginError, opcode } from '../lib/login.js';
import { LoginChannel, OP, confirmation, encode } from '../lib/udp.js';
import { FrameReader, attachUdpRelay, encodeFrame } from '../lib/udp-relay.js';

const MAX_FRAME_BYTES = 65507 + 6;
const WS_KEY = Buffer.alloc(16, 0x42).toString('base64');

const seqHdr = (op, id) => {
  const b = Buffer.of(0, op, 0, 0);
  b.writeUInt16BE(id & 0xffff, 2);
  return b;
};

function makeLoginConfirm(code, seed = 0x10203040, crcBytes = 2, compressed = false, mtu = 496) {
  const p = Buffer.alloc(17);
  p.writeUInt16BE(OP.confirm, 0);
  p.writeUInt32BE(code >>> 0, 2);
  p.writeUInt32BE(seed >>> 0, 6);
  p[10] = crcBytes;
  p.writeUInt16BE(compressed ? 0x0104 : 0, 11);
  p.writeUInt32BE(mtu, 13);
  return p;
}

function makeClientFrame(payload, { opcode: op = 2, fin = true, masked = true, mask = Buffer.from([0x13, 0x57, 0x9b, 0xdf]) } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const maskBit = masked ? 0x80 : 0;
  const len = data.length;
  const head = len < 126
    ? Buffer.from([(fin ? 0x80 : 0) | op, maskBit | len])
    : Buffer.from([(fin ? 0x80 : 0) | op, maskBit | 126, len >> 8, len & 0xff]);
  if (!masked) return Buffer.concat([head, data]);
  const body = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) body[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, body]);
}

function addrHeader(ip, port) {
  const head = Buffer.alloc(6);
  ip.split('.').forEach((n, i) => { head[i] = Number(n); });
  head.writeUInt16BE(port, 4);
  return head;
}

function makeSyntheticReqRes({ method = 'POST', url = '/api/check', headers = {}, remoteAddress = '127.0.0.1', body = '' } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = { ...headers };
  req.rawHeaders = Object.entries(req.headers).flatMap(([k, v]) => [k, String(v)]);
  req.socket = remoteAddress === null ? null : { remoteAddress };
  req.complete = true;
  req[Symbol.asyncIterator] = async function* () {
    if (body) yield Buffer.from(body);
  };

  const resHeaders = new Map();
  let statusCode = null;
  let bodyOut = Buffer.alloc(0);
  const res = new EventEmitter();
  res.destroyed = false;
  res.headersSent = false;
  res.writableEnded = false;
  res.writableLength = 0;
  res.setHeader = (k, v) => { resHeaders.set(k.toLowerCase(), v); };
  res.getHeader = k => resHeaders.get(k.toLowerCase());
  res.writeHead = (code, hdrs = {}) => {
    statusCode = code;
    res.headersSent = true;
    for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
  };
  res.write = chunk => { bodyOut = Buffer.concat([bodyOut, Buffer.from(chunk)]); return true; };
  res.end = chunk => {
    if (chunk !== undefined) bodyOut = Buffer.concat([bodyOut, Buffer.from(chunk)]);
    res.writableEnded = true;
    res.emit('close');
  };
  res.destroy = () => {
    if (res.destroyed) return;
    res.destroyed = true;
    res.emit('close');
  };
  return {
    req,
    res,
    result: () => ({ statusCode, headers: resHeaders, body: bodyOut.toString('utf8') }),
  };
}

function waitFor(fn, { timeoutMs = 2000, intervalMs = 10, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = () => {
      if (fn()) return resolve();
      if (Date.now() >= deadline) return reject(new Error(`Timed out waiting for ${label}`));
      setTimeout(check, intervalMs);
    };
    check();
  });
}

async function openRawWs(port) {
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => {});
  let closed = false;
  const closePromise = new Promise(resolve => {
    socket.once('close', () => { closed = true; resolve(); });
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });

  let headerBuf = Buffer.alloc(0);
  let restBuf = Buffer.alloc(0);
  const frameWaiters = [];
  const checkFrames = () => {
    while (frameWaiters.length > 0 && restBuf.length >= 2) {
      const opcode = restBuf[0] & 0x0f;
      let len = restBuf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (restBuf.length < 4) return;
        len = restBuf.readUInt16BE(2);
        off = 4;
      }
      if (restBuf.length < off + len) return;
      const data = Buffer.from(restBuf.subarray(off, off + len));
      restBuf = restBuf.subarray(off + len);
      frameWaiters.shift().resolve({ opcode, data });
    }
  };

  await new Promise((resolve, reject) => {
    const onData = chunk => {
      headerBuf = Buffer.concat([headerBuf, chunk]);
      const idx = headerBuf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      socket.off('data', onData);
      const head = headerBuf.subarray(0, idx).toString('latin1');
      if (!head.startsWith('HTTP/1.1 101 ')) return reject(new Error(`Unexpected status: ${head.split('\r\n')[0]}`));
      restBuf = headerBuf.subarray(idx + 4);
      socket.on('data', more => {
        restBuf = Buffer.concat([restBuf, more]);
        checkFrames();
      });
      resolve();
    };
    socket.on('data', onData);
    socket.write([
      'GET /udp HTTP/1.1',
      `Host: 127.0.0.1:${port}`,
      `Origin: http://127.0.0.1:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${WS_KEY}`,
      'Sec-WebSocket-Version: 13',
      '',
      '',
    ].join('\r\n'));
  });

  return {
    socket,
    isClosed: () => closed,
    waitClose: (timeoutMs = 1500) => Promise.race([
      closePromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('WS close timeout')), timeoutMs).unref()),
    ]),
    nextFrame: (timeoutMs = 1500) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS frame timeout')), timeoutMs);
      timer.unref();
      frameWaiters.push({ resolve: f => { clearTimeout(timer); resolve(f); } });
      checkFrames();
    }),
  };
}

function makeFakeGame() {
  return {
    async status() { return { ready: true }; },
    close() {},
  };
}

test('server.js rejects non-digit Content-Length, null req.socket, non-string Content-Type, and password fields without leaking secrets', async t => {
  const server = gateway({ host: '', port: '' }, makeFakeGame());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const local = `127.0.0.1:${port}`;
  const [handler] = server.listeners('request');

  // Non-digit Content-Length values must fail closed with 400 + Connection: close.
  for (const badCl of ['', '   ', '+10', '0x10', '1e2', '5, 5', '-1']) {
    const { req, res, result } = makeSyntheticReqRes({
      headers: {
        host: local,
        origin: `http://${local}`,
        'content-type': 'application/json',
        'content-length': badCl,
      },
      body: '{}',
    });
    await handler(req, res);
    const out = result();
    assert.equal(out.statusCode, 400, `Content-Length ${JSON.stringify(badCl)} must return 400`);
    assert.equal(out.getHeader?.('connection') ?? out.headers.get('connection'), 'close');
    assert.deepEqual(JSON.parse(out.body), { error: 'invalid' });
  }

  // Missing/null req.socket returns 403 origin rather than throwing TypeError.
  {
    const { req, res, result } = makeSyntheticReqRes({
      remoteAddress: null,
      headers: { host: local },
    });
    await handler(req, res);
    assert.equal(result().statusCode, 403);
  }

  // Non-string Content-Type returns 403 origin rather than throwing TypeError.
  {
    const { req, res, result } = makeSyntheticReqRes({
      headers: {
        host: local,
        origin: `http://${local}`,
        'content-type': ['application/json'],
      },
    });
    await handler(req, res);
    assert.equal(result().statusCode, 403);
  }

  // Account details on /api/check must be rejected without echoing it back.
  const secretValue = 'DO_NOT_ECHO_EXAMPLE_VALUE';
  const checkRes = await fetch(`http://${local}/api/check`, {
    method: 'POST',
    headers: {
      Origin: `http://${local}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      target: { host: '127.0.0.1', port: 1 },
      username: 'pilot',
      password: secretValue,
    }),
  });
  assert.equal(checkRes.status, 400);
  const text = await checkRes.text();
  assert.equal(text.includes(secretValue), false);
  assert.deepEqual(JSON.parse(text), { error: 'invalid' });
});

test('lib/udp.js encode validates byte inputs, LoginChannel handles cumulative ackAll and suppresses bogus ackAll(0xffff)', () => {
  const session = confirmation(makeLoginConfirm(0x55667788, 0x01020304, 2, false, 496), 0x55667788);
  for (const bad of [null, undefined, 'str', 42, {}, []]) {
    assert.throws(() => encode(bad, session), err => err instanceof LoginError && err.code === 'protocol');
  }

  // Cumulative ackAll(1) must mark channel.acknowledged = true.
  const ch1 = new LoginChannel(() => {}, () => {});
  ch1.process(seqHdr(OP.ackAll, 1));
  assert.equal(ch1.acknowledged, true);

  // Wrapped ackAll(0xffff) must NOT mark sequence 0 acknowledged.
  const ch2 = new LoginChannel(() => {}, () => {});
  ch2.process(seqHdr(OP.ackAll, 0xffff));
  assert.equal(ch2.acknowledged, false);

  // Exact ack(0) marks acknowledged = true.
  ch2.process(seqHdr(OP.ack, 0));
  assert.equal(ch2.acknowledged, true);

  // Old/spoofed packet (seq 65535) arriving before seq 0 must NOT emit bogus ackAll(0xffff).
  const sent = [];
  const recv = [];
  const ch3 = new LoginChannel(p => sent.push(p), m => recv.push(m));
  ch3.process(Buffer.concat([seqHdr(OP.data, 0xffff), Buffer.of(1, 2, 3)]));
  assert.equal(sent.length, 0);
  assert.equal(recv.length, 0);

  // After valid seq 0, duplicate seq 0 emits ackAll(0).
  ch3.process(Buffer.concat([seqHdr(OP.data, 0), Buffer.of(1, 9)]));
  assert.equal(recv.length, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].readUInt16BE(0), OP.ackAll);
  assert.equal(sent[0].readUInt16BE(2), 0);

  ch3.process(Buffer.concat([seqHdr(OP.data, 0), Buffer.of(1, 9)]));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].readUInt16BE(0), OP.ackAll);
  assert.equal(sent[1].readUInt16BE(2), 0);
});

test('lib/udp-relay.js FrameReader fails fast on oversized 16-bit lengths and rejects malformed headers', () => {
  // Complete malformed 2-byte headers (7-bit length) throw 1002 immediately.
  const fastFail = [
    Buffer.from([0x82, 0x00]), // unmasked 7-bit length
    Buffer.from([0xc2, 0x80]), // RSV1 set
    Buffer.from([0x83, 0x80]), // reserved opcode 3
    Buffer.from([0x09, 0x80]), // fragmented ping
  ];
  for (const hdr of fastFail) {
    const reader = new FrameReader();
    assert.throws(() => reader.push(hdr), err => err.closeCode === 1002, `hdr ${hdr.toString('hex')}`);
  }
  // Ping with 16-bit extended length (4-byte header) throws 1002 control error.
  assert.throws(() => new FrameReader().push(Buffer.from([0x89, 0xfe, 0x00, 0x7e])), err => err.closeCode === 1002);

  // 16-bit length > MAX_DATAGRAM + 6 must fail immediately with 1009 on the 4-byte header alone.
  const over16 = Buffer.from([0x82, 0xfe, ((MAX_FRAME_BYTES + 1) >> 8) & 0xff, (MAX_FRAME_BYTES + 1) & 0xff]);
  const rOver = new FrameReader();
  assert.throws(() => rOver.push(over16), err => err.closeCode === 1009);

  // Exact MAX_FRAME_BYTES 16-bit header waits cleanly for payload bytes instead of throwing.
  const exact16 = Buffer.from([0x82, 0xfe, (MAX_FRAME_BYTES >> 8) & 0xff, MAX_FRAME_BYTES & 0xff]);
  const rExact = new FrameReader();
  assert.deepEqual(rExact.push(exact16), []);
});

test('lib/udp-relay.js preserves minimal fakeSocket contract and handles throwing end() / non-string Upgrade', () => {
  const fakeServer = new EventEmitter();
  fakeServer.address = () => ({ port: 54321 });
  const relay = attachUdpRelay(fakeServer);
  const local = '127.0.0.1:54321';

  // Minimal fakeSocket without writable or once.
  let written = '';
  const minimal = {
    end(chunk) { written += String(chunk); },
    on() {},
    destroy() {},
  };
  fakeServer.emit('upgrade', {
    url: '/udp',
    socket: { remoteAddress: '198.51.100.1' },
    headers: { host: local, origin: `http://${local}` },
  }, minimal);
  assert.match(written, /^HTTP\/1\.1 403 /);

  // writable === false destroys without calling end().
  let ended = false;
  let destroyed = false;
  const unwritable = {
    writable: false,
    on() {},
    end() { ended = true; },
    destroy() { destroyed = true; },
  };
  fakeServer.emit('upgrade', {
    url: '/udp',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: local, origin: `http://${local}` },
  }, unwritable);
  assert.equal(ended, false);
  assert.equal(destroyed, true);

  // Throwing socket.end() in reject() must not escape or leak.
  let throwDestroyed = false;
  const throwingEnd = {
    on() {},
    end() { throw new Error('EPIPE'); },
    destroy() { throwDestroyed = true; },
  };
  assert.doesNotThrow(() => fakeServer.emit('upgrade', {
    url: '/udp',
    socket: null,
    headers: { host: local, origin: `http://${local}` },
  }, throwingEnd));
  assert.equal(throwDestroyed, true);

  // Non-string Upgrade header and missing headers object return 400 cleanly.
  let badUpgradeWritten = '';
  const badUpgradeSock = {
    on() {},
    end(chunk) { badUpgradeWritten += String(chunk); },
    destroy() {},
  };
  assert.doesNotThrow(() => fakeServer.emit('upgrade', {
    url: '/udp',
    socket: { remoteAddress: '127.0.0.1' },
    headers: {
      host: local,
      origin: `http://${local}`,
      upgrade: ['websocket'],
      'sec-websocket-version': '13',
      'sec-websocket-key': WS_KEY,
    },
  }, badUpgradeSock));
  assert.match(badUpgradeWritten, /^HTTP\/1\.1 400 /);

  // Socket that emits synchronous 'close' on end() during close(1002) must not leak activeSessions.
  const syncClose = new EventEmitter();
  syncClose.destroyed = false;
  syncClose.writable = true;
  syncClose.writableLength = 0;
  syncClose.write = () => true;
  syncClose.setNoDelay = () => {};
  syncClose.end = () => { syncClose.destroyed = true; syncClose.emit('close'); };
  syncClose.destroy = () => { syncClose.destroyed = true; };
  fakeServer.emit('upgrade', {
    method: 'GET',
    url: '/udp',
    httpVersionMajor: 1,
    httpVersionMinor: 1,
    socket: { remoteAddress: '127.0.0.1' },
    headers: {
      host: local,
      origin: `http://${local}`,
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': WS_KEY,
    },
  }, syncClose);
  assert.equal(relay.stats().activeSessions, 1);
  // Trigger unmasked frame error -> close(1002) -> synchronous close event.
  syncClose.emit('data', Buffer.from([0x82, 0x01, 0x00]));
  assert.equal(relay.stats().activeSessions, 0);
  assert.equal(syncClose.destroyed, true);

  // Socket whose writable flips false during 101 write cleans up with zero session leak.
  const flipUnwritable = new EventEmitter();
  flipUnwritable.destroyed = false;
  flipUnwritable.writable = true;
  flipUnwritable.write = () => { flipUnwritable.writable = false; return true; };
  flipUnwritable.setNoDelay = () => {};
  flipUnwritable.destroy = () => { flipUnwritable.destroyed = true; };
  fakeServer.emit('upgrade', {
    method: 'GET',
    url: '/udp',
    httpVersionMajor: 1,
    httpVersionMinor: 1,
    socket: { remoteAddress: '127.0.0.1' },
    headers: {
      host: local,
      origin: `http://${local}`,
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': WS_KEY,
    },
  }, flipUnwritable);
  assert.equal(relay.stats().activeSessions, 0);
  assert.equal(flipUnwritable.destroyed, true);
});

test('concurrent 32-session WS/UDP stress mixes echoes, malformed frames, ping/pong, bare FIN, and RST with zero leaks', async t => {
  const echo = createSocket('udp4');
  await new Promise(resolve => echo.bind(0, '127.0.0.1', resolve));
  const echoPort = echo.address().port;
  echo.on('message', (msg, rinfo) => echo.send(msg, rinfo.port, rinfo.address));

  const server = createServer();
  const relay = attachUdpRelay(server);
  const sockets = new Set();
  server.on('upgrade', (_req, sock) => {
    sockets.add(sock);
    sock.once('close', () => sockets.delete(sock));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const uncaught = [];
  const unhandled = [];
  const onUncaught = err => uncaught.push(err);
  const onUnhandled = err => unhandled.push(err);
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onUnhandled);

  t.after(async () => {
    process.off('uncaughtException', onUncaught);
    process.off('unhandledRejection', onUnhandled);
    for (const s of sockets) if (!s.destroyed) s.destroy();
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => { try { echo.close(resolve); } catch { resolve(); } });
  });

  const tasks = Array.from({ length: 32 }, async (_, idx) => {
    const ws = await openRawWs(port);
    try {
      const mode = idx % 4;
      if (mode === 0) {
        const payload = Buffer.from(`echo-${idx}`);
        ws.socket.write(makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', echoPort), payload])));
        const reply = await ws.nextFrame();
        assert.deepEqual(reply.data.subarray(6), payload);
        ws.socket.write(makeClientFrame(Buffer.from('ping'), { opcode: 9 }));
        const pong = await ws.nextFrame();
        assert.equal(pong.opcode, 10);
        ws.socket.write(makeClientFrame(Buffer.from([0x03, 0xe8]), { opcode: 8 }));
        await ws.waitClose();
      } else if (mode === 1) {
        // Oversized 16-bit header fails fast with 1009.
        ws.socket.write(Buffer.from([0x82, 0xfe, 0xff, 0xff]));
        const closeFrame = await ws.nextFrame();
        assert.equal(closeFrame.opcode, 8);
        assert.equal(closeFrame.data.readUInt16BE(0), 1009);
        await ws.waitClose();
      } else if (mode === 2) {
        // Bare TCP FIN after partial frame.
        ws.socket.write(Buffer.from([0x82, 0x84, 0x01]));
        ws.socket.end();
        await ws.waitClose();
      } else {
        // Immediate RST.
        ws.socket.resetAndDestroy();
        await ws.waitClose();
      }
    } finally {
      if (!ws.isClosed()) ws.socket.destroy();
    }
  });

  await Promise.all(tasks);
  await waitFor(() => relay.stats().activeSessions === 0, { label: 'activeSessions === 0' });
  assert.equal(relay.stats().activeSessions, 0);
  assert.equal(relay.stats().packetsIn, 8);
  assert.equal(relay.stats().packetsOut, 8);
  assert.deepEqual(uncaught, []);
  assert.deepEqual(unhandled, []);
  // Suppress unused import lint warning for crc32 / encodeFrame while verifying encodeFrame boundary.
  assert.equal(encodeFrame(Buffer.alloc(0)).length, 2);
  assert.equal(typeof crc32, 'function');
});
