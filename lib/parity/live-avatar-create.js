// Live Avatar Creation & Deletion runtime wired directly to SWG parity wire
// codecs in lib/parity/.
//
// Zero edits to existing modules, zero native/ dependencies, deterministic.

import { opcode, LoginError } from '../login.js';
import {
  CharacterStateStore,
  DELETE_CHARACTER_RESULT,
  parseCharacterMessage,
} from './character-messages.js';
import {
  CHARACTER_TYPE,
  parseLoginCentralMessage,
} from './login-central-messages.js';
import {
  encodeClientCreateCharacter,
  encodeDeleteCharacterMessage,
  parseClientCreateCharacter,
  parseDeleteCharacterMessage,
} from './client-request-messages.js';
import { parseParityMessage } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_VAR_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_./:-]{0,63}$/;
const NAME_CHARS_RE = /^[A-Za-z][A-Za-z' -]*$/;
const DOUBLE_SEP_RE = /[' -]{2,}/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const INT64_STR_RE = /^-?\d{1,20}$/;
const MIN_INT64 = -(1n << 63n);
const MAX_INT64 = (1n << 63n) - 1n;
const MAX_UINT32 = 0xffffffff;

const RESERVED_NAMES = new Set([
  'admin',
  'administrator',
  'csr',
  'dev',
  'developer',
  'gm',
  'moderator',
  'staff',
  'support',
  'system',
]);

function makeAppearanceVars() {
  return Object.freeze([
    Object.freeze({ key: 'index_color_skin', label: 'Skin Color', min: 0, max: 63, step: 1, defaultValue: 0 }),
    Object.freeze({ key: 'index_color_hair', label: 'Hair Color', min: 0, max: 63, step: 1, defaultValue: 0 }),
    Object.freeze({ key: 'index_color_eye', label: 'Eye Color', min: 0, max: 31, step: 1, defaultValue: 0 }),
    Object.freeze({ key: 'blend_jaw', label: 'Jaw', min: 0, max: 1, step: 0.05, defaultValue: 0.5 }),
    Object.freeze({ key: 'blend_nose', label: 'Nose', min: 0, max: 1, step: 0.05, defaultValue: 0.5 }),
    Object.freeze({ key: 'blend_eyes', label: 'Eyes', min: 0, max: 1, step: 0.05, defaultValue: 0.5 }),
    Object.freeze({ key: 'blend_build', label: 'Build', min: 0, max: 1, step: 0.05, defaultValue: 0.5 }),
  ]);
}

const DEFAULT_APPEARANCE_VARS = makeAppearanceVars();

function defineSpecies(id, label, opts = {}) {
  const templateMale = `object/creature/player/shared_${id}_male.iff`;
  const templateFemale = `object/creature/player/shared_${id}_female.iff`;
  return Object.freeze({
    id,
    label,
    templateMale,
    templateFemale,
    defaultTemplate: templateMale,
    defaultHairTemplate: opts.defaultHairTemplate ?? '',
    scaleMin: opts.scaleMin ?? 0.8,
    scaleMax: opts.scaleMax ?? 1.2,
    defaultScale: opts.defaultScale ?? 1.0,
    allowsSurname: opts.allowsSurname !== false,
    appearanceVars: opts.appearanceVars ?? DEFAULT_APPEARANCE_VARS,
  });
}

export const PLAYABLE_SPECIES = Object.freeze([
  defineSpecies('bothan', 'Bothan', { scaleMin: 0.8, scaleMax: 1.1 }),
  defineSpecies('human', 'Human', { scaleMin: 0.8, scaleMax: 1.2 }),
  defineSpecies('ithorian', 'Ithorian', { scaleMin: 0.85, scaleMax: 1.15 }),
  defineSpecies('moncal', 'Mon Calamari', { scaleMin: 0.85, scaleMax: 1.15 }),
  defineSpecies('rodian', 'Rodian', { scaleMin: 0.8, scaleMax: 1.15 }),
  defineSpecies('sullustan', 'Sullustan', { scaleMin: 0.8, scaleMax: 1.05 }),
  defineSpecies('trandoshan', 'Trandoshan', { scaleMin: 0.85, scaleMax: 1.2 }),
  defineSpecies('twilek', "Twi'lek", { scaleMin: 0.8, scaleMax: 1.15 }),
  defineSpecies('wookiee', 'Wookiee', { scaleMin: 0.9, scaleMax: 1.15, allowsSurname: false }),
  defineSpecies('zabrak', 'Zabrak', { scaleMin: 0.8, scaleMax: 1.2 }),
]);

export const STARTER_PROFESSIONS = Object.freeze([
  Object.freeze({
    id: 'bounty_hunter',
    label: 'Bounty Hunter',
    skillTemplate: 'bounty_hunter_1a',
    workingSkill: 'bounty_hunter_1a',
    startingLocation: 'tatooine:mos_eisley',
    description: 'Track high-value targets and eliminate bounties with heavy ordnance.',
  }),
  Object.freeze({
    id: 'commando',
    label: 'Commando',
    skillTemplate: 'commando_1a',
    workingSkill: 'commando_1a',
    startingLocation: 'corellia:coronet',
    description: 'Heavy weapons specialist built for sustained firepower and area control.',
  }),
  Object.freeze({
    id: 'entertainer',
    label: 'Entertainer',
    skillTemplate: 'entertainer_1a',
    workingSkill: 'entertainer_1a',
    startingLocation: 'naboo:theed',
    description: 'Perform music and dance in cantinas to grant inspiration buffs and customize appearances.',
  }),
  Object.freeze({
    id: 'jedi',
    label: 'Jedi',
    skillTemplate: 'force_sensitive_1a',
    workingSkill: 'force_sensitive_1a',
    startingLocation: 'tatooine:mos_eisley',
    description: 'Wield lightsabers and channel the Force in close-quarters combat.',
  }),
  Object.freeze({
    id: 'medic',
    label: 'Medic',
    skillTemplate: 'medic_1a',
    workingSkill: 'medic_1a',
    startingLocation: 'naboo:theed',
    description: 'Restore health and action, cure combat ailments, and support allies in battle.',
  }),
  Object.freeze({
    id: 'officer',
    label: 'Officer',
    skillTemplate: 'officer_1a',
    workingSkill: 'officer_1a',
    startingLocation: 'corellia:coronet',
    description: 'Lead squads with tactical orders, group buffs, and orbital fire support.',
  }),
  Object.freeze({
    id: 'smuggler',
    label: 'Smuggler',
    skillTemplate: 'smuggler_1a',
    workingSkill: 'smuggler_1a',
    startingLocation: 'tatooine:mos_eisley',
    description: 'Combine fast-draw combat, underworld contacts, and precision item slicing.',
  }),
  Object.freeze({
    id: 'spy',
    label: 'Spy',
    skillTemplate: 'spy_1a',
    workingSkill: 'spy_1a',
    startingLocation: 'corellia:coronet',
    description: 'Strike from stealth with infiltration tools, poisons, and covert tactics.',
  }),
  Object.freeze({
    id: 'trader',
    label: 'Trader',
    skillTemplate: 'trader_0a',
    workingSkill: 'trader_0a',
    startingLocation: 'naboo:theed',
    description: 'Survey resources, craft gear and structures, and run galactic commerce.',
  }),
]);

const SPECIES_BY_ID = new Map();
const SPECIES_BY_TEMPLATE_CRC = new Map();
for (const sp of PLAYABLE_SPECIES) {
  SPECIES_BY_ID.set(sp.id, sp);
  SPECIES_BY_TEMPLATE_CRC.set(opcode(sp.templateMale), sp);
  SPECIES_BY_TEMPLATE_CRC.set(opcode(sp.templateFemale), sp);
  SPECIES_BY_TEMPLATE_CRC.set(opcode(`object/creature/player/${sp.id}_male.iff`), sp);
  SPECIES_BY_TEMPLATE_CRC.set(opcode(`object/creature/player/${sp.id}_female.iff`), sp);
}

const PROFESSION_BY_ID = new Map();
for (const prof of STARTER_PROFESSIONS) {
  PROFESSION_BY_ID.set(prof.id, prof);
}

const CHARACTER_TYPE_NAMES = Object.freeze({
  [CHARACTER_TYPE.CT_normal]: 'Normal',
  [CHARACTER_TYPE.CT_jedi]: 'Jedi',
  [CHARACTER_TYPE.CT_spectral]: 'Spectral',
});

function toBuffer(bytes) {
  if (bytes instanceof Uint8Array) {
    try {
      const backing = bytes.buffer;
      if (backing?.detached) throw new LoginError('protocol');
      return bytes;
    } catch {
      throw new LoginError('protocol');
    }
  }
  throw new LoginError('protocol');
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function normalizeCharacterId(value) {
  if (typeof value === 'bigint') {
    if (value <= 0n || value > MAX_INT64 || value < MIN_INT64) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    return String(value);
  }
  if (typeof value === 'string' && INT64_STR_RE.test(value.trim())) {
    const trimmed = value.trim();
    const id = BigInt(trimmed);
    if (id <= 0n || id > MAX_INT64 || id < MIN_INT64) return null;
    return id.toString();
  }
  return null;
}

function isValidClusterId(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_UINT32;
}

function resolveSpeciesInput(input) {
  if (!input) return null;
  let rawId = null;
  let sex = null;

  if (typeof input === 'string') {
    const s = input.trim();
    if (!s) return null;
    const tplMatch = /^object\/creature\/player\/(?:shared_)?([a-z]+)_(male|female)\.iff$/i.exec(s);
    if (tplMatch) {
      rawId = tplMatch[1].toLowerCase();
      sex = tplMatch[2].toLowerCase();
    } else {
      const lowered = s.toLowerCase();
      rawId = lowered;
      for (const sp of PLAYABLE_SPECIES) {
        if (sp.id === lowered || sp.label.toLowerCase() === lowered) {
          return { species: sp, sex };
        }
      }
      return null;
    }
  } else if (typeof input === 'object' && !Array.isArray(input)) {
    if (typeof input.id === 'string') rawId = input.id.trim().toLowerCase();
    if (input.sex === 'male' || input.sex === 'female') sex = input.sex;
  } else {
    return null;
  }

  const species = rawId ? SPECIES_BY_ID.get(rawId) ?? null : null;
  return species ? { species, sex } : null;
}

function resolveProfessionInput(input) {
  if (!input) return null;
  const raw = typeof input === 'string'
    ? input.trim().toLowerCase()
    : (typeof input === 'object' && !Array.isArray(input) && typeof input.id === 'string'
        ? input.id.trim().toLowerCase()
        : '');
  if (!raw) return null;
  const direct = PROFESSION_BY_ID.get(raw);
  if (direct) return direct;
  for (const prof of STARTER_PROFESSIONS) {
    if (prof.label.toLowerCase() === raw || prof.skillTemplate.toLowerCase() === raw) {
      return prof;
    }
  }
  return null;
}

function defaultAppearanceForSpecies(species) {
  const map = new Map();
  for (const v of species.appearanceVars) {
    map.set(v.key, v.defaultValue);
  }
  return map;
}

function serializeAppearance(appearanceMap) {
  const entries = [...appearanceMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return entries.map(([k, v]) => `${k}=${v}`).join(';');
}

function freezeObjectCopy(obj) {
  return obj ? Object.freeze({ ...obj }) : null;
}

function validateDraft(state) {
  const errors = [];
  const fieldErrors = {};
  const addError = (field, code, message) => {
    errors.push(Object.freeze({ field, code, message }));
    if (!Object.hasOwn(fieldErrors, field)) {
      fieldErrors[field] = message;
    }
  };

  // Species
  const species = state.species;
  if (!species) {
    addError('species', 'invalid_species', 'A valid playable species must be selected.');
  }

  // Profession
  const profession = state.profession;
  if (!profession) {
    addError('profession', 'invalid_profession', 'A valid starter profession must be selected.');
  }

  // Name
  const rawName = state.name;
  let normalizedName = '';
  if (typeof rawName !== 'string') {
    addError('name', 'invalid_name_type', 'Character name must be a string.');
  } else if (CONTROL_CHAR_RE.test(rawName)) {
    addError('name', 'control_characters', 'Character name cannot contain control characters.');
  } else {
    const trimmed = rawName.trim();
    normalizedName = trimmed;
    if (!trimmed) {
      addError('name', 'empty_name', 'Character name is required.');
    } else if (rawName !== trimmed) {
      addError('name', 'leading_trailing_whitespace', 'Character name cannot start or end with spaces.');
    } else if (!NAME_CHARS_RE.test(trimmed)) {
      addError('name', 'invalid_characters', 'Character name may only contain letters, spaces, apostrophes, or hyphens.');
    } else if (DOUBLE_SEP_RE.test(trimmed)) {
      addError('name', 'consecutive_separators', 'Character name cannot contain consecutive spaces, hyphens, or apostrophes.');
    } else if (trimmed.length > 32) {
      addError('name', 'name_too_long', 'Character name must be 32 characters or fewer.');
    } else {
      const parts = trimmed.split(' ');
      if (parts.length > 2) {
        addError('name', 'too_many_words', 'Character name may contain at most a first name and surname.');
      } else {
        const first = parts[0];
        const surname = parts[1] ?? null;
        if (first.length < 3) {
          addError('name', 'first_name_too_short', 'First name must be at least 3 characters.');
        } else if (first.length > 15) {
          addError('name', 'first_name_too_long', 'First name must be 15 characters or fewer.');
        }
        if (surname !== null) {
          if (species && !species.allowsSurname) {
            addError('name', 'surname_not_allowed', `${species.label} characters cannot have a surname.`);
          } else if (surname.length < 3) {
            addError('name', 'surname_too_short', 'Surname must be at least 3 characters.');
          } else if (surname.length > 20) {
            addError('name', 'surname_too_long', 'Surname must be 20 characters or fewer.');
          }
        }
        if (RESERVED_NAMES.has(first.toLowerCase()) || (surname && RESERVED_NAMES.has(surname.toLowerCase()))) {
          addError('name', 'reserved_name', 'That character name is reserved.');
        }
      }
    }
  }

  // Scale
  if (typeof state.scale !== 'number' || !Number.isFinite(state.scale)) {
    addError('scale', 'invalid_scale', 'Scale must be a finite number.');
  } else if (species && (state.scale < species.scaleMin || state.scale > species.scaleMax)) {
    addError(
      'scale',
      'scale_out_of_range',
      `Scale must be between ${species.scaleMin} and ${species.scaleMax} for ${species.label}.`,
    );
  }

  // Appearance vars
  const varDefs = new Map((species?.appearanceVars ?? []).map((v) => [v.key, v]));
  for (const [key, value] of state.appearance) {
    if (!SAFE_VAR_KEY_RE.test(key) || FORBIDDEN_KEYS.has(key)) {
      addError('appearance', 'invalid_appearance_key', `Invalid appearance variable "${key}".`);
      break;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      addError('appearance', 'invalid_appearance_value', `Appearance variable "${key}" must be a finite number.`);
      break;
    }
    const def = varDefs.get(key);
    if (def && (value < def.min || value > def.max)) {
      addError(
        'appearance',
        'appearance_out_of_range',
        `Appearance variable "${key}" must be between ${def.min} and ${def.max}.`,
      );
      break;
    }
    if (!def && (value < 0 || value > 255)) {
      addError('appearance', 'appearance_out_of_range', `Appearance variable "${key}" must be between 0 and 255.`);
      break;
    }
  }

  const ok = errors.length === 0;
  return Object.freeze({
    ok,
    valid: ok,
    errors: Object.freeze(errors),
    fieldErrors: Object.freeze(fieldErrors),
    normalizedName,
  });
}

function speciesNameFromTemplateCrc(templateId) {
  const sp = SPECIES_BY_TEMPLATE_CRC.get(templateId >>> 0);
  return sp ? sp.label : null;
}

export function createAvatarCreateRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const defaultClusterId = isValidClusterId(options.clusterId) ? options.clusterId : 1;
  const initialSpecies = resolveSpeciesInput(options.initialSpecies ?? options.species)?.species ?? PLAYABLE_SPECIES[1]; // Human
  const initialSex = options.sex === 'female' ? 'female' : 'male';
  const initialProfession = resolveProfessionInput(options.initialProfession ?? options.profession) ?? STARTER_PROFESSIONS[1]; // Commando

  const characterStore = new CharacterStateStore();
  const subscribers = new Set();

  let seq = 0;
  let species = initialSpecies;
  let sex = initialSex;
  let profession = initialProfession;
  let name = typeof options.initialName === 'string' ? options.initialName : '';
  let scale = typeof options.initialScale === 'number' && Number.isFinite(options.initialScale)
    ? options.initialScale
    : initialSpecies.defaultScale;
  let appearance = defaultAppearanceForSpecies(initialSpecies);
  let hairTemplateName = initialSpecies.defaultHairTemplate;
  let hairAppearanceData = '';
  let biography = typeof options.biography === 'string' ? options.biography : '';
  let useNewbieTutorial = Boolean(options.useNewbieTutorial);

  let roster = [];
  let pendingDelete = null;
  let deleteStatus = 'idle';
  let createStatus = 'idle';
  let lastCreateResult = null;
  let lastDeleteResult = null;
  let lastRandomName = null;
  let lastNameCheck = null;
  let lastError = null;
  let lastCreateEcho = null;
  let lastDeleteEcho = null;

  function seedRoster() {
    roster = [];
    if (Array.isArray(options.characters)) {
      for (const entry of options.characters) {
        if (!entry || typeof entry !== 'object') continue;
        const networkId = normalizeCharacterId(entry.networkId ?? entry.characterId ?? entry.id);
        if (!networkId) continue;
        const clusterId = isValidClusterId(entry.clusterId) ? entry.clusterId : defaultClusterId;
        const objectTemplateId = Number.isInteger(entry.objectTemplateId)
          ? (entry.objectTemplateId | 0)
          : (opcode(initialSpecies.defaultTemplate) | 0);
        const characterType = Number.isInteger(entry.characterType) ? entry.characterType : CHARACTER_TYPE.CT_normal;
        roster.push({
          name: typeof entry.name === 'string' ? entry.name : '',
          objectTemplateId,
          networkId,
          clusterId,
          characterType,
          characterTypeName: CHARACTER_TYPE_NAMES[characterType] ?? 'Unknown',
          species: entry.species ?? speciesNameFromTemplateCrc(objectTemplateId),
        });
      }
    }
  }

  seedRoster();

  function templateForDraft() {
    return sex === 'female' ? species.templateFemale : species.templateMale;
  }

  function snapshotAppearanceObj() {
    const obj = {};
    for (const [k, v] of appearance) {
      obj[k] = v;
    }
    return Object.freeze(obj);
  }

  function getSnapshot() {
    const storeSnap = characterStore.snapshot();
    const validation = validateDraft({ species, profession, name, scale, appearance });
    return Object.freeze({
      seq,
      clusterId: defaultClusterId,
      species: species.id,
      speciesLabel: species.label,
      sex,
      profession: profession.id,
      professionLabel: profession.label,
      skillTemplate: profession.skillTemplate,
      workingSkill: profession.workingSkill,
      startingLocation: profession.startingLocation,
      templateName: templateForDraft(),
      hairTemplateName,
      name,
      scale,
      scaleMin: species.scaleMin,
      scaleMax: species.scaleMax,
      allowsSurname: species.allowsSurname,
      appearance: snapshotAppearanceObj(),
      appearanceVars: species.appearanceVars,
      validation,
      roster: Object.freeze(roster.map((entry) => Object.freeze({ ...entry }))),
      pendingDelete: freezeObjectCopy(pendingDelete),
      deleteStatus,
      createStatus,
      lastCreateResult: freezeObjectCopy(lastCreateResult
        ? {
            ...lastCreateResult,
            errorMessage: lastCreateResult.errorMessage ? Object.freeze({ ...lastCreateResult.errorMessage }) : null,
          }
        : null),
      lastDeleteResult: freezeObjectCopy(lastDeleteResult),
      lastDeleteReply: freezeObjectCopy(storeSnap.lastDeleteReply),
      lastRandomName: lastRandomName
        ? Object.freeze({
            ...lastRandomName,
            errorMessage: lastRandomName.errorMessage ? Object.freeze({ ...lastRandomName.errorMessage }) : null,
          })
        : null,
      lastNameCheck: lastNameCheck
        ? Object.freeze({
            ...lastNameCheck,
            errorMessage: lastNameCheck.errorMessage ? Object.freeze({ ...lastNameCheck.errorMessage }) : null,
          })
        : null,
      lastError: freezeObjectCopy(lastError),
      lastCreateEcho: freezeObjectCopy(lastCreateEcho),
      lastDeleteEcho: freezeObjectCopy(lastDeleteEcho),
      speciesList: PLAYABLE_SPECIES,
      professionList: STARTER_PROFESSIONS,
    });
  }

  function emit() {
    seq += 1;
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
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

  function selectSpecies(input) {
    const resolved = resolveSpeciesInput(input);
    if (!resolved) {
      return fail('invalid_species', `Unknown species: ${String(input)}`);
    }
    species = resolved.species;
    if (resolved.sex) sex = resolved.sex;
    hairTemplateName = species.defaultHairTemplate;
    appearance = defaultAppearanceForSpecies(species);
    if (scale < species.scaleMin) scale = species.scaleMin;
    if (scale > species.scaleMax) scale = species.scaleMax;
    emit();
    return Object.freeze({
      ok: true,
      species: species.id,
      speciesLabel: species.label,
      sex,
      templateName: templateForDraft(),
      scale,
    });
  }

  function selectProfession(input) {
    const resolved = resolveProfessionInput(input);
    if (!resolved) {
      return fail('invalid_profession', `Unknown starter profession: ${String(input)}`);
    }
    profession = resolved;
    emit();
    return Object.freeze({
      ok: true,
      profession: profession.id,
      label: profession.label,
      skillTemplate: profession.skillTemplate,
      startingLocation: profession.startingLocation,
    });
  }

  function setAppearanceVar(key, value) {
    if (typeof key !== 'string' || !SAFE_VAR_KEY_RE.test(key) || FORBIDDEN_KEYS.has(key)) {
      return fail('invalid_appearance_key', `Invalid appearance variable key: ${String(key)}`);
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail('invalid_appearance_value', `Appearance value for "${key}" must be a finite number.`);
    }
    const def = species.appearanceVars.find((v) => v.key === key);
    if (def && (value < def.min || value > def.max)) {
      return fail('appearance_out_of_range', `Value for "${key}" must be between ${def.min} and ${def.max}.`);
    }
    if (!def && (value < 0 || value > 255)) {
      return fail('appearance_out_of_range', `Value for "${key}" must be between 0 and 255.`);
    }
    appearance.set(key, value);
    emit();
    return Object.freeze({ ok: true, key, value });
  }

  function setScale(nextScale) {
    if (typeof nextScale !== 'number' || !Number.isFinite(nextScale)) {
      return fail('invalid_scale', 'Scale must be a finite number.');
    }
    if (nextScale < species.scaleMin || nextScale > species.scaleMax) {
      return fail(
        'scale_out_of_range',
        `Scale must be between ${species.scaleMin} and ${species.scaleMax} for ${species.label}.`,
      );
    }
    scale = nextScale;
    emit();
    return Object.freeze({ ok: true, scale });
  }

  function setName(nextName) {
    if (typeof nextName !== 'string') {
      return fail('invalid_name_type', 'Character name must be a string.');
    }
    if (nextName !== name) {
      lastNameCheck = null;
    }
    name = nextName;
    const validation = validateDraft({ species, profession, name, scale, appearance });
    emit();
    return Object.freeze({ ok: validation.ok, name, validation });
  }

  function validate() {
    return validateDraft({ species, profession, name, scale, appearance });
  }

  function buildCreatePacket() {
    const validation = validateDraft({ species, profession, name, scale, appearance });
    if (!validation.ok) {
      throw new LoginError('invalid');
    }
    const packet = encodeClientCreateCharacter({
      appearanceData: serializeAppearance(appearance),
      characterName: validation.normalizedName,
      templateName: templateForDraft(),
      startingLocation: profession.startingLocation,
      hairTemplateName,
      hairAppearanceData,
      profession: profession.skillTemplate,
      jedi: false,
      scaleFactor: scale,
      biography,
      useNewbieTutorial,
      skillTemplate: profession.skillTemplate,
      workingSkill: profession.workingSkill,
    });
    return packet;
  }

  function buildDeletePacket(characterId, clusterId) {
    const normalizedId = normalizeCharacterId(characterId);
    if (!normalizedId) {
      throw new LoginError('invalid');
    }
    const rosterEntry = roster.find((c) => c.networkId === normalizedId);
    const resolvedClusterId = clusterId !== undefined
      ? clusterId
      : (rosterEntry?.clusterId ?? pendingDelete?.clusterId ?? defaultClusterId);
    if (!isValidClusterId(resolvedClusterId)) {
      throw new LoginError('invalid');
    }
    return encodeDeleteCharacterMessage({
      clusterId: resolvedClusterId,
      characterId: normalizedId,
    });
  }

  function confirmDelete(characterId) {
    const normalizedId = normalizeCharacterId(characterId);
    if (!normalizedId) {
      return fail('invalid_character_id', 'A valid positive character ID is required.');
    }
    const rosterEntry = roster.find((c) => c.networkId === normalizedId);
    const clusterId = rosterEntry?.clusterId ?? (pendingDelete?.characterId === normalizedId ? pendingDelete.clusterId : defaultClusterId);
    const packet = buildDeletePacket(normalizedId, clusterId);
    pendingDelete = {
      characterId: normalizedId,
      clusterId,
      name: rosterEntry?.name ?? (pendingDelete?.characterId === normalizedId ? pendingDelete.name : ''),
      confirmed: true,
    };
    deleteStatus = 'pending';
    emit();
    return Object.freeze({
      ok: true,
      confirmed: true,
      characterId: normalizedId,
      clusterId,
      name: pendingDelete.name,
      packet,
    });
  }

  function cancelDelete() {
    pendingDelete = null;
    deleteStatus = 'cancelled';
    emit();
    return Object.freeze({ ok: true, cancelled: true });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return Object.freeze({ ok: false, applied: false, type: null });
    }

    if (characterStore.apply(msg)) {
      if (msg.type === 'DeleteCharacterReplyMessage') {
        const targetId = pendingDelete?.characterId ?? null;
        const ok = msg.resultCode === DELETE_CHARACTER_RESULT.rc_OK;
        lastDeleteResult = {
          resultCode: msg.resultCode,
          resultName: msg.resultName,
          ok,
          characterId: targetId,
        };
        if (ok && targetId) {
          roster = roster.filter((c) => c.networkId !== targetId);
        }
        pendingDelete = null;
        deleteStatus = ok ? 'deleted' : 'failed';
      } else if (msg.type === 'CharacterNameChanged') {
        const targetId = normalizeCharacterId(msg.characterId);
        if (targetId) {
          roster = roster.map((entry) =>
            entry.networkId === targetId ? { ...entry, name: msg.newName } : entry,
          );
        }
      } else if (msg.type === 'CharacterChangedNormal' || msg.type === 'CharacterChangedUnlocked') {
        const targetId = normalizeCharacterId(msg.characterId);
        const nextType = msg.type === 'CharacterChangedUnlocked' ? CHARACTER_TYPE.CT_jedi : CHARACTER_TYPE.CT_normal;
        if (targetId) {
          roster = roster.map((entry) =>
            entry.networkId === targetId
              ? { ...entry, characterType: nextType, characterTypeName: CHARACTER_TYPE_NAMES[nextType] }
              : entry,
          );
        }
      }
      emit();
      return Object.freeze({ ok: true, applied: true, type: msg.type });
    }

    switch (msg.type) {
      case 'EnumerateCharacterId': {
        roster = Array.isArray(msg.data)
          ? msg.data.map((entry) => ({
              name: entry.name,
              objectTemplateId: entry.objectTemplateId,
              networkId: String(entry.networkId),
              clusterId: entry.clusterId,
              characterType: entry.characterType,
              characterTypeName: CHARACTER_TYPE_NAMES[entry.characterType] ?? 'Unknown',
              species: speciesNameFromTemplateCrc(entry.objectTemplateId),
            }))
          : [];
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'ClientCreateCharacterSuccess': {
        const networkId = String(msg.networkId);
        lastCreateResult = { ok: true, networkId, name, errorMessage: null };
        createStatus = 'created';
        if (!roster.some((c) => c.networkId === networkId)) {
          const tplCrc = opcode(templateForDraft()) | 0;
          roster = [
            ...roster,
            {
              name,
              objectTemplateId: tplCrc,
              networkId,
              clusterId: defaultClusterId,
              characterType: CHARACTER_TYPE.CT_normal,
              characterTypeName: CHARACTER_TYPE_NAMES[CHARACTER_TYPE.CT_normal],
              species: species.label,
            },
          ];
        }
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'ClientCreateCharacterFailed': {
        const errorMessage = msg.errorMessage
          ? {
              table: msg.errorMessage.table ?? '',
              textIndex: msg.errorMessage.textIndex ?? 0,
              text: msg.errorMessage.text ?? '',
            }
          : null;
        lastCreateResult = { ok: false, networkId: null, name: msg.name ?? name, errorMessage };
        createStatus = 'failed';
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'ClientRandomNameResponse': {
        const errorMessage = msg.errorMessage
          ? {
              table: msg.errorMessage.table ?? '',
              textIndex: msg.errorMessage.textIndex ?? 0,
              text: msg.errorMessage.text ?? '',
            }
          : null;
        lastRandomName = {
          creatureTemplate: msg.creatureTemplate ?? '',
          name: msg.name ?? '',
          errorMessage,
        };
        if (msg.name && (!errorMessage || !errorMessage.text)) {
          name = msg.name;
        }
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'ClientVerifyAndLockNameResponse': {
        const errorMessage = msg.errorMessage
          ? {
              table: msg.errorMessage.table ?? '',
              textIndex: msg.errorMessage.textIndex ?? 0,
              text: msg.errorMessage.text ?? '',
            }
          : null;
        const ok = !errorMessage || !errorMessage.text;
        lastNameCheck = {
          characterName: msg.characterName ?? '',
          ok,
          errorMessage,
        };
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'ErrorMessage': {
        lastError = {
          errorName: msg.errorName ?? '',
          description: msg.description ?? '',
          fatal: Boolean(msg.fatal),
        };
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'ClientCreateCharacter': {
        lastCreateEcho = { ...msg };
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      case 'DeleteCharacterMessage': {
        lastDeleteEcho = { ...msg };
        emit();
        return Object.freeze({ ok: true, applied: true, type: msg.type });
      }

      default:
        return Object.freeze({ ok: true, applied: false, type: msg.type ?? null });
    }
  }

  function applyPacket(bytes) {
    const buf = toBuffer(bytes);
    const msg =
      parseParityMessage(buf) ??
      parseLoginCentralMessage(buf) ??
      parseCharacterMessage(buf) ??
      (() => {
        try {
          return parseClientCreateCharacter(buf);
        } catch {
          return undefined;
        }
      })() ??
      (() => {
        try {
          return parseDeleteCharacterMessage(buf);
        } catch {
          return undefined;
        }
      })();
    if (!msg) {
      return Object.freeze({ ok: true, applied: false, type: null, message: null });
    }
    const res = applyMessage(msg);
    return Object.freeze({ ...res, message: msg });
  }

  function reset() {
    characterStore.reset();
    species = initialSpecies;
    sex = initialSex;
    profession = initialProfession;
    name = typeof options.initialName === 'string' ? options.initialName : '';
    scale = typeof options.initialScale === 'number' && Number.isFinite(options.initialScale)
      ? options.initialScale
      : initialSpecies.defaultScale;
    appearance = defaultAppearanceForSpecies(initialSpecies);
    hairTemplateName = initialSpecies.defaultHairTemplate;
    hairAppearanceData = '';
    biography = typeof options.biography === 'string' ? options.biography : '';
    useNewbieTutorial = Boolean(options.useNewbieTutorial);
    pendingDelete = null;
    deleteStatus = 'idle';
    createStatus = 'idle';
    lastCreateResult = null;
    lastDeleteResult = null;
    lastRandomName = null;
    lastNameCheck = null;
    lastError = null;
    lastCreateEcho = null;
    lastDeleteEcho = null;
    seedRoster();
    emit();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectSpecies,
    selectProfession,
    setAppearanceVar,
    setScale,
    setName,
    validate,
    buildCreatePacket,
    buildDeletePacket,
    confirmDelete,
    cancelDelete,
    getSnapshot,
    subscribe,
    reset,
  });
}
