import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from '../lib/parity/object-baselines-ext.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  KRAYT_PEARL_TIERS,
  LIGHTSABER_COLOR_PALETTE,
  LIGHTSABER_DAMAGE_TYPE_ENERGY,
  LIGHTSABER_ELEMENTAL_TYPES,
  LIGHTSABER_HILTS,
  LIGHTSABER_LIMITS,
  LIGHTSABER_WEAO_INDEXED,
  LIGHTSABER_WEAO_SHARED_FIELDS,
  LIGHTSABER_WEAO_SHARED_NP_FIELDS,
  LIGHTSABER_WEAO_TAG,
  createJediLightsaberCraftingRuntime,
  extractWeaoBaseline,
} from '../lib/parity/live-jedi-lightsaber-crafting.js';
import { mountJediLightsaberCraftingPanel } from '../public/parity-jedi-lightsaber-crafting.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class ByteWriter {
  constructor() {
    this.bytes = [];
  }
  u8(v) {
    this.bytes.push(v & 0xff);
    return this;
  }
  u16(v) {
    this.bytes.push(v & 0xff, (v >>> 8) & 0xff);
    return this;
  }
  u32(v) {
    const n = v >>> 0;
    this.bytes.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
    return this;
  }
  i32(v) {
    return this.u32(v | 0);
  }
  f32(v) {
    const arr = new Uint8Array(4);
    new DataView(arr.buffer).setFloat32(0, v, true);
    for (let i = 0; i < 4; i += 1) this.bytes.push(arr[i]);
    return this;
  }
  id(v) {
    const arr = new Uint8Array(8);
    new DataView(arr.buffer).setBigInt64(0, BigInt(v), true);
    for (let i = 0; i < 8; i += 1) this.bytes.push(arr[i]);
    return this;
  }
  ascii(str) {
    for (let i = 0; i < str.length; i += 1) this.bytes.push(str.charCodeAt(i) & 0x7f);
    return this;
  }
  text(str = '') {
    this.u16(str.length);
    return this.ascii(str);
  }
  wide(str = '') {
    this.u32(str.length);
    for (let i = 0; i < str.length; i += 1) this.u16(str.charCodeAt(i));
    return this;
  }
  stringId(table = '', index = 0, key = '') {
    return this.text(table).u32(index).text(key);
  }
  build() {
    return new Uint8Array(this.bytes);
  }
}

