import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
  OBJECT_TAGS,
  SET_DELTA_CMDS,
  VECTOR_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';
import { SHIP_OBJECT_TAGS } from '../lib/parity/object-baselines-ship.js';
import {
  PERMISSION_LISTS,
  computeMaintenanceRunway,
  createHousingRuntime,
} from '../lib/parity/live-housing-structures.js';
import { mountHousingPanel } from '../public/parity-housing-structures.js';

const cat = (...parts) => Buffer.concat(parts);
const u8 = (n) => Buffer.of(n & 0xff);
const i8 = (n) => {
  const b = Buffer.alloc(1);
  b.writeInt8(n);
  return b;
};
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
const adVec = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adSet = (rev, items) => cat(u32(items.length), u32(rev), ...items);
const adMap = (rev, entries) =>
  cat(u32(entries.length), u32(rev), ...entries.map(([k, v]) => cat(u8(MAP_DELTA_CMDS.ADD), k, v)));

const env = (msgName, target, wireTag, packageId, payload) =>
  cat(
    u16(5),
    u32(opcode(msgName)),
    id64(target),
    Buffer.from(wireTag, 'ascii'),
    u8(packageId),
    u32(payload.length),
    payload,
  );
const baseMsg = (target, wireTag, packageId, fields) =>
  env('BaselinesMessage', target, wireTag, packageId, cat(u16(fields.length), ...fields));
const deltaMsg = (target, wireTag, packageId, entries) =>
  env(
    'DeltasMessage',
    target,
    wireTag,
    packageId,
    cat(u16(entries.length), ...entries.map(([idx, buf]) => cat(u16(idx), buf))),
  );

function writeWireMessage(name, memberCount, parts = []) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(memberCount, 0);
  header.writeUInt32LE(opcode(name), 2);
  return Buffer.concat([header, ...parts]);
}

function client3(name, volume = 1) {
  return [f32(1.0), stringId('obj_n', 0, 'item'), wide(name), i32(volume)];
}

function client6() {
  return [u32(7), stringId('obj_d', 0, 'desc')];
}

function tangible3(name, { count = 1, condition = 0, damageTaken = 0, maxHitPoints = 1000, volume = 1 } = {}) {
  return [
    ...client3(name, volume),
    u32(0),
    i32(0),
    str(''),
    adSet(0, []),
    i32(condition),
    i32(count),
    i32(damageTaken),
    i32(maxHitPoints),
    u8(1),
  ];
}

function tangible6({ accessIds = [], guildIds = [] } = {}) {
  return [
    ...client6(),
    u8(0),
    adSet(0, []),
    u32(0),
    adSet(1, accessIds.map((id) => id64(id))),
    adSet(1, guildIds.map((g) => i32(g))),
    adMap(0, []),
  ];
}

function makeMockDocument() {
  const forbidHtml = (prop) => () => {
    throw new Error(`Forbidden DOM property accessed: ${prop}`);
  };

  function makeNode(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      get firstChild() {
        return this.children[0] ?? null;
      },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
          this.children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      replaceChildren(...next) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        for (const c of next) this.appendChild(c);
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(type) {
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn({ type, target: this });
        }
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      findAll(predicate, out = []) {
        if (predicate(this)) out.push(this);
        for (const c of this.children) c.findAll(predicate, out);
        return out;
      },
    };
    Object.defineProperty(node, 'innerHTML', { get: forbidHtml('innerHTML'), set: forbidHtml('innerHTML') });
    Object.defineProperty(node, 'outerHTML', { get: forbidHtml('outerHTML'), set: forbidHtml('outerHTML') });
    Object.defineProperty(node, 'insertAdjacentHTML', { get: forbidHtml('insertAdjacentHTML') });
    return node;
  }

  return {
    createElement(tag) {
      return makeNode(tag);
    },
  };
}

