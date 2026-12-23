// The one login message the gateway reads: LoginClusterStatus, for the addresses of the server's game servers.
// Unlike the outer datagrams these fields are little endian, even on Linux x64.
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

export class LoginError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Crc::calculate, distinct from the reflected CRC32 on UDP datagrams.
export function opcode(name) {
  if (typeof name !== 'string') throw new TypeError('opcode name must be a string');
  let crc = -1;
  for (let i = 0; i < name.length; i++) {
    const byte = name.charCodeAt(i) & 0xff;
    crc ^= byte << 24;
    for (let j = 0; j < 8; j++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  return ~crc >>> 0;
}

const LOGIN_CLUSTER_STATUS = opcode('LoginClusterStatus');

function asPacketBytes(packet) {
  if (!(packet instanceof Uint8Array)) throw new LoginError('protocol');
  try {
    const backing = packet.buffer;
    if (!backing || backing.detached) throw new LoginError('protocol');
    const { byteOffset, byteLength } = packet;
    const bytes =
      typeof Buffer !== 'undefined'
        ? (Buffer.isBuffer(packet)
          ? packet
          : Buffer.from(backing, byteOffset, byteLength))
        : (Object.getPrototypeOf(packet) === Uint8Array.prototype
          ? packet
          : new Uint8Array(backing, byteOffset, byteLength));
    return { bytes, backing, byteOffset, byteLength };
  } catch {
    throw new LoginError('protocol');
  }
}

export class Reader {
  pos = 0;
  #view;
  constructor(packet) {
    const { bytes, backing, byteOffset, byteLength } = asPacketBytes(packet);
    this.packet = bytes;
    this.#view = new DataView(backing, byteOffset, byteLength);
  }
  #range(n) {
    if (!Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(this.pos) || this.pos < 0) {
      throw new LoginError('protocol');
    }
    const end = this.pos + n;
    if (end > this.packet.length) throw new LoginError('protocol');
    const start = this.pos;
    this.pos = end;
    return start;
  }
  take(n) {
    const start = this.#range(n);
    return this.packet.subarray(start, this.pos);
  }
  u16() { return this.#view.getUint16(this.#range(2), true); }
  u32() { return this.#view.getUint32(this.#range(4), true); }
  byte() { return this.#view.getUint8(this.#range(1)); }
  text() {
    const n = this.u16();
    const len = n === 65535 ? this.u32() : n;
    const start = this.#range(len);
    return utf8Decoder.decode(this.packet.subarray(start, this.pos));
  }
  array(readItem) {
    const length = this.u32();
    if (length > 1024) throw new LoginError('protocol');
    return Array.from({ length }, readItem);
  }
}

// Read the address and skip the rest of a galaxy's row.
function readAddress(r) {
  r.take(4); // galaxy
  const address = r.text();
  // port, ping port, players online, population, slots, time zone, status, then recommendation, player and trial limits
  r.take(2 + 2 + 4 + 4 + 4 + 4 + 4 + 9);
  return address;
}

// SWG-Source adds two booleans per galaxy. Parse the entire array with one
// layout at a time so that a partial record cannot shift the next galaxy.
function readAddresses(r) {
  const start = r.pos;
  for (const extended of [false, true]) {
    r.pos = start;
    try {
      const addresses = r.array(() => {
        const address = readAddress(r);
        if (extended && (r.byte() > 1 || r.byte() > 1)) throw new LoginError('protocol');
        return address;
      });
      if (r.pos === r.packet.length) return addresses;
    } catch (error) {
      if (!(error instanceof LoginError) || extended) throw error;
    }
  }
  throw new LoginError('protocol');
}

// The ConnectionServer addresses a LoginClusterStatus names (lib/server-named.js).
// Anything else, or a message that does not parse, names none.
export function clusterAddresses(packet) {
  try {
    const r = new Reader(packet);
    r.u16();
    if (r.u32() !== LOGIN_CLUSTER_STATUS) return [];
    return [...new Set(readAddresses(r))].filter(a => a.length > 0 && a.length <= 253);
  } catch {
    return [];
  }
}