function makeWeaoSharedBaselinePacket({
  target = 7777n,
  attackSpeed = 1.65,
  accuracy = 30,
  minRange = 0,
  maxRange = 5,
  damageType = LIGHTSABER_DAMAGE_TYPE_ENERGY,
  elementalType = LIGHTSABER_ELEMENTAL_TYPES.heat,
  elementalValue = 25,
} = {}) {
  const payload = new ByteWriter()
    .u16(20)
    // CLIENT_SHARED (4)
    .f32(1.0) // complexity
    .stringId('weapon_n', 0, 'lightsaber_1h')
    .wide('Lightsaber')
    .i32(1) // volume
    // TANGIBLE_SHARED (9)
    .u32(0) // pvpFactionId
    .i32(0) // pvpType
    .text('') // appearanceData
    .u32(0).u32(0) // components set
    .i32(1000) // condition
    .i32(1) // count
    .i32(0) // damageTaken
    .i32(1000) // maxHitPoints
    .u8(1) // visible
    // WEAO_SHARED (7)
    .f32(attackSpeed)
    .i32(accuracy)
    .f32(minRange)
    .f32(maxRange)
    .i32(damageType)
    .i32(elementalType)
    .i32(elementalValue)
    .build();

  return new ByteWriter()
    .u16(5)
    .u32(opcode('BaselinesMessage'))
    .id(target)
    .ascii(OBJECT_TAGS.WEAO)
    .u8(BASELINE_PACKAGE_IDS.SHARED)
    .u32(payload.byteLength)
    .build()
    .reduce(
      (out, b, i) => {
        out[i] = b;
        return out;
      },
      new Uint8Array(23 + payload.byteLength),
    )
    .map((v, i, arr) => {
      if (i >= 23) arr[i] = payload[i - 23];
      return arr[i];
    });
}

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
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
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    replaceChildren(...nodes) {
      for (let i = 0; i < this.children.length; i += 1) this.children[i].parentNode = null;
      this.children = [];
      for (let i = 0; i < nodes.length; i += 1) this.appendChild(nodes[i]);
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    addEventListener(event, fn) {
      let list = this.listeners.get(event);
      if (!list) {
        list = [];
        this.listeners.set(event, list);
      }
      list.push(fn);
    }
    removeEventListener(event, fn) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatch(event) {
      const list = this.listeners.get(event);
      if (!list) return;
      for (const fn of [...list]) fn({ type: event, target: this });
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (let i = 0; i < this.children.length; i += 1) this.children[i].findAll(pred, out);
      return out;
    }
    findOne(pred) {
      if (pred(this)) return this;
      for (let i = 0; i < this.children.length; i += 1) {
        const hit = this.children[i].findOne(pred);
        if (hit) return hit;
      }
      return null;
    }
    totalListenerCount() {
      let count = 0;
      for (const list of this.listeners.values()) count += list.length;
      for (let i = 0; i < this.children.length; i += 1) count += this.children[i].totalListenerCount();
      return count;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
  return doc;
}

test('hilt kinds (1h/2h/polearm) and gen 1..5 slot caps enforce limits and unslot overflow', () => {
  const rt = createJediLightsaberCraftingRuntime();
  assert.equal(Object.isFrozen(rt), true);

  for (const kind of ['1h', '2h', 'polearm']) {
    for (let gen = 1; gen <= 5; gen += 1) {
      const res = rt.selectHilt(kind, gen);
      assert.equal(res.ok, true);
      assert.equal(res.hilt.kind, kind);
      assert.equal(res.hilt.gen, gen);
      assert.equal(res.hilt.slotCap, gen);
      assert.equal(res.snapshot.slots.power.filter((s) => s.unlocked).length, gen);
    }
  }

  // Invalid hilt kind and out-of-range / non-integer gen rejected.
  assert.equal(rt.selectHilt('blaster', 1).ok, false);
  assert.equal(rt.selectHilt('1h', 0).ok, false);
  assert.equal(rt.selectHilt('1h', 6).ok, false);
  assert.equal(rt.selectHilt('1h', 2.5).ok, false);
  assert.equal(rt.selectHilt('1h', NaN).ok, false);
  assert.equal(rt.selectHilt('1h', Infinity).ok, false);

  // Fill all 5 power slots on Gen 5, then downgrade to Gen 2 -> slots 2, 3, 4 unslotted cleanly.
  rt.selectHilt('2h', 5);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(rt.addCrystal({ id: `p${i}`, type: 'power', minDamage: 10, maxDamage: 20, tuned: true }).ok, true);
    assert.equal(rt.slotPowerCrystal(i, `p${i}`).ok, true);
  }
  const down = rt.selectHilt('2h', 2);
  assert.equal(down.ok, true);
  assert.deepEqual(down.unslottedIds, ['p2', 'p3', 'p4']);
  assert.equal(down.snapshot.stats.slotCounts.powerFilled, 2);
  assert.equal(down.snapshot.stats.slotCounts.powerCap, 2);
  // Returned crystals remain tuned in inventory.
  const p4 = down.snapshot.inventory.find((c) => c.id === 'p4');
  assert.equal(p4.tuned, true);
  assert.equal(p4.slottedAt, null);
  // Trying to slot into locked slot 2 is rejected.
  assert.equal(rt.slotPowerCrystal(2, 'p2').code, 'SLOT_LOCKED_BY_GEN');
});

