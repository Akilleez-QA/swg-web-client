// Live WebAudio Music, SFX & Audio-Zone runtime.
// Wires real SWG binary codecs and parity helpers:
//   - lib/parity/index.js (parseParityMessage)
//   - lib/parity/combat-messages.js (CombatEffectTracker, codec-parsed PlayMusic /
//     PlayClientEffectObject / PlayClientEffectLoc / StopClientEffectObjectByLabel /
//     SlowDownEffect messages)
//   - public/native/audio-zones.mjs (DEFAULT_PRESET_GAIN, DEFAULT_WET_BUS_CAP,
//     FOOTSTEP_BUS_HEADROOM, mapEfxToWebAudio, normalizeTextureBasename)
//
// Zero DOM/window globals, zero external dependencies, deterministic.

import { parseParityMessage } from './index.js';
import { CombatEffectTracker } from './combat-messages.js';
import {
  DEFAULT_PRESET_GAIN,
  DEFAULT_WET_BUS_CAP,
  FOOTSTEP_BUS_HEADROOM,
  mapEfxToWebAudio,
  normalizeTextureBasename,
} from '../../public/native/audio-zones.mjs';

const AUDIO_BUS_NAMES = Object.freeze(['master', 'music', 'sfx', 'ambient', 'ui']);
const MAX_CAP = 10_000;

export const DEFAULT_AUDIO_MIXER = Object.freeze({
  muted: false,
  buses: Object.freeze({
    master: 1.0,
    music: 0.7,
    sfx: 0.85,
    ambient: 0.6,
    ui: 0.8,
  }),
  footstepHeadroom: FOOTSTEP_BUS_HEADROOM,
  presetGain: DEFAULT_PRESET_GAIN,
  wetBusCap: DEFAULT_WET_BUS_CAP,
  crossfadeSeconds: 1.5,
  maxSfx: 64,
  maxPlaylist: 32,
  refDistance: 4.0,
  maxDistance: 80.0,
  rolloffFactor: 1.0,
  baseLowpassHz: 20000.0,
  slowdownLowpassHz: 1100.0,
});

// Default OpenAL EFX zone descriptors mapped strictly through
// public/native/audio-zones.mjs mapEfxToWebAudio().
const DEFAULT_AUDIO_ZONES = Object.freeze({
  exterior: Object.freeze({
    density: 0.5,
    diffusion: 0.75,
    gainHF: 0.95,
    decayTime: 0.65,
    reflectionsGain: 0.04,
    lateReverbGain: 0.06,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  }),
  interior: Object.freeze({
    density: 1.0,
    diffusion: 0.9,
    gainHF: 0.62,
    decayTime: 1.35,
    reflectionsGain: 0.28,
    lateReverbGain: 0.42,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  }),
  cantina: Object.freeze({
    density: 1.0,
    diffusion: 1.0,
    gainHF: 0.52,
    decayTime: 1.65,
    reflectionsGain: 0.35,
    lateReverbGain: 0.55,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  }),
  cave: Object.freeze({
    density: 0.85,
    diffusion: 0.95,
    gainHF: 0.38,
    decayTime: 3.4,
    reflectionsGain: 0.48,
    lateReverbGain: 1.25,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  }),
  underwater: Object.freeze({
    density: 0.36,
    diffusion: 1.0,
    gainHF: 0.01,
    decayTime: 1.49,
    reflectionsGain: 0.59,
    lateReverbGain: 7.08,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  }),
  bathroom: Object.freeze({
    density: 1.0,
    diffusion: 1.0,
    gainHF: 0.3,
    decayTime: 1.5,
    reflectionsGain: 0.65,
    lateReverbGain: 3.27,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  }),
  sewer: Object.freeze({
    density: 1.0,
    diffusion: 1.0,
    gainHF: 0.24,
    decayTime: 2.8,
    reflectionsGain: 1.64,
    lateReverbGain: 3.27,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  }),
  space: Object.freeze({
    density: 0.2,
    diffusion: 0.4,
    gainHF: 1.0,
    decayTime: 0.2,
    reflectionsGain: 0.0,
    lateReverbGain: 0.0,
    airAbsorptionGainHF: 1.0,
    roomRolloffFactor: 0.0,
  }),
});

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp01(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function positiveInt(value, fallback, max = MAX_CAP) {
  if (!Number.isInteger(value) || value < 1 || value > max) return fallback;
  return value;
}

function positiveFinite(value, fallback) {
  return isFiniteNumber(value) && value > 0 ? value : fallback;
}

function nonNegativeFinite(value, fallback) {
  return isFiniteNumber(value) && value >= 0 ? value : fallback;
}

function asUint8(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    const backing = bytes.buffer;
    if (!backing || backing.detached) return null;
    return new Uint8Array(backing, bytes.byteOffset, bytes.byteLength);
  } catch {
    return null;
  }
}

