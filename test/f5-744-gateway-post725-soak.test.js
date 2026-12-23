// F5-744: Adversarial live-loopback HTTP/WS/UDP gateway soak post-Batch AY (F5-725).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { EventEmitter, once } from 'node:events';
import { readdirSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { connect as netConnect } from 'node:net';
import { gateway } from '../server.js';
import { LoginError, opcode } from '../lib/login.js';
import { FrameReader, attachUdpRelay, encodeFrame, relayAllowed } from '../lib/udp-relay.js';

const WS_KEY = Buffer.alloc(16, 0x37).toString('base64');
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WS_ACCEPT = createHash('sha1').update(WS_KEY + WS_GUID).digest('base64');
const MASK_A = Buffer.from([0x12, 0x34, 0x56, 0x78]);
const MAX_DATAGRAM = 65507;


function tryFdCount() {
  try {
    return readdirSync('/proc/self/fd').length;
  } catch {
    return null;
  }
}

function makeGameStub(stateRef, { onStatus } = {}) {
  return {
    status: async () => (onStatus ? onStatus() : stateRef),
  };
}

async function startGateway(t, { defaults = { host: '127.0.0.1', port: 41002 }, game, options = {} } = {}) {
  const server = gateway(defaults, game, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  const port = server.address().port;
  return { server, port, origin: `http://127.0.0.1:${port}` };
}

function makeClientFrame(payload, { opcode: op = 2, fin = true, rsv = 0, masked = true, mask = MASK_A } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const first = (fin ? 0x80 : 0) | ((rsv & 0x07) << 4) | (op & 0x0f);
  const mb = masked ? 0x80 : 0;
  let head;
  if (data.length < 126) {
    head = Buffer.from([first, mb | data.length]);
  } else if (data.length < 65536) {
    head = Buffer.alloc(4);
    head[0] = first;
    head[1] = mb | 126;
    head.writeUInt16BE(data.length, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = first;
    head[1] = mb | 127;
    head.writeBigUInt64BE(BigInt(data.length), 2);
  }
  if (!masked) return Buffer.concat([head, data]);
  const out = Buffer.from(data);
  for (let i = 0; i < out.length; i++) out[i] ^= mask[i & 3];
  return Buffer.concat([head, mask, out]);
}

function parseServerFrame(buf) {
  if (buf.length < 2) return null;
  const op = buf[0] & 0x0f;
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    off = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    off = 10;
  }
  if (buf.length < off + len) return null;
  return { opcode: op, payload: buf.subarray(off, off + len), total: off + len };
}

function splitHttpResponse(raw) {
  const idx = raw.indexOf('\r\n\r\n');
  if (idx === -1) return { statusLine: '', status: 0, headers: {}, body: raw };
  const head = raw.slice(0, idx).split('\r\n');
  const statusLine = head[0];
  const status = Number(statusLine.split(' ')[1] || 0);
  const headers = {};
  for (const line of head.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }
  }
  return { statusLine, status, headers, body: raw.slice(idx + 4) };
}

function rawHttpRequest(port, rawBytes) {
  return new Promise((resolve, reject) => {
    const socket = netConnect(port, '127.0.0.1');
    const chunks = [];
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(Buffer.concat(chunks).toString('latin1'));
    };
    socket.on('connect', () => socket.write(rawBytes));
    socket.on('data', (c) => chunks.push(c));
    socket.on('end', () => finish());
    socket.on('error', (err) => {
      if (chunks.length > 0) finish();
      else finish(err);
    });
    socket.setTimeout(3000, () => finish(new Error('rawHttpRequest timeout')));
  });
}

