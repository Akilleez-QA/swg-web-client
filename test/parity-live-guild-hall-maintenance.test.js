import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  GUILD_HALL_LIMITS,
  GUILD_HALL_PERMISSION_LISTS,
  STRUCTURE_TAG_SCHEMA_STATUS,
  computeGuildHallRunway,
  createGuildHallMaintenanceRuntime,
} from '../lib/parity/live-guild-hall-maintenance.js';
import { mountGuildHallMaintenancePanel } from '../public/parity-guild-hall-maintenance.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const T0 = 1_700_000_000_000;

const cat = (...parts) => Buffer.concat(parts);
const u8 = (n) => Buffer.of(n & 0xff);
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n >>> 0);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const i32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n | 0);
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
const str = (s) => {
  const bytes = Buffer.from(s, 'utf8');
  return cat(u16(bytes.length), bytes);
};
const wide = (s) => cat(u32(s.length), Buffer.from(s, 'utf16le'));
const stringId = (table, index, key) => cat(str(table), u32(index), str(key));
const adSet = (rev, items) => cat(u32(items.length), u32(rev), ...items);

function buildBaselinePacket(target, wireTag, packageId, fields) {
  const payload = cat(u16(fields.length), ...fields);
  return cat(
    u16(5),
    u32(opcode('BaselinesMessage')),
    id64(target),
    Buffer.from(wireTag, 'ascii'),
    u8(packageId),
    u32(payload.length),
    payload,
  );
}

function buildBuio3(target, name, { damageTaken = 200, maxHitPoints = 1000 } = {}) {
  const fields = [
    f32(1.0),
    stringId('building_n', 0, 'guild_hall'),
    wide(name),
    i32(1),
    u32(0), // pvpFactionId
    i32(0), // pvpType
    str(''), // appearanceData
    adSet(1, []), // components
    i32(0), // condition
    i32(1), // count
    i32(damageTaken),
    i32(maxHitPoints),
    u8(1), // visible
  ];
  return buildBaselinePacket(target, OBJECT_TAGS.BUIO, BASELINE_PACKAGE_IDS.SHARED, fields);
}

function buildGild3(target, name, abbrevs = ['TEST']) {
  const fields = [
    f32(1.0),
    stringId('obj_n', 0, 'guild'),
    wide(name),
    i32(1),
    adSet(1, abbrevs.map(str)),
  ];
  return buildBaselinePacket(target, OBJECT_TAGS.GILD, BASELINE_PACKAGE_IDS.SHARED, fields);
}

function createMockDocument() {
  class MockNode {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.dataset = {};
      this.attributes = new Map();
      this.style = {};
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.value = '';
      this.disabled = false;
      this._textContent = '';
    }
    get ownerDocument() {
      return doc;
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this.children = [];
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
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
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event).add(handler);
    }
    removeEventListener(event, handler) {
      this.listeners.get(event)?.delete(handler);
    }
    dispatchEvent(event) {
      const set = this.listeners.get(event);
      if (!set) return;
      for (const fn of [...set]) fn({ target: this, currentTarget: this, type: event });
    }
    listenerCount(event) {
      return this.listeners.get(event)?.size ?? 0;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
  return { doc, container: new MockNode('div') };
}

