// Byte-accurate standalone encoders and strict decoders for SWG environment
// GameNetworkMessages (little-endian AutoByteStream framing).
// Browser/Node-safe ESM (Uint8Array + DataView only; zero Buffer/Node APIs).
//
// C++ references (under native/source/):
//   - engine/shared/library/sharedNetworkMessages/src/shared/clientGameServer/ServerTimeMessage.{h,cpp}
//       memberCount=2: int64 timeSeconds
//   - engine/shared/library/sharedNetworkMessages/src/shared/clientGameServer/ServerWeatherMessage.{h,cpp}
//       memberCount=3: int32 m_index, Vector m_windVelocity_w (float32 x, y, z)
//   - engine/client/library/clientGame/src/shared/network/GameNetwork.cpp:114,201-207
//       ServerNowEpochTime = GenericValueTypeMessage<int32>
//       memberCount=2: int32 value (epoch)
//
// Byte-for-byte compatible with lib/world-messages.js:380-383.
import { opcode, Reader, LoginError } from '../login.js';

export const ENVIRONMENT_MESSAGE_NAMES = Object.freeze([
  'ServerTimeMessage',
  'ServerWeatherMessage',
  'ServerNowEpochTime',
]);

export const ENVIRONMENT_OPCODES = Object.freeze(
  Object.fromEntries(ENVIRONMENT_MESSAGE_NAMES.map((name) => [name, opcode(name)])),
);

const OPCODE_TO_NAME = new Map(
  ENVIRONMENT_MESSAGE_NAMES.map((name) => [ENVIRONMENT_OPCODES[name], name]),
);

const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

function protocolError() {
  return new LoginError('protocol');
}

function invalidError() {
  return new LoginError('invalid');
}

function asBytes(packet) {
  if (!(packet instanceof Uint8Array)) throw protocolError();
  try {
    const backing = packet.buffer;
    if (backing?.detached) throw protocolError();
    return Buffer.isBuffer(packet)
      ? packet
      : Buffer.from(backing, packet.byteOffset, packet.byteLength);
  } catch {
    throw protocolError();
  }
}

function readHeader(packet, expectedName, expectedMembers) {
  const bytes = asBytes(packet);
  const r = new Reader(bytes);
  const members = r.u16();
  const cmd = r.u32();
  if (members !== expectedMembers || cmd !== ENVIRONMENT_OPCODES[expectedName]) {
    throw protocolError();
  }
  return { r, length: bytes.byteLength };
}

function assertEnd(r, length) {
  if (r.pos !== length) throw protocolError();
}

function encI32(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < INT32_MIN || value > INT32_MAX) {
    throw invalidError();
  }
  const out = new Uint8Array(4);
  new DataView(out.buffer).setInt32(0, value, true);
  return out;
}

function encI64(value) {
  let big;
  if (typeof value === 'bigint') {
    big = value;
  } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const digits = (value.startsWith('-') ? value.slice(1) : value).replace(/^0+/, '');
    if (digits.length === 0) return new Uint8Array(8);
    if (digits.length > 19) throw invalidError();
    big = BigInt(value);
  } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
    big = BigInt(value);
  } else {
    throw invalidError();
  }
  if (big < INT64_MIN || big > INT64_MAX) throw invalidError();
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, big, true);
  return out;
}

function buildMessage(name, memberFields) {
  let total = 6;
  for (const field of memberFields) total += field.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint16(0, memberFields.length + 1, true);
  view.setUint32(2, ENVIRONMENT_OPCODES[name], true);
  let offset = 6;
  for (const field of memberFields) {
    out.set(field, offset);
    offset += field.byteLength;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. ServerTimeMessage (memberCount = 2: int64 timeSeconds)
// ---------------------------------------------------------------------------
export function parseServerTimeMessage(packet) {
  const { r, length } = readHeader(packet, 'ServerTimeMessage', 2);
  const timeSeconds = r.id();
  assertEnd(r, length);
  return { type: 'ServerTimeMessage', timeSeconds };
}

export function encodeServerTimeMessage(input) {
  const value = input && typeof input === 'object' ? input.timeSeconds : input;
  return buildMessage('ServerTimeMessage', [encI64(value)]);
}

// ---------------------------------------------------------------------------
// 2. ServerWeatherMessage (memberCount = 3: int32 index, Vector windVelocity_w)
// ---------------------------------------------------------------------------
export function parseServerWeatherMessage(packet) {
  const { r, length } = readHeader(packet, 'ServerWeatherMessage', 3);
  const index = r.int();
  const windVelocity = { x: r.float(), y: r.float(), z: r.float() };
  assertEnd(r, length);
  return { type: 'ServerWeatherMessage', index, windVelocity };
}

function encVector(vec) {
  if (!vec || typeof vec !== 'object') throw invalidError();
  const out = new Uint8Array(12);
  const view = new DataView(out.buffer);
  for (const [i, value] of [vec.x, vec.y, vec.z].entries()) {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
      throw invalidError();
    }
    view.setFloat32(i * 4, value, true);
  }
  return out;
}

export function encodeServerWeatherMessage(input) {
  if (!input || typeof input !== 'object') throw invalidError();
  const { index, windVelocity } = input;
  return buildMessage('ServerWeatherMessage', [
    encI32(index),
    encVector(windVelocity),
  ]);
}

// ---------------------------------------------------------------------------
// 3. ServerNowEpochTime (memberCount = 2: GenericValueTypeMessage<int32> epoch)
// ---------------------------------------------------------------------------
export function parseServerNowEpochTime(packet) {
  const { r, length } = readHeader(packet, 'ServerNowEpochTime', 2);
  const epoch = r.int();
  assertEnd(r, length);
  return { type: 'ServerNowEpochTime', epoch };
}

export function encodeServerNowEpochTime(input) {
  const value = input && typeof input === 'object' ? input.epoch : input;
  return buildMessage('ServerNowEpochTime', [encI32(value)]);
}

const PARSERS = {
  ServerTimeMessage: parseServerTimeMessage,
  ServerWeatherMessage: parseServerWeatherMessage,
  ServerNowEpochTime: parseServerNowEpochTime,
};

export function parseEnvironmentMessage(packet) {
  const bytes = asBytes(packet);
  if (bytes.byteLength < 6) throw protocolError();
  const r = new Reader(bytes);
  r.u16();
  const cmd = r.u32();
  const name = OPCODE_TO_NAME.get(cmd);
  if (!name) return undefined;
  return PARSERS[name](bytes);
}
