import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTROLLER_WAVE6_CODES,
  encodeAttachScript,
  encodeDetachScript,
} from '../lib/parity/controller-wave6.js';
import {
  CONTROLLER_WAVE4_CODES,
  encodeStaticLootItemData,
} from '../lib/parity/controller-wave4.js';
import {
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import { getParityControllerOwner } from '../lib/parity/index.js';
import { SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import {
  STATIC_LOOT_SCRIPTS_CODES,
  STATIC_LOOT_SCRIPTS_CODE_LIST,
  STATIC_LOOT_SCRIPTS_LIMITS,
  STATIC_LOOT_SCRIPTS_TABS,
  createStaticLootScriptsRuntime,
} from '../lib/parity/live-static-loot-scripts.js';
import { mountStaticLootScriptsPanel } from '../public/parity-static-loot-scripts.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.hidden = false;
    this.disabled = false;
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
    const parts = [];
    if (this.textContent) parts.push(this.textContent);
    for (const child of this.children) parts.push(child.allText());
    return parts.join(' ');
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

function makeControllerPacket(code, target, rawPayload, value = 0) {
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code,
    target,
    value,
    rawPayload,
  });
}

function asOffsetUint8Array(buf) {
  const backing = new ArrayBuffer(buf.length + 11);
  const view = new Uint8Array(backing, 5, buf.length);
  view.set(buf);
  return view;
}

test('wires canonical CM_attachScript (313), CM_detachScript (314), and CM_staticLootItemData (1211) codes and owners', () => {
  assert.equal(STATIC_LOOT_SCRIPTS_CODES.CM_attachScript, 313);
  assert.equal(STATIC_LOOT_SCRIPTS_CODES.CM_detachScript, 314);
  assert.equal(STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData, 1211);
  assert.equal(STATIC_LOOT_SCRIPTS_CODES.CM_attachScript, CONTROLLER_WAVE6_CODES.CM_attachScript);
  assert.equal(STATIC_LOOT_SCRIPTS_CODES.CM_detachScript, CONTROLLER_WAVE6_CODES.CM_detachScript);
  assert.equal(STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData, CONTROLLER_WAVE4_CODES.CM_staticLootItemData);
  assert.deepEqual([...STATIC_LOOT_SCRIPTS_CODE_LIST], [313, 314, 1211]);
  assert.deepEqual([...STATIC_LOOT_SCRIPTS_TABS], ['catalog', 'scripts', 'log']);
  assert.equal(getParityControllerOwner(313), 'controller-wave6');
  assert.equal(getParityControllerOwner(314), 'controller-wave6');
  assert.equal(getParityControllerOwner(1211), 'controller-wave4');
  assert.equal(SAFE_KEY_RE.test('min_damage'), true);
});

