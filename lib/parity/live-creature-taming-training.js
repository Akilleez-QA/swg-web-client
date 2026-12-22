// Live SWG Creature Taming, Training & Happiness Gauges runtime.
// Wired directly to existing SWG parity exports:
//   - SAFE_KEY_RE via lib/parity/ui-mediators.js
//   - OBJECT_TAGS.CREO via lib/parity/object-baselines.js
//   - getParityCoverageSummary & PARITY_OBJECT_TAGS via lib/parity/index.js
//
// Pure, zero-host-path ESM, browser-safe and deterministic.
// Injectable clock (nowMs), prototype-safe, bounded caps,
// deeply frozen immutable snapshots.

import { SAFE_KEY_RE } from './ui-mediators.js';
import { OBJECT_TAGS } from './object-baselines.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const CREATURE_OBJECT_TAG = OBJECT_TAGS.CREO;

export const TAMING_LIMITS = Object.freeze({
  minLevel: 1,
  maxLevel: 90,
  defaultChLevel: 50,
  defaultMaxStoredPets: 10,
  hardMaxStoredPets: 32,
  defaultMaxCommandSlots: 8,
  hardMaxCommandSlots: 16,
  maxKnownWildTargets: 32,
  maxAttemptsPerTarget: 5,
  maxHistoryEntries: 32,
  maxSubscribers: 64,
  minNameLength: 2,
  maxNameLength: 32,
  maxWildNameLength: 48,
  minPhraseLength: 1,
  maxPhraseLength: 48,
  maxTemplateLength: 128,
  minGauge: 0,
  maxGauge: 100,
  minSkillBonus: -50,
  maxSkillBonus: 100,
  minLoyaltyToTrain: 15,
});

export const TAMING_OUTCOMES = Object.freeze({
  TAMED: 'tamed',
  RESISTED: 'resisted',
  AGGRO: 'aggro',
  FLED: 'fled',
});

export const CH_COMMANDS = Object.freeze([
  'follow',
  'stay',
  'guard',
  'attack',
  'patrol',
  'followOther',
  'store',
  'friend',
  'trick1',
  'trick2',
  'group',
  'transfer',
  'release',
]);

const CH_COMMAND_SET = new Set(CH_COMMANDS);

export const PET_FOODS = Object.freeze({
  meat: Object.freeze({
    key: 'meat',
    label: 'Meat',
    diet: 'carnivore',
    hunger: 28,
    happiness: 6,
    vitality: 8,
    loyalty: 2,
  }),
  fruit: Object.freeze({
    key: 'fruit',
    label: 'Fruit',
    diet: 'herbivore',
    hunger: 24,
    happiness: 8,
    vitality: 6,
    loyalty: 2,
  }),
  veggie: Object.freeze({
    key: 'veggie',
    label: 'Veggie',
    diet: 'herbivore',
    hunger: 22,
    happiness: 6,
    vitality: 10,
    loyalty: 2,
  }),
  treat: Object.freeze({
    key: 'treat',
    label: 'Treat',
    diet: 'any',
    hunger: 10,
    happiness: 18,
    vitality: 4,
    loyalty: 6,
  }),
  kibble: Object.freeze({
    key: 'kibble',
    label: 'Kibble',
    diet: 'omnivore',
    hunger: 30,
    happiness: 7,
    vitality: 9,
    loyalty: 3,
  }),
});

export const PET_TRICKS = Object.freeze({
  sit: Object.freeze({
    key: 'sit',
    label: 'Sit',
    energyCost: 5,
    happiness: 6,
    loyalty: 2,
    xp: 10,
    minLoyalty: 0,
  }),
  speak: Object.freeze({
    key: 'speak',
    label: 'Speak',
    energyCost: 8,
    happiness: 8,
    loyalty: 3,
    xp: 14,
    minLoyalty: 10,
  }),
  rollover: Object.freeze({
    key: 'rollover',
    label: 'Rollover',
    energyCost: 10,
    happiness: 10,
    loyalty: 4,
    xp: 18,
    minLoyalty: 20,
  }),
  spin: Object.freeze({
    key: 'spin',
    label: 'Spin',
    energyCost: 12,
    happiness: 12,
    loyalty: 5,
    xp: 22,
    minLoyalty: 30,
  }),
  salute: Object.freeze({
    key: 'salute',
    label: 'Salute',
    energyCost: 15,
    happiness: 14,
    loyalty: 6,
    xp: 25,
    minLoyalty: 40,
  }),
  dance: Object.freeze({
    key: 'dance',
    label: 'Dance',
    energyCost: 18,
    happiness: 18,
    loyalty: 7,
    xp: 30,
    minLoyalty: 50,
  }),
});