test('ingests real binary BUIO, INSO, FCYT, and STAO baselines and deltas', () => {
  const runtime = createHousingRuntime({ maxLots: 10 });

  // BUIO 3/6 + delta on accessList (field index 5 in BUIO_SHARED_NP)
  const buio3 = baseMsg('1001', OBJECT_TAGS.BUIO, BASELINE_PACKAGE_IDS.SHARED, tangible3('Cantina Hall', { maxHitPoints: 5000 }));
  const buio6 = baseMsg('1001', OBJECT_TAGS.BUIO, BASELINE_PACKAGE_IDS.SHARED_NP, tangible6({ accessIds: ['9001'] }));
  const buio6Delta = deltaMsg('1001', OBJECT_TAGS.BUIO, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [5, cat(u32(1), u32(2), u8(SET_DELTA_CMDS.INSERT), id64('9002'))],
  ]);

  assert.equal(runtime.applyPacket(buio3).tagName, 'BUIO');
  assert.equal(runtime.applyPacket(buio6).packageId, 6);
  assert.equal(runtime.applyPacket(buio6Delta).type, 'DeltasMessage');

  // INSO 3/7 + delta on extractionRateCur (8) and hopperContents (13)
  const inso3 = baseMsg('2001', OBJECT_TAGS.INSO, BASELINE_PACKAGE_IDS.SHARED, [
    ...tangible3('Ore Harvester'),
    u8(1),
    f32(480.0),
    f32(10.0),
  ]);
  const inso7 = baseMsg('2001', OBJECT_TAGS.INSO, BASELINE_PACKAGE_IDS.UI, [
    u8(1),
    adVec(1, [id64('601')]),
    adVec(1, [id64('602')]),
    adVec(1, [str('Doonium')]),
    adVec(1, [str('iron')]),
    id64('601'),
    u8(1),
    i32(18),
    f32(12.5),
    f32(14.0),
    f32(250.0),
    i32(10000),
    u8(1),
    adVec(1, [cat(id64('602'), f32(250.0))]),
    i8(95),
  ]);
  const inso7Delta = deltaMsg('2001', OBJECT_TAGS.INSO, BASELINE_PACKAGE_IDS.UI, [
    [8, f32(16.0)],
    [13, cat(u32(1), u32(2), u8(VECTOR_DELTA_CMDS.SET), u16(0), id64('602'), f32(325.0))],
  ]);

  assert.equal(runtime.applyPacket(inso3).tagName, 'INSO');
  assert.equal(runtime.applyPacket(inso7).packageId, 7);
  assert.equal(runtime.applyPacket(inso7Delta).type, 'DeltasMessage');

  // FCYT 3/6 + delta on count (field 9 in TANGIBLE_OBJECT_PKG_3) and accessList (field 5 in PKG_6)
  const fcyt3 = baseMsg('3001', SHIP_OBJECT_TAGS.FCYT, BASELINE_PACKAGE_IDS.SHARED, tangible3('Armor Factory', { count: 25, volume: 2 }));
  const fcyt6 = baseMsg('3001', SHIP_OBJECT_TAGS.FCYT, BASELINE_PACKAGE_IDS.SHARED_NP, tangible6({ accessIds: ['777'] }));
  const fcyt3Delta = deltaMsg('3001', SHIP_OBJECT_TAGS.FCYT, BASELINE_PACKAGE_IDS.SHARED, [
    [9, i32(40)],
  ]);
  const fcyt6Delta = deltaMsg('3001', SHIP_OBJECT_TAGS.FCYT, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [5, cat(u32(1), u32(2), u8(SET_DELTA_CMDS.INSERT), id64('778'))],
  ]);

  assert.equal(runtime.applyPacket(fcyt3).objectType, 'FCYT');
  assert.equal(runtime.applyPacket(fcyt6).decoded, true);
  assert.equal(runtime.applyPacket(fcyt3Delta).type, 'DeltasMessage');
  assert.equal(runtime.applyPacket(fcyt6Delta).type, 'DeltasMessage');

  // STAO 3/6
  const stao3 = baseMsg('4001', SHIP_OBJECT_TAGS.STAO, BASELINE_PACKAGE_IDS.SHARED, client3('Signpost', 0));
  const stao6 = baseMsg('4001', SHIP_OBJECT_TAGS.STAO, BASELINE_PACKAGE_IDS.SHARED_NP, client6());
  assert.equal(runtime.applyPacket(stao3).objectType, 'STAO');
  assert.equal(runtime.applyPacket(stao6).decoded, true);

  const snap = runtime.getSnapshot();
  assert.equal(snap.structures.length, 4);
  assert.equal(snap.lotUsage.used, 4); // BUIO(2) + INSO(1) + FCYT(1) + STAO(0)

  const buio = snap.structures.find((s) => s.id === '1001');
  assert.equal(buio.name, 'Cantina Hall');
  assert.equal(buio.maxHitPoints, 5000);
  assert.deepEqual(buio.accessList, ['9001', '9002']);

  const inso = snap.structures.find((s) => s.id === '2001');
  assert.equal(inso.activated, true);
  assert.equal(inso.power, 480);
  assert.equal(inso.powerRunway.hours, 48);
  assert.equal(inso.extractionRateCur, 16);
  assert.equal(inso.hopperContents[0].quantity, 325);
  assert.equal(inso.condition, 95);

  const fcyt = snap.structures.find((s) => s.id === '3001');
  assert.deepEqual(fcyt.accessList, ['777', '778']);
  const crate = runtime.inspectFactoryCrate('3001');
  assert.equal(crate.name, 'Armor Factory');
  assert.equal(crate.count, 40);
  assert.equal(crate.volume, 2);

  const stao = snap.structures.find((s) => s.id === '4001');
  assert.equal(stao.kind, 'static');
  assert.equal(stao.lots, 0);

  // Invalid / truncated packet is counted safely without throwing.
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2])), undefined);
  assert.equal(runtime.getSnapshot().stats.invalidPackets, 1);
});