test('real binary ObjControllerMessage round-trips for 313, 314, and 1211 including offset Uint8Array views', () => {
  let tick = 1000;
  const rt = createStaticLootScriptsRuntime({ clock: () => ++tick });

  // 313 CM_attachScript via binary packet
  const attachPkt = makeControllerPacket(
    313,
    '9001001',
    encodeAttachScript({ text: 'systems.combat.combat_manager' }),
    1.5,
  );
  const attachRes = rt.applyPacket(asOffsetUint8Array(attachPkt));
  assert.equal(attachRes.ok, true);
  assert.equal(attachRes.code, 313);
  assert.equal(attachRes.type, 'CM_attachScript');
  assert.equal(attachRes.objectId, '9001001');
  assert.equal(attachRes.script, 'systems.combat.combat_manager');
  assert.equal(attachRes.changed, true);
  assert.deepEqual([...rt.getAttachedScripts('9001001')], ['systems.combat.combat_manager']);

  // Second attach on same object
  const attach2 = makeControllerPacket(
    313,
    '9001001',
    encodeAttachScript({ text: 'ai.creature_combat' }),
  );
  assert.equal(rt.applyPacket(attach2).ok, true);
  assert.deepEqual([...rt.getAttachedScripts('9001001')], [
    'ai.creature_combat',
    'systems.combat.combat_manager',
  ]);

  // 314 CM_detachScript via binary packet
  const detachPkt = makeControllerPacket(
    314,
    '9001001',
    encodeDetachScript({ text: 'systems.combat.combat_manager' }),
  );
  const detachRes = rt.applyPacket(asOffsetUint8Array(detachPkt));
  assert.equal(detachRes.ok, true);
  assert.equal(detachRes.code, 314);
  assert.equal(detachRes.type, 'CM_detachScript');
  assert.equal(detachRes.changed, true);
  assert.deepEqual([...rt.getAttachedScripts('9001001')], ['ai.creature_combat']);

  // 1211 CM_staticLootItemData via binary packet (JSON, delimited, and .iff template string)
  const lootPayload = encodeStaticLootItemData({
    items: [
      JSON.stringify({
        id: 'rifle_e11_rare',
        name: 'E-11 Marksman Carbine',
        template: 'object/tangible/weapon/rifle_e11.iff',
        tier: 'rare',
        description: 'Calibrated imperial barrel.',
        stackSize: 1,
        minLevel: 40,
        weight: 3.5,
        value: 15000,
        stats: { min_damage: 145, max_damage: 290, speed: 2.1 },
        attributes: { element: 'energy', certification: 'rifle_marksman' },
      }),
      'id=krayt_pearl|name=Krayt Dragon Pearl|template=object/tangible/loot/misc/krayt_pearl.iff|tier=epic|stat.power=120|attr.origin=tatooine|value=42000',
      'object/tangible/loot/misc/shared_holocron_splinter.iff',
    ],
  });
  const lootPkt = makeControllerPacket(1211, '7777001', lootPayload);
  const lootRes = rt.applyPacket(asOffsetUint8Array(lootPkt));
  assert.equal(lootRes.ok, true);
  assert.equal(lootRes.code, 1211);
  assert.equal(lootRes.type, 'CM_staticLootItemData');
  assert.equal(lootRes.insertedCount, 3);
  assert.equal(lootRes.updatedCount, 0);

  const catalog = rt.getLootCatalog();
  assert.equal(catalog.length, 3);

  const pearl = catalog.find((item) => item.id === 'krayt_pearl');
  assert.ok(pearl);
  assert.equal(pearl.name, 'Krayt Dragon Pearl');
  assert.equal(pearl.tier, 'epic');
  assert.equal(pearl.stats.power, 120);
  assert.equal(pearl.attributes.origin, 'tatooine');
  assert.equal(pearl.value, 42000);
  assert.equal(pearl.sourceObjectId, '7777001');

  const rifle = catalog.find((item) => item.id === 'rifle_e11_rare');
  assert.ok(rifle);
  assert.equal(rifle.stats.min_damage, 145);
  assert.equal(rifle.stats.max_damage, 290);
  assert.equal(rifle.attributes.element, 'energy');

  const splinter = catalog.find((item) => item.template.includes('shared_holocron_splinter.iff'));
  assert.ok(splinter);
  assert.equal(splinter.name, 'holocron splinter');

  const snap = rt.getSnapshot();
  assert.equal(snap.stats.packetsApplied, 4);
  assert.equal(snap.stats.attachCount, 2);
  assert.equal(snap.stats.detachCount, 1);
  assert.equal(snap.stats.catalogUpdates, 1);
  assert.equal(snap.stats.historyCount, 4);
});