test('lot accounting enforces caps, setLotLimit updates overLimit, and packing frees lots', () => {
  const runtime = createGuildHallMaintenanceRuntime({ nowMs: T0, maxLots: 6 });
  assert.equal(runtime.registerStructure({ id: 'hall-1', name: 'Corellia Hall', kind: 'guild_hall', lots: 5 }).ok, true);
  const rejected = runtime.registerStructure({ id: 'house-1', name: 'Small House', kind: 'player_house', lots: 2 });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'lot_limit_exceeded');
  assert.equal(rejected.usedLots, 5);
  assert.equal(rejected.maxLots, 6);

  assert.equal(runtime.registerStructure({ id: 'harv-1', name: 'Ore Rig', kind: 'harvester', lots: 1 }).ok, true);
  assert.equal(runtime.getSnapshot().usedLots, 6);
  assert.equal(runtime.getSnapshot().remainingLots, 0);

  const shrunk = runtime.setLotLimit(4);
  assert.equal(shrunk.ok, true);
  assert.equal(shrunk.overLimit, true);
  assert.equal(runtime.getSnapshot().overLimit, true);

  const packed = runtime.packStructure('hall-1');
  assert.equal(packed.ok, true);
  assert.equal(packed.alreadyPacked, false);
  assert.equal(packed.lotsReleased, 5);
  assert.equal(runtime.getSnapshot().usedLots, 1);
  assert.equal(runtime.getSnapshot().remainingLots, 3);
  assert.equal(runtime.getSnapshot().overLimit, false);

  // Idempotent pack
  const packedAgain = runtime.packStructure('hall-1');
  assert.equal(packedAgain.ok, true);
  assert.equal(packedAgain.alreadyPacked, true);
  assert.equal(packedAgain.lotsReleased, 0);

  // Cannot deposit into packed structure
  assert.equal(runtime.depositMaintenance('hall-1', 500).reason, 'structure_packed');
});

test('deterministic maintenance burn, runway countdowns, and condition decay on zero funds', () => {
  const runtime = createGuildHallMaintenanceRuntime({
    nowMs: T0,
    maxLots: 10,
    decayRatePerHour: 10,
    lowRunwayHours: 24,
  });

  runtime.registerStructure({
    id: 'hall-a',
    name: 'Mos Eisley Hall',
    hourlyRate: 100,
    maintenanceBalance: 500,
    condition: 100,
  });

  const s0 = runtime.getSnapshot(T0).structures[0];
  assert.equal(s0.runway.hoursRemaining, 5);
  assert.equal(s0.runway.dailyRate, 2400);
  assert.equal(s0.runway.low, true);
  assert.equal(s0.status, 'low_funds');

  // Deposit lifts runway above 24h
  const dep = runtime.depositMaintenance('hall-a', 2500);
  assert.equal(dep.ok, true);
  assert.equal(dep.balance, 3000);
  assert.equal(runtime.getSnapshot(T0).structures[0].status, 'active');

  // Advance 20 hours -> 1000 left, 10h runway
  const t1 = runtime.tick(T0 + 20 * HOUR_MS);
  assert.equal(t1.ok, true);
  assert.equal(t1.burnedCredits, 2000);
  assert.equal(t1.decayedCount, 0);
  assert.equal(runtime.getSnapshot().structures[0].maintenanceBalance, 1000);
  assert.equal(runtime.getSnapshot().structures[0].condition, 100);

  // Advance 12 hours -> 10h funded (1000 cr burned), 2h unfunded (20 condition lost)
  const t2 = runtime.tick(T0 + 32 * HOUR_MS);
  assert.equal(t2.ok, true);
  assert.equal(t2.burnedCredits, 1000);
  assert.equal(t2.decayedCount, 1);
  assert.equal(runtime.getSnapshot().structures[0].maintenanceBalance, 0);
  assert.equal(runtime.getSnapshot().structures[0].condition, 80);
  assert.equal(runtime.getSnapshot().structures[0].status, 'decaying');

  // Explicit recordDecayTick 1 hour later -> 10 more condition lost
  const d1 = runtime.recordDecayTick(T0 + 33 * HOUR_MS);
  assert.equal(d1.ok, true);
  assert.equal(d1.decayedCount, 1);
  assert.equal(runtime.getSnapshot().structures[0].condition, 70);

  // Monotonic clock guard: earlier decay tick does nothing
  const dBack = runtime.recordDecayTick(T0 + 30 * HOUR_MS);
  assert.equal(dBack.decayedCount, 0);
  assert.equal(runtime.getSnapshot().structures[0].condition, 70);

  // Exhaust condition to condemned
  const dEnd = runtime.recordDecayTick(T0 + 45 * HOUR_MS);
  assert.equal(dEnd.condemnedCount, 1);
  assert.equal(runtime.getSnapshot().structures[0].condition, 0);
  assert.equal(runtime.getSnapshot().structures[0].status, 'condemned');

  // Zero-rate runway helper check
  const noBurn = computeGuildHallRunway(250, 0, T0);
  assert.equal(noBurn.hoursRemaining, Infinity);
  assert.equal(noBurn.depleted, false);
});

