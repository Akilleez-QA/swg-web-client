// Live SWG Beast Master Incubator & Mutations runtime.
// Wired directly to existing SWG parity codecs:
//   - CM_incubatorStart  (605) via controller-wave5.js
//   - CM_incubatorCommit (606) via controller-wave4.js
//   - CM_incubatorCancel (607) via controller-wave7.js
//   - CM_petToolbarSlot0..8 (1229..1237) & OBJ_CONTROLLER_MESSAGE_OPCODE via controller-messages.js
//   - Unified dispatch via lib/parity/index.js
//
// Pure, zero-host-path ESM. Deterministic integer/bounded math, prototype-safe,
// strictly capped collections, deeply frozen immutable snapshots.

import { LoginError } from '../login.js';
import {
  CM_CODES,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
} from './controller-messages.js';
import {
  CONTROLLER_WAVE4_CODES,
  encodeIncubatorCommit,
} from './controller-wave4.js';
import {
  CONTROLLER_WAVE5_CODES,
} from './controller-wave5.js';
import {
  CONTROLLER_WAVE7_CODES,
} from './controller-wave7.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
} from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const INCUBATOR_SKILL_KEYS = Object.freeze([
  'survival',
  'beastialResilience',
  'cunning',
  'intelligence',
  'aggression',
  'huntersInstinct',
]);

export const INCUBATOR_SKILL_LABELS = Object.freeze({
  survival: 'Survival',
  beastialResilience: 'Beastial Resilience',
  cunning: 'Cunning',
  intelligence: 'Intelligence',
  aggression: 'Aggression',
  huntersInstinct: "Hunter's Instinct",
});

const SKILL_ALIASES = Object.freeze(
  Object.assign(Object.create(null), {
    survival: 'survival',
    beastialResilience: 'beastialResilience',
    beast: 'beastialResilience',
    fortitude: 'beastialResilience',
    resilience: 'beastialResilience',
    cunning: 'cunning',
    intelligence: 'intelligence',
    aggression: 'aggression',
    huntersInstinct: 'huntersInstinct',
    hunter: 'huntersInstinct',
  }),
);

export const ENZYME_SLOTS = Object.freeze(['hydrolase', 'isomerase', 'lyase']);