function validVec3(input) {
  if (Array.isArray(input) && input.length >= 3) {
    const [x, y, z] = input;
    if (isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z)) {
      return { x, y, z };
    }
    return null;
  }
  if (input && typeof input === 'object') {
    const { x, y, z } = input;
    if (isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z)) {
      return { x, y, z };
    }
  }
  return null;
}

function normalizeUnitVec3(input) {
  const v = validVec3(input);
  if (!v) return null;
  const mag = Math.hypot(v.x, v.y, v.z);
  if (!isFiniteNumber(mag) || mag <= 1e-8) return null;
  return { x: v.x / mag, y: v.y / mag, z: v.z / mag };
}

function normalizeId(value, fallback = '0') {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  return fallback;
}

function normalizeZoneKey(zoneName) {
  if (typeof zoneName !== 'string') return '';
  const trimmed = zoneName.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.includes('/') || trimmed.includes('\\')
    ? normalizeTextureBasename(trimmed)
    : trimmed;
}

function cloneTrack(track) {
  if (!track) return null;
  return {
    musicName: track.musicName,
    sourceObjId: track.sourceObjId,
    playType: track.playType,
    loop: track.loop,
  };
}

function cloneSfxEntry(entry) {
  return {
    seq: entry.seq,
    kind: entry.kind,
    type: entry.type,
    effectName: entry.effectName,
    label: entry.label,
    objectId: entry.objectId,
    hardpoint: entry.hardpoint,
    planet: entry.planet,
    cell: entry.cell,
    terrainDelta: entry.terrainDelta,
    location: entry.location ? { ...entry.location } : null,
    transform: entry.transform
      ? {
        rotation: { ...entry.transform.rotation },
        position: { ...entry.transform.position },
      }
      : null,
    bus: entry.bus,
    distance: entry.distance,
    spatialGain: entry.spatialGain,
    gain: entry.gain,
  };
}

function cloneSlowDown(sd) {
  return {
    source: sd.source,
    target: sd.target,
    coneLength: sd.coneLength,
    coneAngle: sd.coneAngle,
    slopeAngle: sd.slopeAngle,
    expireTime: sd.expireTime,
  };
}

function normalizeIncomingMessage(rawMsg) {
  if (!rawMsg || typeof rawMsg !== 'object' || typeof rawMsg.type !== 'string') {
    return null;
  }
  if (rawMsg.type === 'StopClientEffectObjectByLabel') {
    return {
      ...rawMsg,
      type: 'StopClientEffectObjectByLabelMessage',
    };
  }
  return rawMsg;
}

