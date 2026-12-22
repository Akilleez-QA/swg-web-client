// Live Expertise Tree, Roadmap & Profession Builder runtime wired directly to
// SWG parity codecs and pure UI mediator state models in lib/parity/.
//
// Pure, zero-host-path ESM using standard Uint8Array/DataView only, zero edits
// to existing modules or native/.

import { opcode, LoginError } from '../login.js';
import {
  ExpertiseRoadmapModel,
  SWG_ROADMAP_CONSTANTS,
} from './ui-mediators-space-custom.js';
import { CHARACTER_MESSAGE_NAMES } from './character-messages.js';
import { OBJECT_TAGS, mergeAutoDeltaSet } from './object-baselines.js';
import { CONTROLLER_WAVE5_CODES } from './controller-wave5.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';

const OBJ_CONTROLLER_OPCODE = opcode('ObjControllerMessage');
const BASELINES_OPCODE = opcode('BaselinesMessage');
const DELTAS_OPCODE = opcode('DeltasMessage');
const CHARACTER_MSG_SET = new Set(CHARACTER_MESSAGE_NAMES);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_.:-]{1,64}$/i;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const SWG_EXPERTISE_DEFAULTS = Object.freeze({
  maxSkillPoints: SWG_ROADMAP_CONSTANTS.defaultMaxExpertisePoints,
  numProfessions: SWG_ROADMAP_CONSTANTS.numProfessions,
  minLevel: 1,
  maxLevel: 90,
  maxRankCap: 10,
  maxNodes: 256,
  maxTrees: 32,
  maxSkills: 512,
  baseResetCost: 10_000,
  maxResetCost: 1_000_000,
});

function makeMilestonesForTrack(trackLabel, skillTemplate) {
  return Object.freeze([
    Object.freeze({ key: 'ms_lv10', title: `${trackLabel} Initiate`, level: 10, target: 10 }),
    Object.freeze({ key: 'ms_lv22', title: `${trackLabel} Apprentice`, level: 22, target: 22 }),
    Object.freeze({ key: 'ms_lv34', title: `${trackLabel} Specialist`, level: 34, target: 34 }),
    Object.freeze({ key: 'ms_lv46', title: `${trackLabel} Veteran`, level: 46, target: 46 }),
    Object.freeze({ key: 'ms_lv58', title: `${trackLabel} Tactician`, level: 58, target: 58 }),
    Object.freeze({ key: 'ms_lv70', title: `${trackLabel} Vanguard`, level: 70, target: 70 }),
    Object.freeze({ key: 'ms_lv80', title: `${trackLabel} Elite`, level: 80, target: 80 }),
    Object.freeze({ key: 'ms_lv90', title: `Master ${trackLabel} (${skillTemplate})`, level: 90, target: 90 }),
  ]);
}

export const SWG_PROFESSION_TRACKS = Object.freeze([
  Object.freeze({
    id: 'bounty_hunter',
    label: 'Bounty Hunter',
    skillTemplate: 'bounty_hunter_1a',
    trees: Object.freeze(['bh_combat', 'bh_investigation', 'combat_general']),
    milestones: makeMilestonesForTrack('Bounty Hunter', 'bounty_hunter_1a'),
  }),
  Object.freeze({
    id: 'commando',
    label: 'Commando',
    skillTemplate: 'commando_1a',
    trees: Object.freeze(['commando_heavy', 'combat_general']),
    milestones: makeMilestonesForTrack('Commando', 'commando_1a'),
  }),
  Object.freeze({
    id: 'entertainer',
    label: 'Entertainer',
    skillTemplate: 'entertainer_1a',
    trees: Object.freeze(['combat_general']),
    milestones: makeMilestonesForTrack('Entertainer', 'entertainer_1a'),
  }),
  Object.freeze({
    id: 'jedi',
    label: 'Jedi',
    skillTemplate: 'force_sensitive_1a',
    trees: Object.freeze(['jedi_path', 'combat_general']),
    milestones: makeMilestonesForTrack('Jedi', 'force_sensitive_1a'),
  }),
  Object.freeze({
    id: 'medic',
    label: 'Medic',
    skillTemplate: 'medic_1a',
    trees: Object.freeze(['medic_healing', 'combat_general']),
    milestones: makeMilestonesForTrack('Medic', 'medic_1a'),
  }),
  Object.freeze({
    id: 'officer',
    label: 'Officer',
    skillTemplate: 'officer_1a',
    trees: Object.freeze(['combat_general', 'commando_heavy']),
    milestones: makeMilestonesForTrack('Officer', 'officer_1a'),
  }),
  Object.freeze({
    id: 'smuggler',
    label: 'Smuggler',
    skillTemplate: 'smuggler_1a',
    trees: Object.freeze(['bh_combat', 'combat_general']),
    milestones: makeMilestonesForTrack('Smuggler', 'smuggler_1a'),
  }),
  Object.freeze({
    id: 'spy',
    label: 'Spy',
    skillTemplate: 'spy_1a',
    trees: Object.freeze(['bh_investigation', 'combat_general']),
    milestones: makeMilestonesForTrack('Spy', 'spy_1a'),
  }),
  Object.freeze({
    id: 'trader',
    label: 'Trader',
    skillTemplate: 'trader_0a',
    trees: Object.freeze(['trader_crafting', 'combat_general']),
    milestones: makeMilestonesForTrack('Trader', 'trader_0a'),
  }),
]);

