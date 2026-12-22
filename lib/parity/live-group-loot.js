// Live Group, Loot Rules & Loot Lottery runtime wired directly to:
//   - GroupPartyModel (ui-mediators-wave2.js)
//   - LootLotteryModel (ui-mediators-tier6.js)
//   - GRUP BaselinesMessage/DeltasMessage accumulator (object-baselines.js)
//   - group-quest-messages.js wire codec dispatcher
//   - Unified parity dispatchers (lib/parity/index.js)
//
// Browser/Node-safe ESM: uses only Uint8Array/DataView, zero node:* imports, zero host paths.

import { opcode, Reader, LoginError } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
  parseParityObjectMessage,
} from './index.js';
import {
  OBJECT_TAGS,
  ObjectDeltaAccumulator,
} from './object-baselines.js';
import {
  GROUP_QUEST_MESSAGE_NAMES,
  parseGroupQuestMessage,
} from './group-quest-messages.js';
import {
  GroupPartyModel,
  SWG_GROUP_LIMITS,
  SWG_GROUP_LOOT_RULES,
} from './ui-mediators-wave2.js';
import {
  LootLotteryModel,
  SWG_LOTTERY_LIMITS,
} from './ui-mediators-tier6.js';

export const LOOT_RULES = Object.freeze({
  FREE_FOR_ALL: 'freeForAll',
  MASTER_LOOTER: 'masterLooter',
  LOTTERY: 'lottery',
  RANDOM: 'random',
});

const RULE_TO_WIRE = Object.freeze({
  [LOOT_RULES.FREE_FOR_ALL]: 0,
  [LOOT_RULES.MASTER_LOOTER]: 1,
  [LOOT_RULES.LOTTERY]: 2,
  [LOOT_RULES.RANDOM]: 3,
});

const WIRE_TO_RULE = Object.freeze([
  LOOT_RULES.FREE_FOR_ALL,
  LOOT_RULES.MASTER_LOOTER,
  LOOT_RULES.LOTTERY,
  LOOT_RULES.RANDOM,
]);

const RULE_ALIASES = Object.freeze({
  freeforall: LOOT_RULES.FREE_FOR_ALL,
  free_for_all: LOOT_RULES.FREE_FOR_ALL,
  ffa: LOOT_RULES.FREE_FOR_ALL,
  ff: LOOT_RULES.FREE_FOR_ALL,
  masterlooter: LOOT_RULES.MASTER_LOOTER,
  master_looter: LOOT_RULES.MASTER_LOOTER,
  master: LOOT_RULES.MASTER_LOOTER,
  ml: LOOT_RULES.MASTER_LOOTER,
  lottery: LOOT_RULES.LOTTERY,
  lo: LOOT_RULES.LOTTERY,
  random: LOOT_RULES.RANDOM,
  rn: LOOT_RULES.RANDOM,
});

const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26; // u16(2) + u32(4) + flags(4) + code(4) + target(8) + value(4)

const CM_GROUP_DISBAND = 350;
const CM_GROUP_OPEN_LOTTERY = 1085;
const CM_GROUP_CLOSE_LOTTERY = 1086;
const CM_GROUP_LOTTERY_HEARTBEAT = 1087;
const CM_GROUP_LOTTERY_CLOSE_RESULTS = 1088;
const CM_SHOW_LOOT_BOX = 1212;

const CM_FLAG_SEND = 0x00000001;
const CM_FLAG_RELIABLE = 0x00000002;
const CM_FLAG_DEST_SERVER = 0x00000100;

const GROUP_QUEST_OPCODE_SET = new Set(GROUP_QUEST_MESSAGE_NAMES.map((name) => opcode(name)));
const GROUP_QUEST_NAME_SET = new Set(GROUP_QUEST_MESSAGE_NAMES);

const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const NUMERIC_ID_RE = /^\d{1,20}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function toBytes(input) {
  if (!(input instanceof Uint8Array)) throw new LoginError('protocol');
  const backing = input.buffer;
  if (backing?.detached) throw new LoginError('protocol');
  return new Uint8Array(backing, input.byteOffset, input.byteLength);
}

function normalizeId(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value === 0n ? null : value.toString();
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value === 0) return null;
    return String(Math.trunc(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '0') return null;
    return trimmed;
  }
  return null;
}

function clonePlain(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 12) return null;
  if (ArrayBuffer.isView(value)) {
    return value instanceof Uint8Array ? value.slice() : value;
  }
  if (Array.isArray(value)) return value.map((item) => clonePlain(item, depth + 1));
  if (value instanceof Map) {
    const out = {};
    for (const [k, v] of value) {
      const sk = String(k);
      if (FORBIDDEN_KEYS.has(sk)) continue;
      out[sk] = clonePlain(v, depth + 1);
    }
    return out;
  }
  if (value instanceof Set) {
    return [...value].map((item) => clonePlain(item, depth + 1));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = clonePlain(v, depth + 1);
  }
  return out;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value)) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function toSafeKey(value, fallback = null) {
  const s = typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint'
    ? String(value).trim()
    : '';
  if (!s || FORBIDDEN_KEYS.has(s)) return fallback;
  if (SAFE_KEY_RE.test(s)) return s;
  const cleaned = s.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned)) return fallback;
  return cleaned;
}