test('PermissionListCreateMessage wire packet updates active structure and nearby people', () => {
  const runtime = createHousingRuntime();
  runtime.upsertStructure({ id: 'h1', kind: 'building', name: 'Naboo Villa', lots: 2 });

  const pkt = writeWireMessage('PermissionListCreateMessage', 4, [
    u32(2),
    wide('Alice'),
    wide('__proto__'),
    u32(2),
    wide('Bob'),
    wide('Cara'),
    wide('admin'),
  ]);
  const parsed = runtime.applyPacket(pkt);
  assert.equal(parsed.type, 'PermissionListCreateMessage');

  const snap = runtime.getSnapshot();
  assert.deepEqual(snap.structures[0].permissions.ADMIN, ['Alice']);
  assert.deepEqual(snap.lastPermissionPrompt.nearbyPeople, ['Bob', 'Cara']);
  assert.equal(snap.lastPermissionPrompt.listName, 'ADMIN');
});

test('maintenance runway and lot usage math handle edge cases deterministically', () => {
  assert.deepEqual(PERMISSION_LISTS, ['ADMIN', 'ENTRY', 'BAN', 'HOPPER']);

  const normal = computeMaintenanceRunway(2400, 50);
  assert.equal(normal.hours, 48);
  assert.equal(normal.days, 2);
  assert.equal(normal.depleted, false);
  assert.equal(normal.low, false);

  const low = computeMaintenanceRunway(500, 50);
  assert.equal(low.hours, 10);
  assert.equal(low.low, true);
  assert.equal(low.depleted, false);

  const depleted = computeMaintenanceRunway(0, 25);
  assert.equal(depleted.hours, 0);
  assert.equal(depleted.depleted, true);
  assert.equal(depleted.low, true);

  const free = computeMaintenanceRunway(100, 0);
  assert.equal(free.hours, null);
  assert.equal(free.days, null);
  assert.equal(free.infinite, true);
  assert.equal(free.depleted, false);

  const bad = computeMaintenanceRunway(-10, Number.NaN);
  assert.equal(bad.credits, 0);
  assert.equal(bad.ratePerHour, 0);
  assert.equal(bad.hours, null);
  assert.equal(bad.days, null);
  assert.equal(bad.infinite, true);

  const runtime = createHousingRuntime({ maxLots: 5 });
  runtime.upsertStructure({ id: 's1', kind: 'building', name: 'Guild Hall', lots: 4 });
  runtime.upsertStructure({ id: 's2', kind: 'installation', name: 'Miner', lots: 3 });
  const lots = runtime.computeLotUsage();
  assert.equal(lots.used, 7);
  assert.equal(lots.max, 5);
  assert.equal(lots.remaining, 0);
  assert.equal(lots.overLimit, true);
  assert.equal(lots.ratio, 1);
});

