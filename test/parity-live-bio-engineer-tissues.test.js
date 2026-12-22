import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from '../lib/parity/index.js';
import {
  BE_ARMOR_LABELS,
  BE_ATTRIBUTE_LABELS,
  BE_PARITY_BINDINGS,
  BE_QUALITY_GRADES,
  BE_RESIST_LABELS,
  BE_RESIST_SLOT_WEIGHTS,
  BE_RESIST_TYPES,
  BE_SAMPLE_PRESETS,
  BE_SKILL_MOD_KEYS,
  BE_SLOT_DEFS,
  BE_SLOT_WEIGHTS,
  BE_SPECIAL_ATTACK_CATALOG,
  BE_TISSUE_ATTRIBUTES,
  BE_TISSUE_LIMITS,
  BE_TISSUE_SLOTS,
  BE_TISSUE_TABS,
  createBioEngineerTissuesRuntime,
} from '../lib/parity/live-bio-engineer-tissues.js';
import { mountBioEngineerTissuesPanel } from '../public/parity-bio-engineer-tissues.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.id = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.hidden = false;
    this.disabled = false;
    this.selected = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
  }

  removeEventListener(event, handler) {
    this.listeners.get(event)?.delete(handler);
  }

  dispatch(event) {
    if (this.disabled && event === 'click') return;
    for (const handler of [...(this.listeners.get(event) ?? [])]) {
      handler({ type: event, target: this });
    }
  }

  click() {
    this.dispatch('click');
  }

  totalListeners() {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    for (const child of this.children) count += child.totalListeners();
    return count;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  allText() {
    let text = this.textContent || '';
    for (const child of this.children) text += `\n${child.allText()}`;
    return text;
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

function makeAttrs(fill = 500, overrides = {}) {
  const attrs = {};
  for (const key of BE_TISSUE_ATTRIBUTES) {
    attrs[key] = Object.hasOwn(overrides, key) ? overrides[key] : fill;
  }
  return attrs;
}

function loadAllPresets(rt) {
  assert.equal(rt.loadSlotSample('physique', 'preset_rancor_hide').ok, true);
  assert.equal(rt.loadSlotSample('prowess', 'preset_graul_prowess').ok, true);
  assert.equal(rt.loadSlotSample('mental', 'preset_krayt_cortex').ok, true);
  assert.equal(rt.loadSlotSample('psychological', 'preset_kimogila_venom').ok, true);
  assert.equal(rt.loadSlotSample('aggression', 'preset_gurreck_fang').ok, true);
}

test('parity bindings wire CREO, TANO, SAFE_KEY_RE, and parity index coverage', () => {
  assert.equal(BE_PARITY_BINDINGS.creatureTag, OBJECT_TAGS.CREO);
  assert.equal(BE_PARITY_BINDINGS.tissueTag, OBJECT_TAGS.TANO);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO), true);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.TANO), true);
  assert.equal(BE_PARITY_BINDINGS.objectTagsRegistered.creo, true);
  assert.equal(BE_PARITY_BINDINGS.objectTagsRegistered.tano, true);
  assert.deepEqual(BE_PARITY_BINDINGS.coverageSummary, getParityCoverageSummary());
  assert.equal(SAFE_KEY_RE.test('preset_rancor_hide'), true);

  assert.deepEqual(BE_TISSUE_SLOTS, [
    'physique',
    'prowess',
    'mental',
    'psychological',
    'aggression',
  ]);
  assert.deepEqual(BE_TISSUE_ATTRIBUTES, [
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
  assert.deepEqual(BE_RESIST_TYPES, [
    'kinetic',
    'energy',
    'blast',
    'heat',
    'cold',
    'electric',
    'acid',
    'stun',
  ]);
  assert.deepEqual(BE_TISSUE_TABS, ['slots', 'stats', 'templates']);
  assert.equal(Object.keys(BE_ATTRIBUTE_LABELS).length, 10);
  assert.equal(Object.keys(BE_RESIST_LABELS).length, 8);
  assert.equal(BE_ARMOR_LABELS.length, 4);
  assert.equal(BE_QUALITY_GRADES.length, 7);
  assert.equal(BE_SLOT_DEFS.length, 5);
  assert.equal(BE_SAMPLE_PRESETS.length, 5);
  assert.ok(Object.keys(BE_SPECIAL_ATTACK_CATALOG).length >= 10);
  assert.equal(BE_SKILL_MOD_KEYS.length, 6);
});

