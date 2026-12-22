// Live SWG Bio-Engineer DNA Sampling, Tissue Crafting & Creature Template runtime.
// Wired directly to existing SWG parity modules:
//   - SAFE_KEY_RE via lib/parity/ui-mediators.js
//   - OBJECT_TAGS.CREO via lib/parity/object-baselines.js
//   - PARITY_OBJECT_TAGS & getParityCoverageSummary via lib/parity/index.js
//
// Pure, zero-host-path, zero-Node-dep ESM. Deterministic integer/bounded math
// with injectable clock (nowMs), zero Math.random, prototype-key & non-finite
// guards, strictly capped collections, and deeply frozen immutable snapshots.

import { SAFE_KEY_RE } from './ui-mediators.js';
import { OBJECT_TAGS } from './object-baselines.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const DNA_STAT_KEYS = Object.freeze([
  'hardiness',
  'fortitude',
  'dexterity',
  'endurance',
  'intellect',
  'cleverness',
  'dependability',
  'courage',
  'fierceness',
  'power',
]);

export const DNA_STAT_LABELS = Object.freeze({
  hardiness: 'Hardiness',
  fortitude: 'Fortitude',
  dexterity: 'Dexterity',
  endurance: 'Endurance',
  intellect: 'Intellect',
  cleverness: 'Cleverness',
  dependability: 'Dependability',
  courage: 'Courage',
  fierceness: 'Fierceness',
  power: 'Power',
});

export const DNA_QUALITY_GRADES = Object.freeze([
  Object.freeze({ rank: 0, code: 'very_low', label: 'Very Low', minScore: 0 }),
  Object.freeze({ rank: 1, code: 'low', label: 'Low', minScore: 200 }),
  Object.freeze({ rank: 2, code: 'below_average', label: 'Below Average', minScore: 350 }),
  Object.freeze({ rank: 3, code: 'average', label: 'Average', minScore: 500 }),
  Object.freeze({ rank: 4, code: 'above_average', label: 'Above Average', minScore: 650 }),
  Object.freeze({ rank: 5, code: 'high', label: 'High', minScore: 800 }),
  Object.freeze({ rank: 6, code: 'very_high', label: 'Very High', minScore: 900 }),
]);

export const DNA_COMBINER_SLOTS = Object.freeze([
  Object.freeze({
    index: 0,
    key: 'physique',
    label: 'Physique',
    primaryStats: Object.freeze(['hardiness', 'fortitude']),
  }),
  Object.freeze({
    index: 1,
    key: 'prowess',
    label: 'Prowess',
    primaryStats: Object.freeze(['dexterity', 'courage']),
  }),
  Object.freeze({
    index: 2,
    key: 'mental',
    label: 'Mental',
    primaryStats: Object.freeze(['intellect', 'cleverness']),
  }),
  Object.freeze({
    index: 3,
    key: 'psychological',
    label: 'Psychological',
    primaryStats: Object.freeze(['dependability', 'endurance']),
  }),
  Object.freeze({
    index: 4,
    key: 'aggression',
    label: 'Aggression',
    primaryStats: Object.freeze(['fierceness', 'power']),
  }),
]);

