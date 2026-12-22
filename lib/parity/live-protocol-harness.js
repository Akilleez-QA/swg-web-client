// Live Protocol Simulator, Archive Codecs & TANO/SCLT Inspector runtime.
// Pure browser/Node-safe ESM: zero host-only imports, zero Node globals, zero DOM globals,
// zero nondeterministic RNG or wall-clock calls, zero hardcoded host paths.
//
// Reuses existing lib/parity/ modules:
//   - ./protocol-simulator.js (ALL 11 exports & ALL 7 scenarios)
//   - ./iff-format-helpers.js (ALL 7 exports)
//   - ./swg-archive-codecs.js (ArchiveReader, ArchiveWriter & composite codecs)
//   - ./object-baselines.js (OBJECT_TAGS TANO/SCLT, ObjectDeltaAccumulator, parseObjectMessage)
//   - ./index.js (parseParityMessage, parseParityControllerPayload, parseParityObjectMessage,
//       getParityWireOwner, getParityControllerOwner, getParityCoverageSummary)

import { opcode } from '../login.js';
import {
  getParityControllerOwner,
  getParityCoverageSummary,
  getParityWireOwner,
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  ObjectDeltaAccumulator,
  WIRE_TAG_TO_NAME,
  parseObjectMessage,
} from './object-baselines.js';
import {
  SCENARIO_BUILDERS,
  buildAllScenarios,
  buildBazaarSurveyScenario,
  buildChatSocialScenario,
  buildCombatScenario,
  buildIndoorDungeonScenario,
  buildOutdoorWorldScenario,
  buildSpaceFlightScenario,
  buildTradeScenario,
  listScenarios as simListScenarios,
  runScenarioRoundTrip,
} from './protocol-simulator.js';
import {
  buildIffChunk,
  buildIffForm,
  encodeStfTable,
  formatStfToken,
  parseStfTable,
  readSafeCString,
  validateIffStructure,
} from './iff-format-helpers.js';
import {
  ArchiveReader,
  ArchiveWriter,
  readArchiveString,
  readBitArray,
  readBool,
  readChatAvatarId,
  readLocation,
  readNetworkId,
  readQuaternion,
  readStringId,
  readTransform,
  readUnicodeString,
  readVector,
  writeArchiveString,
  writeBitArray,
  writeBool,
  writeChatAvatarId,
  writeLocation,
  writeNetworkId,
  writeQuaternion,
  writeStringId,
  writeTransform,
  writeUnicodeString,
  writeVector,
} from './swg-archive-codecs.js';

const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_SCENE_DESTROY = opcode('SceneDestroyObject');
const OPCODE_CMD_START_SCENE = opcode('CmdStartScene');

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const textEncoder = new TextEncoder();

// Explicit builder dispatch referencing all 7 individual scenario builders
// alongside SCENARIO_BUILDERS from protocol-simulator.js.
const SCENARIO_FACTORIES = Object.freeze({
  'indoor-dungeon': buildIndoorDungeonScenario,
  'outdoor-world': buildOutdoorWorldScenario,
  trade: buildTradeScenario,
  combat: buildCombatScenario,
  'bazaar-survey': buildBazaarSurveyScenario,
  'space-flight': buildSpaceFlightScenario,
  'chat-social': buildChatSocialScenario,
});

const DEFAULT_OPTIONS = Object.freeze({
  maxHistory: 256,
  maxObjects: 128,
  maxGaps: 64,
  maxArchiveFields: 64,
  maxArchiveHistory: 32,
  maxStfHistory: 32,
  maxIffHistory: 32,
  maxHexPreviewBytes: 64,
  maxStfBytes: 1024 * 1024,
  maxStfEntries: 4096,
  maxIffBytes: 1024 * 1024,
  maxIffDepth: 32,
  maxIffChunks: 4096,
  maxSubscribers: 64,
  maxSnapshotDepth: 12,
});

const HARD_CAPS = Object.freeze({
  maxHistory: 4096,
  maxObjects: 2048,
  maxGaps: 256,
  maxArchiveFields: 512,
  maxArchiveHistory: 256,
  maxStfHistory: 256,
  maxIffHistory: 256,
  maxHexPreviewBytes: 256,
  maxStfBytes: 8 * 1024 * 1024,
  maxStfEntries: 50000,
  maxIffBytes: 8 * 1024 * 1024,
  maxIffDepth: 64,
  maxIffChunks: 100000,
  maxSubscribers: 256,
  maxSnapshotDepth: 24,
});

const HEX_CHARS = '0123456789abcdef';

function clampIntOption(raw, fallback, max) {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 1) {
    return fallback;
  }
  return Math.min(raw, max);
}