export const SWG_DEFAULT_EXPERTISE_TREES = Object.freeze([
  Object.freeze({
    id: 'bh_combat',
    label: 'BH Assault',
    trackId: 'bounty_hunter',
    nodes: Object.freeze([
      Object.freeze({
        id: 'bh_precision_1',
        label: 'Lethal Aim',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ weapon_precision: 5, ranged_damage: 2 }),
      }),
      Object.freeze({
        id: 'bh_armor_break_1',
        label: 'Armor Piercing',
        tier: 1,
        maxRank: 3,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ strikethrough_chance: 3 }),
      }),
      Object.freeze({
        id: 'bh_carbine_focus',
        label: 'Carbine Mastery',
        tier: 2,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'bh_precision_1', minRank: 2 })]),
        skillMods: Object.freeze({ weapon_damage: 4, critical_chance: 2 }),
      }),
      Object.freeze({
        id: 'bh_ambush_tactics',
        label: 'Ambush Tactics',
        tier: 2,
        maxRank: 3,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'bh_armor_break_1', minRank: 2 })]),
        skillMods: Object.freeze({ strikethrough_value: 5, dodge: 2 }),
      }),
      Object.freeze({
        id: 'bh_mark_prey',
        label: 'Mark Prey',
        tier: 3,
        maxRank: 2,
        costPerRank: 2,
        prereqs: Object.freeze([
          Object.freeze({ nodeKey: 'bh_carbine_focus', minRank: 2 }),
          Object.freeze({ nodeKey: 'bh_ambush_tactics', minRank: 1 }),
        ]),
        skillMods: Object.freeze({ damage_bonus: 6, tracking_accuracy: 10 }),
      }),
      Object.freeze({
        id: 'bh_relentless',
        label: 'Relentless Pursuit',
        tier: 4,
        maxRank: 1,
        costPerRank: 2,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'bh_mark_prey', minRank: 2 })]),
        skillMods: Object.freeze({ movement_speed: 8, critical_damage: 10 }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'bh_investigation',
    label: 'BH Investigation',
    trackId: 'bounty_hunter',
    nodes: Object.freeze([
      Object.freeze({
        id: 'bh_tracking_1',
        label: 'Seeker Calibration',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ tracking_accuracy: 6, camouflage_detection: 4 }),
      }),
      Object.freeze({
        id: 'bh_snare_prep',
        label: 'Snare Preparedness',
        tier: 2,
        maxRank: 3,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'bh_tracking_1', minRank: 2 })]),
        skillMods: Object.freeze({ snare_duration: 1, trap_potency: 5 }),
      }),
      Object.freeze({
        id: 'bh_duelist_stance',
        label: 'Duelist Stance',
        tier: 3,
        maxRank: 2,
        costPerRank: 2,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'bh_snare_prep', minRank: 2 })]),
        skillMods: Object.freeze({ parry_chance: 4, constitution_modified: 15 }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'commando_heavy',
    label: 'Commando Heavy',
    trackId: 'commando',
    nodes: Object.freeze([
      Object.freeze({
        id: 'cmd_heavy_caliber',
        label: 'Heavy Caliber',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ heavy_weapon_damage: 5 }),
      }),
      Object.freeze({
        id: 'cmd_splash_radius',
        label: 'Blast Radius',
        tier: 2,
        maxRank: 3,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'cmd_heavy_caliber', minRank: 2 })]),
        skillMods: Object.freeze({ area_damage: 4, explosion_radius: 1 }),
      }),
      Object.freeze({
        id: 'cmd_devastation',
        label: 'Devastating Barrage',
        tier: 3,
        maxRank: 2,
        costPerRank: 2,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'cmd_splash_radius', minRank: 2 })]),
        skillMods: Object.freeze({ damage_bonus: 8, critical_chance: 3 }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'jedi_path',
    label: 'Jedi Path',
    trackId: 'jedi',
    nodes: Object.freeze([
      Object.freeze({
        id: 'jedi_focus_1',
        label: 'Force Focus',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ force_power: 10, block_chance: 2 }),
      }),
      Object.freeze({
        id: 'jedi_saber_ward',
        label: 'Saber Ward',
        tier: 2,
        maxRank: 3,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'jedi_focus_1', minRank: 2 })]),
        skillMods: Object.freeze({ block_chance: 4, deflection_bonus: 5 }),
      }),
      Object.freeze({
        id: 'jedi_mastery',
        label: 'Force Mastery',
        tier: 3,
        maxRank: 2,
        costPerRank: 2,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'jedi_saber_ward', minRank: 2 })]),
        skillMods: Object.freeze({ force_power: 25, critical_damage: 6 }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'medic_healing',
    label: 'Medic Diagnostics',
    trackId: 'medic',
    nodes: Object.freeze([
      Object.freeze({
        id: 'med_triage_1',
        label: 'Rapid Triage',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ healing_power: 8, action_cost_reduction: 2 }),
      }),
      Object.freeze({
        id: 'med_bacta_infusion',
        label: 'Bacta Infusion',
        tier: 2,
        maxRank: 3,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'med_triage_1', minRank: 2 })]),
        skillMods: Object.freeze({ healing_power: 12, critical_heal: 4 }),
      }),
      Object.freeze({
        id: 'med_revive_mastery',
        label: 'Emergency Resuscitation',
        tier: 3,
        maxRank: 2,
        costPerRank: 2,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'med_bacta_infusion', minRank: 2 })]),
        skillMods: Object.freeze({ revive_potency: 15, constitution_modified: 12 }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'trader_crafting',
    label: 'Trader Engineering',
    trackId: 'trader',
    nodes: Object.freeze([
      Object.freeze({
        id: 'trd_assembly_1',
        label: 'Assembly Precision',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ crafting_assembly: 5 }),
      }),
      Object.freeze({
        id: 'trd_experiment_1',
        label: 'Experimental Rigor',
        tier: 2,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'trd_assembly_1', minRank: 2 })]),
        skillMods: Object.freeze({ crafting_experimentation: 4 }),
      }),
      Object.freeze({
        id: 'trd_reverse_eng',
        label: 'Reverse Engineering',
        tier: 3,
        maxRank: 2,
        costPerRank: 2,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'trd_experiment_1', minRank: 2 })]),
        skillMods: Object.freeze({ reverse_engineering_bonus: 6, crafting_assembly: 5 }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'combat_general',
    label: 'General Combat',
    trackId: 'shared',
    nodes: Object.freeze([
      Object.freeze({
        id: 'gen_endurance',
        label: 'Combat Endurance',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ constitution_modified: 10 }),
      }),
      Object.freeze({
        id: 'gen_reflexes',
        label: 'Quick Reflexes',
        tier: 1,
        maxRank: 4,
        costPerRank: 1,
        prereqs: Object.freeze([]),
        skillMods: Object.freeze({ dodge: 2, initiative: 3 }),
      }),
      Object.freeze({
        id: 'gen_vitality',
        label: 'Battle Hardened',
        tier: 2,
        maxRank: 3,
        costPerRank: 1,
        prereqs: Object.freeze([Object.freeze({ nodeKey: 'gen_endurance', minRank: 2 })]),
        skillMods: Object.freeze({ health_bonus: 250, toughness: 3 }),
      }),
    ]),
  }),
]);

// --- Pure guards & helpers ---

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function sanitizeText(value, maxLength = 64) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function toFiniteInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NaN;
  return Math.trunc(value);
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function assertPacketBytes(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new LoginError('protocol');
  }
  try {
    if (bytes.buffer?.detached) throw new LoginError('protocol');
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } catch {
    throw new LoginError('protocol');
  }
}

export function getXpForLevel(level) {
  if (typeof level !== 'number' || !Number.isFinite(level)) return NaN;
  const lv = Math.max(SWG_EXPERTISE_DEFAULTS.minLevel, Math.min(SWG_EXPERTISE_DEFAULTS.maxLevel, Math.trunc(level)));
  if (lv <= 1) return 0;
  return Math.round(250 * Math.pow(lv - 1, 2.2));
}

export function getLevelFromXp(xp) {
  if (typeof xp !== 'number' || !Number.isFinite(xp) || xp <= 0) {
    return SWG_EXPERTISE_DEFAULTS.minLevel;
  }
  let level = SWG_EXPERTISE_DEFAULTS.minLevel;
  for (let lv = SWG_EXPERTISE_DEFAULTS.minLevel + 1; lv <= SWG_EXPERTISE_DEFAULTS.maxLevel; lv += 1) {
    if (xp >= getXpForLevel(lv)) level = lv;
    else break;
  }
  return level;
}

export function getRoadmapSkillPointsForLevel(level, maxSkillPoints = SWG_EXPERTISE_DEFAULTS.maxSkillPoints) {
  if (typeof level !== 'number' || !Number.isFinite(level)) return 0;
  const cap = typeof maxSkillPoints === 'number' && Number.isFinite(maxSkillPoints) && maxSkillPoints >= 0
    ? Math.trunc(maxSkillPoints)
    : SWG_EXPERTISE_DEFAULTS.maxSkillPoints;
  const lv = Math.max(SWG_EXPERTISE_DEFAULTS.minLevel, Math.min(SWG_EXPERTISE_DEFAULTS.maxLevel, Math.trunc(level)));
  if (lv < 10) return 0;
  const earned = Math.floor(((lv - 9) * cap) / (SWG_EXPERTISE_DEFAULTS.maxLevel - 9));
  return Math.max(0, Math.min(cap, earned));
}

