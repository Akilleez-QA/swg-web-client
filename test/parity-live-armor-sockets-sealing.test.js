import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  DEFAULT_PER_STAT_CAP,
  DEFAULT_TOTAL_STAT_CAP,
  GARMENT_KINDS,
  SOCKET_LIMITS,
  TANO_WIRE_TAG,
  createArmorSocketsSealingRuntime,
  roundHalfUp,
} from '../lib/parity/live-armor-sockets-sealing.js';
import { mountArmorSocketsSealingPanel } from '../public/parity-armor-sockets-sealing.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

function makeMockDocument() {
  const forbidHtml = (prop) => () => {
    throw new Error(`Forbidden DOM sink accessed: ${prop}`);
  };

  function makeNode(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      type: '',
      value: '',
      hidden: false,
      disabled: false,
      textContent: '',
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
      totalListeners() {
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        return total;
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

test('wires TANO wire tag, constants, and roundHalfUp deterministically', () => {
  assert.equal(TANO_WIRE_TAG, OBJECT_TAGS.TANO);
  assert.equal(TANO_WIRE_TAG, 'ONAT');
  assert.equal(PARITY_OBJECT_TAGS.includes(TANO_WIRE_TAG), true);
  assert.deepEqual(GARMENT_KINDS, ['clothing', 'armor']);
  assert.equal(DEFAULT_PER_STAT_CAP, 25);
  assert.equal(DEFAULT_TOTAL_STAT_CAP, 150);
  assert.equal(SOCKET_LIMITS.minSockets, 0);
  assert.equal(SOCKET_LIMITS.maxSockets, 4);

  assert.equal(roundHalfUp(2.4), 2);
  assert.equal(roundHalfUp(2.5), 3);
  assert.equal(roundHalfUp(2.6), 3);
  assert.equal(roundHalfUp(0), 0);
  assert.throws(() => roundHalfUp(Number.NaN), RangeError);
  assert.throws(() => roundHalfUp(Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => roundHalfUp('3.5'), RangeError);

  const rt = createArmorSocketsSealingRuntime();
  assert.equal(Object.isFrozen(rt), true);
  const snap = rt.getSnapshot();
  assert.equal(snap.objectTag, 'ONAT');
  assert.equal(snap.objectTagRegistered, true);
  assertDeepFrozen(snap);
});

test('enforces socket count bounds (0..4) and rejects invalid garments', () => {
  const rt = createArmorSocketsSealingRuntime({ maxGarments: 6 });

  for (let s = 0; s <= 4; s += 1) {
    const res = rt.addGarment({ id: `g_${s}`, name: `Shirt ${s}`, kind: 'clothing', sockets: s });
    assert.equal(res.ok, true);
    assert.equal(res.garment.sockets, s);
    assert.equal(res.garment.socketsUsed, 0);
    assert.equal(res.garment.socketsFree, s);
  }

  assert.equal(rt.addGarment({ id: 'g_neg', kind: 'armor', sockets: -1 }).code, 'invalid_socket_count');
  assert.equal(rt.addGarment({ id: 'g_five', kind: 'armor', sockets: 5 }).code, 'invalid_socket_count');
  assert.equal(rt.addGarment({ id: 'g_frac', kind: 'armor', sockets: 2.5 }).code, 'invalid_socket_count');
  assert.equal(rt.addGarment({ id: 'g_nan', kind: 'armor', sockets: Number.NaN }).code, 'invalid_socket_count');
  assert.equal(rt.addGarment({ id: 'g_inf', kind: 'armor', sockets: Number.POSITIVE_INFINITY }).code, 'invalid_socket_count');
  assert.equal(rt.addGarment({ id: 'g_badkind', kind: 'weapon', sockets: 1 }).code, 'invalid_kind');
  assert.equal(rt.addGarment({ id: 'g_0', kind: 'clothing', sockets: 1 }).code, 'duplicate_garment');
  assert.equal(rt.addGarment({ id: 'g_badtag', kind: 'armor', sockets: 1, objectTag: 'XXXX' }).code, 'invalid_object_tag');

  // Fill to cap (6th garment ok, 7th rejected)
  assert.equal(rt.addGarment({ id: 'g_5', kind: 'armor', sockets: 4 }).ok, true);
  assert.equal(rt.addGarment({ id: 'g_6', kind: 'armor', sockets: 1 }).code, 'garment_limit_reached');
});

test('rejects clothing/armor mismatch, full sockets, zero-socket garments, and double socketing', () => {
  const rt = createArmorSocketsSealingRuntime();

  rt.addGarment({ id: 'shirt0', name: 'Zero Socket Shirt', kind: 'clothing', sockets: 0 });
  rt.addGarment({ id: 'chest', name: 'Composite Chest', kind: 'armor', sockets: 2 });
  rt.addGarment({ id: 'robe', name: 'Traveler Robe', kind: 'clothing', sockets: 1 });

  rt.addAttachment({ id: 'ca1', name: 'Clothing Precision', kind: 'clothing', mods: { precision: 10 } });
  rt.addAttachment({ id: 'aa1', name: 'Armor Defense', kind: 'armor', mods: { melee_defense: 12 } });
  rt.addAttachment({ id: 'aa2', name: 'Armor Speed', kind: 'armor', mods: { rifle_speed: 8 } });
  rt.addAttachment({ id: 'aa3', name: 'Armor Accuracy', kind: 'armor', mods: { rifle_accuracy: 9 } });

  // Zero-socket rejection
  assert.equal(rt.socketAttachment('shirt0', 'ca1').code, 'no_free_sockets');

  // Kind mismatch rejections
  assert.equal(rt.socketAttachment('chest', 'ca1').code, 'kind_mismatch');
  assert.equal(rt.socketAttachment('robe', 'aa1').code, 'kind_mismatch');

  // Valid sockets fill 2/2 armor slots
  const s1 = rt.socketAttachment('chest', 'aa1');
  assert.equal(s1.ok, true);
  assert.equal(s1.garment.socketsUsed, 1);
  assert.equal(s1.garment.socketsFree, 1);

  // Double-socketing same attachment rejected
  assert.equal(rt.socketAttachment('chest', 'aa1').code, 'attachment_already_socketed');

  const s2 = rt.socketAttachment('chest', 'aa2');
  assert.equal(s2.ok, true);
  assert.equal(s2.garment.socketsUsed, 2);
  assert.equal(s2.garment.socketsFree, 0);

  // 3rd into 2-socket garment rejected
  assert.equal(rt.socketAttachment('chest', 'aa3').code, 'no_free_sockets');
});

test('computes deterministic RE SEA combination math and clamps above +25', () => {
  const rt = createArmorSocketsSealingRuntime();

  const pbRes = rt.createPowerBit('precision', 25);
  assert.equal(pbRes.ok, true);
  assert.equal(pbRes.powerBit.modKey, 'precision');
  assert.equal(pbRes.powerBit.value, 25);

  // Combine by stored powerBit id with ratio 10:
  // 5 + (25 / 10) = 7.5 -> deterministic roundHalfUp = 8
  // 20 + (25 / 10) = 22.5 -> deterministic roundHalfUp = 23
  const c1 = rt.combineSea(
    [
      { modKey: 'rifle_speed', value: 5 },
      { modKey: 'rifle_accuracy', value: 20 },
    ],
    pbRes.powerBit.id,
    10,
    { id: 'sea_1', kind: 'clothing' },
  );
  assert.equal(c1.ok, true);
  assert.equal(c1.attachment.source, 're_combine');
  assert.equal(c1.attachment.mods.rifle_speed, 8);
  assert.equal(c1.attachment.mods.rifle_accuracy, 23);
  assert.equal(c1.attachment.capped, false);
  assert.equal(c1.warnings.length, 0);

  // Combine exceeding +25 clamps to 25 and reports warning:
  // 20 + (35 / 5) = 27 -> clamped to 25 (overflow 2)
  const c2 = rt.combineSea(
    [{ modKey: 'melee_defense', value: 20 }],
    { modKey: 'strength', value: 35 },
    5,
    { id: 'sea_2', kind: 'armor' },
  );
  assert.equal(c2.ok, true);
  assert.equal(c2.attachment.rawMods.melee_defense, 27);
  assert.equal(c2.attachment.mods.melee_defense, 25);
  assert.equal(c2.attachment.capped, true);
  assert.equal(c2.warnings.length, 1);
  assert.equal(c2.warnings[0].scope, 'per_stat');
  assert.equal(c2.warnings[0].overflow, 2);

  // Invalid combines rejected
  assert.equal(rt.combineSea([], pbRes.powerBit, 5).code, 'invalid_mod_bits');
  assert.equal(
    rt.combineSea(
      [
        { modKey: 'a', value: 1 },
        { modKey: 'b', value: 1 },
        { modKey: 'c', value: 1 },
        { modKey: 'd', value: 1 },
      ],
      pbRes.powerBit,
      5,
    ).code,
    'invalid_mod_bits',
  );
  assert.equal(
    rt.combineSea(
      [
        { modKey: 'dup', value: 2 },
        { modKey: 'dup', value: 3 },
      ],
      pbRes.powerBit,
      5,
    ).code,
    'duplicate_mod_key',
  );
  assert.equal(rt.combineSea([{ modKey: 'precision', value: 5 }], pbRes.powerBit, 0).code, 'invalid_ratio');
  assert.equal(rt.combineSea([{ modKey: 'precision', value: 5 }], pbRes.powerBit, -2).code, 'invalid_ratio');
  assert.equal(rt.combineSea([{ modKey: 'precision', value: 5 }], pbRes.powerBit, Number.NaN).code, 'invalid_ratio');
  assert.equal(rt.combineSea([{ modKey: 'precision', value: 5 }], pbRes.powerBit, Number.POSITIVE_INFINITY).code, 'invalid_ratio');
  assert.equal(rt.combineSea([{ modKey: 'precision', value: 5 }], 'missing_pb', 5).code, 'power_bit_not_found');
});

test('validates per-stat +25 cap and total cap with overflow warnings', () => {
  const rt = createArmorSocketsSealingRuntime({ perStatCap: 25, totalCap: 40 });

  // Single direct attachment > +25 rejected
  assert.equal(
    rt.addAttachment({ id: 'illegal', kind: 'clothing', mods: { precision: 30 } }).code,
    'per_stat_cap_exceeded',
  );

  rt.addGarment({ id: 'shirt', kind: 'clothing', sockets: 4 });
  rt.addAttachment({ id: 't1', kind: 'clothing', mods: { rifle_speed: 15, agility: 20 } });
  rt.addAttachment({ id: 't2', kind: 'clothing', mods: { rifle_speed: 18 } });

  assert.equal(rt.socketAttachment('shirt', 't1').ok, true);
  assert.equal(rt.socketAttachment('shirt', 't2').ok, true);

  const totals = rt.getStatTotals();
  assertDeepFrozen(totals);
  assert.equal(totals.stats.rifle_speed.raw, 33);
  assert.equal(totals.stats.rifle_speed.effective, 25);
  assert.equal(totals.stats.rifle_speed.capped, true);
  assert.equal(totals.stats.rifle_speed.overflow, 8);
  assert.equal(totals.stats.agility.effective, 20);
  assert.equal(totals.stats.agility.capped, false);

  // Effective total = 25 + 20 = 45 > totalCap (40)
  assert.equal(totals.rawTotal, 53);
  assert.equal(totals.effectiveTotal, 45);
  assert.equal(totals.totalCapExceeded, true);
  assert.equal(totals.totalOverflow, 5);
  assert.equal(totals.warnings.some((w) => w.scope === 'per_stat' && w.modKey === 'rifle_speed'), true);
  assert.equal(totals.warnings.some((w) => w.scope === 'total'), true);
});

test('rejects prototype keys, non-finite values, and enforces immutability & bounds', () => {
  const rt = createArmorSocketsSealingRuntime({ maxAttachments: 2, maxPowerBits: 2, maxSubscribers: 2 });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.addGarment({ id: badKey, kind: 'clothing', sockets: 1 }).ok, false);
    assert.equal(rt.addAttachment({ id: badKey, kind: 'clothing', mods: { precision: 5 } }).ok, false);
    assert.equal(rt.createPowerBit(badKey, 10).ok, false);
    assert.equal(rt.combineSea([{ modKey: badKey, value: 5 }], { modKey: 'ok', value: 10 }, 5).ok, false);

    const poisonObj = Object.create(null);
    poisonObj[badKey] = 5;
    assert.equal(rt.addAttachment({ id: `ok_${badKey}`, kind: 'clothing', mods: poisonObj }).ok, false);
    assert.equal(rt.addGarment({ id: `g_${badKey}`, kind: 'clothing', sockets: 1, baseMods: poisonObj }).ok, false);
  }

  for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -5, '10', null]) {
    assert.equal(rt.createPowerBit('precision', badVal).ok, false);
    assert.equal(rt.addAttachment({ id: 'badval', kind: 'clothing', mods: { precision: badVal } }).ok, false);
  }

  assert.equal(rt.createPowerBit('a', 10).ok, true);
  assert.equal(rt.createPowerBit('b', 10).ok, true);
  assert.equal(rt.createPowerBit('c', 10).code, 'power_bit_limit_reached');

  // Mutation isolation on caller inputs and snapshots
  const modsInput = { precision: 5 };
  const attRes = rt.addAttachment({ id: 'a1', kind: 'clothing', mods: modsInput });
  assert.equal(attRes.ok, true);
  modsInput.precision = 99;
  assert.equal(rt.getSnapshot().attachments[0].mods.precision, 5);
  assertDeepFrozen(rt.getSnapshot());
  assert.throws(() => {
    rt.getSnapshot().garments.push({});
  }, TypeError);

  // Subscriber caps and reset
  assert.throws(() => rt.subscribe('nope'), TypeError);
  const events = [];
  const u1 = rt.subscribe((s) => events.push(s.revision));
  const u2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  u1();
  u1(); // idempotent
  const resetSnap = rt.reset();
  assert.equal(resetSnap.garments.length, 0);
  assert.equal(resetSnap.attachments.length, 0);
  assert.equal(resetSnap.powerBits.length, 0);
  assert.equal(events.length, 0);
  u2();
});