function buildZonesTable(customZones) {
  const table = Object.create(null);
  for (const [name, efx] of Object.entries(DEFAULT_AUDIO_ZONES)) {
    table[name] = { ...efx };
  }
  if (customZones && typeof customZones === 'object' && !Array.isArray(customZones)) {
    for (const [rawKey, efx] of Object.entries(customZones)) {
      if (rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype') continue;
      const key = normalizeZoneKey(rawKey);
      if (!key || !efx || typeof efx !== 'object') continue;
      table[key] = { ...efx };
    }
  }
  return table;
}

function createInitialBuses(seedBuses) {
  const out = {};
  for (const bus of AUDIO_BUS_NAMES) {
    const def = DEFAULT_AUDIO_MIXER.buses[bus];
    const raw = seedBuses && Object.hasOwn(seedBuses, bus) ? seedBuses[bus] : undefined;
    out[bus] = isFiniteNumber(raw) ? clamp01(raw) : def;
  }
  return out;
}

export function createAudioFxRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};

  const presetGain = isFiniteNumber(options.presetGain)
    ? clamp01(options.presetGain)
    : DEFAULT_PRESET_GAIN;
  const wetBusCap = isFiniteNumber(options.wetBusCap)
    ? Math.max(0, options.wetBusCap)
    : DEFAULT_WET_BUS_CAP;
  const crossfadeSeconds = nonNegativeFinite(
    options.crossfadeSeconds,
    DEFAULT_AUDIO_MIXER.crossfadeSeconds,
  );
  const maxSfx = positiveInt(options.maxSfx, DEFAULT_AUDIO_MIXER.maxSfx);
  const maxPlaylist = positiveInt(options.maxPlaylist, DEFAULT_AUDIO_MIXER.maxPlaylist);
  const refDistance = positiveFinite(options.refDistance, DEFAULT_AUDIO_MIXER.refDistance);
  const maxDistance = Math.max(
    refDistance,
    positiveFinite(options.maxDistance, DEFAULT_AUDIO_MIXER.maxDistance),
  );
  const rolloffFactor = nonNegativeFinite(
    options.rolloffFactor,
    DEFAULT_AUDIO_MIXER.rolloffFactor,
  );
  const baseLowpassHz = positiveFinite(options.baseLowpassHz, DEFAULT_AUDIO_MIXER.baseLowpassHz);
  const slowdownLowpassHz = positiveFinite(
    options.slowdownLowpassHz,
    DEFAULT_AUDIO_MIXER.slowdownLowpassHz,
  );

  const zones = buildZonesTable(options.zones);
  const initialMuted = Boolean(options.muted ?? DEFAULT_AUDIO_MIXER.muted);
  const initialZoneName = typeof options.zone === 'string' ? options.zone : 'exterior';
  const initialListenerPos = validVec3(options.listenerPos) ?? { x: 0, y: 0, z: 0 };
  const initialListenerForward = normalizeUnitVec3(options.listenerForward) ?? { x: 0, y: 0, z: 1 };

  const tracker = new CombatEffectTracker({
    maxEffects: maxSfx,
    maxSlowDowns: positiveInt(options.maxSlowDowns, 64),
  });
  const listeners = new Set();

  let muted = initialMuted;
  let buses = createInitialBuses(options.buses);
  let listener = {
    position: { ...initialListenerPos },
    forward: { ...initialListenerForward },
  };
  let nextSfxSeq = 1;
  let sfxQueue = [];
  let playlist = [];
  let currentTrack = null;
  let previousTrack = null;
  let crossfading = false;
  let crossfadeProgress = 1;
  let activeZoneName = 'exterior';
  let activeZoneMatched = true;
  let activeZoneEfx = mapEfxToWebAudio(zones.exterior, presetGain, wetBusCap);
  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    ignoredPackets: 0,
    stoppedEffects: 0,
    lastError: null,
  };

  function resolveZone(zoneName) {
    const key = normalizeZoneKey(zoneName);
    if (key && Object.hasOwn(zones, key)) {
      activeZoneName = key;
      activeZoneMatched = true;
      activeZoneEfx = mapEfxToWebAudio(zones[key], presetGain, wetBusCap);
      return true;
    }
    activeZoneName = 'exterior';
    activeZoneMatched = false;
    activeZoneEfx = mapEfxToWebAudio(zones.exterior, presetGain, wetBusCap);
    return false;
  }

  function effectiveBusGain(bus) {
    if (muted) return 0;
    const master = buses.master;
    if (bus === 'master') return master;
    const level = Object.hasOwn(buses, bus) ? buses[bus] : 0;
    return clamp01(master * level);
  }

  function computeDistance(sourcePos) {
    const src = validVec3(sourcePos);
    if (!src) return null;
    const dist = Math.hypot(
      src.x - listener.position.x,
      src.y - listener.position.y,
      src.z - listener.position.z,
    );
    return isFiniteNumber(dist) ? dist : null;
  }

  function getSpatialGain(sourcePos) {
    const dist = computeDistance(sourcePos);
    if (dist === null) return 0;
    if (dist <= refDistance) return 1.0;
    if (dist >= maxDistance) return 0.0;
    if (rolloffFactor === 0) return 1.0;
    const denom = refDistance + rolloffFactor * (dist - refDistance);
    if (!isFiniteNumber(denom) || denom <= 0) return 0;
    const raw = refDistance / denom;
    return isFiniteNumber(raw) ? clamp01(raw) : 0;
  }

  function refreshSfxGains() {
    const busGain = effectiveBusGain('sfx');
    for (const entry of sfxQueue) {
      if (entry.kind === 'loc' || entry.kind === 'transform') {
        const pos = entry.kind === 'loc' ? entry.location : entry.transform?.position;
        entry.distance = computeDistance(pos);
        entry.spatialGain = getSpatialGain(pos);
      } else {
        entry.distance = null;
        entry.spatialGain = 1.0;
      }
      entry.gain = clamp01(entry.spatialGain * busGain);
    }
  }

  function pushSfx(entry) {
    sfxQueue.push(entry);
    while (sfxQueue.length > maxSfx) {
      sfxQueue.shift();
    }
    refreshSfxGains();
  }

  function stopSfxByLabel(objectId, label) {
    if (typeof label !== 'string' || !label) return 0;
    const targetId = normalizeId(objectId, '');
    const before = sfxQueue.length;
    sfxQueue = sfxQueue.filter(
      (entry) => !(entry.objectId === targetId && entry.label === label && entry.kind !== 'loc'),
    );
    const removed = before - sfxQueue.length;
    stats.stoppedEffects += removed;
    return removed;
  }

  function getSlowDownState() {
    const fxSnap = tracker.getSnapshot();
    const entries = fxSnap.slowDowns.map(cloneSlowDown);
    const active = entries.length > 0;
    const targetCutoffHz = active ? slowdownLowpassHz : baseLowpassHz;
    const zoneLowpassHz = isFiniteNumber(activeZoneEfx?.lowpassHz)
      ? activeZoneEfx.lowpassHz
      : baseLowpassHz;
    const lowpassHz = Math.min(zoneLowpassHz, targetCutoffHz);
    return {
      active,
      count: entries.length,
      lowpassHz,
      targetCutoffHz,
      entries,
    };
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

  function getSnapshot() {
    const effectiveGains = {};
    for (const bus of AUDIO_BUS_NAMES) {
      effectiveGains[bus] = effectiveBusGain(bus);
    }
    return deepFreeze({
      muted,
      buses: { ...buses },
      effectiveGains,
      footstepHeadroom: FOOTSTEP_BUS_HEADROOM,
      zone: {
        name: activeZoneName,
        matched: activeZoneMatched,
        presetGain,
        wetBusCap,
        efx: { ...activeZoneEfx },
      },
      listener: {
        position: { ...listener.position },
        forward: { ...listener.forward },
        refDistance,
        maxDistance,
        rolloffFactor,
      },
      music: {
        currentTrack: cloneTrack(currentTrack),
        previousTrack: cloneTrack(previousTrack),
        crossfading,
        crossfadeSeconds,
        crossfadeProgress,
        playlist: playlist.map(cloneTrack),
      },
      slowdown: getSlowDownState(),
      sfx: sfxQueue.map(cloneSfxEntry),
      stats: { ...stats },
    });
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      fn(snap);
    }
  }

  function applyMusicMessage(msg) {
    tracker.apply(msg);
    const musicName = typeof msg.musicName === 'string' ? msg.musicName : '';
    if (!musicName) {
      previousTrack = cloneTrack(currentTrack);
      currentTrack = null;
      crossfading = Boolean(previousTrack && crossfadeSeconds > 0);
      crossfadeProgress = crossfading ? 0 : 1;
      return true;
    }

    const next = {
      musicName,
      sourceObjId: normalizeId(msg.sourceObjId, '0'),
      playType: isFiniteNumber(msg.playType) ? msg.playType : 0,
      loop: Boolean(msg.loop),
    };
    const changed = !currentTrack || currentTrack.musicName !== next.musicName;
    if (changed) {
      previousTrack = cloneTrack(currentTrack);
      currentTrack = next;
      crossfading = Boolean(previousTrack && crossfadeSeconds > 0);
      crossfadeProgress = crossfading ? 0 : 1;
      playlist.push(cloneTrack(next));
      while (playlist.length > maxPlaylist) {
        playlist.shift();
      }
    } else {
      currentTrack = next;
    }
    return true;
  }

  function applyMessage(rawMsg) {
    const msg = normalizeIncomingMessage(rawMsg);
    if (!msg) return { applied: false, reason: 'invalidMessage' };

    let applied = false;
    let extra = {};

    try {
      switch (msg.type) {
        case 'PlayMusicMessage': {
          applied = applyMusicMessage(msg);
          break;
        }
        case 'PlayClientEffectObjectMessage': {
          tracker.apply(msg);
          const entry = {
            seq: nextSfxSeq++,
            kind: 'object',
            type: msg.type,
            effectName: typeof msg.effectName === 'string' ? msg.effectName : '',
            hardpoint: typeof msg.hardpoint === 'string' ? msg.hardpoint : '',
            objectId: normalizeId(msg.objectId, '0'),
            label: typeof msg.label === 'string' ? msg.label : '',
            planet: '',
            cell: '0',
            terrainDelta: 0,
            location: null,
            transform: null,
            bus: 'sfx',
            distance: null,
            spatialGain: 1.0,
            gain: 0,
          };
          pushSfx(entry);
          applied = true;
          extra = { seq: entry.seq };
          break;
        }
        case 'PlayClientEffectLocMessage': {
          tracker.apply(msg);
          const loc = validVec3(msg.location);
          const entry = {
            seq: nextSfxSeq++,
            kind: 'loc',
            type: msg.type,
            effectName: typeof msg.effectName === 'string' ? msg.effectName : '',
            hardpoint: '',
            objectId: '0',
            label: typeof msg.label === 'string' ? msg.label : '',
            planet: typeof msg.planet === 'string' ? msg.planet : '',
            cell: normalizeId(msg.cell, '0'),
            terrainDelta: isFiniteNumber(msg.terrainDelta) ? msg.terrainDelta : 0,
            location: loc,
            transform: null,
            bus: 'sfx',
            distance: null,
            spatialGain: 0,
            gain: 0,
          };
          pushSfx(entry);
          applied = true;
          extra = { seq: entry.seq, spatialGain: entry.spatialGain };
          break;
        }
        case 'PlayClientEffectObjectTransformMessage': {
          tracker.apply(msg);
          const rawTransform = msg.transform && typeof msg.transform === 'object' ? msg.transform : null;
          const pos = validVec3(rawTransform?.position);
          const rot = rawTransform?.rotation && typeof rawTransform.rotation === 'object'
            ? {
              x: isFiniteNumber(rawTransform.rotation.x) ? rawTransform.rotation.x : 0,
              y: isFiniteNumber(rawTransform.rotation.y) ? rawTransform.rotation.y : 0,
              z: isFiniteNumber(rawTransform.rotation.z) ? rawTransform.rotation.z : 0,
              w: isFiniteNumber(rawTransform.rotation.w) ? rawTransform.rotation.w : 1,
            }
            : { x: 0, y: 0, z: 0, w: 1 };
          const entry = {
            seq: nextSfxSeq++,
            kind: 'transform',
            type: msg.type,
            effectName: typeof msg.effectName === 'string' ? msg.effectName : '',
            hardpoint: '',
            objectId: normalizeId(msg.objectId, '0'),
            label: typeof msg.label === 'string' ? msg.label : '',
            planet: '',
            cell: '0',
            terrainDelta: 0,
            location: pos,
            transform: pos ? { rotation: rot, position: { ...pos } } : null,
            bus: 'sfx',
            distance: null,
            spatialGain: 0,
            gain: 0,
          };
          pushSfx(entry);
          applied = true;
          extra = { seq: entry.seq, spatialGain: entry.spatialGain };
          break;
        }
        case 'StopClientEffectObjectByLabelMessage': {
          tracker.apply(msg);
          const stopped = stopSfxByLabel(msg.objectId, msg.label);
          applied = true;
          extra = { stopped, softTerminate: Boolean(msg.softTerminate) };
          break;
        }
        case 'SlowDownEffectMessage': {
          const res = tracker.apply({
            type: 'SlowDownEffectMessage',
            source: normalizeId(msg.source, '0'),
            target: normalizeId(msg.target, '0'),
            coneLength: isFiniteNumber(msg.coneLength) ? msg.coneLength : 0,
            coneAngle: isFiniteNumber(msg.coneAngle) ? msg.coneAngle : 0,
            slopeAngle: isFiniteNumber(msg.slopeAngle) ? msg.slopeAngle : 0,
            expireTime: isFiniteNumber(msg.expireTime) ? Math.max(0, msg.expireTime >>> 0) : 0,
          });
          applied = Boolean(res?.applied);
          break;
        }
        default:
          return { applied: false, reason: 'unhandled', type: msg.type };
      }
    } catch (err) {
      stats.lastError = err?.message ?? String(err);
      return { applied: false, reason: 'error', error: stats.lastError };
    }

    if (applied) {
      stats.messagesApplied += 1;
      stats.lastError = null;
      emit();
    }
    return { applied, type: msg.type, ...extra };
  }

  function applyPacket(bytes) {
    const u8 = asUint8(bytes);
    if (!u8 || u8.byteLength < 6) {
      stats.ignoredPackets += 1;
      return { applied: false, reason: 'invalidPacket' };
    }

    try {
      const decoded = parseParityMessage(u8);
      if (!decoded) {
        stats.ignoredPackets += 1;
        return { applied: false, reason: 'unknownPacket' };
      }
      const res = applyMessage(decoded);
      if (res.applied) {
        stats.packetsApplied += 1;
      } else {
        stats.ignoredPackets += 1;
      }
      return res;
    } catch (err) {
      stats.ignoredPackets += 1;
      stats.lastError = err?.message ?? String(err);
      return { applied: false, reason: 'decodeError', error: stats.lastError };
    }
  }

  function setVolume(bus, value) {
    if (typeof bus !== 'string' || !Object.hasOwn(buses, bus)) {
      return undefined;
    }
    if (typeof value === 'number') {
      if (Number.isNaN(value)) {
        return buses[bus];
      }
      const clamped = clamp01(value);
      if (clamped !== buses[bus]) {
        buses[bus] = clamped;
        refreshSfxGains();
        emit();
      }
    }
    return buses[bus];
  }

  function setMuted(nextMuted) {
    const flag = Boolean(nextMuted);
    if (flag !== muted) {
      muted = flag;
      refreshSfxGains();
      emit();
    }
    return muted;
  }

  function setZone(zoneName) {
    const matched = resolveZone(zoneName);
    emit();
    return {
      name: activeZoneName,
      matched,
      presetGain,
      wetBusCap,
      efx: { ...activeZoneEfx },
    };
  }

  function setListener(pos, forward) {
    const nextPos = validVec3(pos);
    let changed = false;
    if (nextPos) {
      listener.position = nextPos;
      changed = true;
    }
    if (forward !== undefined) {
      const nextFwd = normalizeUnitVec3(forward);
      if (nextFwd) {
        listener.forward = nextFwd;
        changed = true;
      }
    }
    if (changed) {
      refreshSfxGains();
      emit();
    }
    return {
      position: { ...listener.position },
      forward: { ...listener.forward },
    };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function reset() {
    tracker.clear();
    muted = initialMuted;
    buses = createInitialBuses(options.buses);
    listener = {
      position: { ...initialListenerPos },
      forward: { ...initialListenerForward },
    };
    nextSfxSeq = 1;
    sfxQueue = [];
    playlist = [];
    currentTrack = null;
    previousTrack = null;
    crossfading = false;
    crossfadeProgress = 1;
    resolveZone(initialZoneName);
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      ignoredPackets: 0,
      stoppedEffects: 0,
      lastError: null,
    };
    emit();
    return getSnapshot();
  }

  resolveZone(initialZoneName);

  return {
    applyPacket,
    applyMessage,
    setVolume,
    setMuted,
    setZone,
    setListener,
    getSpatialGain,
    getSnapshot,
    subscribe,
    reset,
  };
}
