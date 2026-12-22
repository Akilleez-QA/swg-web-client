import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import {
  DEFAULT_HYPERSPACE_SECTORS,
  SWG_HYPERSPACE_ZONES,
  SWG_TRAVEL_LIMITS,
  TRAVEL_LIMITS,
  TRAVEL_MODES,
  createTicketTravelMapRuntime,
} from '../lib/parity/live-ticket-travel-map.js';
import { mountTicketTravelMapPanel } from '../public/parity-ticket-travel-map.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class Writer {
  chunks = [];
  byte(v) {
    this.chunks.push(Buffer.from([v & 0xff]));
    return this;
  }
  bool(v) {
    return this.byte(v ? 1 : 0);
  }
  u16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16LE(v);
    this.chunks.push(b);
    return this;
  }
  u32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(v >>> 0);
    this.chunks.push(b);
    return this;
  }
  i32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE(v);
    this.chunks.push(b);
    return this;
  }
  f32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeFloatLE(v);
    this.chunks.push(b);
    return this;
  }
  id(v) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(BigInt(v));
    this.chunks.push(b);
    return this;
  }
  text(s) {
    const bytes = Buffer.from(s, 'utf8');
    this.u16(bytes.length);
    this.chunks.push(bytes);
    return this;
  }
  vec3(v) {
    return this.f32(v.x).f32(v.y).f32(v.z);
  }
  build() {
    return Buffer.concat(this.chunks);
  }
}

function encodeEnterTicketPurchaseMode(planetName, travelPointName, instantTravel = false) {
  return new Writer()
    .u16(4)
    .u32(opcode('EnterTicketPurchaseModeMessage'))
    .text(planetName)
    .text(travelPointName)
    .bool(instantTravel)
    .build();
}

function encodePlanetTravelPointList(planetName, points) {
  const w = new Writer()
    .u16(6)
    .u32(opcode('PlanetTravelPointListResponse'))
    .text(planetName);
  w.u32(points.length);
  for (const p of points) w.text(p.name);
  w.u32(points.length);
  for (const p of points) w.vec3(p.position ?? { x: 0, y: 0, z: 0 });
  w.u32(points.length);
  for (const p of points) w.i32(p.cost);
  w.u32(points.length);
  for (const p of points) w.bool(Boolean(p.interplanetary));
  return w.build();
}

function encodeHyperspace(ownerId) {
  return new Writer()
    .u16(2)
    .u32(opcode('HyperspaceMessage'))
    .id(ownerId)
    .build();
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function makeMockDocument() {
  class MockNode {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this._textContent = '';
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.selected = false;
      this.value = '';
      this.type = '';
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v);
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    set innerHTML(_v) {
      throw new Error('Unsafe innerHTML sink forbidden in mock DOM!');
    }
    set outerHTML(_v) {
      throw new Error('Unsafe outerHTML sink forbidden in mock DOM!');
    }
    insertAdjacentHTML() {
      throw new Error('Unsafe insertAdjacentHTML sink forbidden in mock DOM!');
    }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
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
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (name === 'value') this.value = String(value);
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatchEvent(event) {
      const ev = typeof event === 'string' ? { type: event, target: this } : event;
      const set = this.listeners.get(ev.type);
      if (!set) return;
      for (const fn of [...set]) fn(ev);
    }
    queryBy(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.queryBy(pred, out);
      return out;
    }
    listenerCount() {
      let total = 0;
      for (const set of this.listeners.values()) total += set.size;
      for (const c of this.children) total += c.listenerCount();
      return total;
    }
  }

  return {
    MockNode,
    createElement(tag) {
      return new MockNode(tag);
    },
    write() {
      throw new Error('Unsafe document.write sink forbidden!');
    },
  };
}

function seedTwoPlanets(rt) {
  rt.applyPacket(
    encodePlanetTravelPointList('tatooine', [
      { name: 'Mos Eisley', position: { x: 3500, y: 5, z: -4800 }, cost: 1000, interplanetary: true },
      { name: 'Anchorhead', position: { x: 100, y: 5, z: -5300 }, cost: 250, interplanetary: false },
    ]),
  );
  rt.applyPacket(
    encodePlanetTravelPointList('naboo', [
      { name: 'Theed', position: { x: -4856, y: 6, z: 4162 }, cost: 1200, interplanetary: true },
      { name: 'Moenia', position: { x: 4730, y: 4, z: -4670 }, cost: 300, interplanetary: false },
    ]),
  );
}