function httpCall(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: { Host: `127.0.0.1:${port}`, ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function openWsUpgrade(port, path = '/udp', extraHeaders = {}, rawLines = [], pipelined = null) {
  return new Promise((resolve, reject) => {
    const socket = netConnect(port, '127.0.0.1');
    const hdrs = {
      Host: `127.0.0.1:${port}`,
      Origin: `http://127.0.0.1:${port}`,
      Upgrade: 'websocket',
      Connection: 'Upgrade',
      'Sec-WebSocket-Key': WS_KEY,
      'Sec-WebSocket-Version': '13',
      ...extraHeaders,
    };
    let buf = Buffer.alloc(0);
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    socket.on('connect', () => {
      const lines = [`GET ${path} HTTP/1.1`];
      for (const [k, v] of Object.entries(hdrs)) {
        if (v !== undefined) lines.push(`${k}: ${v}`);
      }
      lines.push(...rawLines);
      const head = Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'latin1');
      socket.write(pipelined ? Buffer.concat([head, pipelined]) : head);
    });
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const sep = buf.indexOf('\r\n\r\n');
      if (sep !== -1) {
        const parsed = splitHttpResponse(buf.subarray(0, sep + 4).toString('latin1'));
        done({ ...parsed, socket, rest: buf.subarray(sep + 4) });
      }
    });
    socket.on('end', () => {
      if (!settled) done({ ...splitHttpResponse(buf.toString('latin1')), socket, rest: Buffer.alloc(0) });
    });
    socket.on('error', (err) => {
      if (!settled) reject(err);
    });
    socket.setTimeout(3000, () => {
      if (!settled) {
        socket.destroy();
        reject(new Error('openWsUpgrade timeout'));
      }
    });
  });
}

function waitForServerFrame(ws, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    let acc = ws.rest;
    ws.rest = Buffer.alloc(0);
    let settled = false;
    const finish = (err, frame) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.socket.off('data', onData);
      ws.socket.off('error', onErr);
      ws.socket.off('end', onEnd);
      if (err) reject(err);
      else resolve(frame);
    };
    const check = () => {
      const parsed = parseServerFrame(acc);
      if (parsed) {
        ws.rest = acc.subarray(parsed.total);
        finish(null, parsed);
      }
    };
    const onData = (c) => { acc = Buffer.concat([acc, c]); check(); };
    const onErr = (err) => finish(err);
    const onEnd = () => finish(new Error('WS ended before frame'));
    const timer = setTimeout(() => finish(new Error('WS frame timeout')), timeoutMs);
    ws.socket.on('data', onData);
    ws.socket.on('error', onErr);
    ws.socket.on('end', onEnd);
    check();
  });
}

function makeFakeSocket() {
  const written = [];
  const sock = new EventEmitter();
  sock.destroyed = false;
  sock.writable = true;
  sock.remoteAddress = '127.0.0.1';
  sock.end = (data) => { written.push(data); sock.destroyed = true; };
  sock.destroy = () => { sock.destroyed = true; };
  sock.write = (data) => { written.push(data); };
  sock.setNoDelay = () => {};
  return { sock, written };
}