test('attach/detach idempotence, per-object isolation, loot upsert, and clearHistory', () => {
  const rt = createStaticLootScriptsRuntime();

  assert.equal(rt.applyMessage({ code: 313, target: '101', text: 'item.loot.box' }).changed, true);
  const dup = rt.applyMessage({ code: 313, target: '101', text: 'item.loot.box' });
  assert.equal(dup.ok, true);
  assert.equal(dup.changed, false);
  assert.equal(dup.duplicate, true);
  assert.deepEqual([...rt.getAttachedScripts('101')], ['item.loot.box']);

  // Object isolation
  assert.equal(rt.applyMessage({ code: 313, target: '202', text: 'npc.vendor' }).changed, true);
  assert.deepEqual([...rt.getAttachedScripts('101')], ['item.loot.box']);
  assert.deepEqual([...rt.getAttachedScripts('202')], ['npc.vendor']);

  // Missing detach is idempotent
  const miss = rt.applyMessage({ code: 314, target: '101', text: 'does.not.exist' });
  assert.equal(miss.ok, true);
  assert.equal(miss.changed, false);
  assert.equal(miss.missing, true);

  // Removing last script removes empty object entry
  const rem = rt.applyMessage({ code: 314, target: '101', text: 'item.loot.box' });
  assert.equal(rem.ok, true);
  assert.equal(rem.changed, true);
  assert.deepEqual([...rt.getAttachedScripts('101')], []);
  assert.equal(rt.getSnapshot().stats.objectCount, 1);

  // Loot catalog upsert updates existing ID instead of duplicating
  assert.equal(rt.applyMessage({
    type: 'CM_staticLootItemData',
    items: [{ id: 'badge_core', name: 'Core Badge v1', tier: 'common', stats: { rank: 1 } }],
  }).insertedCount, 1);
  const upd = rt.applyMessage({
    type: 'CM_staticLootItemData',
    items: [{ id: 'badge_core', name: 'Core Badge v2', tier: 'rare', stats: { rank: 2 } }],
  });
  assert.equal(upd.insertedCount, 0);
  assert.equal(upd.updatedCount, 1);
  assert.equal(rt.getLootCatalog().length, 1);
  assert.equal(rt.getLootCatalog()[0].name, 'Core Badge v2');
  assert.equal(rt.getLootCatalog()[0].stats.rank, 2);

  assert.equal(rt.getSnapshot().stats.duplicateAttaches, 1);
  assert.equal(rt.getSnapshot().stats.missingDetaches, 1);

  const cleared = rt.clearHistory();
  assert.equal(cleared.ok, true);
  assert.equal(cleared.cleared, 7);
  assert.equal(rt.getSnapshot().history.length, 0);
  assert.equal(rt.getLootCatalog().length, 1);
  assert.deepEqual([...rt.getAttachedScripts('202')], ['npc.vendor']);
});