test('runtime exports expected frozen API and canonical hyperspace sectors', () => {
  const rt = createTicketTravelMapRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(
    Object.keys(rt).sort(),
    [
      'applyMessage',
      'applyPacket',
      'buildHyperspaceJump',
      'buildPurchaseQuote',
      'commitTicketPurchase',
      'getSnapshot',
      'reset',
      'selectDestination',
      'selectHyperspaceSector',
      'selectOrigin',
      'setMode',
      'subscribe',
      'toggleRoundTrip',
    ],
  );
  assert.deepEqual([...TRAVEL_MODES], ['shuttleport', 'starport', 'hyperspace']);
  assert.equal(DEFAULT_HYPERSPACE_SECTORS.length, SWG_HYPERSPACE_ZONES.length);
  assert.equal(SWG_TRAVEL_LIMITS.terminalMaxRange, 16);

  const snap = rt.getSnapshot();
  assert.equal(snap.sectors.length, 12);
  assert.equal(snap.currentSectorId, 'space_tatooine');
  assertDeepFrozen(snap);
});

test('decodes real EnterTicketPurchaseModeMessage, PlanetTravelPointListResponse, and HyperspaceMessage packets', () => {
  let now = 1000;
  const rt = createTicketTravelMapRuntime({ clock: () => now });

  // Arrival of terminal message before travel point list still records terminal state.
  const enterRes = rt.applyPacket(encodeEnterTicketPurchaseMode('tatooine', 'Mos Eisley', true));
  assert.equal(enterRes.ok, true);
  assert.equal(enterRes.handled, true);
  assert.equal(rt.getSnapshot().terminal.active, true);
  assert.equal(rt.getSnapshot().terminal.planet, 'tatooine');
  assert.equal(rt.getSnapshot().terminal.pointName, 'Mos Eisley');
  assert.equal(rt.getSnapshot().terminal.instantTravel, true);

  seedTwoPlanets(rt);
  // Once points arrive, pending terminal origin auto-resolves.
  assert.equal(rt.getSnapshot().origin.name, 'Mos Eisley');
  assert.equal(rt.getSnapshot().mode, 'starport');
  assert.equal(rt.getSnapshot().travelPoints.length, 4);

  // HyperspaceMessage wire codec integration.
  const hs1 = rt.applyPacket(encodeHyperspace(9876543210n));
  assert.equal(hs1.ok, true);
  assert.equal(hs1.handled, true);
  assert.equal(rt.getSnapshot().hyperspaceMessage.ownerId, '9876543210');
  assert.equal(rt.getSnapshot().hyperspaceMessage.count, 1);

  now = 2000;
  const hs2 = rt.applyPacket(encodeHyperspace(9876543210n));
  assert.equal(hs2.ok, true);
  assert.equal(rt.getSnapshot().hyperspaceMessage.count, 2);

  // Unhandled valid-length packet returns handled: false.
  const unknown = new Writer().u16(1).u32(0xdeadbeef).build();
  assert.deepEqual(rt.applyPacket(unknown), { ok: true, handled: false, type: null });

  // Malformed/truncated/detached packets rejected safely.
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  assert.equal(rt.applyPacket(null).ok, false);
  const badHs = new Writer().u16(2).u32(opcode('HyperspaceMessage')).u32(1).build();
  assert.equal(rt.applyPacket(badHs).code, 'protocol_error');
});

