import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { PVP_FACTIONS, PVP_FLAGS } from '../lib/parity/combat-state-rules.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import {
  FACTION_GCW_LIMITS,
  computeFactionRank,
  computePlanetaryBonus,
  computeVulnerabilityState,
  createFactionGcwBasesRuntime,
} from '../lib/parity/live-faction-gcw-bases.js';
import { mountFactionGcwBasesPanel } from '../public/parity-faction-gcw-bases.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const BASE_EPOCH_MS = 1_700_000_000_000;

// --- Deterministic binary wire writer (little-endian Archive / AutoByteStream) ---
class WireWriter {
  #parts = [];

  u8(v) {
    this.#parts.push(Buffer.from([v & 0xff]));
    return this;
  }

  u16(v) {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  u32(v) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  i32(v) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v | 0, 0);
    this.#parts.push(b);
    return this;
  }

  f32(v) {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v, 0);
    this.#parts.push(b);
    return this;
  }

  id(v) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(v), 0);
    this.#parts.push(b);
    return this;
  }

  text(s = '') {
    const raw = Buffer.from(String(s), 'utf8');
    this.u16(raw.length);
    this.#parts.push(raw);
    return this;
  }

  wide(s = '') {
    const str = String(s);
    this.u32(str.length);
    if (str.length > 0) this.#parts.push(Buffer.from(str, 'utf16le'));
    return this;
  }

  stringId(table = '', index = 0, key = '') {
    return this.text(table).u32(index).text(key);
  }

  raw(buf) {
    this.#parts.push(buf);
    return this;
  }

  build() {
    return Buffer.concat(this.#parts);
  }
}

function buildFactionResponsePacket({ rebel, imperial, criminal, npcs = [] }) {
  const w = new WireWriter()
    .u16(6)
    .u32(opcode('FactionResponseMessage'))
    .i32(rebel)
    .i32(imperial)
    .i32(criminal)
    .u32(npcs.length);
  for (const [name] of npcs) w.text(name);
  w.u32(npcs.length);
  for (const [, val] of npcs) w.f32(val);
  return w.build();
}

function buildGcwRegionsPacket(planetEntries) {
  const w = new WireWriter()
    .u16(2)
    .u32(opcode('GcwRegionsRsp'))
    .u32(planetEntries.length);
  for (const [planet, regions] of planetEntries) {
    w.text(planet).u32(regions.length);
    for (const [name, x, z, size] of regions) {
      w.text(name).f32(x).f32(z).f32(size);
    }
  }
  return w.build();
}

function buildGcwGroupsPacket(groupEntries) {
  const w = new WireWriter()
    .u16(2)
    .u32(opcode('GcwGroupsRsp'))
    .u32(groupEntries.length);
  for (const [group, scores] of groupEntries) {
    w.text(group).u32(scores.length);
    for (const [key, score] of scores) {
      w.text(key).i32(score);
    }
  }
  return w.build();
}

function buildObjectEnvelope(targetId, wireTag, packageId, payloadBuf, delta = false) {
  const header = new WireWriter()
    .u16(5)
    .u32(opcode(delta ? 'DeltasMessage' : 'BaselinesMessage'))
    .id(targetId)
    .raw(Buffer.from(wireTag, 'ascii'))
    .u8(packageId)
    .u32(payloadBuf.length)
    .build();
  return Buffer.concat([header, payloadBuf]);
}

function writeTangibleSharedFields(w, opts) {
  return w
    .f32(opts.complexity ?? 1.0)
    .stringId(opts.nameTable ?? 'base_n', 0, opts.nameKey ?? '')
    .wide(opts.objectName ?? '')
    .i32(opts.volume ?? 1)
    .u32(opts.pvpFactionId ?? PVP_FACTIONS.Neutral)
    .i32(opts.pvpType ?? 0)
    .text(opts.appearanceData ?? '')
    .u32(0).u32(1) // empty AutoDeltaSet<int> components
    .i32(opts.condition ?? 0)
    .i32(opts.count ?? 1)
    .i32(opts.damageTaken ?? 0)
    .i32(opts.maxHitPoints ?? 100_000)
    .u8(opts.visible === false ? 0 : 1);
}

function buildBuioSharedBaseline(targetId, opts = {}) {
  const payload = writeTangibleSharedFields(new WireWriter().u16(13), opts).build();
  return buildObjectEnvelope(targetId, OBJECT_TAGS.BUIO, BASELINE_PACKAGE_IDS.SHARED, payload, false);
}

