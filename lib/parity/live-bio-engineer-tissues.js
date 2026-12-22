// Classic SWG Source Bio-Engineer Tissue Combiner & DNA Template Calculator runtime.
// Wired directly to existing SWG parity modules:
//   - OBJECT_TAGS.CREO & OBJECT_TAGS.TANO via lib/parity/object-baselines.js
//   - SAFE_KEY_RE via lib/parity/ui-mediators.js
//   - PARITY_OBJECT_TAGS & getParityCoverageSummary via lib/parity/index.js
//
// Pure browser/Node ES module: zero node:* imports, zero DOM globals,
// deterministic math with no PRNG or wall-clock fallback, monotonic injectable clock starting at 0,
// prototype-key & non-finite guards, and deep-frozen snapshots.

import { OBJECT_TAGS } from './object-baselines.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const BE_TISSUE_SLOTS = Object.freeze([
  'physique',
  'prowess',
  'mental',
  'psychological',
  'aggression',
]);

export const BE_TISSUE_ATTRIBUTES = Object.freeze([
  'fortitude',
  'cleave',
  'endurance',
  'intelligence',
  'dexterity',
  'courage',
  'dependability',
  'power',
  'fierceness',
  'hardiness',
]);

export const BE_RESIST_TYPES = Object.freeze([
  'kinetic',
  'energy',
  'blast',
  'heat',
  'cold',
  'electric',
  'acid',
  'stun',
]);

export const BE_TISSUE_TABS = Object.freeze([
  'slots',
  'stats',
  'templates',
]);

export const BE_ATTRIBUTE_LABELS = Object.freeze({
  fortitude: 'Fortitude',
  cleave: 'Cleave',
  endurance: 'Endurance',
  intelligence: 'Intelligence',
  dexterity: 'Dexterity',
  courage: 'Courage',
  dependability: 'Dependability',
  power: 'Power',
  fierceness: 'Fierceness',
  hardiness: 'Hardiness',
});

export const BE_RESIST_LABELS = Object.freeze({
  kinetic: 'Kinetic',
  energy: 'Energy',
  blast: 'Blast',
  heat: 'Heat',
  cold: 'Cold',
  electric: 'Electric',
  acid: 'Acid',
  stun: 'Stun',
});

export const BE_ARMOR_LABELS = Object.freeze([
  'None',
  'Light',
  'Medium',
  'Heavy',
]);

export const BE_QUALITY_GRADES = Object.freeze([
  Object.freeze({ rank: 0, code: 'very_low', label: 'Very Low', minScore: 0 }),
  Object.freeze({ rank: 1, code: 'low', label: 'Low', minScore: 200 }),
  Object.freeze({ rank: 2, code: 'below_average', label: 'Below Average', minScore: 350 }),
  Object.freeze({ rank: 3, code: 'average', label: 'Average', minScore: 500 }),
  Object.freeze({ rank: 4, code: 'above_average', label: 'Above Average', minScore: 650 }),
  Object.freeze({ rank: 5, code: 'high', label: 'High', minScore: 800 }),
  Object.freeze({ rank: 6, code: 'very_high', label: 'Very High', minScore: 900 }),
]);

export const BE_SLOT_DEFS = Object.freeze([
  Object.freeze({
    index: 0,
    key: 'physique',
    label: 'Physique',
    primaryAttributes: Object.freeze(['hardiness', 'fortitude']),
    primaryResists: Object.freeze(['kinetic', 'blast']),
  }),
  Object.freeze({
    index: 1,
    key: 'prowess',
    label: 'Prowess',
    primaryAttributes: Object.freeze(['dexterity', 'endurance']),
    primaryResists: Object.freeze(['heat', 'cold']),
  }),
  Object.freeze({
    index: 2,
    key: 'mental',
    label: 'Mental',
    primaryAttributes: Object.freeze(['intelligence', 'cleave']),
    primaryResists: Object.freeze(['energy', 'electric']),
  }),
  Object.freeze({
    index: 3,
    key: 'psychological',
    label: 'Psychological',
    primaryAttributes: Object.freeze(['dependability', 'courage']),
    primaryResists: Object.freeze(['acid', 'stun']),
  }),
  Object.freeze({
    index: 4,
    key: 'aggression',
    label: 'Aggression',
    primaryAttributes: Object.freeze(['fierceness', 'power']),
    primaryResists: Object.freeze([]),
  }),
]);

export const BE_SKILL_MOD_KEYS = Object.freeze([
  'bioEngineerAssembly',
  'bioEngineerExperimentation',
  'dnaHarvesting',
  'dnaTemplateEfficiency',
  'creatureKnowledge',
  'tamingSkill',
]);

export const BE_SKILL_MOD_LABELS = Object.freeze({
  bioEngineerAssembly: 'Bio-Engineer Assembly',
  bioEngineerExperimentation: 'Bio-Engineer Experimentation',
  dnaHarvesting: 'DNA Harvesting',
  dnaTemplateEfficiency: 'DNA Template Efficiency',
  creatureKnowledge: 'Creature Knowledge',
  tamingSkill: 'Taming Skill',
});

export const BE_TISSUE_LIMITS = Object.freeze({
  slotCount: 5,
  primaryWeight: 0.40,
  secondaryWeight: 0.15,
  minAttribute: 0,
  maxAttribute: 1000,
  minResist: -1,
  maxResist: 95,
  minArmorRating: 0,
  maxArmorRating: 3,
  maxSpecialAttacks: 2,
  minCreatureLevel: 1,
  maxCreatureLevel: 90,
  minSkillMod: 0,
  maxSkillMod: 250,
  defaultMaxTemplates: 24,
  hardMaxTemplates: 64,
  maxSubscribers: 128,
  maxIdLength: 64,
  maxLabelLength: 64,
  maxSpeciesLength: 48,
  maxTemplatePathLength: 128,
  maxNotesLength: 160,
});

function buildWeightMatrix(items, primaryMap) {
  const matrix = {};
  for (const item of items) {
    const primarySlot = primaryMap[item];
    const row = {};
    for (const slotKey of BE_TISSUE_SLOTS) {
      row[slotKey] = slotKey === primarySlot
        ? BE_TISSUE_LIMITS.primaryWeight
        : BE_TISSUE_LIMITS.secondaryWeight;
    }
    matrix[item] = Object.freeze(row);
  }
  return Object.freeze(matrix);
}