test('shuttleport vs starport routing, round-trip fares, and credit validation', () => {
  const rt = createTicketTravelMapRuntime({ interplanetarySurcharge: 100 });
  seedTwoPlanets(rt);

  // Incomplete route & same location guards.
  assert.equal(rt.buildPurchaseQuote().code, 'incomplete_route');
  assert.equal(rt.selectOrigin('tatooine', 'Mos Eisley').ok, true);
  assert.equal(rt.selectDestination('tatooine', 'Mos Eisley').ok, true);
  assert.equal(rt.buildPurchaseQuote().code, 'same_location');

  // Shuttleport intra-planetary succeeds.
  assert.equal(rt.setMode('shuttleport').ok, true);
  assert.equal(rt.selectDestination('tatooine', 'Anchorhead').ok, true);
  const intra = rt.buildPurchaseQuote();
  assert.equal(intra.ok, true);
  assert.equal(intra.quote.routeType, 'intraplanetary');
  assert.equal(intra.quote.oneWayFare, 1000);
  assert.equal(intra.quote.totalFare, 1000);
  assert.ok(intra.quote.distance > 0);
  assertDeepFrozen(intra);

  // Shuttleport rejects interplanetary routes.
  assert.equal(rt.selectDestination('naboo', 'Theed').ok, true);
  assert.equal(rt.buildPurchaseQuote().code, 'shuttleport_intraplanet_only');

  // Starport rejects non-interplanetary endpoints for interplanetary route.
  assert.equal(rt.setMode('starport').ok, true);
  assert.equal(rt.selectDestination('naboo', 'Moenia').ok, true);
  assert.equal(rt.buildPurchaseQuote().code, 'not_interplanetary');

  // Starport allows interplanetary between starports and doubles on round-trip.
  assert.equal(rt.selectDestination('naboo', 'Theed').ok, true);
  const oneWay = rt.buildPurchaseQuote();
  assert.equal(oneWay.ok, true);
  assert.equal(oneWay.quote.routeType, 'interplanetary');
  assert.equal(oneWay.quote.baseFare, 1200);
  assert.equal(oneWay.quote.interplanetarySurcharge, 100);
  assert.equal(oneWay.quote.oneWayFare, 1300);
  assert.equal(oneWay.quote.totalFare, 1300);

  assert.equal(rt.toggleRoundTrip(true).roundTrip, true);
  const rtQuote = rt.buildPurchaseQuote();
  assert.equal(rtQuote.quote.totalFare, 2600);

  // Credit checks.
  assert.equal(rt.commitTicketPurchase(NaN).code, 'invalid_credits');
  assert.equal(rt.commitTicketPurchase(Infinity).code, 'invalid_credits');
  assert.equal(rt.commitTicketPurchase(-5).code, 'invalid_credits');
  const poor = rt.commitTicketPurchase(2000);
  assert.equal(poor.ok, false);
  assert.equal(poor.code, 'insufficient_credits');
  assert.equal(poor.required, 2600);

  // Successful purchase.
  const bought = rt.commitTicketPurchase(5000);
  assert.equal(bought.ok, true);
  assert.equal(bought.remainingCredits, 2400);
  assert.equal(bought.ticket.roundTrip, true);
  assert.equal(bought.ticket.totalFare, 2600);
  assertDeepFrozen(bought);
  assert.equal(rt.getSnapshot().purchaseHistory.length, 1);

  // Out-of-range terminal validation.
  const farRt = createTicketTravelMapRuntime({ terminalDistance: 99 });
  seedTwoPlanets(farRt);
  farRt.selectOrigin('tatooine', 'Mos Eisley');
  farRt.selectDestination('tatooine', 'Anchorhead');
  assert.equal(farRt.buildPurchaseQuote().code, 'out_of_range');
});

test('hyperspace sector selection, fuel deduction, cooldown, combat/interdiction gates', () => {
  let now = 5000;
  const rt = createTicketTravelMapRuntime({
    currentSector: 'space_tatooine',
    fuel: 35,
    maxFuel: 50,
    cooldownMs: 3000,
    clock: () => now,
  });

  assert.equal(rt.buildHyperspaceJump().code, 'no_destination');
  assert.equal(rt.selectHyperspaceSector('space_unknown').code, 'unknown_sector');
  assert.equal(rt.buildHyperspaceJump('space_tatooine').code, 'same_zone');

  assert.equal(rt.selectHyperspaceSector('space_naboo').ok, true);
  const j1 = rt.buildHyperspaceJump('space_naboo');
  assert.equal(j1.ok, true);
  assert.equal(j1.jump.fromSectorId, 'space_tatooine');
  assert.equal(j1.jump.toSectorId, 'space_naboo');
  assert.equal(j1.jump.fuelCost, 20);
  assert.equal(j1.jump.fuelRemaining, 15);
  assert.ok(j1.jump.distance > 0);
  assertDeepFrozen(j1);
  assert.equal(rt.getSnapshot().currentSectorId, 'space_naboo');
  assert.equal(rt.getSnapshot().cooldownReady, false);

  // Immediate retry blocked by cooldown.
  now = 6000;
  const cdFail = rt.buildHyperspaceJump('space_corellia');
  assert.equal(cdFail.ok, false);
  assert.equal(cdFail.code, 'on_cooldown');
  assert.equal(cdFail.cooldownRemainingMs, 2000);

  // After cooldown expires, Corellia (cost 15) succeeds and leaves 0 fuel.
  now = 8000;
  const j2 = rt.buildHyperspaceJump('space_corellia');
  assert.equal(j2.ok, true);
  assert.equal(j2.jump.fuelRemaining, 0);

  // Next jump fails on insufficient fuel.
  now = 12000;
  const fuelFail = rt.buildHyperspaceJump('space_endor');
  assert.equal(fuelFail.ok, false);
  assert.equal(fuelFail.code, 'insufficient_fuel');

  // Combat / interdiction / offline hyperdrive flags.
  assert.equal(createTicketTravelMapRuntime({ inCombat: true }).buildHyperspaceJump('space_naboo').code, 'in_combat');
  assert.equal(createTicketTravelMapRuntime({ disrupted: true }).buildHyperspaceJump('space_naboo').code, 'interdicted');
  assert.equal(createTicketTravelMapRuntime({ hyperdriveReady: false }).buildHyperspaceJump('space_naboo').code, 'hyperdrive_offline');
});