function buildInsoSharedBaseline(targetId, opts = {}) {
  const payload = writeTangibleSharedFields(new WireWriter().u16(16), opts)
    .u8(opts.activated === false ? 0 : 1)
    .f32(opts.power ?? 500)
    .f32(opts.powerRate ?? 12.5)
    .build();
  return buildObjectEnvelope(targetId, OBJECT_TAGS.INSO, BASELINE_PACKAGE_IDS.SHARED, payload, false);
}

function buildInsoUiActiveDelta(targetId, active) {
  const payload = new WireWriter()
    .u16(1)
    .u16(6) // index 6 = active in INSO_UI
    .u8(active ? 1 : 0)
    .build();
  return buildObjectEnvelope(targetId, OBJECT_TAGS.INSO, BASELINE_PACKAGE_IDS.UI, payload, true);
}

function assertDeepFrozen(value, seen = new WeakSet(), path = 'root') {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDeepFrozen(value[i], seen, `${path}[${i}]`);
    }
    return;
  }
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen, `${path}.${key}`);
  }
}

// --- Minimal mock DOM ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get childNodes() {
    return this.children;
  }

  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
    if (name === 'data-parity-feature') this.dataset.parityFeature = String(value);
    if (name === 'data-tab') this.dataset.tab = String(value);
    if (name === 'data-pane') this.dataset.pane = String(value);
    if (name === 'data-status') this.dataset.status = String(value);
    if (name === 'data-base-id') this.dataset.baseId = String(value);
    if (name === 'data-state') this.dataset.state = String(value);
  }

  getAttribute(name) {
    return this.attributes.get(String(name)) ?? null;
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

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatch(type) {
    const list = [...(this._listeners.get(type) ?? [])];
    for (const fn of list) fn({ type, target: this });
  }

  listenerCount() {
    let total = 0;
    for (const list of this._listeners.values()) total += list.length;
    return total;
  }

  queryAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.queryAll(predicate, out);
    return out;
  }

  allText() {
    let out = this.textContent || '';
    for (const child of this.children) out += ' ' + child.allText();
    return out;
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

// --- Tests ---

test('FactionResponseMessage decodes standing, criminal, NPC standings, and ranks', () => {
  const rt = createFactionGcwBasesRuntime({ initialNowMs: BASE_EPOCH_MS, faction: 'imperial' });
  const pkt = buildFactionResponsePacket({
    rebel: -1200,
    imperial: 8500,
    criminal: 300,
    npcs: [
      ['jabba', 1200.5],
      ['__proto__', 9999], // prototype-key guard must ignore
      ['valarian', -400],
    ],
  });

  const res = rt.applyPacket(pkt);
  assert.equal(res.ok, true);
  assert.equal(res.handled, true);
  assert.equal(res.type, 'FactionResponseMessage');

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.standing.imperial, 8500);
  assert.equal(snap.standing.rebel, -1200);
  assert.equal(snap.standing.criminal, 300);
  assert.equal(snap.standing.imperialRank.title, 'Sergeant Major');
  assert.equal(snap.standing.imperialRank.rank, 6);
  assert.equal(snap.standing.rebelRank.rank, 0);
  assert.deepEqual(
    snap.standing.npcFactions.map((n) => n.name),
    ['jabba', 'valarian'],
  );
  assert.equal(snap.standing.npcFactions[0].value, 1200.5);
  assert.equal(snap.stats.packetsApplied, 1);
  assert.equal(snap.stats.factionUpdates, 1);
});