test('F5-744: F5-725 ERROR_STATUS Map, server.js address.port bounds, and Sec-Fetch-Site matrix', async (t) => {
  // 1. Prototype-key LoginError codes return 502 without leaking internals; known codes keep exact statuses.
  let nextCode = 'constructor';
  const game = makeGameStub(
    { ready: true, folder: '', edition: 'historical' },
    {
      onStatus: async () => {
        const err = new LoginError(typeof nextCode === 'symbol' ? 'invalid' : nextCode);
        err.code = nextCode;
        err.message = `CANARY_744_${String(nextCode)}`;
        throw err;
      },
    },
  );
  const { server, port, origin } = await startGateway(t, { game });
  const statusMatrix = [
    ['constructor', 502],
    ['toString', 502],
    ['valueOf', 502],
    ['hasOwnProperty', 502],
    ['__proto__', 502],
    ['toLocaleString', 502],
    ['isPrototypeOf', 502],
    ['nonexistent', 502],
    ['invalid', 400],
    ['offline', 504],
    ['internal', 500],
  ];
  for (const [code, expected] of statusMatrix) {
    nextCode = code;
    const res = await httpCall(port, {
      method: 'POST',
      path: '/api/game-files',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ action: 'status' }),
    });
    assert.equal(res.status, expected, `unexpected status for LoginError(${code})`);
    const text = res.body.toString('utf8');
    assert.equal(text.includes('CANARY_744_'), false);
    assert.deepEqual(JSON.parse(text), { error: code });
  }
  nextCode = Symbol('proto');
  const symRes = await httpCall(port, {
    method: 'POST',
    path: '/api/game-files',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
    body: JSON.stringify({ action: 'status' }),
  });
  assert.equal(symRes.status, 502);

  // 2. server.js destroys response when server.address().port is out of 1..65535 bounds.
  const badPortServer = gateway({ host: '127.0.0.1', port: 41002 }, makeGameStub({ ready: false, folder: '', edition: 'historical' }));
  for (const badPort of [0, -1, 65536, 1.5, NaN, Infinity, '41002', null]) {
    badPortServer.address = () => ({ port: badPort });
    let destroyed = false;
    let wroteHead = false;
    const req = Object.assign(new EventEmitter(), {
      url: '/api/target',
      method: 'GET',
      headers: { host: `127.0.0.1:${String(badPort)}` },
      rawHeaders: [],
      socket: { remoteAddress: '127.0.0.1' },
      complete: true,
    });
    const res = Object.assign(new EventEmitter(), {
      destroyed: false,
      headersSent: false,
      writableEnded: false,
      setHeader() {},
      writeHead() { wroteHead = true; this.headersSent = true; },
      end() { this.writableEnded = true; },
      destroy() { destroyed = true; this.destroyed = true; },
    });
    badPortServer.emit('request', req, res);
    await new Promise((r) => setImmediate(r));
    assert.equal(destroyed, true, `expected server.js to destroy response for port=${String(badPort)}`);
    assert.equal(wroteHead, false, `expected no headers written for port=${String(badPort)}`);
  }

  // 3. lib/udp-relay.js address.port bounds & Sec-Fetch-Site direct handler matrix.
  for (const badPort of [0, -1, 65536, 1.5, NaN, Infinity, '41002', null, undefined]) {
    const fakeServer = new EventEmitter();
    fakeServer.address = () => ({ port: badPort });
    const relay = attachUdpRelay(fakeServer);
    const { sock, written } = makeFakeSocket();
    fakeServer.emit('upgrade', { url: '/udp', headers: {}, rawHeaders: [], socket: sock }, sock);
    assert.match(written[0] ?? '', /^HTTP\/1\.1 400 /, `expected 400 for relay badPort=${String(badPort)}`);
    assert.equal(relay.stats().rejectedOrigins, 0);
  }
  const fakeNullServer = new EventEmitter();
  fakeNullServer.address = () => null;
  attachUdpRelay(fakeNullServer);
  {
    const { sock, written } = makeFakeSocket();
    fakeNullServer.emit('upgrade', { url: '/udp', headers: {}, rawHeaders: [], socket: sock }, sock);
    assert.match(written[0] ?? '', /^HTTP\/1\.1 400 /);
  }

  const fakeSiteServer = new EventEmitter();
  fakeSiteServer.address = () => ({ port: 41002 });
  const siteRelay = attachUdpRelay(fakeSiteServer);
  const badDirectSites = [
    'cross-site',
    'same-site',
    'none',
    'null',
    '',
    'SAME-ORIGIN',
    ' same-origin',
    'same-origin ',
    '\tsame-origin',
    'same origin',
    ['same-origin'],
    'same-origin, same-origin',
    'same-origin, cross-site',
  ];
  for (let i = 0; i < badDirectSites.length; i++) {
    const { sock, written } = makeFakeSocket();
    fakeSiteServer.emit('upgrade', {
      url: '/udp',
      headers: {
        host: '127.0.0.1:41002',
        origin: 'http://127.0.0.1:41002',
        'sec-fetch-site': badDirectSites[i],
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': WS_KEY,
      },
      rawHeaders: [],
      socket: sock,
    }, sock);
    assert.match(written[0] ?? '', /^HTTP\/1\.1 403 /, `expected 403 for direct Sec-Fetch-Site=${JSON.stringify(badDirectSites[i])}`);
    assert.equal(siteRelay.stats().rejectedOrigins, i + 1);
  }

  // 4. Live loopback /udp Sec-Fetch-Site matrix (absent, same-origin, OWS-trimmed, invalid, duplicate).
  for (const extra of [
    {},
    { 'Sec-Fetch-Site': 'same-origin' },
    { 'Sec-Fetch-Site': ' same-origin' },
    { 'Sec-Fetch-Site': 'same-origin ' },
    { 'Sec-Fetch-Site': '\tsame-origin' },
  ]) {
    const ws = await openWsUpgrade(port, '/udp', extra);
    assert.equal(ws.status, 101, `expected 101 for ${JSON.stringify(extra)}`);
    assert.equal(ws.headers['sec-websocket-accept'], WS_ACCEPT);
    ws.socket.destroy();
  }
  for (const [label, extra, raw] of [
    ['cross-site', { 'Sec-Fetch-Site': 'cross-site' }, []],
    ['same-site', { 'Sec-Fetch-Site': 'same-site' }, []],
    ['none', { 'Sec-Fetch-Site': 'none' }, []],
    ['empty', { 'Sec-Fetch-Site': '' }, []],
    ['uppercase', { 'Sec-Fetch-Site': 'SAME-ORIGIN' }, []],
    ['dup same-origin', {}, ['Sec-Fetch-Site: same-origin', 'Sec-Fetch-Site: same-origin']],
    ['dup mixed', {}, ['Sec-Fetch-Site: same-origin', 'Sec-Fetch-Site: cross-site']],
  ]) {
    const ws = await openWsUpgrade(port, '/udp', extra, raw);
    ws.socket.destroy();
    assert.equal(ws.status, 403, `expected 403 for live Sec-Fetch-Site ${label}`);
  }
  assert.ok(server.listening);
});

