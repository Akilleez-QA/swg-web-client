// Live Entertainer, Image Designer, Medic & BuffBuilder runtime wired directly
// to SWG parity codecs and pure UI mediator state models in lib/parity/.
//
// Browser/Node-safe ESM (zero node:* imports, zero host paths, zero credentials,
// deterministic when callers pass an explicit clock via opts.clock).

import { opcode, Reader, LoginError } from '../login.js';
import {
  BUFF_BUILDER_CONTROLLER_IDS,
  parseCraftingBuffMessage,
} from './crafting-buff-messages.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
} from './index.js';
import { BuffDisplayModel, SAFE_KEY_RE } from './ui-mediators.js';
import { ImageDesignerModel } from './ui-mediators-space-custom.js';

export const BUFF_BUILDER_MAX_POINTS = 20;

const OBJ_CONTROLLER_OPCODE = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;
const CM_BUFF_BUILDER_CANCEL = 603;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const POOL_NAMES = Object.freeze(['health', 'action', 'mind']);
const POOL_NAME_SET = new Set(POOL_NAMES);
const PALETTE_KEY_RE = /(?:color|index|palette|hue|tint|marking|tattoo|style)/i;
const DEFAULT_POOL_MAX = 1000;
const MAX_HEAL_HISTORY = 64;

function toBytes(input) {
  if (!(input instanceof Uint8Array)) throw new LoginError('protocol');
  try {
    const backing = input.buffer;
    if (backing?.detached) throw new LoginError('protocol');
    return new Uint8Array(backing, input.byteOffset, input.byteLength);
  } catch {
    throw new LoginError('protocol');
  }
}

function isPlainKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function normalizeId(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 64) return null;
    return trimmed;
  }
  return null;
}

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, code, error, ...extra });
}

function makeInitialPool(cfg) {
  const maxRaw = cfg && typeof cfg === 'object' && Number.isFinite(cfg.max) && cfg.max >= 0
    ? cfg.max
    : DEFAULT_POOL_MAX;
  const max = maxRaw;
  const woundsRaw = cfg && typeof cfg === 'object' && Number.isFinite(cfg.wounds) && cfg.wounds >= 0
    ? cfg.wounds
    : 0;
  const wounds = Math.min(max, woundsRaw);
  const effectiveMax = Math.max(0, max - wounds);
  const currentRaw = cfg && typeof cfg === 'object' && Number.isFinite(cfg.current) && cfg.current >= 0
    ? cfg.current
    : effectiveMax;
  const current = Math.min(effectiveMax, currentRaw);
  return {
    current,
    max,
    wounds,
    healed: 0,
    woundsHealed: 0,
    overheal: 0,
  };
}

function emptyBuffSession(bufferId) {
  return {
    active: false,
    bufferId,
    recipientId: null,
    startingTime: 0,
    requiredCredits: 0,
    accepted: false,
    origin: null,
    components: new Map(),
  };
}

function emptyImageDesignerMeta(designerId, terminalId) {
  return {
    designerId,
    recipientId: null,
    terminalId,
  };
}

function sumComponentPoints(componentsMap) {
  let total = 0;
  for (const comp of componentsMap.values()) {
    total += comp.points;
  }
  return total;
}

function freezePool(pool) {
  const effectiveMax = Math.max(0, pool.max - pool.wounds);
  return Object.freeze({
    current: pool.current,
    max: pool.max,
    wounds: pool.wounds,
    effectiveMax,
    healed: pool.healed,
    woundsHealed: pool.woundsHealed,
    overheal: pool.overheal,
  });
}