function normalizeSkillMods(raw) {
  const mods = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return Object.freeze(mods);
  }
  for (const key of Object.keys(raw)) {
    if (!isSafeKey(key)) continue;
    const val = raw[key];
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    mods[key] = val;
  }
  return Object.freeze(mods);
}

function normalizePrereqs(raw) {
  if (!Array.isArray(raw)) return Object.freeze([]);
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const nodeKey = item.nodeKey ?? item.nodeId ?? item.id;
    if (!isSafeKey(nodeKey)) continue;
    const minRank = toFiniteInt(item.minRank ?? 1);
    if (!Number.isFinite(minRank)) continue;
    out.push(Object.freeze({
      nodeKey,
      minRank: Math.max(1, Math.min(SWG_EXPERTISE_DEFAULTS.maxRankCap, minRank)),
    }));
  }
  return Object.freeze(out);
}

function normalizeTreeCatalog(rawTrees) {
  const list = Array.isArray(rawTrees) && rawTrees.length > 0 ? rawTrees : SWG_DEFAULT_EXPERTISE_TREES;
  const treeMap = new Map();
  const nodeMap = new Map();

  for (const rawTree of list) {
    if (!rawTree || typeof rawTree !== 'object') continue;
    if (treeMap.size >= SWG_EXPERTISE_DEFAULTS.maxTrees) break;
    const treeId = rawTree.id ?? rawTree.treeId;
    if (!isSafeKey(treeId) || treeMap.has(treeId)) continue;
    const label = sanitizeText(rawTree.label ?? treeId, 48) || treeId;
    const trackId = isSafeKey(rawTree.trackId) ? rawTree.trackId : 'shared';
    const nodeIds = [];

    if (Array.isArray(rawTree.nodes)) {
      for (const rawNode of rawTree.nodes) {
        if (!rawNode || typeof rawNode !== 'object') continue;
        if (nodeMap.size >= SWG_EXPERTISE_DEFAULTS.maxNodes) break;
        const nodeId = rawNode.id ?? rawNode.nodeKey;
        if (!isSafeKey(nodeId) || nodeMap.has(nodeId)) continue;
        const maxRankRaw = toFiniteInt(rawNode.maxRank ?? 1);
        const costRaw = toFiniteInt(rawNode.costPerRank ?? 1);
        const tierRaw = toFiniteInt(rawNode.tier ?? 1);
        if (!Number.isFinite(maxRankRaw) || !Number.isFinite(costRaw) || !Number.isFinite(tierRaw)) continue;
        const nodeDef = Object.freeze({
          id: nodeId,
          label: sanitizeText(rawNode.label ?? nodeId, 48) || nodeId,
          treeId,
          tier: Math.max(1, Math.min(6, tierRaw)),
          maxRank: Math.max(1, Math.min(SWG_EXPERTISE_DEFAULTS.maxRankCap, maxRankRaw)),
          costPerRank: Math.max(1, Math.min(SWG_EXPERTISE_DEFAULTS.maxSkillPoints, costRaw)),
          prereqs: normalizePrereqs(rawNode.prereqs),
          skillMods: normalizeSkillMods(rawNode.skillMods),
        });
        nodeMap.set(nodeId, nodeDef);
        nodeIds.push(nodeId);
      }
    }

    treeMap.set(treeId, Object.freeze({
      id: treeId,
      label,
      trackId,
      nodeIds: Object.freeze(nodeIds),
    }));
  }

  return { treeMap, nodeMap };
}

function normalizeTrackCatalog(rawTracks) {
  const list = Array.isArray(rawTracks) && rawTracks.length > 0 ? rawTracks : SWG_PROFESSION_TRACKS;
  const trackMap = new Map();
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const id = raw.id ?? raw.trackId;
    if (!isSafeKey(id) || trackMap.has(id)) continue;
    const label = sanitizeText(raw.label ?? id, 48) || id;
    const skillTemplate = sanitizeText(raw.skillTemplate ?? `${id}_1a`, 48) || `${id}_1a`;
    const trees = Array.isArray(raw.trees)
      ? Object.freeze(raw.trees.filter((t) => isSafeKey(t)))
      : Object.freeze([]);
    const milestones = Array.isArray(raw.milestones) && raw.milestones.length > 0
      ? Object.freeze(
        raw.milestones
          .filter((m) => m && isSafeKey(m.key))
          .map((m) => {
            const level = Math.max(1, Math.min(SWG_EXPERTISE_DEFAULTS.maxLevel, toFiniteInt(m.level ?? m.target ?? 10) || 10));
            return Object.freeze({
              key: m.key,
              title: sanitizeText(m.title ?? m.key, 64) || m.key,
              level,
              target: Math.max(1, toFiniteInt(m.target ?? level) || level),
            });
          }),
      )
      : makeMilestonesForTrack(label, skillTemplate);

    trackMap.set(id, Object.freeze({
      id,
      label,
      skillTemplate,
      trees,
      milestones,
    }));
  }
  return trackMap;
}

function freezeArray(arr) {
  return Object.freeze(arr);
}

