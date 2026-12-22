import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { FrameReader, attachUdpRelay } from '../lib/udp-relay.js';

const WS_KEY = 'dGhlIHNhbXBsZSBub25jZQ==';
const MAX_PEERS = 64;
const MAX_INFLIGHT_UDP = 64;
const MAX_DATAGRAM = 65507;

function addrHeader(ip, port) {
  const head = Buffer.alloc(6);
  ip.split('.').forEach((n, i) => { head[i] = Number(n); });
  head.writeUInt16BE(port, 4);
  return head;
}

function makeClientFrame(payload, { opcode = 2, fin = true, forceLen = null, mask = Buffer.from([0x37, 0xfa, 0x21, 0x3d]) } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = data.length;
  const mode = forceLen ?? (len < 126 ? 7 : len < 65536 ? 16 : 64);
  let head;
  if (mode === 7) {
    head = Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | len]);
  } else if (mode === 16) {
    head = Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | 126, (len >> 8) & 0xff, len & 0xff]);
  } else {
    head = Buffer.alloc(10);
    head[0] = (fin ? 0x80 : 0) | opcode;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, masked]);
}

function decodeServerFrames(chunks) {
  let buf = Buffer.concat(chunks);
  if (buf.subarray(0, 12).toString('latin1') === 'HTTP/1.1 101') {
    const idx = buf.indexOf('\r\n\r\n');
    if (idx !== -1) buf = buf.subarray(idx + 4);
  }
  const frames = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const opcode = buf[off] & 0x0f;
    let len = buf[off + 1] & 0x7f;
    let hdr = 2;
    if (len === 126) {
      if (off + 4 > buf.length) break;
      len = buf.readUInt16BE(off + 2);
      hdr = 4;
    } else if (len === 127) {
      if (off + 10 > buf.length) break;
      len = Number(buf.readBigUInt64BE(off + 2));
      hdr = 10;
    }
    if (off + hdr + len > buf.length) break;
    frames.push({ opcode, data: Buffer.from(buf.subarray(off + hdr, off + hdr + len)) });
    off += hdr + len;
  }
  return frames;
}