test('5-slot combiner weight matrices sum to 1.0 and project exact weighted attributes', () => {
  for (const attr of BE_TISSUE_ATTRIBUTES) {
    const weights = BE_SLOT_WEIGHTS[attr];
    const sum = BE_TISSUE_SLOTS.reduce((acc, slot) => acc + weights[slot], 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-9, `weights for ${attr} must sum to 1.0`);
    const primaryCount = BE_TISSUE_SLOTS.filter((s) => weights[s] === BE_TISSUE_LIMITS.primaryWeight).length;
    assert.equal(primaryCount, 1);
  }
  for (const res of BE_RESIST_TYPES) {
    const weights = BE_RESIST_SLOT_WEIGHTS[res];
    const sum = BE_TISSUE_SLOTS.reduce((acc, slot) => acc + weights[slot], 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-9, `resist weights for ${res} must sum to 1.0`);
  }

  const rt = createBioEngineerTissuesRuntime({ initialNowMs: 0 });
  // Place distinct known values in each slot to verify exact 40%/15% projection for hardiness (physique primary)
  // and fierceness (aggression primary) and cleave (mental primary).
  rt.loadSlotSample('physique', { id: 's1', attributes: makeAttrs(0, { hardiness: 1000, fortitude: 800, cleave: 200, fierceness: 100 }) });
  rt.loadSlotSample('prowess', { id: 's2', attributes: makeAttrs(0, { hardiness: 200, fortitude: 400, cleave: 200, fierceness: 100 }) });
  rt.loadSlotSample('mental', { id: 's3', attributes: makeAttrs(0, { hardiness: 200, fortitude: 400, cleave: 1000, fierceness: 100 }) });
  rt.loadSlotSample('psychological', { id: 's4', attributes: makeAttrs(0, { hardiness: 200, fortitude: 400, cleave: 200, fierceness: 100 }) });
  rt.loadSlotSample('aggression', { id: 's5', attributes: makeAttrs(0, { hardiness: 200, fortitude: 400, cleave: 200, fierceness: 900 }) });

  const combined = rt.combineDraft();
  assert.equal(combined.ok, true);
  assert.equal(combined.draft.isComplete, true);

  // hardiness = 1000*0.40 + (200+200+200+200)*0.15 = 400 + 120 = 520
  assert.equal(combined.draft.attributes.hardiness, 520);
  // fortitude = 800*0.40 + (400*4)*0.15 = 320 + 240 = 560
  assert.equal(combined.draft.attributes.fortitude, 560);
  // cleave = 1000*0.40 + (200*4)*0.15 = 400 + 120 = 520
  assert.equal(combined.draft.attributes.cleave, 520);
  // fierceness = 900*0.40 + (100*4)*0.15 = 360 + 60 = 420
  assert.equal(combined.draft.attributes.fierceness, 420);
  assert.deepEqual(combined.draft.baseAttributes, combined.draft.attributes);
});