const VALID_DIETS = new Set(['carnivore', 'herbivore', 'omnivore']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const MS_PER_MINUTE = 60_000;

const DECAY_RATES_PER_MIN = Object.freeze({
  hunger: 2.0,
  vitalityStarving: 1.5,
  vitalityFedRegen: 1.0,
  happinessBase: 1.0,
  happinessHungryExtra: 1.5,
  loyaltyBase: 0.2,
  loyaltyUnhappyExtra: 1.2,
  energyRegen: 4.0,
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

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampGauge(value) {
  return round2(clamp(value, TAMING_LIMITS.minGauge, TAMING_LIMITS.maxGauge));
}

function requireBoundedInt(value, min, max, fallback) {
  if (value === undefined) return fallback;
  if (!isFiniteNumber(value) || !Number.isInteger(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeId(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    const s = String(value);
    return isSafeKey(s) ? s : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return isSafeKey(trimmed) ? trimmed : null;
  }
  return null;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = null) {
  const payload = { ok: false, code, error };
  if (extra && isPlainObject(extra) && !hasForbiddenOwnKey(extra)) {
    for (const key of Object.keys(extra)) {
      if (!FORBIDDEN_KEYS.has(key)) payload[key] = extra[key];
    }
  }
  return deepFreeze(payload);
}

function deriveMood(happiness) {
  if (happiness >= 80) return 'ecstatic';
  if (happiness >= 60) return 'happy';
  if (happiness >= 40) return 'content';
  if (happiness >= 20) return 'restless';
  return 'unhappy';
}

function deriveLoyaltyTier(loyalty) {
  if (loyalty >= 85) return 'devoted';
  if (loyalty >= 65) return 'loyal';
  if (loyalty >= 40) return 'cooperative';
  if (loyalty >= 20) return 'wary';
  return 'disobedient';
}

function computeTameChance(chLevel, target, skillBonus) {
  const bonus = clamp(skillBonus, TAMING_LIMITS.minSkillBonus, TAMING_LIMITS.maxSkillBonus);
  const levelGap = chLevel - target.level;
  const attemptBonus = target.attempts * 15;
  const raw = 50 + levelGap * 1.5 + bonus + attemptBonus - target.ferocity * 0.8;
  return Math.round(clamp(raw, 0, 100));
}

function projectPetGauges(pet, targetMs) {
  const elapsedMs = Math.max(0, targetMs - pet.lastUpdatedMs);
  if (elapsedMs <= 0) {
    return {
      hunger: pet.hunger,
      happiness: pet.happiness,
      loyalty: pet.loyalty,
      vitality: pet.vitality,
      energy: pet.energy,
    };
  }
  const minutes = elapsedMs / MS_PER_MINUTE;
  const hunger = clampGauge(pet.hunger - minutes * DECAY_RATES_PER_MIN.hunger);

  const avgHunger = (pet.hunger + hunger) / 2;
  const happinessRate =
    DECAY_RATES_PER_MIN.happinessBase +
    (avgHunger < 30 ? DECAY_RATES_PER_MIN.happinessHungryExtra : 0);
  const happiness = clampGauge(pet.happiness - minutes * happinessRate);

  const avgHappiness = (pet.happiness + happiness) / 2;
  const loyaltyRate =
    DECAY_RATES_PER_MIN.loyaltyBase +
    (avgHappiness < 40 ? DECAY_RATES_PER_MIN.loyaltyUnhappyExtra : 0);
  const loyalty = clampGauge(pet.loyalty - minutes * loyaltyRate);

  let vitality = pet.vitality;
  if (avgHunger < 25) {
    vitality = clampGauge(vitality - minutes * DECAY_RATES_PER_MIN.vitalityStarving);
  } else if (avgHunger >= 60 && avgHappiness >= 50) {
    vitality = clampGauge(vitality + minutes * DECAY_RATES_PER_MIN.vitalityFedRegen);
  }

  const energy = clampGauge(pet.energy + minutes * DECAY_RATES_PER_MIN.energyRegen);
  return { hunger, happiness, loyalty, vitality, energy };
}

function serializeWild(wild) {
  if (!wild) return null;
  return {
    id: wild.id,
    name: wild.name,
    species: wild.species,
    template: wild.template,
    objectTag: wild.objectTag,
    level: wild.level,
    ferocity: wild.ferocity,
    diet: wild.diet,
    habitat: wild.habitat,
    health: wild.health,
    maxHealth: wild.maxHealth,
    isBaby: wild.isBaby,
    attempts: wild.attempts,
    maxAttempts: TAMING_LIMITS.maxAttemptsPerTarget,
    aggro: wild.aggro,
    tamed: wild.tamed,
    status: wild.status,
  };
}

function serializePet(pet, targetMs) {
  const g = projectPetGauges(pet, targetMs);
  const commands = [];
  for (const [cmd, phrase] of pet.commands.entries()) {
    commands.push({ cmd, phrase });
  }
  return {
    id: pet.id,
    name: pet.name,
    species: pet.species,
    template: pet.template,
    objectTag: pet.objectTag,
    level: pet.level,
    diet: pet.diet,
    habitat: pet.habitat,
    xp: pet.xp,
    maxHealth: pet.maxHealth,
    tamedAtMs: pet.tamedAtMs,
    lastFedMs: pet.lastFedMs,
    lastUpdatedMs: targetMs,
    feedCount: pet.feedCount,
    tricksPerformed: pet.tricksPerformed,
    maxCommandSlots: pet.maxCommandSlots,
    usedCommandSlots: commands.length,
    commands,
    gauges: {
      loyalty: g.loyalty,
      happiness: g.happiness,
      vitality: g.vitality,
      hunger: g.hunger,
      energy: g.energy,
    },
    mood: deriveMood(g.happiness),
    loyaltyTier: deriveLoyaltyTier(g.loyalty),
  };
}

function parseFoodInput(food) {
  if (typeof food === 'string') {
    const key = food.trim().toLowerCase();
    if (!isSafeKey(key) || !Object.prototype.hasOwnProperty.call(PET_FOODS, key)) {
      return fail('invalid_food', `Unknown food "${sanitizeText(food, 24)}".`);
    }
    return { ok: true, value: { ...PET_FOODS[key] } };
  }
  if (!isPlainObject(food) || hasForbiddenOwnKey(food)) {
    return fail('invalid_food', 'Food must be a known key or plain object without forbidden keys.');
  }
  const key = food.key !== undefined ? normalizeId(food.key) : 'custom';
  if (key === null) return fail('invalid_food', 'Invalid food key.');
  const name = sanitizeText(food.name ?? key, TAMING_LIMITS.maxNameLength) || 'Custom Food';
  const diet = typeof food.diet === 'string' && (food.diet === 'any' || VALID_DIETS.has(food.diet.toLowerCase()))
    ? food.diet.toLowerCase()
    : 'any';
  const hunger = food.hunger === undefined ? 20 : food.hunger;
  const happiness = food.happiness === undefined ? 5 : food.happiness;
  const vitality = food.vitality === undefined ? 5 : food.vitality;
  const loyalty = food.loyalty === undefined ? 1 : food.loyalty;
  if (
    !isFiniteNumber(hunger) ||
    !isFiniteNumber(happiness) ||
    !isFiniteNumber(vitality) ||
    !isFiniteNumber(loyalty)
  ) {
    return fail('invalid_food', 'Food numeric values must be finite numbers.');
  }
  return {
    ok: true,
    value: {
      key,
      label: name,
      diet,
      hunger: clamp(hunger, 0, 100),
      happiness: clamp(happiness, -50, 100),
      vitality: clamp(vitality, 0, 100),
      loyalty: clamp(loyalty, -50, 100),
    },
  };
}

export function createCreatureTamingTrainingRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const chLevel = requireBoundedInt(
    options.chLevel,
    TAMING_LIMITS.minLevel,
    TAMING_LIMITS.maxLevel,
    TAMING_LIMITS.defaultChLevel,
  ) ?? TAMING_LIMITS.defaultChLevel;
  const maxStoredPets = requireBoundedInt(
    options.maxStoredPets,
    1,
    TAMING_LIMITS.hardMaxStoredPets,
    TAMING_LIMITS.defaultMaxStoredPets,
  ) ?? TAMING_LIMITS.defaultMaxStoredPets;
  const maxCommandSlots = requireBoundedInt(
    options.maxCommandSlots,
    1,
    TAMING_LIMITS.hardMaxCommandSlots,
    TAMING_LIMITS.defaultMaxCommandSlots,
  ) ?? TAMING_LIMITS.defaultMaxCommandSlots;

  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.nowMs) && options.nowMs >= 0
    ? options.nowMs
    : (clockFn && isFiniteNumber(clockFn()) && clockFn() >= 0 ? clockFn() : 0);

  function readClock() {
    if (clockFn) {
      const value = clockFn();
      if (isFiniteNumber(value) && value >= 0) return value;
    }
    return lastTickMs;
  }

  const paritySummary = getParityCoverageSummary();
  const creoSupported = PARITY_OBJECT_TAGS.includes(CREATURE_OBJECT_TAG);
  const subscribers = new Set();
  const pets = new Map();
  let wildTarget = null;
  let selectedPetId = null;
  let lastTameResult = null;
  let history = [];
  let lastTickMs = initialNowMs;
  let seq = 0;

  function recordHistory(kind, message, atMs) {
    history.unshift({
      id: seq + 1,
      kind,
      message: sanitizeText(message, 120),
      atMs,
    });
    if (history.length > TAMING_LIMITS.maxHistoryEntries) {
      history.length = TAMING_LIMITS.maxHistoryEntries;
    }
  }

  function applyTickToPets(nowMs) {
    if (nowMs <= lastTickMs) return 0;
    const elapsedMs = nowMs - lastTickMs;
    for (const pet of pets.values()) {
      const next = projectPetGauges(pet, nowMs);
      pet.hunger = next.hunger;
      pet.happiness = next.happiness;
      pet.loyalty = next.loyalty;
      pet.vitality = next.vitality;
      pet.energy = next.energy;
      pet.lastUpdatedMs = nowMs;
    }
    lastTickMs = nowMs;
    return elapsedMs;
  }

  function buildSnapshot(nowMs) {
    const targetMs = isFiniteNumber(nowMs) && nowMs >= lastTickMs ? nowMs : lastTickMs;
    const petList = [];
    for (const pet of pets.values()) {
      petList.push(serializePet(pet, targetMs));
    }
    const selectedPet = selectedPetId && pets.has(selectedPetId)
      ? serializePet(pets.get(selectedPetId), targetMs)
      : null;

    return deepFreeze({
      seq,
      nowMs: targetMs,
      objectTag: CREATURE_OBJECT_TAG,
      creoSupported,
      parityObjectTagsCount: paritySummary.objectTags,
      chLevel,
      maxStoredPets,
      maxCommandSlots,
      wildTarget: serializeWild(wildTarget),
      lastTameResult: lastTameResult ? { ...lastTameResult } : null,
      pets: petList,
      petCount: petList.length,
      selectedPetId,
      selectedPet,
      availableCommands: [...CH_COMMANDS],
      availableFoods: Object.values(PET_FOODS).map((f) => ({ ...f })),
      availableTricks: Object.values(PET_TRICKS).map((t) => ({ ...t })),
      history: history.map((entry) => ({ ...entry })),
    });
  }

  function emit(nowMs = lastTickMs) {
    seq += 1;
    const snap = buildSnapshot(nowMs);
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors.
      }
    }
    return snap;
  }

  function selectWildTarget(c) {
    if (!isPlainObject(c) || hasForbiddenOwnKey(c)) {
      return fail('invalid_target', 'Wild creature must be a plain object without forbidden keys.');
    }
    const id = normalizeId(c.id);
    if (id === null) {
      return fail('invalid_target', 'Wild creature id is invalid.');
    }
    const level = requireBoundedInt(
      c.cl ?? c.level,
      TAMING_LIMITS.minLevel,
      TAMING_LIMITS.maxLevel,
      undefined,
    );
    if (level === null) {
      return fail('invalid_level', 'Wild creature CL/level must be an integer 1..90.');
    }
    const ferocityRaw = c.ferocity === undefined ? 50 : c.ferocity;
    if (!isFiniteNumber(ferocityRaw) || ferocityRaw < 0 || ferocityRaw > 100) {
      return fail('invalid_ferocity', 'Wild creature ferocity must be a finite number 0..100.');
    }
    const maxHealthRaw = c.maxHealth ?? c.health ?? (500 + level * 100);
    if (!isFiniteNumber(maxHealthRaw) || maxHealthRaw <= 0) {
      return fail('invalid_health', 'Wild creature health must be a positive finite number.');
    }
    const maxHealth = Math.round(maxHealthRaw);
    const healthRaw = c.health ?? maxHealth;
    if (!isFiniteNumber(healthRaw) || healthRaw < 0) {
      return fail('invalid_health', 'Wild creature health must be a non-negative finite number.');
    }
    const health = Math.min(maxHealth, Math.round(healthRaw));
    const name = sanitizeText(c.name ?? 'Wild Creature', TAMING_LIMITS.maxWildNameLength);
    if (name.length < TAMING_LIMITS.minNameLength || FORBIDDEN_KEYS.has(name)) {
      return fail('invalid_name', 'Wild creature name is invalid.');
    }
    const species = sanitizeText(c.species ?? 'Beast', TAMING_LIMITS.maxNameLength) || 'Beast';
    const template = sanitizeText(
      c.template ?? 'object/mobile/creature_generic.iff',
      TAMING_LIMITS.maxTemplateLength,
    ) || 'object/mobile/creature_generic.iff';
    const dietRaw = typeof c.diet === 'string' ? c.diet.trim().toLowerCase() : 'omnivore';
    if (!VALID_DIETS.has(dietRaw)) {
      return fail('invalid_diet', 'Wild creature diet must be carnivore, herbivore, or omnivore.');
    }
    const habitat = sanitizeText(c.habitat ?? 'Corellia', TAMING_LIMITS.maxNameLength) || 'Corellia';
    const isBaby = c.isBaby === undefined ? true : Boolean(c.isBaby);

    wildTarget = {
      id,
      name,
      species,
      template,
      objectTag: CREATURE_OBJECT_TAG,
      level,
      ferocity: Math.round(ferocityRaw),
      diet: dietRaw,
      habitat,
      health,
      maxHealth,
      isBaby,
      attempts: 0,
      aggro: false,
      tamed: false,
      status: isBaby ? 'targeted' : 'non_tameable',
    };
    const nowMs = readClock();
    applyTickToPets(nowMs);
    recordHistory('target', `Targeted wild ${name} (CL ${level})`, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, target: serializeWild(wildTarget), snapshot });
  }

  function attemptTame(id, skillBonus = 0) {
    const cleanId = normalizeId(id);
    if (cleanId === null) {
      return fail('invalid_target', 'Target id is invalid.');
    }
    if (!isFiniteNumber(skillBonus)) {
      return fail('invalid_skill_bonus', 'skillBonus must be a finite number.');
    }
    if (!wildTarget || wildTarget.id !== cleanId) {
      return fail('unknown_target', 'Wild creature is not currently targeted.');
    }
    if (wildTarget.tamed) {
      return fail('already_tamed', 'Wild creature has already been tamed.');
    }
    if (wildTarget.aggro) {
      return fail('target_aggro', 'Wild creature is enraged and cannot be tamed.');
    }
    if (wildTarget.status === 'fled') {
      return fail('target_fled', 'Wild creature has fled.');
    }
    if (!wildTarget.isBaby) {
      return fail('not_tameable', 'Only wild baby creatures can be tamed.');
    }
    if (wildTarget.level > chLevel) {
      return fail('level_cap_exceeded', `Creature level ${wildTarget.level} exceeds CH cap ${chLevel}.`, {
        maxLevel: chLevel,
        targetLevel: wildTarget.level,
      });
    }
    if (pets.size >= maxStoredPets) {
      return fail('pet_cap_reached', `Pet storage limit (${maxStoredPets}) reached.`);
    }

    const nowMs = readClock();
    applyTickToPets(nowMs);
    const chance = computeTameChance(chLevel, wildTarget, skillBonus);

    if (chance >= 65) {
      wildTarget.tamed = true;
      wildTarget.status = 'tamed';
      const petId = pets.has(wildTarget.id) ? `${wildTarget.id}_pet_${seq + 1}` : wildTarget.id;
      const pet = {
        id: petId,
        name: wildTarget.name.slice(0, TAMING_LIMITS.maxNameLength),
        species: wildTarget.species,
        template: wildTarget.template,
        objectTag: CREATURE_OBJECT_TAG,
        level: wildTarget.level,
        diet: wildTarget.diet,
        habitat: wildTarget.habitat,
        xp: 0,
        maxHealth: wildTarget.maxHealth,
        tamedAtMs: nowMs,
        lastFedMs: nowMs,
        lastUpdatedMs: nowMs,
        feedCount: 0,
        tricksPerformed: 0,
        maxCommandSlots,
        commands: new Map(),
        loyalty: 60,
        happiness: 70,
        vitality: 100,
        hunger: 85,
        energy: 100,
      };
      pets.set(petId, pet);
      selectedPetId = petId;
      lastTameResult = {
        targetId: wildTarget.id,
        outcome: TAMING_OUTCOMES.TAMED,
        chance,
        attempt: wildTarget.attempts + 1,
        atMs: nowMs,
      };
      recordHistory('tame', `Tamed ${pet.name} (chance ${chance}%)`, nowMs);
      const snapshot = emit(nowMs);
      return deepFreeze({
        ok: true,
        outcome: TAMING_OUTCOMES.TAMED,
        chance,
        tamed: true,
        pet: serializePet(pet, nowMs),
        target: serializeWild(wildTarget),
        snapshot,
      });
    }

    if (chance <= 25) {
      wildTarget.attempts += 1;
      wildTarget.aggro = true;
      wildTarget.status = 'aggro';
      lastTameResult = {
        targetId: wildTarget.id,
        outcome: TAMING_OUTCOMES.AGGRO,
        chance,
        attempt: wildTarget.attempts,
        atMs: nowMs,
      };
      recordHistory('aggro', `${wildTarget.name} attacked! (chance ${chance}%)`, nowMs);
      const snapshot = emit(nowMs);
      return deepFreeze({
        ok: true,
        outcome: TAMING_OUTCOMES.AGGRO,
        chance,
        tamed: false,
        target: serializeWild(wildTarget),
        snapshot,
      });
    }

    wildTarget.attempts += 1;
    const fled = wildTarget.attempts >= TAMING_LIMITS.maxAttemptsPerTarget;
    const outcome = fled ? TAMING_OUTCOMES.FLED : TAMING_OUTCOMES.RESISTED;
    wildTarget.status = fled ? 'fled' : 'resisted';
    lastTameResult = {
      targetId: wildTarget.id,
      outcome,
      chance,
      attempt: wildTarget.attempts,
      atMs: nowMs,
    };
    recordHistory(
      outcome,
      fled
        ? `${wildTarget.name} fled after ${wildTarget.attempts} attempts.`
        : `${wildTarget.name} resisted taming (chance ${chance}%).`,
      nowMs,
    );
    const snapshot = emit(nowMs);
    return deepFreeze({
      ok: true,
      outcome,
      chance,
      tamed: false,
      target: serializeWild(wildTarget),
      snapshot,
    });
  }

  function feedPet(id, food) {
    const cleanId = normalizeId(id);
    if (cleanId === null || !pets.has(cleanId)) {
      return fail('unknown_pet', 'Pet not found.');
    }
    const parsedFood = parseFoodInput(food);
    if (!parsedFood.ok) return parsedFood;

    const nowMs = readClock();
    applyTickToPets(nowMs);
    const pet = pets.get(cleanId);
    const f = parsedFood.value;
    const dietMatch = f.diet === 'any' || pet.diet === 'omnivore' || f.diet === pet.diet;
    const mult = dietMatch ? 1.25 : 0.7;

    pet.hunger = clampGauge(pet.hunger + f.hunger * mult);
    pet.vitality = clampGauge(pet.vitality + f.vitality * mult);
    pet.happiness = clampGauge(pet.happiness + (dietMatch ? f.happiness * mult : f.happiness * 0.5 - 2));
    pet.loyalty = clampGauge(pet.loyalty + (dietMatch ? f.loyalty * mult : f.loyalty * 0.5));
    pet.lastFedMs = nowMs;
    pet.feedCount += 1;
    selectedPetId = cleanId;

    recordHistory(
      'feed',
      `Fed ${pet.name} ${f.label}${dietMatch ? ' (preferred diet)' : ' (diet mismatch)'}`,
      nowMs,
    );
    const snapshot = emit(nowMs);
    return deepFreeze({
      ok: true,
      dietMatch,
      pet: serializePet(pet, nowMs),
      snapshot,
    });
  }

  function playTrick(id, trick) {
    const cleanId = normalizeId(id);
    if (cleanId === null || !pets.has(cleanId)) {
      return fail('unknown_pet', 'Pet not found.');
    }
    if (typeof trick !== 'string') {
      return fail('invalid_trick', 'Trick key must be a string.');
    }
    const trickKey = trick.trim().toLowerCase();
    if (!isSafeKey(trickKey) || !Object.prototype.hasOwnProperty.call(PET_TRICKS, trickKey)) {
      return fail('invalid_trick', `Unknown trick "${sanitizeText(trick, 24)}".`);
    }

    const nowMs = readClock();
    applyTickToPets(nowMs);
    const pet = pets.get(cleanId);
    const spec = PET_TRICKS[trickKey];

    if (pet.loyalty < spec.minLoyalty) {
      return fail('loyalty_too_low', `${pet.name} needs loyalty >= ${spec.minLoyalty} for ${spec.label}.`);
    }
    if (pet.vitality < 15) {
      return fail('pet_exhausted', `${pet.name} is too exhausted to perform tricks.`);
    }
    if (pet.energy < spec.energyCost) {
      return fail('insufficient_energy', `${pet.name} needs ${spec.energyCost} energy for ${spec.label}.`);
    }

    pet.energy = clampGauge(pet.energy - spec.energyCost);
    pet.happiness = clampGauge(pet.happiness + spec.happiness);
    pet.loyalty = clampGauge(pet.loyalty + spec.loyalty);
    pet.xp += spec.xp;
    pet.tricksPerformed += 1;
    selectedPetId = cleanId;

    recordHistory('trick', `${pet.name} performed ${spec.label} (+${spec.xp} XP)`, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({
      ok: true,
      trick: spec.key,
      xpGained: spec.xp,
      pet: serializePet(pet, nowMs),
      snapshot,
    });
  }

  function trainCommand(id, cmd, phrase) {
    const cleanId = normalizeId(id);
    if (cleanId === null || !pets.has(cleanId)) {
      return fail('unknown_pet', 'Pet not found.');
    }
    if (typeof cmd !== 'string' || FORBIDDEN_KEYS.has(cmd) || !CH_COMMAND_SET.has(cmd)) {
      return fail('invalid_command', 'Unknown or forbidden creature handler command.');
    }
    if (typeof phrase !== 'string') {
      return fail('invalid_phrase', 'Command phrase must be a string.');
    }
    const cleanPhrase = sanitizeText(phrase, TAMING_LIMITS.maxPhraseLength);
    if (cleanPhrase.length < TAMING_LIMITS.minPhraseLength || FORBIDDEN_KEYS.has(cleanPhrase)) {
      return fail('invalid_phrase', 'Command phrase is invalid.');
    }

    const nowMs = readClock();
    applyTickToPets(nowMs);
    const pet = pets.get(cleanId);

    if (pet.loyalty < TAMING_LIMITS.minLoyaltyToTrain) {
      return fail(
        'loyalty_too_low',
        `${pet.name} needs loyalty >= ${TAMING_LIMITS.minLoyaltyToTrain} to learn commands.`,
      );
    }

    const phraseLower = cleanPhrase.toLowerCase();
    for (const [existingCmd, existingPhrase] of pet.commands.entries()) {
      if (existingCmd !== cmd && existingPhrase.toLowerCase() === phraseLower) {
        return fail('duplicate_phrase', `Phrase "${cleanPhrase}" is already bound to "${existingCmd}".`);
      }
    }

    const isUpdate = pet.commands.has(cmd);
    if (!isUpdate && pet.commands.size >= pet.maxCommandSlots) {
      return fail('command_slots_full', `All ${pet.maxCommandSlots} command slots are used.`);
    }

    pet.commands.set(cmd, cleanPhrase);
    pet.xp += isUpdate ? 5 : 15;
    pet.happiness = clampGauge(pet.happiness + (isUpdate ? 2 : 4));
    pet.loyalty = clampGauge(pet.loyalty + (isUpdate ? 1 : 3));
    selectedPetId = cleanId;

    recordHistory(
      'train',
      `${isUpdate ? 'Updated' : 'Trained'} ${pet.name}: ${cmd} -> "${cleanPhrase}"`,
      nowMs,
    );
    const snapshot = emit(nowMs);
    return deepFreeze({
      ok: true,
      cmd,
      phrase: cleanPhrase,
      updated: isUpdate,
      pet: serializePet(pet, nowMs),
      snapshot,
    });
  }

  function setPetName(id, name) {
    const cleanId = normalizeId(id);
    if (cleanId === null || !pets.has(cleanId)) {
      return fail('unknown_pet', 'Pet not found.');
    }
    if (typeof name !== 'string') {
      return fail('invalid_name', 'Pet name must be a string.');
    }
    const cleanName = sanitizeText(name, TAMING_LIMITS.maxNameLength);
    if (cleanName.length < TAMING_LIMITS.minNameLength || FORBIDDEN_KEYS.has(cleanName)) {
      return fail('invalid_name', 'Pet name must be 2..32 printable characters.');
    }

    const nowMs = readClock();
    applyTickToPets(nowMs);
    const pet = pets.get(cleanId);
    const previousName = pet.name;
    pet.name = cleanName;
    selectedPetId = cleanId;
    recordHistory('rename', `Renamed ${previousName} to ${cleanName}`, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({
      ok: true,
      previousName,
      pet: serializePet(pet, nowMs),
      snapshot,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs) || nowMs < 0) {
      return fail('invalid_time', 'tick(nowMs) requires a non-negative finite number.');
    }
    const elapsedMs = applyTickToPets(nowMs);
    const snapshot = emit(lastTickMs);
    return deepFreeze({
      ok: true,
      nowMs: lastTickMs,
      elapsedMs,
      snapshot,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe expects a listener function');
    }
    if (subscribers.size >= TAMING_LIMITS.maxSubscribers && !subscribers.has(fn)) {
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

  function reset() {
    pets.clear();
    wildTarget = null;
    selectedPetId = null;
    lastTameResult = null;
    history = [];
    lastTickMs = initialNowMs;
    seq = 0;
    return emit(lastTickMs);
  }

  return Object.freeze({
    selectWildTarget,
    attemptTame,
    feedPet,
    playTrick,
    trainCommand,
    setPetName,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}