const PRIMARY_SLOT_BY_ATTRIBUTE = (() => {
  const map = Object.create(null);
  for (const def of BE_SLOT_DEFS) {
    for (const attr of def.primaryAttributes) {
      map[attr] = def.key;
    }
  }
  return map;
})();

const PRIMARY_SLOT_BY_RESIST = (() => {
  const map = Object.create(null);
  for (const def of BE_SLOT_DEFS) {
    for (const res of def.primaryResists) {
      map[res] = def.key;
    }
  }
  return map;
})();

export const BE_SLOT_WEIGHTS = buildWeightMatrix(BE_TISSUE_ATTRIBUTES, PRIMARY_SLOT_BY_ATTRIBUTE);
export const BE_RESIST_SLOT_WEIGHTS = buildWeightMatrix(BE_RESIST_TYPES, PRIMARY_SLOT_BY_RESIST);

const RESIST_PAIRED_ATTRIBUTE = Object.freeze({
  kinetic: 'hardiness',
  energy: 'fortitude',
  blast: 'hardiness',
  heat: 'endurance',
  cold: 'endurance',
  electric: 'intelligence',
  acid: 'dependability',
  stun: 'courage',
});

export const BE_SPECIAL_ATTACK_CATALOG = Object.freeze({
  dizzy_attack: Object.freeze({ key: 'dizzy_attack', label: 'Dizzy Attack', tier: 1, minKnowledge: 0 }),
  blind_attack: Object.freeze({ key: 'blind_attack', label: 'Blind Attack', tier: 1, minKnowledge: 0 }),
  stun_attack: Object.freeze({ key: 'stun_attack', label: 'Stun Attack', tier: 1, minKnowledge: 0 }),
  intimidate_attack: Object.freeze({ key: 'intimidate_attack', label: 'Intimidate', tier: 1, minKnowledge: 0 }),
  bleed_attack: Object.freeze({ key: 'bleed_attack', label: 'Bleed Attack', tier: 2, minKnowledge: 25 }),
  poison_attack: Object.freeze({ key: 'poison_attack', label: 'Mild Poison', tier: 2, minKnowledge: 25 }),
  disease_attack: Object.freeze({ key: 'disease_attack', label: 'Mild Disease', tier: 2, minKnowledge: 25 }),
  knockdown_attack: Object.freeze({ key: 'knockdown_attack', label: 'Knockdown', tier: 2, minKnowledge: 40 }),
  posture_down: Object.freeze({ key: 'posture_down', label: 'Posture Down', tier: 2, minKnowledge: 40 }),
  strong_poison: Object.freeze({ key: 'strong_poison', label: 'Strong Poison', tier: 3, minKnowledge: 65 }),
  open_wounds: Object.freeze({ key: 'open_wounds', label: 'Open Wounds', tier: 3, minKnowledge: 75 }),
  area_attack: Object.freeze({ key: 'area_attack', label: 'Area Attack', tier: 3, minKnowledge: 85 }),
});

export const BE_PARITY_BINDINGS = Object.freeze({
  creatureTag: OBJECT_TAGS.CREO,
  tissueTag: OBJECT_TAGS.TANO,
  objectTagsRegistered: Object.freeze({
    creo: PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO),
    tano: PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.TANO),
  }),
  coverageSummary: getParityCoverageSummary(),
});

function freezePreset(preset) {
  return Object.freeze({
    ...preset,
    attributes: Object.freeze({ ...preset.attributes }),
    resists: Object.freeze({ ...preset.resists }),
    specialAttacks: Object.freeze([...preset.specialAttacks]),
    sourceTag: OBJECT_TAGS.TANO,
  });
}

export const BE_SAMPLE_PRESETS = Object.freeze([
  freezePreset({
    id: 'preset_rancor_hide',
    label: 'Gnarled Rancor Tissue',
    species: 'rancor',
    suggestedSlot: 'physique',
    qualityRank: 5,
    armorRating: 2,
    attributes: {
      fortitude: 760,
      cleave: 420,
      endurance: 680,
      intelligence: 290,
      dexterity: 410,
      courage: 590,
      dependability: 310,
      power: 720,
      fierceness: 740,
      hardiness: 820,
    },
    resists: {
      kinetic: 45,
      energy: 25,
      blast: 30,
      heat: 20,
      cold: 15,
      electric: 10,
      acid: 20,
      stun: 25,
    },
    specialAttacks: ['knockdown_attack', 'intimidate_attack'],
  }),
  freezePreset({
    id: 'preset_graul_prowess',
    label: 'Graul Stalker Sinew',
    species: 'graul',
    suggestedSlot: 'prowess',
    qualityRank: 4,
    armorRating: 1,
    attributes: {
      fortitude: 540,
      cleave: 510,
      endurance: 740,
      intelligence: 340,
      dexterity: 780,
      courage: 620,
      dependability: 380,
      power: 610,
      fierceness: 640,
      hardiness: 590,
    },
    resists: {
      kinetic: 30,
      energy: 20,
      blast: 15,
      heat: 35,
      cold: 40,
      electric: 15,
      acid: 10,
      stun: 20,
    },
    specialAttacks: ['dizzy_attack', 'bleed_attack'],
  }),
  freezePreset({
    id: 'preset_krayt_cortex',
    label: 'Canyon Krayt Cortex',
    species: 'krayt_dragon',
    suggestedSlot: 'mental',
    qualityRank: 6,
    armorRating: 3,
    attributes: {
      fortitude: 850,
      cleave: 820,
      endurance: 770,
      intelligence: 810,
      dexterity: 620,
      courage: 790,
      dependability: 520,
      power: 910,
      fierceness: 900,
      hardiness: 920,
    },
    resists: {
      kinetic: 60,
      energy: 55,
      blast: 45,
      heat: 40,
      cold: 35,
      electric: 50,
      acid: 35,
      stun: 40,
    },
    specialAttacks: ['area_attack', 'open_wounds'],
  }),
  freezePreset({
    id: 'preset_kimogila_venom',
    label: 'Dune Kimogila Gland',
    species: 'kimogila',
    suggestedSlot: 'psychological',
    qualityRank: 5,
    armorRating: 2,
    attributes: {
      fortitude: 670,
      cleave: 560,
      endurance: 640,
      intelligence: 530,
      dexterity: 520,
      courage: 760,
      dependability: 720,
      power: 750,
      fierceness: 690,
      hardiness: 710,
    },
    resists: {
      kinetic: 35,
      energy: 30,
      blast: 25,
      heat: 45,
      cold: 15,
      electric: 20,
      acid: 60,
      stun: 50,
    },
    specialAttacks: ['strong_poison', 'disease_attack'],
  }),
  freezePreset({
    id: 'preset_gurreck_fang',
    label: 'Frenzied Gurreck Adrenal',
    species: 'gurreck',
    suggestedSlot: 'aggression',
    qualityRank: 4,
    armorRating: 1,
    attributes: {
      fortitude: 490,
      cleave: 680,
      endurance: 560,
      intelligence: 410,
      dexterity: 710,
      courage: 660,
      dependability: 340,
      power: 840,
      fierceness: 870,
      hardiness: 540,
    },
    resists: {
      kinetic: 25,
      energy: 15,
      blast: 15,
      heat: 20,
      cold: 25,
      electric: 15,
      acid: 10,
      stun: 30,
    },
    specialAttacks: ['blind_attack', 'stun_attack'],
  }),
]);

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