test('untuned crystal rejection, force tuning, type guards, and unslot round-trip', () => {
  const rt = createJediLightsaberCraftingRuntime();
  rt.selectHilt('1h', 3);

  rt.addCrystal({ id: 'c_blue', name: 'Adegan Blue', type: 'color', color: 'blue' });
  rt.addCrystal({ id: 'p_raw', name: 'Raw Power', type: 'power', minDamage: 20, maxDamage: 40 });
  rt.addCrystal({ id: 'k_raw', name: 'Raw Pearl', type: 'krayt_pearl', tier: 'flawless' });

  // Untuned rejection for both color and power slots.
  assert.equal(rt.slotColorCrystal('c_blue').code, 'UNTUNED_CRYSTAL');
  assert.equal(rt.slotPowerCrystal(0, 'p_raw').code, 'UNTUNED_CRYSTAL');
  assert.equal(rt.slotPowerCrystal(1, 'k_raw').code, 'UNTUNED_CRYSTAL');

  // Tune crystals; second tune is idempotent.
  const t1 = rt.tuneCrystal('c_blue');
  assert.equal(t1.ok, true);
  assert.equal(t1.alreadyTuned, false);
  const t2 = rt.tuneCrystal('c_blue');
  assert.equal(t2.ok, true);
  assert.equal(t2.alreadyTuned, true);
  assert.equal(rt.tuneCrystal('p_raw').ok, true);
  assert.equal(rt.tuneCrystal('k_raw').ok, true);

  // Wrong crystal type rejected.
  assert.equal(rt.slotColorCrystal('p_raw').code, 'WRONG_CRYSTAL_TYPE');
  assert.equal(rt.slotPowerCrystal(0, 'c_blue').code, 'WRONG_CRYSTAL_TYPE');

  // Valid slotting.
  assert.equal(rt.slotColorCrystal('c_blue').ok, true);
  assert.equal(rt.slotPowerCrystal(0, 'p_raw').ok, true);
  assert.equal(rt.slotPowerCrystal(1, 'k_raw').ok, true);

  // Duplicate slotting of same power crystal in another slot is rejected.
  assert.equal(rt.slotPowerCrystal(2, 'p_raw').code, 'CRYSTAL_ALREADY_SLOTTED');

  // Unslot color and power round-trip.
  const uc = rt.unslotCrystal('color');
  assert.equal(uc.ok, true);
  assert.equal(uc.cleared, true);
  assert.equal(uc.crystalId, 'c_blue');
  assert.equal(uc.snapshot.stats.bladeColor, 'unlit');
  assert.equal(rt.unslotCrystal('color').cleared, false);

  const up = rt.unslotCrystal(0);
  assert.equal(up.ok, true);
  assert.equal(up.crystalId, 'p_raw');
  assert.equal(rt.unslotCrystal(9).code, 'INVALID_SLOT_INDEX');
  assert.equal(rt.unslotCrystal(NaN).code, 'INVALID_SLOT_INDEX');
});

test('Krayt pearl tier/quality math and exact deterministic DPS computation', () => {
  const rt = createJediLightsaberCraftingRuntime({ defaultHilt: 'polearm', defaultGen: 4 });
  const hilt = LIGHTSABER_HILTS.polearm;
  // Gen 4 base: min = 75 + 3*16 = 123, max = 155 + 3*33 = 254, dur = 1100 + 3*165 = 1595, speed = 2.1, force = 7.
  const baseStats = rt.computeStats();
  assert.equal(baseStats.minDamage, 123);
  assert.equal(baseStats.maxDamage, 254);
  assert.equal(baseStats.speed, 2.1);
  assert.equal(baseStats.forceCost, 7);
  assert.equal(baseStats.durability.max, 1595);
  assert.equal(baseStats.averageDamage, 188.5);
  assert.equal(baseStats.dps, Math.round((188.5 / 2.1) * 100) / 100);

  // Flawless pearl without quality override uses exact KRAYT_PEARL_TIERS.flawless stats.
  rt.addCrystal({ id: 'flawless_p', type: 'krayt_pearl', tier: 'flawless', tuned: true });
  // Select pearl at quality 1000 scales by 1.5x (0.5 + 1000/1000).
  rt.addCrystal({ id: 'select_q1000', type: 'krayt_pearl', tier: 'select', quality: 1000, tuned: true });
  // Elemental power crystal.
  rt.addCrystal({
    id: 'elec_p',
    type: 'power',
    minDamage: 10,
    maxDamage: 20,
    speedMod: -0.1,
    forceCostMod: -2,
    durabilityMod: 55,
    elementalType: 'electricity',
    elementalValue: 35,
    tuned: true,
  });

  rt.slotPowerCrystal(0, 'flawless_p');
  rt.slotPowerCrystal(1, 'select_q1000');
  rt.slotPowerCrystal(2, 'elec_p');

  const expectedMin =
    hilt.baseMinDamage + 3 * hilt.genMinStep +
    KRAYT_PEARL_TIERS.flawless.minDamage +
    Math.round(KRAYT_PEARL_TIERS.select.minDamage * 1.5) +
    10;
  const expectedMax =
    hilt.baseMaxDamage + 3 * hilt.genMaxStep +
    KRAYT_PEARL_TIERS.flawless.maxDamage +
    Math.round(KRAYT_PEARL_TIERS.select.maxDamage * 1.5) +
    20;
  const expectedSpeed = Math.round((2.1 - 0.2 - 0.1 - 0.1) * 100) / 100;
  const expectedForce = 7 - 1 + 0 - 2;
  const expectedAvg = Math.round(((expectedMin + expectedMax) / 2) * 100) / 100;
  const expectedDps = Math.round((expectedAvg / expectedSpeed) * 100) / 100;

  const stats = rt.computeStats();
  assert.equal(stats.minDamage, expectedMin);
  assert.equal(stats.maxDamage, expectedMax);
  assert.equal(stats.speed, expectedSpeed);
  assert.equal(stats.forceCost, expectedForce);
  assert.equal(stats.averageDamage, expectedAvg);
  assert.equal(stats.dps, expectedDps);
  assert.equal(stats.elementalType, LIGHTSABER_ELEMENTAL_TYPES.electricity);
  assert.equal(stats.elementalValue, 35);
  assert.equal(stats.durability.max, 1595 + 225 + 150 + 55);
  assert.equal(stats.damagePerForce, Math.round((expectedAvg / expectedForce) * 100) / 100);
});