function toBigIntOrNull(value) {
  if (typeof value === 'bigint') return value >= 0n ? value : 0n;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (NUMERIC_ID_RE.test(trimmed)) {
      try {
        return BigInt(trimmed);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function normalizeLootRule(rule) {
  if (typeof rule === 'number' && Number.isInteger(rule)) {
    return rule >= 0 && rule < WIRE_TO_RULE.length ? WIRE_TO_RULE[rule] : null;
  }
  if (typeof rule === 'string') {
    const trimmed = rule.trim();
    if (Object.hasOwn(RULE_TO_WIRE, trimmed)) return trimmed;
    const lowered = trimmed.toLowerCase();
    if (Object.hasOwn(RULE_ALIASES, lowered)) return RULE_ALIASES[lowered];
    if (NUMERIC_ID_RE.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isInteger(n) && n >= 0 && n < WIRE_TO_RULE.length) return WIRE_TO_RULE[n];
    }
  }
  return null;
}

function encodeLotteryCloseResultsPacket(containerId, selectedIds, actorId) {
  const cid = toBigIntOrNull(containerId);
  const tid = toBigIntOrNull(actorId) ?? 0n;
  if (cid === null) return null;
  const itemBigInts = [];
  for (const id of selectedIds) {
    const bi = toBigIntOrNull(id);
    if (bi === null) return null;
    itemBigInts.push(bi);
  }
  const payloadLen = 8 + 4 + itemBigInts.length * 8;
  const out = new Uint8Array(OBJ_CONTROLLER_HEADER_BYTES + payloadLen);
  const dv = new DataView(out.buffer);
  let pos = 0;
  dv.setUint16(pos, 5, true); pos += 2;
  dv.setUint32(pos, OPCODE_OBJ_CONTROLLER, true); pos += 4;
  dv.setUint32(pos, CM_FLAG_SEND | CM_FLAG_RELIABLE | CM_FLAG_DEST_SERVER, true); pos += 4;
  dv.setInt32(pos, CM_GROUP_LOTTERY_CLOSE_RESULTS, true); pos += 4;
  dv.setBigUint64(pos, tid, true); pos += 8;
  dv.setFloat32(pos, 0, true); pos += 4;
  dv.setBigUint64(pos, cid, true); pos += 8;
  dv.setInt32(pos, itemBigInts.length, true); pos += 4;
  for (const bi of itemBigInts) {
    dv.setBigUint64(pos, bi, true);
    pos += 8;
  }
  return out;
}

function decodeObjControllerEnvelope(bytes) {
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
    throw new LoginError('protocol');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const memberCount = dv.getUint16(0, true);
  if (memberCount !== 5) throw new LoginError('protocol');
  const r = new Reader(bytes);
  r.u16(); // memberCount
  r.u32(); // opcode
  const flags = r.u32();
  const code = r.int();
  const target = r.id();
  const value = r.float();
  const payload = parseParityControllerPayload(code, r);
  return {
    type: 'ObjControllerMessage',
    flags,
    code,
    target,
    value,
    decoded: payload !== undefined && payload !== null,
    payload: payload ?? null,
  };
}

function normalizeLotteryItems(items) {
  const src = Array.isArray(items) ? items : [];
  const limit = Math.min(src.length, SWG_LOTTERY_LIMITS.maxItems);
  const out = [];
  const metaByKey = new Map();
  for (let i = 0; i < limit; i += 1) {
    if (!Object.hasOwn(src, i)) continue;
    const raw = src[i];
    if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'bigint') {
      const id = String(raw).trim();
      const key = toSafeKey(id);
      if (!key || metaByKey.has(key)) continue;
      const meta = { id, key, name: id, template: '', count: 1 };
      metaByKey.set(key, meta);
      out.push(meta);
    } else if (raw && typeof raw === 'object') {
      const rawId = raw.id ?? raw.itemId ?? raw.key;
      const id = rawId !== undefined && rawId !== null ? String(rawId).trim() : '';
      const key = toSafeKey(raw.key ?? id);
      if (!key || metaByKey.has(key)) continue;
      const meta = {
        id: id || key,
        key,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 64) : (id || key),
        template: typeof raw.template === 'string' ? raw.template.slice(0, 128) : '',
        count: Number.isInteger(raw.count) && raw.count > 0 ? raw.count : 1,
      };
      metaByKey.set(key, meta);
      out.push(meta);
    }
  }
  return { list: out, metaByKey };
}

function makeEmptyStats() {
  return {
    packetsApplied: 0,
    messagesApplied: 0,
    deltasApplied: 0,
    unknownPackets: 0,
  };
}