const SLOT_SET = new Set(BE_TISSUE_SLOTS);
const SKILL_MOD_SET = new Set(BE_SKILL_MOD_KEYS);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const DIET_SET = new Set(['carnivore', 'herbivore', 'omnivore', 'scavenger']);

const SKILL_MOD_ALIASES = Object.freeze({
  bioEngineerAssembly: 'bioEngineerAssembly',
  bio_engineer_assembly: 'bioEngineerAssembly',
  assembly: 'bioEngineerAssembly',
  bioEngineerExperimentation: 'bioEngineerExperimentation',
  bio_engineer_experimentation: 'bioEngineerExperimentation',
  experimentation: 'bioEngineerExperimentation',
  dnaHarvesting: 'dnaHarvesting',
  dna_harvesting: 'dnaHarvesting',
  harvesting: 'dnaHarvesting',
  dnaTemplateEfficiency: 'dnaTemplateEfficiency',
  dna_template_efficiency: 'dnaTemplateEfficiency',
  efficiency: 'dnaTemplateEfficiency',
  creatureKnowledge: 'creatureKnowledge',
  creature_knowledge: 'creatureKnowledge',
  tamingSkill: 'tamingSkill',
  taming_skill: 'tamingSkill',
});

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const names = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < names.length; i += 1) {
    if (FORBIDDEN_KEYS.has(names[i])) return true;
  }
  return false;
}

function isSafeKey(value, maxLen = BE_TISSUE_LIMITS.maxIdLength) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > maxLen) return false;
  if (FORBIDDEN_KEYS.has(value)) return false;
  return SAFE_KEY_RE.test(value);
}

