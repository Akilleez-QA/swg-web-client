import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TAILOR_DYE_CHANNELS,
  TAILOR_DYE_PALETTE,
  TAILOR_LIMITS,
  TAILOR_SCHEMA_READY,
  TAILOR_WEARABLE_SLOTS,
  TANO_WIRE_TAG,
  aggregateSeaModifiers,
  computeDurabilityAndEncumbrance,
  createTailorWearablesDyesRuntime,
  validateDyeColor,
} from '../lib/parity/live-tailor-wearables-dyes.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { mountTailorWearablesDyesPanel } from '../public/parity-tailor-wearables-dyes.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

function createMockElement(tagName, ownerDocument) {
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: tagName.toUpperCase(),
    className: '',
    type: '',
    value: '',
    placeholder: '',
    disabled: false,
    selected: false,
    textContent: '',
    dataset: {},
    style: {},
    parentNode: null,
    childNodes: [],
    ownerDocument,
    get firstChild() {
      return this.childNodes[0] ?? null;
    },
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    removeEventListener(event, fn) {
      const list = listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event) ?? [])];
      for (const fn of list) fn({ type: event, target: this });
    },
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.childNodes) {
        child.findAll(pred, out);
      }
      return out;
    },
    findOne(pred) {
      return this.findAll(pred)[0] ?? null;
    },
    collectText() {
      let out = this.textContent ?? '';
      for (const child of this.childNodes) {
        out += ` ${child.collectText()}`;
      }
      return out;
    },
  };
  return node;
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return createMockElement(tag, doc);
    },
  };
  return doc;
}

test('parity wiring, constants, and frozen exports', () => {
  assert.equal(TAILOR_SCHEMA_READY, true);
  assert.equal(TANO_WIRE_TAG, OBJECT_TAGS.TANO);
  assert.deepEqual(TAILOR_WEARABLE_SLOTS, [
    'shirt',
    'jacket',
    'pants',
    'boots',
    'gloves',
    'hat',
    'belt',
    'cloak',
    'bandolier',
  ]);
  assert.deepEqual(TAILOR_DYE_CHANNELS, ['primary', 'secondary']);
  assert.equal(TAILOR_LIMITS.perStatCap, 25);
  assert.equal(TAILOR_DYE_PALETTE.length, 16);
  assertDeepFrozen(TAILOR_WEARABLE_SLOTS);
  assertDeepFrozen(TAILOR_DYE_PALETTE);
  assertDeepFrozen(TAILOR_LIMITS);
});

test('wearable slots equip/unequip, durability, encumbrance, and deep-frozen snapshots', () => {
  let now = 100;
  const rt = createTailorWearablesDyesRuntime({
    clock: () => now,
    initialNowMs: 0,
  });

  const snap0 = rt.getSnapshot();
  assertDeepFrozen(snap0);
  assert.equal(snap0.nowMs, 0);
  assert.equal(snap0.durability.equippedCount, 0);

  for (const slot of TAILOR_WEARABLE_SLOTS) {
    const res = rt.equipGarment(slot, {
      id: `item_${slot}`,
      name: `Tailored ${slot}`,
      sockets: slot === 'shirt' || slot === 'jacket' ? 4 : 1,
      condition: slot === 'boots' ? 0 : 800,
      maxCondition: 1000,
      encumbrance: { health: 5, action: 10, mind: 2 },
    });
    assert.equal(res.ok, true, `equip ${slot} should succeed`);
    assert.equal(res.garment.objectTag, OBJECT_TAGS.TANO);
  }

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.durability.equippedCount, 9);
  assert.equal(snap.durability.totalCondition, 6400);
  assert.equal(snap.durability.totalMaxCondition, 9000);
  assert.deepEqual(snap.durability.brokenSlots, ['boots']);
  assert.equal(snap.durability.lowestSlot, 'boots');
  assert.equal(snap.encumbrance.health, 45);
  assert.equal(snap.encumbrance.action, 90);
  assert.equal(snap.encumbrance.mind, 18);
  assert.equal(snap.encumbrance.total, 153);

  const unequip = rt.unequipGarment('cloak');
  assert.equal(unequip.ok, true);
  assert.equal(unequip.snapshot.slots.cloak, null);
  assert.equal(rt.unequipGarment('cloak').ok, false);

  const direct = computeDurabilityAndEncumbrance(unequip.snapshot.slots);
  assert.equal(direct.durability.equippedCount, 8);
});