test('WEAO integration matches object-baselines-ext schema and decodes raw BaselinesMessage packets', () => {
  assert.equal(LIGHTSABER_WEAO_TAG, OBJECT_TAGS.WEAO);
  assert.equal(LIGHTSABER_WEAO_INDEXED, true);
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.WEAO), true);
  assert.ok(LIGHTSABER_WEAO_SHARED_FIELDS.includes('attackSpeed'));
  assert.ok(LIGHTSABER_WEAO_SHARED_FIELDS.includes('damageType'));
  assert.ok(LIGHTSABER_WEAO_SHARED_NP_FIELDS.includes('weaponType'));
  assert.ok(EXT_OBJECT_SCHEMAS[OBJECT_TAGS.WEAO]);

  const rt = createJediLightsaberCraftingRuntime({ defaultHilt: '2h', defaultGen: 2 });
  const stats = rt.computeStats();
  assert.equal(stats.weao.wireTag, 'OAEW');
  assert.equal(stats.weao.tagName, 'WEAO');
  assert.equal(stats.weao.indexed, true);
  assert.equal(stats.weao.package3.attackSpeed, stats.speed);
  assert.equal(stats.weao.package3.damageType, LIGHTSABER_DAMAGE_TYPE_ENERGY);
  assert.equal(stats.weao.package3.maxHitPoints, stats.durability.max);
  assert.equal(stats.weao.package6.weaponType, LIGHTSABER_HILTS['2h'].weaponType);

  const pkt = makeWeaoSharedBaselinePacket({ attackSpeed: 1.5, accuracy: 40, elementalValue: 30 });
  const decoded = extractWeaoBaseline(pkt);
  assert.ok(decoded);
  assert.equal(decoded.wireTag, OBJECT_TAGS.WEAO);
  assert.equal(decoded.tagName, 'WEAO');
  assert.equal(decoded.fields.attackSpeed, 1.5);
  assert.equal(decoded.fields.accuracy, 40);
  assert.equal(decoded.fields.elementalValue, 30);
  assert.equal(Object.isFrozen(decoded), true);
  assert.equal(extractWeaoBaseline(new Uint8Array([1, 2, 3])), null);
  assert.equal(extractWeaoBaseline('not-bytes'), null);
});