test('mounts pure-DOM panel with tabs, socket/combine actions, warning badges, XSS safety, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createArmorSocketsSealingRuntime({ perStatCap: 25, totalCap: 30 });

  const xssPayload = '<script>alert(1)</script><img src=x onerror=alert(1)>';
  rt.addGarment({ id: 'shirt', name: xssPayload, kind: 'clothing', sockets: 4 });
  rt.addGarment({ id: 'chest', name: 'Armor Chest', kind: 'armor', sockets: 2 });
  rt.addAttachment({ id: 't1', name: 'Speed Tape', kind: 'clothing', mods: { rifle_speed: 18 } });
  rt.addAttachment({ id: 't2', name: 'Speed Tape II', kind: 'clothing', mods: { rifle_speed: 18 } });

  const panel = mountArmorSocketsSealingPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'armor-sockets-sealing');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'armor-sockets-sealing');
  assert.equal(container.children.includes(panel.el), true);

  // XSS safety: literal payload sits in textContent, never parsed as script/img nodes
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  const nameNodes = panel.el.findAll((n) => n.className === 'pass-garment-name');
  assert.equal(nameNodes.some((n) => n.textContent === xssPayload), true);

  // Verify 3 tabs and tab switching
  const tabs = panel.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Garments & Sockets', 'SEA Crafting', 'Total Skill Mods'],
  );
  tabs[1].dispatchEvent('click');
  assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  assert.equal(panel.el.findAll((n) => n.dataset.tabpanel === 'crafting')[0].hidden, false);
  assert.equal(panel.el.findAll((n) => n.dataset.tabpanel === 'garments')[0].hidden, true);

  // Combine via UI button
  const modKeyInput = panel.el.findAll((n) => n.dataset.role === 'mod-key-input')[0];
  const modValueInput = panel.el.findAll((n) => n.dataset.role === 'mod-value-input')[0];
  const powerValueInput = panel.el.findAll((n) => n.dataset.role === 'power-value-input')[0];
  const ratioInput = panel.el.findAll((n) => n.dataset.role === 'ratio-input')[0];
  const combineBtn = panel.el.findAll((n) => n.dataset.role === 'combine-btn')[0];
  modKeyInput.value = 'precision';
  modValueInput.value = '10';
  powerValueInput.value = '25';
  ratioInput.value = '5';
  combineBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().attachments.length, 3);
  const crafted = rt.getSnapshot().attachments.find((a) => a.source === 're_combine');
  assert.equal(crafted.mods.precision, 15);

  // Socket compatible tapes via UI button to trigger +25 & total cap warnings
  tabs[0].dispatchEvent('click');
  const gSel = panel.el.findAll((n) => n.dataset.role === 'socket-garment-select')[0];
  const aSel = panel.el.findAll((n) => n.dataset.role === 'socket-attachment-select')[0];
  const socketBtn = panel.el.findAll((n) => n.dataset.role === 'socket-btn')[0];

  gSel.value = 'shirt';
  aSel.value = 't1';
  socketBtn.dispatchEvent('click');
  gSel.value = 'shirt';
  aSel.value = 't2';
  socketBtn.dispatchEvent('click');

  const warnBadges = panel.el.findAll((n) => n.dataset.role === 'cap-warning-badge');
  assert.equal(warnBadges.length >= 2, true);

  // Mismatch feedback via UI button
  gSel.value = 'chest';
  aSel.value = crafted.id;
  socketBtn.dispatchEvent('click');
  const feedback = panel.el.findAll((n) => n.dataset.role === 'feedback')[0];
  assert.equal(feedback.dataset.kind, 'error');

  // Idempotent destroy removes node and clears all listeners
  panel.destroy();
  assert.equal(container.children.length, 0);
  const remainingListeners = panel.el
    .findAll(() => true)
    .reduce((sum, n) => sum + n.totalListeners(), 0);
  assert.equal(remainingListeners, 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static hygiene checks: zero Node deps, zero unsafe sinks, zero host paths, zero banned branding', () => {
  const libPath = fileURLToPath(new URL('../lib/parity/live-armor-sockets-sealing.js', import.meta.url));
  const pubPath = fileURLToPath(new URL('../public/parity-armor-sockets-sealing.js', import.meta.url));
  const testPath = fileURLToPath(new URL('./parity-live-armor-sockets-sealing.test.js', import.meta.url));

  const libSrc = readFileSync(libPath, 'utf8');
  const pubSrc = readFileSync(pubPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const bannedBrandRe = new RegExp(`leg${'ends'}`, 'i');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const nodeDepRe = /(?:from\s+['"]node:|import\s*\(\s*['"]node:|\bBuffer\b|\brequire\s*\(|\bprocess\.)/;
  const unsafeSinkRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document\\.' + 'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'}\\b)`,
  );

  for (const [name, src] of [
    ['lib', libSrc],
    ['public', pubSrc],
  ]) {
    assert.deepEqual(scanNodeOnlyUsage(src), [], `${name} must pass scanNodeOnlyUsage`);
    assert.equal(nodeDepRe.test(src), false, `${name} must not use Node-only APIs`);
    assert.equal(hostPathRe.test(src), false, `${name} must not contain host paths`);
    assert.equal(bannedBrandRe.test(src), false, `${name} must not contain banned branding word`);
  }

  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must not contain unsafe DOM/code sinks');
  assert.equal(bannedBrandRe.test(testSrc), false, 'test file must not contain banned branding word');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test file must be deterministic');
  assert.equal(hostPathRe.test(testSrc), false, 'test file must not contain host paths');
});