export const BIO_DNA_LIMITS = Object.freeze({
  minStat: 0,
  maxStat: 1000,
  slotCount: 5,
  primarySlotWeight: 40,
  secondarySlotWeight: 15,
  defaultMaxSamples: 40,
  hardMaxSamples: 200,
  defaultMaxTemplates: 24,
  hardMaxTemplates: 100,
  defaultCooldownMs: 6000,
  maxCooldownMs: 600000,
  defaultBaseSkill: 45,
  minSkillBonus: 0,
  maxSkillBonus: 200,
  minCreatureLevel: 1,
  maxCreatureLevel: 90,
  maxLabelLength: 64,
  maxSpeciesLength: 48,
  maxBiomeLength: 32,
  maxTemplateLength: 128,
  maxLogEntries: 20,
  maxSubscribers: 128,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const PRIMARY_SLOT_BY_STAT = Object.freeze((() => {
  const map = Object.create(null);
  for (const slot of DNA_COMBINER_SLOTS) {
    for (const stat of slot.primaryStats) {
      map[stat] = slot.index;
    }
  }
  return map;
})());

function freezeStats(stats) {
  const out = Object.create(null);
  for (const key of DNA_STAT_KEYS) {
    out[key] = stats[key];
  }
  return Object.freeze(out);
}

export const DEFAULT_DNA_CREATURES = Object.freeze([
  Object.freeze({
    id: 'bol_calf',
    name: 'Grassland Bol',
    species: 'bol',
    biome: 'dantooine',
    level: 18,
    aggression: 15,
    ferocity: 20,
    template: 'object/mobile/bol.iff',
    wireTag: OBJECT_TAGS.CREO,
    stats: freezeStats({
      hardiness: 410,
      fortitude: 390,
      dexterity: 260,
      endurance: 440,
      intellect: 220,
      cleverness: 250,
      dependability: 580,
      courage: 310,
      fierceness: 210,
      power: 280,
    }),
  }),
  Object.freeze({
    id: 'dune_lizard',
    name: 'Dune Lizard',
    species: 'dune_lizard',
    biome: 'tatooine',
    level: 28,
    aggression: 42,
    ferocity: 38,
    template: 'object/mobile/dune_lizard.iff',
    wireTag: OBJECT_TAGS.CREO,
    stats: freezeStats({
      hardiness: 460,
      fortitude: 420,
      dexterity: 520,
      endurance: 480,
      intellect: 300,
      cleverness: 440,
      dependability: 410,
      courage: 470,
      fierceness: 450,
      power: 430,
    }),
  }),
  Object.freeze({
    id: 'gurreck_stalker',
    name: 'Corellian Gurreck',
    species: 'gurreck',
    biome: 'corellia',
    level: 44,
    aggression: 65,
    ferocity: 62,
    template: 'object/mobile/gurreck.iff',
    wireTag: OBJECT_TAGS.CREO,
    stats: freezeStats({
      hardiness: 610,
      fortitude: 570,
      dexterity: 700,
      endurance: 640,
      intellect: 480,
      cleverness: 620,
      dependability: 520,
      courage: 660,
      fierceness: 710,
      power: 680,
    }),
  }),
  Object.freeze({
    id: 'bull_rancor',
    name: 'Bull Rancor',
    species: 'rancor',
    biome: 'dathomir',
    level: 68,
    aggression: 82,
    ferocity: 85,
    template: 'object/mobile/bull_rancor.iff',
    wireTag: OBJECT_TAGS.CREO,
    stats: freezeStats({
      hardiness: 880,
      fortitude: 840,
      dexterity: 620,
      endurance: 860,
      intellect: 540,
      cleverness: 640,
      dependability: 590,
      courage: 890,
      fierceness: 910,
      power: 930,
    }),
  }),
  Object.freeze({
    id: 'fanned_rawl',
    name: 'Fanned Rawl',
    species: 'fanned_rawl',
    biome: 'naboo',
    level: 36,
    aggression: 35,
    ferocity: 32,
    template: 'object/mobile/fanned_rawl.iff',
    wireTag: OBJECT_TAGS.CREO,
    stats: freezeStats({
      hardiness: 510,
      fortitude: 530,
      dexterity: 610,
      endurance: 540,
      intellect: 680,
      cleverness: 650,
      dependability: 710,
      courage: 490,
      fierceness: 380,
      power: 440,
    }),
  }),
  Object.freeze({
    id: 'giant_kimogila',
    name: 'Giant Dune Kimogila',
    species: 'kimogila',
    biome: 'lok',
    level: 78,
    aggression: 90,
    ferocity: 92,
    template: 'object/mobile/kimogila.iff',
    wireTag: OBJECT_TAGS.CREO,
    stats: freezeStats({
      hardiness: 920,
      fortitude: 910,
      dexterity: 710,
      endurance: 890,
      intellect: 720,
      cleverness: 760,
      dependability: 640,
      courage: 930,
      fierceness: 950,
      power: 960,
    }),
  }),
]);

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

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInt(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function sanitizeText(input, maxLength) {
  const raw = typeof input === 'string'
    ? input
    : (typeof input === 'number' || typeof input === 'boolean' ? String(input) : '');
  if (!raw) return '';
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const clean = wellFormed.replace(/[\t\r\n]+/g, ' ').replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return clean.length > limit ? clean.slice(0, limit) : clean;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
    return Object.freeze(value);
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function fnv1a32(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function computeDnaQualityScore(stats) {
  if (!stats || typeof stats !== 'object') return 0;
  let total = 0;
  for (const key of DNA_STAT_KEYS) {
    const v = stats[key];
    total += isFiniteNum(v) ? clampInt(v, BIO_DNA_LIMITS.minStat, BIO_DNA_LIMITS.maxStat) : 0;
  }
  return clampInt(total / DNA_STAT_KEYS.length, BIO_DNA_LIMITS.minStat, BIO_DNA_LIMITS.maxStat);
}

export function gradeDnaQuality(score) {
  const s = isFiniteNum(score) ? clampInt(score, BIO_DNA_LIMITS.minStat, BIO_DNA_LIMITS.maxStat) : 0;
  let matched = DNA_QUALITY_GRADES[0];
  for (const tier of DNA_QUALITY_GRADES) {
    if (s >= tier.minScore) matched = tier;
  }
  return Object.freeze({
    rank: matched.rank,
    code: matched.code,
    label: matched.label,
    minScore: matched.minScore,
  });
}

function normalizeStats(input) {
  if (!isPlainObject(input)) {
    return { ok: false, code: 'invalid_stats', error: 'Creature stats must be a plain object.' };
  }
  if (hasForbiddenOwnKey(input)) {
    return { ok: false, code: 'forbidden_key', error: 'Forbidden prototype key in creature stats.' };
  }
  const out = Object.create(null);
  for (const key of Object.getOwnPropertyNames(input)) {
    const val = input[key];
    if (!isFiniteNum(val)) {
      return { ok: false, code: 'invalid_stat', error: `Stat "${sanitizeText(key, 24)}" must be a finite number.` };
    }
    if (!DNA_STAT_KEYS.includes(key)) {
      continue;
    }
    if (val < BIO_DNA_LIMITS.minStat || val > BIO_DNA_LIMITS.maxStat) {
      return {
        ok: false,
        code: 'stat_out_of_range',
        error: `Stat "${key}" must be between ${BIO_DNA_LIMITS.minStat} and ${BIO_DNA_LIMITS.maxStat}.`,
      };
    }
    out[key] = Math.round(val);
  }
  for (const key of DNA_STAT_KEYS) {
    if (out[key] === undefined) out[key] = 0;
  }
  return { ok: true, stats: Object.freeze(out) };
}

function normalizeCreature(input) {
  if (!isPlainObject(input)) {
    return { ok: false, code: 'invalid_creature', error: 'Creature must be a plain object.' };
  }
  if (hasForbiddenOwnKey(input)) {
    return { ok: false, code: 'forbidden_key', error: 'Forbidden prototype key in creature.' };
  }
  if (!isSafeKey(input.id)) {
    return { ok: false, code: 'invalid_creature_id', error: 'Creature id must match SAFE_KEY_RE.' };
  }
  if (!isFiniteNum(input.level) || input.level < BIO_DNA_LIMITS.minCreatureLevel || input.level > BIO_DNA_LIMITS.maxCreatureLevel) {
    return {
      ok: false,
      code: 'invalid_level',
      error: `Creature level must be a finite number in ${BIO_DNA_LIMITS.minCreatureLevel}..${BIO_DNA_LIMITS.maxCreatureLevel}.`,
    };
  }
  const aggression = input.aggression === undefined ? 30 : input.aggression;
  const ferocity = input.ferocity === undefined ? 30 : input.ferocity;
  if (!isFiniteNum(aggression) || aggression < 0 || aggression > 100) {
    return { ok: false, code: 'invalid_aggression', error: 'Aggression must be a finite number in 0..100.' };
  }
  if (!isFiniteNum(ferocity) || ferocity < 0 || ferocity > 100) {
    return { ok: false, code: 'invalid_ferocity', error: 'Ferocity must be a finite number in 0..100.' };
  }
  const statsRes = normalizeStats(input.stats ?? {});
  if (!statsRes.ok) return statsRes;

  const name = sanitizeText(input.name ?? input.id, BIO_DNA_LIMITS.maxLabelLength) || input.id;
  const species = sanitizeText(input.species ?? name.toLowerCase(), BIO_DNA_LIMITS.maxSpeciesLength) || 'unknown';
  const biome = sanitizeText(input.biome ?? 'unknown', BIO_DNA_LIMITS.maxBiomeLength) || 'unknown';
  const template = sanitizeText(input.template ?? `object/mobile/${input.id}.iff`, BIO_DNA_LIMITS.maxTemplateLength);

  return {
    ok: true,
    creature: deepFreeze({
      id: input.id,
      name,
      species,
      biome,
      level: Math.round(input.level),
      aggression: Math.round(aggression),
      ferocity: Math.round(ferocity),
      template,
      wireTag: OBJECT_TAGS.CREO,
      stats: statsRes.stats,
    }),
  };
}

function computeRates(creature, effectiveSkill) {
  const difficulty = Math.max(5, Math.min(130, creature.level * 1.1 + creature.ferocity * 0.45));
  const aggroChancePct = clampInt(
    Math.max(0, (difficulty - effectiveSkill * 0.85) * 0.6 + creature.aggression * 0.25),
    0,
    85,
  );
  const rawFail = Math.max(0, (difficulty - effectiveSkill) * 0.7);
  const failChancePct = clampInt(Math.min(100 - aggroChancePct, rawFail * 0.6), 0, 75);
  const successChancePct = Math.max(0, 100 - aggroChancePct - failChancePct);
  return Object.freeze({
    effectiveSkill: clampInt(effectiveSkill, 0, 250),
    aggroChancePct,
    failChancePct,
    successChancePct,
  });
}

function cloneStatsPlain(stats) {
  const out = {};
  for (const key of DNA_STAT_KEYS) {
    out[key] = stats[key];
  }
  return out;
}

function makeDefaultFilter() {
  return {
    query: '',
    species: '',
    biome: '',
    minQuality: 0,
    minGradeRank: 0,
  };
}

function matchesFilter(sample, filter) {
  if (filter.query) {
    const q = filter.query.toLowerCase();
    const hitName = sample.creatureName.toLowerCase().includes(q);
    const hitSpecies = sample.species.toLowerCase().includes(q);
    const hitGrade = sample.qualityGrade.toLowerCase().includes(q);
    const hitId = sample.id.toLowerCase().includes(q);
    if (!hitName && !hitSpecies && !hitGrade && !hitId) return false;
  }
  if (filter.species && sample.species.toLowerCase() !== filter.species.toLowerCase()) {
    return false;
  }
  if (filter.biome && sample.biome.toLowerCase() !== filter.biome.toLowerCase()) {
    return false;
  }
  if (sample.qualityScore < filter.minQuality) return false;
  if (sample.qualityRank < filter.minGradeRank) return false;
  return true;
}

function fail(code, error, extra = null) {
  const payload = extra ? { ok: false, code, error, ...extra } : { ok: false, code, error };
  return deepFreeze(payload);
}

export function createBioDnaSamplerRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const initialNowMs = isFiniteNum(options.nowMs) && options.nowMs >= 0 ? Math.round(options.nowMs) : 0;
  const maxSamples = isFiniteNum(options.maxSamples)
    ? clampInt(options.maxSamples, 1, BIO_DNA_LIMITS.hardMaxSamples)
    : BIO_DNA_LIMITS.defaultMaxSamples;
  const maxTemplates = isFiniteNum(options.maxTemplates)
    ? clampInt(options.maxTemplates, 1, BIO_DNA_LIMITS.hardMaxTemplates)
    : BIO_DNA_LIMITS.defaultMaxTemplates;
  const sampleCooldownMs = isFiniteNum(options.cooldownMs)
    ? clampInt(options.cooldownMs, 0, BIO_DNA_LIMITS.maxCooldownMs)
    : BIO_DNA_LIMITS.defaultCooldownMs;
  const baseSkill = isFiniteNum(options.baseSkill)
    ? clampInt(options.baseSkill, 0, 200)
    : BIO_DNA_LIMITS.defaultBaseSkill;
  const consumeOnCombine = options.consumeOnCombine !== false;

  const parityCoverage = getParityCoverageSummary();
  const wiredParity = deepFreeze({
    creatureTag: OBJECT_TAGS.CREO,
    indexHasCreoTag: PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO),
    wireMessages: parityCoverage.wireMessages,
    controllerCodecs: parityCoverage.controllerCodecs,
    objectTags: parityCoverage.objectTags,
  });

  const creatureCatalog = new Map();
  const initialCreatures = Array.isArray(options.creatures) && options.creatures.length > 0
    ? options.creatures
    : DEFAULT_DNA_CREATURES;
  for (const raw of initialCreatures) {
    const res = normalizeCreature(raw);
    if (res.ok) creatureCatalog.set(res.creature.id, res.creature);
  }

  let currentNowMs = initialNowMs;
  let cooldownEndsAtMs = 0;
  let selectedCreature = null;
  let samples = [];
  let templates = [];
  let log = [];
  let filter = makeDefaultFilter();
  let nextSampleSeq = 1;
  let nextTemplateSeq = 1;
  let attemptCount = 0;
  let successCount = 0;
  let failureCount = 0;
  let aggroCount = 0;
  let combineCount = 0;
  const subscribers = new Set();

  function pushLog(kind, message) {
    log.unshift({
      atMs: currentNowMs,
      kind,
      message: sanitizeText(message, 128),
    });
    if (log.length > BIO_DNA_LIMITS.maxLogEntries) {
      log.length = BIO_DNA_LIMITS.maxLogEntries;
    }
  }

  function buildSnapshot(overrideNowMs) {
    const effectiveNowMs = isFiniteNum(overrideNowMs) && overrideNowMs >= 0
      ? Math.round(overrideNowMs)
      : currentNowMs;
    const cooldownRemainingMs = Math.max(0, cooldownEndsAtMs - effectiveNowMs);
    const filteredSamples = samples.filter((s) => matchesFilter(s, filter));
    const previewRates = selectedCreature
      ? computeRates(selectedCreature, baseSkill)
      : null;

    return deepFreeze({
      nowMs: effectiveNowMs,
      baseSkill,
      consumeOnCombine,
      cooldownMs: sampleCooldownMs,
      cooldownEndsAtMs,
      cooldownRemainingMs,
      cooldownReady: cooldownRemainingMs === 0,
      selectedCreature: selectedCreature
        ? { ...selectedCreature, stats: cloneStatsPlain(selectedCreature.stats) }
        : null,
      creatures: [...creatureCatalog.values()].map((c) => ({
        ...c,
        stats: cloneStatsPlain(c.stats),
      })),
      previewRates,
      samples: samples.map((s) => ({ ...s, stats: cloneStatsPlain(s.stats) })),
      filteredSamples: filteredSamples.map((s) => ({ ...s, stats: cloneStatsPlain(s.stats) })),
      sampleCount: samples.length,
      maxSamples,
      templates: templates.map((t) => ({
        ...t,
        sourceSampleIds: [...t.sourceSampleIds],
        sourceSpecies: [...t.sourceSpecies],
        stats: cloneStatsPlain(t.stats),
        ham: { ...t.ham },
      })),
      templateCount: templates.length,
      maxTemplates,
      filter: { ...filter },
      slotMatrix: DNA_COMBINER_SLOTS.map((slot) => ({
        index: slot.index,
        key: slot.key,
        label: slot.label,
        primaryStats: [...slot.primaryStats],
      })),
      stats: {
        attemptCount,
        successCount,
        failureCount,
        aggroCount,
        combineCount,
      },
      log: log.map((entry) => ({ ...entry })),
      wiredParity,
    });
  }

  function emit() {
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
    return snap;
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= BIO_DNA_LIMITS.maxSubscribers) {
      throw new RangeError('Maximum subscriber limit reached');
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function selectTarget(creature) {
    if (typeof creature === 'string') {
      if (!isSafeKey(creature)) {
        return fail('invalid_creature_id', 'Creature id must match SAFE_KEY_RE.');
      }
      const existing = creatureCatalog.get(creature);
      if (!existing) {
        return fail('target_not_found', `Unknown creature "${creature}".`);
      }
      selectedCreature = existing;
      pushLog('target', `Targeted ${existing.name} (Lv ${existing.level}).`);
      return deepFreeze({ ok: true, target: existing, snapshot: emit() });
    }

    const res = normalizeCreature(creature);
    if (!res.ok) return fail(res.code, res.error);
    creatureCatalog.set(res.creature.id, res.creature);
    selectedCreature = res.creature;
    pushLog('target', `Targeted ${res.creature.name} (Lv ${res.creature.level}).`);
    return deepFreeze({ ok: true, target: res.creature, snapshot: emit() });
  }

  function sampleDna(creatureId, skillBonus = 0) {
    if (!isSafeKey(creatureId)) {
      return fail('invalid_creature_id', 'Creature id must match SAFE_KEY_RE.');
    }
    if (!isFiniteNum(skillBonus) || skillBonus < BIO_DNA_LIMITS.minSkillBonus || skillBonus > BIO_DNA_LIMITS.maxSkillBonus) {
      return fail(
        'invalid_skill_bonus',
        `Skill bonus must be a finite number in ${BIO_DNA_LIMITS.minSkillBonus}..${BIO_DNA_LIMITS.maxSkillBonus}.`,
      );
    }
    const target = selectedCreature?.id === creatureId
      ? selectedCreature
      : creatureCatalog.get(creatureId);
    if (!target) {
      return fail('target_not_found', `Unknown creature "${creatureId}".`);
    }

    const remainingMs = Math.max(0, cooldownEndsAtMs - currentNowMs);
    if (remainingMs > 0) {
      return fail('on_cooldown', `Sampler cooling down (${remainingMs}ms remaining).`, {
        remainingMs,
        cooldownEndsAtMs,
      });
    }

    if (samples.length >= maxSamples) {
      return fail('storage_full', `DNA sample storage is full (${maxSamples}).`, {
        maxSamples,
        sampleCount: samples.length,
      });
    }

    attemptCount += 1;
    const effectiveSkill = baseSkill + skillBonus;
    const rates = computeRates(target, effectiveSkill);
    const seedBase = `${target.id}|${target.species}|${target.level}|${attemptCount}|${Math.trunc(effectiveSkill)}`;
    const roll = fnv1a32(seedBase) % 100;
    cooldownEndsAtMs = currentNowMs + sampleCooldownMs;

    if (roll < rates.aggroChancePct) {
      aggroCount += 1;
      pushLog('aggro', `${target.name} aggroed during DNA sampling!`);
      const snapshot = emit();
      return fail('aggro', `${target.name} detected sampling and attacked!`, {
        outcome: 'aggro',
        aggro: true,
        roll,
        rates,
        sample: null,
        cooldownEndsAtMs,
        snapshot,
      });
    }

    if (roll < rates.aggroChancePct + rates.failChancePct) {
      failureCount += 1;
      pushLog('failed', `DNA extraction failed on ${target.name}.`);
      const snapshot = emit();
      return fail('sample_failed', `DNA extraction failed on ${target.name}.`, {
        outcome: 'failed',
        aggro: false,
        roll,
        rates,
        sample: null,
        cooldownEndsAtMs,
        snapshot,
      });
    }

    // Success: compute skill-scaled stats with bounded deterministic variance.
    const skillFactor = 0.78 + Math.min(effectiveSkill, 160) * 0.0022;
    const sampledStats = Object.create(null);
    for (let i = 0; i < DNA_STAT_KEYS.length; i += 1) {
      const key = DNA_STAT_KEYS[i];
      const variance = (fnv1a32(`${seedBase}|${key}|${i}`) % 37) - 18;
      sampledStats[key] = clampInt(
        target.stats[key] * skillFactor + variance,
        BIO_DNA_LIMITS.minStat,
        BIO_DNA_LIMITS.maxStat,
      );
    }

    const qualityScore = computeDnaQualityScore(sampledStats);
    const grade = gradeDnaQuality(qualityScore);
    const sample = deepFreeze({
      id: `dna_${nextSampleSeq}`,
      creatureId: target.id,
      creatureName: target.name,
      species: target.species,
      biome: target.biome,
      level: target.level,
      qualityScore,
      qualityGrade: grade.label,
      qualityCode: grade.code,
      qualityRank: grade.rank,
      harvestedAtMs: currentNowMs,
      skillBonus: Math.round(skillBonus),
      wireTag: OBJECT_TAGS.CREO,
      stats: sampledStats,
    });
    nextSampleSeq += 1;
    successCount += 1;
    samples.push(sample);
    pushLog('success', `Sampled ${target.name} DNA (${grade.label}, ${qualityScore}).`);
    const snapshot = emit();

    return deepFreeze({
      ok: true,
      outcome: 'success',
      aggro: false,
      roll,
      rates,
      sample,
      cooldownEndsAtMs,
      snapshot,
    });
  }

  function combineSamples(sampleIds) {
    if (!Array.isArray(sampleIds) || sampleIds.length !== BIO_DNA_LIMITS.slotCount) {
      return fail(
        'invalid_slot_count',
        `Combining DNA requires exactly ${BIO_DNA_LIMITS.slotCount} sample IDs.`,
      );
    }
    if (templates.length >= maxTemplates) {
      return fail('template_storage_full', `Template storage is full (${maxTemplates}).`, {
        maxTemplates,
        templateCount: templates.length,
      });
    }

    const seen = new Set();
    const byId = new Map(samples.map((s) => [s.id, s]));
    const picked = [];

    for (let i = 0; i < sampleIds.length; i += 1) {
      const id = sampleIds[i];
      if (!isSafeKey(id)) {
        return fail('invalid_sample_id', `Slot ${i + 1} sample id is invalid.`);
      }
      if (seen.has(id)) {
        return fail('duplicate_sample', `Sample "${id}" is already assigned to another slot.`);
      }
      const found = byId.get(id);
      if (!found) {
        return fail('sample_not_found', `Sample "${id}" was not found in DNA library.`);
      }
      seen.add(id);
      picked.push(found);
    }

    // Species synergy: max matching species count beyond 1 adds deterministic bonus.
    const speciesCounts = new Map();
    let totalQuality = 0;
    for (const s of picked) {
      speciesCounts.set(s.species, (speciesCounts.get(s.species) ?? 0) + 1);
      totalQuality += s.qualityScore;
    }
    let dominantSpecies = picked[0].species;
    let maxMatches = 0;
    for (const [sp, count] of speciesCounts.entries()) {
      if (count > maxMatches) {
        maxMatches = count;
        dominantSpecies = sp;
      }
    }
    const avgQuality = totalQuality / BIO_DNA_LIMITS.slotCount;
    const synergyBonus = clampInt(
      (maxMatches - 1) * 6 + (avgQuality >= 700 ? 12 : avgQuality >= 500 ? 5 : 0),
      0,
      36,
    );

    // 5-slot matrix weighted combination (40% dedicated slot + 15% each other slot).
    const combinedStats = Object.create(null);
    for (const stat of DNA_STAT_KEYS) {
      const primaryIdx = PRIMARY_SLOT_BY_STAT[stat];
      let weightedSum = 0;
      for (let slotIdx = 0; slotIdx < BIO_DNA_LIMITS.slotCount; slotIdx += 1) {
        const w = slotIdx === primaryIdx
          ? BIO_DNA_LIMITS.primarySlotWeight
          : BIO_DNA_LIMITS.secondarySlotWeight;
        weightedSum += picked[slotIdx].stats[stat] * w;
      }
      combinedStats[stat] = clampInt(
        Math.round(weightedSum / 100) + synergyBonus,
        BIO_DNA_LIMITS.minStat,
        BIO_DNA_LIMITS.maxStat,
      );
    }

    const qualityScore = computeDnaQualityScore(combinedStats);
    const grade = gradeDnaQuality(qualityScore);
    const estimatedLevel = clampInt(Math.round(qualityScore / 11) + 4, 1, BIO_DNA_LIMITS.maxCreatureLevel);
    const health = clampInt(400 + combinedStats.hardiness * 10 + combinedStats.endurance * 6, 400, 20000);
    const action = clampInt(350 + combinedStats.dexterity * 8 + combinedStats.fortitude * 4, 350, 15000);
    const mind = clampInt(300 + combinedStats.intellect * 7 + combinedStats.cleverness * 5, 300, 14000);
    const armorRating = clampInt(Math.floor(combinedStats.hardiness / 320), 0, 3);
    const kineticResist = clampInt(Math.round(combinedStats.hardiness * 0.055), 0, 60);
    const energyResist = clampInt(Math.round(combinedStats.fortitude * 0.055), 0, 60);

    const template = deepFreeze({
      id: `tpl_${nextTemplateSeq}`,
      name: `${sanitizeText(dominantSpecies.replace(/_/g, ' '), 40)} Template #${nextTemplateSeq}`,
      dominantSpecies,
      sourceSampleIds: picked.map((s) => s.id),
      sourceSpecies: [...speciesCounts.keys()],
      qualityScore,
      qualityGrade: grade.label,
      qualityCode: grade.code,
      qualityRank: grade.rank,
      synergyBonus,
      estimatedLevel,
      ham: { health, action, mind },
      armorRating,
      kineticResist,
      energyResist,
      createdAtMs: currentNowMs,
      wireTag: OBJECT_TAGS.CREO,
      stats: combinedStats,
    });

    nextTemplateSeq += 1;
    combineCount += 1;
    templates.unshift(template);
    if (consumeOnCombine) {
      samples = samples.filter((s) => !seen.has(s.id));
    }
    pushLog('combine', `Crafted ${template.name} (${grade.label}, Lv ${estimatedLevel}).`);
    const snapshot = emit();

    return deepFreeze({
      ok: true,
      template,
      snapshot,
    });
  }

  function setFilter(nextFilter) {
    if (!isPlainObject(nextFilter)) {
      return fail('invalid_filter', 'Filter must be a plain object.');
    }
    if (hasForbiddenOwnKey(nextFilter)) {
      return fail('forbidden_key', 'Forbidden prototype key in filter.');
    }
    const merged = { ...filter };
    if (Object.hasOwn(nextFilter, 'query')) {
      merged.query = sanitizeText(nextFilter.query, BIO_DNA_LIMITS.maxLabelLength);
    }
    if (Object.hasOwn(nextFilter, 'species')) {
      merged.species = sanitizeText(nextFilter.species, BIO_DNA_LIMITS.maxSpeciesLength);
    }
    if (Object.hasOwn(nextFilter, 'biome')) {
      merged.biome = sanitizeText(nextFilter.biome, BIO_DNA_LIMITS.maxBiomeLength);
    }
    if (Object.hasOwn(nextFilter, 'minQuality')) {
      if (!isFiniteNum(nextFilter.minQuality) || nextFilter.minQuality < 0 || nextFilter.minQuality > BIO_DNA_LIMITS.maxStat) {
        return fail('invalid_filter', `minQuality must be a finite number in 0..${BIO_DNA_LIMITS.maxStat}.`);
      }
      merged.minQuality = Math.round(nextFilter.minQuality);
    }
    if (Object.hasOwn(nextFilter, 'minGradeRank')) {
      if (!isFiniteNum(nextFilter.minGradeRank) || nextFilter.minGradeRank < 0 || nextFilter.minGradeRank > 6) {
        return fail('invalid_filter', 'minGradeRank must be a finite number in 0..6.');
      }
      merged.minGradeRank = Math.round(nextFilter.minGradeRank);
    }

    filter = merged;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      filter: snapshot.filter,
      filteredSamples: snapshot.filteredSamples,
      snapshot,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNum(nowMs) || nowMs < 0) {
      return fail('invalid_clock', 'tick(nowMs) requires a finite non-negative number.');
    }
    const rounded = Math.round(nowMs);
    if (rounded < currentNowMs) {
      return fail('clock_regression', 'tick(nowMs) cannot move backwards.');
    }
    const wasReady = currentNowMs >= cooldownEndsAtMs;
    currentNowMs = rounded;
    const nowReady = currentNowMs >= cooldownEndsAtMs;
    if (!wasReady && nowReady) {
      pushLog('cooldown', 'DNA sampler ready.');
    }
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      nowMs: currentNowMs,
      cooldownRemainingMs: snapshot.cooldownRemainingMs,
      cooldownReady: snapshot.cooldownReady,
      snapshot,
    });
  }

  function reset() {
    currentNowMs = initialNowMs;
    cooldownEndsAtMs = 0;
    selectedCreature = null;
    samples = [];
    templates = [];
    log = [];
    filter = makeDefaultFilter();
    nextSampleSeq = 1;
    nextTemplateSeq = 1;
    attemptCount = 0;
    successCount = 0;
    failureCount = 0;
    aggroCount = 0;
    combineCount = 0;
    return emit();
  }

  return Object.freeze({
    selectTarget,
    sampleDna,
    combineSamples,
    setFilter,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}