function isValidSlot(slot) {
  return typeof slot === 'string' && !FORBIDDEN_KEYS.has(slot) && SLOT_SET.has(slot);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInt(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

function round2(value) {
  if (!isFiniteNumber(value)) return 0;
  return Math.round(value * 100) / 100;
}

function sanitizeText(input, maxLength = BE_TISSUE_LIMITS.maxLabelLength) {
  if (typeof input !== 'string') {
    if (typeof input === 'number' && Number.isFinite(input)) return String(input);
    if (typeof input === 'boolean') return String(input);
    return '';
  }
  let cleaned = input.replace(/[\t\r\n]+/g, ' ');
  if (typeof cleaned.toWellFormed === 'function') {
    cleaned = cleaned.toWellFormed();
  }
  cleaned = cleaned.replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : BE_TISSUE_LIMITS.maxLabelLength;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function gradeQuality(score) {
  let chosen = BE_QUALITY_GRADES[0];
  for (let i = 0; i < BE_QUALITY_GRADES.length; i += 1) {
    if (score >= BE_QUALITY_GRADES[i].minScore) chosen = BE_QUALITY_GRADES[i];
  }
  return chosen;
}

function zeroAttributes() {
  const out = {};
  for (const attr of BE_TISSUE_ATTRIBUTES) out[attr] = 0;
  return out;
}

function zeroResists() {
  const out = {};
  for (const res of BE_RESIST_TYPES) out[res] = 0;
  return out;
}

function defaultSkillMods() {
  return {
    bioEngineerAssembly: 0,
    bioEngineerExperimentation: 0,
    dnaHarvesting: 0,
    dnaTemplateEfficiency: 0,
    creatureKnowledge: 0,
    tamingSkill: 0,
  };
}

function defaultTargetTemplate() {
  return {
    name: 'Bio-Engineered Draft',
    species: 'custom_creature',
    templatePath: 'object/mobile/bio_engineered_creature.iff',
    diet: 'omnivore',
    aggressive: false,
    stalker: false,
    pack: false,
    notes: '',
  };
}

function fail(error, message) {
  return Object.freeze({ ok: false, error, message });
}

function normalizeSample(raw, slot, sampleSeq) {
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) {
    return fail('invalid_sample', 'Sample must be a plain object without forbidden keys.');
  }

  let attrsInput = raw.attributes ?? raw.stats;
  if (attrsInput !== undefined) {
    if (!isPlainObject(attrsInput) || hasForbiddenOwnKey(attrsInput)) {
      return fail('invalid_attributes', 'Sample attributes must be a plain object without forbidden keys.');
    }
  } else {
    attrsInput = {};
  }

  const attributes = {};
  for (const attr of BE_TISSUE_ATTRIBUTES) {
    if (Object.hasOwn(attrsInput, attr)) {
      const val = attrsInput[attr];
      if (!isFiniteNumber(val)) {
        return fail('non_finite_attribute', `Attribute "${attr}" must be a finite number.`);
      }
      attributes[attr] = clampInt(val, BE_TISSUE_LIMITS.minAttribute, BE_TISSUE_LIMITS.maxAttribute);
    } else if (Object.hasOwn(raw, attr)) {
      const val = raw[attr];
      if (!isFiniteNumber(val)) {
        return fail('non_finite_attribute', `Attribute "${attr}" must be a finite number.`);
      }
      attributes[attr] = clampInt(val, BE_TISSUE_LIMITS.minAttribute, BE_TISSUE_LIMITS.maxAttribute);
    } else {
      attributes[attr] = 0;
    }
  }

  const resists = zeroResists();
  if (raw.resists !== undefined) {
    if (!isPlainObject(raw.resists) || hasForbiddenOwnKey(raw.resists)) {
      return fail('invalid_resists', 'Sample resists must be a plain object without forbidden keys.');
    }
    for (const res of BE_RESIST_TYPES) {
      if (Object.hasOwn(raw.resists, res)) {
        const val = raw.resists[res];
        if (!isFiniteNumber(val)) {
          return fail('non_finite_resist', `Resist "${res}" must be a finite number.`);
        }
        resists[res] = clampInt(val, BE_TISSUE_LIMITS.minResist, BE_TISSUE_LIMITS.maxResist);
      }
    }
  }

  let armorRating = 0;
  if (raw.armorRating !== undefined) {
    if (!isFiniteNumber(raw.armorRating)) {
      return fail('non_finite_armor', 'Sample armorRating must be a finite number.');
    }
    armorRating = clampInt(raw.armorRating, BE_TISSUE_LIMITS.minArmorRating, BE_TISSUE_LIMITS.maxArmorRating);
  }

  let qualityRank = null;
  if (raw.qualityRank !== undefined) {
    if (!isFiniteNumber(raw.qualityRank)) {
      return fail('non_finite_quality', 'Sample qualityRank must be a finite number.');
    }
    qualityRank = clampInt(raw.qualityRank, 0, BE_QUALITY_GRADES.length - 1);
  }

  const specialAttacks = [];
  if (raw.specialAttacks !== undefined) {
    if (!Array.isArray(raw.specialAttacks)) {
      return fail('invalid_special_attacks', 'Sample specialAttacks must be an array.');
    }
    const seen = new Set();
    for (let i = 0; i < raw.specialAttacks.length; i += 1) {
      const atkKey = sanitizeText(raw.specialAttacks[i], 48).toLowerCase().replace(/[^a-z0-9_]/g, '_');
      if (!atkKey || FORBIDDEN_KEYS.has(atkKey) || seen.has(atkKey)) continue;
      if (Object.hasOwn(BE_SPECIAL_ATTACK_CATALOG, atkKey)) {
        seen.add(atkKey);
        specialAttacks.push(atkKey);
        if (specialAttacks.length >= BE_TISSUE_LIMITS.maxSpecialAttacks) break;
      }
    }
  }

  const idCandidate = raw.id !== undefined ? raw.id : `sample_${slot}_${sampleSeq}`;
  if (!isSafeKey(idCandidate)) {
    return fail('invalid_sample_id', 'Sample id contains invalid characters or forbidden key.');
  }

  const label = sanitizeText(raw.label ?? raw.name ?? `${slot} tissue sample`, BE_TISSUE_LIMITS.maxLabelLength)
    || `${slot} tissue sample`;
  const species = sanitizeText(raw.species ?? 'unknown', BE_TISSUE_LIMITS.maxSpeciesLength) || 'unknown';

  const avgAttr = BE_TISSUE_ATTRIBUTES.reduce((sum, attr) => sum + attributes[attr], 0) / BE_TISSUE_ATTRIBUTES.length;
  const computedQualityScore = clampInt(Math.round(avgAttr), 0, 1000);
  const grade = qualityRank !== null ? BE_QUALITY_GRADES[qualityRank] : gradeQuality(computedQualityScore);

  return {
    ok: true,
    sample: deepFreeze({
      id: idCandidate,
      label,
      species,
      slot,
      qualityRank: grade.rank,
      qualityCode: grade.code,
      qualityLabel: grade.label,
      qualityScore: computedQualityScore,
      armorRating,
      attributes,
      resists,
      specialAttacks,
      sourceTag: OBJECT_TAGS.TANO,
    }),
  };
}

function selectSpecialAttacks(slots, creatureKnowledge) {
  const scores = new Map();
  for (let sIdx = 0; sIdx < BE_TISSUE_SLOTS.length; sIdx += 1) {
    const slotKey = BE_TISSUE_SLOTS[sIdx];
    const sample = slots[slotKey];
    if (!sample) continue;
    const slotBonus = slotKey === 'aggression' ? 3 : slotKey === 'prowess' ? 2 : 1;
    for (let i = 0; i < sample.specialAttacks.length; i += 1) {
      const atkKey = sample.specialAttacks[i];
      const def = BE_SPECIAL_ATTACK_CATALOG[atkKey];
      if (!def) continue;
      const unlocked = creatureKnowledge >= def.minKnowledge;
      const weight = slotBonus + (sample.qualityRank >= 4 ? 1 : 0) + (unlocked ? 2 : 0);
      scores.set(atkKey, (scores.get(atkKey) ?? 0) + weight);
    }
  }

  const ranked = [...scores.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });

  const out = [];
  for (let i = 0; i < ranked.length && out.length < BE_TISSUE_LIMITS.maxSpecialAttacks; i += 1) {
    const [key, score] = ranked[i];
    const def = BE_SPECIAL_ATTACK_CATALOG[key];
    out.push({
      key: def.key,
      label: def.label,
      tier: def.tier,
      minKnowledge: def.minKnowledge,
      unlocked: creatureKnowledge >= def.minKnowledge,
      score,
    });
  }
  return out;
}

function computeProjection(slots, skillMods, targetTemplate, committedAtMs) {
  const missingSlots = [];
  let filledSlotCount = 0;
  for (const slotKey of BE_TISSUE_SLOTS) {
    if (slots[slotKey]) filledSlotCount += 1;
    else missingSlots.push(slotKey);
  }
  const isComplete = filledSlotCount === BE_TISSUE_LIMITS.slotCount;

  const baseAttributes = zeroAttributes();
  const attributes = zeroAttributes();

  const skillMultiplier =
    skillMods.bioEngineerAssembly * 0.0006 +
    skillMods.bioEngineerExperimentation * 0.001;
  const harvestFlat = skillMods.dnaHarvesting * 0.1;

  for (const attr of BE_TISSUE_ATTRIBUTES) {
    const weights = BE_SLOT_WEIGHTS[attr];
    let weightedSum = 0;
    for (const slotKey of BE_TISSUE_SLOTS) {
      const sample = slots[slotKey];
      if (!sample) continue;
      weightedSum += sample.attributes[attr] * weights[slotKey];
    }
    const baseVal = clampInt(
      Math.round(weightedSum),
      BE_TISSUE_LIMITS.minAttribute,
      BE_TISSUE_LIMITS.maxAttribute,
    );
    baseAttributes[attr] = baseVal;
    const bonus = filledSlotCount === 0
      ? 0
      : Math.round(weightedSum * skillMultiplier + harvestFlat);
    attributes[attr] = clampInt(
      baseVal + bonus,
      BE_TISSUE_LIMITS.minAttribute,
      BE_TISSUE_LIMITS.maxAttribute,
    );
  }

  const qualityScore = filledSlotCount === 0
    ? 0
    : clampInt(
      Math.round(
        BE_TISSUE_ATTRIBUTES.reduce((sum, attr) => sum + attributes[attr], 0) /
        BE_TISSUE_ATTRIBUTES.length,
      ),
      0,
      1000,
    );
  const grade = gradeQuality(qualityScore);

  const health = filledSlotCount === 0
    ? 0
    : clampInt(
      Math.round(450 + attributes.hardiness * 9 + attributes.endurance * 5 + attributes.fortitude * 2),
      450,
      22000,
    );
  const action = filledSlotCount === 0
    ? 0
    : clampInt(
      Math.round(400 + attributes.dexterity * 8 + attributes.cleave * 4 + attributes.courage * 2),
      400,
      18000,
    );
  const mind = filledSlotCount === 0
    ? 0
    : clampInt(
      Math.round(350 + attributes.intelligence * 7 + attributes.dependability * 4 + attributes.power * 2),
      350,
      16000,
    );
  const hamTotal = health + action + mind;

  const resists = zeroResists();
  let resistSumForAvg = 0;
  const expResistBoost = Math.round(skillMods.bioEngineerExperimentation * 0.04);

  for (const res of BE_RESIST_TYPES) {
    if (filledSlotCount === 0) {
      resists[res] = 0;
      continue;
    }
    const weights = BE_RESIST_SLOT_WEIGHTS[res];
    let weightedRes = 0;
    let sawNegative = false;
    let sawPositive = false;
    for (const slotKey of BE_TISSUE_SLOTS) {
      const sample = slots[slotKey];
      if (!sample) continue;
      const val = sample.resists[res];
      if (val < 0) sawNegative = true;
      if (val > 0) sawPositive = true;
      weightedRes += val * weights[slotKey];
    }
    if (sawNegative && !sawPositive) {
      resists[res] = -1;
    } else {
      const pairedAttr = RESIST_PAIRED_ATTRIBUTE[res];
      const attrBoost = Math.round(attributes[pairedAttr] * 0.015);
      resists[res] = clampInt(
        Math.round(weightedRes + attrBoost + expResistBoost),
        0,
        BE_TISSUE_LIMITS.maxResist,
      );
      resistSumForAvg += resists[res];
    }
  }

  const avgResist = filledSlotCount === 0 ? 0 : round2(resistSumForAvg / BE_RESIST_TYPES.length);

  const armorScore = Math.floor((attributes.hardiness + attributes.fortitude) / 2);
  let armorRating = 0;
  if (filledSlotCount > 0) {
    if (armorScore >= 820 && avgResist >= 40) armorRating = 3;
    else if (armorScore >= 580 && avgResist >= 25) armorRating = 2;
    else if (armorScore >= 320) armorRating = 1;
    else armorRating = 0;
  }
  const armorLabel = BE_ARMOR_LABELS[armorRating];

  const specialAttacks = selectSpecialAttacks(slots, skillMods.creatureKnowledge);

  const dmgScore = (attributes.power * 0.6 + attributes.fierceness * 0.4 + attributes.cleave * 0.25) / 1.25;
  const efficiencyReduction = skillMods.dnaTemplateEfficiency * 0.025;
  const avgAttr = BE_TISSUE_ATTRIBUTES.reduce((sum, attr) => sum + attributes[attr], 0) / BE_TISSUE_ATTRIBUTES.length;
  const rawCl =
    avgAttr / 22 +
    hamTotal / 1450 +
    armorRating * 4.5 +
    avgResist / 12 +
    specialAttacks.length * 1.5 +
    dmgScore / 85 -
    efficiencyReduction;
  const combatLevel = filledSlotCount === 0
    ? 0
    : clampInt(Math.round(rawCl), BE_TISSUE_LIMITS.minCreatureLevel, BE_TISSUE_LIMITS.maxCreatureLevel);

  const minDamage = filledSlotCount === 0
    ? 0
    : clampInt(Math.round(25 + attributes.power * 0.35 + attributes.cleave * 0.15), 1, 600);
  const maxDamage = filledSlotCount === 0
    ? 0
    : clampInt(
      Math.round(minDamage + 30 + attributes.fierceness * 0.45 + attributes.power * 0.15),
      minDamage + 1,
      950,
    );
  const attackSpeed = filledSlotCount === 0
    ? 2.5
    : round2(Math.max(1.0, Math.min(3.0, 2.6 - attributes.dexterity * 0.0012 - attributes.courage * 0.0003)));

  return deepFreeze({
    name: targetTemplate.name,
    species: targetTemplate.species,
    templatePath: targetTemplate.templatePath,
    diet: targetTemplate.diet,
    aggressive: targetTemplate.aggressive,
    stalker: targetTemplate.stalker,
    pack: targetTemplate.pack,
    notes: targetTemplate.notes,
    filledSlotCount,
    missingSlots,
    isComplete,
    baseAttributes,
    attributes,
    qualityScore,
    qualityCode: grade.code,
    qualityLabel: grade.label,
    qualityRank: grade.rank,
    combatLevel,
    maxControlCl: clampInt(Math.round(10 + skillMods.tamingSkill * 0.32), 10, BE_TISSUE_LIMITS.maxCreatureLevel),
    ham: {
      health,
      action,
      mind,
      total: hamTotal,
    },
    armorRating,
    armorLabel,
    resists,
    avgResist,
    minDamage,
    maxDamage,
    attackSpeed,
    specialAttacks,
    specialAttackCount: specialAttacks.length,
    committedAtMs,
    wireTag: OBJECT_TAGS.CREO,
    sourceTag: OBJECT_TAGS.TANO,
  });
}

function readClockValue(clockFn, fallbackMs) {
  if (typeof clockFn !== 'function') return fallbackMs;
  const val = clockFn();
  if (!isFiniteNumber(val) || val < 0) return fallbackMs;
  return val;
}

export function createBioEngineerTissuesRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs) && options.initialNowMs >= 0
    ? options.initialNowMs
    : 0;
  const maxTemplates = isFiniteNumber(options.maxTemplates)
    ? clampInt(options.maxTemplates, 1, BE_TISSUE_LIMITS.hardMaxTemplates)
    : BE_TISSUE_LIMITS.defaultMaxTemplates;
  const maxSubscribers = isFiniteNumber(options.maxSubscribers)
    ? clampInt(options.maxSubscribers, 1, BE_TISSUE_LIMITS.maxSubscribers)
    : BE_TISSUE_LIMITS.maxSubscribers;

  let currentNowMs = initialNowMs;
  let revision = 0;
  let tickCount = 0;
  let combineCount = 0;
  let nextSampleSeq = 1;
  let nextTemplateSeq = 1;
  let committedAtMs = null;

  let slots = {
    physique: null,
    prowess: null,
    mental: null,
    psychological: null,
    aggression: null,
  };
  let skillMods = defaultSkillMods();
  let targetTemplate = defaultTargetTemplate();
  let templates = [];
  let lastComparison = null;
  let currentDraft = computeProjection(slots, skillMods, targetTemplate, committedAtMs);

  const subscribers = new Set();

  function advanceFromClock() {
    if (!clockFn) return;
    const sample = readClockValue(clockFn, currentNowMs);
    if (sample > currentNowMs) currentNowMs = sample;
  }

  function recomputeDraft() {
    currentDraft = computeProjection(slots, skillMods, targetTemplate, committedAtMs);
  }

  function buildSnapshot() {
    const slotCopy = {};
    for (const slotKey of BE_TISSUE_SLOTS) {
      slotCopy[slotKey] = slots[slotKey];
    }
    return deepFreeze({
      nowMs: currentNowMs,
      revision,
      tickCount,
      combineCount,
      parity: BE_PARITY_BINDINGS,
      slots: slotCopy,
      filledSlotCount: currentDraft.filledSlotCount,
      missingSlots: [...currentDraft.missingSlots],
      skillMods: { ...skillMods },
      targetTemplate: { ...targetTemplate },
      draft: currentDraft,
      templates: [...templates],
      templateCount: templates.length,
      maxTemplates,
      lastComparison,
      presets: BE_SAMPLE_PRESETS,
    });
  }

  let cachedSnapshot = buildSnapshot();

  function notify() {
    cachedSnapshot = buildSnapshot();
    if (subscribers.size === 0) return;
    const listeners = [...subscribers];
    for (let i = 0; i < listeners.length; i += 1) {
      listeners[i](cachedSnapshot);
    }
  }

  function resolveSampleInput(sampleOrPresetId) {
    if (typeof sampleOrPresetId === 'string') {
      if (!isSafeKey(sampleOrPresetId)) {
        return fail('invalid_preset_id', 'Preset id is invalid.');
      }
      const preset = BE_SAMPLE_PRESETS.find((p) => p.id === sampleOrPresetId);
      if (!preset) return fail('preset_not_found', `Preset "${sampleOrPresetId}" was not found.`);
      return { ok: true, raw: preset };
    }
    return { ok: true, raw: sampleOrPresetId };
  }

  function loadSlotSample(slot, sampleOrPresetId) {
    advanceFromClock();
    if (!isValidSlot(slot)) {
      return fail('invalid_slot', `Unknown combiner slot "${String(slot)}".`);
    }
    const resolved = resolveSampleInput(sampleOrPresetId);
    if (!resolved.ok) return resolved;

    const normalized = normalizeSample(resolved.raw, slot, nextSampleSeq);
    if (!normalized.ok) return normalized;

    nextSampleSeq += 1;
    slots[slot] = normalized.sample;
    committedAtMs = null;
    revision += 1;
    recomputeDraft();
    notify();

    return Object.freeze({
      ok: true,
      slot,
      sample: normalized.sample,
      draft: currentDraft,
    });
  }

  function clearSlotSample(slot) {
    advanceFromClock();
    if (!isValidSlot(slot)) {
      return fail('invalid_slot', `Unknown combiner slot "${String(slot)}".`);
    }
    if (slots[slot] === null) {
      return Object.freeze({ ok: true, slot, cleared: false, draft: currentDraft });
    }
    slots[slot] = null;
    committedAtMs = null;
    revision += 1;
    recomputeDraft();
    notify();

    return Object.freeze({ ok: true, slot, cleared: true, draft: currentDraft });
  }

  function setSkillMods(mods) {
    advanceFromClock();
    if (!isPlainObject(mods) || hasForbiddenOwnKey(mods)) {
      return fail('invalid_skill_mods', 'Skill mods must be a plain object without forbidden keys.');
    }
    const next = { ...skillMods };
    const entries = Object.keys(mods);
    let updated = 0;

    for (let i = 0; i < entries.length; i += 1) {
      const rawKey = entries[i];
      if (FORBIDDEN_KEYS.has(rawKey)) {
        return fail('forbidden_key', 'Skill mods contain a forbidden key.');
      }
      const canonical = Object.hasOwn(SKILL_MOD_ALIASES, rawKey)
        ? SKILL_MOD_ALIASES[rawKey]
        : null;
      if (!canonical || !SKILL_MOD_SET.has(canonical)) {
        return fail('unknown_skill_mod', `Unknown skill mod "${rawKey}".`);
      }
      const value = mods[rawKey];
      if (!isFiniteNumber(value)) {
        return fail('non_finite_skill_mod', `Skill mod "${rawKey}" must be a finite number.`);
      }
      next[canonical] = clampInt(value, BE_TISSUE_LIMITS.minSkillMod, BE_TISSUE_LIMITS.maxSkillMod);
      updated += 1;
    }

    if (updated === 0) {
      return Object.freeze({ ok: true, updated: 0, skillMods: cachedSnapshot.skillMods, draft: currentDraft });
    }

    skillMods = next;
    revision += 1;
    recomputeDraft();
    notify();

    return Object.freeze({
      ok: true,
      updated,
      skillMods: cachedSnapshot.skillMods,
      draft: currentDraft,
    });
  }

  function setTargetTemplate(input) {
    advanceFromClock();
    if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
      return fail('invalid_target_template', 'Target template must be a plain object without forbidden keys.');
    }
    const next = { ...targetTemplate };

    if (Object.hasOwn(input, 'name')) {
      const name = sanitizeText(input.name, BE_TISSUE_LIMITS.maxLabelLength);
      if (name) next.name = name;
    }
    if (Object.hasOwn(input, 'species')) {
      const species = sanitizeText(input.species, BE_TISSUE_LIMITS.maxSpeciesLength);
      if (species) next.species = species;
    }
    if (Object.hasOwn(input, 'templatePath')) {
      const path = sanitizeText(input.templatePath, BE_TISSUE_LIMITS.maxTemplatePathLength);
      if (path) next.templatePath = path;
    }
    if (Object.hasOwn(input, 'diet')) {
      const diet = sanitizeText(input.diet, 24).toLowerCase();
      if (!DIET_SET.has(diet)) {
        return fail('invalid_diet', `Unsupported diet "${diet}".`);
      }
      next.diet = diet;
    }
    if (Object.hasOwn(input, 'aggressive')) next.aggressive = Boolean(input.aggressive);
    if (Object.hasOwn(input, 'stalker')) next.stalker = Boolean(input.stalker);
    if (Object.hasOwn(input, 'pack')) next.pack = Boolean(input.pack);
    if (Object.hasOwn(input, 'notes')) {
      next.notes = sanitizeText(input.notes, BE_TISSUE_LIMITS.maxNotesLength);
    }

    targetTemplate = next;
    revision += 1;
    recomputeDraft();
    notify();

    return Object.freeze({
      ok: true,
      targetTemplate: cachedSnapshot.targetTemplate,
      draft: currentDraft,
    });
  }

  function combineDraft(combineOpts = {}) {
    advanceFromClock();
    const optsObj = isPlainObject(combineOpts) && !hasForbiddenOwnKey(combineOpts) ? combineOpts : {};
    const allowPartial = Boolean(optsObj.allowPartial);

    if (!allowPartial && currentDraft.filledSlotCount < BE_TISSUE_LIMITS.slotCount) {
      return Object.freeze({
        ok: false,
        error: 'incomplete_slots',
        message: `All ${BE_TISSUE_LIMITS.slotCount} DNA slots must be filled to combine.`,
        missingSlots: currentDraft.missingSlots,
        filledSlotCount: currentDraft.filledSlotCount,
        draft: currentDraft,
      });
    }

    committedAtMs = currentNowMs;
    combineCount += 1;
    revision += 1;
    recomputeDraft();
    notify();

    return Object.freeze({
      ok: true,
      isPartial: !currentDraft.isComplete,
      combineCount,
      draft: currentDraft,
    });
  }

  function saveTemplate(overrides = {}) {
    advanceFromClock();
    if (templates.length >= maxTemplates) {
      return fail('template_cap_reached', `Saved template limit (${maxTemplates}) reached.`);
    }
    if (overrides !== undefined && (!isPlainObject(overrides) || hasForbiddenOwnKey(overrides))) {
      return fail('invalid_template_options', 'Template options must be a plain object without forbidden keys.');
    }
    const input = overrides ?? {};

    if (!input.allowPartial && currentDraft.filledSlotCount < BE_TISSUE_LIMITS.slotCount) {
      return Object.freeze({
        ok: false,
        error: 'incomplete_slots',
        message: `Fill all ${BE_TISSUE_LIMITS.slotCount} DNA slots before saving a template.`,
        missingSlots: currentDraft.missingSlots,
      });
    }

    const name = sanitizeText(input.name ?? currentDraft.name, BE_TISSUE_LIMITS.maxLabelLength)
      || `Template #${nextTemplateSeq}`;
    const notes = sanitizeText(input.notes ?? currentDraft.notes, BE_TISSUE_LIMITS.maxNotesLength);
    const id = `be_tpl_${nextTemplateSeq}`;
    nextTemplateSeq += 1;

    const slotSources = {};
    for (const slotKey of BE_TISSUE_SLOTS) {
      const s = slots[slotKey];
      slotSources[slotKey] = s
        ? { id: s.id, label: s.label, species: s.species, qualityRank: s.qualityRank }
        : null;
    }

    const template = deepFreeze({
      id,
      name,
      notes,
      species: currentDraft.species,
      templatePath: currentDraft.templatePath,
      diet: currentDraft.diet,
      aggressive: currentDraft.aggressive,
      stalker: currentDraft.stalker,
      pack: currentDraft.pack,
      createdAtMs: currentNowMs,
      wireTag: OBJECT_TAGS.CREO,
      sourceTag: OBJECT_TAGS.TANO,
      slotSources,
      baseAttributes: currentDraft.baseAttributes,
      attributes: currentDraft.attributes,
      qualityScore: currentDraft.qualityScore,
      qualityCode: currentDraft.qualityCode,
      qualityLabel: currentDraft.qualityLabel,
      qualityRank: currentDraft.qualityRank,
      combatLevel: currentDraft.combatLevel,
      ham: currentDraft.ham,
      armorRating: currentDraft.armorRating,
      armorLabel: currentDraft.armorLabel,
      resists: currentDraft.resists,
      avgResist: currentDraft.avgResist,
      minDamage: currentDraft.minDamage,
      maxDamage: currentDraft.maxDamage,
      attackSpeed: currentDraft.attackSpeed,
      specialAttacks: currentDraft.specialAttacks,
      specialAttackCount: currentDraft.specialAttackCount,
      skillModsSnapshot: { ...skillMods },
    });

    templates.push(template);
    revision += 1;
    notify();

    return Object.freeze({ ok: true, template, templateCount: templates.length });
  }

  function deleteTemplate(templateId) {
    advanceFromClock();
    if (!isSafeKey(templateId)) {
      return fail('invalid_template_id', 'Template id is invalid.');
    }
    const idx = templates.findIndex((t) => t.id === templateId);
    if (idx === -1) {
      return fail('template_not_found', `Template "${templateId}" was not found.`);
    }
    templates.splice(idx, 1);
    if (lastComparison && (lastComparison.idA === templateId || lastComparison.idB === templateId)) {
      lastComparison = null;
    }
    revision += 1;
    notify();

    return Object.freeze({ ok: true, removedId: templateId, templateCount: templates.length });
  }

  function resolveComparable(id) {
    if (id === 'draft') return { id: 'draft', record: currentDraft };
    if (!isSafeKey(id)) return null;
    const found = templates.find((t) => t.id === id);
    return found ? { id: found.id, record: found } : null;
  }

  function compareTemplates(idA, idB) {
    advanceFromClock();
    const a = resolveComparable(idA);
    const b = resolveComparable(idB);
    if (!a) return fail('template_not_found', `Template "${String(idA)}" was not found.`);
    if (!b) return fail('template_not_found', `Template "${String(idB)}" was not found.`);

    const attributeDeltas = {};
    for (const attr of BE_TISSUE_ATTRIBUTES) {
      attributeDeltas[attr] = b.record.attributes[attr] - a.record.attributes[attr];
    }

    const resistDeltas = {};
    for (const res of BE_RESIST_TYPES) {
      resistDeltas[res] = b.record.resists[res] - a.record.resists[res];
    }

    const keysA = new Set(a.record.specialAttacks.map((s) => s.key));
    const keysB = new Set(b.record.specialAttacks.map((s) => s.key));
    const onlyInA = [...keysA].filter((k) => !keysB.has(k));
    const onlyInB = [...keysB].filter((k) => !keysA.has(k));
    const shared = [...keysA].filter((k) => keysB.has(k));

    const hamDeltas = {
      health: b.record.ham.health - a.record.ham.health,
      action: b.record.ham.action - a.record.ham.action,
      mind: b.record.ham.mind - a.record.ham.mind,
      total: b.record.ham.total - a.record.ham.total,
    };
    const clDelta = b.record.combatLevel - a.record.combatLevel;
    const armorDelta = b.record.armorRating - a.record.armorRating;
    const avgResistDelta = round2(b.record.avgResist - a.record.avgResist);

    const comparison = deepFreeze({
      ok: true,
      idA: a.id,
      nameA: a.record.name,
      idB: b.id,
      nameB: b.record.name,
      clDelta,
      armorDelta,
      avgResistDelta,
      qualityScoreDelta: b.record.qualityScore - a.record.qualityScore,
      minDamageDelta: b.record.minDamage - a.record.minDamage,
      maxDamageDelta: b.record.maxDamage - a.record.maxDamage,
      attackSpeedDelta: round2(b.record.attackSpeed - a.record.attackSpeed),
      hamDeltas,
      attributeDeltas,
      resistDeltas,
      specialAttackDiff: { onlyInA, onlyInB, shared },
      summary: {
        winnerCl: clDelta === 0 ? 'tie' : clDelta > 0 ? b.id : a.id,
        winnerHam: hamDeltas.total === 0 ? 'tie' : hamDeltas.total > 0 ? b.id : a.id,
        winnerAvgResist: avgResistDelta === 0 ? 'tie' : avgResistDelta > 0 ? b.id : a.id,
      },
    });

    lastComparison = comparison;
    revision += 1;
    notify();

    return comparison;
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs) || nowMs < 0) {
      return Object.freeze({
        ok: false,
        error: 'invalid_time',
        message: 'Tick timestamp must be a finite non-negative number.',
        nowMs: currentNowMs,
      });
    }
    if (nowMs < currentNowMs) {
      return Object.freeze({
        ok: false,
        error: 'non_monotonic_time',
        message: 'Tick timestamp must be monotonic.',
        nowMs: currentNowMs,
      });
    }
    const deltaMs = nowMs - currentNowMs;
    currentNowMs = nowMs;
    tickCount += 1;
    revision += 1;
    notify();

    return Object.freeze({
      ok: true,
      nowMs: currentNowMs,
      deltaMs,
      tickCount,
    });
  }

  function getSnapshot() {
    return cachedSnapshot;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(listener) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap (${maxSubscribers}) exceeded`);
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset(resetOpts = {}) {
    const optsObj = isPlainObject(resetOpts) && !hasForbiddenOwnKey(resetOpts) ? resetOpts : {};
    if (Object.hasOwn(optsObj, 'initialNowMs')) {
      if (isFiniteNumber(optsObj.initialNowMs) && optsObj.initialNowMs >= 0) {
        currentNowMs = optsObj.initialNowMs;
      }
    } else {
      currentNowMs = initialNowMs;
    }
    tickCount = 0;
    combineCount = 0;
    nextSampleSeq = 1;
    nextTemplateSeq = 1;
    committedAtMs = null;
    slots = {
      physique: null,
      prowess: null,
      mental: null,
      psychological: null,
      aggression: null,
    };
    skillMods = defaultSkillMods();
    targetTemplate = defaultTargetTemplate();
    templates = [];
    lastComparison = null;
    revision += 1;
    recomputeDraft();
    notify();

    return cachedSnapshot;
  }

  return Object.freeze({
    loadSlotSample,
    clearSlotSample,
    setSkillMods,
    setTargetTemplate,
    combineDraft,
    saveTemplate,
    deleteTemplate,
    compareTemplates,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}