test('F5-744: udp-relay preserves F5-478 continuation contract and processes pipelined upgrade head frames', async (t) => {
  // Single unstarted continuation frame (opcode=0, fin=1) is rejected with 1002 per RFC 6455 §5.4 (RT-09-10).
  const rSingle = new FrameReader();
  assert.throws(
    () => rSingle.push(makeClientFrame(Buffer.from('ok'), { opcode: 0, fin: true })),
    (e) => e?.closeCode === 1002,
  );

  // Unstarted continuation (fin=0) is rejected immediately with 1002 per RFC 6455 §5.4 (RT-09-10).
  for (const _badOp of [1, 2]) {
    const r = new FrameReader();
    assert.throws(() => r.push(makeClientFrame(Buffer.from('hdr'), { opcode: 0, fin: false })), (e) => e?.closeCode === 1002);
  }

  // Pipelined valid Ping frame in upgrade head receives Pong instead of being silently dropped.
  const rawServer = createServer((_req, res) => { res.writeHead(404); res.end(); });
  const relay = attachUdpRelay(rawServer);
  rawServer.listen(0, '127.0.0.1');
  await once(rawServer, 'listening');
  t.after(() => {
    rawServer.closeAllConnections?.();
    rawServer.close();
  });
  const port = rawServer.address().port;

  const pingWs = await openWsUpgrade(port, '/udp', { 'Sec-Fetch-Site': 'same-origin' }, [], makeClientFrame(Buffer.from('headping'), { opcode: 9 }));
  assert.equal(pingWs.status, 101);
  const pong = await waitForServerFrame(pingWs);
  assert.equal(pong.opcode, 10);
  assert.deepEqual(pong.payload, Buffer.from('headping'));
  pingWs.socket.destroy();

  // Pipelined unmasked frame in upgrade head triggers 1002 Close frame immediately.
  const badWs = await openWsUpgrade(port, '/udp', { 'Sec-Fetch-Site': 'same-origin' }, [], makeClientFrame(Buffer.from('bad'), { opcode: 2, masked: false }));
  assert.equal(badWs.status, 101);
  const closeFrame = await waitForServerFrame(badWs);
  assert.equal(closeFrame.opcode, 8);
  assert.equal(closeFrame.payload.readUInt16BE(0), 1002);
  badWs.socket.destroy();

  // Pipelined unstarted continuation (fin=0) + live non-continuation frame triggers 1002.
  const smuggleWs = await openWsUpgrade(port, '/udp', { 'Sec-Fetch-Site': 'same-origin' }, [], Buffer.concat([
    makeClientFrame(Buffer.from([127, 0, 0, 1, 0x10, 0x00]), { opcode: 0, fin: false }),
    makeClientFrame(Buffer.from([0xaa, 0xbb]), { opcode: 2, fin: true }),
  ]));
  assert.equal(smuggleWs.status, 101);
  const smuggleClose = await waitForServerFrame(smuggleWs);
  assert.equal(smuggleClose.opcode, 8);
  assert.equal(smuggleClose.payload.readUInt16BE(0), 1002);
  smuggleWs.socket.destroy();

  await new Promise((r) => setTimeout(r, 80));
  assert.equal(relay.stats().activeSessions, 0);
});