test('prototype keys, non-finite inputs, bounded caps, subscriber isolation, and reset', () => {
  const rt = createTicketTravelMapRuntime({ maxHistory: 2, maxPointsPerPlanet: 2, maxSubscribers: 2 });

  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.selectOrigin(key, 'p').code, 'invalid_key');
    assert.equal(rt.selectDestination('tatooine', key).code, 'invalid_key');
    assert.equal(rt.selectHyperspaceSector(key).code, 'invalid_sector');
    assert.equal(rt.buildHyperspaceJump(key).code, 'invalid_sector');
    assert.equal(rt.applyMessage({
      type: 'EnterTicketPurchaseModeMessage',
      planetName: key,
      travelPointName: 'x',
      instantTravel: false,
    }).code, 'invalid_key');
  }

  // Non-finite coords, negative costs, prototype names, and cap enforcement.
  const res = rt.applyMessage({
    type: 'PlanetTravelPointListResponse',
    planetName: 'tatooine',
    travelPointNameList: ['__proto__', 'BadCoords', 'NegCost', 'A', 'B', 'C'],
    travelPointPointList: [
      { x: 0, y: 0, z: 0 },
      { x: NaN, y: 0, z: 0 },
      { x: 1, y: 2, z: 3 },
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      { x: 20, y: 0, z: 0 },
    ],
    travelPointCostList: [100, 100, -50, 100, 200, 300],
    travelPointInterplanetaryList: [true, true, true, true, true, true],
  });
  assert.equal(res.added, 2);
  assert.equal(res.skipped, 4);
  assert.equal(rt.getSnapshot().travelPoints.length, 2);

  // Bounded purchase history.
  rt.selectOrigin('tatooine', 'A');
  rt.selectDestination('tatooine', 'B');
  rt.commitTicketPurchase(1000);
  rt.commitTicketPurchase(1000);
  rt.commitTicketPurchase(1000);
  assert.equal(rt.getSnapshot().purchaseHistory.length, 2);
  assert.equal(rt.getSnapshot().purchaseHistory[0].ticketId, 'tkt_2');
  assert.equal(rt.getSnapshot().purchaseHistory[1].ticketId, 'tkt_3');
  assert.ok(TRAVEL_LIMITS.maxHistory >= 1);

  // Throwing subscriber does not break healthy subscriber.
  let seen = 0;
  const unsub1 = rt.subscribe(() => { throw new Error('boom'); });
  const unsub2 = rt.subscribe(() => { seen += 1; });
  rt.toggleRoundTrip();
  assert.equal(seen, 1);
  unsub1();
  unsub2();

  // Reset restores clean baseline while keeping API usable.
  rt.reset();
  const afterReset = rt.getSnapshot();
  assert.equal(afterReset.travelPoints.length, 0);
  assert.equal(afterReset.purchaseHistory.length, 0);
  assert.equal(afterReset.roundTrip, false);
  assert.equal(afterReset.sectors.length, 12);
});