test('guards against prototype keys, non-finite numbers, invalid SAFE_KEY_RE, malformed packets, and enforces bounded caps & immutability', () => {
  const rt = createStaticLootScriptsRuntime({
    maxObjects: 2,
    maxScriptsPerObject: 2,
    maxLootItems: 2,
    maxHistory: 3,
    maxSubscribers: 2,
  });

  // Prototype-pollution guards
  assert.equal(rt.applyMessage({ code: 313, target: '10', text: '__proto__' }).ok, false);
  assert.equal(rt.applyMessage({ code: 313, target: '10', text: 'constructor' }).ok, false);
  assert.equal(rt.applyMessage({ code: 313, target: '10', text: 'prototype' }).ok, false);

  const protoLootJson = '{"id":"x","name":"bad","__proto__":{"polluted":true}}';
  assert.equal(rt.applyMessage({ code: 1211, items: [protoLootJson] }).ok, false);
  assert.equal(({}).polluted, undefined);

  const protoMsg = JSON.parse('{"code":313,"target":"10","text":"ok","__proto__":{"p":1}}');
  assert.equal(rt.applyMessage(protoMsg).ok, false);

  const protoFilter = JSON.parse('{"query":"x","__proto__":{"p":1}}');
  assert.equal(rt.setFilter(protoFilter).ok, false);

  // SAFE_KEY_RE & non-finite guards
  assert.equal(rt.applyMessage({
    code: 1211,
    items: [{ id: 'bad_key', name: 'Bad', stats: { 'bad key!': 1 } }],
  }).code, 'invalid_stat_key');
  assert.equal(rt.applyMessage({
    code: 1211,
    items: [{ id: 'nan_stat', name: 'NaN', stats: { dmg: Number.NaN } }],
  }).code, 'non_finite_stat_value');
  assert.equal(rt.applyMessage({
    code: 1211,
    items: [{ id: 'inf_stat', name: 'Inf', stats: { dmg: Number.POSITIVE_INFINITY } }],
  }).code, 'non_finite_stat_value');
  assert.equal(rt.applyMessage({
    code: 1211,
    items: [{ id: 'inf_val', name: 'InfVal', value: Number.NEGATIVE_INFINITY }],
  }).code, 'non_finite_number');
  assert.equal(rt.applyMessage({
    code: 313,
    target: '10',
    text: 'valid.script',
    value: Number.NaN,
  }).code, 'non_finite_value');

  // Non-finite header float in raw ObjControllerMessage packet
  const badFloatPkt = Buffer.from(makeControllerPacket(313, '10', encodeAttachScript({ text: 'a.b' }), 0));
  badFloatPkt.writeFloatLE(Number.NaN, 22);
  assert.equal(rt.applyPacket(badFloatPkt).code, 'non_finite_value');

  // Malformed / unsupported packets
  assert.equal(rt.applyPacket(null).code, 'invalid_packet');
  assert.equal(rt.applyPacket(new Uint8Array(3)).code, 'invalid_packet');
  const wrongOp = Buffer.alloc(26);
  wrongOp.writeUInt16LE(5, 0);
  wrongOp.writeUInt32LE((OBJ_CONTROLLER_MESSAGE_OPCODE ^ 0x1234) >>> 0, 2);
  assert.equal(rt.applyPacket(wrongOp).code, 'protocol_error');
  const wrongMembers = Buffer.alloc(26);
  wrongMembers.writeUInt16LE(4, 0);
  wrongMembers.writeUInt32LE(OBJ_CONTROLLER_MESSAGE_OPCODE, 2);
  assert.equal(rt.applyPacket(wrongMembers).code, 'protocol_error');
  const unsupportedCode = makeControllerPacket(1212, '10', Buffer.alloc(4));
  assert.equal(rt.applyPacket(unsupportedCode).code, 'unsupported_controller_code');

  // Bounded caps: scripts per object & objects & loot items & history
  assert.equal(rt.applyMessage({ code: 313, target: '1', text: 's1' }).ok, true);
  assert.equal(rt.applyMessage({ code: 313, target: '1', text: 's2' }).ok, true);
  assert.equal(rt.applyMessage({ code: 313, target: '1', text: 's3' }).code, 'script_limit_reached');

  assert.equal(rt.applyMessage({ code: 313, target: '2', text: 's1' }).ok, true);
  assert.equal(rt.applyMessage({ code: 313, target: '3', text: 's1' }).ok, true);
  assert.equal(rt.getSnapshot().stats.objectCount, 2);
  assert.deepEqual([...rt.getAttachedScripts('1')], []);

  assert.equal(rt.applyMessage({
    code: 1211,
    items: [
      { id: 'item_a', name: 'A' },
      { id: 'item_b', name: 'B' },
      { id: 'item_c', name: 'C' },
    ],
  }).ok, true);
  assert.equal(rt.getLootCatalog().length, 2);
  assert.equal(rt.getSnapshot().history.length, 3);
  assert.equal(rt.getSnapshot().limits.maxObjects, 2);
  assert.ok(STATIC_LOOT_SCRIPTS_LIMITS.maxLootItemsCap >= 256);

  // Subscriber isolation & cap
  let seen = 0;
  const unsub1 = rt.subscribe(() => { throw new Error('boom'); });
  const unsub2 = rt.subscribe(() => { seen += 1; });
  const unsub3 = rt.subscribe(() => { seen += 100; }); // dropped due to maxSubscribers=2
  assert.equal(rt.selectObject('2').ok, true);
  assert.equal(seen, 1);
  unsub1();
  unsub2();
  unsub3();

  // Deep-frozen immutability
  const snap = rt.getSnapshot();
  assert.throws(() => { snap.version = 999; }, TypeError);
  assert.throws(() => { snap.catalog.push({}); }, TypeError);
  assert.throws(() => { snap.stats.packetsApplied = 999; }, TypeError);
  assert.throws(() => { snap.history.push({}); }, TypeError);
  assert.throws(() => { snap.catalog[0].name = 'mutated'; }, TypeError);
  assert.throws(() => { snap.catalog[0].stats.foo = 1; }, TypeError);
});

test('selectObject, setFilter, and reset behavior', () => {
  const rt = createStaticLootScriptsRuntime();
  rt.applyMessage({
    code: 1211,
    items: [
      { id: 'alpha', name: 'Alpha Blade', tier: 'rare', stats: { dmg: 50 } },
      { id: 'beta', name: 'Beta Shield', tier: 'common', stats: { armor: 80 } },
    ],
  });
  rt.applyMessage({ code: 313, target: '500', text: 'weapon.melee' });
  rt.applyMessage({ code: 313, target: '600', text: 'armor.shield' });

  assert.equal(rt.selectObject('bad-id').ok, false);
  assert.equal(rt.selectObject('600').selectedObjectId, '600');
  assert.deepEqual([...rt.getSnapshot().selectedObjectScripts], ['armor.shield']);

  assert.equal(rt.setFilter({ tab: 'invalid' }).ok, false);
  assert.equal(rt.setFilter({ objectId: 'not-a-number' }).ok, false);
  assert.equal(rt.setFilter({ query: 'beta', tier: 'common', tab: 'log', objectId: '600' }).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.filteredCatalog.length, 1);
  assert.equal(snap.filteredCatalog[0].id, 'beta');
  assert.equal(snap.filter.tab, 'log');
  assert.equal(snap.filteredHistory.length, 0);

  const resetSnap = rt.reset();
  assert.equal(resetSnap.selectedObjectId, null);
  assert.equal(resetSnap.catalog.length, 0);
  assert.equal(resetSnap.objects.length, 0);
  assert.equal(resetSnap.history.length, 0);
  assert.equal(resetSnap.filter.tab, 'catalog');
});