test('GcwRegionsRsp and GcwGroupsRsp decode regions, planet control, and bonus multipliers', () => {
  const rt = createFactionGcwBasesRuntime({ initialNowMs: BASE_EPOCH_MS });
  const regionsPkt = buildGcwRegionsPacket([
    [
      'tatooine',
      [
        ['bestine', -1200, -3500, 500],
        ['anchorhead', 100, -5300, 500],
      ],
    ],
    [
      'naboo',
      [['theed', -4856, 4162, 600]],
    ],
    [
      'corellia',
      [['__proto__', 0, 0, 500]],
    ],
  ]);
  const groupsPkt = buildGcwGroupsPacket([
    [
      'tatooine',
      [
        ['imperial', 75],
        ['rebel', 25],
      ],
    ],
    [
      'naboo',
      [
        ['imperial', 48],
        ['rebel', 52],
      ],
    ],
  ]);

  assert.equal(rt.applyPacket(regionsPkt).handled, true);
  assert.equal(rt.applyPacket(groupsPkt).handled, true);

  rt.setPlanetFilter('tatooine');
  const snap = rt.getSnapshot();
  assert.equal(snap.regions.length, 2);
  assert.equal(snap.regions.some((r) => r.name === '__proto__'), false);
  assert.equal(snap.groups.length, 2);

  const tat = snap.planets.find((p) => p.planet === 'tatooine');
  assert.equal(tat.controller, 'imperial');
  assert.equal(tat.imperialPercent, 75);
  assert.equal(tat.rebelPercent, 25);
  assert.equal(tat.bonus.contested, false);
  assert.equal(tat.bonus.multiplier, 1.25);
  assert.equal(snap.activePlanetBonus.multiplier, 1.25);

  const nab = snap.planets.find((p) => p.planet === 'naboo');
  assert.equal(nab.bonus.contested, true);
  assert.equal(nab.bonus.multiplier, 1);

  assert.equal(computePlanetaryBonus(50, 50).contested, true);
  assert.equal(computePlanetaryBonus(90, 10).imperialMultiplier, 1.25);
});

test('BUIO and INSO baselines + INSO UI delta update GCW base installations & PvP flags', () => {
  const rt = createFactionGcwBasesRuntime({ initialNowMs: BASE_EPOCH_MS });
  const pvpBits = PVP_FLAGS.Declared | PVP_FLAGS.YouCanAttack | PVP_FLAGS.CanAttackYou;

  const buioPkt = buildBuioSharedBaseline('90001', {
    objectName: 'Imperial HQ Bestine',
    pvpFactionId: PVP_FACTIONS.Imperial,
    pvpType: pvpBits,
    damageTaken: 25_000,
    maxHitPoints: 100_000,
  });
  const insoPkt = buildInsoSharedBaseline('90002', {
    nameKey: 'rebel_turret_alpha',
    pvpFactionId: PVP_FACTIONS.Rebel,
    pvpType: PVP_FLAGS.CanAttackYou,
    damageTaken: 1_000,
    maxHitPoints: 10_000,
    activated: true,
    power: 420,
    powerRate: 15,
  });

  assert.equal(rt.applyPacket(buioPkt).objectTag, 'BUIO');
  assert.equal(rt.applyPacket(insoPkt).objectTag, 'INSO');
  assert.equal(rt.applyPacket(buildInsoUiActiveDelta('90002', false)).handled, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.allBaseCount, 2);
  const hq = snap.bases.find((b) => b.id === '90001');
  assert.equal(hq.objectTag, 'BUIO');
  assert.equal(hq.name, 'Imperial HQ Bestine');
  assert.equal(hq.faction, 'imperial');
  assert.equal(hq.aligned, true);
  assert.equal(hq.pvp.overt, true);
  assert.equal(hq.pvp.attackable, true);
  assert.equal(hq.hpRemaining, 75_000);
  assert.equal(hq.healthRatio, 0.75);

  const inst = snap.bases.find((b) => b.id === '90002');
  assert.equal(inst.objectTag, 'INSO');
  assert.equal(inst.name, 'rebel_turret_alpha');
  assert.equal(inst.faction, 'rebel');
  assert.equal(inst.power, 420);
  assert.equal(inst.powerRate, 15);
  assert.equal(inst.activated, false);
  assert.equal(snap.stats.buioUpdates, 1);
  assert.equal(snap.stats.insoUpdates, 2);
});