test('prototype-key guards, non-finite guards, bounded caps, immutability, subscribe, and reset', () => {
  // Forbidden prototype key in opts throws.
  const badOpts = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.throws(() => createJediLightsaberCraftingRuntime(badOpts), TypeError);
  assert.equal(({}).polluted, undefined);

  const rt = createJediLightsaberCraftingRuntime({ maxInventory: 3 });

  // Prototype-key guards in addCrystal and selectHilt.
  const protoCrystal = JSON.parse('{"id":"evil","type":"power","__proto__":{"x":1}}');
  assert.equal(rt.addCrystal(protoCrystal).code, 'FORBIDDEN_KEY');
  assert.equal(rt.addCrystal({ id: '__proto__', type: 'power' }).code, 'INVALID_ID');
  assert.equal(rt.addCrystal({ id: 'constructor', type: 'power' }).code, 'INVALID_ID');
  assert.equal(rt.addCrystal({ id: 'bad key!', type: 'power' }).code, 'INVALID_ID');

  // Non-finite and invalid range guards.
  assert.equal(rt.addCrystal({ id: 'n1', type: 'power', minDamage: NaN }).code, 'INVALID_NUMBER');
  assert.equal(rt.addCrystal({ id: 'n2', type: 'power', maxDamage: Infinity }).code, 'INVALID_NUMBER');
  assert.equal(rt.addCrystal({ id: 'n3', type: 'power', speedMod: -Infinity }).code, 'INVALID_NUMBER');
  assert.equal(rt.addCrystal({ id: 'n4', type: 'krayt_pearl', quality: NaN }).code, 'INVALID_QUALITY');
  assert.equal(rt.addCrystal({ id: 'n5', type: 'power', minDamage: 100, maxDamage: 20 }).code, 'INVALID_DAMAGE_RANGE');

  // Bounded inventory cap.
  assert.equal(rt.addCrystal({ id: 'a1', type: 'color', color: 'cyan' }).ok, true);
  assert.equal(rt.addCrystal({ id: 'a2', type: 'power', minDamage: 5, maxDamage: 10 }).ok, true);
  assert.equal(rt.addCrystal({ id: 'a3', type: 'power', minDamage: 5, maxDamage: 10 }).ok, true);
  assert.equal(rt.addCrystal({ id: 'a4', type: 'power', minDamage: 5, maxDamage: 10 }).code, 'INVENTORY_FULL');

  // Deeply frozen snapshot.
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.hilt), true);
  assert.equal(Object.isFrozen(snap.slots), true);
  assert.equal(Object.isFrozen(snap.slots.power), true);
  assert.equal(Object.isFrozen(snap.slots.power[0]), true);
  assert.equal(Object.isFrozen(snap.inventory), true);
  assert.equal(Object.isFrozen(snap.stats), true);
  assert.equal(Object.isFrozen(snap.stats.durability), true);
  assert.equal(Object.isFrozen(snap.stats.weao), true);
  assert.equal(Object.isFrozen(snap.stats.weao.package3), true);

  // Subscribe & unsubscribe & reset.
  const events = [];
  const unsub = rt.subscribe((s) => events.push(s.version));
  assert.equal(rt.tuneCrystal('a1').ok, true);
  assert.equal(events.length, 1);
  unsub();
  unsub(); // idempotent
  assert.equal(rt.reset().ok, true);
  assert.equal(events.length, 1);
  assert.equal(rt.getSnapshot().inventoryCount, 0);
  assert.equal(rt.getSnapshot().hilt.kind, '1h');
  assert.equal(rt.getSnapshot().hilt.gen, 1);
  assert.equal(LIGHTSABER_LIMITS.maxPowerSlots, 5);
  assert.ok(LIGHTSABER_COLOR_PALETTE.blue);
});