test('mountStaticLootScriptsPanel: pure DOM tabs, search filter, attach/detach, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createStaticLootScriptsRuntime();

  const xssScript = '<script>alert(1)</script>';
  const xssName = '<img src=x onerror=alert(2)> Bludgeon';

  rt.applyMessage({
    code: 1211,
    items: [
      {
        id: 'xss_item',
        name: xssName,
        template: 'object/tangible/weapon/bludgeon.iff',
        tier: 'rare',
        stats: { damage: 42 },
      },
      {
        id: 'clean_item',
        name: 'Scout Rations',
        template: 'object/tangible/food/rations.iff',
        tier: 'common',
        stats: { fill: 10 },
      },
    ],
  });
  rt.applyMessage({ code: 313, target: '4200', text: xssScript });

  const panel = mountStaticLootScriptsPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'static-loot-scripts');
  assert.equal(container.children.length, 1);

  const tabs = panel.el.findAll((el) => el.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((el) => el.textContent), [
    'Static Loot Catalog',
    'Attached Scripts',
    'Event Log',
  ]);

  // XSS check: zero injected script or img elements; payload is literal textContent
  assert.equal(panel.el.findAll((el) => el.tagName === 'SCRIPT').length, 0);
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG').length, 0);
  assert.ok(panel.el.allText().includes(xssName));
  assert.ok(panel.el.allText().includes(xssScript));

  // Search filter updates runtime and rendered loot list
  const filterInput = panel.el.findAll((el) => el.dataset.role === 'filter-input')[0];
  filterInput.value = 'Rations';
  filterInput.dispatch('input');
  assert.equal(rt.getSnapshot().filter.query, 'Rations');
  assert.equal(panel.el.findAll((el) => el.className === 'parity-sls-loot-row').length, 1);

  const clearBtn = panel.el.findAll((el) => el.dataset.action === 'clear-filter')[0];
  clearBtn.click();
  assert.equal(panel.el.findAll((el) => el.className === 'parity-sls-loot-row').length, 2);

  // Switch to Attached Scripts tab and attach + detach
  tabs[1].click();
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'scripts')[0].hidden, false);
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'catalog')[0].hidden, true);

  const objInput = panel.el.findAll((el) => el.dataset.role === 'object-id-input')[0];
  const scriptInput = panel.el.findAll((el) => el.dataset.role === 'script-name-input')[0];
  const attachBtn = panel.el.findAll((el) => el.dataset.action === 'attach-script')[0];
  objInput.value = '4200';
  scriptInput.value = 'systems.test.probe';
  attachBtn.click();
  assert.deepEqual([...rt.getAttachedScripts('4200')], [xssScript, 'systems.test.probe']);

  const detachProbe = panel.el.findAll(
    (el) => el.dataset.action === 'detach-script' && el.dataset.scriptName === 'systems.test.probe',
  )[0];
  assert.ok(detachProbe);
  detachProbe.click();
  assert.deepEqual([...rt.getAttachedScripts('4200')], [xssScript]);

  // Switch to Event Log tab and clear log
  tabs[2].click();
  assert.equal(panel.el.findAll((el) => el.dataset.panel === 'log')[0].hidden, false);
  const clearLogBtn = panel.el.findAll((el) => el.dataset.action === 'clear-history')[0];
  clearLogBtn.click();
  assert.equal(rt.getSnapshot().history.length, 0);

  // Idempotent destroy cleans up listeners and detaches from container
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static hygiene checks: zero Node-only deps, zero unsafe sinks, zero host paths, zero forbidden brand terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-static-loot-scripts.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-static-loot-scripts.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-static-loot-scripts.test.js'), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), []);

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false);

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false);
  assert.equal(hostPathRe.test(pubSrc), false);
  assert.equal(hostPathRe.test(testSrc), false);

  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  assert.equal(forbiddenWordRe.test(libSrc), false);
  assert.equal(forbiddenWordRe.test(pubSrc), false);
  assert.equal(forbiddenWordRe.test(testSrc), false);
});