test('F5-744: concurrent WS upgrade/disconnect storm keeps activeSessions, handles, and /proc/self/fd stable', async (t) => {
  const rawServer = createServer((_req, res) => { res.writeHead(404); res.end(); });
  const relay = attachUdpRelay(rawServer);
  rawServer.listen(0, '127.0.0.1');
  await once(rawServer, 'listening');
  t.after(() => {
    rawServer.closeAllConnections?.();
    rawServer.close();
  });
  const port = rawServer.address().port;

  const echo = createSocket('udp4');
  echo.on('message', (msg, rinfo) => echo.send(msg, rinfo.port, rinfo.address));
  echo.bind(0, '127.0.0.1');
  await once(echo, 'listening');
  t.after(() => echo.close());
  const echoPort = echo.address().port;

  const runWave = async (waveId) => {
    let expectedPackets = 0;
    let expectedBytes = 0;
    let expectedDrops = 0;
    let expectedRejected = 0;
    const jobs = [];
    for (let i = 0; i < 48; i++) {
      const mode = i % 8;
      jobs.push((async () => {
        if (mode === 7) {
          expectedRejected++;
          const ws = await openWsUpgrade(port, '/udp', { Origin: 'http://evil.invalid' });
          assert.equal(ws.status, 403);
          ws.socket.destroy();
          return;
        }
        if (mode === 6) {
          const dup = splitHttpResponse(await rawHttpRequest(
            port,
            `GET /udp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${WS_KEY}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
          ));
          assert.equal(dup.status, 400);
          return;
        }
        if (mode === 5) {
          // Rapid abort before reading 101.
          await new Promise((resolve) => {
            const s = netConnect(port, '127.0.0.1');
            s.on('connect', () => {
              s.write(`GET /udp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${WS_KEY}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
              s.destroy();
              resolve();
            });
            s.on('error', resolve);
          });
          return;
        }
        const ws = await openWsUpgrade(port, '/udp', { 'Sec-Fetch-Site': 'same-origin' });
        assert.equal(ws.status, 101);
        if (mode === 0) {
          // Valid echo round-trip split byte-by-byte.
          const payload = Buffer.from(`w${waveId}-i${i}`);
          const hdr = Buffer.from([127, 0, 0, 1, echoPort >> 8, echoPort & 0xff]);
          const frame = makeClientFrame(Buffer.concat([hdr, payload]), { opcode: 2 });
          expectedPackets++;
          expectedBytes += payload.length;
          for (let j = 0; j < frame.length; j += 3) {
            ws.socket.write(frame.subarray(j, j + 3));
          }
          const reply = await waitForServerFrame(ws);
          assert.equal(reply.opcode, 2);
          assert.deepEqual(reply.payload.subarray(6), payload);
          ws.socket.write(makeClientFrame(Buffer.from([0x03, 0xe8]), { opcode: 8 }));
        } else if (mode === 1) {
          // Ping + Pong + clean close.
          const tag = Buffer.from(`p${waveId}-${i}`);
          ws.socket.write(makeClientFrame(tag, { opcode: 9 }));
          const pong = await waitForServerFrame(ws);
          assert.equal(pong.opcode, 10);
          assert.deepEqual(pong.payload, tag);
          ws.socket.write(makeClientFrame(Buffer.alloc(0), { opcode: 8 }));
        } else if (mode === 2) {
          // Unmasked frame -> 1002.
          ws.socket.write(makeClientFrame(Buffer.from('no-mask'), { opcode: 2, masked: false }));
          const cf = await waitForServerFrame(ws);
          assert.equal(cf.opcode, 8);
          assert.equal(cf.payload.readUInt16BE(0), 1002);
        } else if (mode === 3) {
          // Reserved opcode -> 1002.
          ws.socket.write(makeClientFrame(Buffer.from('rsv'), { opcode: 3 }));
          const cf = await waitForServerFrame(ws);
          assert.equal(cf.opcode, 8);
          assert.equal(cf.payload.readUInt16BE(0), 1002);
        } else if (mode === 4) {
          // Dropped packets: short (<6 bytes), port 0, disallowed IPv4 targets.
          ws.socket.write(makeClientFrame(Buffer.from([1, 2, 3]), { opcode: 2 }));
          ws.socket.write(makeClientFrame(Buffer.from([127, 0, 0, 1, 0, 0, 0x99]), { opcode: 2 }));
          ws.socket.write(makeClientFrame(Buffer.from([8, 8, 8, 8, echoPort >> 8, echoPort & 0xff, 0x99]), { opcode: 2 }));
          ws.socket.write(makeClientFrame(Buffer.from([169, 254, 169, 254, 0, 80, 0x99]), { opcode: 2 }));
          expectedDrops += 4;
          ws.socket.write(makeClientFrame(Buffer.from(`d${waveId}-${i}`), { opcode: 9 }));
          const pong = await waitForServerFrame(ws);
          assert.equal(pong.opcode, 10);
          ws.socket.write(makeClientFrame(Buffer.from([0x03, 0xe8]), { opcode: 8 }));
        }
        ws.socket.destroy();
      })());
    }
    await Promise.all(jobs);
    await new Promise((r) => setTimeout(r, 100));
    return { expectedPackets, expectedBytes, expectedDrops, expectedRejected };
  };

  // Warm up one wave so lazily initialized handles settle before measuring baseline.
  const w0 = await runWave(0);
  const handlesBefore = process._getActiveHandles().length;
  const fdBefore = tryFdCount();
  const w1 = await runWave(1);
  const w2 = await runWave(2);
  const handlesAfter = process._getActiveHandles().length;
  const fdAfter = tryFdCount();

  const stats = relay.stats();
  assert.equal(stats.activeSessions, 0);
  assert.equal(stats.packetsIn, w0.expectedPackets + w1.expectedPackets + w2.expectedPackets);
  assert.equal(stats.packetsOut, stats.packetsIn);
  assert.equal(stats.bytesIn, w0.expectedBytes + w1.expectedBytes + w2.expectedBytes);
  assert.equal(stats.bytesOut, stats.bytesIn);
  assert.equal(stats.droppedPackets, w0.expectedDrops + w1.expectedDrops + w2.expectedDrops);
  assert.equal(stats.rejectedOrigins, w0.expectedRejected + w1.expectedRejected + w2.expectedRejected);
  assert.equal(handlesAfter, handlesBefore, 'active handle count drifted across WS soak waves');
  if (fdBefore !== null && fdAfter !== null) {
    assert.equal(fdAfter, fdBefore, 'open fd count drifted across WS soak waves');
  }
  assert.equal(relayAllowed('127.0.0.1'), true);
  assert.equal(relayAllowed('0.0.0.0'), false);
  assert.equal(relayAllowed('169.254.169.254'), false);
  assert.equal(encodeFrame(Buffer.alloc(65536)).length, 65546);
});