function defaultNow(clock) {
  if (typeof clock === 'function') {
    const val = clock();
    if (Number.isFinite(val)) return val;
  }
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

export function createEntertainerMedicRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clock = typeof options.clock === 'function' ? options.clock : undefined;
  const maxPoints = Number.isInteger(options.maxPoints) && options.maxPoints > 0
    ? options.maxPoints
    : BUFF_BUILDER_MAX_POINTS;
  const defaultBufferId = normalizeId(options.bufferId) ?? '0';
  const defaultDesignerId = normalizeId(options.designerId) ?? '0';
  const defaultTerminalId = normalizeId(options.terminalId) ?? '0';
  const initialPoolsCfg = options.pools && typeof options.pools === 'object' ? options.pools : {};

  const buffDisplay = new BuffDisplayModel({ clock });
  let imageDesigner = new ImageDesignerModel({ clock });
  let imageDesignerCancelled = false;
  let imageDesignerMeta = emptyImageDesignerMeta(defaultDesignerId, defaultTerminalId);
  let stagedVars = new Map();
  let committedVars = new Map();

  let buffSession = emptyBuffSession(defaultBufferId);
  let pools = {
    health: makeInitialPool(initialPoolsCfg.health),
    action: makeInitialPool(initialPoolsCfg.action),
    mind: makeInitialPool(initialPoolsCfg.mind),
  };
  let healHistory = [];
  let healSeq = 0;
  let seq = 0;

  const subscribers = new Set();

  function buildSnapshot() {
    const pointsUsed = sumComponentPoints(buffSession.components);
    const pointsRemaining = Math.max(0, maxPoints - pointsUsed);
    const components = Object.freeze(
      [...buffSession.components.values()].map((c) => Object.freeze({
        name: c.name,
        count: c.count,
        points: c.points,
        expertiseModifier: c.expertiseModifier,
      })),
    );

    const idSnap = imageDesigner.getSnapshot();
    const frozenStaged = Object.freeze(
      [...stagedVars.values()].map((v) => Object.freeze({ ...v })),
    );
    const frozenCommitted = Object.freeze(
      [...committedVars.values()].map((v) => Object.freeze({ ...v })),
    );

    const poolSnapshots = {
      health: freezePool(pools.health),
      action: freezePool(pools.action),
      mind: freezePool(pools.mind),
    };
    const totalHealed = poolSnapshots.health.healed + poolSnapshots.action.healed + poolSnapshots.mind.healed;
    const totalWoundsHealed =
      poolSnapshots.health.woundsHealed +
      poolSnapshots.action.woundsHealed +
      poolSnapshots.mind.woundsHealed;
    const totalOverheal =
      poolSnapshots.health.overheal +
      poolSnapshots.action.overheal +
      poolSnapshots.mind.overheal;
    const frozenHistory = Object.freeze(healHistory.map((entry) => Object.freeze({ ...entry })));
    const lastHeal = frozenHistory.length > 0 ? frozenHistory[frozenHistory.length - 1] : null;

    return Object.freeze({
      seq,
      buffBuilder: Object.freeze({
        active: buffSession.active,
        bufferId: buffSession.bufferId,
        recipientId: buffSession.recipientId,
        startingTime: buffSession.startingTime,
        requiredCredits: buffSession.requiredCredits,
        accepted: buffSession.accepted,
        origin: buffSession.origin,
        maxPoints,
        pointsUsed,
        pointsRemaining,
        components,
      }),
      imageDesigner: Object.freeze({
        ...idSnap,
        active: idSnap.active && !imageDesignerCancelled,
        cancelled: imageDesignerCancelled,
        designerId: imageDesignerMeta.designerId,
        recipientId: imageDesignerMeta.recipientId,
        terminalId: imageDesignerMeta.terminalId,
        stagedVars: frozenStaged,
        committedVars: frozenCommitted,
      }),
      buffs: buffDisplay.getDisplay(),
      medic: Object.freeze({
        pools: Object.freeze(poolSnapshots),
        totalHealed,
        totalWoundsHealed,
        totalOverheal,
        totalEvents: frozenHistory.length,
        lastHeal,
        history: frozenHistory,
      }),
    });
  }

  function emit() {
    seq += 1;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
    return snap;
  }

  function syncBuffDisplayFromComponents(componentsIterable) {
    for (const comp of componentsIterable) {
      buffDisplay.upsert({
        id: `buffbuilder:${comp.name}`,
        name: comp.name,
        group: 'buffbuilder',
        kind: 'buff',
        stacks: Math.max(1, comp.count),
        priority: comp.expertiseModifier,
        visible: true,
      });
    }
  }

  function startBuffSession(recipientId) {
    const id = normalizeId(recipientId);
    if (!id) {
      return fail('invalid_recipient', 'Recipient ID must be a non-empty identifier.');
    }
    buffSession = {
      active: true,
      bufferId: defaultBufferId,
      recipientId: id,
      startingTime: Math.trunc(defaultNow(clock)),
      requiredCredits: 0,
      accepted: false,
      origin: null,
      components: new Map(),
    };
    emit();
    return Object.freeze({
      ok: true,
      active: true,
      recipientId: id,
      pointsUsed: 0,
      pointsRemaining: maxPoints,
      maxPoints,
    });
  }

  function toggleBuffStat(statKey, points) {
    if (!buffSession.active) {
      return fail('no_session', 'Buff builder session is not active.');
    }
    if (!isPlainKey(statKey)) {
      return fail('invalid_stat_key', 'Stat key must be a valid safe identifier.');
    }

    const currentUsed = sumComponentPoints(buffSession.components);
    const existing = buffSession.components.get(statKey);

    if (existing) {
      if (points === undefined || points === 0 || points === existing.points) {
        buffSession.components.delete(statKey);
        const nextUsed = currentUsed - existing.points;
        emit();
        return Object.freeze({
          ok: true,
          toggled: false,
          statKey,
          points: 0,
          pointsUsed: nextUsed,
          pointsRemaining: Math.max(0, maxPoints - nextUsed),
          maxPoints,
        });
      }
      if (!Number.isInteger(points) || points < 0) {
        return fail('invalid_points', 'Points must be a non-negative integer.', {
          pointsUsed: currentUsed,
          pointsRemaining: Math.max(0, maxPoints - currentUsed),
          maxPoints,
        });
      }
      const nextUsed = currentUsed - existing.points + points;
      if (nextUsed > maxPoints) {
        return fail('point_cap_exceeded', `Buff points exceed max budget of ${maxPoints}.`, {
          requestedPoints: points,
          pointsUsed: currentUsed,
          pointsRemaining: Math.max(0, maxPoints - currentUsed),
          maxPoints,
        });
      }
      buffSession.components.set(statKey, {
        name: statKey,
        count: points,
        points,
        expertiseModifier: existing.expertiseModifier,
      });
      emit();
      return Object.freeze({
        ok: true,
        toggled: true,
        statKey,
        points,
        pointsUsed: nextUsed,
        pointsRemaining: Math.max(0, maxPoints - nextUsed),
        maxPoints,
      });
    }

    if (!Number.isInteger(points) || points <= 0) {
      return fail('invalid_points', 'Points must be a positive integer.', {
        pointsUsed: currentUsed,
        pointsRemaining: Math.max(0, maxPoints - currentUsed),
        maxPoints,
      });
    }
    const nextUsed = currentUsed + points;
    if (nextUsed > maxPoints) {
      return fail('point_cap_exceeded', `Buff points exceed max budget of ${maxPoints}.`, {
        requestedPoints: points,
        pointsUsed: currentUsed,
        pointsRemaining: Math.max(0, maxPoints - currentUsed),
        maxPoints,
      });
    }
    buffSession.components.set(statKey, {
      name: statKey,
      count: points,
      points,
      expertiseModifier: 0,
    });
    emit();
    return Object.freeze({
      ok: true,
      toggled: true,
      statKey,
      points,
      pointsUsed: nextUsed,
      pointsRemaining: Math.max(0, maxPoints - nextUsed),
      maxPoints,
    });
  }

  function commitBuffSession() {
    if (!buffSession.active) {
      return fail('no_session', 'Buff builder session is not active.');
    }
    const pointsUsed = sumComponentPoints(buffSession.components);
    if (pointsUsed > maxPoints) {
      return fail('point_cap_exceeded', `Buff points exceed max budget of ${maxPoints}.`, {
        pointsUsed,
        pointsRemaining: Math.max(0, maxPoints - pointsUsed),
        maxPoints,
      });
    }
    buffSession.active = false;
    buffSession.accepted = true;
    const appliedCount = buffSession.components.size;
    syncBuffDisplayFromComponents(buffSession.components.values());
    emit();
    return Object.freeze({
      ok: true,
      committed: true,
      recipientId: buffSession.recipientId,
      appliedCount,
      pointsUsed,
      pointsRemaining: Math.max(0, maxPoints - pointsUsed),
      maxPoints,
    });
  }

  function cancelBuffSession() {
    buffSession = emptyBuffSession(defaultBufferId);
    emit();
    return Object.freeze({ ok: true, cancelled: true });
  }

  function startImageDesign(targetId) {
    const id = normalizeId(targetId);
    if (!id) {
      return fail('invalid_target', 'Target ID must be a non-empty identifier.');
    }
    imageDesigner.startSession();
    imageDesignerCancelled = false;
    stagedVars = new Map();
    imageDesignerMeta = {
      designerId: defaultDesignerId,
      recipientId: id,
      terminalId: defaultTerminalId,
    };
    emit();
    return Object.freeze({ ok: true, active: true, targetId: id });
  }

  function setDesignVar(key, value) {
    if (imageDesignerCancelled || !imageDesigner.getSnapshot().active) {
      return fail('no_session', 'Image designer session is not active.');
    }
    if (key === 'holoEmote') {
      const name = typeof value === 'string' && value.trim() ? value.trim() : null;
      imageDesigner.setHoloEmote(name);
      emit();
      return Object.freeze({ ok: true, key: 'holoEmote', value: imageDesigner.getSnapshot().holoEmote });
    }
    const kind = PALETTE_KEY_RE.test(String(key)) && Number.isInteger(value) ? 'palette' : 'morph';
    const result = imageDesigner.stageChange(key, value, { kind });
    if (!result.ok) {
      return Object.freeze({ ...result });
    }
    stagedVars.set(result.key, { key: result.key, kind, value: result.value });
    emit();
    return Object.freeze({ ok: true, key: result.key, kind, value: result.value });
  }

  function commitImageDesign() {
    if (imageDesignerCancelled || !imageDesigner.getSnapshot().active) {
      return fail('no_session', 'Image designer session is not active.');
    }
    const designerRes = imageDesigner.commit('designer');
    if (!designerRes.ok) {
      return Object.freeze({ ...designerRes });
    }
    const finalRes = designerRes.committed ? designerRes : imageDesigner.commit('recipient');
    if (!finalRes.ok) {
      return Object.freeze({ ...finalRes });
    }
    if (finalRes.committed) {
      for (const [k, v] of stagedVars) {
        committedVars.set(k, v);
      }
      stagedVars.clear();
    }
    emit();
    return Object.freeze({ ...finalRes });
  }

  function recordHeal(pool, amount, woundAmount = 0) {
    const poolKey = typeof pool === 'string' ? pool.trim().toLowerCase() : '';
    if (!POOL_NAME_SET.has(poolKey)) {
      return fail('invalid_pool', `Unknown HAM pool: ${String(pool)}`);
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
      return fail('invalid_amount', 'Heal amount must be a finite non-negative number.');
    }
    if (typeof woundAmount !== 'number' || !Number.isFinite(woundAmount) || woundAmount < 0) {
      return fail('invalid_wound_amount', 'Wound heal amount must be a finite non-negative number.');
    }

    const p = pools[poolKey];
    const appliedWoundHeal = Math.min(p.wounds, woundAmount);
    p.wounds -= appliedWoundHeal;
    p.woundsHealed += appliedWoundHeal;

    const effectiveMax = Math.max(0, p.max - p.wounds);
    const missing = Math.max(0, effectiveMax - p.current);
    const appliedHeal = Math.min(missing, amount);
    const overheal = Math.max(0, amount - appliedHeal);

    p.current = Math.min(effectiveMax, p.current + appliedHeal);
    p.healed += appliedHeal;
    p.overheal += overheal;

    healSeq += 1;
    const entry = {
      seq: healSeq,
      pool: poolKey,
      amount,
      woundAmount,
      appliedHeal,
      appliedWoundHeal,
      overheal,
      timestamp: defaultNow(clock),
    };
    healHistory.push(entry);
    if (healHistory.length > MAX_HEAL_HISTORY) {
      healHistory.shift();
    }
    emit();
    return Object.freeze({
      ok: true,
      pool: poolKey,
      appliedHeal,
      appliedWoundHeal,
      overheal,
      poolState: freezePool(p),
    });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return fail('invalid_message', 'Message must be an object.');
    }

    switch (msg.type) {
      case 'BuffBuilderStartMessage': {
        const bufferId = normalizeId(msg.bufferId) ?? defaultBufferId;
        const recipientId = normalizeId(msg.recipientId);
        buffSession = {
          active: true,
          bufferId,
          recipientId,
          startingTime: 0,
          requiredCredits: 0,
          accepted: false,
          origin: null,
          components: new Map(),
        };
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'BuffBuilderChangeMessage': {
        const rawComponents = Array.isArray(msg.components) ? msg.components : [];
        const nextComponents = new Map();
        let totalPoints = 0;

        for (let i = 0; i < rawComponents.length; i += 1) {
          const comp = rawComponents[i];
          if (!comp || typeof comp !== 'object') continue;
          const name = typeof comp.name === 'string' && comp.name.trim() ? comp.name.trim() : null;
          if (!name || FORBIDDEN_KEYS.has(name)) continue;
          const count = Number.isInteger(comp.count) ? comp.count : 0;
          if (count < 0) {
            return fail('invalid_points', 'Buff component count cannot be negative.', {
              component: name,
              count,
            });
          }
          const expertiseModifier = Number.isInteger(comp.expertiseModifier) ? comp.expertiseModifier : 0;
          totalPoints += count;
          if (totalPoints > maxPoints) {
            return fail('point_cap_exceeded', `BuffBuilderChangeMessage exceeds max budget of ${maxPoints}.`, {
              totalPoints,
              maxPoints,
            });
          }
          nextComponents.set(name, {
            name,
            count,
            points: count,
            expertiseModifier,
          });
        }

        const accepted = Boolean(msg.accepted);
        buffSession = {
          active: !accepted,
          bufferId: normalizeId(msg.bufferId) ?? buffSession.bufferId,
          recipientId: normalizeId(msg.recipientId) ?? buffSession.recipientId,
          startingTime: Number.isInteger(msg.startingTime) ? msg.startingTime : buffSession.startingTime,
          requiredCredits: Number.isInteger(msg.bufferRequiredCredits)
            ? msg.bufferRequiredCredits
            : buffSession.requiredCredits,
          accepted,
          origin: Number.isInteger(msg.origin) ? msg.origin : buffSession.origin,
          components: nextComponents,
        };
        if (accepted) {
          syncBuffDisplayFromComponents(nextComponents.values());
        }
        emit();
        return Object.freeze({
          ok: true,
          applied: true,
          type: msg.type,
          accepted,
          pointsUsed: totalPoints,
        });
      }

      case 'CM_buffBuilderCancel': {
        buffSession = emptyBuffSession(defaultBufferId);
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'CM_imageDesignerStart': {
        imageDesigner.startSession();
        imageDesignerCancelled = false;
        stagedVars = new Map();
        imageDesigner.setHoloEmote(msg.currentHoloEmote || null);
        imageDesignerMeta = {
          designerId: normalizeId(msg.designerId) ?? defaultDesignerId,
          recipientId: normalizeId(msg.recipientId),
          terminalId: normalizeId(msg.terminalId) ?? defaultTerminalId,
        };
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'CM_imageDesignerChange': {
        if (imageDesignerCancelled || !imageDesigner.getSnapshot().active) {
          imageDesigner.startSession();
          imageDesignerCancelled = false;
        }
        imageDesignerMeta = {
          designerId: normalizeId(msg.designerId) ?? imageDesignerMeta.designerId,
          recipientId: normalizeId(msg.recipientId) ?? imageDesignerMeta.recipientId,
          terminalId: normalizeId(msg.terminalId) ?? imageDesignerMeta.terminalId,
        };
        if (Array.isArray(msg.morphChanges)) {
          for (const change of msg.morphChanges) {
            if (!change || typeof change !== 'object') continue;
            const val = Number.isFinite(change.value) ? Math.max(0, Math.min(1, change.value)) : 0;
            const res = imageDesigner.stageChange(change.name, val, { kind: 'morph' });
            if (res.ok) {
              stagedVars.set(res.key, { key: res.key, kind: 'morph', value: res.value });
            }
          }
        }
        if (Array.isArray(msg.indexChanges)) {
          for (const change of msg.indexChanges) {
            if (!change || typeof change !== 'object') continue;
            const val = Number.isFinite(change.value) ? Math.max(0, Math.min(255, Math.trunc(change.value))) : 0;
            const res = imageDesigner.stageChange(change.name, val, { kind: 'palette' });
            if (res.ok) {
              stagedVars.set(res.key, { key: res.key, kind: 'palette', value: res.value });
            }
          }
        }
        if (typeof msg.holoEmote === 'string') {
          imageDesigner.setHoloEmote(msg.holoEmote || null);
        }
        const fee = Number.isFinite(msg.designerRequiredCredits)
          ? Math.max(0, Math.trunc(msg.designerRequiredCredits))
          : 0;
        const offered = Number.isFinite(msg.recipientPaidCredits)
          ? Math.max(0, Math.trunc(msg.recipientPaidCredits))
          : 0;
        imageDesigner.setFee(fee, offered);
        if (msg.accepted === true) {
          const commitRes = imageDesigner.commit(msg.origin === 1 ? 'recipient' : 'designer');
          if (commitRes.ok && commitRes.committed) {
            for (const [k, v] of stagedVars) {
              committedVars.set(k, v);
            }
            stagedVars.clear();
          }
        }
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'CM_imageDesignerCancel': {
        imageDesigner.revertPreview();
        imageDesignerCancelled = true;
        stagedVars.clear();
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      default:
        return Object.freeze({ ok: true, applied: false, type: msg.type ?? null });
    }
  }

  function applyPacket(bytes) {
    const viewBytes = toBytes(bytes);
    if (viewBytes.byteLength < 6) {
      throw new LoginError('protocol');
    }
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);

    if (cmd === OBJ_CONTROLLER_OPCODE) {
      if (viewBytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES || memberCount !== 5) {
        throw new LoginError('protocol');
      }
      const controllerId = dv.getUint32(10, true);
      if (
        controllerId === BUFF_BUILDER_CONTROLLER_IDS.CM_buffBuilderStart ||
        controllerId === BUFF_BUILDER_CONTROLLER_IDS.CM_buffBuilderChange
      ) {
        const parsed = parseCraftingBuffMessage(viewBytes);
        if (!parsed) {
          return Object.freeze({ ok: true, applied: false, type: null });
        }
        return applyMessage(parsed);
      }

      const r = new Reader(viewBytes);
      r.u16(); // memberCount
      r.u32(); // opcode
      r.u32(); // flags
      const code = r.u32();
      r.id(); // receiverId
      r.u32(); // value
      const parsed = parseParityControllerPayload(code, r);
      if (parsed === undefined || parsed === null) {
        return Object.freeze({ ok: true, applied: false, type: null });
      }
      if (code === CM_BUFF_BUILDER_CANCEL && parsed.decoded && parsed.payload) {
        return applyMessage({
          type: 'CM_buffBuilderCancel',
          code,
          ...parsed.payload,
        });
      }
      if (typeof parsed.type === 'string') {
        return applyMessage(parsed);
      }
      return Object.freeze({ ok: true, applied: false, type: null });
    }

    const parsedWire = parseCraftingBuffMessage(viewBytes) ?? parseParityMessage(viewBytes);
    if (!parsedWire) {
      return Object.freeze({ ok: true, applied: false, type: null });
    }
    return applyMessage(parsedWire);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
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
    buffDisplay.clear();
    imageDesigner = new ImageDesignerModel({ clock });
    imageDesignerCancelled = false;
    imageDesignerMeta = emptyImageDesignerMeta(defaultDesignerId, defaultTerminalId);
    stagedVars = new Map();
    committedVars = new Map();
    buffSession = emptyBuffSession(defaultBufferId);
    pools = {
      health: makeInitialPool(initialPoolsCfg.health),
      action: makeInitialPool(initialPoolsCfg.action),
      mind: makeInitialPool(initialPoolsCfg.mind),
    };
    healHistory = [];
    healSeq = 0;
    seq = 0;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
    return snap;
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    startBuffSession,
    toggleBuffStat,
    commitBuffSession,
    cancelBuffSession,
    startImageDesign,
    setDesignVar,
    commitImageDesign,
    recordHeal,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}
