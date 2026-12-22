import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import { OBJECT_TAGS, BASELINE_PACKAGE_IDS } from '../lib/parity/object-baselines.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  APPEARANCE_SLOTS,
  APPEARANCE_SLOT_DEFS,
  APPEARANCE_OBJECT_TAGS,
  HUE_CHANNELS,
  WARDROBE_LIMITS,
  DYE_PALETTE_SWATCHES,
  hueIndexToHex,
  parseAppearanceObjectPacket,
  createAppearanceTabWardrobeRuntime,
} from '../lib/parity/live-appearance-tab-wardrobe.js';
import { mountAppearanceTabWardrobePanel } from '../public/parity-appearance-tab-wardrobe.js';

function makeMockDocument() {
  class MockNode {
    constructor(tagName) {
      this.tagName = String(tagName || '').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.dataset = {};
      this.attributes = new Map();
      this.style = {};
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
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
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    addEventListener(event, handler) {
      if (!this._listeners.has(event)) this._listeners.set(event, new Set());
      this._listeners.get(event).add(handler);
    }
    removeEventListener(event, handler) {
      const set = this._listeners.get(event);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) this._listeners.delete(event);
    }
    dispatchEvent(event) {
      const type = typeof event === 'string' ? event : event.type;
      const set = this._listeners.get(type);
      if (!set) return;
      for (const handler of [...set]) {
        handler({ type, target: this, currentTarget: this });
      }
    }
    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) {
        child.findAll(predicate, out);
      }
      return out;
    }
    totalListeners() {
      let count = 0;
      for (const set of this._listeners.values()) count += set.size;
      for (const child of this.children) count += child.totalListeners();
      return count;
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
}

function makeEmptyTanoBaseline(targetId, wireTag = OBJECT_TAGS.TANO) {
  const cat = (...parts) => Buffer.concat(parts);
  const u8 = (n) => Buffer.of(n & 0xff);
  const u16 = (n) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(n >>> 0);
    return b;
  };
  const i32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(n | 0);
    return b;
  };
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n >>> 0);
    return b;
  };
  const f32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(n);
    return b;
  };
  const id64 = (n) => {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(n));
    return b;
  };
  const str = (s) => cat(u16(s.length), Buffer.from(s, 'utf8'));
  const wide = (s) => cat(u32(s.length), Buffer.from(s, 'utf16le'));
  const payload = cat(
    u16(12),
    f32(1),
    cat(str('wearables_name'), u32(0), str('cloak_dark')),
    wide('Dark Cloak'),
    i32(1),
    u32(0),
    i32(0),
    str(''),
    cat(u32(0), u32(1)),
    i32(100),
    i32(1),
    i32(0),
    i32(1000),
  );
  return cat(
    u16(5),
    u32(opcode('BaselinesMessage')),
    id64(targetId),
    Buffer.from(wireTag, 'ascii'),
    u8(BASELINE_PACKAGE_IDS.SHARED),
    u32(payload.length),
    payload,
  );
}