test('permission lists support admin/entry/vendor/hopper/ban with item cap and bounds', () => {
  const runtime = createGuildHallMaintenanceRuntime({
    nowMs: T0,
    maxPermissionMembers: 2,
  });
  runtime.registerStructure({ id: 'vh-1', name: 'Mall Hall', kind: 'vendor_hall', itemCap: 100, itemCount: 150 });
  assert.equal(runtime.getSnapshot().structures[0].overCap, true);

  const capRes = runtime.setItemCap('vh-1', 200);
  assert.equal(capRes.ok, true);
  assert.equal(capRes.itemCap, 200);
  assert.equal(capRes.overCap, false);

  for (const list of GUILD_HALL_PERMISSION_LISTS) {
    assert.equal(runtime.setPermission('vh-1', list, 'Luke', true).ok, true);
    assert.equal(runtime.setPermission('vh-1', list, 'Leia', true).ok, true);
    const full = runtime.setPermission('vh-1', list, 'Han', true);
    assert.equal(full.ok, false);
    assert.equal(full.reason, 'list_full');
  }

  assert.equal(runtime.setPermission('vh-1', 'admin', 'luke', false).ok, true);
  assert.deepEqual(runtime.getSnapshot().structures[0].permissions.admin, ['Leia']);
  assert.equal(runtime.setPermission('vh-1', 'bogus', 'Luke', true).reason, 'invalid_list');
  assert.equal(runtime.setItemCap('vh-1', Number.NaN).reason, 'invalid_item_cap');
  assert.equal(runtime.setItemCap('vh-1', GUILD_HALL_LIMITS.maxItemCap + 500).itemCap, GUILD_HALL_LIMITS.maxItemCap);
});