test('F5-744: malformed WS frames, duplicate headers, unread-body errors, and JSON prototype keys', async (t) => {
  // FrameReader boundary & malformed-frame fuzz matrix.
  {
    const r = new FrameReader();
    assert.throws(() => r.push('not-bytes'), (e) => e?.closeCode === 1002);
    assert.deepEqual(r.push(Buffer.from([0x82])), []);
    assert.deepEqual(r.push(Buffer.from([0x84])), []);
    assert.deepEqual(r.push(MASK_A.subarray(0, 2)), []);
    assert.deepEqual(r.push(MASK_A.subarray(2)), []);
    const maskedPayload = Buffer.from([1, 2, 3, 4]).map((b, i) => b ^ MASK_A[i & 3]);
    assert.deepEqual(r.push(maskedPayload.subarray(0, 2)), []);
    const done = r.push(maskedPayload.subarray(2));
    assert.equal(done.length, 1);
    assert.deepEqual(done[0].data, Buffer.from([1, 2, 3, 4]));
  }
  // Exact 128 fragments allowed; 129th rejected with 1002.
  {
    const r = new FrameReader();
    r.push(makeClientFrame(Buffer.alloc(0), { opcode: 2, fin: false }));
    for (let i = 0; i < 126; i++) r.push(makeClientFrame(Buffer.alloc(0), { opcode: 0, fin: false }));
    assert.equal(r.push(makeClientFrame(Buffer.alloc(0), { opcode: 0, fin: true })).length, 1);

    const rOver = new FrameReader();
    rOver.push(makeClientFrame(Buffer.alloc(0), { opcode: 2, fin: false }));
    for (let i = 0; i < 127; i++) rOver.push(makeClientFrame(Buffer.alloc(0), { opcode: 0, fin: false }));
    assert.throws(() => rOver.push(makeClientFrame(Buffer.alloc(0), { opcode: 0, fin: true })), (e) => e?.closeCode === 1002);
  }
  // MAX_DATAGRAM + 6 exact allowed; +7 rejected with 1009 (single and fragmented).
  {
    const maxLen = MAX_DATAGRAM + 6;
    const rOk = new FrameReader();
    assert.equal(rOk.push(makeClientFrame(Buffer.alloc(maxLen), { opcode: 2 })).length, 1);
    const rBig = new FrameReader();
    assert.throws(() => rBig.push(makeClientFrame(Buffer.alloc(maxLen + 1), { opcode: 2 })), (e) => e?.closeCode === 1009);
    const rFragBig = new FrameReader();
    rFragBig.push(makeClientFrame(Buffer.alloc(maxLen), { opcode: 2, fin: false }));
    assert.throws(() => rFragBig.push(makeClientFrame(Buffer.from([1]), { opcode: 0, fin: true })), (e) => e?.closeCode === 1009);
  }
  // RSV bits, reserved opcodes, fragmented/oversized control frames, invalid close codes.
  for (const rsv of [1, 2, 4, 7]) {
    assert.throws(() => new FrameReader().push(makeClientFrame(Buffer.from('x'), { opcode: 2, rsv })), (e) => e?.closeCode === 1002);
  }
  for (const op of [3, 4, 5, 6, 7, 11, 12, 13, 14, 15]) {
    assert.throws(() => new FrameReader().push(makeClientFrame(Buffer.alloc(0), { opcode: op })), (e) => e?.closeCode === 1002);
  }
  assert.throws(() => new FrameReader().push(makeClientFrame(Buffer.alloc(0), { opcode: 9, fin: false })), (e) => e?.closeCode === 1002);
  assert.throws(() => new FrameReader().push(makeClientFrame(Buffer.alloc(126), { opcode: 9, fin: true })), (e) => e?.closeCode === 1002);
  assert.throws(() => new FrameReader().push(makeClientFrame(Buffer.from([0x03]), { opcode: 8, fin: true })), (e) => e?.closeCode === 1002);
  for (const badCode of [0, 999, 1004, 1005, 1006, 1012, 1013, 1014, 1015, 2999, 5000]) {
    const b = Buffer.alloc(2);
    b.writeUInt16BE(badCode, 0);
    assert.throws(() => new FrameReader().push(makeClientFrame(b, { opcode: 8, fin: true })), (e) => e?.closeCode === 1002);
  }

  // Live HTTP gateway: duplicate Host/Content-Type, unread-body Connection: close, invalid UTF-8, prototype keys.
  const { port, origin } = await startGateway(t, {
    game: makeGameStub({ ready: false, folder: '', edition: 'historical' }),
  });
  for (const [label, raw, expectedStatus, expectClose] of [
    [
      'dup Host GET',
      `GET /api/target HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nhOsT: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
      400,
      false,
    ],
    [
      'dup Host POST unread CL',
      `POST /api/game-files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 50\r\n\r\nhello`,
      400,
      true,
    ],
    [
      'dup Content-Type unread CL',
      `POST /api/game-files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\nContent-Type: text/plain\r\nContent-Length: 50\r\n\r\nhello`,
      400,
      true,
    ],
    [
      '403 unread CL',
      `POST /api/game-files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://evil.invalid\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\nhello`,
      403,
      true,
    ],
    [
      '403 unread chunked',
      `POST /api/game-files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://evil.invalid\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n`,
      403,
      true,
    ],
    [
      '404 unread CL',
      `POST /api/missing HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 50\r\n\r\nhello`,
      404,
      true,
    ],
    [
      'invalid Content-Length',
      `POST /api/game-files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\nContent-Length: abc\r\n\r\n`,
      400,
      true,
    ],
    [
      'oversized Content-Length',
      `POST /api/game-files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\nContent-Length: 99999\r\n\r\n`,
      400,
      true,
    ],
    [
      '403 Content-Length 00',
      `POST /api/game-files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://evil.invalid\r\nContent-Type: application/json\r\nContent-Length: 00\r\n\r\n`,
      403,
      true,
    ],
  ]) {
    const parsed = splitHttpResponse(await rawHttpRequest(port, raw));
    assert.equal(parsed.status, expectedStatus, `unexpected status for ${label}`);
    if (expectClose) assert.equal(parsed.headers.connection, 'close', `expected Connection: close for ${label}`);
  }

  // Invalid UTF-8 & non-object JSON bodies -> 400.
  for (const body of [Buffer.from([0xff, 0xfe]), Buffer.from('[]'), Buffer.from('null'), Buffer.from('"str"'), Buffer.from('123')]) {
    const res = await httpCall(port, {
      method: 'POST',
      path: '/api/game-files',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body,
    });
    assert.equal(res.status, 400);
  }

  // Prototype keys in JSON bodies never pollute Object.prototype and are rejected cleanly.
  for (const [path, rawJson, expectedStatus] of [
    ['/api/game-files', '{"action":"status","__proto__":{"polluted744":true}}', 400],
    ['/api/game-files', '{"action":"edition","edition":"__proto__"}', 400],
    ['/api/check', '{"__proto__":{"polluted744":true}}', 400],
    ['/api/check', '{"target":{"host":"127.0.0.1","port":41002,"__proto__":{"polluted744":true}}}', 400],
  ]) {
    const res = await httpCall(port, {
      method: 'POST',
      path,
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: rawJson,
    });
    assert.equal(res.status, expectedStatus, `unexpected status for ${path} ${rawJson}`);
  }
  assert.equal(({}).polluted744, undefined);
});