function resolveOptions(opts) {
  const input = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const resolved = {};
  for (const [key, fallback] of Object.entries(DEFAULT_OPTIONS)) {
    resolved[key] = clampIntOption(
      Object.hasOwn(input, key) ? input[key] : undefined,
      fallback,
      HARD_CAPS[key],
    );
  }
  return Object.freeze(resolved);
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function isValidUint8Array(input) {
  if (!(input instanceof Uint8Array)) return false;
  try {
    const backing = input.buffer;
    if (!backing || backing.detached) return false;
    return true;
  } catch {
    return false;
  }
}

function copyUint8Array(input) {
  if (!isValidUint8Array(input)) return null;
  const out = new Uint8Array(input.byteLength);
  out.set(input);
  return out;
}

function toHex(bytes, maxBytes = bytes.byteLength) {
  const count = Math.min(bytes.byteLength, maxBytes);
  let out = '';
  for (let i = 0; i < count; i += 1) {
    const b = bytes[i];
    out += HEX_CHARS[(b >>> 4) & 0x0f] + HEX_CHARS[b & 0x0f];
    if (i + 1 < count) out += ' ';
  }
  if (bytes.byteLength > count) out += ' ...';
  return out;
}

function toOpcodeHex(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return `0x${(value >>> 0).toString(16).padStart(8, '0')}`;
}

function sanitizeIdKey(rawId) {
  if (typeof rawId === 'string') {
    if (!isSafeKey(rawId)) return null;
    return rawId;
  }
  if (typeof rawId === 'bigint') {
    return rawId.toString();
  }
  if (typeof rawId === 'number' && Number.isFinite(rawId) && Number.isSafeInteger(rawId)) {
    return String(rawId);
  }
  return null;
}

function sanitizeProseArgs(input) {
  if (!input || typeof input !== 'object') return undefined;
  if (input instanceof Map) {
    const safe = new Map();
    for (const [k, v] of input.entries()) {
      if (typeof k !== 'string' || !isSafeKey(k)) continue;
      if (typeof v === 'symbol') continue;
      if (typeof v === 'number' && !Number.isFinite(v)) continue;
      safe.set(k, v);
    }
    return safe;
  }
  if (Array.isArray(input)) return undefined;
  const safe = Object.create(null);
  for (const [k, v] of Object.entries(input)) {
    if (!isSafeKey(k)) continue;
    if (typeof v === 'symbol') continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    safe[k] = v;
  }
  return safe;
}

function deepCloneAndFreeze(val, maxDepth = 12, depth = 0, seen = new WeakSet()) {
  if (val === null || val === undefined) return val;
  const t = typeof val;
  if (t === 'number') return Number.isFinite(val) ? val : null;
  if (t === 'string' || t === 'boolean') return val;
  if (t === 'bigint') return val.toString();
  if (t !== 'object') return null;
  if (depth >= maxDepth || seen.has(val)) return null;

  seen.add(val);
  try {
    if (val instanceof Uint8Array) {
      return Object.freeze({
        kind: 'bytes',
        byteLength: val.byteLength,
        hex: toHex(val, 64),
      });
    }
    if (val instanceof Map) {
      const entries = [];
      for (const [k, v] of val.entries()) {
        if (typeof k === 'string' && FORBIDDEN_KEYS.has(k)) continue;
        entries.push(
          Object.freeze({
            key: deepCloneAndFreeze(k, maxDepth, depth + 1, seen),
            value: deepCloneAndFreeze(v, maxDepth, depth + 1, seen),
          }),
        );
      }
      return Object.freeze(entries);
    }
    if (val instanceof Set) {
      const items = [];
      for (const item of val.values()) {
        items.push(deepCloneAndFreeze(item, maxDepth, depth + 1, seen));
      }
      return Object.freeze(items);
    }
    if (Array.isArray(val)) {
      const out = [];
      for (let i = 0; i < val.length; i += 1) {
        out.push(
          Object.hasOwn(val, i)
            ? deepCloneAndFreeze(val[i], maxDepth, depth + 1, seen)
            : null,
        );
      }
      return Object.freeze(out);
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (!isSafeKey(k)) continue;
      Object.defineProperty(out, k, {
        value: deepCloneAndFreeze(v, maxDepth, depth + 1, seen),
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
    return Object.freeze(out);
  } finally {
    seen.delete(val);
  }
}

function summarizeDecoded(kind, name, decoded, cmCode, wireTag, tagName, packageId) {
  if (!decoded || typeof decoded !== 'object') {
    return name || 'undecoded';
  }
  if (kind === 'object') {
    const label = tagName || wireTag || 'OBJ';
    const fieldCount = decoded.fields && typeof decoded.fields === 'object'
      ? Object.keys(decoded.fields).length
      : 0;
    return `${label} pkg${packageId ?? '?'} target=${decoded.target ?? '?'} (${fieldCount} fields)`;
  }
  if (kind === 'controller') {
    return `CM_${cmCode ?? '?'} (${decoded.type || name || 'payload'})`;
  }
  if (decoded.sceneName) return `scene=${decoded.sceneName}`;
  if (decoded.networkId) return `id=${decoded.networkId}`;
  if (decoded.roomName) return `room=${decoded.roomName}`;
  if (decoded.pageName) return `sui=${decoded.pageName}`;
  if (decoded.type) return decoded.type;
  return name || 'wire';
}

function checkFiniteNumber(val, label) {
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  return val;
}

function checkIntRange(val, min, max, label) {
  checkFiniteNumber(val, label);
  if (!Number.isInteger(val) || val < min || val > max) {
    throw new RangeError(`${label} must be an integer in [${min}, ${max}]`);
  }
  return val;
}

function validateVectorInput(v, label) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new TypeError(`${label} must be an object with finite x, y, z`);
  }
  return {
    x: checkFiniteNumber(v.x, `${label}.x`),
    y: checkFiniteNumber(v.y, `${label}.y`),
    z: checkFiniteNumber(v.z, `${label}.z`),
  };
}

function validateQuaternionInput(q, label) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) {
    throw new TypeError(`${label} must be an object with finite x, y, z, w`);
  }
  return {
    x: checkFiniteNumber(q.x, `${label}.x`),
    y: checkFiniteNumber(q.y, `${label}.y`),
    z: checkFiniteNumber(q.z, `${label}.z`),
    w: checkFiniteNumber(q.w, `${label}.w`),
  };
}