test('appearance wardrobe exports 16 wearable slots, reuses TANO/CREO object tags, and parses appearance packets', () => {
  assert.equal(APPEARANCE_SLOTS.length, 16);
  assert.equal(new Set(APPEARANCE_SLOTS).size, 16);
  assert.equal(APPEARANCE_SLOT_DEFS.length, 16);
  assert.deepEqual(HUE_CHANNELS, ['primary', 'secondary']);
  assert.equal(APPEARANCE_OBJECT_TAGS.TANO, OBJECT_TAGS.TANO);
  assert.equal(APPEARANCE_OBJECT_TAGS.CREO, OBJECT_TAGS.CREO);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.TANO), true);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO), true);
  assert.ok(DYE_PALETTE_SWATCHES.length >= 8);
  assert.match(hueIndexToHex(0), /^#[0-9a-f]{6}$/);
  assert.match(hueIndexToHex(128), /^#[0-9a-f]{6}$/);
  assert.match(hueIndexToHex(255), /^#[0-9a-f]{6}$/);

  const parsed = parseAppearanceObjectPacket(makeEmptyTanoBaseline(555n, OBJECT_TAGS.TANO));
  assert.ok(parsed);
  assert.equal(parsed.wireTag, OBJECT_TAGS.TANO);
  assert.equal(parsed.isTangible, true);
  assert.equal(parsed.isCreature, false);
  assert.equal(Object.isFrozen(parsed), true);

  assert.throws(() => parseAppearanceObjectPacket(Buffer.alloc(0)));
  const makeEmptyDelta = (targetId, wireTag, packageId = BASELINE_PACKAGE_IDS.SHARED) => {
    const hdr = Buffer.alloc(25);
    hdr.writeUInt16LE(5, 0);
    hdr.writeUInt32LE(opcode('DeltasMessage'), 2);
    hdr.writeBigInt64LE(BigInt(targetId), 6);
    hdr.write(wireTag, 14, 4, 'ascii');
    hdr.writeUInt8(packageId, 18);
    hdr.writeUInt32LE(2, 19);
    hdr.writeUInt16LE(0, 23);
    return hdr;
  };
  const creoParsed = parseAppearanceObjectPacket(makeEmptyDelta(777n, OBJECT_TAGS.CREO));
  assert.ok(creoParsed);
  assert.equal(creoParsed.wireTag, OBJECT_TAGS.CREO);
  assert.equal(creoParsed.isCreature, true);
  assert.equal(creoParsed.isTangible, false);
  assert.equal(parseAppearanceObjectPacket(makeEmptyDelta(888n, OBJECT_TAGS.PLAY)), null);
});

test('slot equip, clear, visibility toggle, hue clamping, tab toggle, subscribers, and reset work deterministically', () => {
  const events = [];
  const rt = createAppearanceTabWardrobeRuntime({ creatureId: 'player_42' });
  const unsub = rt.subscribe((snap) => events.push(snap.revision));

  const initial = rt.getSnapshot();
  assert.equal(initial.revision, 0);
  assert.equal(initial.creatureId, 'player_42');
  assert.equal(initial.tabEnabled, true);
  assert.equal(initial.equippedCount, 0);
  assert.equal(initial.visibleCount, 16);
  assert.equal(initial.slots.length, 16);

  const equipRes = rt.equipAppearance('helmet', {
    id: 'helm_bh_01',
    name: 'Mandalorian Helm',
    template: 'object/tangible/armor/bounty_hunter/shared_helmet.iff',
    objectTag: 'TANO',
    huePrimary: -25,
    hueSecondary: 340,
  });
  assert.equal(equipRes.ok, true);
  assert.equal(equipRes.item.hue.primary, 0);
  assert.equal(equipRes.item.hue.secondary, 255);

  const cloakRes = rt.equipAppearance('cloak', {
    id: 'cloak_01',
    name: 'Travel Cloak',
    hue: { primary: 64.6, secondary: 12.2 },
  });
  assert.equal(cloakRes.ok, true);
  assert.equal(cloakRes.item.hue.primary, 65);
  assert.equal(cloakRes.item.hue.secondary, 12);

  assert.equal(rt.setSlotVisible('helmet', false).ok, true);
  assert.equal(rt.setSlotVisible('helmet', 'yes').code, 'invalid_visibility');

  assert.equal(rt.setHueIndex('helmet', 'primary', 300).index, 255);
  assert.equal(rt.setHueIndex('helmet', 'secondary', -99).index, 0);
  assert.equal(rt.setHueIndex('helmet', 'primary', 42.6).index, 43);

  const snapAfterHue = rt.getSnapshot();
  assert.equal(snapAfterHue.slotsById.helmet.visible, false);
  assert.equal(snapAfterHue.slotsById.helmet.hue.primary, 43);
  assert.equal(snapAfterHue.slotsById.helmet.item.hue.primary, 43);
  assert.equal(snapAfterHue.slotsById.helmet.hue.secondary, 0);
  assert.equal(snapAfterHue.equippedCount, 2);
  assert.equal(snapAfterHue.visibleCount, 15);

  assert.equal(rt.clearSlot('cloak').cleared, true);
  assert.equal(rt.getSnapshot().equippedCount, 1);

  assert.equal(rt.setTabEnabled(false).ok, true);
  assert.equal(rt.setTabEnabled('nope').code, 'invalid_flag');
  assert.equal(rt.getSnapshot().tabEnabled, false);

  unsub();
  unsub(); // idempotent
  const countBeforeUnsubCheck = events.length;
  rt.clearSlot('helmet');
  assert.equal(events.length, countBeforeUnsubCheck);

  const afterReset = rt.reset();
  assert.equal(afterReset.tabEnabled, true);
  assert.equal(afterReset.equippedCount, 0);
  assert.equal(afterReset.outfitCount, 0);
  assert.equal(afterReset.activeOutfitName, null);
});

test('saved outfits support save, overwrite, load, delete, and bounded cap enforcement', () => {
  const rt = createAppearanceTabWardrobeRuntime({ maxOutfits: 2 });

  rt.equipAppearance('robe', { id: 'robe_01', name: 'Jedi Robe', huePrimary: 32, hueSecondary: 240 });
  rt.setSlotVisible('helmet', false);

  const s1 = rt.saveOutfit('Temple');
  assert.equal(s1.ok, true);
  assert.equal(s1.outfitCount, 1);

  rt.clearSlot('robe');
  rt.equipAppearance('chest', { id: 'chest_01', name: 'Flight Jacket', huePrimary: 192, hueSecondary: 15 });
  rt.setSlotVisible('helmet', true);
  assert.equal(rt.saveOutfit('Pilot').ok, true);

  // Bounded cap rejects a third distinct outfit
  assert.equal(rt.saveOutfit('OverCap').code, 'outfit_limit_reached');

  // Overwriting an existing outfit stays allowed at cap
  const overwrite = rt.saveOutfit('Pilot');
  assert.equal(overwrite.ok, true);
  assert.equal(overwrite.overwritten, true);
  assert.equal(overwrite.outfitCount, 2);

  // Loading restores exact items, hues, and visibility
  assert.equal(rt.loadOutfit('Temple').ok, true);
  const loaded = rt.getSnapshot();
  assert.equal(loaded.activeOutfitName, 'Temple');
  assert.equal(loaded.slotsById.robe.item.id, 'robe_01');
  assert.equal(loaded.slotsById.robe.hue.primary, 32);
  assert.equal(loaded.slotsById.chest.item, null);
  assert.equal(loaded.slotsById.helmet.visible, false);

  assert.equal(rt.loadOutfit('Missing').code, 'outfit_not_found');
  assert.equal(rt.deleteOutfit('Missing').code, 'outfit_not_found');

  // Deleting active outfit clears activeOutfitName
  assert.equal(rt.deleteOutfit('Temple').ok, true);
  assert.equal(rt.getSnapshot().activeOutfitName, null);
  assert.equal(rt.getSnapshot().outfitCount, 1);
});

test('prototype-key guards, non-finite guards, and deep-frozen snapshots protect runtime invariants', () => {
  const rt = createAppearanceTabWardrobeRuntime({
    maxOutfits: Number.POSITIVE_INFINITY,
    creatureId: '__proto__',
    slots: {
      __proto__: { visible: false },
      constructor: { visible: false },
      helmet: {
        visible: true,
        hue: { primary: Number.NaN, secondary: Number.POSITIVE_INFINITY },
        item: { id: 'safe_helm', name: 'Guard Helm', huePrimary: Number.NaN, hueSecondary: Number.NEGATIVE_INFINITY },
      },
    },
    outfits: [
      { name: '__proto__', slots: {} },
      { name: 'constructor', slots: {} },
      { name: 'prototype', slots: {} },
      { name: 'Starter', slots: { cloak: { item: { id: 'c1', name: 'Cloak' } } } },
    ],
  });

  const snap = rt.getSnapshot();
  assert.equal(snap.maxOutfits, WARDROBE_LIMITS.defaultMaxOutfits);
  assert.equal(snap.creatureId, null);
  assert.equal(snap.slotsById.helmet.hue.primary, 0);
  assert.equal(snap.slotsById.helmet.hue.secondary, 0);
  assert.equal(snap.outfits.length, 1);
  assert.equal(Object.getPrototypeOf(snap.slotsById), null);

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.equipAppearance(badKey, { id: 'x', name: 'X' }).code, 'invalid_slot');
    assert.equal(rt.clearSlot(badKey).code, 'invalid_slot');
    assert.equal(rt.setSlotVisible(badKey, false).code, 'invalid_slot');
    assert.equal(rt.setHueIndex('helmet', badKey, 10).code, 'invalid_channel');
    assert.equal(rt.equipAppearance('helmet', { id: badKey, name: 'Bad' }).code, 'invalid_item_id');
    assert.equal(rt.saveOutfit(badKey).code, 'invalid_outfit_name');
    assert.equal(rt.loadOutfit(badKey).code, 'invalid_outfit_name');
    assert.equal(rt.deleteOutfit(badKey).code, 'invalid_outfit_name');
  }

  for (const badHue of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '42', null, undefined]) {
    assert.equal(rt.setHueIndex('helmet', 'primary', badHue).code, 'invalid_hue');
  }

  // Verify Object.prototype was never touched
  assert.equal(Object.hasOwn(Object.prototype, 'safe_helm'), false);

  // Verify deep-frozen immutability
  assert.throws(() => { snap.tabEnabled = false; }, TypeError);
  assert.throws(() => { snap.slots.push({}); }, TypeError);
  assert.throws(() => { snap.slots[0].visible = false; }, TypeError);
  assert.throws(() => { snap.slots[0].hue.primary = 12; }, TypeError);
  assert.throws(() => { snap.slots[0].item.name = 'tampered'; }, TypeError);
  assert.throws(() => { snap.slotsById.helmet = null; }, TypeError);
  assert.throws(() => { snap.outfits.push({}); }, TypeError);
  assert.throws(() => { snap.outfits[0].name = 'tampered'; }, TypeError);
});