// ---------------------------------------------------------------------------
// createExpertiseBuilderRuntime(opts?)
// ---------------------------------------------------------------------------
export function createExpertiseBuilderRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxSkillPointsRaw = toFiniteInt(options.maxSkillPoints ?? SWG_EXPERTISE_DEFAULTS.maxSkillPoints);
  const maxSkillPoints = Number.isFinite(maxSkillPointsRaw)
    ? Math.max(0, Math.min(500, maxSkillPointsRaw))
    : SWG_EXPERTISE_DEFAULTS.maxSkillPoints;
  const baseResetCostRaw = toFiniteInt(options.baseResetCost ?? SWG_EXPERTISE_DEFAULTS.baseResetCost);
  const maxResetCostRaw = toFiniteInt(options.maxResetCost ?? SWG_EXPERTISE_DEFAULTS.maxResetCost);
  const baseResetCost = Number.isFinite(baseResetCostRaw) ? Math.max(0, baseResetCostRaw) : SWG_EXPERTISE_DEFAULTS.baseResetCost;
  const maxResetCost = Number.isFinite(maxResetCostRaw) ? Math.max(baseResetCost, maxResetCostRaw) : SWG_EXPERTISE_DEFAULTS.maxResetCost;
  const enforceLevelPoints = options.enforceLevelPoints === true;
  const autoRegisterUnknown = options.autoRegisterUnknown === true;

  const { treeMap, nodeMap } = normalizeTreeCatalog(options.trees);
  const trackMap = normalizeTrackCatalog(options.tracks);
  const allTreeIds = [...treeMap.keys()];
  const allTrackIds = [...trackMap.keys()];

  const initialTrackId = isSafeKey(options.initialTrackId) && trackMap.has(options.initialTrackId)
    ? options.initialTrackId
    : (allTrackIds[0] ?? 'bounty_hunter');
  const initialTreeId = isSafeKey(options.initialTreeId) && treeMap.has(options.initialTreeId)
    ? options.initialTreeId
    : (trackMap.get(initialTrackId)?.trees.find((id) => treeMap.has(id)) ?? allTreeIds[0] ?? '');
  const initialLevelRaw = toFiniteInt(options.initialLevel ?? SWG_EXPERTISE_DEFAULTS.maxLevel);
  const initialLevel = Number.isFinite(initialLevelRaw)
    ? Math.max(SWG_EXPERTISE_DEFAULTS.minLevel, Math.min(SWG_EXPERTISE_DEFAULTS.maxLevel, initialLevelRaw))
    : SWG_EXPERTISE_DEFAULTS.maxLevel;

  const subscribers = new Set();

  // Mutable internal state (never exposed directly)
  let roadmapModel = null;
  let ranks = new Map();
  let committedRanks = new Map();
  let customMilestones = new Map();
  let selectedTreeId = initialTreeId;
  let activeTrackId = initialTrackId;
  let plannedLevel = initialLevel;
  let currentXp = getXpForLevel(initialLevel);
  let dirty = false;
  let commitCount = 0;
  let revision = 0;
  let resetCount = 0;
  let lastAction = Object.freeze({ type: 'init', ok: true, code: 'ok', message: '' });

  let characterState = {
    skillTemplate: trackMap.get(initialTrackId)?.skillTemplate ?? '',
    skillTitle: '',
    workingSkill: '',
    skillsSet: null,
    skills: new Set(),
    level: initialLevel,
    sheet: null,
  };

  function getEffectiveCap() {
    const levelAllowance = getRoadmapSkillPointsForLevel(plannedLevel, maxSkillPoints);
    return enforceLevelPoints ? Math.min(maxSkillPoints, levelAllowance) : maxSkillPoints;
  }

  function rebuildRoadmapModel({ preserveResetCount = true } = {}) {
    const prevResets = preserveResetCount ? resetCount : 0;
    const model = new ExpertiseRoadmapModel({
      maxPoints: getEffectiveCap(),
      baseResetCost,
      maxResetCost,
    });
    for (const def of nodeMap.values()) {
      model.registerNode(def.id, {
        treeId: def.treeId,
        maxRank: def.maxRank,
        costPerRank: def.costPerRank,
        prereqs: def.prereqs,
      });
    }
    // Replay current ranks in topological passes so ExpertiseRoadmapModel tracks spent points accurately.
    const pending = new Map();
    for (const [id, r] of ranks) {
      if (r > 0 && nodeMap.has(id)) pending.set(id, r);
    }
    let progressed = true;
    while (pending.size > 0 && progressed) {
      progressed = false;
      for (const [id, targetRank] of [...pending.entries()]) {
        const applied = model.allocate(id);
        if (applied.ok) {
          progressed = true;
          const next = targetRank - 1;
          if (next <= 0) pending.delete(id);
          else pending.set(id, next);
        }
      }
    }
    resetCount = prevResets;
    roadmapModel = model;
    syncTrackMilestones();
  }

  function syncTrackMilestones() {
    const track = trackMap.get(activeTrackId);
    if (track) {
      for (const m of track.milestones) {
        const current = Math.min(m.target, plannedLevel);
        roadmapModel.upsertMilestone(m.key, {
          title: m.title,
          current,
          target: m.target,
          completed: plannedLevel >= m.level,
        });
      }
    }
    for (const [key, m] of customMilestones) {
      roadmapModel.upsertMilestone(key, m);
    }
  }

  function getSpentPoints() {
    let spent = 0;
    for (const [id, rank] of ranks) {
      const def = nodeMap.get(id);
      if (def && rank > 0) spent += rank * def.costPerRank;
    }
    return spent;
  }

  function getTreeSpentPoints(treeId) {
    const tree = treeMap.get(treeId);
    if (!tree) return 0;
    let spent = 0;
    for (const nodeId of tree.nodeIds) {
      const def = nodeMap.get(nodeId);
      const rank = ranks.get(nodeId) ?? 0;
      if (def && rank > 0) spent += rank * def.costPerRank;
    }
    return spent;
  }

  function getComputeResetCost() {
    if (baseResetCost === 0 || maxResetCost === 0) return 0;
    const exp = Math.min(resetCount, 62);
    const scaled = baseResetCost * Math.pow(2, exp);
    if (!Number.isFinite(scaled)) return maxResetCost;
    return Math.min(maxResetCost, scaled);
  }

  function getDependentsBlocking(nodeId, nextRank, ignoredTreeId = null) {
    const blockers = [];
    for (const other of nodeMap.values()) {
      if (ignoredTreeId && other.treeId === ignoredTreeId) continue;
      const otherRank = ranks.get(other.id) ?? 0;
      if (otherRank <= 0) continue;
      for (const p of other.prereqs) {
        if (p.nodeKey === nodeId && nextRank < p.minRank) {
          blockers.push(Object.freeze({
            nodeId: other.id,
            label: other.label,
            requiredRank: p.minRank,
          }));
        }
      }
    }
    return blockers;
  }

  function evaluateNodeStatus(def, hasCycle) {
    const rank = ranks.get(def.id) ?? 0;
    const spent = getSpentPoints();
    const cap = getEffectiveCap();
    const remaining = Math.max(0, cap - spent);
    const unmet = [];
    for (const p of def.prereqs) {
      const reqRank = ranks.get(p.nodeKey) ?? 0;
      const reqDef = nodeMap.get(p.nodeKey);
      if (!reqDef || reqRank < p.minRank) {
        unmet.push(Object.freeze({
          nodeKey: p.nodeKey,
          label: reqDef?.label ?? p.nodeKey,
          minRank: p.minRank,
          currentRank: reqRank,
        }));
      }
    }
    const prereqsMet = unmet.length === 0;
    const blockers = rank > 0 ? getDependentsBlocking(def.id, rank - 1) : [];
    const canAllocate = !hasCycle && rank < def.maxRank && prereqsMet && def.costPerRank <= remaining;
    const canDeallocate = rank > 0 && blockers.length === 0;
    return {
      rank,
      prereqsMet,
      unmet,
      blockers,
      canAllocate,
      canDeallocate,
    };
  }

  function buildSkillModsSnapshot() {
    const totals = Object.create(null);
    for (const [nodeId, rank] of ranks) {
      if (rank <= 0) continue;
      const def = nodeMap.get(nodeId);
      if (!def) continue;
      for (const key of Object.keys(def.skillMods)) {
        const perRank = def.skillMods[key];
        const nextVal = (totals[key] ?? 0) + perRank * rank;
        if (Number.isFinite(nextVal)) totals[key] = nextVal;
      }
    }
    const keys = Object.keys(totals).sort();
    const entries = freezeArray(keys.map((key) => Object.freeze({ key, value: totals[key] })));
    return Object.freeze({
      totals: Object.freeze(totals),
      entries,
    });
  }

  function buildExpertiseListFromRanks(rankMap) {
    const list = [];
    for (const def of nodeMap.values()) {
      const r = rankMap.get(def.id) ?? 0;
      for (let i = 1; i <= r; i += 1) {
        list.push(`${def.id}_r${i}`);
      }
    }
    return freezeArray(list);
  }

  function setLastAction(type, ok, code = 'ok', message = '') {
    lastAction = Object.freeze({
      type: sanitizeText(type, 48) || 'action',
      ok: Boolean(ok),
      code: sanitizeText(code, 32) || (ok ? 'ok' : 'error'),
      message: sanitizeText(message, 128),
    });
  }

  function getSnapshot() {
    const hasCycle = roadmapModel.hasCycle();
    const spent = getSpentPoints();
    const cap = getEffectiveCap();
    const levelAllowance = getRoadmapSkillPointsForLevel(plannedLevel, maxSkillPoints);
    const remaining = Math.max(0, cap - spent);
    const modelSummary = roadmapModel.getRoadmapSummary();

    const treeSnapshots = [];
    let activeTree = null;
    for (const tree of treeMap.values()) {
      const nodeSnapshots = tree.nodeIds.map((id) => {
        const def = nodeMap.get(id);
        const status = evaluateNodeStatus(def, hasCycle);
        const prereqs = freezeArray(def.prereqs.map((p) => {
          const reqDef = nodeMap.get(p.nodeKey);
          const currentRank = ranks.get(p.nodeKey) ?? 0;
          return Object.freeze({
            nodeKey: p.nodeKey,
            label: reqDef?.label ?? p.nodeKey,
            minRank: p.minRank,
            currentRank,
            met: currentRank >= p.minRank,
          });
        }));
        const modEntries = freezeArray(
          Object.keys(def.skillMods)
            .sort()
            .map((key) => Object.freeze({ key, value: def.skillMods[key] })),
        );
        return Object.freeze({
          id: def.id,
          label: def.label,
          treeId: def.treeId,
          tier: def.tier,
          rank: status.rank,
          maxRank: def.maxRank,
          costPerRank: def.costPerRank,
          prereqs,
          prereqsMet: status.prereqsMet,
          unmetPrereqs: freezeArray(status.unmet),
          blockedBy: freezeArray(status.blockers),
          canAllocate: status.canAllocate,
          canDeallocate: status.canDeallocate,
          skillMods: def.skillMods,
          skillModEntries: modEntries,
        });
      });
      const treeSnap = Object.freeze({
        id: tree.id,
        label: tree.label,
        trackId: tree.trackId,
        spentPoints: getTreeSpentPoints(tree.id),
        nodes: freezeArray(nodeSnapshots),
      });
      treeSnapshots.push(treeSnap);
      if (tree.id === selectedTreeId) activeTree = treeSnap;
    }

    const track = trackMap.get(activeTrackId) ?? null;
    const trackSnapshots = freezeArray(
      [...trackMap.values()].map((t) => Object.freeze({
        id: t.id,
        label: t.label,
        skillTemplate: t.skillTemplate,
        trees: t.trees,
      })),
    );

    const levelFloorXp = getXpForLevel(plannedLevel);
    const nextLevelXp = plannedLevel >= SWG_EXPERTISE_DEFAULTS.maxLevel
      ? levelFloorXp
      : getXpForLevel(plannedLevel + 1);
    const xpSpan = nextLevelXp - levelFloorXp;
    const progressRatio = plannedLevel >= SWG_EXPERTISE_DEFAULTS.maxLevel
      ? 1
      : xpSpan > 0
        ? Math.max(0, Math.min(1, (currentXp - levelFloorXp) / xpSpan))
        : 0;

    return Object.freeze({
      revision,
      selectedTreeId,
      activeTrackId,
      tracks: trackSnapshots,
      trees: freezeArray(treeSnapshots),
      activeTree,
      points: Object.freeze({
        spent,
        remaining,
        max: maxSkillPoints,
        levelAllowance,
        enforcedCap: cap,
        enforceLevelPoints,
        resetCost: getComputeResetCost(),
        resetCount,
      }),
      roadmap: Object.freeze({
        trackId: activeTrackId,
        trackLabel: track?.label ?? activeTrackId,
        skillTemplate: track?.skillTemplate ?? '',
        plannedLevel,
        minLevel: SWG_EXPERTISE_DEFAULTS.minLevel,
        maxLevel: SWG_EXPERTISE_DEFAULTS.maxLevel,
        currentXp,
        levelFloorXp,
        nextLevelXp,
        progressRatio,
        milestones: modelSummary.milestones,
        completedMilestones: modelSummary.completedMilestones,
        totalMilestones: modelSummary.totalMilestones,
        summary: modelSummary,
      }),
      skillMods: buildSkillModsSnapshot(),
      plan: Object.freeze({
        dirty,
        commitCount,
        addExpertisesList: buildExpertiseListFromRanks(ranks),
        committedExpertises: buildExpertiseListFromRanks(committedRanks),
        hasCycle,
      }),
      character: Object.freeze({
        skillTemplate: characterState.skillTemplate,
        skillTitle: characterState.skillTitle,
        workingSkill: characterState.workingSkill,
        skills: freezeArray([...characterState.skills].sort()),
        level: characterState.level,
        sheet: characterState.sheet ? Object.freeze({ ...characterState.sheet }) : null,
      }),
      lastAction,
    });
  }

  function emit() {
    revision += 1;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
    return snap;
  }

  const maxSubscribers = 64;

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function resolveTrackByIdOrTemplate(value) {
    if (typeof value !== 'string' || !value || isForbiddenKey(value)) return null;
    if (trackMap.has(value)) return trackMap.get(value);
    const lower = value.toLowerCase();
    for (const track of trackMap.values()) {
      if (track.skillTemplate.toLowerCase() === lower || lower.startsWith(`${track.id}_`) || track.label.toLowerCase() === lower) {
        return track;
      }
    }
    return null;
  }

  function selectTree(treeId) {
    if (isForbiddenKey(treeId) || !isSafeKey(treeId)) {
      setLastAction('selectTree', false, 'invalid_tree', 'Invalid tree identifier.');
      return fail('invalid_tree', 'Invalid tree identifier.');
    }
    if (!treeMap.has(treeId)) {
      setLastAction('selectTree', false, 'unknown_tree', 'Expertise tree not found.');
      return fail('unknown_tree', 'Expertise tree not found.');
    }
    selectedTreeId = treeId;
    setLastAction('selectTree', true, 'ok', treeId);
    emit();
    return Object.freeze({ ok: true, selectedTreeId });
  }

  function allocateRankInternal(nodeId) {
    if (isForbiddenKey(nodeId) || !isSafeKey(nodeId)) {
      return fail('invalid_node', 'Invalid expertise node identifier.');
    }
    const def = nodeMap.get(nodeId);
    if (!def) {
      return fail('unknown_node', 'Expertise node not found.');
    }
    if (roadmapModel.hasCycle()) {
      return fail('invalid_dag', 'Expertise prerequisite graph contains a cycle.');
    }
    const currentRank = ranks.get(nodeId) ?? 0;
    if (currentRank >= def.maxRank) {
      return fail('max_rank', 'Node is already at maximum rank.');
    }
    for (const p of def.prereqs) {
      const reqDef = nodeMap.get(p.nodeKey);
      const reqRank = ranks.get(p.nodeKey) ?? 0;
      if (!reqDef || reqRank < p.minRank) {
        return fail('prereq_unmet', `Requires ${p.nodeKey} rank ${p.minRank}.`);
      }
    }
    const cap = getEffectiveCap();
    const spent = getSpentPoints();
    if (def.costPerRank > cap - spent) {
      return fail('insufficient_points', 'Not enough expertise points remaining.');
    }

    const res = roadmapModel.allocate(nodeId);
    if (!res.ok) {
      return fail(res.code, res.error);
    }
    const nextRank = currentRank + 1;
    ranks.set(nodeId, nextRank);
    dirty = true;
    const nextSpent = spent + def.costPerRank;
    return Object.freeze({
      ok: true,
      nodeId,
      treeId: def.treeId,
      rank: nextRank,
      maxRank: def.maxRank,
      spentPoints: nextSpent,
      remainingPoints: Math.max(0, cap - nextSpent),
    });
  }

  function allocateRank(nodeId) {
    const res = allocateRankInternal(nodeId);
    setLastAction('allocateRank', res.ok, res.ok ? 'ok' : res.code, res.ok ? `${nodeId} -> ${res.rank}` : res.error);
    if (res.ok) emit();
    return res;
  }

  function deallocateRank(nodeId) {
    if (isForbiddenKey(nodeId) || !isSafeKey(nodeId)) {
      const res = fail('invalid_node', 'Invalid expertise node identifier.');
      setLastAction('deallocateRank', false, res.code, res.error);
      return res;
    }
    const def = nodeMap.get(nodeId);
    if (!def) {
      const res = fail('unknown_node', 'Expertise node not found.');
      setLastAction('deallocateRank', false, res.code, res.error);
      return res;
    }
    const currentRank = ranks.get(nodeId) ?? 0;
    if (currentRank <= 0) {
      const res = fail('min_rank', 'Node has no allocated ranks.');
      setLastAction('deallocateRank', false, res.code, res.error);
      return res;
    }
    const blockers = getDependentsBlocking(nodeId, currentRank - 1);
    if (blockers.length > 0) {
      const res = fail('dependent_allocated', `Required by ${blockers[0].nodeId} (rank ${blockers[0].requiredRank}).`);
      setLastAction('deallocateRank', false, res.code, res.error);
      return res;
    }

    const nextRank = currentRank - 1;
    if (nextRank === 0) ranks.delete(nodeId);
    else ranks.set(nodeId, nextRank);
    dirty = true;
    rebuildRoadmapModel({ preserveResetCount: true });
    const spent = getSpentPoints();
    const cap = getEffectiveCap();
    const res = Object.freeze({
      ok: true,
      nodeId,
      treeId: def.treeId,
      rank: nextRank,
      maxRank: def.maxRank,
      spentPoints: spent,
      remainingPoints: Math.max(0, cap - spent),
    });
    setLastAction('deallocateRank', true, 'ok', `${nodeId} -> ${nextRank}`);
    emit();
    return res;
  }

  function setRoadmapTrack(trackId) {
    const track = resolveTrackByIdOrTemplate(trackId);
    if (!track) {
      const res = fail('unknown_track', 'Unknown profession roadmap track.');
      setLastAction('setRoadmapTrack', false, res.code, res.error);
      return res;
    }
    activeTrackId = track.id;
    characterState.skillTemplate = track.skillTemplate;
    if (track.trees.length > 0 && !track.trees.includes(selectedTreeId)) {
      const firstValid = track.trees.find((id) => treeMap.has(id));
      if (firstValid) selectedTreeId = firstValid;
    }
    rebuildRoadmapModel({ preserveResetCount: true });
    setLastAction('setRoadmapTrack', true, 'ok', track.label);
    emit();
    return Object.freeze({
      ok: true,
      trackId: track.id,
      label: track.label,
      skillTemplate: track.skillTemplate,
      selectedTreeId,
    });
  }

  function setPlannedLevel(level) {
    if (typeof level !== 'number' || !Number.isFinite(level)) {
      const res = fail('invalid_level', 'Level must be a finite number.');
      setLastAction('setPlannedLevel', false, res.code, res.error);
      return res;
    }
    const clamped = Math.max(
      SWG_EXPERTISE_DEFAULTS.minLevel,
      Math.min(SWG_EXPERTISE_DEFAULTS.maxLevel, Math.trunc(level)),
    );
    plannedLevel = clamped;
    currentXp = getXpForLevel(clamped);
    characterState.level = clamped;
    rebuildRoadmapModel({ preserveResetCount: true });
    const levelAllowance = getRoadmapSkillPointsForLevel(clamped, maxSkillPoints);
    const res = Object.freeze({
      ok: true,
      plannedLevel: clamped,
      currentXp,
      nextLevelXp: clamped >= SWG_EXPERTISE_DEFAULTS.maxLevel ? currentXp : getXpForLevel(clamped + 1),
      levelAllowance,
    });
    setLastAction('setPlannedLevel', true, 'ok', `Level ${clamped}`);
    emit();
    return res;
  }

  function commitPlan() {
    if (roadmapModel.hasCycle()) {
      const res = fail('invalid_dag', 'Cannot commit expertise plan containing a cycle.');
      setLastAction('commitPlan', false, res.code, res.error);
      return res;
    }
    committedRanks = new Map(ranks);
    commitCount += 1;
    dirty = false;
    const spent = getSpentPoints();
    const cap = getEffectiveCap();
    const addExpertisesList = buildExpertiseListFromRanks(committedRanks);
    const modSnap = buildSkillModsSnapshot();
    setLastAction('commitPlan', true, 'ok', `Committed ${addExpertisesList.length} ranks`);
    emit();
    return Object.freeze({
      ok: true,
      commitCount,
      addExpertisesList,
      spentPoints: spent,
      remainingPoints: Math.max(0, cap - spent),
      trackId: activeTrackId,
      plannedLevel,
      skillMods: modSnap,
    });
  }

  function resetTree(treeId) {
    if (treeId === undefined || treeId === null || treeId === 'all') {
      const clearedPoints = getSpentPoints();
      ranks = new Map();
      resetCount += 1;
      roadmapModel.resetTree();
      syncTrackMilestones();
      if (clearedPoints > 0) dirty = true;
      setLastAction('resetTree', true, 'ok', 'All trees reset');
      emit();
      return Object.freeze({
        ok: true,
        treeId: 'all',
        clearedPoints,
        spentPoints: 0,
        remainingPoints: getEffectiveCap(),
        resetCost: getComputeResetCost(),
      });
    }

    if (isForbiddenKey(treeId) || !isSafeKey(treeId) || !treeMap.has(treeId)) {
      const res = fail('unknown_tree', 'Expertise tree not found.');
      setLastAction('resetTree', false, res.code, res.error);
      return res;
    }

    const tree = treeMap.get(treeId);
    for (const nodeId of tree.nodeIds) {
      if ((ranks.get(nodeId) ?? 0) <= 0) continue;
      const blockers = getDependentsBlocking(nodeId, 0, treeId);
      if (blockers.length > 0) {
        const res = fail('dependent_allocated', `Cannot reset ${treeId}: ${nodeId} required by ${blockers[0].nodeId}.`);
        setLastAction('resetTree', false, res.code, res.error);
        return res;
      }
    }

    const clearedPoints = getTreeSpentPoints(treeId);
    for (const nodeId of tree.nodeIds) {
      ranks.delete(nodeId);
    }
    if (clearedPoints > 0) {
      resetCount += 1;
      dirty = true;
    }
    rebuildRoadmapModel({ preserveResetCount: true });
    const spent = getSpentPoints();
    const cap = getEffectiveCap();
    setLastAction('resetTree', true, 'ok', `Reset ${tree.label}`);
    emit();
    return Object.freeze({
      ok: true,
      treeId,
      clearedPoints,
      spentPoints: spent,
      remainingPoints: Math.max(0, cap - spent),
      resetCost: getComputeResetCost(),
    });
  }

  function resolveNodeIdFromExpertiseToken(token) {
    if (typeof token !== 'string' || !token) return null;
    if (isForbiddenKey(token)) return null;
    if (nodeMap.has(token)) return token;
    const stripped = token.replace(/_r\d+$/i, '');
    if (isSafeKey(stripped) && nodeMap.has(stripped)) return stripped;
    return null;
  }

  function applyExpertiseRequest(msg) {
    if (msg.clearAllExpertisesFirst === true) {
      ranks = new Map();
      roadmapModel.resetTree();
      syncTrackMilestones();
      dirty = true;
    }
    const rejected = [];
    const applied = [];
    if (Array.isArray(msg.addExpertisesList)) {
      for (const rawToken of msg.addExpertisesList) {
        if (typeof rawToken !== 'string' || isForbiddenKey(rawToken) || !isSafeKey(rawToken)) {
          rejected.push(Object.freeze({ token: String(rawToken ?? ''), code: 'invalid_node' }));
          continue;
        }
        let nodeId = resolveNodeIdFromExpertiseToken(rawToken);
        if (!nodeId && autoRegisterUnknown) {
          const newDef = Object.freeze({
            id: rawToken,
            label: rawToken,
            treeId: selectedTreeId,
            tier: 1,
            maxRank: 1,
            costPerRank: 1,
            prereqs: Object.freeze([]),
            skillMods: Object.freeze(Object.create(null)),
          });
          if (nodeMap.size < SWG_EXPERTISE_DEFAULTS.maxNodes && treeMap.has(selectedTreeId)) {
            nodeMap.set(rawToken, newDef);
            const curTree = treeMap.get(selectedTreeId);
            treeMap.set(selectedTreeId, Object.freeze({
              ...curTree,
              nodeIds: freezeArray([...curTree.nodeIds, rawToken]),
            }));
            roadmapModel.registerNode(rawToken, { treeId: selectedTreeId, maxRank: 1, costPerRank: 1 });
            nodeId = rawToken;
          }
        }
        if (!nodeId) {
          rejected.push(Object.freeze({ token: rawToken, code: 'unknown_node' }));
          continue;
        }
        const res = allocateRankInternal(nodeId);
        if (res.ok) applied.push(nodeId);
        else rejected.push(Object.freeze({ token: rawToken, code: res.code }));
      }
    }
    setLastAction('ExpertiseRequestMessage', true, rejected.length > 0 ? 'partial' : 'ok', `applied=${applied.length} rejected=${rejected.length}`);
    emit();
    return Object.freeze({
      ok: true,
      applied: true,
      type: 'ExpertiseRequestMessage',
      added: freezeArray(applied),
      rejected: freezeArray(rejected),
    });
  }

  function applyObjectMessage(msg) {
    if (!msg.fields || typeof msg.fields !== 'object') {
      return Object.freeze({ ok: true, applied: false, type: msg.type });
    }
    let changed = false;

    if (msg.wireTag === OBJECT_TAGS.PLAY || msg.tagName === 'PLAY') {
      if (Object.hasOwn(msg.fields, 'skillTemplate') && typeof msg.fields.skillTemplate === 'string') {
        const tpl = sanitizeText(msg.fields.skillTemplate, 64);
        characterState.skillTemplate = tpl;
        const matched = resolveTrackByIdOrTemplate(tpl);
        if (matched) {
          activeTrackId = matched.id;
          if (matched.trees.length > 0 && !matched.trees.includes(selectedTreeId)) {
            const first = matched.trees.find((id) => treeMap.has(id));
            if (first) selectedTreeId = first;
          }
          rebuildRoadmapModel({ preserveResetCount: true });
        }
        changed = true;
      }
      if (Object.hasOwn(msg.fields, 'skillTitle') && typeof msg.fields.skillTitle === 'string') {
        characterState.skillTitle = sanitizeText(msg.fields.skillTitle, 64);
        changed = true;
      }
    }

    if (msg.wireTag === OBJECT_TAGS.CREO || msg.tagName === 'CREO') {
      if (Object.hasOwn(msg.fields, 'skills') && msg.fields.skills && typeof msg.fields.skills === 'object') {
        const update = msg.fields.skills;
        if (update.kind === 'set') {
          const merged = mergeAutoDeltaSet(characterState.skillsSet, update, { maxCount: SWG_EXPERTISE_DEFAULTS.maxSkills });
          if (!merged.stale) {
            characterState.skillsSet = merged;
            characterState.skills = new Set(
              [...merged.set].filter((s) => typeof s === 'string' && !isForbiddenKey(s)).map((s) => sanitizeText(s, 64)).filter(Boolean),
            );
            changed = true;
          }
        }
      }
      if (Object.hasOwn(msg.fields, 'level') && typeof msg.fields.level === 'number' && Number.isFinite(msg.fields.level)) {
        const lv = Math.max(SWG_EXPERTISE_DEFAULTS.minLevel, Math.min(SWG_EXPERTISE_DEFAULTS.maxLevel, Math.trunc(msg.fields.level)));
        characterState.level = lv;
        plannedLevel = lv;
        currentXp = getXpForLevel(lv);
        rebuildRoadmapModel({ preserveResetCount: true });
        changed = true;
      }
    }

    if (changed) {
      setLastAction(msg.type, true, 'ok', msg.tagName ?? msg.wireTag ?? 'object');
      emit();
    }
    return Object.freeze({ ok: true, applied: changed, type: msg.type });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return fail('invalid_message', 'Message must be a non-null plain object.');
    }
    const type = msg.type;
    if (typeof type !== 'string' || !type || isForbiddenKey(type)) {
      return fail('invalid_message', 'Message type is missing or invalid.');
    }

    if (type === 'ExpertiseRequestMessage') {
      return applyExpertiseRequest(msg);
    }

    if (type === 'BaselinesMessage' || type === 'DeltasMessage') {
      return applyObjectMessage(msg);
    }

    if (type === 'CM_setProfessionTemplate') {
      const raw = typeof msg.text === 'string'
        ? msg.text
        : (typeof msg.value === 'string'
          ? msg.value
          : (typeof msg.professionTemplate === 'string' ? msg.professionTemplate : ''));
      const tpl = sanitizeText(raw, 64);
      characterState.skillTemplate = tpl;
      const matched = resolveTrackByIdOrTemplate(tpl);
      if (matched) {
        activeTrackId = matched.id;
        if (matched.trees.length > 0 && !matched.trees.includes(selectedTreeId)) {
          const first = matched.trees.find((id) => treeMap.has(id));
          if (first) selectedTreeId = first;
        }
        rebuildRoadmapModel({ preserveResetCount: true });
      }
      setLastAction(type, true, 'ok', tpl);
      emit();
      return Object.freeze({ ok: true, applied: true, type });
    }

    if (type === 'CM_setCurrentWorkingSkill') {
      const raw = typeof msg.text === 'string'
        ? msg.text
        : (typeof msg.value === 'string'
          ? msg.value
          : (typeof msg.skill === 'string' ? msg.skill : ''));
      const skill = sanitizeText(raw, 64);
      characterState.workingSkill = skill;
      setLastAction(type, true, 'ok', skill);
      emit();
      return Object.freeze({ ok: true, applied: true, type });
    }

    if (type === 'CM_grantExperiencePoints' || type === 'ExperienceUpdate') {
      const amount = msg.amount ?? msg.xp ?? msg.delta;
      if (typeof amount !== 'number' || !Number.isFinite(amount)) {
        return fail('invalid_xp', 'Experience amount must be a finite number.');
      }
      const nextXp = msg.delta !== undefined
        ? Math.max(0, currentXp + Math.trunc(amount))
        : Math.max(0, Math.trunc(amount));
      currentXp = nextXp;
      const derived = getLevelFromXp(currentXp);
      if (derived !== plannedLevel) {
        plannedLevel = derived;
        characterState.level = derived;
        rebuildRoadmapModel({ preserveResetCount: true });
      }
      setLastAction(type, true, 'ok', `XP ${currentXp} (Lv ${plannedLevel})`);
      emit();
      return Object.freeze({ ok: true, applied: true, type, currentXp, plannedLevel });
    }

    if (type === 'CM_grantSkill' || type === 'SkillGranted') {
      const rawName = msg.skillName ?? msg.skill ?? msg.value;
      if (typeof rawName !== 'string' || !rawName || isForbiddenKey(rawName)) {
        return fail('invalid_skill', 'Skill name is invalid.');
      }
      const skill = sanitizeText(rawName, 64);
      if (skill && (characterState.skills.has(skill) || characterState.skills.size < SWG_EXPERTISE_DEFAULTS.maxSkills)) {
        characterState.skills.add(skill);
      }
      setLastAction(type, true, 'ok', skill);
      emit();
      return Object.freeze({ ok: true, applied: true, type, skill });
    }

    if (type === 'RoadmapMilestone') {
      const key = msg.key;
      if (!isSafeKey(key)) return fail('invalid_milestone', 'Invalid milestone key.');
      const targetRaw = msg.target ?? 1;
      const currentRaw = msg.current ?? 0;
      if (typeof targetRaw !== 'number' || !Number.isFinite(targetRaw) || typeof currentRaw !== 'number' || !Number.isFinite(currentRaw)) {
        return fail('invalid_milestone', 'Milestone values must be finite numbers.');
      }
      const entry = {
        key,
        title: sanitizeText(msg.title ?? key, 64) || key,
        current: Math.max(0, currentRaw),
        target: Math.max(1, targetRaw),
        completed: Boolean(msg.completed) || currentRaw >= targetRaw,
      };
      customMilestones.set(key, entry);
      roadmapModel.upsertMilestone(key, entry);
      setLastAction(type, true, 'ok', entry.title);
      emit();
      return Object.freeze({ ok: true, applied: true, type });
    }

    if (type === 'ProfessionSelect') {
      const res = setRoadmapTrack(msg.trackId ?? msg.profession ?? msg.skillTemplate);
      return Object.freeze({ ...res, applied: res.ok, type });
    }

    if (CHARACTER_MSG_SET.has(type)) {
      if (type === 'CharacterSheetResponseMessage') {
        characterState.sheet = {
          bornDate: typeof msg.bornDate === 'number' && Number.isFinite(msg.bornDate) ? Math.trunc(msg.bornDate) : 0,
          played: typeof msg.played === 'number' && Number.isFinite(msg.played) ? Math.trunc(msg.played) : 0,
          citizensOf: sanitizeText(msg.citizensOf ?? '', 64),
          spouseName: sanitizeText(msg.spouseName ?? '', 64),
          lotsUsed: typeof msg.lotsUsed === 'number' && Number.isFinite(msg.lotsUsed) ? Math.trunc(msg.lotsUsed) : 0,
        };
        setLastAction(type, true, 'ok', 'Character sheet updated');
        emit();
        return Object.freeze({ ok: true, applied: true, type });
      }
      return Object.freeze({ ok: true, applied: false, type });
    }

    return Object.freeze({ ok: true, applied: false, type });
  }

  function applyPacket(bytes) {
    const viewBytes = assertPacketBytes(bytes);
    if (viewBytes.byteLength < 6) throw new LoginError('protocol');
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);

    if (cmd === OBJ_CONTROLLER_OPCODE) {
      if (viewBytes.byteLength < 26 || memberCount !== 5) {
        throw new LoginError('protocol');
      }
      const controllerId = dv.getUint32(10, true);
      if (
        controllerId !== CONTROLLER_WAVE5_CODES.CM_setProfessionTemplate &&
        controllerId !== CONTROLLER_WAVE5_CODES.CM_setCurrentWorkingSkill
      ) {
        return Object.freeze({ ok: true, applied: false, type: null, message: null });
      }
      const parsed = parseParityControllerPayload(controllerId, viewBytes.subarray(26));
      if (!parsed) return Object.freeze({ ok: true, applied: false, type: null, message: null });
      const result = applyMessage(parsed);
      return Object.freeze({ ...result, message: parsed });
    }

    if (cmd === BASELINES_OPCODE || cmd === DELTAS_OPCODE) {
      const parsed = parseParityObjectMessage(viewBytes);
      if (!parsed) return Object.freeze({ ok: true, applied: false, type: null, message: null });
      const result = applyMessage(parsed);
      return Object.freeze({ ...result, message: parsed });
    }

    const parsed = parseParityMessage(viewBytes);
    if (!parsed) return Object.freeze({ ok: true, applied: false, type: null, message: null });
    const result = applyMessage(parsed);
    return Object.freeze({ ...result, message: parsed });
  }

  function reset() {
    ranks = new Map();
    committedRanks = new Map();
    customMilestones = new Map();
    selectedTreeId = initialTreeId;
    activeTrackId = initialTrackId;
    plannedLevel = initialLevel;
    currentXp = getXpForLevel(initialLevel);
    dirty = false;
    commitCount = 0;
    resetCount = 0;
    characterState = {
      skillTemplate: trackMap.get(initialTrackId)?.skillTemplate ?? '',
      skillTitle: '',
      workingSkill: '',
      skillsSet: null,
      skills: new Set(),
      level: initialLevel,
      sheet: null,
    };
    rebuildRoadmapModel({ preserveResetCount: false });
    setLastAction('reset', true, 'ok', 'Runtime reset');
    return emit();
  }

  rebuildRoadmapModel({ preserveResetCount: false });

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectTree,
    allocateRank,
    deallocateRank,
    setRoadmapTrack,
    setPlannedLevel,
    commitPlan,
    resetTree,
    getSnapshot,
    subscribe,
    reset,
  });
}