function writeArchiveField(writer, field) {
  const { type, value } = field;
  switch (type) {
    case 'bool':
      if (typeof value !== 'boolean') throw new TypeError('bool value must be boolean');
      writeBool(writer, value);
      return value;
    case 'u8': {
      const n = checkIntRange(value, 0, 0xff, 'u8');
      writer.u8(n);
      return n;
    }
    case 'u16': {
      const n = checkIntRange(value, 0, 0xffff, 'u16');
      writer.u16(n);
      return n;
    }
    case 'u32': {
      const n = checkIntRange(value, 0, 0xffffffff, 'u32');
      writer.u32(n);
      return n;
    }
    case 'i32': {
      const n = checkIntRange(value, -2147483648, 2147483647, 'i32');
      writer.i32(n);
      return n;
    }
    case 'i64': {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new TypeError('i64 value must be finite');
      }
      writer.i64(value);
      return typeof value === 'bigint' ? value.toString() : String(value);
    }
    case 'f32': {
      const n = checkFiniteNumber(value, 'f32');
      if (!Number.isFinite(Math.fround(n))) throw new RangeError('f32 overflow');
      writer.f32(n);
      return Math.fround(n);
    }
    case 'string': {
      if (typeof value !== 'string') throw new TypeError('string value must be string');
      writeArchiveString(writer, value);
      return value;
    }
    case 'unicode': {
      if (typeof value !== 'string') throw new TypeError('unicode value must be string');
      writeUnicodeString(writer, value);
      return value;
    }
    case 'networkId': {
      const idStr = typeof value === 'bigint' ? value.toString() : value;
      if (typeof idStr !== 'string' || !/^-?\d+$/.test(idStr)) {
        throw new TypeError('networkId value must be numeric string or bigint');
      }
      writeNetworkId(writer, idStr);
      return idStr;
    }
    case 'stringId': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('stringId value must be object');
      }
      const normalized = {
        table: typeof value.table === 'string' ? value.table : '',
        textIndex: value.textIndex === undefined ? 0 : checkIntRange(value.textIndex, 0, 0xffffffff, 'stringId.textIndex'),
        text: typeof value.text === 'string' ? value.text : '',
      };
      writeStringId(writer, normalized);
      return normalized;
    }
    case 'vector': {
      const vec = validateVectorInput(value, 'vector');
      writeVector(writer, vec);
      return { x: Math.fround(vec.x), y: Math.fround(vec.y), z: Math.fround(vec.z) };
    }
    case 'quaternion': {
      const q = validateQuaternionInput(value, 'quaternion');
      writeQuaternion(writer, q);
      return { x: Math.fround(q.x), y: Math.fround(q.y), z: Math.fround(q.z), w: Math.fround(q.w) };
    }
    case 'transform': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('transform value must be object');
      }
      const tr = {
        rotation: validateQuaternionInput(value.rotation, 'transform.rotation'),
        position: validateVectorInput(value.position, 'transform.position'),
      };
      writeTransform(writer, tr);
      return {
        rotation: {
          x: Math.fround(tr.rotation.x),
          y: Math.fround(tr.rotation.y),
          z: Math.fround(tr.rotation.z),
          w: Math.fround(tr.rotation.w),
        },
        position: {
          x: Math.fround(tr.position.x),
          y: Math.fround(tr.position.y),
          z: Math.fround(tr.position.z),
        },
      };
    }
    case 'location': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('location value must be object');
      }
      const cellStr = value.cell === undefined ? '0' : (typeof value.cell === 'bigint' ? value.cell.toString() : String(value.cell));
      if (!/^-?\d+$/.test(cellStr)) throw new TypeError('location.cell must be numeric');
      const loc = {
        coordinates: validateVectorInput(value.coordinates, 'location.coordinates'),
        cell: cellStr,
        sceneIdCrc: checkIntRange(value.sceneIdCrc, 0, 0xffffffff, 'location.sceneIdCrc'),
      };
      writeLocation(writer, loc);
      return {
        coordinates: {
          x: Math.fround(loc.coordinates.x),
          y: Math.fround(loc.coordinates.y),
          z: Math.fround(loc.coordinates.z),
        },
        cell: loc.cell,
        sceneIdCrc: loc.sceneIdCrc,
      };
    }
    case 'chatAvatarId': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('chatAvatarId value must be object');
      }
      const avatar = {
        gameCode: typeof value.gameCode === 'string' ? value.gameCode : '',
        cluster: typeof value.cluster === 'string' ? value.cluster : '',
        name: typeof value.name === 'string' ? value.name : '',
      };
      writeChatAvatarId(writer, avatar);
      return avatar;
    }
    case 'bitArray': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('bitArray value must be object');
      }
      const bytes = value.bytes === undefined
        ? new Uint8Array(0)
        : (Array.isArray(value.bytes) ? Uint8Array.from(value.bytes) : copyUint8Array(value.bytes));
      if (!bytes) throw new TypeError('bitArray.bytes must be Uint8Array or byte array');
      const numBits = value.numBits === undefined
        ? bytes.byteLength * 8
        : checkIntRange(value.numBits, 0, bytes.byteLength * 8, 'bitArray.numBits');
      writeBitArray(writer, { numBits, bytes });
      return { numBytes: numBits === 0 ? 0 : bytes.byteLength, numBits, hex: toHex(numBits === 0 ? new Uint8Array(0) : bytes, 64) };
    }
    default:
      throw new TypeError(`Unsupported archive field type: ${String(type)}`);
  }
}

function readArchiveField(reader, type) {
  switch (type) {
    case 'bool':
      return readBool(reader);
    case 'u8':
      return reader.u8();
    case 'u16':
      return reader.u16();
    case 'u32':
      return reader.u32();
    case 'i32':
      return reader.i32();
    case 'i64':
      return reader.i64().toString();
    case 'f32':
      return reader.f32();
    case 'string':
      return readArchiveString(reader);
    case 'unicode':
      return readUnicodeString(reader);
    case 'networkId':
      return readNetworkId(reader);
    case 'stringId':
      return readStringId(reader);
    case 'vector':
      return readVector(reader);
    case 'quaternion':
      return readQuaternion(reader);
    case 'transform':
      return readTransform(reader);
    case 'location':
      return readLocation(reader);
    case 'chatAvatarId':
      return readChatAvatarId(reader);
    case 'bitArray': {
      const ba = readBitArray(reader);
      return { numBytes: ba.numBytes, numBits: ba.numBits, hex: toHex(ba.bytes, 64) };
    }
    default:
      throw new TypeError(`Unsupported archive field type: ${String(type)}`);
  }
}

function valuesEqual(type, written, read) {
  if (type === 'stringId') {
    // Wire StringId decode resets textIndex to 0 and preserves wireTextIndex.
    return written.table === read.table &&
      written.textIndex === read.wireTextIndex &&
      written.text === read.text;
  }
  if (type === 'f32') {
    return Object.is(written, read);
  }
  if (type === 'vector') {
    return Object.is(written.x, read.x) && Object.is(written.y, read.y) && Object.is(written.z, read.z);
  }
  if (type === 'quaternion') {
    return Object.is(written.x, read.x) && Object.is(written.y, read.y) &&
      Object.is(written.z, read.z) && Object.is(written.w, read.w);
  }
  if (type === 'transform') {
    return valuesEqual('quaternion', written.rotation, read.rotation) &&
      valuesEqual('vector', written.position, read.position);
  }
  if (type === 'location') {
    return valuesEqual('vector', written.coordinates, read.coordinates) &&
      written.cell === read.cell && written.sceneIdCrc === read.sceneIdCrc;
  }
  if (type === 'chatAvatarId') {
    return written.gameCode === read.gameCode &&
      written.cluster === read.cluster && written.name === read.name;
  }
  if (type === 'bitArray') {
    return written.numBytes === read.numBytes && written.numBits === read.numBits && written.hex === read.hex;
  }
  return Object.is(written, read);
}