test('primary and secondary dye palette validation', () => {
  assert.equal(validateDyeColor(0).ok, true);
  assert.equal(validateDyeColor('coruscant_navy').ok, true);
  assert.equal(validateDyeColor('#8b1e24').ok, true);
  assert.equal(validateDyeColor(999).ok, false);
  assert.equal(validateDyeColor('#123456').ok, false);
  assert.equal(validateDyeColor('not_a_dye').ok, false);
  assert.equal(validateDyeColor(NaN).ok, false);
  assert.equal(validateDyeColor(Infinity).ok, false);

  const rt = createTailorWearablesDyesRuntime();
  assert.equal(rt.setDyeColor('shirt', 'primary', 0).code, 'slot_empty');

  rt.equipGarment('shirt', { id: 'fancy_shirt', name: 'Fancy Shirt', sockets: 2 });
  assert.equal(rt.setDyeColor('shirt', 'primary', 'coruscant_navy').ok, true);
  assert.equal(rt.setDyeColor('shirt', 'secondary', '#c89b3c').ok, true);
  assert.equal(rt.setDyeColor('shirt', 'tertiary', 0).code, 'invalid_channel');
  assert.equal(rt.setDyeColor('shirt', 'primary', '#deadbe').code, 'dye_not_in_palette');

  const snap = rt.getSnapshot();
  assert.equal(snap.slots.shirt.primaryDye.id, 'coruscant_navy');
  assert.equal(snap.slots.shirt.secondaryDye.id, 'sullust_gold');
});

test('socket budgets, SEA +25 cap stacking aggregation, and tape removal', () => {
  const rt = createTailorWearablesDyesRuntime();
  rt.equipGarment('shirt', { id: 's1', name: 'Workshop Shirt', sockets: 2 });
  rt.equipGarment('jacket', { id: 'j1', name: 'Workshop Jacket', sockets: 2 });
  rt.equipGarment('belt', { id: 'b1', name: 'Plain Belt', sockets: 0 });

  assert.equal(rt.insertSkillTape('belt', { id: 't0', mods: { dodge: 5 } }).code, 'no_open_socket');

  const t1 = rt.insertSkillTape('shirt', {
    id: 'tape_a',
    name: 'Crafting Tape A',
    mods: { weapon_assembly: 15, pistol_accuracy: 10 },
  });
  assert.equal(t1.ok, true);
  assert.equal(t1.socketIndex, 0);

  const t2 = rt.insertSkillTape('shirt', {
    id: 'tape_b',
    name: 'Crafting Tape B',
    mods: { weapon_assembly: 15 },
  });
  assert.equal(t2.ok, true);
  assert.equal(t2.socketIndex, 1);

  assert.equal(rt.insertSkillTape('shirt', { id: 'tape_c', mods: { dodge: 5 } }).code, 'no_open_socket');
  assert.equal(rt.insertSkillTape('jacket', { id: 'tape_a', mods: { dodge: 5 } }).code, 'duplicate_tape_id');

  const t3 = rt.insertSkillTape('jacket', {
    id: 'tape_d',
    name: 'Defense Tape',
    mods: { weapon_assembly: 10, pistol_accuracy: 20 },
  });
  assert.equal(t3.ok, true);

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.sea.totalSockets, 4);
  assert.equal(snap.sea.usedSockets, 3);
  assert.equal(snap.sea.availableSockets, 1);
  assert.equal(snap.sea.rawStats.weapon_assembly, 40);
  assert.equal(snap.sea.effectiveStats.weapon_assembly, 25);
  assert.equal(snap.sea.rawStats.pistol_accuracy, 30);
  assert.equal(snap.sea.effectiveStats.pistol_accuracy, 25);
  assert.equal(snap.sea.cappedStats.length, 2);
  assert.equal(snap.sea.cappedStats[0].cappedBy, 5);
  assert.equal(snap.sea.cappedStats[1].cappedBy, 15);

  const directAgg = aggregateSeaModifiers(snap.slots, 25);
  assert.equal(directAgg.effectiveStats.weapon_assembly, 25);

  const rm = rt.removeSkillTape('shirt', 'tape_b');
  assert.equal(rm.ok, true);
  assert.equal(rm.snapshot.sea.rawStats.weapon_assembly, 25);
  assert.equal(rm.snapshot.sea.effectiveStats.weapon_assembly, 25);
  assert.equal(rm.snapshot.sea.cappedStats.length, 1);
});