const DNA_SLOT_ALIASES = new Set(['dna', 'primary', 'template', 'slot1', '0', '1']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const SAFE_BEAST_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _'-]{1,31}$/;
const SAFE_NETWORK_ID_RE = /^-?\d{1,20}$/;

const PET_TOOLBAR_MIN = CM_CODES.CM_petToolbarSlot0 ?? 1229;
const PET_TOOLBAR_MAX = CM_CODES.CM_petToolbarSlot8 ?? 1237;

const CM_INCUBATOR_START = CONTROLLER_WAVE5_CODES.CM_incubatorStart ?? 605;
const CM_INCUBATOR_COMMIT = CONTROLLER_WAVE4_CODES.CM_incubatorCommit ?? 606;
const CM_INCUBATOR_CANCEL = CONTROLLER_WAVE7_CODES.CM_incubatorCancel ?? 607;

export const INCUBATOR_LIMITS = Object.freeze({
  minSession: 1,
  maxSession: 3,
  defaultSessionBudget: 10,
  maxSessionBudget: 100,
  maxPointsPerAttr: 100,
  maxGauge: 100,
  defaultMaxRosterSize: 20,
  hardMaxRosterSize: 50,
  maxHistoryEntries: 12,
  maxSubscribers: 128,
  maxTemplateLength: 128,
  maxLabelLength: 64,
  powerCostPerStage: 25,
  minBeastNameLength: 2,
  maxBeastNameLength: 32,
});

export const MUTATION_TIERS = Object.freeze([
  Object.freeze({ tier: 0, code: 'standard', label: 'Standard', minScore: 0 }),
  Object.freeze({ tier: 1, code: 'minor', label: 'Minor Variant', minScore: 20 }),
  Object.freeze({ tier: 2, code: 'rare', label: 'Rare Morph', minScore: 45 }),
  Object.freeze({ tier: 3, code: 'apex', label: 'Apex Mutation', minScore: 70 }),
  Object.freeze({ tier: 4, code: 'mythic', label: 'Mythic Chimera', minScore: 90 }),
]);

const SKILL_WIRE_INITIAL = Object.freeze({
  survival: 'initialPointsSurvival',
  beastialResilience: 'initialPointsBeastialResilience',
  cunning: 'initialPointsCunning',
  intelligence: 'initialPointsIntelligence',
  aggression: 'initialPointsAggression',
  huntersInstinct: 'initialPointsHuntersInstinct',
});

const SKILL_WIRE_TOTAL = Object.freeze({
  survival: 'totalPointsSurvival',
  beastialResilience: 'totalPointsBeastialResilience',
  cunning: 'totalPointsCunning',
  intelligence: 'totalPointsIntelligence',
  aggression: 'totalPointsAggression',
  huntersInstinct: 'totalPointsHuntersInstinct',
});

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clampInt(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function requireBoundedInt(value, min, max, fallback = undefined) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!isFiniteNumber(value)) return null;
  if (!Number.isInteger(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

function coerceBoundedInt(value, min, max, fallback) {
  if (value === undefined) return fallback;
  if (!isFiniteNumber(value)) return null;
  return clampInt(value, min, max);
}

function sanitizeText(value, maxLen = INCUBATOR_LIMITS.maxLabelLength) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return cleaned.slice(0, maxLen);
}

function sanitizeNetworkId(value, fallback = '0') {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'bigint') {
    const s = value.toString();
    return SAFE_NETWORK_ID_RE.test(s) ? s : null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (SAFE_NETWORK_ID_RE.test(trimmed)) return trimmed;
    if (SAFE_KEY_RE.test(trimmed) && !FORBIDDEN_KEYS.has(trimmed)) return trimmed;
    return null;
  }
  return null;
}

function toWireNetworkId(value) {
  if (typeof value === 'string' && SAFE_NETWORK_ID_RE.test(value)) return value;
  return '0';
}

function validateBeastName(raw) {
  if (typeof raw !== 'string') return null;
  if (CONTROL_CHAR_RE.test(raw)) return null;
  if (raw.includes('<') || raw.includes('>')) return null;
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (
    normalized.length < INCUBATOR_LIMITS.minBeastNameLength ||
    normalized.length > INCUBATOR_LIMITS.maxBeastNameLength
  ) {
    return null;
  }
  if (!SAFE_BEAST_NAME_RE.test(normalized)) return null;
  return normalized;
}

function deriveTemplateLabel(templateName) {
  const clean = sanitizeText(templateName, INCUBATOR_LIMITS.maxTemplateLength);
  if (!clean) return 'Incubated Beast';
  const base = clean.split('/').pop() ?? clean;
  const stem = base.replace(/\.iff$/i, '').replace(/^beast_/i, '').replace(/_/g, ' ').trim();
  const titled = stem
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ');
  return validateBeastName(titled) ?? 'Incubated Beast';
}

function toUint8View(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new LoginError('protocol');
  try {
    const backing = bytes.buffer;
    if (!backing || backing.detached) throw new LoginError('protocol');
    return new Uint8Array(backing, bytes.byteOffset, bytes.byteLength);
  } catch {
    throw new LoginError('protocol');
  }
}

function zeroPoints() {
  return {
    survival: 0,
    beastialResilience: 0,
    cunning: 0,
    intelligence: 0,
    aggression: 0,
    huntersInstinct: 0,
  };
}

function sumPoints(mapObj) {
  let total = 0;
  for (const key of INCUBATOR_SKILL_KEYS) {
    total += mapObj[key] ?? 0;
  }
  return total;
}

function freezePoints(mapObj) {
  const out = {};
  for (const key of INCUBATOR_SKILL_KEYS) {
    out[key] = mapObj[key] ?? 0;
  }
  return Object.freeze(out);
}

function fail(code, error, extra = null) {
  if (extra && isPlainObject(extra)) {
    return Object.freeze({ ok: false, code, error, ...extra });
  }
  return Object.freeze({ ok: false, code, error });
}

function normalizeSkillKey(raw) {
  if (typeof raw !== 'string') return null;
  if (FORBIDDEN_KEYS.has(raw)) return null;
  return SKILL_ALIASES[raw] ?? null;
}

function computeEnzymeBonusPoints(enzymes) {
  const bonus = zeroPoints();
  for (const slot of ENZYME_SLOTS) {
    const entry = enzymes[slot];
    if (!entry || !entry.statBonus) continue;
    for (const key of INCUBATOR_SKILL_KEYS) {
      bonus[key] += entry.statBonus[key] ?? 0;
    }
  }
  return bonus;
}

function computeMetrics(state) {
  const dna = state.dnaSlot;
  const hydrolase = state.enzymes.hydrolase;
  const isomerase = state.enzymes.isomerase;
  const lyase = state.enzymes.lyase;

  const qualityParts = [
    { entry: dna, weight: 40 },
    { entry: hydrolase, weight: 20 },
    { entry: isomerase, weight: 20 },
    { entry: lyase, weight: 20 },
  ];
  let qWeight = 0;
  let qSum = 0;
  for (const part of qualityParts) {
    if (part.entry) {
      qWeight += part.weight;
      qSum += part.entry.quality * part.weight;
    }
  }
  const quality = qWeight > 0 ? clampInt(qSum / qWeight, 0, 100) : 0;

  const enzymeMutagenSum =
    (hydrolase ? hydrolase.mutagen : 0) +
    (isomerase ? isomerase.mutagen : 0) +
    (lyase ? lyase.mutagen : 0);
  const gaugeDelta =
    Math.abs(state.temperatureGauge - 50) + Math.abs(state.nutrientGauge - 50);
  const gaugeDrift = Math.floor(gaugeDelta / 10);
  const hasAnySlot = Boolean(dna || hydrolase || isomerase || lyase);
  const mutagen = hasAnySlot
    ? clampInt((dna ? dna.mutagen : 0) + Math.floor(enzymeMutagenSum / 3) + gaugeDrift, 0, 100)
    : 0;

  const purityParts = [
    { entry: dna, weight: 40 },
    { entry: hydrolase, weight: 25 },
    { entry: isomerase, weight: 20 },
    { entry: lyase, weight: 15 },
  ];
  let pWeight = 0;
  let pSum = 0;
  for (const part of purityParts) {
    if (part.entry) {
      pWeight += part.weight;
      pSum += part.entry.purity * part.weight;
    }
  }
  const rawPurity = pWeight > 0 ? Math.floor(pSum / pWeight) : 0;
  const purity = pWeight > 0
    ? clampInt(rawPurity - Math.floor(mutagen / 5), 0, 100)
    : 0;

  const stability = hasAnySlot
    ? clampInt(100 - Math.floor(mutagen * 0.6) + Math.floor(purity * 0.3) - Math.floor(gaugeDelta / 4), 0, 100)
    : 0;

  return { quality, purity, mutagen, stability, gaugeDelta };
}

function computeTotals(initialPoints, allocatedPoints, enzymeBonus) {
  const totals = zeroPoints();
  for (const key of INCUBATOR_SKILL_KEYS) {
    totals[key] =
      (initialPoints[key] ?? 0) +
      (allocatedPoints[key] ?? 0) +
      (enzymeBonus[key] ?? 0);
  }
  return totals;
}

function evaluateMutation(state, metrics, totals) {
  const dna = state.dnaSlot;
  if (!dna) {
    return Object.freeze({
      tier: 0,
      code: 'none',
      label: 'None',
      score: 0,
      chancePct: 0,
      mutated: false,
      predictedTraits: Object.freeze([]),
      predictedStats: Object.freeze({
        level: 1,
        health: 0,
        action: 0,
        armor: 0,
        dps: 0,
        colorIndex: state.colorIndex,
      }),
    });
  }

  const score = clampInt(
    Math.floor(metrics.mutagen * 0.6 + metrics.quality * 0.25 + metrics.purity * 0.15),
    0,
    100,
  );

  let tierDef = MUTATION_TIERS[0];
  for (const candidate of MUTATION_TIERS) {
    if (score >= candidate.minScore) tierDef = candidate;
  }

  let chancePct = 0;
  if (tierDef.tier === 1) {
    chancePct = clampInt(20 + Math.floor((score - 20) * 0.8), 20, 44);
  } else if (tierDef.tier === 2) {
    chancePct = clampInt(45 + Math.floor((score - 45) * 1.0), 45, 74);
  } else if (tierDef.tier === 3) {
    chancePct = clampInt(75 + Math.floor((score - 70) * 0.8), 75, 94);
  } else if (tierDef.tier === 4) {
    chancePct = 95;
  }

  const level = clampInt(
    (dna.level ?? 1) + Math.floor(metrics.quality / 15) + tierDef.tier * 2,
    1,
    90,
  );
  const health = 1200 + level * 140 + totals.beastialResilience * 95 + totals.survival * 55 + tierDef.tier * 250;
  const action = 600 + level * 55 + totals.cunning * 45 + totals.intelligence * 40 + tierDef.tier * 80;
  const armor = clampInt(
    100 + level * 30 + totals.beastialResilience * 65 + Math.floor(metrics.purity * 4) + tierDef.tier * 120,
    0,
    9000,
  );
  const dps = clampInt(
    25 + level * 6 + totals.aggression * 14 + totals.huntersInstinct * 12 + Math.floor(metrics.quality / 2) + tierDef.tier * 22,
    1,
    5000,
  );

  const traits = [];
  if (totals.aggression >= 5) traits.push('Ferocious Strike');
  if (totals.beastialResilience >= 5) traits.push('Thick Hide');
  if (totals.huntersInstinct >= 5) traits.push('Apex Stalker');
  if (totals.cunning >= 5) traits.push('Cunning Reflex');
  if (totals.survival >= 5) traits.push('Wilderness Hardy');
  if (totals.intelligence >= 5) traits.push('Quick Learner');
  if (tierDef.tier >= 2) traits.push('Mutant Lineage');
  if (tierDef.tier >= 3) traits.push('Bioluminescent Hide');
  if (tierDef.tier === 4) traits.push('Chimera Sovereignty');

  const colorIndex = state.enzymes.lyase?.colorIndex ?? state.colorIndex ?? dna.colorIndex ?? 0;

  return Object.freeze({
    tier: tierDef.tier,
    code: tierDef.code,
    label: tierDef.label,
    score,
    chancePct,
    mutated: tierDef.tier >= 1,
    predictedTraits: Object.freeze(traits),
    predictedStats: Object.freeze({
      level,
      health,
      action,
      armor,
      dps,
      colorIndex: clampInt(colorIndex, 0, 63),
    }),
  });
}

function cloneDna(dna) {
  if (!dna) return null;
  return Object.freeze({
    id: dna.id,
    name: dna.name,
    template: dna.template,
    quality: dna.quality,
    purity: dna.purity,
    mutagen: dna.mutagen,
    level: dna.level,
    colorIndex: dna.colorIndex,
  });
}

function cloneEnzyme(enzyme) {
  if (!enzyme) return null;
  return Object.freeze({
    id: enzyme.id,
    slot: enzyme.slot,
    name: enzyme.name,
    quality: enzyme.quality,
    purity: enzyme.purity,
    mutagen: enzyme.mutagen,
    colorIndex: enzyme.colorIndex,
    statBonus: freezePoints(enzyme.statBonus),
  });
}

function cloneBeast(beast) {
  if (!beast) return null;
  return Object.freeze({
    id: beast.id,
    name: beast.name,
    template: beast.template,
    level: beast.level,
    health: beast.health,
    action: beast.action,
    armor: beast.armor,
    dps: beast.dps,
    quality: beast.quality,
    purity: beast.purity,
    mutagen: beast.mutagen,
    mutationTier: beast.mutationTier,
    mutationCode: beast.mutationCode,
    mutationLabel: beast.mutationLabel,
    colorIndex: beast.colorIndex,
    traits: Object.freeze([...beast.traits]),
    gauges: Object.freeze({
      happiness: beast.gauges.happiness,
      hunger: beast.gauges.hunger,
      loyalty: beast.gauges.loyalty,
    }),
    skills: freezePoints(beast.skills),
  });
}

function parseDnaInput(dna) {
  if (dna === null) return { ok: true, value: null };
  if (!isPlainObject(dna) || hasForbiddenOwnKey(dna)) {
    return fail('invalid_dna', 'DNA sample must be a plain object without forbidden keys.');
  }
  const id = sanitizeNetworkId(dna.id, '0');
  if (id === null) return fail('invalid_dna', 'DNA id is invalid.');
  const quality = coerceBoundedInt(dna.quality, 0, 100, 50);
  const purity = coerceBoundedInt(dna.purity, 0, 100, quality ?? 50);
  const mutagen = coerceBoundedInt(dna.mutagen, 0, 100, 0);
  const level = coerceBoundedInt(dna.level, 1, 90, 1);
  const colorIndex = coerceBoundedInt(dna.colorIndex, 0, 63, 0);
  if (quality === null || purity === null || mutagen === null || level === null || colorIndex === null) {
    return fail('invalid_dna', 'DNA numeric attributes must be finite numbers.');
  }
  const template = sanitizeText(dna.template ?? '', INCUBATOR_LIMITS.maxTemplateLength);
  const name = sanitizeText(dna.name ?? '', INCUBATOR_LIMITS.maxLabelLength) || deriveTemplateLabel(template) || 'DNA Sample';
  return {
    ok: true,
    value: { id, name, template, quality, purity, mutagen, level, colorIndex },
  };
}

function parseEnzymeInput(slot, enzyme) {
  if (enzyme === null) return { ok: true, value: null };
  if (!isPlainObject(enzyme) || hasForbiddenOwnKey(enzyme)) {
    return fail('invalid_enzyme', 'Enzyme sample must be a plain object without forbidden keys.');
  }
  if (enzyme.type !== undefined) {
    const t = typeof enzyme.type === 'string' ? enzyme.type.trim().toLowerCase() : '';
    if (t !== slot) {
      return fail('enzyme_slot_mismatch', `Enzyme type "${t}" does not match slot "${slot}".`);
    }
  }
  const id = sanitizeNetworkId(enzyme.id, '0');
  if (id === null) return fail('invalid_enzyme', 'Enzyme id is invalid.');
  const quality = coerceBoundedInt(enzyme.quality, 0, 100, 50);
  const purity = coerceBoundedInt(enzyme.purity, 0, 100, quality ?? 50);
  const mutagen = coerceBoundedInt(enzyme.mutagen, 0, 100, 0);
  const colorIndex = enzyme.colorIndex === undefined
    ? null
    : coerceBoundedInt(enzyme.colorIndex, 0, 63, 0);
  if (quality === null || purity === null || mutagen === null || (enzyme.colorIndex !== undefined && colorIndex === null)) {
    return fail('invalid_enzyme', 'Enzyme numeric attributes must be finite numbers.');
  }

  const statBonus = zeroPoints();
  if (enzyme.statBonus !== undefined) {
    if (!isPlainObject(enzyme.statBonus) || hasForbiddenOwnKey(enzyme.statBonus)) {
      return fail('invalid_enzyme', 'Enzyme statBonus must be a plain object without forbidden keys.');
    }
    for (const rawKey of Object.keys(enzyme.statBonus)) {
      const canonical = normalizeSkillKey(rawKey);
      if (!canonical) {
        return fail('invalid_enzyme', `Unknown enzyme statBonus key "${rawKey}".`);
      }
      const val = requireBoundedInt(enzyme.statBonus[rawKey], 0, 5);
      if (val === null) {
        return fail('invalid_enzyme', `Enzyme statBonus "${rawKey}" must be an integer 0..5.`);
      }
      statBonus[canonical] = val;
    }
  }

  const defaultName = `${slot[0].toUpperCase()}${slot.slice(1)} Enzyme`;
  const name = sanitizeText(enzyme.name ?? '', INCUBATOR_LIMITS.maxLabelLength) || defaultName;
  return {
    ok: true,
    value: { id, slot, name, quality, purity, mutagen, colorIndex, statBonus },
  };
}

function normalizeWirePoints(msg, wireMap) {
  const pts = zeroPoints();
  for (const key of INCUBATOR_SKILL_KEYS) {
    const field = wireMap[key];
    const val = msg[field];
    if (val === undefined) continue;
    if (!isFiniteNumber(val)) return null;
    pts[key] = clampInt(val, 0, INCUBATOR_LIMITS.maxPointsPerAttr);
  }
  return pts;
}

export function createIncubatorBeastRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const defaultSessionBudget = requireBoundedInt(
    options.defaultSessionBudget,
    1,
    INCUBATOR_LIMITS.maxSessionBudget,
    INCUBATOR_LIMITS.defaultSessionBudget,
  ) ?? INCUBATOR_LIMITS.defaultSessionBudget;
  const maxRosterSize = requireBoundedInt(
    options.maxRosterSize,
    1,
    INCUBATOR_LIMITS.hardMaxRosterSize,
    INCUBATOR_LIMITS.defaultMaxRosterSize,
  ) ?? INCUBATOR_LIMITS.defaultMaxRosterSize;

  const subscribers = new Set();
  const roster = new Map();
  let state;
  let lastPetToolbarSlot = null;
  let lastCommittedPacketBytes = 0;
  let nextBeastSeq = 1;
  let seq = 0;

  function makeInitialState() {
    return {
      status: 'idle',
      active: false,
      sessionNumber: 1,
      playerId: '0',
      terminalId: '0',
      creatureTemplateName: '',
      powerGauge: 100,
      temperatureGauge: 50,
      nutrientGauge: 50,
      colorIndex: 0,
      sessionBudget: defaultSessionBudget,
      initialPoints: zeroPoints(),
      allocatedPoints: zeroPoints(),
      dnaSlot: null,
      enzymes: {
        hydrolase: null,
        isomerase: null,
        lyase: null,
      },
      history: [],
      selectedBeastId: null,
    };
  }

  state = makeInitialState();

  function buildSnapshot() {
    const enzymeBonus = computeEnzymeBonusPoints(state.enzymes);
    const totalPoints = computeTotals(state.initialPoints, state.allocatedPoints, enzymeBonus);
    const usedBudget = sumPoints(state.allocatedPoints);
    const remainingBudget = Math.max(0, state.sessionBudget - usedBudget);
    const metrics = computeMetrics(state);
    const mutation = evaluateMutation(state, metrics, totalPoints);
    const rosterList = [...roster.values()].map(cloneBeast);
    const selectedBeast = state.selectedBeastId && roster.has(state.selectedBeastId)
      ? cloneBeast(roster.get(state.selectedBeastId))
      : null;

    return Object.freeze({
      seq,
      session: Object.freeze({
        status: state.status,
        active: state.active,
        sessionNumber: state.sessionNumber,
        maxSessions: INCUBATOR_LIMITS.maxSession,
        playerId: state.playerId,
        terminalId: state.terminalId,
        creatureTemplateName: state.creatureTemplateName,
        powerGauge: state.powerGauge,
        temperatureGauge: state.temperatureGauge,
        nutrientGauge: state.nutrientGauge,
        colorIndex: state.colorIndex,
        budget: state.sessionBudget,
        usedBudget,
        remainingBudget,
        lastCommittedPacketBytes,
      }),
      slots: Object.freeze({
        dna: cloneDna(state.dnaSlot),
        hydrolase: cloneEnzyme(state.enzymes.hydrolase),
        isomerase: cloneEnzyme(state.enzymes.isomerase),
        lyase: cloneEnzyme(state.enzymes.lyase),
      }),
      attributes: Object.freeze({
        keys: INCUBATOR_SKILL_KEYS,
        initial: freezePoints(state.initialPoints),
        allocated: freezePoints(state.allocatedPoints),
        enzymeBonus: freezePoints(enzymeBonus),
        total: freezePoints(totalPoints),
        budget: state.sessionBudget,
        usedBudget,
        remainingBudget,
      }),
      metrics: Object.freeze({
        quality: metrics.quality,
        purity: metrics.purity,
        mutagen: metrics.mutagen,
        stability: metrics.stability,
        gaugeDelta: metrics.gaugeDelta,
      }),
      mutation,
      history: Object.freeze(
        state.history.map((entry) =>
          Object.freeze({
            sessionNumber: entry.sessionNumber,
            dnaId: entry.dnaId,
            quality: entry.quality,
            purity: entry.purity,
            mutagen: entry.mutagen,
            mutationTier: entry.mutationTier,
            mutationLabel: entry.mutationLabel,
            allocatedPoints: freezePoints(entry.allocatedPoints),
            totalPoints: freezePoints(entry.totalPoints),
          }),
        ),
      ),
      roster: Object.freeze(rosterList),
      rosterCount: rosterList.length,
      maxRosterSize,
      selectedBeastId: state.selectedBeastId,
      selectedBeast,
      lastPetToolbarSlot,
    });
  }

  function emit() {
    seq += 1;
    const snap = buildSnapshot();
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state remains consistent.
      }
    }
    return snap;
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe expects a listener function');
    }
    if (subscribers.size >= INCUBATOR_LIMITS.maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError('subscriber limit reached');
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function loadSession(config = {}) {
    if (!isPlainObject(config) || hasForbiddenOwnKey(config)) {
      return fail('invalid_config', 'Session config must be a plain object without forbidden keys.');
    }

    const sessionNumber = requireBoundedInt(
      config.sessionNumber,
      INCUBATOR_LIMITS.minSession,
      INCUBATOR_LIMITS.maxSession,
      1,
    );
    if (sessionNumber === null) {
      return fail('invalid_session', 'sessionNumber must be an integer 1..3.');
    }
    const powerGauge = coerceBoundedInt(config.powerGauge, 0, 100, 100);
    const temperatureGauge = coerceBoundedInt(config.temperatureGauge, 0, 100, 50);
    const nutrientGauge = coerceBoundedInt(config.nutrientGauge, 0, 100, 50);
    const colorIndex = coerceBoundedInt(config.colorIndex ?? config.initialCreatureColorIndex, 0, 63, 0);
    const sessionBudget = requireBoundedInt(
      config.sessionBudget ?? config.budget,
      1,
      INCUBATOR_LIMITS.maxSessionBudget,
      defaultSessionBudget,
    );
    if (
      powerGauge === null ||
      temperatureGauge === null ||
      nutrientGauge === null ||
      colorIndex === null ||
      sessionBudget === null
    ) {
      return fail('invalid_config', 'Session gauges, colorIndex, and budget must be valid finite numbers.');
    }

    const playerId = sanitizeNetworkId(config.playerId, '0');
    const terminalId = sanitizeNetworkId(config.terminalId, '0');
    if (playerId === null || terminalId === null) {
      return fail('invalid_config', 'playerId or terminalId is invalid.');
    }

    const nextInitial = zeroPoints();
    if (config.initialPoints !== undefined) {
      if (!isPlainObject(config.initialPoints) || hasForbiddenOwnKey(config.initialPoints)) {
        return fail('invalid_config', 'initialPoints must be a plain object without forbidden keys.');
      }
      const seen = new Set();
      for (const rawKey of Object.keys(config.initialPoints)) {
        const canonical = normalizeSkillKey(rawKey);
        if (!canonical) return fail('invalid_attribute', `Unknown attribute "${rawKey}".`);
        if (seen.has(canonical)) return fail('duplicate_attribute', `Duplicate attribute "${canonical}".`);
        seen.add(canonical);
        const val = requireBoundedInt(config.initialPoints[rawKey], 0, INCUBATOR_LIMITS.maxPointsPerAttr);
        if (val === null) return fail('invalid_points', `Invalid initialPoints for "${rawKey}".`);
        nextInitial[canonical] = val;
      }
    }

    let nextDna = state.dnaSlot;
    if (config.dna !== undefined) {
      const parsed = parseDnaInput(config.dna);
      if (!parsed.ok) return parsed;
      nextDna = parsed.value;
    }

    const nextEnzymes = {
      hydrolase: state.enzymes.hydrolase,
      isomerase: state.enzymes.isomerase,
      lyase: state.enzymes.lyase,
    };
    if (config.enzymes !== undefined) {
      if (!isPlainObject(config.enzymes) || hasForbiddenOwnKey(config.enzymes)) {
        return fail('invalid_enzyme', 'enzymes must be a plain object without forbidden keys.');
      }
      for (const slot of Object.keys(config.enzymes)) {
        if (!ENZYME_SLOTS.includes(slot)) {
          return fail('invalid_slot', `Unknown enzyme slot "${slot}".`);
        }
        const parsed = parseEnzymeInput(slot, config.enzymes[slot]);
        if (!parsed.ok) return parsed;
        nextEnzymes[slot] = parsed.value;
      }
    }

    const templateName = sanitizeText(
      config.creatureTemplateName ?? nextDna?.template ?? '',
      INCUBATOR_LIMITS.maxTemplateLength,
    );

    state.status = 'active';
    state.active = true;
    state.sessionNumber = sessionNumber;
    state.playerId = playerId;
    state.terminalId = terminalId;
    state.creatureTemplateName = templateName;
    state.powerGauge = powerGauge;
    state.temperatureGauge = temperatureGauge;
    state.nutrientGauge = nutrientGauge;
    state.colorIndex = colorIndex;
    state.sessionBudget = sessionBudget;
    state.initialPoints = nextInitial;
    state.allocatedPoints = zeroPoints();
    state.dnaSlot = nextDna;
    state.enzymes = nextEnzymes;
    if (sessionNumber === 1) {
      state.history = [];
    }

    const snapshot = emit();
    return Object.freeze({ ok: true, snapshot });
  }

  function setDnaSlot(slot, dna) {
    const slotKey = typeof slot === 'number' && Number.isInteger(slot) ? String(slot) : (typeof slot === 'string' ? slot.trim().toLowerCase() : '');
    if (!slotKey || FORBIDDEN_KEYS.has(slotKey) || !DNA_SLOT_ALIASES.has(slotKey)) {
      return fail('invalid_slot', `Invalid DNA slot "${String(slot)}".`);
    }
    const parsed = parseDnaInput(dna);
    if (!parsed.ok) return parsed;
    state.dnaSlot = parsed.value;
    if (parsed.value?.template) {
      state.creatureTemplateName = parsed.value.template;
    }
    const snapshot = emit();
    return Object.freeze({ ok: true, dna: cloneDna(state.dnaSlot), snapshot });
  }

  function setEnzymeSlot(slot, enzyme) {
    const slotKey = typeof slot === 'string' ? slot.trim().toLowerCase() : '';
    if (!slotKey || FORBIDDEN_KEYS.has(slotKey) || !ENZYME_SLOTS.includes(slotKey)) {
      return fail('invalid_slot', `Invalid enzyme slot "${String(slot)}". Expected hydrolase, isomerase, or lyase.`);
    }
    const parsed = parseEnzymeInput(slotKey, enzyme);
    if (!parsed.ok) return parsed;
    state.enzymes[slotKey] = parsed.value;
    const snapshot = emit();
    return Object.freeze({ ok: true, slot: slotKey, enzyme: cloneEnzyme(state.enzymes[slotKey]), snapshot });
  }

  function allocateSkillPoints(allocs) {
    if (!state.active) {
      return fail('no_active_session', 'No active incubation session.');
    }
    if (!isPlainObject(allocs) || hasForbiddenOwnKey(allocs)) {
      return fail('invalid_allocation', 'Allocation map must be a plain object without forbidden keys.');
    }
    const keys = Object.keys(allocs);
    if (keys.length === 0) {
      return fail('invalid_allocation', 'Allocation map is empty.');
    }

    const nextAllocated = { ...state.allocatedPoints };
    const seen = new Set();
    for (const rawKey of keys) {
      const canonical = normalizeSkillKey(rawKey);
      if (!canonical) {
        return fail('invalid_attribute', `Unknown attribute "${rawKey}".`);
      }
      if (seen.has(canonical)) {
        return fail('duplicate_attribute', `Duplicate attribute target "${canonical}".`);
      }
      seen.add(canonical);
      const val = requireBoundedInt(allocs[rawKey], 0, INCUBATOR_LIMITS.maxPointsPerAttr);
      if (val === null) {
        return fail('invalid_points', `Points for "${rawKey}" must be a non-negative integer.`);
      }
      nextAllocated[canonical] = val;
    }

    const used = sumPoints(nextAllocated);
    if (used > state.sessionBudget) {
      return fail(
        'budget_exceeded',
        `Allocation (${used}) exceeds session budget (${state.sessionBudget}).`,
        { used, budget: state.sessionBudget, remaining: Math.max(0, state.sessionBudget - sumPoints(state.allocatedPoints)) },
      );
    }

    state.allocatedPoints = nextAllocated;
    const snapshot = emit();
    return Object.freeze({
      ok: true,
      allocated: freezePoints(state.allocatedPoints),
      usedBudget: used,
      remainingBudget: state.sessionBudget - used,
      snapshot,
    });
  }

  function commitSession() {
    if (!state.active) {
      return fail('no_active_session', 'No active incubation session.');
    }
    if (!state.dnaSlot) {
      return fail('missing_dna', 'A DNA sample must be loaded before committing.');
    }
    if (state.powerGauge <= 0) {
      return fail('insufficient_power', 'Incubator power gauge is depleted.');
    }

    const currentStage = state.sessionNumber;
    if (currentStage === INCUBATOR_LIMITS.maxSession && roster.size >= maxRosterSize) {
      return fail('roster_full', `Beast roster is full (${maxRosterSize}/${maxRosterSize}).`);
    }

    const enzymeBonus = computeEnzymeBonusPoints(state.enzymes);
    const totalPoints = computeTotals(state.initialPoints, state.allocatedPoints, enzymeBonus);
    const metrics = computeMetrics(state);
    const mutation = evaluateMutation(state, metrics, totalPoints);

    // Encode real CM_incubatorCommit (606) wire payload to verify codec alignment.
    try {
      const wireMsg = {
        committed: true,
        terminalId: toWireNetworkId(state.terminalId),
        slot1Id: toWireNetworkId(state.dnaSlot?.id),
        slot2Id: toWireNetworkId(state.enzymes.hydrolase?.id),
        slot3Id: toWireNetworkId(state.enzymes.isomerase?.id),
        slot4Id: toWireNetworkId(state.enzymes.lyase?.id),
        temperatureGauge: state.temperatureGauge,
        nutrientGauge: state.nutrientGauge,
        newCreatureColorIndex: mutation.predictedStats.colorIndex,
      };
      for (const key of INCUBATOR_SKILL_KEYS) {
        wireMsg[SKILL_WIRE_INITIAL[key]] = state.initialPoints[key];
        wireMsg[SKILL_WIRE_TOTAL[key]] = totalPoints[key];
      }
      lastCommittedPacketBytes = encodeIncubatorCommit(wireMsg).length;
    } catch {
      lastCommittedPacketBytes = 0;
    }

    const historyEntry = {
      sessionNumber: currentStage,
      dnaId: state.dnaSlot.id,
      quality: metrics.quality,
      purity: metrics.purity,
      mutagen: metrics.mutagen,
      mutationTier: mutation.tier,
      mutationLabel: mutation.label,
      allocatedPoints: { ...state.allocatedPoints },
      totalPoints: { ...totalPoints },
    };
    state.history.push(historyEntry);
    if (state.history.length > INCUBATOR_LIMITS.maxHistoryEntries) {
      state.history.splice(0, state.history.length - INCUBATOR_LIMITS.maxHistoryEntries);
    }

    // Carry forward base + allocated points (enzyme bonuses remain slot-derived).
    for (const key of INCUBATOR_SKILL_KEYS) {
      state.initialPoints[key] = clampInt(
        state.initialPoints[key] + state.allocatedPoints[key],
        0,
        INCUBATOR_LIMITS.maxPointsPerAttr,
      );
    }
    state.allocatedPoints = zeroPoints();
    state.powerGauge = Math.max(0, state.powerGauge - INCUBATOR_LIMITS.powerCostPerStage);

    if (currentStage < INCUBATOR_LIMITS.maxSession) {
      state.sessionNumber = currentStage + 1;
      const snapshot = emit();
      return Object.freeze({
        ok: true,
        stage: 'advanced',
        sessionNumber: state.sessionNumber,
        hatched: false,
        beast: null,
        snapshot,
      });
    }

    const beastId = `beast-${nextBeastSeq}`;
    nextBeastSeq += 1;
    const defaultName = validateBeastName(state.dnaSlot.name) ?? deriveTemplateLabel(state.creatureTemplateName);
    const beast = {
      id: beastId,
      name: defaultName,
      template: state.creatureTemplateName || state.dnaSlot.template,
      level: mutation.predictedStats.level,
      health: mutation.predictedStats.health,
      action: mutation.predictedStats.action,
      armor: mutation.predictedStats.armor,
      dps: mutation.predictedStats.dps,
      quality: metrics.quality,
      purity: metrics.purity,
      mutagen: metrics.mutagen,
      mutationTier: mutation.tier,
      mutationCode: mutation.code,
      mutationLabel: mutation.label,
      colorIndex: mutation.predictedStats.colorIndex,
      traits: [...mutation.predictedTraits],
      gauges: {
        happiness: 75,
        hunger: 80,
        loyalty: 50,
      },
      skills: { ...totalPoints },
    };

    roster.set(beastId, beast);
    state.selectedBeastId = beastId;
    state.active = false;
    state.status = 'hatched';

    const snapshot = emit();
    return Object.freeze({
      ok: true,
      stage: 'hatched',
      sessionNumber: currentStage,
      hatched: true,
      beast: cloneBeast(beast),
      snapshot,
    });
  }

  function cancelSession() {
    if (!state.active) {
      return fail('no_active_session', 'No active incubation session.');
    }
    state.active = false;
    state.status = 'cancelled';
    state.allocatedPoints = zeroPoints();
    const snapshot = emit();
    return Object.freeze({ ok: true, status: state.status, snapshot });
  }

  function releaseBeast(beastId) {
    if (typeof beastId !== 'string' || FORBIDDEN_KEYS.has(beastId) || !roster.has(beastId)) {
      return fail('unknown_beast', 'Beast ID not found in roster.');
    }
    const removed = roster.get(beastId);
    roster.delete(beastId);
    if (state.selectedBeastId === beastId) {
      state.selectedBeastId = null;
    }
    const snapshot = emit();
    return Object.freeze({
      ok: true,
      beastId,
      beast: cloneBeast(removed),
      rosterSize: roster.size,
      snapshot,
    });
  }

  function renameBeast(beastId, name) {
    if (typeof beastId !== 'string' || FORBIDDEN_KEYS.has(beastId) || !roster.has(beastId)) {
      return fail('unknown_beast', 'Beast ID not found in roster.');
    }
    const clean = validateBeastName(name);
    if (!clean) {
      return fail('invalid_name', 'Beast name must be 2-32 safe characters (letters, digits, space, _, \', -).');
    }
    const beast = roster.get(beastId);
    beast.name = clean;
    const snapshot = emit();
    return Object.freeze({ ok: true, beast: cloneBeast(beast), snapshot });
  }

  function selectBeast(beastId) {
    if (beastId === null) {
      state.selectedBeastId = null;
      const snapshot = emit();
      return Object.freeze({ ok: true, selectedBeastId: null, beast: null, snapshot });
    }
    if (typeof beastId !== 'string' || FORBIDDEN_KEYS.has(beastId) || !roster.has(beastId)) {
      return fail('unknown_beast', 'Beast ID not found in roster.');
    }
    state.selectedBeastId = beastId;
    const snapshot = emit();
    return Object.freeze({
      ok: true,
      selectedBeastId: beastId,
      beast: cloneBeast(roster.get(beastId)),
      snapshot,
    });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) {
      return fail('invalid_message', 'Message must be a plain object without forbidden keys.');
    }
    const type = typeof msg.type === 'string' ? sanitizeText(msg.type, 64) : '';
    if (!type) {
      return fail('invalid_message', 'Message is missing a valid type.');
    }

    switch (type) {
      case 'CM_incubatorStart': {
        const initialPoints = normalizeWirePoints(msg, SKILL_WIRE_INITIAL);
        if (!initialPoints) {
          return fail('invalid_message', 'CM_incubatorStart contains non-finite skill points.');
        }
        const rawSession = isFiniteNumber(msg.sessionNumber) ? clampInt(msg.sessionNumber, 1, 3) : 1;
        const res = loadSession({
          sessionNumber: rawSession,
          playerId: msg.playerId,
          terminalId: msg.terminalId,
          powerGauge: msg.powerGauge,
          temperatureGauge: msg.temperatureGauge,
          nutrientGauge: msg.nutrientGauge,
          initialCreatureColorIndex: msg.initialCreatureColorIndex,
          creatureTemplateName: msg.creatureTemplateName,
          initialPoints,
        });
        if (!res.ok) return Object.freeze({ ...res, applied: false, type });
        return Object.freeze({ ok: true, applied: true, type });
      }

      case 'CM_incubatorCommit': {
        const temp = coerceBoundedInt(msg.temperatureGauge, 0, 100, state.temperatureGauge);
        const nutr = coerceBoundedInt(msg.nutrientGauge, 0, 100, state.nutrientGauge);
        const color = coerceBoundedInt(msg.newCreatureColorIndex, 0, 63, state.colorIndex);
        if (temp === null || nutr === null || color === null) {
          return fail('invalid_message', 'CM_incubatorCommit gauges must be finite numbers.');
        }
        const wireInitial = normalizeWirePoints(msg, SKILL_WIRE_INITIAL);
        const wireTotal = normalizeWirePoints(msg, SKILL_WIRE_TOTAL);
        if (!wireInitial || !wireTotal) {
          return fail('invalid_message', 'CM_incubatorCommit contains non-finite skill points.');
        }

        let used = 0;
        const nextAllocated = zeroPoints();
        for (const key of INCUBATOR_SKILL_KEYS) {
          const delta = Math.max(0, wireTotal[key] - wireInitial[key]);
          nextAllocated[key] = delta;
          used += delta;
        }
        if (used > state.sessionBudget) {
          return fail(
            'budget_exceeded',
            `Allocation (${used}) exceeds session budget (${state.sessionBudget}).`,
            { used, budget: state.sessionBudget, applied: false, type },
          );
        }

        const nextTerminalId = sanitizeNetworkId(msg.terminalId, state.terminalId) ?? state.terminalId;
        const hasIncomingDna = Boolean(msg.slot1Id && sanitizeNetworkId(msg.slot1Id, '0') !== '0');
        if (msg.committed === true && state.active) {
          if (!state.dnaSlot && !hasIncomingDna) {
            return fail('missing_dna', 'A DNA sample must be loaded before committing.', { applied: false, type });
          }
          if (state.powerGauge <= 0) {
            return fail('insufficient_power', 'Incubator power gauge is depleted.', { applied: false, type });
          }
          if (state.sessionNumber === INCUBATOR_LIMITS.maxSession && roster.size >= maxRosterSize) {
            return fail('roster_full', `Beast roster is full (${maxRosterSize}/${maxRosterSize}).`, { applied: false, type });
          }
        }

        state.terminalId = nextTerminalId;
        state.temperatureGauge = temp;
        state.nutrientGauge = nutr;
        state.colorIndex = color;

        if (hasIncomingDna) {
          state.dnaSlot = {
            id: sanitizeNetworkId(msg.slot1Id, '0'),
            name: state.dnaSlot?.name ?? (deriveTemplateLabel(state.creatureTemplateName) || 'DNA Sample'),
            template: state.dnaSlot?.template ?? state.creatureTemplateName,
            quality: state.dnaSlot?.quality ?? 60,
            purity: state.dnaSlot?.purity ?? 60,
            mutagen: state.dnaSlot?.mutagen ?? 20,
            level: state.dnaSlot?.level ?? 1,
            colorIndex: color,
          };
        }
        const slotMap = [
          ['hydrolase', msg.slot2Id],
          ['isomerase', msg.slot3Id],
          ['lyase', msg.slot4Id],
        ];
        for (const [slotName, wireId] of slotMap) {
          const cleanId = sanitizeNetworkId(wireId, '0');
          if (cleanId && cleanId !== '0' && !state.enzymes[slotName]) {
            state.enzymes[slotName] = {
              id: cleanId,
              slot: slotName,
              name: `${slotName[0].toUpperCase()}${slotName.slice(1)} Enzyme`,
              quality: 50,
              purity: 50,
              mutagen: 10,
              colorIndex: slotName === 'lyase' ? color : null,
              statBonus: zeroPoints(),
            };
          }
        }

        for (const key of INCUBATOR_SKILL_KEYS) {
          state.initialPoints[key] = wireInitial[key];
        }
        state.allocatedPoints = nextAllocated;

        if (msg.committed === true && state.active) {
          const commitRes = commitSession();
          return Object.freeze({ ok: commitRes.ok, applied: commitRes.ok, type, code: commitRes.code, stage: commitRes.stage });
        }

        emit();
        return Object.freeze({ ok: true, applied: true, type });
      }

      case 'CM_incubatorCancel': {
        state.active = false;
        state.status = 'cancelled';
        state.allocatedPoints = zeroPoints();
        emit();
        return Object.freeze({ ok: true, applied: true, type });
      }

      case 'IncubatorDnaSample': {
        const res = setDnaSlot('dna', msg.dna ?? null);
        return Object.freeze({ ...res, applied: res.ok, type });
      }

      case 'IncubatorEnzymeSample': {
        const res = setEnzymeSlot(msg.slot, msg.enzyme ?? null);
        return Object.freeze({ ...res, applied: res.ok, type });
      }

      case 'BeastGaugeUpdate': {
        const targetId = typeof msg.beastId === 'string' ? msg.beastId : state.selectedBeastId;
        if (!targetId || FORBIDDEN_KEYS.has(targetId) || !roster.has(targetId)) {
          return fail('unknown_beast', 'Beast ID not found in roster.');
        }
        const beast = roster.get(targetId);
        const happiness = msg.happiness === undefined
          ? beast.gauges.happiness
          : coerceBoundedInt(msg.happiness, 0, 100, beast.gauges.happiness);
        const hunger = msg.hunger === undefined
          ? beast.gauges.hunger
          : coerceBoundedInt(msg.hunger, 0, 100, beast.gauges.hunger);
        const loyalty = msg.loyalty === undefined
          ? beast.gauges.loyalty
          : coerceBoundedInt(msg.loyalty, 0, 100, beast.gauges.loyalty);
        if (happiness === null || hunger === null || loyalty === null) {
          return fail('invalid_message', 'Beast gauges must be finite numbers.');
        }
        beast.gauges.happiness = happiness;
        beast.gauges.hunger = hunger;
        beast.gauges.loyalty = loyalty;
        emit();
        return Object.freeze({ ok: true, applied: true, type, beast: cloneBeast(beast) });
      }

      case 'BeastToolbarAction': {
        const slot = requireBoundedInt(msg.slot, 0, 8);
        if (slot === null) return fail('invalid_message', 'Toolbar slot must be an integer 0..8.');
        lastPetToolbarSlot = slot;
        const beast = state.selectedBeastId ? roster.get(state.selectedBeastId) : null;
        if (beast) {
          if (slot === 0) beast.gauges.hunger = clampInt(beast.gauges.hunger + 10, 0, 100);
          else if (slot === 1) {
            beast.gauges.happiness = clampInt(beast.gauges.happiness + 8, 0, 100);
            beast.gauges.loyalty = clampInt(beast.gauges.loyalty + 4, 0, 100);
          }
        }
        emit();
        return Object.freeze({ ok: true, applied: true, type, slot });
      }

      default:
        return Object.freeze({ ok: true, applied: false, type });
    }
  }

  function applyPacket(bytes) {
    const buf = toUint8View(bytes);
    if (buf.byteLength < 6) throw new LoginError('protocol');
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const cmd = view.getUint32(2, true);

    if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
      if (buf.byteLength < 26 || view.getUint16(0, true) !== 5) {
        throw new LoginError('protocol');
      }
      const controllerId = view.getUint32(10, true);
      if (
        controllerId === CM_INCUBATOR_START ||
        controllerId === CM_INCUBATOR_COMMIT ||
        controllerId === CM_INCUBATOR_CANCEL
      ) {
        const parsed = parseParityControllerPayload(controllerId, buf.subarray(26));
        if (!parsed) {
          return Object.freeze({ ok: true, applied: false, type: null, message: null });
        }
        const res = applyMessage(parsed);
        return Object.freeze({ ...res, message: parsed });
      }
      if (controllerId >= PET_TOOLBAR_MIN && controllerId <= PET_TOOLBAR_MAX) {
        const slot = controllerId - PET_TOOLBAR_MIN;
        const synthetic = { type: 'BeastToolbarAction', code: controllerId, slot };
        const res = applyMessage(synthetic);
        return Object.freeze({ ...res, message: synthetic });
      }
      return Object.freeze({ ok: true, applied: false, type: null, message: null });
    }

    const parsed = parseParityMessage(buf);
    if (!parsed) {
      return Object.freeze({ ok: true, applied: false, type: null, message: null });
    }
    const res = applyMessage(parsed);
    return Object.freeze({ ...res, message: parsed });
  }

  function reset() {
    roster.clear();
    state = makeInitialState();
    lastPetToolbarSlot = null;
    lastCommittedPacketBytes = 0;
    nextBeastSeq = 1;
    return emit();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    loadSession,
    setDnaSlot,
    setEnzymeSlot,
    allocateSkillPoints,
    commitSession,
    cancelSession,
    renameBeast,
    releaseBeast,
    selectBeast,
    getSnapshot,
    subscribe,
    reset,
  });
}