test('Vulnerability window transitions deterministically across upcoming, open, cooldown, and next cycle', () => {
  const start = BASE_EPOCH_MS + 2 * HOUR_MS;
  const rt = createFactionGcwBasesRuntime({ initialNowMs: BASE_EPOCH_MS });
  const events = [];
  rt.subscribe((snap) => events.push(snap.vulnerabilityTimers[0]?.state));

  rt.upsertBase({
    id: 'hq_tat_01',
    name: 'Mos Eisley Outpost',
    planet: 'tatooine',
    objectTag: 'BUIO',
    faction: 'imperial',
    coordinates: { x: 3500, y: 5, z: -4800 },
    vulnerability: {
      windowStartMs: start,
      durationMs: 2 * HOUR_MS,
      cycleMs: DAY_MS,
      cooldownMs: HOUR_MS,
    },
    defenses: {
      turrets: { total: 4, online: 3, destroyed: 1 },
      minefields: { total: 2, online: 2, destroyed: 0 },
      uplink: { power: 100, hacked: false, hp: 100, maxHp: 100 },
    },
  });

  // Before window => upcoming
  let snap = rt.getSnapshot(BASE_EPOCH_MS);
  assert.equal(snap.vulnerabilityTimers[0].state, 'upcoming');
  assert.equal(snap.vulnerabilityTimers[0].startsInMs, 2 * HOUR_MS);

  // Inside window => open
  rt.tick(start + 30 * 60 * 1_000);
  snap = rt.getSnapshot();
  assert.equal(snap.vulnerabilityTimers[0].state, 'open');
  assert.equal(snap.vulnerabilityTimers[0].isOpen, true);
  assert.equal(snap.vulnerabilityTimers[0].remainingMs, 90 * 60 * 1_000);

  // Immediately after window => cooldown
  rt.tick(start + 2 * HOUR_MS + 10 * 60 * 1_000);
  snap = rt.getSnapshot();
  assert.equal(snap.vulnerabilityTimers[0].state, 'cooldown');
  assert.equal(snap.vulnerabilityTimers[0].cooldownRemainingMs, 50 * 60 * 1_000);

  // After cooldown => upcoming for next 24h cycle
  rt.tick(start + 4 * HOUR_MS);
  snap = rt.getSnapshot();
  assert.equal(snap.vulnerabilityTimers[0].state, 'upcoming');
  assert.equal(snap.vulnerabilityTimers[0].startsInMs, 20 * HOUR_MS);

  // Next cycle window opens at start + DAY_MS
  rt.tick(start + DAY_MS + 1_000);
  snap = rt.getSnapshot();
  assert.equal(snap.vulnerabilityTimers[0].state, 'open');

  assert.deepEqual(events, ['upcoming', 'open', 'cooldown', 'upcoming', 'open']);

  // Pure helper one-shot & unscheduled edge cases
  assert.equal(computeVulnerabilityState(null, BASE_EPOCH_MS).state, 'unscheduled');
  const oneShot = computeVulnerabilityState({ windowStartMs: 1000, durationMs: 500, cooldownMs: 200 }, 1600);
  assert.equal(oneShot.state, 'cooldown');
  assert.equal(oneShot.cooldownRemainingMs, 100);
  assert.equal(oneShot.nextWindowStartMs, null);
});

test('Point clamping, status transitions, non-finite guards, prototype-key guards, and base cap', () => {
  const rt = createFactionGcwBasesRuntime({
    initialNowMs: BASE_EPOCH_MS,
    faction: 'rebel',
    maxBases: 2,
  });

  // Non-finite rejected
  assert.equal(rt.recordFactionPoints(Number.NaN).ok, false);
  assert.equal(rt.recordFactionPoints(Infinity).ok, false);
  assert.equal(rt.recordFactionPoints({ imperial: Number.NaN }).ok, false);
  assert.equal(rt.tick(Number.NaN).ok, false);

  // Clamping upper & lower
  const over = rt.recordFactionPoints(999_999);
  assert.equal(over.ok, true);
  assert.equal(over.clamped, true);
  assert.equal(over.rebel, FACTION_GCW_LIMITS.maxPointsPerFaction);
  assert.equal(computeFactionRank('rebel', over.rebel).title, 'General');

  const under = rt.recordFactionPoints({ imperial: -999_999 });
  assert.equal(under.clamped, true);
  assert.equal(under.imperial, FACTION_GCW_LIMITS.minPointsPerFaction);

  // Status transitions & raw PvP flags
  const sf = rt.setFactionStatus('special_forces');
  assert.equal(sf.ok, true);
  assert.equal(sf.status, 'special_forces');
  assert.equal(sf.pvpFlags.declared, true);
  assert.equal(rt.setFactionStatus('invalid_status').ok, false);
  assert.equal(rt.setFactionStatus({ pvpFlags: PVP_FLAGS.YouCanAttack }).status, 'combatant');

  // Prototype-key rejection
  assert.equal(rt.upsertBase({ id: '__proto__', name: 'Bad' }).ok, false);
  assert.equal(rt.upsertBase({ id: 'constructor', name: 'Bad' }).ok, false);
  assert.equal(rt.upsertBase({ id: 'prototype', name: 'Bad' }).ok, false);

  // Max bases cap (2)
  assert.equal(rt.upsertBase({ id: 'b1', name: 'Base One' }).ok, true);
  assert.equal(rt.upsertBase({ id: 'b2', name: 'Base Two' }).ok, true);
  assert.equal(rt.upsertBase({ id: 'b3', name: 'Base Three' }).ok, false);
  assert.equal(rt.getSnapshot().allBaseCount, 2);

  // Invalid packet handling
  assert.equal(rt.applyPacket('not-bytes').ok, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])).ok, false);

  // Reset clears state
  rt.reset();
  const cleared = rt.getSnapshot();
  assert.equal(cleared.allBaseCount, 0);
  assert.equal(cleared.standing.rebel, 0);
});