test('derived CL, HAM pools, armor rating, 8 resists, damage/speed, and special attack cap work deterministically', () => {
  const rt = createBioEngineerTissuesRuntime({ initialNowMs: 0 });
  const empty = rt.getSnapshot();
  assert.equal(empty.nowMs, 0);
  assert.equal(empty.filledSlotCount, 0);
  assert.equal(empty.draft.combatLevel, 0);
  assert.equal(empty.draft.ham.total, 0);
  assert.equal(empty.draft.armorRating, 0);
  assert.equal(empty.draft.armorLabel, 'None');
  assert.equal(empty.draft.wireTag, OBJECT_TAGS.CREO);
  assert.equal(empty.draft.sourceTag, OBJECT_TAGS.TANO);

  // Combining before all 5 slots are loaded fails unless allowPartial is set.
  const incomplete = rt.combineDraft();
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.error, 'incomplete_slots');
  assert.equal(incomplete.missingSlots.length, 5);

  loadAllPresets(rt);
  const full = rt.combineDraft();
  assert.equal(full.ok, true);
  assert.equal(full.draft.filledSlotCount, 5);
  assert.ok(full.draft.combatLevel >= 1 && full.draft.combatLevel <= 90);
  assert.equal(
    full.draft.ham.total,
    full.draft.ham.health + full.draft.ham.action + full.draft.ham.mind,
  );
  assert.ok(full.draft.ham.health > 450);
  assert.ok(full.draft.ham.action > 400);
  assert.ok(full.draft.ham.mind > 350);
  assert.ok(full.draft.armorRating >= 1 && full.draft.armorRating <= 3);
  assert.equal(full.draft.armorLabel, BE_ARMOR_LABELS[full.draft.armorRating]);
  assert.ok(full.draft.minDamage > 0 && full.draft.maxDamage > full.draft.minDamage);
  assert.ok(full.draft.attackSpeed >= 1.0 && full.draft.attackSpeed <= 3.0);
  assert.equal(full.draft.specialAttacks.length, 2);

  for (const res of BE_RESIST_TYPES) {
    const val = full.draft.resists[res];
    assert.ok(val >= 0 && val <= 95, `resist ${res} out of bounds: ${val}`);
  }

  // Test vulnerable (-1) resist handling when all loaded slots are negative for acid.
  const vulnRt = createBioEngineerTissuesRuntime({ initialNowMs: 0 });
  for (const slot of BE_TISSUE_SLOTS) {
    vulnRt.loadSlotSample(slot, {
      attributes: makeAttrs(300),
      resists: { acid: -1, kinetic: 10 },
    });
  }
  const vulnSnap = vulnRt.getSnapshot();
  assert.equal(vulnSnap.draft.resists.acid, -1);
  assert.ok(vulnSnap.draft.resists.kinetic >= 10);

  // Clearing a slot marks draft incomplete again and updates projection.
  assert.equal(rt.clearSlotSample('mental').ok, true);
  assert.equal(rt.getSnapshot().filledSlotCount, 4);
  assert.equal(rt.getSnapshot().draft.isComplete, false);
  assert.deepEqual(rt.getSnapshot().missingSlots, ['mental']);
});

test('skill mods boost attributes/resists, efficiency reduces CL, and creatureKnowledge unlocks high-tier specials', () => {
  const rt = createBioEngineerTissuesRuntime({ initialNowMs: 0 });
  loadAllPresets(rt);
  const baseline = rt.getSnapshot().draft;

  // Apply assembly + experimentation + harvesting + creatureKnowledge + tamingSkill
  const modRes = rt.setSkillMods({
    bioEngineerAssembly: 100,
    bioEngineerExperimentation: 120,
    dnaHarvesting: 80,
    creatureKnowledge: 100,
    tamingSkill: 100,
  });
  assert.equal(modRes.ok, true);
  const boosted = rt.getSnapshot().draft;

  for (const attr of BE_TISSUE_ATTRIBUTES) {
    assert.ok(
      boosted.attributes[attr] >= baseline.attributes[attr],
      `expected ${attr} to increase or hold at cap`,
    );
  }
  assert.ok(boosted.ham.total > baseline.ham.total);
  assert.ok(boosted.resists.kinetic >= baseline.resists.kinetic);
  assert.ok(boosted.maxControlCl > baseline.maxControlCl);
  for (const sp of boosted.specialAttacks) {
    assert.equal(sp.unlocked, true);
  }

  // Efficiency reduces CL without dropping attributes.
  const clBeforeEff = boosted.combatLevel;
  const attrBeforeEff = boosted.attributes.hardiness;
  assert.equal(rt.setSkillMods({ dnaTemplateEfficiency: 250 }).ok, true);
  const effDraft = rt.getSnapshot().draft;
  assert.ok(effDraft.combatLevel <= clBeforeEff);
  assert.equal(effDraft.attributes.hardiness, attrBeforeEff);
  assert.ok(effDraft.combatLevel < clBeforeEff || effDraft.combatLevel === 1);

  // Snake-case aliases also work cleanly.
  assert.equal(rt.setSkillMods({ bio_engineer_assembly: 0, bio_engineer_experimentation: 0 }).ok, true);
});

