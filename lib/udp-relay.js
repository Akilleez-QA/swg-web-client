// Raw UDP datagram relay over WebSocket for the native client compiled to WebAssembly.
//
// The native client carries its own SOE UDP protocol stack (udplibrary UdpManager). A browser
// cannot open UDP sockets, so UdpManager's socket seam (sendto/recvfrom) is bridged here:
// one WebSocket = one UDP socket; each binary frame is exactly one datagram, in both directions.
// The gateway does not parse or alter the payload, so the wire bytes are the native client's own.
//
// Frames from the browser carry a 6-byte header: IPv4 (4 bytes) + port (uint16 BE), then the payload.
// Frames to the browser carry the same header naming the datagram's source, then the payload.
// This mirrors sendto/recvfrom addressing, so one UdpManager can talk to the login server and
// later to a game server, as it does natively.
//
// By default only loopback and private (RFC 1918) destinations are relayed: this is a local
// gateway, not an open proxy. NET-01: an operator may add the deployment's own login and game
// servers with an explicit allow-list (SWG_UDP_ALLOW: exact IPv4 addresses or CIDR blocks of
// /16 or narrower, see parseRelayAllowList). Everything else stays denied.
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_DATAGRAM = 65507;
const MAX_FRAGMENTS = 128;
const MAX_PEERS = 64;
const MAX_INFLIGHT_UDP = 64;
const UDP_LOW_WATER = 32;
const MAX_PENDING_UDP = 4096;
const MAX_PENDING_UDP_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_SESSIONS = 64;
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_WRITE_BUFFER = 4 * 1024 * 1024;
const CLOSE_DRAIN_MS = 1000;
const CLOSE_FLUSH_MS = 25;
// R2-NET-03: native UdpManager asks for a 4 MiB socket receive buffer; the OS default
// (about 208 KiB on Linux) kept 166 of 400 burst datagrams while the gateway stalled.
export const RELAY_RECV_BUFFER = 4 * 1024 * 1024;
const READER_REUSE_LIMIT = 4096;
const UNREACH_COOLDOWN_MS = 250;
const UNREACH_BURST = 2;
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

const STRICT_IPV4_RE = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;
const WS_KEY_RE = /^[A-Za-z0-9+/]{21}[AQgw]==$/;
const STATUS_TEXT = {
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  503: 'Service Unavailable',
};

class FrameError extends Error {
  constructor(message, closeCode = 1002) {
    super(message);
    this.closeCode = closeCode;
  }
}

function isReservedOpcode(opcode) {
  return (opcode >= 3 && opcode <= 7) || (opcode >= 11 && opcode <= 15);
}

function isValidCloseCode(code) {
  return (code >= 1000 && code <= 1003) || (code >= 1007 && code <= 1011) || (code >= 3000 && code <= 4999);
}

function hasDuplicateHost(req) {
  const raw = req?.rawHeaders;
  if (!Array.isArray(raw)) return false;
  let seen = 0;
  for (let i = 0; i < raw.length; i += 2) {
    if (typeof raw[i] === 'string' && raw[i].toLowerCase() === 'host' && ++seen > 1) return true;
  }
  return false;
}

function isValidWsKey(key) {
  return typeof key === 'string' && WS_KEY_RE.test(key) && Buffer.from(key, 'base64').length === 16;
}

function hasUpgradeConnection(value) {
  if (typeof value !== 'string') return false;
  return value.split(',').some(part => part.trim().toLowerCase() === 'upgrade');
}

function isHttp11OrLater(req) {
  return typeof req?.httpVersionMajor === 'number' && typeof req?.httpVersionMinor === 'number' &&
    (req.httpVersionMajor > 1 || (req.httpVersionMajor === 1 && req.httpVersionMinor >= 1));
}