test('Mock-DOM panel mounts, switches tabs, filters planets, prevents XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createFactionGcwBasesRuntime({
    initialNowMs: BASE_EPOCH_MS,
    faction: 'imperial',
    imperialPoints: 5000,
  });

  const xssName = '<img src=x onerror=alert(1)> Base';
  rt.upsertBase({
    id: 'xss_base',
    name: xssName,
    planet: 'tatooine',
    faction: 'imperial',
    objectTag: 'INSO',
    power: 300,
    powerRate: 10,
    activated: true,
    vulnerability: {
      windowStartMs: BASE_EPOCH_MS - 1_000,
      durationMs: HOUR_MS,
      cycleMs: DAY_MS,
      cooldownMs: HOUR_MS,
    },
    defenses: {
      turrets: { total: 2, online: 2, destroyed: 0 },
      minefields: { total: 1, online: 1, destroyed: 0 },
      uplink: { status: 'online', hacked: false, hp: 100, maxHp: 100 },
    },
  });
  rt.upsertBase({
    id: 'naboo_base',
    name: 'Theed Garrison',
    planet: 'naboo',
    faction: 'rebel',
    objectTag: 'BUIO',
  });

  const panel = mountFactionGcwBasesPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'faction-gcw-bases');
  assert.equal(container.children.length, 1);

  // Click status button on standing tab
  const sfBtn = panel.el.queryAll((n) => n.getAttribute('data-status') === 'special_forces')[0];
  assert.ok(sfBtn);
  sfBtn.dispatch('click');
  assert.equal(rt.getSnapshot().standing.status, 'special_forces');

  // Switch to GCW Bases tab & check XSS textContent safety
  const basesTab = panel.el.queryAll((n) => n.getAttribute('data-tab') === 'bases')[0];
  basesTab.dispatch('click');
  assert.equal(panel.el.queryAll((n) => n.getAttribute('data-pane') === 'bases')[0].hidden, false);
  const allBasesText = panel.el.allText();
  assert.ok(allBasesText.includes(xssName));
  assert.ok(allBasesText.includes('Theed Garrison'));
  assert.equal(panel.el.queryAll((n) => n.tagName === 'IMG').length, 0);

  // Select a base
  const selectBtn = panel.el.queryAll((n) => n.dataset.selectBase === 'xss_base')[0];
  selectBtn.dispatch('click');
  assert.equal(rt.getSnapshot().selectedBaseId, 'xss_base');
  assert.ok(panel.el.allText().includes('Installation Power: 300'));

  // Filter by planet
  const select = panel.el.queryAll((n) => n.dataset.control === 'planet-filter')[0];
  select.value = 'naboo';
  select.dispatch('change');
  assert.equal(rt.getSnapshot().planetFilter, 'naboo');
  assert.ok(!panel.el.queryAll((n) => n.getAttribute('data-pane') === 'bases')[0].allText().includes(xssName));

  // Switch to Vulnerability Timers tab & advance clock
  select.value = 'all';
  select.dispatch('change');
  const timersTab = panel.el.queryAll((n) => n.getAttribute('data-tab') === 'timers')[0];
  timersTab.dispatch('click');
  const timersText = panel.el.queryAll((n) => n.getAttribute('data-pane') === 'timers')[0].allText();
  assert.ok(timersText.includes('OPEN'));
  assert.ok(timersText.includes('Window closes in'));

  // Idempotent destroy & post-destroy no-op
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.doesNotThrow(() => panel.destroy());
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
  assert.equal(panel.el.queryAll((n) => n.listenerCount() > 0).length, 0);
});

test('Static hygiene: zero unsafe sinks in public panel and zero Node-only usage in new modules', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-faction-gcw-bases.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-faction-gcw-bases.js'), 'utf8');

  // Zero Node-only usage (process, Buffer, require, node:*)
  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), []);

  // Zero unsafe DOM/JS sinks in public panel
  const unsafeRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeRe.test(pubSrc), false, 'public/parity-faction-gcw-bases.js must not use unsafe sinks');

  // Zero host paths or Math.random
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false);
  assert.equal(hostPathRe.test(pubSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(libSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(pubSrc), false);
});