test('BUIO and GILD object baselines wire cleanly into runtime snapshots', () => {
  assert.equal(STRUCTURE_TAG_SCHEMA_STATUS.BUIO, true);
  assert.equal(STRUCTURE_TAG_SCHEMA_STATUS.GILD, true);
  assert.equal(STRUCTURE_TAG_SCHEMA_STATUS.indexIncludesBuio, true);
  assert.equal(STRUCTURE_TAG_SCHEMA_STATUS.indexIncludesGild, true);

  const runtime = createGuildHallMaintenanceRuntime({ nowMs: T0 });
  const buioPacket = buildBuio3(1001n, 'Rebel Citadel', { damageTaken: 250, maxHitPoints: 1000 });
  const gildPacket = buildGild3(2002n, 'Galactic Guild Registry', ['NOVA', 'CORR']);

  const r1 = runtime.registerStructure({
    id: 'citadel-1',
    kind: 'guild_hall',
    lots: 5,
    baselinePacket: buioPacket,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.structure.name, 'Rebel Citadel');
  assert.equal(r1.structure.condition, 75);
  assert.equal(r1.structure.tagName, 'BUIO');

  const r2 = runtime.registerStructure({
    id: 'guild-reg',
    kind: 'civic',
    lots: 0,
    baselinePacket: gildPacket,
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.structure.tagName, 'GILD');
  assert.deepEqual(runtime.getSnapshot().guildAbbrevs, ['CORR', 'NOVA']);
});

test('prototype-key guards, non-finite guards, deep-frozen snapshots, subscribe, and reset', () => {
  const runtime = createGuildHallMaintenanceRuntime({ nowMs: T0 });
  let notifications = 0;
  const unsub = runtime.subscribe(() => {
    notifications += 1;
  });

  // Prototype pollution attempts rejected
  for (const bad of ['__proto__', 'constructor', 'prototype', 'CONSTRUCTOR']) {
    assert.equal(runtime.registerStructure({ id: bad }).ok, false);
  }
  runtime.registerStructure({ id: 'safe-1', name: 'Safe Hall' });
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(runtime.setPermission('safe-1', 'admin', bad, true).reason, 'invalid_player');
    assert.equal(runtime.setPermission('safe-1', bad, 'Luke', true).reason, 'invalid_list');
  }

  // Non-finite guards
  assert.equal(runtime.setLotLimit(Number.NaN).reason, 'invalid_lot_limit');
  assert.equal(runtime.setLotLimit(Number.POSITIVE_INFINITY).reason, 'invalid_lot_limit');
  assert.equal(runtime.depositMaintenance('safe-1', Number.NaN).reason, 'invalid_amount');
  assert.equal(runtime.depositMaintenance('safe-1', Number.POSITIVE_INFINITY).reason, 'invalid_amount');
  assert.equal(runtime.depositMaintenance('safe-1', -10).reason, 'invalid_amount');
  assert.equal(runtime.tick(Number.NaN).reason, 'invalid_time');
  assert.equal(runtime.recordDecayTick(Number.NEGATIVE_INFINITY).reason, 'invalid_time');
  assert.equal(runtime.registerStructure({ id: 'bad-num', lots: Number.NaN }).reason, 'invalid_lots');

  // Deep-frozen snapshots
  const snap = runtime.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.structures), true);
  assert.equal(Object.isFrozen(snap.structures[0]), true);
  assert.equal(Object.isFrozen(snap.structures[0].permissions), true);
  assert.equal(Object.isFrozen(snap.structures[0].permissions.admin), true);
  assert.equal(Object.isFrozen(snap.ledger), true);
  assert.throws(() => {
    snap.structures[0].name = 'Tampered';
  }, TypeError);

  assert.ok(notifications >= 1);
  const beforeUnsub = notifications;
  unsub();
  unsub(); // idempotent
  runtime.depositMaintenance('safe-1', 100);
  assert.equal(notifications, beforeUnsub);

  const resetSnap = runtime.reset();
  assert.equal(resetSnap.structureCount, 0);
  assert.equal(resetSnap.usedLots, 0);
  assert.equal(resetSnap.ledger.length, 0);
});