test('saved outfits CRUD, bounded caps, monotonic tick, subscribe, and reset', () => {
  let now = 500;
  const rt = createTailorWearablesDyesRuntime({
    clock: () => now,
    initialNowMs: 100,
    maxOutfits: 2,
  });

  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap.revision));

  rt.equipGarment('hat', { id: 'h1', name: 'Bounty Hat', sockets: 1 });
  const o1 = rt.saveOutfit('scout_kit', 'Scout Kit');
  assert.equal(o1.ok, true);
  assert.equal(o1.outfit.savedAtMs, 500);

  now = 750;
  rt.equipGarment('cloak', { id: 'c1', name: 'Desert Cloak', sockets: 0 });
  const o2 = rt.saveOutfit('desert_kit', 'Desert Kit');
  assert.equal(o2.ok, true);

  // Overwrite existing id stays within cap.
  assert.equal(rt.saveOutfit('scout_kit', 'Scout Kit v2').ok, true);
  // New id beyond cap fails.
  assert.equal(rt.saveOutfit('third_kit', 'Third Kit').code, 'outfit_cap_reached');

  // Monotonic tick ignores backwards or non-finite values.
  rt.tick(600);
  assert.equal(rt.getSnapshot().nowMs, 750);
  rt.tick(NaN);
  assert.equal(rt.getSnapshot().nowMs, 750);
  rt.tick(1000);
  assert.equal(rt.getSnapshot().nowMs, 1000);
  assert.equal(rt.getSnapshot().tickCount, 1);

  assert.equal(rt.deleteOutfit('desert_kit').ok, true);
  assert.equal(rt.deleteOutfit('missing').code, 'outfit_not_found');
  assert.equal(rt.getSnapshot().outfitCount, 1);

  assert.ok(events.length >= 4);
  unsub();
  unsub(); // idempotent

  const afterReset = rt.reset({ initialNowMs: 0 });
  assert.equal(afterReset.nowMs, 0);
  assert.equal(afterReset.outfitCount, 0);
  assert.equal(afterReset.durability.equippedCount, 0);
});

test('prototype-key and non-finite guards reject unsafe inputs', () => {
  const rt = createTailorWearablesDyesRuntime();

  assert.equal(rt.equipGarment('__proto__', { id: 'x' }).ok, false);
  assert.equal(rt.equipGarment('shirt', { id: 'constructor' }).ok, false);
  assert.equal(rt.equipGarment('shirt', { id: 'g1', sockets: NaN }).ok, false);
  assert.equal(rt.equipGarment('shirt', { id: 'g1', sockets: 10 }).ok, false);
  assert.equal(rt.equipGarment('shirt', { id: 'g1', condition: Infinity }).ok, false);
  assert.equal(rt.equipGarment('shirt', { id: 'g1', maxCondition: -1 }).ok, false);
  assert.equal(rt.equipGarment('shirt', { id: 'g1', encumbrance: { health: NaN } }).ok, false);

  const protoObj = JSON.parse('{"__proto__":{"polluted":true},"id":"g_ok"}');
  assert.equal(rt.equipGarment('shirt', protoObj).ok, false);
  assert.equal(({}).polluted, undefined);

  assert.equal(rt.equipGarment('shirt', { id: 'good_shirt', name: 'Good', sockets: 2 }).ok, true);
  const protoMods = JSON.parse('{"__proto__":5}');
  assert.equal(rt.insertSkillTape('shirt', { id: 't_bad', mods: protoMods }).ok, false);
  assert.equal(rt.insertSkillTape('shirt', { id: 't_nan', mods: { dodge: NaN } }).ok, false);
  assert.equal(rt.insertSkillTape('shirt', { id: 't_inf', mods: { dodge: Infinity } }).ok, false);
  assert.equal(rt.insertSkillTape('shirt', { id: 't_neg', mods: { dodge: -5 } }).ok, false);
  assert.equal(rt.insertSkillTape('shirt', { id: 't_big', mods: { dodge: 26 } }).ok, false);
  assert.equal(rt.saveOutfit('__proto__', 'Bad').ok, false);
  assert.equal(rt.saveOutfit('prototype', 'Bad').ok, false);
  assert.equal(rt.deleteOutfit('constructor').ok, false);
});