test('permission lists enforce prototype-pollution safety, dedup, and member cap', () => {
  const runtime = createHousingRuntime({ maxPermissionMembers: 3 });
  assert.equal(runtime.upsertStructure({ id: '__proto__', name: 'Evil' }), null);
  assert.equal(runtime.upsertStructure({ id: 'constructor', name: 'Evil' }), null);
  assert.equal(runtime.upsertStructure({ id: 'prototype', name: 'Evil' }), null);

  runtime.upsertStructure({
    id: 'house_1',
    name: 'Safe House',
    permissions: {
      ADMIN: ['Alpha', 'alpha', '__proto__', 'constructor', 'prototype', 'Beta', 'Gamma', 'Delta'],
    },
  });

  const snap = runtime.getSnapshot();
  assert.equal(Object.getPrototypeOf(snap.structures[0].permissions), null);
  assert.deepEqual(snap.structures[0].permissions.ADMIN, ['Alpha', 'Beta', 'Gamma']);

  assert.equal(runtime.setPermissionList('__proto__', 'ADMIN', ['X']).ok, false);
  assert.equal(runtime.setPermissionList('house_1', '__proto__', ['X']).ok, false);
  assert.equal(runtime.setPermissionList('house_1', 'UNKNOWN', ['X']).ok, false);
  assert.equal(runtime.setPermissionList('missing', 'ENTRY', ['X']).ok, false);

  const res = runtime.setPermissionList('house_1', 'hopper', ['One', 'one', 'Two', '__proto__', 'Three', 'Four']);
  assert.equal(res.ok, true);
  assert.equal(res.listName, 'HOPPER');
  assert.deepEqual(res.members, ['One', 'Two', 'Three']);
  assert.equal(res.truncated, true);
  assert.equal(res.rejected, 1);
  assert.equal(Object.prototype.polluted, undefined);
});

test('factory crate inspect and split enforce strict bounds and crate cap', () => {
  const runtime = createHousingRuntime({
    maxCrates: 2,
    crates: [
      {
        id: 'crate_1',
        name: 'Composite Crate',
        count: 10,
        maxCount: 25,
        schematicName: 'Composite Armor',
        serial: 'SER-1',
        volume: 1,
        attributes: [{ name: 'kinetic', value: '80%' }],
      },
    ],
  });

  assert.equal(runtime.inspectFactoryCrate('__proto__'), null);
  assert.equal(runtime.inspectFactoryCrate('missing'), null);
  assert.equal(runtime.splitFactoryCrate('__proto__', 2).error, 'invalid_id');
  assert.equal(runtime.splitFactoryCrate('missing', 2).error, 'not_found');
  assert.equal(runtime.splitFactoryCrate('crate_1', 0).error, 'invalid_count');
  assert.equal(runtime.splitFactoryCrate('crate_1', -3).error, 'invalid_count');
  assert.equal(runtime.splitFactoryCrate('crate_1', 1.5).error, 'invalid_count');
  assert.equal(runtime.splitFactoryCrate('crate_1', Number.NaN).error, 'invalid_count');
  assert.equal(runtime.splitFactoryCrate('crate_1', 10).error, 'out_of_bounds');
  assert.equal(runtime.splitFactoryCrate('crate_1', 15).error, 'out_of_bounds');

  const ok = runtime.splitFactoryCrate('crate_1', 4);
  assert.equal(ok.ok, true);
  assert.equal(ok.source.count, 6);
  assert.equal(ok.created.count, 4);
  assert.equal(ok.created.attributes[0].value, '80%');

  // Crate cap reached (2/2).
  assert.equal(runtime.splitFactoryCrate('crate_1', 1).error, 'crate_cap');
});