test('mock-DOM mount supports tabs, lot meter, deposit/permission/pack actions, XSS safety, and idempotent destroy', () => {
  const { doc, container } = createMockDocument();
  const runtime = createGuildHallMaintenanceRuntime({ nowMs: T0, maxLots: 10 });
  const xssName = '<img src=x onerror=alert(1)> Hall';
  const xssPlayer = '<script>alert(1)</script>';
  runtime.registerStructure({
    id: 'hall-ui',
    name: xssName,
    kind: 'guild_hall',
    lots: 5,
    hourlyRate: 24,
    maintenanceBalance: 24 * 48,
    itemCap: 100,
    itemCount: 10,
  });

  const panel = mountGuildHallMaintenancePanel(container, runtime, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'guild-hall-maintenance');
  assert.equal(container.children.length, 1);

  // Lot meter + XSS safe textContent
  const lotLabel = panel.el.findAll((n) => n.dataset.role === 'lot-label')[0];
  assert.equal(lotLabel.textContent, '5 / 10 lots');
  const nameEl = panel.el.findAll((n) => n.dataset.role === 'structure-name')[0];
  assert.equal(nameEl.textContent, xssName);
  assert.equal(nameEl.children.length, 0);

  // Switch to Maintenance tab & deposit credits
  const maintTab = panel.el.findAll((n) => n.dataset.role === 'tab-button' && n.dataset.tabId === 'maintenance')[0];
  maintTab.dispatchEvent('click');
  const depositInput = panel.el.findAll((n) => n.dataset.role === 'deposit-input')[0];
  const depositBtn = panel.el.findAll((n) => n.dataset.role === 'deposit-btn')[0];
  depositInput.value = '240';
  depositBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().structures[0].maintenanceBalance, 24 * 58);

  // Switch to Permissions tab & add XSS payload player safely
  const permTab = panel.el.findAll((n) => n.dataset.role === 'tab-button' && n.dataset.tabId === 'permissions')[0];
  permTab.dispatchEvent('click');
  const permInput = panel.el.findAll((n) => n.dataset.role === 'perm-input')[0];
  const permAddBtn = panel.el.findAll((n) => n.dataset.role === 'perm-add-btn')[0];
  permInput.value = xssPlayer;
  permAddBtn.dispatchEvent('click');
  assert.deepEqual(runtime.getSnapshot().structures[0].permissions.admin, [xssPlayer]);
  const memberEl = panel.el.findAll((n) => n.dataset.role === 'perm-member')[0];
  assert.equal(memberEl.children[0].textContent, xssPlayer);
  assert.equal(memberEl.children[0].children.length, 0);

  // Update item cap via UI
  const capInput = panel.el.findAll((n) => n.dataset.role === 'cap-input')[0];
  const capBtn = panel.el.findAll((n) => n.dataset.role === 'cap-btn')[0];
  capInput.value = '300';
  capBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().structures[0].itemCap, 300);

  // Switch back to Structures tab & pack up
  const structsTab = panel.el.findAll((n) => n.dataset.role === 'tab-button' && n.dataset.tabId === 'structures')[0];
  structsTab.dispatchEvent('click');
  const packBtn = panel.el.findAll((n) => n.dataset.role === 'pack-btn')[0];
  packBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().structures[0].packed, true);
  assert.equal(panel.el.findAll((n) => n.dataset.role === 'lot-label')[0].textContent, '0 / 10 lots');

  // Idempotent destroy cleans up container and listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(maintTab.listenerCount('click'), 0);
  assert.equal(permTab.listenerCount('click'), 0);
  assert.equal(structsTab.listenerCount('click'), 0);
  // Safe no-op update after destroy
  panel.update(runtime.getSnapshot());
});

test('static checks confirm zero unsafe sinks, zero node:* imports, zero Buffer, and naming hygiene', () => {
  const libPath = fileURLToPath(new URL('../lib/parity/live-guild-hall-maintenance.js', import.meta.url));
  const uiPath = fileURLToPath(new URL('../public/parity-guild-hall-maintenance.js', import.meta.url));
  const testPath = fileURLToPath(new URL('./parity-live-guild-hall-maintenance.test.js', import.meta.url));

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const unsafeSinks = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function'];
  for (const sink of unsafeSinks) {
    assert.equal(uiSrc.includes(sink), false, `Unsafe sink in public/parity-guild-hall-maintenance.js: ${sink}`);
    assert.equal(libSrc.includes(sink), false, `Unsafe sink in lib/parity/live-guild-hall-maintenance.js: ${sink}`);
  }

  const nodeImportRe = /(?:from\s+['"]node:|import\s*\(\s*['"]node:)/;
  assert.equal(nodeImportRe.test(libSrc), false, 'lib module must have zero node:* imports');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public module must have zero node:* imports');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib module must not reference Buffer');
  assert.equal(/\bBuffer\b/.test(uiSrc), false, 'public module must not reference Buffer');

  const bannedTerm = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  assert.equal(bannedTerm.test(libSrc), false, 'banned term in lib module');
  assert.equal(bannedTerm.test(uiSrc), false, 'banned term in public module');
  assert.equal(bannedTerm.test(testSrc), false, 'banned term in test module');

  // Verify DAY_MS constant used implicitly by ensuring 1 day = 24h math sanity
  assert.equal(DAY_MS / HOUR_MS, 24);
});