test('mountJediLightsaberCraftingPanel renders 3 tabs, handles Tune/Slot/Unslot, stays XSS-safe, destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createJediLightsaberCraftingRuntime({ defaultHilt: '1h', defaultGen: 2 });
  const xssName = '<img src=x onerror=alert(1)>';
  rt.addCrystal({ id: 'xss_color', name: xssName, type: 'color', color: 'purple' });
  rt.addCrystal({ id: 'p_one', name: 'Power One', type: 'power', minDamage: 25, maxDamage: 50, speedMod: -0.1 });

  const handle = mountJediLightsaberCraftingPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(handle), true);
  assert.equal(handle.el.dataset.parityFeature, 'jedi-lightsaber-crafting');

  // Verify 3 tabs and switching.
  const tabs = handle.el.findAll((n) => n.dataset?.tab);
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((t) => t.textContent), ['Hilt & Slots', 'Crystal Inventory', 'Stats & DPS']);

  tabs.find((t) => t.dataset.tab === 'inventory').dispatch('click');
  assert.equal(handle.el.findOne((n) => n.dataset?.tabpanel === 'inventory').hidden, false);
  assert.equal(handle.el.findOne((n) => n.dataset?.tabpanel === 'hilt').hidden, true);

  // XSS safety: crystal name rendered strictly as textContent, zero <img> elements exist.
  assert.equal(handle.el.findOne((n) => n.tagName === 'IMG'), null);
  const nameNode = handle.el.findOne((n) => n.className === 'pjlc-crystal-name' && n.textContent === xssName);
  assert.ok(nameNode);

  // Hilt & gen buttons update runtime.
  handle.el.findOne((n) => n.dataset?.hiltKind === '2h').dispatch('click');
  handle.el.findOne((n) => n.dataset?.hiltGen === '4').dispatch('click');
  assert.equal(rt.getSnapshot().hilt.kind, '2h');
  assert.equal(rt.getSnapshot().hilt.gen, 4);

  // Attempting to slot untuned color via UI fails gracefully and leaves slot empty.
  handle.el.findOne((n) => n.dataset?.action === 'slot-color' && n.dataset?.crystalId === 'xss_color').dispatch('click');
  assert.equal(rt.getSnapshot().slots.color.crystalId, null);

  // Tune & slot color and power via UI buttons.
  handle.el.findOne((n) => n.dataset?.action === 'tune' && n.dataset?.crystalId === 'xss_color').dispatch('click');
  handle.el.findOne((n) => n.dataset?.action === 'slot-color' && n.dataset?.crystalId === 'xss_color').dispatch('click');
  assert.equal(rt.getSnapshot().slots.color.crystalId, 'xss_color');
  assert.equal(rt.getSnapshot().stats.bladeColor, 'purple');

  handle.el.findOne((n) => n.dataset?.action === 'tune' && n.dataset?.crystalId === 'p_one').dispatch('click');
  handle.el.findOne((n) => n.dataset?.action === 'slot-power' && n.dataset?.crystalId === 'p_one').dispatch('click');
  assert.equal(rt.getSnapshot().slots.power[0].crystalId, 'p_one');

  // Switch to Stats & DPS tab and confirm live readout.
  tabs.find((t) => t.dataset.tab === 'stats').dispatch('click');
  const dpsRow = handle.el.findOne((n) => n.dataset?.stat === 'dps');
  const dpsValue = dpsRow.findOne((n) => n.className === 'pjlc-stat-value');
  assert.ok(dpsValue.textContent.includes(String(rt.getSnapshot().stats.dps)));

  // Unslot power slot 0 via UI.
  handle.el.findOne((n) => n.dataset?.action === 'unslot' && n.dataset?.slot === '0').dispatch('click');
  assert.equal(rt.getSnapshot().slots.power[0].crystalId, null);

  // Idempotent destroy removes element, listeners, and subscription.
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(handle.el.totalListenerCount(), 0);
  rt.reset(); // Must not throw after destroy.
});

test('static hygiene, zero unsafe sinks, zero node deps, zero Buffer, and branding audit', () => {
  const mathRandRe = new RegExp(`\\bMath\\.${'ran' + 'dom'}\\s*\\(`);
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    mathRandRe,
    /\bBuffer\b/,
    /from\s+['"]node:/,
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`${'leg' + 'ends'}`, 'i');

  const files = [
    'lib/parity/live-jedi-lightsaber-crafting.js',
    'public/parity-jedi-lightsaber-crafting.js',
  ];
  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden pattern ${re}`);
    }
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${rel} contains forbidden term`);
  }

  // Also ensure test file itself has no host path, random call, or forbidden term.
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-jedi-lightsaber-crafting.test.js'), 'utf8');
  assert.equal(mathRandRe.test(testSrc), false, 'test file uses disallowed random helper');
  assert.equal(hostPathRe.test(testSrc), false, 'test file contains host path');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test file contains forbidden term');
});