export function relayAllowed(ip) {
  if (typeof ip !== 'string' || !STRICT_IPV4_RE.test(ip)) return false;
  const p = ip.split('.').map(Number);
  if (p.some(n => n > 255)) return false;
  return p[0] === 127 || p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

// NET-01 operator allow-list. spec: array or comma/whitespace-separated string of dotted IPv4
// addresses or CIDR blocks. Each entry must be /16 or narrower, canonical (no host bits set),
// unicast and routable as a server address: 0/8, 169.254/16 link-local, 224/4 multicast and
// 240/4 reserved/broadcast are refused. Invalid entries throw so a typo never fails open.
// Returns the normalized entries ("a.b.c.d/n"); empty or unset spec returns [].
export const RELAY_ALLOW_MAX = 32;
export function parseRelayAllowList(spec) {
  if (spec === undefined || spec === null) return [];
  const items = Array.isArray(spec) ? spec : typeof spec === 'string' ? spec.split(/[\s,]+/) : null;
  if (!items) throw Error('Invalid SWG_UDP_ALLOW.');
  const out = [];
  for (const raw of items) {
    if (typeof raw !== 'string') throw Error('Invalid SWG_UDP_ALLOW.');
    const item = raw.trim();
    if (!item) continue;
    const m = /^([0-9.]+)(?:\/(\d{1,2}))?$/.exec(item);
    if (!m || !STRICT_IPV4_RE.test(m[1])) throw Error(`Invalid SWG_UDP_ALLOW entry: ${item}`);
    const p = m[1].split('.').map(Number);
    if (p.some(n => n > 255)) throw Error(`Invalid SWG_UDP_ALLOW entry: ${item}`);
    const bits = m[2] === undefined ? 32 : Number(m[2]);
    if (bits < 16 || bits > 32) throw Error(`SWG_UDP_ALLOW entry wider than /16: ${item}`);
    const mask = bits === 32 ? 0xffffffff : (~(0xffffffff >>> bits)) >>> 0;
    const addr = ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
    if ((addr & mask) >>> 0 !== addr) throw Error(`SWG_UDP_ALLOW entry has host bits set: ${item}`);
    if (p[0] === 0 || p[0] >= 224 || (p[0] === 169 && p[1] === 254))
      throw Error(`SWG_UDP_ALLOW entry is not a unicast server range: ${item}`);
    const norm = `${p.join('.')}/${bits}`;
    if (!out.includes(norm)) out.push(norm);
  }
  if (out.length > RELAY_ALLOW_MAX) throw Error(`SWG_UDP_ALLOW has more than ${RELAY_ALLOW_MAX} entries.`);
  return out;
}

// Destination policy for attachUdpRelay: built-in loopback/RFC 1918 plus the parsed list.
// With an empty list it is relayAllowed itself (the default-deny fast path).
export function relayPolicy(list = []) {
  const rules = parseRelayAllowList(list).map(e => {
    const [ip, bits] = e.split('/');
    const p = ip.split('.').map(Number);
    const mask = Number(bits) === 32 ? 0xffffffff : (~(0xffffffff >>> Number(bits))) >>> 0;
    return [((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0, mask];
  });
  if (!rules.length) return relayAllowed;
  return ip => {
    if (relayAllowed(ip)) return true;
    if (typeof ip !== 'string' || !STRICT_IPV4_RE.test(ip)) return false;
    const p = ip.split('.').map(Number);
    if (p.some(n => n > 255)) return false;
    const a = ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
    return rules.some(([net, mask]) => ((a & mask) >>> 0) === net);
  };
}

function writeIpv4Bytes(buf, offset, ip) {
  let start = 0;
  let octet = 0;
  const len = ip.length;
  for (let i = 0; i <= len && octet < 4; i++) {
    if (i === len || ip.charCodeAt(i) === 46) {
      let val = 0;
      let valid = i > start;
      for (let j = start; j < i; j++) {
        const d = ip.charCodeAt(j) - 48;
        if (d < 0 || d > 9) { valid = false; break; }
        val = val * 10 + d;
      }
      buf[offset + octet++] = valid ? val : Number(ip.slice(start, i));
      start = i + 1;
    }
  }
  while (octet < 4) buf[offset + octet++] = 0;
}

function isAllowedIpv4Bytes(a, b) {
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function encodeFrame(payload, opcode = 2) {
  const n = payload.length;
  const headLen = n < 126 ? 2 : n < 65536 ? 4 : 10;
  const frame = Buffer.allocUnsafe(headLen + n);
  frame[0] = 0x80 | opcode;
  if (headLen === 2) {
    frame[1] = n;
  } else if (headLen === 4) {
    frame[1] = 126;
    frame.writeUInt16BE(n, 2);
  } else {
    frame[1] = 127;
    frame.writeBigUInt64BE(BigInt(n), 2);
  }
  if (n > 0) frame.set(payload, headLen);
  return frame;
}

function encodeUdpFrame(msg, ip, port) {
  const payloadLen = 6 + msg.length;
  const headLen = payloadLen < 126 ? 2 : payloadLen < 65536 ? 4 : 10;
  const frame = Buffer.allocUnsafe(headLen + payloadLen);
  frame[0] = 0x82;
  if (headLen === 2) {
    frame[1] = payloadLen;
  } else if (headLen === 4) {
    frame[1] = 126;
    frame.writeUInt16BE(payloadLen, 2);
  } else {
    frame[1] = 127;
    frame.writeBigUInt64BE(BigInt(payloadLen), 2);
  }
  writeIpv4Bytes(frame, headLen, ip);
  frame.writeUInt16BE(port, headLen + 4);
  if (msg.length > 0) frame.set(msg, headLen + 6);
  return frame;
}

// Incremental RFC 6455 parser for client frames (always masked). Returns complete messages.
export class FrameReader {
  #buf = Buffer.alloc(0);
  #head = 0;
  #tail = 0;
  #parts = [];
  #fragOpcode = null;
  #fragBytes = 0;
  #append(chunk) {
    if (chunk.length === 0) return;
    const unread = this.#tail - this.#head;
    const need = unread + chunk.length;
    if (this.#tail + chunk.length > this.#buf.length) {
      if (need <= this.#buf.length) {
        this.#buf.copy(this.#buf, 0, this.#head, this.#tail);
      } else {
        const cap = Math.max(256, this.#buf.length * 2, need);
        const next = Buffer.allocUnsafe(cap);
        if (unread > 0) this.#buf.copy(next, 0, this.#head, this.#tail);
        this.#buf = next;
      }
      this.#head = 0;
      this.#tail = unread;
    }
    this.#buf.set(chunk, this.#tail);
    this.#tail += chunk.length;
  }
  push(chunk) {
    if (!(chunk instanceof Uint8Array)) throw new FrameError('frame', 1002);
    this.#append(chunk);
    const out = [];
    for (;;) {
      const avail = this.#tail - this.#head;
      if (avail < 2) break;
      const b = this.#buf;
      const h = this.#head;
      const fin = b[h] & 0x80, rsv = b[h] & 0x70, opcode = b[h] & 0x0f, masked = b[h + 1] & 0x80;
      let len = b[h + 1] & 0x7f, off = 2;
      if (len === 126) { if (avail < 4) break; len = b.readUInt16BE(h + 2); off = 4; }
      else if (len === 127) {
        if (avail < 10) break;
        const big = b.readBigUInt64BE(h + 2);
        if (!masked) throw new FrameError('unmasked', 1002);
        if (rsv !== 0) throw new FrameError('rsv', 1002);
        if (isReservedOpcode(opcode)) throw new FrameError('opcode', 1002);
        if (opcode >= 8) throw new FrameError('control', 1002);
        if (big > BigInt(MAX_DATAGRAM + 6)) throw new FrameError('frame', 1009);
        len = Number(big);
        off = 10;
      }
      if (!masked) throw new FrameError('unmasked', 1002);
      if (rsv !== 0) throw new FrameError('rsv', 1002);
      if (isReservedOpcode(opcode)) throw new FrameError('opcode', 1002);
      if (opcode >= 8 && (!fin || len > 125)) throw new FrameError('control', 1002);
      if (len > MAX_DATAGRAM + 6) throw new FrameError('frame', 1009);
      const total = off + 4 + len;
      if (avail < total) break;
      const maskOff = h + off;
      const m0 = b[maskOff];
      const m1 = b[maskOff + 1];
      const m2 = b[maskOff + 2];
      const m3 = b[maskOff + 3];
      const srcOff = maskOff + 4;
      const data = Buffer.allocUnsafe(len);
      let i = 0;
      const aligned = len & ~3;
      for (; i < aligned; i += 4) {
        data[i] = b[srcOff + i] ^ m0;
        data[i + 1] = b[srcOff + i + 1] ^ m1;
        data[i + 2] = b[srcOff + i + 2] ^ m2;
        data[i + 3] = b[srcOff + i + 3] ^ m3;
      }
      if (i < len) {
        data[i] = b[srcOff + i] ^ m0;
        if (i + 1 < len) {
          data[i + 1] = b[srcOff + i + 1] ^ m1;
          if (i + 2 < len) data[i + 2] = b[srcOff + i + 2] ^ m2;
        }
      }
      this.#head += total;
      if (this.#head === this.#tail) {
        if (this.#buf.length > READER_REUSE_LIMIT) this.#buf = Buffer.alloc(0);
        this.#head = 0;
        this.#tail = 0;
      }
      if (opcode >= 8) {
        if (opcode === 8) {
          if (data.length === 1 || (data.length >= 2 && !isValidCloseCode(data.readUInt16BE(0)))) {
            throw new FrameError('close', 1002);
          }
          if (data.length > 2) {
            try { utf8Fatal.decode(data.subarray(2)); }
            catch { throw new FrameError('close', 1007); }
          }
          out.push({ opcode, data });
          break;
        }
        out.push({ opcode, data });
        continue;
      }
      if (opcode === 0 && this.#fragOpcode === null && this.#parts.length === 0) throw new FrameError('fragment', 1002);
      if (opcode !== 0 && (this.#fragOpcode !== null || this.#parts.length > 0)) throw new FrameError('fragment', 1002);
      if (opcode !== 0 && !fin) this.#fragOpcode = opcode;
      if (this.#parts.length >= MAX_FRAGMENTS) throw new FrameError('fragment', 1002);
      this.#parts.push(data);
      this.#fragBytes += data.length;
      if (this.#fragBytes > MAX_DATAGRAM + 6) throw new FrameError('frame', 1009);
      if (fin) {
        const msgOpcode = opcode === 0 ? this.#fragOpcode : opcode;
        const assembled = this.#parts.length === 1 ? this.#parts[0] : Buffer.concat(this.#parts);
        out.push({ opcode: msgOpcode, data: assembled });
        this.#parts.length = 0;
        this.#fragOpcode = null;
        this.#fragBytes = 0;
      }
    }
    return out;
  }
}

export function attachUdpRelay(server, {
  path = '/udp',
  allow = relayAllowed,
  maxSessions = DEFAULT_MAX_SESSIONS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  log = null,
} = {}) {
  let recvBufferLogged = false;
  // R2-NET-03: call on a bound socket. Logs the OS grant once per relay.
  const sizeRecvBuffer = sock => {
    try { sock.setRecvBufferSize(RELAY_RECV_BUFFER); } catch {}
    if (recvBufferLogged || typeof log !== 'function') return;
    recvBufferLogged = true;
    let granted = 0;
    try { granted = sock.getRecvBufferSize(); } catch {}
    try { log(`udp relay: receive buffer requested ${RELAY_RECV_BUFFER} bytes, granted ${granted}`); } catch {}
  };
  const sessionLimit = Number.isInteger(maxSessions) && maxSessions >= 0 ? maxSessions : DEFAULT_MAX_SESSIONS;
  const idleLimitMs = Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0 ? idleTimeoutMs : 0;
  const counters = {
    activeSessions: 0,
    packetsIn: 0,
    packetsOut: 0,
    bytesIn: 0,
    bytesOut: 0,
    droppedPackets: 0,
    rejectedOrigins: 0,
  };
  const sessions = new Set();
  const closeAll = () => {
    for (const fn of [...sessions]) fn(1001);
  };
  server.once('close', closeAll);
  server.on('upgrade', (req, socket, head) => {
    const address = server.address();
    const reject = code => {
      socket.on('error', () => {});
      if (socket.destroyed || socket.writable === false) { socket.destroy?.(); return; }
      const timer = setTimeout(() => socket.destroy?.(), CLOSE_FLUSH_MS);
      timer.unref?.();
      socket.once?.('close', () => clearTimeout(timer));
      try {
        socket.end(`HTTP/1.1 ${code} ${STATUS_TEXT[code] ?? 'Error'}\r\nConnection: close\r\n\r\n`);
      } catch {
        clearTimeout(timer);
        socket.destroy?.();
      }
    };
    if (!address || typeof address !== 'object' || !Number.isInteger(address.port) || address.port < 1 || address.port > 65535) return reject(400);
    const local = '127.0.0.1:' + address.port;
    let parsedUrl;
    try {
      if (typeof req.url !== 'string' || !req.url) return reject(400);
      parsedUrl = new URL(req.url, 'http://' + local);
    } catch {
      return reject(400);
    }
    const rawPath = req.url.split('?', 1)[0];
    if (!req.url.startsWith('/') || rawPath !== path || parsedUrl.pathname !== path) return reject(404);
    if (req.socket?.remoteAddress !== '127.0.0.1') { counters.rejectedOrigins++; return reject(403); }
    if (hasDuplicateHost(req)) return reject(400);
    const site = req.headers?.['sec-fetch-site'];
    if (req.headers?.host !== local || req.headers?.origin !== 'http://' + local ||
        (site !== undefined && site !== 'same-origin')) { counters.rejectedOrigins++; return reject(403); }
    const key = req.headers['sec-websocket-key'];
    if (req.method !== 'GET' || !isHttp11OrLater(req) ||
        !hasUpgradeConnection(req.headers.connection) ||
        typeof req.headers.upgrade !== 'string' || req.headers.upgrade.toLowerCase() !== 'websocket' ||
        req.headers['sec-websocket-version'] !== '13' || !isValidWsKey(key)) return reject(400);
    if (counters.activeSessions >= sessionLimit) return reject(503);
    if (socket.destroyed || !socket.writable) return;
    const accept = createHash('sha1').update(key + GUID).digest('base64');
    let closed = false;
    let closing = false;
    let closingCode = 1000;
    let closeTimer = null;
    let drainTimer = null;
    let idleTimer = null;
    let bindSettled = false;
    let udp = null;
    let udpPortLocked = false;
    let udpPrimaryAssigned = false;
    let udpPrimaryPeer = null;
    let udpPrimaryReplied = false;
    let udpConnecting = false;
    let udpConnected = false;
    let udpConnectedPeer = null;
    let udpDisconnectPending = false;
    let udpInFlight = 0;
    let sessionCounted = false;
    let inFlightUdp = 0;
    let pendingUdpBytes = 0;
    let socketPaused = false;
    const pendingUdp = [];
    const peers = new Map();
    const unreachState = new Map();
    const clearCloseTimer = () => { if (closeTimer !== null) { clearTimeout(closeTimer); closeTimer = null; } };
    const clearDrainTimer = () => { if (drainTimer !== null) { clearTimeout(drainTimer); drainTimer = null; } };
    const clearIdleTimer = () => { if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; } };
    const pauseRead = () => {
      if (!socketPaused && !closed && !socket.destroyed && typeof socket.pause === 'function') {
        socketPaused = true;
        socket.pause();
      }
    };
    const maybeResumeRead = () => {
      if (socketPaused && !closed && !closing && !socket.destroyed && inFlightUdp + pendingUdp.length <= UDP_LOW_WATER && typeof socket.resume === 'function') {
        socketPaused = false;
        socket.resume();
      }
    };
    const dropPendingForPeer = peerKey => {
      for (let qi = pendingUdp.length - 1; qi >= 0; qi--) {
        if (pendingUdp[qi].peerKey === peerKey) {
          const [dropped] = pendingUdp.splice(qi, 1);
          pendingUdpBytes -= dropped.payload.length;
          counters.droppedPackets++;
        }
      }
    };
    const maybeReleasePrimary = () => {
      if (udpPrimaryPeer === null && !udpConnected && !udpConnecting && udpInFlight === 0) {
        udpPrimaryAssigned = false;
      }
    };
    const emitUnreach = (ip, port) => {
      if (closed || closing || socket.destroyed || !socket.writable) return;
      if (!Number.isInteger(port) || port < 1 || port > 65535 || !STRICT_IPV4_RE.test(ip)) return;
      if (allow !== relayAllowed && !allow(ip)) return;
      if (socket.writableLength > MAX_WRITE_BUFFER) { counters.droppedPackets++; return; }
      const msg = Buffer.from(`SWG-ICMP/1 unreach ${ip} ${port}`);
      const payloadLen = 6 + msg.length;
      const headLen = payloadLen < 126 ? 2 : payloadLen < 65536 ? 4 : 10;
      if (socket.writableLength + headLen + payloadLen > MAX_WRITE_BUFFER) { counters.droppedPackets++; return; }
      const peerKey = `${ip}:${port}`;
      const now = Date.now();
      const state = unreachState.get(peerKey);
      if (state && now - state.windowStart < UNREACH_COOLDOWN_MS) {
        unreachState.delete(peerKey);
        unreachState.set(peerKey, state);
        if (state.count >= UNREACH_BURST) return;
        state.count++;
      } else {
        if (state) {
          unreachState.delete(peerKey);
        } else if (unreachState.size >= MAX_PEERS) {
          unreachState.delete(unreachState.keys().next().value);
        }
        unreachState.set(peerKey, { windowStart: now, count: 1 });
      }
      const frame = encodeUdpFrame(msg, '0.0.0.0', 0);
      try {
        socket.write(frame);
      } catch {
        return close();
      }
      touchIdle();
    };
    const forwardInbound = (msg, rinfo) => {
      if (closed || closing || socket.destroyed || !socket.writable) return;
      const peerKey = `${rinfo.address}:${rinfo.port}`;
      if (!peers.has(peerKey) || (allow !== relayAllowed && !allow(rinfo.address))) {
        counters.droppedPackets++;
        return;
      }
      if (socket.writableLength > MAX_WRITE_BUFFER) { counters.droppedPackets++; return; }
      const payloadLen = 6 + msg.length;
      const headLen = payloadLen < 126 ? 2 : payloadLen < 65536 ? 4 : 10;
      if (socket.writableLength + headLen + payloadLen > MAX_WRITE_BUFFER) { counters.droppedPackets++; return; }
      const frame = encodeUdpFrame(msg, rinfo.address, rinfo.port);
      try {
        socket.write(frame);
      } catch {
        return close();
      }
      if (closed) return;
      counters.packetsOut++;
      counters.bytesOut += msg.length;
      touchIdle();
    };
    const disconnectPrimary = () => {
      if (!udp || !udpConnected || !udpPortLocked) return;
      if (udpInFlight > 0) {
        udpDisconnectPending = true;
        return;
      }
      try {
        udp.disconnect();
      } catch {
        udpDisconnectPending = false;
        return;
      }
      udpConnected = false;
      udpConnectedPeer = null;
      udpDisconnectPending = false;
    };
    const evictPeer = entry => {
      if (!entry) return;
      if (entry.usePrimary) {
        entry.closed = true;
        if (udpConnected) disconnectPrimary();
        else if (udpConnecting) udpDisconnectPending = true;
        udpPrimaryPeer = null;
        maybeReleasePrimary();
        return;
      }
      entry.closed = true;
      if (entry.sock) {
        const sock = entry.sock;
        entry.sock = null;
        try { sock.close(); } catch {}
      }
    };
    const touchPeer = peerKey => {
      const entry = peers.get(peerKey);
      if (entry) {
        peers.delete(peerKey);
        peers.set(peerKey, entry);
      }
      return entry;
    };
    const ensurePeer = (ip, port, peerKey) => {
      let entry = touchPeer(peerKey);
      if (entry) return entry;
      if (peers.size >= MAX_PEERS) {
        const oldestKey = peers.keys().next().value;
        const oldest = peers.get(oldestKey);
        peers.delete(oldestKey);
        evictPeer(oldest);
      }
      if (!udpPrimaryAssigned) {
        udpPrimaryAssigned = true;
        udpPrimaryPeer = peerKey;
        entry = { ip, port, peerKey, usePrimary: true, sock: null, connecting: false, closed: false };
      } else {
        entry = { ip, port, peerKey, usePrimary: false, sock: null, connecting: true, closed: false };
        let sock;
        try {
          sock = createSocket('udp4');
        } catch {
          return null;
        }
        entry.sock = sock;
        sock.on('message', (msg, rinfo) => {
          if (entry.closed) return;
          forwardInbound(msg, rinfo);
        });
        sock.on('error', err => {
          if (entry.closed || closed) return;
          if (err?.code === 'ECONNREFUSED') {
            emitUnreach(entry.ip, entry.port);
            return;
          }
          if (peers.get(peerKey) === entry) peers.delete(peerKey);
          evictPeer(entry);
          dropPendingForPeer(peerKey);
          drainUdp();
          maybeResumeRead();
        });
        sock.unref?.();
        try {
          sock.connect(port, ip, err => {
            if (entry.closed || closed) {
              try { sock.close(); } catch {}
              return;
            }
            entry.connecting = false;
            if (!err) sizeRecvBuffer(sock);
            if (err) {
              if (peers.get(peerKey) === entry) peers.delete(peerKey);
              evictPeer(entry);
              dropPendingForPeer(peerKey);
              if (err?.code === 'ECONNREFUSED') emitUnreach(ip, port);
            }
            if (!closed) {
              drainUdp();
              maybeResumeRead();
            }
          });
        } catch {
          entry.connecting = false;
          entry.closed = true;
          try { sock.close(); } catch {}
          return null;
        }
      }
      peers.set(peerKey, entry);
      return entry;
    };
    const drainUdp = () => {
      while (!closed && udp && inFlightUdp < MAX_INFLIGHT_UDP && pendingUdp.length > 0) {
        const item = pendingUdp[0];
        let entry = touchPeer(item.peerKey);
        if (!entry) {
          entry = ensurePeer(item.ip, item.port, item.peerKey);
          if (!entry) {
            pendingUdp.shift();
            pendingUdpBytes -= item.payload.length;
            counters.droppedPackets++;
            continue;
          }
        }
        if (entry.usePrimary) {
          if (!udpConnected && !udpConnecting && !udpPrimaryReplied && udpPortLocked) {
            udpConnecting = true;
            udpConnectedPeer = { ip: item.ip, port: item.port, peerKey: item.peerKey };
            try {
              udp.connect(item.port, item.ip, err => {
                udpConnecting = false;
                if (closed) return;
                if (err) {
                  udpConnectedPeer = null;
                  udpDisconnectPending = false;
                  udpPrimaryReplied = true;
                } else {
                  udpConnected = true;
                  if (udpDisconnectPending) disconnectPrimary();
                }
                maybeReleasePrimary();
                drainUdp();
                maybeResumeRead();
              });
              break;
            } catch {
              udpConnecting = false;
              udpConnectedPeer = null;
              udpDisconnectPending = false;
              udpPrimaryReplied = true;
              maybeReleasePrimary();
              continue;
            }
          }
          if (udpConnecting) break;
        } else if (entry.connecting) {
          break;
        }
        pendingUdp.shift();
        pendingUdpBytes -= item.payload.length;
        const isPrimary = entry.usePrimary;
        const targetSock = isPrimary ? udp : entry.sock;
        if (!targetSock) {
          counters.droppedPackets++;
          continue;
        }
        const useConnectedSend = isPrimary ? udpConnected : true;
        inFlightUdp++;
        if (isPrimary) udpInFlight++;
        const onSent = err => {
          inFlightUdp--;
          if (isPrimary) {
            udpInFlight--;
            if (udpDisconnectPending && udpInFlight === 0) disconnectPrimary();
            maybeReleasePrimary();
          }
          if (err) {
            if (!closed) {
              if (err.code === 'ECONNREFUSED') emitUnreach(item.ip, item.port);
              counters.droppedPackets++;
            }
          } else {
            counters.packetsIn++;
            counters.bytesIn += item.payload.length;
          }
          if (!closed) {
            drainUdp();
            maybeResumeRead();
          }
        };
        try {
          if (useConnectedSend) {
            targetSock.send(item.payload, onSent);
          } else {
            targetSock.send(item.payload, item.port, item.ip, onSent);
          }
        } catch (err) {
          inFlightUdp--;
          if (isPrimary) {
            udpInFlight--;
            if (udpDisconnectPending && udpInFlight === 0) disconnectPrimary();
            maybeReleasePrimary();
          }
          if (err?.code === 'ECONNREFUSED') emitUnreach(item.ip, item.port);
          counters.droppedPackets++;
          continue;
        }
      }
      maybeResumeRead();
      maybeFinishGracefulClose();
    };
    const maybeFinishGracefulClose = () => {
      if (closing && !closed && bindSettled && pendingUdp.length === 0 && inFlightUdp === 0) {
        close(closingCode);
      }
    };
    const beginGracefulClose = code => {
      if (closed || closing) return;
      closing = true;
      closingCode = code;
      clearIdleTimer();
      socket.removeListener?.('data', onData);
      pauseRead();
      if (bindSettled && pendingUdp.length === 0 && inFlightUdp === 0) {
        return close(code);
      }
      drainTimer = setTimeout(() => {
        drainTimer = null;
        close(closingCode);
      }, CLOSE_DRAIN_MS);
      drainTimer.unref?.();
      drainUdp();
    };
    const close = closeCode => {
      if (closed) {
        if (!closeCode) { clearCloseTimer(); clearDrainTimer(); clearIdleTimer(); socket.destroy(); }
        return;
      }
      closed = true;
      closing = false;
      pendingUdp.length = 0;
      pendingUdpBytes = 0;
      sessions.delete(close);
      clearDrainTimer();
      clearIdleTimer();
      for (const entry of peers.values()) {
        entry.closed = true;
        if (entry.sock) {
          const s = entry.sock;
          entry.sock = null;
          try { s.close(); } catch {}
        }
      }
      peers.clear();
      unreachState.clear();
      udpConnectedPeer = null;
      udpPrimaryPeer = null;
      udpPrimaryAssigned = false;
      udpConnected = false;
      udpConnecting = false;
      udpDisconnectPending = false;
      if (sessionCounted) { counters.activeSessions--; sessionCounted = false; }
      if (udp) {
        const udpSock = udp;
        udp = null;
        try { udpSock.close(); } catch {}
      }
      if (closeCode && !socket.destroyed && socket.writable && socket.writableLength <= MAX_WRITE_BUFFER) {
        const body = Buffer.allocUnsafe(2);
        body.writeUInt16BE(closeCode, 0);
        try {
          socket.end(encodeFrame(body, 8));
          if (!socket.destroyed) {
            closeTimer = setTimeout(() => { closeTimer = null; socket.destroy(); }, CLOSE_FLUSH_MS);
            closeTimer.unref?.();
          }
          return;
        } catch {}
      }
      socket.destroy();
    };
    const touchIdle = () => {
      if (closed || closing || !idleLimitMs) return;
      clearIdleTimer();
      idleTimer = setTimeout(() => {
        idleTimer = null;
        close(1000);
      }, idleLimitMs);
      idleTimer.unref?.();
    };
    socket.on('end', () => close());
    socket.on('close', () => close());
    socket.on('error', () => close());
    try {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.setNoDelay(true);
    } catch {
      return close();
    }
    if (closed || socket.destroyed || !socket.writable) { close(); return; }
    const reader = new FrameReader();
    const bindLockedUdp = () => new Promise((resolve, reject) => {
      let attempt = 0;
      let settled = false;
      const fail = err => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const attachTempErr = sock => {
        const tempErr = () => { if (!closed) close(); };
        sock.on('error', tempErr);
        return tempErr;
      };
      const tryBind = () => {
        if (closed) return fail(new Error('closed'));
        let probe;
        try {
          probe = createSocket('udp4');
        } catch (err) {
          return fail(err);
        }
        probe.unref?.();
        let probeFailed = false;
        const onProbeErr = err => {
          if (probeFailed) return;
          probeFailed = true;
          try { probe.close(); } catch {}
          fail(err);
        };
        probe.on('error', onProbeErr);
        try {
          probe.bind(0, '0.0.0.0', () => {
            if (probeFailed) return;
            try {
              const pickedPort = probe.address().port;
              probe.close(() => {
                if (probeFailed) return;
                probe.removeListener('error', onProbeErr);
                if (closed) return fail(new Error('closed'));
                let sock;
                try {
                  sock = createSocket('udp4');
                } catch (err) {
                  return fail(err);
                }
                sock.unref?.();
                let sockFailed = false;
                const onErr = err => {
                  if (sockFailed) return;
                  sockFailed = true;
                  try {
                    sock.removeListener('listening', onListen);
                    try { sock.close(); } catch {}
                    if (closed) return fail(new Error('closed'));
                    if (err?.code === 'EADDRINUSE' && ++attempt < 5) return tryBind();
                    const fallback = createSocket('udp4');
                    fallback.unref?.();
                    let fallbackFailed = false;
                    const onFallbackErr = ferr => {
                      if (fallbackFailed) return;
                      fallbackFailed = true;
                      try { fallback.close(); } catch {}
                      fail(ferr);
                    };
                    fallback.on('error', onFallbackErr);
                    try {
                      fallback.bind(0, '0.0.0.0', () => {
                        if (fallbackFailed) return;
                        const tempErr = attachTempErr(fallback);
                        fallback.removeListener('error', onFallbackErr);
                        if (settled) { try { fallback.close(); } catch {} return; }
                        settled = true;
                        resolve({ sock: fallback, locked: false, tempErr });
                      });
                    } catch (ferr) {
                      onFallbackErr(ferr);
                    }
                  } catch (e) {
                    fail(e);
                  }
                };
                const onListen = () => {
                  if (sockFailed) return;
                  const tempErr = attachTempErr(sock);
                  sock.removeListener('error', onErr);
                  if (settled) { try { sock.close(); } catch {} return; }
                  settled = true;
                  resolve({ sock, locked: true, tempErr });
                };
                sock.on('error', onErr);
                sock.once('listening', onListen);
                try {
                  sock.bind(pickedPort, '0.0.0.0');
                } catch (err) {
                  onErr(err);
                }
              });
            } catch (err) {
              onProbeErr(err);
            }
          });
        } catch (err) {
          onProbeErr(err);
        }
      };
      tryBind();
    });
    const bindPromise = bindLockedUdp();
    if (closed) {
      bindPromise.then(({ sock }) => { try { sock.close(); } catch {} }, () => {});
      return;
    }
    sessions.add(close);
    sessionCounted = true;
    counters.activeSessions++;
    touchIdle();
    bindPromise.then(({ sock, locked, tempErr }) => {
      bindSettled = true;
      if (closed) { try { sock.close(); } catch {} return; }
      udp = sock;
      udpPortLocked = locked;
      sizeRecvBuffer(udp);
      udp.on('message', (msg, rinfo) => {
        if (closed || closing || socket.destroyed || !socket.writable) return;
        const peerKey = `${rinfo.address}:${rinfo.port}`;
        forwardInbound(msg, rinfo);
        if (udpConnected && udpConnectedPeer && udpConnectedPeer.peerKey === peerKey) {
          udpPrimaryReplied = true;
          disconnectPrimary();
          maybeReleasePrimary();
        }
      });
      udp.on('error', err => {
        if (closed) return;
        if (err?.code === 'ECONNREFUSED' && udpConnectedPeer) {
          emitUnreach(udpConnectedPeer.ip, udpConnectedPeer.port);
          return;
        }
        close();
      });
      if (tempErr) udp.removeListener('error', tempErr);
      drainUdp();
    }, () => {
      bindSettled = true;
      if (!closed) close(closing ? closingCode : undefined);
    });
    const onData = chunk => {
      if (closed || closing) return;
      let frames;
      try { frames = reader.push(chunk); } catch (err) { return close(err?.closeCode); }
      for (const { opcode, data } of frames) {
        if (closed || closing) return;
        if (opcode === 8) {
          const code = data.length >= 2 ? data.readUInt16BE(0) : 1000;
          return beginGracefulClose(code);
        }
        if (opcode === 9) {
          if (!socket.destroyed && socket.writable && socket.writableLength <= MAX_WRITE_BUFFER) {
            try { socket.write(encodeFrame(data, 10)); } catch { return close(); }
          }
          touchIdle();
          continue;
        }
        if (opcode !== 2 || data.length < 6) { if (opcode === 2) counters.droppedPackets++; continue; }
        const port = data.readUInt16BE(4);
        let ip;
        if (allow === relayAllowed) {
          if (port === 0 || !isAllowedIpv4Bytes(data[0], data[1])) { counters.droppedPackets++; continue; }
          ip = `${data[0]}.${data[1]}.${data[2]}.${data[3]}`;
        } else {
          ip = `${data[0]}.${data[1]}.${data[2]}.${data[3]}`;
          if (!allow(ip) || port === 0) { counters.droppedPackets++; continue; }
        }
        const payload = data.subarray(6);
        const peerKey = `${ip}:${port}`;
        if (pendingUdp.length >= MAX_PENDING_UDP || pendingUdpBytes + payload.length > MAX_PENDING_UDP_BYTES) {
          counters.droppedPackets++;
          console.warn(`[udp-relay] pending queue cap reached (count=${pendingUdp.length}, bytes=${pendingUdpBytes}); dropping datagram`);
          pauseRead();
          continue;
        }
        pendingUdp.push({ payload, port, ip, peerKey });
        pendingUdpBytes += payload.length;
        if (inFlightUdp + pendingUdp.length >= MAX_INFLIGHT_UDP) pauseRead();
        drainUdp();
        touchIdle();
      }
    };
    socket.on('data', onData);
    if (head && head.length > 0) onData(head);
  });
  return { stats: () => ({ ...counters }), close: closeAll };
}