test('panel mounts with 3 tabs, interactive controls, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const host = doc.createElement('div');
  const rt = createTailorWearablesDyesRuntime({ initialNowMs: 0 });
  rt.equipGarment('shirt', {
    id: 'xss_shirt',
    name: '<img src=x onerror=alert(1)>',
    sockets: 2,
    tapes: [
      { id: 'tape_xss', name: '<script>alert(2)</script>', mods: { weapon_assembly: 20 } },
    ],
  });
  rt.equipGarment('jacket', {
    id: 'cap_jacket',
    name: 'Master Jacket',
    sockets: 1,
    tapes: [
      { id: 'tape_over', name: 'Over Tape', mods: { weapon_assembly: 15 } },
    ],
  });

  const panel = mountTailorWearablesDyesPanel(host, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'tailor-wearables-dyes');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'tailor-wearables-dyes');

  // Verify exact 3 tab labels.
  const tabs = panel.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Wardrobe Slots', 'SEA Tapes & Caps', 'Saved Outfits'],
  );

  // Verify XSS payload stays plain text and no script/img nodes are created.
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(panel.el.collectText().includes('<img src=x onerror=alert(1)>'));

  // Dye control updates runtime.
  const dyeSelect = panel.el.findOne((n) => n.dataset.role === 'select-dye-primary' && n.dataset.slot === 'shirt');
  assert.ok(dyeSelect);
  dyeSelect.value = 'crimson_velvet';
  const dyeBtn = panel.el.findOne((n) => n.dataset.role === 'btn-dye-primary' && n.dataset.slot === 'shirt');
  dyeBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().slots.shirt.primaryDye.id, 'crimson_velvet');

  // Switch to SEA Tapes & Caps tab.
  panel.el.findOne((n) => n.dataset.role === 'tab-sea').dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT').length, 0);
  assert.ok(panel.el.collectText().includes('<script>alert(2)</script>'));
  assert.ok(panel.el.collectText().includes('CAPPED +10 over'));

  // Remove tape button.
  const removeBtn = panel.el.findOne((n) => n.dataset.role === 'btn-remove-tape' && n.dataset.tapeId === 'tape_over');
  assert.ok(removeBtn);
  removeBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().sea.rawStats.weapon_assembly, 20);

  // Switch to Saved Outfits tab and save/delete an outfit.
  panel.el.findOne((n) => n.dataset.role === 'tab-outfits').dispatchEvent('click');
  const idInput = panel.el.findOne((n) => n.dataset.role === 'input-outfit-id');
  const nameInput = panel.el.findOne((n) => n.dataset.role === 'input-outfit-name');
  idInput.value = 'gala_set';
  nameInput.value = '<b>Gala</b>';
  panel.el.findOne((n) => n.dataset.role === 'btn-save-outfit').dispatchEvent('click');
  assert.equal(rt.getSnapshot().outfitCount, 1);
  assert.equal(panel.el.findAll((n) => n.tagName === 'B').length, 0);
  assert.ok(panel.el.collectText().includes('<b>Gala</b>'));

  panel.el.findOne((n) => n.dataset.role === 'btn-delete-outfit' && n.dataset.outfitId === 'gala_set').dispatchEvent('click');
  assert.equal(rt.getSnapshot().outfitCount, 0);

  // Idempotent destroy cleans up node and safely no-ops updates.
  panel.destroy();
  panel.destroy();
  assert.equal(host.childNodes.length, 0);
  panel.update(rt.getSnapshot());
});

test('static audit: zero unsafe sinks, zero Node deps, zero Date.now/RNG, zero forbidden brand terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-tailor-wearables-dyes.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-tailor-wearables-dyes.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-tailor-wearables-dyes.test.js'), 'utf8');

  const forbiddenBrandRe = new RegExp(`\\b(?:${'leg' + 'ends'}|${'led' + 'gend'})\\b`, 'i');
  const bufWordRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const randomCallRe = new RegExp(`\\b${'Math'}\\.${'random'}\\s*\\(`);
  const dateNowRe = new RegExp(`\\b${'Date'}\\.${'now'}\\s*\\(`);

  for (const [label, src] of [
    ['lib', libSrc],
    ['public', pubSrc],
  ]) {
    assert.equal(/\bnode:/.test(src), false, `${label} must not import node:* modules`);
    assert.equal(bufWordRe.test(src), false, `${label} must not reference Node byte container`);
    assert.equal(randomCallRe.test(src), false, `${label} must not use non-deterministic RNG`);
    assert.equal(dateNowRe.test(src), false, `${label} must not fall back to system clock`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} must not contain forbidden brand term`);
  }

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(pubSrc.includes(sink), false, `public panel must not use ${sink}`);
  }

  assert.equal(randomCallRe.test(testSrc), false, 'test must not use non-deterministic RNG');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test must not contain forbidden brand term');
});