export function createGroupLootRuntime(opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  let lastNow = 0;
  const clockFn = typeof cfg.clock === 'function' ? cfg.clock : () => lastNow;
  const maxObjects = Number.isInteger(cfg.maxObjects) && cfg.maxObjects > 0 ? cfg.maxObjects : 64;
  const maxLotteries = Number.isInteger(cfg.maxLotteries) && cfg.maxLotteries > 0 ? cfg.maxLotteries : 32;
  const inviteTtlMs = Number.isFinite(cfg.inviteTtlMs) && cfg.inviteTtlMs >= 1000
    ? cfg.inviteTtlMs
    : SWG_GROUP_LIMITS.defaultInviteTtlMs;
  const defaultWindowMs = Number.isFinite(cfg.lotteryWindowMs) && cfg.lotteryWindowMs >= 1000
    ? cfg.lotteryWindowMs
    : SWG_LOTTERY_LIMITS.windowDurationMs;
  const localPlayerId = toSafeKey(cfg.playerId ?? cfg.localPlayerId ?? 'self', 'self');

  const subscribers = new Set();

  let accumulator = new ObjectDeltaAccumulator({ maxObjects });
  let groupModel = new GroupPartyModel({ inviteTtlMs, clock: clockFn });
  let groupId = null;
  let groupName = '';
  let groupLevel = 0;
  let formationNameCrc = 0;
  let shipFormationMembers = [];
  let pickupTimer = null;
  let pickupLocation = null;
  let currentLootRule = LOOT_RULES.FREE_FOR_ALL;
  let currentMasterLooterId = null;
  let currentLeaderId = null;
  let memberIdsByKey = new Map();
  let gaps = [];

  let lotteries = new Map();
  let activeLotteryId = null;
  let lastEvent = null;
  let lastGroupQuestMessage = null;
  let stats = makeEmptyStats();

  function readNow() {
    const value = Number(clockFn());
    if (Number.isFinite(value)) {
      lastNow = value;
      return value;
    }
    return lastNow;
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function resolveMemberKey(memberId) {
    const norm = normalizeId(memberId);
    if (!norm) return null;
    const safe = toSafeKey(norm);
    if (!safe) return null;
    return safe;
  }

  function clampLevel(raw, fallback = 1) {
    if (!Number.isInteger(raw)) return fallback;
    return Math.min(90, Math.max(1, raw));
  }

  function evictOldLotteries(incomingKey) {
    if (lotteries.has(incomingKey)) return;
    while (lotteries.size >= maxLotteries) {
      let evictKey = null;
      for (const [k, s] of lotteries.entries()) {
        if (s.closed && s.containerId !== activeLotteryId) {
          evictKey = k;
          break;
        }
      }
      if (evictKey === null) {
        for (const [k, s] of lotteries.entries()) {
          if (s.containerId !== activeLotteryId) {
            evictKey = k;
            break;
          }
        }
      }
      if (evictKey === null) {
        evictKey = lotteries.keys().next().value;
      }
      if (evictKey === undefined || evictKey === null) break;
      lotteries.delete(evictKey);
    }
  }

  function rebuildGroupFromMembers(memberEntries, { preserveLeader = true, levelHint = 0 } = {}) {
    const prevLeader = preserveLeader ? currentLeaderId : null;
    const prevLeaderKey = prevLeader ? resolveMemberKey(prevLeader) : null;
    const prevLootRule = currentLootRule;
    const prevMasterKey = currentMasterLooterId ? resolveMemberKey(currentMasterLooterId) : null;

    const nextModel = new GroupPartyModel({ inviteTtlMs, clock: clockFn });
    const nextIds = new Map();
    const level = clampLevel(levelHint, clampLevel(groupLevel, 1));

    for (const entry of memberEntries) {
      const rawId = normalizeId(entry?.networkId ?? entry?.id ?? entry?.key);
      if (!rawId) continue;
      const key = toSafeKey(rawId);
      if (!key || nextIds.has(key)) continue;
      const name = typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : rawId;
      const added = nextModel.addMember({
        key,
        name,
        level: clampLevel(entry?.level, level),
        profession: typeof entry?.profession === 'string' ? entry.profession : '',
        online: entry?.online !== false,
      });
      if (added.ok) nextIds.set(key, rawId);
    }

    if (prevLeaderKey && nextIds.has(prevLeaderKey)) {
      nextModel.setLeader(prevLeaderKey);
    }

    if (prevLootRule === LOOT_RULES.MASTER_LOOTER) {
      if (prevMasterKey && nextIds.has(prevMasterKey)) {
        nextModel.setLootRule(LOOT_RULES.MASTER_LOOTER, { masterLooterKey: prevMasterKey });
      } else if (nextIds.size > 0) {
        nextModel.setLootRule(LOOT_RULES.MASTER_LOOTER);
      } else {
        nextModel.setLootRule(LOOT_RULES.FREE_FOR_ALL);
      }
    } else {
      nextModel.setLootRule(prevLootRule);
    }

    groupModel = nextModel;
    memberIdsByKey = nextIds;
    const snap = groupModel.getSnapshot({ now: readNow() });
    currentLeaderId = snap.leaderKey ? (memberIdsByKey.get(snap.leaderKey) ?? snap.leaderKey) : null;
    currentMasterLooterId = snap.masterLooterKey
      ? (memberIdsByKey.get(snap.masterLooterKey) ?? snap.masterLooterKey)
      : null;
    currentLootRule = snap.lootRule;
  }

  function syncFromGroupObject(targetId, rawFields) {
    const obj = accumulator.getObject(targetId);
    if (!obj || obj.wireTag !== OBJECT_TAGS.GRUP) return false;

    groupId = obj.id;
    const f = obj.fields;
    gaps = Array.isArray(obj.gaps) ? obj.gaps.map((g) => ({ ...g })) : [];

    if (typeof f.groupName === 'string') groupName = f.groupName;
    if (Number.isInteger(f.groupLevel)) groupLevel = clampLevel(f.groupLevel, 1);
    if (Number.isInteger(f.formationNameCrc)) formationNameCrc = f.formationNameCrc;
    if (f.groupShipFormationMembers && Array.isArray(f.groupShipFormationMembers.values)) {
      shipFormationMembers = f.groupShipFormationMembers.values.map((entry) => ({
        shipId: normalizeId(entry?.shipId) ?? '0',
        formationSlot: Number.isInteger(entry?.formationSlot) ? entry.formationSlot : 0,
      }));
    }
    if (Array.isArray(f.groupPickupTimerServerEpoch) && f.groupPickupTimerServerEpoch.length === 2) {
      pickupTimer = [f.groupPickupTimerServerEpoch[0], f.groupPickupTimerServerEpoch[1]];
    }
    if (f.groupPickupLocation && typeof f.groupPickupLocation === 'object') {
      const pos = f.groupPickupLocation.position ?? {};
      pickupLocation = {
        planet: typeof f.groupPickupLocation.planet === 'string' ? f.groupPickupLocation.planet : '',
        position: {
          x: Number.isFinite(pos.x) ? pos.x : 0,
          y: Number.isFinite(pos.y) ? pos.y : 0,
          z: Number.isFinite(pos.z) ? pos.z : 0,
        },
      };
    }

    if (rawFields && Object.hasOwn(rawFields, 'groupMembers')) {
      const values = f.groupMembers && Array.isArray(f.groupMembers.values)
        ? f.groupMembers.values
        : [];
      rebuildGroupFromMembers(values, { preserveLeader: true, levelHint: groupLevel });
    }

    if (rawFields && Object.hasOwn(rawFields, 'lootRule')) {
      const rule = normalizeLootRule(rawFields.lootRule);
      if (rule) {
        const masterId = Object.hasOwn(rawFields, 'lootMaster')
          ? normalizeId(rawFields.lootMaster)
          : currentMasterLooterId;
        const masterKey = masterId ? resolveMemberKey(masterId) : undefined;
        const optsArg = rule === LOOT_RULES.MASTER_LOOTER && masterKey && memberIdsByKey.has(masterKey)
          ? { masterLooterKey: masterKey }
          : undefined;
        const res = groupModel.setLootRule(rule, optsArg);
        if (res.ok) {
          currentLootRule = rule;
          const gSnap = groupModel.getSnapshot({ now: readNow() });
          currentMasterLooterId = gSnap.masterLooterKey
            ? (memberIdsByKey.get(gSnap.masterLooterKey) ?? gSnap.masterLooterKey)
            : null;
        }
      }
    }

    if (rawFields && Object.hasOwn(rawFields, 'lootMaster')) {
      const lmId = normalizeId(rawFields.lootMaster);
      if (!lmId) {
        if (currentLootRule === LOOT_RULES.MASTER_LOOTER) {
          groupModel.setLootRule(LOOT_RULES.FREE_FOR_ALL);
          currentLootRule = LOOT_RULES.FREE_FOR_ALL;
        }
        currentMasterLooterId = null;
      } else {
        const lmKey = resolveMemberKey(lmId);
        if (lmKey && memberIdsByKey.has(lmKey)) {
          const targetRule = Object.hasOwn(rawFields, 'lootRule')
            ? (normalizeLootRule(rawFields.lootRule) ?? LOOT_RULES.MASTER_LOOTER)
            : LOOT_RULES.MASTER_LOOTER;
          if (targetRule === LOOT_RULES.MASTER_LOOTER) {
            groupModel.setLootRule(LOOT_RULES.MASTER_LOOTER, { masterLooterKey: lmKey });
            currentLootRule = LOOT_RULES.MASTER_LOOTER;
            currentMasterLooterId = memberIdsByKey.get(lmKey) ?? lmId;
          }
        }
      }
    }

    return true;
  }

  function clearGroup() {
    groupModel = new GroupPartyModel({ inviteTtlMs, clock: clockFn });
    memberIdsByKey.clear();
    groupId = null;
    groupName = '';
    groupLevel = 0;
    formationNameCrc = 0;
    shipFormationMembers = [];
    pickupTimer = null;
    pickupLocation = null;
    currentLeaderId = null;
    currentMasterLooterId = null;
    currentLootRule = LOOT_RULES.FREE_FOR_ALL;
    gaps = [];
  }

  function getOrCreateLotterySession(containerId, now) {
    const rawId = containerId !== undefined && containerId !== null ? String(containerId).trim() : '';
    const key = toSafeKey(rawId || 'lottery', 'lottery');
    let session = lotteries.get(key);
    if (!session) {
      session = {
        containerId: rawId || key,
        key,
        model: new LootLotteryModel({ windowDurationMs: defaultWindowMs, clock: clockFn }),
        metaByKey: new Map(),
        openedAtMs: now,
        deadlineMs: null,
        heartbeatAtMs: null,
        submitted: false,
        submittedItems: [],
        closed: false,
        winnerByKey: new Map(),
      };
      evictOldLotteries(key);
      lotteries.set(key, session);
    }
    return session;
  }

  function serializeLotterySession(session, now) {
    const results = session.model.getResults({ now });
    const expired = session.deadlineMs !== null ? now >= session.deadlineMs : results.expired;
    const remainingMs = session.deadlineMs !== null
      ? Math.max(0, session.deadlineMs - now)
      : results.remainingMs;
    const items = results.items.map((item) => {
      const meta = session.metaByKey.get(item.key);
      const selected = item.entrants.includes(localPlayerId);
      return Object.freeze({
        id: meta?.id ?? item.key,
        key: item.key,
        name: meta?.name ?? item.name,
        template: meta?.template ?? '',
        count: meta?.count ?? 1,
        selected,
        entrants: item.entrants,
        winnerKey: item.winnerKey,
      });
    });
    const selectedItemIds = items.filter((item) => item.selected).map((item) => item.id);
    return Object.freeze({
      containerId: session.containerId,
      key: session.key,
      active: !session.closed && !session.submitted && !expired,
      closed: session.closed,
      submitted: session.submitted,
      submittedItems: Object.freeze([...session.submittedItems]),
      resolved: results.resolved,
      expired,
      openedAtMs: session.openedAtMs,
      deadlineMs: session.deadlineMs,
      remainingMs,
      heartbeatAtMs: session.heartbeatAtMs,
      items: Object.freeze(items),
      selectedItemIds: Object.freeze(selectedItemIds),
    });
  }

  function setLootRule(rule, masterLooterOpt) {
    const normalized = normalizeLootRule(rule);
    if (!normalized) {
      return { ok: false, code: 'invalid_loot_rule', message: 'Unsupported loot rule.' };
    }
    let optsArg;
    if (normalized === LOOT_RULES.MASTER_LOOTER) {
      const rawMl = masterLooterOpt && typeof masterLooterOpt === 'object'
        ? (masterLooterOpt.masterLooterKey ?? masterLooterOpt.masterLooterId)
        : masterLooterOpt;
      if (rawMl !== undefined) {
        const key = resolveMemberKey(rawMl);
        if (!key || !memberIdsByKey.has(key)) {
          return { ok: false, code: 'unknown_member', message: 'Master looter must be a group member.' };
        }
        optsArg = { masterLooterKey: key };
      } else if (currentMasterLooterId) {
        const curKey = resolveMemberKey(currentMasterLooterId);
        if (curKey && memberIdsByKey.has(curKey)) {
          optsArg = { masterLooterKey: curKey };
        }
      }
    }

    const res = groupModel.setLootRule(normalized, optsArg);
    if (!res.ok) return res;

    currentLootRule = normalized;
    const gSnap = groupModel.getSnapshot({ now: readNow() });
    currentMasterLooterId = gSnap.masterLooterKey
      ? (memberIdsByKey.get(gSnap.masterLooterKey) ?? gSnap.masterLooterKey)
      : null;
    lastEvent = `lootRule:${normalized}`;
    notify();
    return {
      ok: true,
      lootRule: currentLootRule,
      lootCode: SWG_GROUP_LOOT_RULES[currentLootRule],
      wireLootRule: RULE_TO_WIRE[currentLootRule],
      masterLooterId: currentMasterLooterId,
    };
  }

  function setMasterLooter(memberId) {
    const norm = normalizeId(memberId);
    if (!norm) {
      if (currentLootRule === LOOT_RULES.MASTER_LOOTER) {
        groupModel.setLootRule(LOOT_RULES.FREE_FOR_ALL);
        currentLootRule = LOOT_RULES.FREE_FOR_ALL;
      }
      currentMasterLooterId = null;
      lastEvent = 'masterLooter:cleared';
      notify();
      return {
        ok: true,
        masterLooterId: null,
        lootRule: currentLootRule,
      };
    }

    const key = resolveMemberKey(norm);
    if (!key || !memberIdsByKey.has(key)) {
      return { ok: false, code: 'unknown_member', message: 'Master looter must be a group member.' };
    }
    const res = groupModel.setLootRule(LOOT_RULES.MASTER_LOOTER, { masterLooterKey: key });
    if (!res.ok) return res;

    currentLootRule = LOOT_RULES.MASTER_LOOTER;
    currentMasterLooterId = memberIdsByKey.get(key) ?? norm;
    lastEvent = `masterLooter:${currentMasterLooterId}`;
    notify();
    return {
      ok: true,
      masterLooterId: currentMasterLooterId,
      lootRule: currentLootRule,
      lootCode: SWG_GROUP_LOOT_RULES[currentLootRule],
      wireLootRule: RULE_TO_WIRE[currentLootRule],
    };
  }

  function openLottery(containerId, items = [], deadlineMs) {
    const now = readNow();
    const key = toSafeKey(containerId ?? 'lottery', 'lottery');
    const rawId = containerId !== undefined && containerId !== null ? String(containerId).trim() : key;
    const hasDeadline = typeof deadlineMs === 'number' && Number.isFinite(deadlineMs);
    const resolvedDeadline = hasDeadline ? deadlineMs : now + defaultWindowMs;
    const windowDurationMs = Math.max(1000, resolvedDeadline - now);

    const { list, metaByKey } = normalizeLotteryItems(items);
    const model = new LootLotteryModel({ windowDurationMs, clock: clockFn });
    model.openLottery(
      list.map((item) => ({ key: item.key, name: item.name })),
      { now },
    );

    const session = {
      containerId: rawId || key,
      key,
      model,
      metaByKey,
      openedAtMs: now,
      deadlineMs: resolvedDeadline,
      heartbeatAtMs: now,
      submitted: false,
      submittedItems: [],
      closed: false,
      winnerByKey: new Map(),
    };
    evictOldLotteries(key);
    lotteries.set(key, session);
    activeLotteryId = session.containerId;
    lastEvent = `lottery:open:${session.containerId}`;
    notify();
    return serializeLotterySession(session, now);
  }

  function toggleLotteryItem(containerId, itemId, want) {
    const now = readNow();
    const key = toSafeKey(containerId);
    const session = key ? lotteries.get(key) : undefined;
    if (!session) {
      return { ok: false, code: 'unknown_lottery', message: 'Lottery window not found.' };
    }
    if (session.closed) {
      return { ok: false, code: 'closed', message: 'Lottery window is closed.' };
    }
    if (session.submitted) {
      return { ok: false, code: 'already_submitted', message: 'Lottery choices already submitted.' };
    }
    if (session.deadlineMs !== null && now >= session.deadlineMs) {
      return { ok: false, code: 'expired', message: 'Lottery window has expired.' };
    }
    const itemKey = toSafeKey(itemId);
    if (!itemKey || !session.metaByKey.has(itemKey)) {
      return { ok: false, code: 'unknown_item', message: 'Loot item not found.' };
    }
    const desired = Boolean(want);
    const res = session.model.toggleSelection(localPlayerId, itemKey, desired, { now });
    if (!res.ok) return res;

    lastEvent = `lottery:toggle:${session.containerId}:${itemKey}:${desired ? 'want' : 'pass'}`;
    notify();
    const meta = session.metaByKey.get(itemKey);
    return {
      ok: true,
      containerId: session.containerId,
      itemId: meta?.id ?? itemKey,
      want: desired,
      count: res.count,
    };
  }

  function submitLotteryChoice(containerId) {
    const now = readNow();
    const key = toSafeKey(containerId);
    const session = key ? lotteries.get(key) : undefined;
    if (!session) {
      return { ok: false, code: 'unknown_lottery', message: 'Lottery window not found.' };
    }
    if (session.submitted) {
      return {
        ok: false,
        code: 'already_submitted',
        containerId: session.containerId,
        selectedItems: [...session.submittedItems],
      };
    }
    if (session.closed) {
      return { ok: false, code: 'closed', message: 'Lottery window is closed.' };
    }
    if (session.deadlineMs !== null && now >= session.deadlineMs) {
      return { ok: false, code: 'expired', message: 'Lottery window has expired.' };
    }

    const view = serializeLotterySession(session, now);
    const selectedItems = [...view.selectedItemIds];
    session.submitted = true;
    session.submittedItems = selectedItems;
    const packet = encodeLotteryCloseResultsPacket(session.containerId, selectedItems, localPlayerId);
    lastEvent = `lottery:submit:${session.containerId}`;
    notify();
    return {
      ok: true,
      containerId: session.containerId,
      selectedItems,
      packet,
    };
  }

  function applyControllerMessage(envelope) {
    const { code, target, payload } = envelope;
    const now = readNow();

    switch (code) {
      case CM_GROUP_DISBAND: {
        clearGroup();
        lastEvent = 'group:disband';
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group', event: lastEvent };
      }

      case CM_GROUP_OPEN_LOTTERY: {
        const cid = normalizeId(payload?.id ?? target) ?? 'lottery';
        const key = toSafeKey(cid, 'lottery');
        if (!lotteries.has(key)) {
          openLottery(cid, [], now + defaultWindowMs);
        } else {
          const session = lotteries.get(key);
          const reopenedModel = new LootLotteryModel({ windowDurationMs: defaultWindowMs, clock: clockFn });
          const existingItems = [...session.metaByKey.values()].map((item) => ({ key: item.key, name: item.name }));
          reopenedModel.openLottery(existingItems, { now });
          session.model = reopenedModel;
          session.openedAtMs = now;
          session.deadlineMs = now + defaultWindowMs;
          session.winnerByKey = new Map();
          session.closed = false;
          session.submitted = false;
          session.submittedItems = [];
          session.heartbeatAtMs = now;
          activeLotteryId = session.containerId;
          lastEvent = `lottery:open:${session.containerId}`;
          notify();
        }
        stats.messagesApplied += 1;
        return { applied: true, domain: 'lottery', event: lastEvent, containerId: cid };
      }

      case CM_GROUP_CLOSE_LOTTERY: {
        const cid = normalizeId(payload?.id ?? target);
        const key = cid ? toSafeKey(cid) : null;
        const session = key ? lotteries.get(key) : undefined;
        if (!session) {
          return { applied: false, domain: 'lottery', reason: 'unknown_lottery' };
        }
        session.closed = true;
        session.model.resolve(() => 0);
        if (activeLotteryId === session.containerId) activeLotteryId = null;
        lastEvent = `lottery:close:${session.containerId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'lottery', event: lastEvent, containerId: session.containerId };
      }

      case CM_GROUP_LOTTERY_HEARTBEAT: {
        const cid = normalizeId(payload?.id ?? target);
        const session = getOrCreateLotterySession(cid ?? 'lottery', now);
        session.heartbeatAtMs = now;
        lastEvent = `lottery:heartbeat:${session.containerId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'lottery', event: lastEvent, containerId: session.containerId };
      }

      case CM_GROUP_LOTTERY_CLOSE_RESULTS: {
        const cid = normalizeId(payload?.containerId ?? target) ?? 'lottery';
        const key = toSafeKey(cid, 'lottery');
        const session = lotteries.get(key) ?? getOrCreateLotterySession(cid, now);
        const selectedRaw = Array.isArray(payload?.selectedItems) ? payload.selectedItems : [];
        const selected = [];
        for (const rawItemId of selectedRaw) {
          const itemId = normalizeId(rawItemId);
          if (!itemId) continue;
          const itemKey = toSafeKey(itemId);
          if (!itemKey) continue;
          selected.push(itemId);
          if (session.metaByKey.has(itemKey) && !session.submitted && !session.closed) {
            session.model.toggleSelection(localPlayerId, itemKey, true, { now });
          }
        }
        session.submitted = true;
        session.submittedItems = selected;
        session.closed = true;
        if (activeLotteryId === session.containerId) activeLotteryId = null;
        lastEvent = `lottery:results:${session.containerId}`;
        stats.messagesApplied += 1;
        notify();
        return {
          applied: true,
          domain: 'lottery',
          event: lastEvent,
          containerId: session.containerId,
          selectedItems: selected,
        };
      }

      case CM_SHOW_LOOT_BOX: {
        const cid = normalizeId(target) ?? 'lootbox';
        const items = Array.isArray(payload?.items) ? payload.items : [];
        const opened = openLottery(cid, items, now + defaultWindowMs);
        stats.messagesApplied += 1;
        return { applied: true, domain: 'lootBox', event: lastEvent, containerId: opened.containerId };
      }

      default:
        return { applied: false, domain: 'controller', reason: 'unhandled', code };
    }
  }

  function applyPacket(bytes) {
    const buf = toBytes(bytes);
    if (buf.byteLength < 6) throw new LoginError('protocol');
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const cmd = dv.getUint32(2, true);

    if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
      const parsed = parseParityObjectMessage(buf);
      if (!parsed || parsed.tagName !== 'GRUP' || !parsed.supported) {
        stats.unknownPackets += 1;
        return { applied: false, reason: 'unsupportedObject' };
      }
      const ok = accumulator.apply(parsed);
      if (!ok) {
        stats.unknownPackets += 1;
        return { applied: false, reason: 'accumulatorRejected' };
      }
      syncFromGroupObject(parsed.target, parsed.fields);
      stats.packetsApplied += 1;
      if (cmd === OPCODE_DELTAS) stats.deltasApplied += 1;
      lastEvent = `GRUP:${cmd === OPCODE_DELTAS ? 'delta' : 'baseline'}:${parsed.packageId}`;
      notify();
      return { applied: true, domain: 'group', message: parsed };
    }

    if (cmd === OPCODE_OBJ_CONTROLLER) {
      const envelope = decodeObjControllerEnvelope(buf);
      const res = applyControllerMessage(envelope);
      if (res.applied) {
        stats.packetsApplied += 1;
      } else {
        stats.unknownPackets += 1;
      }
      return res;
    }

    if (GROUP_QUEST_OPCODE_SET.has(cmd)) {
      const parsed = parseGroupQuestMessage(buf);
      if (!parsed) {
        stats.unknownPackets += 1;
        return { applied: false, reason: 'unknown' };
      }
      lastGroupQuestMessage = deepFreeze(clonePlain(parsed));
      lastEvent = `groupQuest:${parsed.type}`;
      stats.packetsApplied += 1;
      stats.messagesApplied += 1;
      notify();
      return { applied: true, domain: 'groupQuest', message: parsed };
    }

    const parsed = parseParityMessage(buf);
    if (!parsed) {
      stats.unknownPackets += 1;
      return { applied: false, reason: 'unknown' };
    }
    stats.unknownPackets += 1;
    return { applied: false, reason: 'unhandled', message: parsed };
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return { applied: false, reason: 'invalidMessage' };
    }
    const type = typeof msg.type === 'string' ? msg.type : null;
    if (!type) return { applied: false, reason: 'missingType' };

    if ((type === 'BaselinesMessage' || type === 'DeltasMessage') && msg.tagName === 'GRUP') {
      const ok = accumulator.apply(msg);
      if (!ok) return { applied: false, reason: 'accumulatorRejected' };
      syncFromGroupObject(msg.target, msg.fields);
      stats.messagesApplied += 1;
      if (type === 'DeltasMessage') stats.deltasApplied += 1;
      lastEvent = `GRUP:${type === 'DeltasMessage' ? 'delta' : 'baseline'}:${msg.packageId}`;
      notify();
      return { applied: true, domain: 'group', message: msg };
    }

    if (GROUP_QUEST_NAME_SET.has(type)) {
      lastGroupQuestMessage = deepFreeze(clonePlain(msg));
      lastEvent = `groupQuest:${type}`;
      stats.messagesApplied += 1;
      notify();
      return { applied: true, domain: 'groupQuest', message: msg };
    }

    switch (type) {
      case 'GroupMemberAdd': {
        const raw = msg.member && typeof msg.member === 'object' ? msg.member : msg;
        const rawId = normalizeId(raw.id ?? raw.networkId ?? raw.key);
        const key = rawId ? toSafeKey(rawId) : null;
        if (!key) return { applied: false, reason: 'invalid_key' };
        const res = groupModel.addMember({
          key,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : rawId,
          level: clampLevel(raw.level, 1),
          profession: typeof raw.profession === 'string' ? raw.profession : '',
          online: raw.online !== false,
        });
        if (!res.ok) return { applied: false, reason: res.code, result: res };
        memberIdsByKey.set(key, rawId);
        const gSnap = groupModel.getSnapshot({ now: readNow() });
        currentLeaderId = gSnap.leaderKey ? (memberIdsByKey.get(gSnap.leaderKey) ?? gSnap.leaderKey) : null;
        lastEvent = `group:add:${rawId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group', result: res };
      }

      case 'GroupMemberRemove': {
        const rawId = normalizeId(msg.id ?? msg.key);
        const key = rawId ? toSafeKey(rawId) : null;
        if (!key || !groupModel.removeMember(key)) {
          return { applied: false, reason: 'unknown_member' };
        }
        memberIdsByKey.delete(key);
        const gSnap = groupModel.getSnapshot({ now: readNow() });
        currentLeaderId = gSnap.leaderKey ? (memberIdsByKey.get(gSnap.leaderKey) ?? gSnap.leaderKey) : null;
        currentMasterLooterId = gSnap.masterLooterKey
          ? (memberIdsByKey.get(gSnap.masterLooterKey) ?? gSnap.masterLooterKey)
          : null;
        lastEvent = `group:remove:${rawId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group' };
      }

      case 'GroupLeader': {
        const rawId = normalizeId(msg.id ?? msg.key);
        const key = rawId ? toSafeKey(rawId) : null;
        if (!key || !groupModel.setLeader(key)) {
          return { applied: false, reason: 'unknown_member' };
        }
        currentLeaderId = memberIdsByKey.get(key) ?? rawId;
        lastEvent = `group:leader:${currentLeaderId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group', leaderId: currentLeaderId };
      }

      case 'GroupLootRule': {
        const res = setLootRule(msg.rule ?? msg.lootRule, msg.masterLooterId ?? msg.masterLooterKey);
        if (res.ok) stats.messagesApplied += 1;
        return { applied: res.ok, domain: 'group', result: res };
      }

      case 'GroupMasterLooter': {
        const res = setMasterLooter(msg.memberId ?? msg.masterLooterId ?? msg.key);
        if (res.ok) stats.messagesApplied += 1;
        return { applied: res.ok, domain: 'group', result: res };
      }

      case 'GroupInvite': {
        const rawId = normalizeId(msg.id ?? msg.key);
        const key = rawId ? toSafeKey(rawId) : null;
        if (!key) return { applied: false, reason: 'invalid_key' };
        const res = groupModel.sendInvite(key, msg.name ?? rawId, { now: readNow() });
        if (!res.ok) return { applied: false, reason: res.code, result: res };
        lastEvent = `group:invite:${rawId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group', result: res };
      }

      case 'GroupInviteRespond': {
        const rawId = normalizeId(msg.id ?? msg.key);
        const key = rawId ? toSafeKey(rawId) : null;
        if (!key) return { applied: false, reason: 'invalid_key' };
        const res = groupModel.respondInvite(key, Boolean(msg.accept), { now: readNow() });
        if (!res.ok) return { applied: false, reason: res.code, result: res };
        if (res.status === 'accepted') memberIdsByKey.set(key, rawId);
        const gSnap = groupModel.getSnapshot({ now: readNow() });
        currentLeaderId = gSnap.leaderKey ? (memberIdsByKey.get(gSnap.leaderKey) ?? gSnap.leaderKey) : null;
        lastEvent = `group:invite:${res.status}:${rawId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group', result: res };
      }

      case 'GroupDisband': {
        clearGroup();
        lastEvent = 'group:disband';
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group' };
      }

      case 'GroupUpdate': {
        if (msg.reset) clearGroup();
        if (typeof msg.groupName === 'string') groupName = msg.groupName;
        if (Number.isInteger(msg.groupLevel)) groupLevel = clampLevel(msg.groupLevel, 1);
        if (Array.isArray(msg.members)) {
          rebuildGroupFromMembers(msg.members, { preserveLeader: !msg.reset, levelHint: groupLevel });
        }
        if (msg.leaderId !== undefined || msg.leaderKey !== undefined) {
          const lk = resolveMemberKey(msg.leaderId ?? msg.leaderKey);
          if (lk && groupModel.setLeader(lk)) currentLeaderId = memberIdsByKey.get(lk) ?? lk;
        }
        if (msg.lootRule !== undefined) {
          const r = normalizeLootRule(msg.lootRule);
          if (r) {
            const mk = resolveMemberKey(msg.masterLooterId ?? msg.masterLooterKey);
            groupModel.setLootRule(r, r === LOOT_RULES.MASTER_LOOTER && mk && memberIdsByKey.has(mk)
              ? { masterLooterKey: mk }
              : undefined);
            const gSnap = groupModel.getSnapshot({ now: readNow() });
            currentLootRule = gSnap.lootRule;
            currentMasterLooterId = gSnap.masterLooterKey
              ? (memberIdsByKey.get(gSnap.masterLooterKey) ?? gSnap.masterLooterKey)
              : null;
          }
        }
        lastEvent = 'group:update';
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'group' };
      }

      case 'CM_groupDisband':
        return applyControllerMessage({ code: CM_GROUP_DISBAND, target: '0', payload: msg });
      case 'CM_groupOpenLotteryWindowOnClient':
        return applyControllerMessage({ code: CM_GROUP_OPEN_LOTTERY, target: msg.id ?? '0', payload: msg });
      case 'CM_groupCloseLotteryWindowOnClient':
        return applyControllerMessage({ code: CM_GROUP_CLOSE_LOTTERY, target: msg.id ?? '0', payload: msg });
      case 'CM_groupLotteryWindowHeartbeat':
        return applyControllerMessage({ code: CM_GROUP_LOTTERY_HEARTBEAT, target: msg.id ?? '0', payload: msg });
      case 'CM_groupLotteryWindowCloseResults':
        return applyControllerMessage({ code: CM_GROUP_LOTTERY_CLOSE_RESULTS, target: msg.containerId ?? '0', payload: msg });
      case 'CM_showLootBox':
        return applyControllerMessage({ code: CM_SHOW_LOOT_BOX, target: msg.containerId ?? msg.target ?? '0', payload: msg });

      case 'LootLotteryOpen':
      case 'GroupLootLotteryOpen': {
        const view = openLottery(msg.containerId ?? 'lottery', msg.items ?? [], msg.deadlineMs);
        stats.messagesApplied += 1;
        return { applied: true, domain: 'lottery', state: view };
      }

      case 'LootLotteryToggle':
      case 'GroupLootLotterySelect': {
        const cid = msg.containerId ?? activeLotteryId ?? 'lottery';
        const res = toggleLotteryItem(cid, msg.itemId ?? msg.itemKey, msg.want ?? msg.selected ?? true);
        if (res.ok) stats.messagesApplied += 1;
        return { applied: res.ok, domain: 'lottery', result: res };
      }

      case 'LootLotterySubmit': {
        const cid = msg.containerId ?? activeLotteryId ?? 'lottery';
        const res = submitLotteryChoice(cid);
        if (res.ok) stats.messagesApplied += 1;
        return { applied: res.ok, domain: 'lottery', result: res };
      }

      case 'LootLotteryResolve':
      case 'GroupLootLotteryResolve': {
        const cid = msg.containerId ?? activeLotteryId;
        const key = cid ? toSafeKey(cid) : null;
        const session = key ? lotteries.get(key) : undefined;
        if (!session) return { applied: false, domain: 'lottery', reason: 'unknown_lottery' };
        const rngFn = typeof msg.rng === 'function' ? msg.rng : undefined;
        const results = session.model.resolve(rngFn);
        session.closed = true;
        if (activeLotteryId === session.containerId) activeLotteryId = null;
        lastEvent = `lottery:resolve:${session.containerId}`;
        stats.messagesApplied += 1;
        notify();
        return { applied: true, domain: 'lottery', state: results };
      }

      default:
        return { applied: false, reason: 'unhandledType', type };
    }
  }

  function getSnapshot() {
    const now = readNow();
    const gSnap = groupModel.getSnapshot({ now });
    const members = Object.freeze(gSnap.members.map((m) => {
      const id = memberIdsByKey.get(m.key) ?? m.key;
      return Object.freeze({
        id,
        key: m.key,
        name: m.name,
        level: m.level,
        profession: m.profession,
        online: m.online,
        slot: m.slot,
        isLeader: m.isLeader,
        isMasterLooter: m.isMasterLooter,
      });
    }));

    const lotteryList = Object.freeze(
      [...lotteries.values()].map((session) => serializeLotterySession(session, now)),
    );

    const leaderId = gSnap.leaderKey ? (memberIdsByKey.get(gSnap.leaderKey) ?? gSnap.leaderKey) : null;
    const masterLooterId = gSnap.masterLooterKey
      ? (memberIdsByKey.get(gSnap.masterLooterKey) ?? gSnap.masterLooterKey)
      : null;

    return Object.freeze({
      groupId,
      groupName,
      groupLevel,
      formationNameCrc,
      leaderId,
      masterLooterId,
      lootRule: gSnap.lootRule,
      lootCode: gSnap.lootCode,
      wireLootRule: RULE_TO_WIRE[gSnap.lootRule] ?? 0,
      members,
      pendingInvites: gSnap.pendingInvites,
      shipFormationMembers: Object.freeze(shipFormationMembers.map((entry) => Object.freeze({ ...entry }))),
      pickupTimer: pickupTimer ? Object.freeze([...pickupTimer]) : null,
      pickupLocation: pickupLocation
        ? Object.freeze({
            planet: pickupLocation.planet,
            position: Object.freeze({ ...pickupLocation.position }),
          })
        : null,
      gaps: Object.freeze(gaps.map((g) => Object.freeze({ ...g }))),
      localPlayerId,
      activeLotteryId,
      lotteries: lotteryList,
      lastEvent,
      lastGroupQuestMessage,
      stats: Object.freeze({ ...stats }),
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    accumulator = new ObjectDeltaAccumulator({ maxObjects });
    clearGroup();
    lotteries = new Map();
    activeLotteryId = null;
    lastEvent = null;
    lastGroupQuestMessage = null;
    stats = makeEmptyStats();
    notify();
  }

  return {
    applyPacket,
    applyMessage,
    setLootRule,
    setMasterLooter,
    openLottery,
    toggleLotteryItem,
    submitLotteryChoice,
    getSnapshot,
    subscribe,
    reset,
  };
}