test('mountTicketTravelMapPanel renders pure DOM tabbed UI, handles interactions, resists XSS, and destroys idempotently', () => {
  let now = 1000;
  const rt = createTicketTravelMapRuntime({ clock: () => now, cooldownMs: 1000 });
  const xssName = '<img src=x onerror=alert(1)>';
  rt.applyPacket(encodePlanetTravelPointList('tatooine', [
    { name: xssName, position: { x: 10, y: 0, z: 20 }, cost: 500, interplanetary: true },
    { name: 'Mos Entha', position: { x: 30, y: 0, z: 40 }, cost: 700, interplanetary: true },
  ]));

  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const panel = mountTicketTravelMapPanel(container, rt, { document: doc, credits: 2000 });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'ticket-travel-map');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'ticket-travel-map');

  // Verify 3 tabs and tab switching.
  const tabs = panel.el.queryBy((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Shuttle/Starport', 'Route Summary', 'Hyperspace Map']);

  const summaryPanel = panel.el.queryBy((n) => n.getAttribute('data-panel') === 'route-summary')[0];
  assert.equal(summaryPanel.hidden, true);
  tabs[1].dispatchEvent('click');
  assert.equal(summaryPanel.hidden, false);
  tabs[0].dispatchEvent('click');
  assert.equal(summaryPanel.hidden, true);

  // Select origin (with XSS payload), destination, toggle round-trip, and purchase.
  const originSelect = panel.el.queryBy((n) => n.getAttribute('data-role') === 'origin-select')[0];
  const destSelect = panel.el.queryBy((n) => n.getAttribute('data-role') === 'destination-select')[0];
  const rtCheck = panel.el.queryBy((n) => n.getAttribute('data-role') === 'round-trip-toggle')[0];
  const fareReadout = panel.el.queryBy((n) => n.getAttribute('data-role') === 'fare-readout')[0];
  const purchaseBtn = panel.el.queryBy((n) => n.getAttribute('data-action') === 'purchase-ticket')[0];

  assert.ok(originSelect.children.some((opt) => opt.textContent.includes(xssName)));
  originSelect.value = `tatooine\u0000${xssName}`;
  originSelect.dispatchEvent('change');
  destSelect.value = 'tatooine\u0000Mos Entha';
  destSelect.dispatchEvent('change');
  assert.match(fareReadout.textContent, /700 cr/);

  rtCheck.checked = true;
  rtCheck.dispatchEvent('change');
  assert.match(fareReadout.textContent, /1400 cr/);

  purchaseBtn.dispatchEvent('click');
  const lastTicketEl = panel.el.queryBy((n) => n.getAttribute('data-role') === 'last-ticket')[0];
  assert.ok(lastTicketEl.textContent.includes(xssName));
  assert.equal(rt.getSnapshot().purchaseHistory.length, 1);

  // Hyperspace map tab interaction.
  const sectorSelect = panel.el.queryBy((n) => n.getAttribute('data-role') === 'sector-select')[0];
  const jumpBtn = panel.el.queryBy((n) => n.getAttribute('data-action') === 'hyperspace-jump')[0];
  sectorSelect.value = 'space_naboo';
  sectorSelect.dispatchEvent('change');
  jumpBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().currentSectorId, 'space_naboo');

  // Null/undefined snapshot update does not throw.
  assert.doesNotThrow(() => panel.update(null));
  assert.doesNotThrow(() => panel.update(undefined));

  // Idempotent destroy removes listeners & detaches element.
  assert.ok(panel.el.listenerCount() > 0);
  panel.destroy();
  assert.equal(panel.el.listenerCount(), 0);
  assert.equal(panel.el.parentNode, null);
  assert.doesNotThrow(() => panel.destroy());
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static hygiene: zero node:* imports, zero Buffer, zero host paths, zero unsafe DOM sinks', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-ticket-travel-map.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-ticket-travel-map.js'), 'utf8');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  for (const [label, src] of [
    ['lib/parity/live-ticket-travel-map.js', libSrc],
    ['public/parity-ticket-travel-map.js', pubSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not use Buffer`);
    assert.equal(/\bprocess\.env\b/.test(src), false, `${label} must not access process.env`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${label} must not call require()`);
    assert.equal(hostPathRe.test(src), false, `${label} must not embed host paths`);
  }

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(pubSrc.includes(sink), false, `public/parity-ticket-travel-map.js must not use ${sink}`);
  }
});