test('template CRUD, comparison (saved vs saved and draft), and strict template caps work', () => {
  const rt = createBioEngineerTissuesRuntime({ initialNowMs: 10, maxTemplates: 2 });

  // Saving incomplete draft fails.
  assert.equal(rt.saveTemplate({ name: 'Incomplete' }).ok, false);

  // Save template 1 (balanced presets)
  loadAllPresets(rt);
  rt.setTargetTemplate({ name: 'Alpha Bruiser', species: 'rancor', diet: 'carnivore', aggressive: true, notes: 'First run' });
  rt.combineDraft();
  const save1 = rt.saveTemplate();
  assert.equal(save1.ok, true);
  assert.equal(save1.template.id, 'be_tpl_1');
  assert.equal(save1.template.name, 'Alpha Bruiser');
  assert.equal(save1.template.wireTag, OBJECT_TAGS.CREO);
  assert.equal(save1.template.sourceTag, OBJECT_TAGS.TANO);

  // Boost stats and save template 2
  rt.setSkillMods({ bioEngineerExperimentation: 150, bioEngineerAssembly: 100 });
  const save2 = rt.saveTemplate({ name: 'Beta Apex', notes: 'Boosted run' });
  assert.equal(save2.ok, true);
  assert.equal(save2.template.id, 'be_tpl_2');

  // Cap enforced at maxTemplates = 2
  const save3 = rt.saveTemplate({ name: 'Gamma Overflow' });
  assert.equal(save3.ok, false);
  assert.equal(save3.error, 'template_cap_reached');

  // Compare saved vs saved
  const cmp = rt.compareTemplates('be_tpl_1', 'be_tpl_2');
  assert.equal(cmp.ok, true);
  assert.equal(cmp.idA, 'be_tpl_1');
  assert.equal(cmp.idB, 'be_tpl_2');
  assert.ok(cmp.hamDeltas.total > 0);
  assert.ok(cmp.attributeDeltas.hardiness > 0);
  assert.equal(cmp.summary.winnerHam, 'be_tpl_2');

  // Compare draft vs saved template
  const draftCmp = rt.compareTemplates('draft', 'be_tpl_1');
  assert.equal(draftCmp.ok, true);
  assert.equal(draftCmp.idA, 'draft');
  assert.ok(draftCmp.hamDeltas.total < 0);

  // Delete template frees capacity and clears stale comparison
  const del = rt.deleteTemplate('be_tpl_1');
  assert.equal(del.ok, true);
  assert.equal(rt.getSnapshot().templateCount, 1);
  assert.equal(rt.getSnapshot().lastComparison, null);
  assert.equal(rt.deleteTemplate('be_tpl_1').ok, false);
  assert.equal(rt.saveTemplate({ name: 'Gamma Fits Now' }).ok, true);
});