test('mountHousingPanel renders pure DOM, handles edits/splits live, and destroys cleanly', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const runtime = createHousingRuntime({
    maxLots: 10,
    structures: [
      {
        id: 'b_1',
        kind: 'building',
        name: 'Mos Eisley Cantina',
        lots: 3,
        maintenanceCredits: 1200,
        maintenanceRatePerHour: 25,
        power: 300,
        powerRate: 10,
        permissions: { ADMIN: ['Luke'], ENTRY: [], BAN: [], HOPPER: [] },
      },
    ],
    crates: [
      {
        id: 'c_1',
        name: 'Stimpack Crate',
        count: 12,
        maxCount: 25,
        schematicName: 'Stim B',
        volume: 1,
      },
    ],
  });

  const panel = mountHousingPanel(container, runtime, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'housing-structures');
  assert.equal(container.children.length, 1);

  const lotLabel = panel.el.findAll((n) => n.dataset.role === 'lot-label')[0];
  assert.match(lotLabel.textContent, /3 \/ 10 lots/);

  const structRows = panel.el.findAll((n) => n.dataset.role === 'structure-row');
  assert.equal(structRows.length, 1);
  assert.match(structRows[0].findAll((n) => n.className === 'parity-structure-maint')[0].textContent, /2\.0d \(48h\)/);

  // Add permission member via UI input + Add button
  const permInput = panel.el.findAll((n) => n.dataset.role === 'perm-input')[0];
  const permAdd = panel.el.findAll((n) => n.dataset.role === 'perm-add')[0];
  permInput.value = 'Leia';
  permAdd.dispatchEvent('click');
  assert.deepEqual(runtime.getSnapshot().structures[0].permissions.ADMIN, ['Luke', 'Leia']);

  // Remove member via Remove button
  const removeButtons = panel.el.findAll((n) => n.dataset.role === 'perm-remove');
  assert.equal(removeButtons.length, 2);
  removeButtons[0].dispatchEvent('click');
  assert.deepEqual(runtime.getSnapshot().structures[0].permissions.ADMIN, ['Leia']);

  // Switch to HOPPER tab
  const hopperTab = panel.el.findAll((n) => n.dataset.role === 'perm-tab' && n.dataset.listName === 'HOPPER')[0];
  hopperTab.dispatchEvent('click');
  assert.match(panel.el.findAll((n) => n.dataset.role === 'perm-target')[0].textContent, /HOPPER/);

  // Split crate via UI input + Split button
  const splitInput = panel.el.findAll((n) => n.dataset.role === 'crate-split-input')[0];
  const splitBtn = panel.el.findAll((n) => n.dataset.role === 'crate-split-button')[0];
  splitInput.value = '5';
  splitBtn.dispatchEvent('click');
  assert.equal(runtime.inspectFactoryCrate('c_1').count, 7);
  assert.equal(runtime.getSnapshot().crates.length, 2);

  // Destroy is idempotent and detaches node + listeners.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(permAdd.listenerCount('click'), 0);
  assert.equal(splitBtn.listenerCount('click'), 0);
});

test('static sink check confirms zero HTML-injection, eval, or node-only imports', () => {
  const uiPath = fileURLToPath(new URL('../public/parity-housing-structures.js', import.meta.url));
  const libPath = fileURLToPath(new URL('../lib/parity/live-housing-structures.js', import.meta.url));
  const uiSrc = readFileSync(uiPath, 'utf8');
  const libSrc = readFileSync(libPath, 'utf8');
  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(forbidden), false, `Forbidden sink in public/parity-housing-structures.js: ${forbidden}`);
    assert.equal(libSrc.includes(forbidden), false, `Forbidden sink in lib/parity/live-housing-structures.js: ${forbidden}`);
  }
  const nodeImportRe = /(?:from\s+['"]node:|import\s*\(\s*['"]node:)/;
  assert.equal(nodeImportRe.test(libSrc), false, 'lib/parity/live-housing-structures.js must stay browser-safe');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public/parity-housing-structures.js must stay browser-safe');
});