function waitFor(fn, { timeoutMs = 3000, intervalMs = 10, label = 'condition' } = {}) {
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

function makeFakeServer(port = 44555) {
  const server = new EventEmitter();
  server.address = () => ({ port });
  return server;
}

function makeFakeSocket() {
  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.writable = true;
  socket.writableLength = 0;
  socket.pauseCount = 0;
  socket.resumeCount = 0;
  socket.destroyCount = 0;
  socket.written = [];
  socket.pause = () => { socket.pauseCount++; };
  socket.resume = () => { socket.resumeCount++; };
  socket.setNoDelay = () => {};
  socket.write = chunk => {
    if (socket.destroyed || !socket.writable) return false;
    socket.written.push(Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(chunk));
    return true;
  };
  socket.end = chunk => {
    if (chunk) socket.write(chunk);
    socket.writable = false;
  };
  socket.destroy = () => {
    socket.destroyCount++;
    if (socket.destroyed) return;
    socket.destroyed = true;
    socket.writable = false;
    socket.emit('close');
  };
  return socket;
}

function emitUpgrade(server, socket, port = 44555) {
  const req = {
    url: '/udp',
    method: 'GET',
    httpVersionMajor: 1,
    httpVersionMinor: 1,
    socket: { remoteAddress: '127.0.0.1' },
    headers: {
      host: `127.0.0.1:${port}`,
      origin: `http://127.0.0.1:${port}`,
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': WS_KEY,
    },
  };
  server.emit('upgrade', req, socket, Buffer.alloc(0));
}

function withMockCreateSocket(factory) {
  const orig = dgram.createSocket;
  dgram.createSocket = factory;
  syncBuiltinESMExports();
  return () => {
    dgram.createSocket = orig;
    syncBuiltinESMExports();
  };
}

class MockUdpSocket extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this._port = 50000 + id;
    this.closeCount = 0;
    this.disconnectCount = 0;
    this.closed = false;
    this.connected = null;
    this.sent = [];
    this.connectCalls = [];
    this.bindCalls = [];
  }
  unref() {}
  address() { return { address: '0.0.0.0', port: this._port, family: 'IPv4' }; }
  bind(port, addr, cb) {
    this.bindCalls.push({ port, addr, cb });
    if (port > 0) this._port = port;
    if (cb) this.once('listening', cb);
    if (this.onBind) return this.onBind(port, addr, cb);
    queueMicrotask(() => { if (!this.closed) this.emit('listening'); });
  }
  connect(port, ip, cb) {
    this.connectCalls.push({ port, ip, cb });
    if (this.onConnect) return this.onConnect(port, ip, cb);
    this.connected = { port, ip };
    queueMicrotask(() => { if (!this.closed && cb) cb(null); });
  }
  disconnect() {
    this.disconnectCount++;
    if (this.onDisconnect) return this.onDisconnect();
    this.connected = null;
  }
  send(payload, portOrCb, ip, maybeCb) {
    const isConnected = typeof portOrCb === 'function' || portOrCb === undefined;
    const cb = isConnected ? portOrCb : maybeCb;
    const targetPort = isConnected ? this.connected?.port : portOrCb;
    const targetIp = isConnected ? this.connected?.ip : ip;
    this.sent.push({ payload: Buffer.from(payload), isConnected, port: targetPort, ip: targetIp, cb });
    if (this.onSend) return this.onSend(payload, isConnected, targetPort, targetIp, cb);
    queueMicrotask(() => { if (!this.closed && cb) cb(null); });
  }
  close(cb) {
    this.closeCount++;
    this.closed = true;
    if (this.onClose) return this.onClose(cb);
    if (cb) queueMicrotask(cb);
  }
}