test('prototype-key guards, non-finite guards, monotonic clock, deep-freeze, subscribers, and reset', () => {
  let fakeClock = 0;
  const rt = createBioEngineerTissuesRuntime({
    clock: () => fakeClock,
    initialNowMs: 0,
    maxSubscribers: 2,
  });

  // Prototype-key guards
  const protoPayload = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.equal(rt.loadSlotSample('physique', protoPayload).ok, false);
  assert.equal(rt.loadSlotSample('__proto__', BE_SAMPLE_PRESETS[0]).ok, false);
  assert.equal(rt.loadSlotSample('constructor', BE_SAMPLE_PRESETS[0]).ok, false);
  assert.equal(rt.setSkillMods(protoPayload).ok, false);
  assert.equal(rt.setTargetTemplate(protoPayload).ok, false);
  assert.equal(rt.deleteTemplate('__proto__').ok, false);
  assert.equal(rt.compareTemplates('prototype', 'draft').ok, false);
  assert.equal(({}).polluted, undefined);

  // Non-finite guards
  assert.equal(rt.loadSlotSample('physique', { attributes: { hardiness: NaN } }).ok, false);
  assert.equal(rt.loadSlotSample('physique', { attributes: { fortitude: Infinity } }).ok, false);
  assert.equal(rt.loadSlotSample('physique', { resists: { kinetic: -Infinity } }).ok, false);
  assert.equal(rt.loadSlotSample('physique', { armorRating: NaN }).ok, false);
  assert.equal(rt.setSkillMods({ bioEngineerAssembly: Infinity }).ok, false);
  assert.equal(rt.setSkillMods({ dnaHarvesting: NaN }).ok, false);
  assert.equal(rt.setSkillMods({ unknownMod: 10 }).ok, false);
  assert.equal(rt.setTargetTemplate({ diet: 'photosynthesis' }).ok, false);

  // Monotonic tick
  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(-5).ok, false);
  const t1 = rt.tick(100);
  assert.equal(t1.ok, true);
  assert.equal(t1.nowMs, 100);
  assert.equal(t1.deltaMs, 100);
  const back = rt.tick(50);
  assert.equal(back.ok, false);
  assert.equal(back.error, 'non_monotonic_time');
  assert.equal(rt.getSnapshot().nowMs, 100);

  // Deep-freeze verification
  loadAllPresets(rt);
  rt.saveTemplate({ name: 'Frozen Check' });
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.slots), true);
  assert.equal(Object.isFrozen(snap.draft), true);
  assert.equal(Object.isFrozen(snap.draft.attributes), true);
  assert.equal(Object.isFrozen(snap.draft.resists), true);
  assert.equal(Object.isFrozen(snap.draft.ham), true);
  assert.equal(Object.isFrozen(snap.templates), true);
  assert.equal(Object.isFrozen(snap.templates[0]), true);
  assert.throws(() => { snap.draft.combatLevel = 999; }, TypeError);

  // Subscribers + cap + idempotent unsubscribe
  let countA = 0;
  let countB = 0;
  const unsubA = rt.subscribe(() => { countA += 1; });
  const unsubB = rt.subscribe(() => { countB += 1; });
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  rt.tick(200);
  assert.equal(countA, 1);
  assert.equal(countB, 1);
  unsubA();
  unsubA();
  rt.tick(250);
  assert.equal(countA, 1);
  assert.equal(countB, 2);
  unsubB();

  // Reset restores initial state
  const afterReset = rt.reset({ initialNowMs: 0 });
  assert.equal(afterReset.nowMs, 0);
  assert.equal(afterReset.filledSlotCount, 0);
  assert.equal(afterReset.templateCount, 0);
  assert.equal(afterReset.combineCount, 0);
});