function buildScenarioCatalog() {
  const all = buildAllScenarios();
  const byName = new Map();
  for (const sc of all) {
    byName.set(sc.name, sc);
  }
  const names = simListScenarios();
  const catalog = [];
  for (const name of names) {
    if (!isSafeKey(name) || !Object.hasOwn(SCENARIO_BUILDERS, name) || !Object.hasOwn(SCENARIO_FACTORIES, name)) {
      continue;
    }
    const sc = byName.get(name) ?? SCENARIO_FACTORIES[name]();
    const expectedTags = Array.isArray(sc.expected?.objectTags) ? [...sc.expected.objectTags] : [];
    catalog.push(Object.freeze({
      name: sc.name,
      description: sc.description,
      packetCount: sc.packets.length,
      objectTags: Object.freeze(expectedTags),
      expected: deepCloneAndFreeze(sc.expected ?? {}, 8),
    }));
  }
  return Object.freeze(catalog);
}

function pushBounded(list, item, max) {
  list.push(item);
  if (list.length > max) {
    list.splice(0, list.length - max);
  }
}

export const INSPECTOR_TABS = Object.freeze([
  'scenarios',
  'trace',
  'objects',
  'archive',
]);

export const TRACKED_OBJECT_TAGS = Object.freeze({
  TANO: OBJECT_TAGS.TANO,
  SCLT: OBJECT_TAGS.SCLT,
  CREO: OBJECT_TAGS.CREO,
  PLAY: OBJECT_TAGS.PLAY,
  GRUP: OBJECT_TAGS.GRUP,
});