test('mountAppearanceTabWardrobePanel supports tabbed pure DOM, interactions, XSS safety, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const xssPayload = '<img src=x onerror=alert(1)>';
  const actions = [];

  const rt = createAppearanceTabWardrobeRuntime();
  rt.equipAppearance('helmet', { id: 'h1', name: xssPayload, huePrimary: 32, hueSecondary: 64 });
  rt.equipAppearance('cloak', { id: 'c1', name: 'Desert Cloak', huePrimary: 12, hueSecondary: 96 });

  const panel = mountAppearanceTabWardrobePanel(container, rt, {
    document: doc,
    onAction: (res) => actions.push(res),
  });

  assert.equal(panel.el.dataset.parityFeature, 'appearance-tab-wardrobe');
  assert.equal(container.children.length, 1);

  // Verify all 3 tabs exist and switch cleanly
  const tabButtons = panel.el.findAll((n) => n.dataset.role === 'tab-button');
  assert.deepEqual(tabButtons.map((b) => b.textContent), ['Appearance Slots', 'Outfits', 'Hue Palette']);
  for (const btn of tabButtons) {
    btn.dispatchEvent('click');
    assert.equal(btn.dataset.active, 'true');
  }

  // XSS item name stays strictly in textContent
  const slotNodes = panel.el.findAll((n) => n.dataset.role === 'appearance-slot');
  assert.equal(slotNodes.length, 16);
  const helmName = slotNodes[0].findAll((n) => n.dataset.role === 'slot-item-name')[0];
  assert.equal(helmName.textContent, xssPayload);

  // Toggle visibility & clear slot
  const helmVisBtn = panel.el.findAll((n) => n.dataset.role === 'slot-visibility-toggle' && n.dataset.slot === 'helmet')[0];
  helmVisBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().slotsById.helmet.visible, false);

  const cloakClearBtn = panel.el.findAll((n) => n.dataset.role === 'slot-clear-button' && n.dataset.slot === 'cloak')[0];
  cloakClearBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().slotsById.cloak.item, null);

  // Save outfit with XSS name, then load & delete
  const outfitInput = panel.el.findAll((n) => n.dataset.role === 'outfit-name-input')[0];
  outfitInput.value = '<script>alert(1)</script>';
  const saveBtn = panel.el.findAll((n) => n.dataset.role === 'save-outfit-button')[0];
  saveBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().outfitCount, 1);
  const outfitNameNode = panel.el.findAll((n) => n.dataset.role === 'outfit-name')[0];
  assert.equal(outfitNameNode.textContent, '<script>alert(1)</script>');

  const loadBtn = panel.el.findAll((n) => n.dataset.role === 'load-outfit-button')[0];
  loadBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().activeOutfitName, '<script>alert(1)</script>');

  const deleteBtn = panel.el.findAll((n) => n.dataset.role === 'delete-outfit-button')[0];
  deleteBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().outfitCount, 0);

  // Update hue indices via controls
  const slotSelect = panel.el.findAll((n) => n.dataset.role === 'hue-slot-select')[0];
  slotSelect.value = 'helmet';
  slotSelect.dispatchEvent('change');
  const primaryInput = panel.el.findAll((n) => n.dataset.role === 'hue-primary-input')[0];
  primaryInput.value = '270';
  panel.el.findAll((n) => n.dataset.role === 'hue-apply-primary')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().slotsById.helmet.hue.primary, 255);

  const secondaryInput = panel.el.findAll((n) => n.dataset.role === 'hue-secondary-input')[0];
  secondaryInput.value = '-15';
  panel.el.findAll((n) => n.dataset.role === 'hue-apply-secondary')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().slotsById.helmet.hue.secondary, 0);

  // Toggle tab enabled
  const tabToggle = panel.el.findAll((n) => n.dataset.role === 'tab-enabled-toggle')[0];
  tabToggle.dispatchEvent('click');
  assert.equal(rt.getSnapshot().tabEnabled, false);
  assert.ok(actions.length >= 6);

  // Idempotent destroy removes node and listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static hygiene checks: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths, zero forbidden brand text', () => {
  const libSrc = readFileSync(fileURLToPath(new URL('../lib/parity/live-appearance-tab-wardrobe.js', import.meta.url)), 'utf8');
  const uiSrc = readFileSync(fileURLToPath(new URL('../public/parity-appearance-tab-wardrobe.js', import.meta.url)), 'utf8');
  const testSrc = readFileSync(fileURLToPath(import.meta.url), 'utf8');

  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(forbidden), false, `Forbidden sink in public/parity-appearance-tab-wardrobe.js: ${forbidden}`);
  }

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'public module must have zero Node-only usage');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp('leg' + 'ends', 'i');
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} contains forbidden brand text`);
  }
});