test('mock-DOM panel mounts with 3 tabs, enforces textContent XSS safety, drives full workflow, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createBioEngineerTissuesRuntime({ initialNowMs: 0 });

  const xssName = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  rt.loadSlotSample('physique', {
    id: 'xss_sample',
    label: xssName,
    species: 'rancor',
    attributes: makeAttrs(650),
    resists: { kinetic: 35, energy: 25 },
    specialAttacks: ['dizzy_attack'],
  });

  const panel = mountBioEngineerTissuesPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'bio-engineer-tissues');
  assert.equal(container.children.length, 1);

  const tabs = panel.el.findAll((el) => el.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((el) => el.textContent), [
    'DNA Slots',
    'Projected Stats',
    'Saved Templates',
  ]);

  // XSS check: zero script/img tags created, payload kept as literal textContent.
  assert.equal(panel.el.findAll((el) => el.tagName === 'SCRIPT').length, 0);
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG').length, 0);
  assert.ok(panel.el.allText().includes(xssName));

  // Load remaining 4 slots via UI buttons
  for (const slot of ['prowess', 'mental', 'psychological', 'aggression']) {
    const loadBtn = panel.el.findAll(
      (el) => el.dataset.action === 'load-slot' && el.dataset.slot === slot,
    )[0];
    assert.ok(loadBtn);
    loadBtn.click();
  }
  assert.equal(rt.getSnapshot().filledSlotCount, 5);

  // Apply skill mod via UI
  const expInput = panel.el.findAll((el) => el.dataset.skillMod === 'bioEngineerExperimentation')[0];
  expInput.value = '80';
  const applyModsBtn = panel.el.findAll((el) => el.dataset.action === 'apply-skill-mods')[0];
  applyModsBtn.click();
  assert.equal(rt.getSnapshot().skillMods.bioEngineerExperimentation, 80);

  // Combine draft via UI
  const targetInput = panel.el.findAll((el) => el.dataset.role === 'target-name-input')[0];
  targetInput.value = 'Panel Draft Creature';
  panel.el.findAll((el) => el.dataset.action === 'combine-draft')[0].click();
  assert.equal(rt.getSnapshot().combineCount, 1);

  // Switch to Projected Stats tab & save template
  tabs[1].click();
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'stats')[0].hidden, false);
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'slots')[0].hidden, true);
  for (const attr of BE_TISSUE_ATTRIBUTES) {
    assert.equal(panel.el.findAll((el) => el.dataset.attribute === attr).length, 1);
  }
  for (const res of BE_RESIST_TYPES) {
    assert.equal(panel.el.findAll((el) => el.dataset.resist === res).length, 1);
  }
  const saveName = panel.el.findAll((el) => el.dataset.role === 'save-template-name')[0];
  saveName.value = 'UI Saved Template';
  panel.el.findAll((el) => el.dataset.action === 'save-template')[0].click();
  assert.equal(rt.getSnapshot().templateCount, 1);

  // Switch to Saved Templates tab, compare, and delete
  tabs[2].click();
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'templates')[0].hidden, false);
  panel.el.findAll((el) => el.dataset.action === 'compare-templates')[0].click();
  assert.ok(rt.getSnapshot().lastComparison?.ok);
  const delBtn = panel.el.findAll((el) => el.dataset.action === 'delete-template')[0];
  delBtn.click();
  assert.equal(rt.getSnapshot().templateCount, 0);

  // Idempotent destroy removes DOM node and all listeners
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static purity, zero unsafe sinks, zero host paths, and branding checks', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-bio-engineer-tissues.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-bio-engineer-tissues.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-bio-engineer-tissues.test.js'), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), []);

  const nodeImportRe = /\bfrom\s+['"]node:/;
  assert.equal(nodeImportRe.test(libSrc), false);
  assert.equal(nodeImportRe.test(pubSrc), false);

  const bufWordRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  assert.equal(bufWordRe.test(libSrc), false);
  assert.equal(bufWordRe.test(pubSrc), false);

  const randomnessRe = /\bMath\.random\b|\bDate\.now\b/;
  assert.equal(randomnessRe.test(libSrc), false);
  assert.equal(randomnessRe.test(pubSrc), false);

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false);

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false);
  assert.equal(hostPathRe.test(pubSrc), false);
  assert.equal(hostPathRe.test(testSrc), false);

  const forbiddenA = new RegExp(`${'leg' + 'ends'}`, 'i');
  const forbiddenB = new RegExp(`${'led' + 'gend'}`, 'i');
  for (const src of [libSrc, pubSrc, testSrc]) {
    assert.equal(forbiddenA.test(src), false);
    assert.equal(forbiddenB.test(src), false);
  }
});