export function createProtocolHarnessRuntime(opts) {
  const config = resolveOptions(opts);
  const scenarioCatalog = buildScenarioCatalog();
  const scenarioNames = Object.freeze(scenarioCatalog.map((s) => s.name));
  const coverageSummary = getParityCoverageSummary();

  let accumulator = new ObjectDeltaAccumulator({
    maxObjects: config.maxObjects,
    maxGaps: config.maxGaps,
  });
  let extObjects = new Map();
  let objectPackages = new Map();
  let destroyedIds = new Set();
  let history = [];
  let archiveHistory = [];
  let stfHistory = [];
  let iffHistory = [];
  let subscribers = new Set();
  let activeScenario = null;
  let activeScenarioName = null;
  let activeScene = null;
  let stepCursor = 0;
  let lastRoundTrip = null;
  let lastError = null;
  let seqCounter = 0;
  let stats = {
    totalPackets: 0,
    decodedPackets: 0,
    failedPackets: 0,
    objectPackets: 0,
    controllerPackets: 0,
    wirePackets: 0,
    scenariosRun: 0,
    archiveRoundTrips: 0,
    stfDecodes: 0,
    iffChecks: 0,
  };

  function recordObjectPackage(targetKey, packageId) {
    if (!targetKey || !Number.isInteger(packageId)) return;
    let set = objectPackages.get(targetKey);
    if (!set) {
      set = new Set();
      objectPackages.set(targetKey, set);
      while (objectPackages.size > config.maxObjects) {
        const oldest = objectPackages.keys().next().value;
        objectPackages.delete(oldest);
      }
    }
    set.add(packageId);
  }

  function recordExtObject(msg) {
    const targetKey = sanitizeIdKey(msg.target);
    if (!targetKey) return;
    let entry = extObjects.get(targetKey);
    if (!entry) {
      entry = {
        id: targetKey,
        wireTag: msg.wireTag,
        tagName: msg.tagName || (Object.hasOwn(WIRE_TAG_TO_NAME, msg.wireTag) ? WIRE_TAG_TO_NAME[msg.wireTag] : null),
        supported: Boolean(msg.supported),
        lastType: msg.type,
        packages: new Set(),
        fieldKeys: new Set(),
        updateCount: 0,
      };
      extObjects.set(targetKey, entry);
      while (extObjects.size > config.maxObjects) {
        const oldest = extObjects.keys().next().value;
        extObjects.delete(oldest);
      }
    }
    entry.lastType = msg.type;
    entry.updateCount += 1;
    if (Number.isInteger(msg.packageId)) entry.packages.add(msg.packageId);
    if (msg.fields && typeof msg.fields === 'object') {
      for (const k of Object.keys(msg.fields)) {
        if (!isSafeKey(k)) continue;
        entry.fieldKeys.add(k);
        if (entry.fieldKeys.size >= 64) break;
      }
    }
  }

  function buildObjectStateInternal(targetKey) {
    if (!targetKey) return null;
    const accObj = accumulator.getObject(targetKey);
    if (accObj) {
      const pkgs = objectPackages.get(targetKey);
      return deepCloneAndFreeze({
        id: accObj.id,
        wireTag: accObj.wireTag,
        tagName: accObj.tagName,
        supported: true,
        destroyed: destroyedIds.has(targetKey),
        fields: accObj.fields,
        gaps: accObj.gaps,
        packages: pkgs ? [...pkgs].sort((a, b) => a - b) : [],
      }, config.maxSnapshotDepth);
    }
    const ext = extObjects.get(targetKey);
    if (ext) {
      return deepCloneAndFreeze({
        id: ext.id,
        wireTag: ext.wireTag,
        tagName: ext.tagName,
        supported: ext.supported,
        destroyed: destroyedIds.has(targetKey),
        fields: {
          lastType: ext.lastType,
          updateCount: ext.updateCount,
          fieldKeys: [...ext.fieldKeys],
        },
        gaps: [],
        packages: [...ext.packages].sort((a, b) => a - b),
      }, config.maxSnapshotDepth);
    }
    return null;
  }

  function buildSnapshot() {
    const accIds = accumulator.listObjectIds();
    const accIdSet = new Set(accIds);
    const objects = [];
    const tagCounts = {
      [OBJECT_TAGS.TANO]: 0,
      [OBJECT_TAGS.SCLT]: 0,
    };
    const tagNameCounts = {
      TANO: 0,
      SCLT: 0,
    };
    const tanoIds = [];
    const scltIds = [];

    for (const id of accIds) {
      const obj = buildObjectStateInternal(id);
      if (!obj) continue;
      objects.push(obj);
      const tagName = obj.tagName || 'UNKNOWN';
      if (isSafeKey(tagName)) {
        tagNameCounts[tagName] = (tagNameCounts[tagName] ?? 0) + 1;
      }
      if (obj.wireTag === OBJECT_TAGS.TANO) {
        tagCounts[OBJECT_TAGS.TANO] += 1;
        tanoIds.push(obj.id);
      } else if (obj.wireTag === OBJECT_TAGS.SCLT) {
        tagCounts[OBJECT_TAGS.SCLT] += 1;
        scltIds.push(obj.id);
      }
    }

    for (const id of extObjects.keys()) {
      if (accIdSet.has(id)) continue;
      const obj = buildObjectStateInternal(id);
      if (!obj) continue;
      objects.push(obj);
      const tagName = obj.tagName || 'UNKNOWN';
      if (isSafeKey(tagName)) {
        tagNameCounts[tagName] = (tagNameCounts[tagName] ?? 0) + 1;
      }
    }

    const totalScenarioPackets = activeScenario ? activeScenario.packets.length : 0;

    return deepCloneAndFreeze({
      coverage: coverageSummary,
      baselinePackageIds: BASELINE_PACKAGE_IDS,
      tabs: INSPECTOR_TABS,
      scenarios: scenarioCatalog,
      activeScenario: activeScenarioName,
      activeScene,
      stepCursor,
      totalScenarioPackets,
      scenarioComplete: Boolean(activeScenario && stepCursor >= totalScenarioPackets),
      lastRoundTrip,
      lastError,
      stats: { ...stats },
      history,
      objects,
      tanoIds,
      scltIds,
      tanoCount: tanoIds.length,
      scltCount: scltIds.length,
      tagCounts,
      tagNameCounts,
      destroyedIds: [...destroyedIds],
      archiveHistory,
      stfHistory,
      iffHistory,
    }, config.maxSnapshotDepth);
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate misbehaving subscriber callbacks.
      }
    }
  }

  function processPacketInternal(rawBytes, meta = {}) {
    const {
      source = 'manual',
      scenario = null,
      declaredName = null,
      silent = false,
      objectOnly = false,
    } = meta;

    if (!isValidUint8Array(rawBytes)) {
      lastError = 'invalid_packet';
      return Object.freeze({
        ok: false,
        error: 'invalid_packet',
        opcode: null,
        name: declaredName,
        owner: null,
        kind: objectOnly ? 'object' : 'unknown',
        decoded: null,
      });
    }

    const copy = copyUint8Array(rawBytes);
    seqCounter += 1;
    const seq = seqCounter;
    stats.totalPackets += 1;

    let wireMemberCount = null;
    let wireOpcode = null;
    let kind = 'wire';
    let owner = null;
    let name = declaredName;
    let cmCode = null;
    let wireTag = null;
    let tagName = null;
    let packageId = null;
    let decoded = null;
    let accApplied = false;
    let error = null;

    if (copy.byteLength < 6) {
      error = 'packet_too_short';
      kind = objectOnly ? 'object' : 'unknown';
    } else {
      const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
      wireMemberCount = view.getUint16(0, true);
      wireOpcode = view.getUint32(2, true);

      try {
        if (wireOpcode === OPCODE_BASELINES || wireOpcode === OPCODE_DELTAS) {
          kind = 'object';
          stats.objectPackets += 1;
          name = name || (wireOpcode === OPCODE_BASELINES ? 'BaselinesMessage' : 'DeltasMessage');
          if (wireMemberCount !== 5 || copy.byteLength < 18) {
            error = 'invalid_object_envelope';
          } else {
            const parsed = parseParityObjectMessage(copy);
            if (!parsed) {
              error = 'unsupported_object_tag';
              const tb = copy.subarray(14, 18);
              wireTag = String.fromCharCode(tb[0], tb[1], tb[2], tb[3]);
              tagName = Object.hasOwn(WIRE_TAG_TO_NAME, wireTag) ? WIRE_TAG_TO_NAME[wireTag] : null;
              packageId = copy[18];
            } else {
              decoded = parsed;
              wireTag = parsed.wireTag;
              tagName = parsed.tagName || (Object.hasOwn(WIRE_TAG_TO_NAME, wireTag) ? WIRE_TAG_TO_NAME[wireTag] : null);
              packageId = parsed.packageId;
              const targetKey = sanitizeIdKey(parsed.target);
              owner = (
                wireTag === OBJECT_TAGS.CREO ||
                wireTag === OBJECT_TAGS.TANO ||
                wireTag === OBJECT_TAGS.PLAY ||
                wireTag === OBJECT_TAGS.SCLT ||
                wireTag === OBJECT_TAGS.GRUP
              )
                ? 'object-baselines'
                : 'parity-object-dispatch';

              if (targetKey && parsed.supported) {
                recordObjectPackage(targetKey, packageId);
                if (owner === 'object-baselines') {
                  const baseMsg = parseObjectMessage(copy);
                  if (baseMsg) {
                    accApplied = accumulator.apply(baseMsg);
                  }
                } else {
                  recordExtObject(parsed);
                }
              }
            }
          }
        } else if (objectOnly) {
          kind = 'object';
          error = 'not_object_message';
        } else if (wireOpcode === OPCODE_OBJ_CONTROLLER) {
          kind = 'controller';
          stats.controllerPackets += 1;
          name = name || 'ObjControllerMessage';
          if (wireMemberCount !== 5 || copy.byteLength < 26) {
            error = 'invalid_controller_envelope';
          } else {
            cmCode = view.getInt32(10, true);
            owner = getParityControllerOwner(cmCode);
            const payload = copy.subarray(26);
            decoded = parseParityControllerPayload(cmCode, payload);
            if (!decoded) {
              error = 'unsupported_controller_code';
            }
          }
        } else {
          kind = 'wire';
          stats.wirePackets += 1;
          owner = getParityWireOwner(wireOpcode);
          decoded = parseParityMessage(copy);
          if (!decoded) {
            error = 'unsupported_wire_opcode';
          } else {
            name = name || decoded.type || 'GameNetworkMessage';
            if (wireOpcode === OPCODE_SCENE_DESTROY && decoded.networkId !== undefined) {
              const idKey = sanitizeIdKey(decoded.networkId);
              if (idKey) destroyedIds.add(idKey);
            } else if (wireOpcode === OPCODE_CMD_START_SCENE && typeof decoded.sceneName === 'string') {
              activeScene = decoded.sceneName;
            }
          }
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }

    const ok = error === null && decoded !== null;
    if (ok) {
      stats.decodedPackets += 1;
      lastError = null;
    } else {
      stats.failedPackets += 1;
      lastError = error || 'decode_failed';
    }

    const traceEntry = deepCloneAndFreeze({
      seq,
      source,
      scenario,
      name: name || (wireOpcode !== null ? toOpcodeHex(wireOpcode) : 'unknown'),
      opcode: wireOpcode,
      opcodeHex: toOpcodeHex(wireOpcode),
      owner,
      kind,
      cmCode,
      wireTag,
      tagName,
      packageId,
      byteLength: copy.byteLength,
      hexPreview: toHex(copy, config.maxHexPreviewBytes),
      ok,
      error,
      summary: ok
        ? summarizeDecoded(kind, name, decoded, cmCode, wireTag, tagName, packageId)
        : (error || 'decode_failed'),
    }, 8);

    pushBounded(history, traceEntry, config.maxHistory);

    if (!silent) notify();

    if (objectOnly) {
      const targetKey = decoded ? sanitizeIdKey(decoded.target) : null;
      return deepCloneAndFreeze({
        ok,
        type: decoded?.type ?? null,
        target: targetKey,
        wireTag,
        tagName,
        packageId,
        supported: Boolean(decoded?.supported),
        applied: accApplied || Boolean(targetKey && extObjects.has(targetKey)),
        objectState: targetKey ? buildObjectStateInternal(targetKey) : null,
        error,
      }, config.maxSnapshotDepth);
    }

    return deepCloneAndFreeze({
      ok,
      seq,
      kind,
      name: traceEntry.name,
      opcode: wireOpcode,
      opcodeHex: traceEntry.opcodeHex,
      owner,
      cmCode,
      wireTag,
      tagName,
      packageId,
      applied: accApplied,
      decoded,
      error,
    }, config.maxSnapshotDepth);
  }

  function resetObjectState() {
    accumulator = new ObjectDeltaAccumulator({
      maxObjects: config.maxObjects,
      maxGaps: config.maxGaps,
    });
    extObjects = new Map();
    objectPackages = new Map();
    destroyedIds = new Set();
    activeScene = null;
  }

  function loadScenarioByName(name) {
    if (typeof name !== 'string' || !isSafeKey(name) || !Object.hasOwn(SCENARIO_FACTORIES, name)) {
      return null;
    }
    return SCENARIO_FACTORIES[name]();
  }

  function listScenarios() {
    return scenarioNames;
  }

  function runScenario(name) {
    const scenario = loadScenarioByName(name);
    if (!scenario) {
      lastError = 'unknown_scenario';
      notify();
      return Object.freeze({
        ok: false,
        name: typeof name === 'string' ? name : null,
        error: 'unknown_scenario',
        total: 0,
        decoded: 0,
        failed: 0,
        errors: Object.freeze([]),
      });
    }

    resetObjectState();
    history = [];
    activeScenario = scenario;
    activeScenarioName = scenario.name;
    stepCursor = 0;

    const roundTrip = runScenarioRoundTrip(scenario);
    const stepResults = [];
    let decodedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < scenario.packets.length; i += 1) {
      const pkt = scenario.packets[i];
      const res = processPacketInternal(pkt.bytes, {
        source: 'scenario',
        scenario: scenario.name,
        declaredName: pkt.name,
        silent: true,
      });
      stepResults.push(res);
      if (res.ok) decodedCount += 1;
      else failedCount += 1;
    }

    stepCursor = scenario.packets.length;
    stats.scenariosRun += 1;

    lastRoundTrip = deepCloneAndFreeze({
      name: roundTrip.name,
      total: roundTrip.total,
      decoded: roundTrip.decoded,
      failed: roundTrip.failed,
      opcodes: roundTrip.opcodes.map((op) => ({ opcode: op, hex: toOpcodeHex(op) })),
      errors: roundTrip.errors,
    }, 8);

    const out = deepCloneAndFreeze({
      ok: failedCount === 0 && roundTrip.failed === 0,
      name: scenario.name,
      description: scenario.description,
      total: scenario.packets.length,
      decoded: decodedCount,
      failed: failedCount,
      roundTrip: lastRoundTrip,
      expected: scenario.expected ?? {},
      activeScene,
      tanoIds: accumulator.listObjectIds().filter((id) => accumulator.getObject(id)?.wireTag === OBJECT_TAGS.TANO),
      scltIds: accumulator.listObjectIds().filter((id) => accumulator.getObject(id)?.wireTag === OBJECT_TAGS.SCLT),
    }, 10);

    notify();
    return out;
  }

  function stepNext() {
    if (!activeScenario) {
      const defaultName = scenarioNames[0];
      const loaded = loadScenarioByName(defaultName);
      if (!loaded) {
        lastError = 'no_scenarios';
        notify();
        return Object.freeze({ ok: false, done: true, error: 'no_scenarios' });
      }
      activeScenario = loaded;
      activeScenarioName = loaded.name;
      stepCursor = 0;
    }

    const total = activeScenario.packets.length;
    if (stepCursor >= total) {
      return Object.freeze({
        ok: false,
        done: true,
        scenario: activeScenarioName,
        index: stepCursor,
        total,
        error: 'scenario_complete',
      });
    }

    const idx = stepCursor;
    const pkt = activeScenario.packets[idx];
    stepCursor += 1;

    const entry = processPacketInternal(pkt.bytes, {
      source: 'step',
      scenario: activeScenarioName,
      declaredName: pkt.name,
      silent: false,
    });

    return deepCloneAndFreeze({
      ok: entry.ok,
      done: stepCursor >= total,
      scenario: activeScenarioName,
      index: idx,
      total,
      entry,
    }, 10);
  }

  function applyPacket(bytes) {
    return processPacketInternal(bytes, { source: 'manual', silent: false });
  }

  function applyObjectPacket(bytes) {
    return processPacketInternal(bytes, { source: 'object', silent: false, objectOnly: true });
  }

  function roundTripIff(spec) {
    const formType = typeof spec.formType === 'string' ? spec.formType : 'SWGH';
    const rawChunks = Array.isArray(spec.chunks) ? spec.chunks : [];
    const maxDepth = clampIntOption(spec.maxDepth, config.maxIffDepth, HARD_CAPS.maxIffDepth);
    const maxChunks = clampIntOption(spec.maxChunks, config.maxIffChunks, HARD_CAPS.maxIffChunks);
    const maxBytes = clampIntOption(spec.maxBytes, config.maxIffBytes, HARD_CAPS.maxIffBytes);

    if (rawChunks.length > config.maxArchiveFields) {
      throw new RangeError(`IFF chunk count exceeds cap (${config.maxArchiveFields})`);
    }

    const builtChunks = [];
    const cstrings = [];
    for (let i = 0; i < rawChunks.length; i += 1) {
      if (!Object.hasOwn(rawChunks, i)) {
        throw new TypeError('IFF chunks array must be dense');
      }
      const ch = rawChunks[i];
      if (!ch || typeof ch !== 'object' || Array.isArray(ch)) {
        throw new TypeError('IFF chunk descriptor must be an object');
      }
      let payload;
      if (ch.bytes !== undefined) {
        payload = copyUint8Array(ch.bytes);
        if (!payload) throw new TypeError('IFF chunk bytes must be Uint8Array');
      } else if (typeof ch.cstring === 'string') {
        const encoded = textEncoder.encode(ch.cstring);
        payload = new Uint8Array(encoded.byteLength + 1);
        payload.set(encoded, 0);
        payload[encoded.byteLength] = 0;
        const cap = ch.maxLength === undefined
          ? payload.byteLength
          : checkIntRange(ch.maxLength, 1, maxBytes, 'cstring.maxLength');
        const readBack = readSafeCString(payload, 0, cap, {
          requireNull: ch.requireNull !== false,
        });
        cstrings.push({
          tag: ch.tag,
          input: ch.cstring,
          result: readBack,
        });
      } else if (typeof ch.text === 'string') {
        payload = textEncoder.encode(ch.text);
      } else {
        payload = new Uint8Array(0);
      }
      builtChunks.push(buildIffChunk(ch.tag, payload));
    }

    const formBytes = buildIffForm(formType, builtChunks);
    const validation = validateIffStructure(formBytes, {
      maxDepth,
      maxChunks,
      maxBytes,
      requirePrintableTags: spec.requirePrintableTags !== false,
    });

    stats.iffChecks += 1;
    const record = deepCloneAndFreeze({
      ok: validation.ok && cstrings.every((c) => c.result.ok),
      kind: 'iff',
      formType,
      byteLength: formBytes.byteLength,
      hex: toHex(formBytes, config.maxHexPreviewBytes),
      validation,
      cstrings,
      errors: validation.errors,
    }, 10);

    pushBounded(iffHistory, record, config.maxIffHistory);
    notify();
    return record;
  }

  function roundTripStf(spec) {
    const rawEntries = spec.entries ?? [];
    const version = spec.version === undefined ? 1 : spec.version;
    const encoded = encodeStfTable(rawEntries, {
      version,
      ...(spec.nextUid !== undefined ? { nextUid: spec.nextUid } : {}),
    });
    const parsed = parseStfTable(encoded, {
      maxBytes: config.maxStfBytes,
      maxEntries: config.maxStfEntries,
    });

    const safeArgs = sanitizeProseArgs(spec.proseArgs);
    const previewKey = typeof spec.previewKey === 'string' && isSafeKey(spec.previewKey)
      ? spec.previewKey
      : (parsed.rawEntries[0]?.key ?? '');
    const preview = previewKey
      ? formatStfToken(parsed.entries, previewKey, safeArgs)
      : '';

    const entries = [];
    if (parsed.ok) {
      for (const item of parsed.rawEntries) {
        if (!isSafeKey(item.key)) continue;
        entries.push({
          id: item.id,
          crc: item.crc,
          key: item.key,
          value: item.value,
          formatted: formatStfToken(parsed.entries, item.key, safeArgs),
        });
      }
    }

    stats.stfDecodes += 1;
    const record = deepCloneAndFreeze({
      ok: parsed.ok,
      kind: 'stf',
      byteLength: encoded.byteLength,
      hex: toHex(encoded, config.maxHexPreviewBytes),
      version: parsed.version,
      nextUid: parsed.nextUid,
      count: parsed.count,
      entries,
      previewKey,
      preview,
      error: parsed.error,
    }, 10);

    pushBounded(stfHistory, record, config.maxStfHistory);
    notify();
    return record;
  }

  function roundTripArchive(spec) {
    try {
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
        throw new TypeError('roundTripArchive requires a spec object');
      }

      if (spec.kind === 'iff') {
        return roundTripIff(spec);
      }
      if (spec.kind === 'stf') {
        return roundTripStf(spec);
      }
      if (spec.kind !== undefined && spec.kind !== 'archive') {
        throw new TypeError(`Unsupported roundTripArchive kind: ${String(spec.kind)}`);
      }

      const rawFields = spec.fields;
      if (!Array.isArray(rawFields)) {
        throw new TypeError('roundTripArchive fields must be a dense array');
      }
      if (rawFields.length > config.maxArchiveFields) {
        throw new RangeError(`Field count exceeds cap (${config.maxArchiveFields})`);
      }

      const writer = new ArchiveWriter();
      const writtenFields = [];
      for (let i = 0; i < rawFields.length; i += 1) {
        if (!Object.hasOwn(rawFields, i)) {
          throw new TypeError('Archive fields array must be dense');
        }
        const field = rawFields[i];
        if (!field || typeof field !== 'object' || Array.isArray(field)) {
          throw new TypeError('Archive field entry must be an object');
        }
        if (field.name !== undefined && !isSafeKey(field.name)) {
          throw new TypeError('Forbidden or invalid archive field name');
        }
        const normalized = writeArchiveField(writer, field);
        writtenFields.push({
          name: field.name ?? `field_${i}`,
          type: field.type,
          written: normalized,
        });
      }

      const bytes = writer.toUint8Array();
      const reader = new ArchiveReader(bytes);
      const comparedFields = [];
      let allMatched = true;

      for (let i = 0; i < writtenFields.length; i += 1) {
        const wf = writtenFields[i];
        const readVal = readArchiveField(reader, wf.type);
        const matched = valuesEqual(wf.type, wf.written, readVal);
        if (!matched) allMatched = false;
        comparedFields.push({
          name: wf.name,
          type: wf.type,
          written: wf.written,
          read: readVal,
          matched,
        });
      }
      reader.assertEnd();

      stats.archiveRoundTrips += 1;
      const record = deepCloneAndFreeze({
        ok: allMatched,
        kind: 'archive',
        byteLength: bytes.byteLength,
        remaining: reader.remaining,
        hex: toHex(bytes, config.maxHexPreviewBytes),
        matched: allMatched,
        fields: comparedFields,
        errors: [],
      }, 10);

      pushBounded(archiveHistory, record, config.maxArchiveHistory);
      notify();
      return record;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      const failed = deepCloneAndFreeze({
        ok: false,
        kind: spec?.kind === 'iff' || spec?.kind === 'stf' ? spec.kind : 'archive',
        byteLength: 0,
        hex: '',
        matched: false,
        fields: [],
        errors: [msg],
      }, 8);
      if (failed.kind === 'iff') pushBounded(iffHistory, failed, config.maxIffHistory);
      else if (failed.kind === 'stf') pushBounded(stfHistory, failed, config.maxStfHistory);
      else pushBounded(archiveHistory, failed, config.maxArchiveHistory);
      notify();
      return failed;
    }
  }

  function decodeStf(bytes, decodeOpts) {
    if (!isValidUint8Array(bytes)) {
      lastError = 'invalid_stf_bytes';
      const fail = deepCloneAndFreeze({
        ok: false,
        version: null,
        nextUid: null,
        count: 0,
        entries: [],
        preview: '',
        byteLength: 0,
        hex: '',
        error: 'invalid_stf_bytes',
      }, 8);
      pushBounded(stfHistory, fail, config.maxStfHistory);
      notify();
      return fail;
    }

    const copy = copyUint8Array(bytes);
    const dOpts = decodeOpts && typeof decodeOpts === 'object' ? decodeOpts : {};
    const parsed = parseStfTable(copy, {
      maxBytes: clampIntOption(dOpts.maxBytes, config.maxStfBytes, HARD_CAPS.maxStfBytes),
      maxEntries: clampIntOption(dOpts.maxEntries, config.maxStfEntries, HARD_CAPS.maxStfEntries),
    });

    const safeArgs = sanitizeProseArgs(dOpts.proseArgs);
    const entries = [];
    if (parsed.ok) {
      for (const item of parsed.rawEntries) {
        if (!isSafeKey(item.key)) continue;
        entries.push({
          id: item.id,
          crc: item.crc,
          key: item.key,
          value: item.value,
          formatted: formatStfToken(parsed.entries, item.key, safeArgs),
        });
      }
    }

    const previewKey = typeof dOpts.previewKey === 'string' && isSafeKey(dOpts.previewKey)
      ? dOpts.previewKey
      : (entries[0]?.key ?? '');
    const preview = parsed.ok && previewKey
      ? formatStfToken(parsed.entries, previewKey, safeArgs)
      : '';

    stats.stfDecodes += 1;
    if (!parsed.ok) lastError = parsed.error || 'stf_decode_failed';
    else lastError = null;

    const record = deepCloneAndFreeze({
      ok: parsed.ok,
      version: parsed.version,
      nextUid: parsed.nextUid,
      count: parsed.count,
      entries,
      previewKey,
      preview,
      byteLength: copy.byteLength,
      hex: toHex(copy, config.maxHexPreviewBytes),
      error: parsed.error,
    }, 10);

    pushBounded(stfHistory, record, config.maxStfHistory);
    notify();
    return record;
  }

  function getObjectState(objectId) {
    const key = sanitizeIdKey(objectId);
    if (!key) return null;
    return buildObjectStateInternal(key);
  }

  function clearHistory() {
    history = [];
    resetObjectState();
    stepCursor = 0;
    lastRoundTrip = null;
    lastError = null;
    notify();
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (subscribers.size >= config.maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError(`Subscriber cap exceeded (${config.maxSubscribers})`);
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    history = [];
    archiveHistory = [];
    stfHistory = [];
    iffHistory = [];
    resetObjectState();
    activeScenario = null;
    activeScenarioName = null;
    stepCursor = 0;
    lastRoundTrip = null;
    lastError = null;
    seqCounter = 0;
    stats = {
      totalPackets: 0,
      decodedPackets: 0,
      failedPackets: 0,
      objectPackets: 0,
      controllerPackets: 0,
      wirePackets: 0,
      scenariosRun: 0,
      archiveRoundTrips: 0,
      stfDecodes: 0,
      iffChecks: 0,
    };
    notify();
  }

  return Object.freeze({
    listScenarios,
    runScenario,
    stepNext,
    applyPacket,
    applyObjectPacket,
    roundTripArchive,
    decodeStf,
    getObjectState,
    clearHistory,
    getSnapshot,
    subscribe,
    reset,
  });
}