test('W8 fix 1: secondary sock.on("error") non-ECONNREFUSED drops pending queue for peer without respawning socket', async () => {
  const created = [];
  let primarySock = null;
  let secondarySock = null;
  const restore = withMockCreateSocket(() => {
    const sock = new MockUdpSocket(created.length + 1);
    created.push(sock);
    if (created.length === 2) {
      primarySock = sock;
    } else if (created.length === 3) {
      secondarySock = sock;
      // Leave connect pending so queued datagrams sit in pendingUdp when error fires.
      sock.onConnect = () => {};
    }
    return sock;
  });

  try {
    const server = makeFakeServer(44555);
    const relay = attachUdpRelay(server);
    const socket = makeFakeSocket();
    emitUpgrade(server, socket, 44555);

    await waitFor(() => primarySock !== null && primarySock.bindCalls.length === 1);
    await new Promise(r => setImmediate(r));

    const primaryPort = 41001;
    const badPort = 42001;
    socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', primaryPort), Buffer.from('p0')])));
    await waitFor(() => primarySock.sent.length === 1);
    primarySock.emit('message', Buffer.from('ok'), { address: '127.0.0.1', port: primaryPort });

    // Queue 40 frames for bad secondary + 26 for primary (triggers pause).
    const frames = [];
    for (let i = 0; i < 40; i++) {
      frames.push(makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', badPort), Buffer.from(`b${i}`)])));
    }
    for (let i = 0; i < 26; i++) {
      frames.push(makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', primaryPort), Buffer.from(`p${i + 1}`)])));
    }
    socket.emit('data', Buffer.concat(frames));
    assert.ok(secondarySock !== null);
    assert.equal(created.length, 3, 'exactly probe + primary + 1 secondary socket');

    // Non-ECONNREFUSED error must drop pending queue for badPort and NOT respawn secondary sockets.
    secondarySock.emit('error', Object.assign(new Error('EHOSTUNREACH'), { code: 'EHOSTUNREACH' }));
    assert.equal(created.length, 3, 'must not respawn secondary socket on error');
    assert.equal(secondarySock.closeCount, 1);
    assert.equal(relay.stats().droppedPackets, 40);
    assert.equal(primarySock.sent.length, 27, 'remaining primary queue must drain cleanly');
    assert.ok(socket.resumeCount >= 1);
    assert.equal(relay.stats().activeSessions, 1);

    socket.destroy();
  } finally {
    restore();
  }
});

test('W8 fix 2: drainUdp() catches synchronous udp.connect() throw and clears udpDisconnectPending on async connect err', async () => {
  // Part A: synchronous throw in udp.connect()
  {
    const created = [];
    let primarySock = null;
    const restore = withMockCreateSocket(() => {
      const sock = new MockUdpSocket(created.length + 1);
      created.push(sock);
      if (created.length === 2) {
        primarySock = sock;
        sock.onConnect = () => {
          throw Object.assign(new Error('sync connect fail'), { code: 'EACCES' });
        };
      }
      return sock;
    });

    try {
      const server = makeFakeServer(44556);
      const relay = attachUdpRelay(server);
      const socket = makeFakeSocket();
      emitUpgrade(server, socket, 44556);

      await waitFor(() => primarySock !== null && primarySock.bindCalls.length === 1);
      await new Promise(r => setImmediate(r));

      socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', 41002), Buffer.from('hello')])));
      await waitFor(() => primarySock.sent.length === 1);
      assert.equal(primarySock.connectCalls.length, 1);
      assert.equal(primarySock.sent[0].isConnected, false, 'must fall back to unconnected send after sync connect throw');
      assert.equal(primarySock.sent[0].payload.toString('ascii'), 'hello');
      await waitFor(() => relay.stats().packetsIn === 1);
      assert.equal(relay.stats().activeSessions, 1);

      socket.destroy();
    } finally {
      restore();
    }
  }

  // Part B: async error in udp.connect() callback clears udpDisconnectPending
  {
    const created = [];
    let primarySock = null;
    let connectCb = null;
    const restore = withMockCreateSocket(() => {
      const sock = new MockUdpSocket(created.length + 1);
      created.push(sock);
      if (created.length === 2) {
        primarySock = sock;
        sock.onConnect = (_port, _ip, cb) => {
          connectCb = cb;
        };
      }
      return sock;
    });

    try {
      const server = makeFakeServer(44557);
      const relay = attachUdpRelay(server);
      const socket = makeFakeSocket();
      emitUpgrade(server, socket, 44557);

      await waitFor(() => primarySock !== null && primarySock.bindCalls.length === 1);
      await new Promise(r => setImmediate(r));

      // Trigger connect for primary peer #1.
      socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', 41003), Buffer.from('first')])));
      assert.equal(typeof connectCb, 'function');

      // Evict primary peer while udpConnecting === true -> sets udpDisconnectPending = true.
      const overflow = [];
      for (let i = 0; i < MAX_PEERS; i++) {
        overflow.push(makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', 43000 + i), Buffer.from('x')])));
      }
      socket.emit('data', Buffer.concat(overflow));

      // Fail primary connect asynchronously; udpDisconnectPending must clear cleanly.
      connectCb(Object.assign(new Error('async connect fail'), { code: 'ENETUNREACH' }));
      await waitFor(() => primarySock.sent.length >= 1, { label: 'drain after async connect err' });
      assert.equal(primarySock.disconnectCount, 0);
      assert.equal(relay.stats().activeSessions, 1);

      socket.destroy();
    } finally {
      restore();
    }
  }
});

test('W8 fix 3: emitUnreach() rate-limits duplicate SWG-ICMP/1 unreach frames per peerKey and resets after cooldown', async () => {
  const created = [];
  let primarySock = null;
  const restore = withMockCreateSocket(() => {
    const sock = new MockUdpSocket(created.length + 1);
    created.push(sock);
    if (created.length === 2) {
      primarySock = sock;
      sock.onSend = (_payload, _isConn, _port, _ip, cb) => {
        queueMicrotask(() => cb(Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' })));
      };
    }
    return sock;
  });

  try {
    const server = makeFakeServer(44558);
    attachUdpRelay(server);
    const socket = makeFakeSocket();
    emitUpgrade(server, socket, 44558);

    await waitFor(() => primarySock !== null && primarySock.bindCalls.length === 1);
    await new Promise(r => setImmediate(r));

    const targetPort = 41004;
    const head = addrHeader('127.0.0.1', targetPort);
    const batch = Buffer.concat(Array.from({ length: 20 }, (_, i) => makeClientFrame(Buffer.concat([head, Buffer.from(`m${i}`)]))));
    socket.emit('data', batch);

    await waitFor(() => primarySock.sent.length === 20);
    await new Promise(r => setTimeout(r, 20));

    const countUnreach = () => decodeServerFrames(socket.written)
      .filter(f => f.opcode === 2 && f.data.subarray(6).toString('ascii') === `SWG-ICMP/1 unreach 127.0.0.1 ${targetPort}`).length;

    const afterBurst = countUnreach();
    assert.ok(afterBurst >= 1 && afterBurst <= 2, `expected burst throttled to 1..2 unreach frames, got ${afterBurst}`);

    // After cooldown (> 250ms), another unreach frame is allowed through.
    await new Promise(r => setTimeout(r, 280));
    socket.emit('data', makeClientFrame(Buffer.concat([head, Buffer.from('after-cooldown')])));
    await waitFor(() => countUnreach() > afterBurst, { label: 'unreach after cooldown' });

    socket.destroy();
  } finally {
    restore();
  }
});

test('W8 fix 4: disconnectPrimary() keeps udpConnected = true when udp.disconnect() throws', async () => {
  const created = [];
  let primarySock = null;
  let shouldThrowDisconnect = true;
  const restore = withMockCreateSocket(() => {
    const sock = new MockUdpSocket(created.length + 1);
    created.push(sock);
    if (created.length === 2) {
      primarySock = sock;
      sock.onDisconnect = () => {
        if (shouldThrowDisconnect) throw new Error('disconnect failed');
        sock.connected = null;
      };
    }
    return sock;
  });

  try {
    const server = makeFakeServer(44559);
    const relay = attachUdpRelay(server);
    const socket = makeFakeSocket();
    emitUpgrade(server, socket, 44559);

    await waitFor(() => primarySock !== null && primarySock.bindCalls.length === 1);
    await new Promise(r => setImmediate(r));

    const primaryPort = 41005;
    socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', primaryPort), Buffer.from('one')])));
    await waitFor(() => primarySock.sent.length === 1);
    assert.equal(primarySock.sent[0].isConnected, true);

    // Reply triggers disconnectPrimary(), which throws synchronously.
    primarySock.emit('message', Buffer.from('reply'), { address: '127.0.0.1', port: primaryPort });
    assert.equal(primarySock.disconnectCount, 1);

    // Because udp.disconnect() threw, relay must keep udpConnected = true and continue using connected send().
    shouldThrowDisconnect = false;
    socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', primaryPort), Buffer.from('two')])));
    await waitFor(() => primarySock.sent.length === 2);
    assert.equal(primarySock.sent[1].isConnected, true, 'must keep connected send state when disconnect() threw');
    assert.equal(relay.stats().activeSessions, 1);

    socket.destroy();
  } finally {
    restore();
  }
});

test('W8 fix 5: evicting idle primary peer resets udpPrimaryAssigned so the next peer reuses the primary socket', async () => {
  const created = [];
  let primarySock = null;
  const restore = withMockCreateSocket(() => {
    const sock = new MockUdpSocket(created.length + 1);
    created.push(sock);
    if (created.length === 2) primarySock = sock;
    return sock;
  });

  try {
    const server = makeFakeServer(44560);
    const relay = attachUdpRelay(server);
    const socket = makeFakeSocket();
    try {
      emitUpgrade(server, socket, 44560);

      await waitFor(() => primarySock !== null && primarySock.bindCalls.length === 1);
      await new Promise(r => setImmediate(r));

      // 1. Primary peer P (1 socket created for probe + 1 for primary = 2 total).
      socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', 41006), Buffer.from('p-init')])));
      await waitFor(() => primarySock.sent.length === 1);
      primarySock.emit('message', Buffer.from('p-ack'), { address: '127.0.0.1', port: 41006 });
      await waitFor(() => primarySock.disconnectCount === 1);

      // 2. Add MAX_PEERS - 1 secondary peers (fills peers map to 64 without evicting P).
      for (let i = 0; i < MAX_PEERS - 1; i++) {
        socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', 44000 + i), Buffer.from(`s${i}`)])));
      }
      await waitFor(() => relay.stats().packetsIn === MAX_PEERS);
      const socketsBeforeEvict = created.length;
      assert.equal(socketsBeforeEvict, 2 + (MAX_PEERS - 1));

      // 3. Add peer #65 -> evicts idle primary P and resets udpPrimaryAssigned = false; peer #65 reuses primarySock!
      socket.emit('data', makeClientFrame(Buffer.concat([addrHeader('127.0.0.1', 44999), Buffer.from('reclaim-primary')])));
      await waitFor(() => primarySock.sent.length === 2, { label: 'peer #65 reuses primary socket' });
      assert.equal(created.length, socketsBeforeEvict, 'must not allocate a new secondary socket when reclaiming idle primary');
      assert.equal(primarySock.sent[1].port, 44999);
      assert.equal(primarySock.sent[1].payload.toString('ascii'), 'reclaim-primary');
    } finally {
      socket.destroy();
    }
  } finally {
    restore();
  }
});

test('W8 fix 6: FrameReader rejects oversized control frames with 1002 (not 1009) while preserving data 1009 and non-minimal lengths', () => {
  // Control frames (close=8, ping=9, pong=10) with > MAX_DATAGRAM + 6 must throw 1002.
  for (const op of [8, 9, 10]) {
    assert.throws(
      () => new FrameReader().push(makeClientFrame(Buffer.alloc(MAX_DATAGRAM + 7), { opcode: op, forceLen: 64 })),
      err => err.closeCode === 1002,
      `control opcode ${op} 64-bit oversize must return 1002`,
    );
    const hdr16 = Buffer.from([0x80 | op, 0x80 | 126, 0xff, 0xff]);
    assert.throws(
      () => new FrameReader().push(hdr16),
      err => err.closeCode === 1002,
      `control opcode ${op} 16-bit oversize (65535) must return 1002`,
    );
  }
  // Fragmented control frame and >125B control frame throw 1002.
  assert.throws(
    () => new FrameReader().push(makeClientFrame(Buffer.alloc(4), { opcode: 9, fin: false })),
    err => err.closeCode === 1002,
  );
  assert.throws(
    () => new FrameReader().push(makeClientFrame(Buffer.alloc(126), { opcode: 10, fin: true })),
    err => err.closeCode === 1002,
  );
  // Data frame > MAX_DATAGRAM + 6 still throws 1009.
  assert.throws(
    () => new FrameReader().push(makeClientFrame(Buffer.alloc(MAX_DATAGRAM + 7), { opcode: 2, forceLen: 64 })),
    err => err.closeCode === 1009,
  );
  // Non-minimal extended length remains allowed (per W4 contract).
  assert.equal(new FrameReader().push(makeClientFrame(Buffer.alloc(10), { opcode: 2, forceLen: 16 })).length, 1);
  assert.equal(new FrameReader().push(makeClientFrame(Buffer.alloc(125), { opcode: 2, forceLen: 64 })).length, 1);
});

test('W8 fix 7: bindLockedUdp() catches sync throws in probe.close/onErr and keeps error listeners through probe close and resolve handoff', async () => {
  const uncaught = [];
  const rejections = [];
  const onUncaught = err => uncaught.push(err);
  const onRejection = err => rejections.push(err);
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onRejection);

  try {
    // Scenario A: error emitted on probe while probe.close() is pending.
    {
      const sockets = [];
      const restore = withMockCreateSocket(() => {
        const sock = new MockUdpSocket(sockets.length + 1);
        sockets.push(sock);
        if (sockets.length === 1) {
          sock.onClose = () => {
            queueMicrotask(() => sock.emit('error', new Error('probe error during close')));
          };
        }
        return sock;
      });
      try {
        const server = makeFakeServer(44561);
        const relay = attachUdpRelay(server);
        const socket = makeFakeSocket();
        emitUpgrade(server, socket, 44561);
        await waitFor(() => relay.stats().activeSessions === 0, { label: 'session closed on probe close error' });
        assert.equal(sockets.length, 1, 'must not spawn locked socket after probe error during close');
      } finally {
        restore();
      }
    }

    // Scenario B: synchronous throw inside probe.close callback closes session cleanly.
    {
      let calls = 0;
      const restore = withMockCreateSocket(() => {
        calls++;
        if (calls === 2) throw new Error('createSocket boom inside probe.close');
        return new MockUdpSocket(calls);
      });
      try {
        const server = makeFakeServer(44562);
        const relay = attachUdpRelay(server);
        const socket = makeFakeSocket();
        emitUpgrade(server, socket, 44562);
        await waitFor(() => relay.stats().activeSessions === 0, { label: 'session closed on sync throw in probe.close' });
      } finally {
        restore();
      }
    }

    // Scenario C: synchronous throw inside onErr (fallback createSocket fails) closes session cleanly.
    {
      let calls = 0;
      const restore = withMockCreateSocket(() => {
        calls++;
        if (calls === 3) throw new Error('fallback createSocket boom');
        const sock = new MockUdpSocket(calls);
        if (calls === 2) {
          sock.onBind = () => queueMicrotask(() => sock.emit('error', Object.assign(new Error('EBADF'), { code: 'EBADF' })));
        }
        return sock;
      });
      try {
        const server = makeFakeServer(44563);
        const relay = attachUdpRelay(server);
        const socket = makeFakeSocket();
        emitUpgrade(server, socket, 44563);
        await waitFor(() => relay.stats().activeSessions === 0, { label: 'session closed on fallback boom' });
      } finally {
        restore();
      }
    }

    // Scenario D: error emitted on locked sock in the microtask gap between resolve() and bindPromise.then().
    {
      let lockedSock = null;
      let calls = 0;
      const restore = withMockCreateSocket(() => {
        calls++;
        const sock = new MockUdpSocket(calls);
        if (calls === 2) {
          lockedSock = sock;
          sock.onBind = () => {
            queueMicrotask(() => {
              sock.emit('listening');
              // Immediately emit error before bindPromise.then runs!
              sock.emit('error', new Error('gap error'));
            });
          };
        }
        return sock;
      });
      try {
        const server = makeFakeServer(44564);
        const relay = attachUdpRelay(server);
        const socket = makeFakeSocket();
        emitUpgrade(server, socket, 44564);
        await waitFor(() => lockedSock !== null && relay.stats().activeSessions === 0, { label: 'session closed on handoff gap error' });
      } finally {
        restore();
      }
    }

    assert.deepEqual(uncaught, [], 'expected zero uncaught exceptions');
    assert.deepEqual(rejections, [], 'expected zero unhandled rejections');
  } finally {
    process.removeListener('uncaughtException', onUncaught);
    process.removeListener('unhandledRejection', onRejection);
  }
});
