import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import {
  DEFAULT_SPACE_STATIONS,
  DOCK_LIMITS,
  STATION_FACTIONS,
  SWG_HYPERSPACE_ZONES,
  createSpaceStationDockRuntime,
  decodeStationHyperspacePacket,
} from '../lib/parity/live-space-station-dock.js';
import { mountSpaceStationDockPanel } from '../public/parity-space-station-dock.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeClock(startMs = 1_000) {
  let now = startMs;
  return {
    now: () => now,
    advance: (deltaMs) => {
      now += deltaMs;
      return now;
    },
    set: (nextMs) => {
      now = nextMs;
      return now;
    },
  };
}

function makeHyperspacePacket(ownerId = 424242n) {
  const buf = new ArrayBuffer(14);
  const view = new DataView(buf);
  view.setUint16(0, 2, true);
  view.setUint32(2, opcode('HyperspaceMessage'), true);
  view.setBigInt64(6, BigInt(ownerId), true);
  return new Uint8Array(buf);
}

// --- Lightweight deterministic mock DOM ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.disabled = false;
    this.hidden = false;
    this.selected = false;
    this.value = '';
    this._textContent = '';
  }

  get textContent() {
    return this._textContent;
  }

  set textContent(v) {
    this._textContent = String(v ?? '');
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  appendChild(child) {
    if (!child) return child;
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

  replaceChildren(...nextChildren) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const c of nextChildren) this.appendChild(c);
  }

  setAttribute(name, value) {
    const s = String(value);
    this.attributes.set(name, s);
    if (name === 'value') this.value = s;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  addEventListener(eventName, handler) {
    const list = this.listeners.get(eventName) ?? [];
    list.push(handler);
    this.listeners.set(eventName, list);
  }

  removeEventListener(eventName, handler) {
    const list = this.listeners.get(eventName);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatch(eventName) {
    const list = [...(this.listeners.get(eventName) ?? [])];
    for (const fn of list) fn({ type: eventName, target: this });
  }

  listenerCount() {
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    return total;
  }
}

function makeMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children) findAll(child, predicate, out);
  return out;
}

function findOne(root, predicate) {
  return findAll(root, predicate)[0] ?? null;
}

test('runtime API surface is frozen, covers all hyperspace zones, and snapshots are deep-frozen', () => {
  const clock = makeClock(500);
  const rt = createSpaceStationDockRuntime({ clock: clock.now });

  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(
    Object.keys(rt).sort(),
    [
      'commitRepair',
      'getSnapshot',
      'quoteRepair',
      'requestDocking',
      'requestLand',
      'reset',
      'selectStation',
      'subscribe',
      'tick',
      'undock',
    ],
  );

  const zones = new Set(DEFAULT_SPACE_STATIONS.map((s) => s.zone));
  for (const z of SWG_HYPERSPACE_ZONES) {
    assert.equal(zones.has(z), true, `Missing default station for zone ${z}`);
  }
  assert.deepEqual([...STATION_FACTIONS], ['neutral', 'rebel', 'imperial']);
  assert.ok(DOCK_LIMITS.maxStations >= 12);

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.stations), true);
  assert.equal(Object.isFrozen(snap.stations[0]), true);
  assert.equal(Object.isFrozen(snap.components), true);
  assert.equal(Object.isFrozen(snap.components[0]), true);
  assert.equal(Object.isFrozen(snap.shipPos), true);
  assert.throws(() => { snap.credits = 999999; }, TypeError);
  assert.throws(() => { snap.stations.push({}); }, TypeError);
  assert.throws(() => { snap.components[0].hp = 9999; }, TypeError);
});

test('selectStation validates keys, rejects prototype keys, and enforces undock before switch', () => {
  const clock = makeClock(1_000);
  const rt = createSpaceStationDockRuntime({ clock: clock.now, credits: 2_000 });

  for (const bad of ['__proto__', 'constructor', 'prototype', '', null, 123, 'bad key!']) {
    const res = rt.selectStation(bad);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'invalid_station_id');
  }

  assert.equal(rt.selectStation('missing_station').code, 'unknown_station');

  assert.equal(rt.selectStation('tatooine_station').ok, true);
  assert.equal(rt.requestDocking({ x: 100, y: 0, z: 0 }).ok, true);

  const blocked = rt.selectStation('corellia_station');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'currently_docked');

  // Re-selecting current docked station is idempotent.
  assert.equal(rt.selectStation('tatooine_station').ok, true);
});

test('requestDocking enforces range, non-finite position guards, toll deduction, and faction hostility', () => {
  const clock = makeClock(2_000);
  const rt = createSpaceStationDockRuntime({
    clock: clock.now,
    playerFaction: 'rebel',
    credits: 1_000,
  });

  // Non-finite positions rejected without changing state.
  for (const badPos of [
    null,
    { x: NaN, y: 0, z: 0 },
    { x: Infinity, y: 0, z: 0 },
    { x: 0, y: -Infinity, z: 0 },
    { x: '0', y: 0, z: 0 },
    { x: DOCK_LIMITS.maxCoord + 1, y: 0, z: 0 },
  ]) {
    const res = rt.requestDocking(badPos);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'invalid_position');
  }

  // Out of range check at neutral tatooine station (origin 0,0,0 range 600).
  const far = rt.requestDocking({ x: 1_000, y: 0, z: 0 });
  assert.equal(far.ok, false);
  assert.equal(far.code, 'out_of_range');
  assert.equal(rt.getSnapshot().credits, 1_000);

  // Imperial station denies rebel pilot even within docking range.
  assert.equal(rt.selectStation('dathomir_station').ok, true);
  const hostile = rt.requestDocking({ x: -1350, y: 310, z: 1420 });
  assert.equal(hostile.ok, false);
  assert.equal(hostile.code, 'faction_hostile');
  assert.equal(rt.getSnapshot().credits, 1_000);

  // Friendly rebel station allows docking and charges hyperspace toll.
  assert.equal(rt.selectStation('corellia_station').ok, true);
  const docked = rt.requestDocking({ x: 1200, y: 150, z: -700 });
  assert.equal(docked.ok, true);
  assert.equal(docked.tollPaid, 150);
  assert.equal(docked.credits, 850);
  assert.equal(rt.getSnapshot().totalTollsPaid, 150);

  // Insufficient toll credits check on a fresh low-credit runtime.
  const broke = createSpaceStationDockRuntime({ clock: clock.now, credits: 50 });
  const denied = broke.requestDocking({ x: 0, y: 0, z: 0 });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'insufficient_credits');
});

test('undock and docking cooldown obey injectable monotonic clock and tick()', () => {
  const clock = makeClock(10_000);
  const events = [];
  const rt = createSpaceStationDockRuntime({
    clock: clock.now,
    dockCooldownMs: 3_000,
    credits: 2_000,
  });
  const unsub = rt.subscribe((snap) => events.push(snap));

  assert.equal(rt.undock().code, 'not_docked');
  assert.equal(rt.requestDocking({ x: 0, y: 0, z: 0 }).ok, true);

  const undockRes = rt.undock();
  assert.equal(undockRes.ok, true);
  assert.equal(undockRes.cooldownUntilMs, 13_000);

  // Blocked while on cooldown.
  clock.set(11_500);
  const blocked = rt.requestDocking({ x: 0, y: 0, z: 0 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'dock_cooldown');
  assert.equal(blocked.remainingMs, 1_500);

  // Invalid tick values do not corrupt clock.
  const badTick = rt.tick(NaN);
  assert.equal(badTick.nowMs, 11_500);
  const regressTick = rt.tick(1_000);
  assert.equal(regressTick.nowMs, 11_500);

  // Advancing past cooldown clears remaining ms and notifies subscribers once.
  const countBefore = events.length;
  const readySnap = rt.tick(13_000);
  assert.equal(readySnap.dockCooldownRemainingMs, 0);
  assert.equal(events.length, countBefore + 1);

  assert.equal(rt.requestDocking({ x: 0, y: 0, z: 0 }).ok, true);
  unsub();
});

test('quoteRepair and commitRepair handle single slots, destroyed surcharge, friendly discount, refuel, and credit guards', () => {
  const clock = makeClock(1_000);
  const rt = createSpaceStationDockRuntime({
    clock: clock.now,
    playerFaction: 'rebel',
    credits: 10_000,
  });

  // Not docked yet.
  assert.equal(rt.quoteRepair('all').code, 'not_docked');
  assert.equal(rt.commitRepair('all', 10_000).code, 'not_docked');

  // Dock at friendly Corellia station (repairRate 1.2, refuelRate 1.0, 0.85x friendly discount).
  assert.equal(rt.selectStation('corellia_station').ok, true);
  assert.equal(rt.requestDocking({ x: 1200, y: 150, z: -800 }).ok, true);
  const startCredits = rt.getSnapshot().credits;

  // Prototype-key & unknown slot guards.
  for (const bad of ['__proto__', 'constructor', 'prototype', 'bad slot!']) {
    assert.equal(rt.quoteRepair(bad).code, 'invalid_slot');
    assert.equal(rt.commitRepair(bad, startCredits).code, 'invalid_slot');
  }
  assert.equal(rt.quoteRepair('nonexistent_slot').code, 'unknown_slot');

  // Destroyed slot gets 1.25x surcharge + 0.85x friendly discount.
  const armorQuote = rt.quoteRepair('armor_0');
  assert.equal(armorQuote.ok, true);
  assert.equal(armorQuote.factionMultiplier, DOCK_LIMITS.friendlyDiscountMultiplier);
  assert.equal(armorQuote.missingHp, 350);
  assert.equal(armorQuote.totalCost, Math.ceil(350 * 1.2 * 0.85 * 1.25));
  // Quote is pure / non-mutating.
  assert.equal(rt.getSnapshot().credits, startCredits);

  // Invalid credits argument rejected.
  for (const badCredits of [NaN, -10, Infinity, '100']) {
    assert.equal(rt.commitRepair('armor_0', badCredits).code, 'invalid_credits');
  }
  // Insufficient caller budget rejected without mutation.
  assert.equal(rt.commitRepair('armor_0', armorQuote.totalCost - 1).code, 'insufficient_credits');
  assert.equal(rt.getSnapshot().credits, startCredits);

  // Commit single slot repair.
  const armorCommit = rt.commitRepair('armor_0', startCredits);
  assert.equal(armorCommit.ok, true);
  assert.equal(armorCommit.creditsCharged, armorQuote.totalCost);
  assert.equal(armorCommit.creditsRemaining, startCredits - armorQuote.totalCost);
  assert.deepEqual([...armorCommit.repairedSlots], ['armor_0']);
  assert.equal(rt.getSnapshot().components.find((c) => c.slot === 'armor_0').destroyed, false);

  // Refuel only booster/capacitor.
  const refuelQuote = rt.quoteRepair('refuel');
  assert.equal(refuelQuote.ok, true);
  assert.equal(refuelQuote.boosterMissing, 480);
  assert.equal(refuelQuote.capacitorMissing, 550);
  const refuelCommit = rt.commitRepair('refuel');
  assert.equal(refuelCommit.ok, true);
  assert.equal(refuelCommit.refueled, true);
  assert.equal(rt.getSnapshot().booster.current, 800);
  assert.equal(rt.getSnapshot().capacitor.current, 1000);

  // Repair remaining slots with 'all', then verify idempotent alreadyFull.
  const allCommit = rt.commitRepair('all');
  assert.equal(allCommit.ok, true);
  assert.equal(rt.getSnapshot().hullSummary.missingHp, 0);

  const again = rt.commitRepair('all');
  assert.equal(again.ok, true);
  assert.equal(again.alreadyFull, true);
  assert.equal(again.creditsCharged, 0);
});

test('requestLand validates ports, deducts fee, enforces landing cooldown, and reset restores initial state', () => {
  const clock = makeClock(5_000);
  const rt = createSpaceStationDockRuntime({
    clock: clock.now,
    landCooldownMs: 4_000,
    credits: 1_000,
  });

  // Prototype-key & undocked guards.
  assert.equal(rt.requestLand('__proto__', 'mos_eisley').code, 'invalid_planet');
  assert.equal(rt.requestLand('tatooine', 'prototype').code, 'invalid_starport');
  assert.equal(rt.requestLand('tatooine', 'mos_eisley').code, 'not_docked');

  assert.equal(rt.requestDocking({ x: 0, y: 0, z: 0 }).ok, true);
  assert.equal(rt.requestLand('naboo', 'theed').code, 'invalid_landing_port');

  const landed = rt.requestLand('tatooine', 'mos_eisley');
  assert.equal(landed.ok, true);
  assert.equal(landed.feePaid, 50);
  assert.equal(landed.creditsRemaining, 850); // 1000 - 100 toll - 50 fee
  assert.equal(rt.getSnapshot().docked, false);
  assert.equal(rt.getSnapshot().lastLanding.starport, 'mos_eisley');

  // Re-dock and verify landing cooldown blocks immediate re-landing.
  assert.equal(rt.requestDocking({ x: 0, y: 0, z: 0 }).ok, true);
  const cdBlocked = rt.requestLand('tatooine', 'bestine');
  assert.equal(cdBlocked.ok, false);
  assert.equal(cdBlocked.code, 'land_cooldown');

  clock.advance(4_000);
  const landedAgain = rt.requestLand('tatooine', 'bestine');
  assert.equal(landedAgain.ok, true);

  const resetSnap = rt.reset();
  assert.equal(resetSnap.credits, 1_000);
  assert.equal(resetSnap.docked, false);
  assert.equal(resetSnap.lastLanding, null);
  assert.equal(resetSnap.totalTollsPaid, 0);
  assert.equal(resetSnap.totalRepairSpent, 0);
  assert.equal(resetSnap.totalLandingFeesPaid, 0);
});

test('decodeStationHyperspacePacket wires to parity index and space-messages codecs', () => {
  const pkt = makeHyperspacePacket(987654321n);
  const decoded = decodeStationHyperspacePacket(pkt);
  assert.ok(decoded);
  assert.equal(decoded.owner, 'space-messages');
  assert.equal(decoded.message.type, 'HyperspaceMessage');
  assert.equal(decoded.message.ownerId, '987654321');

  const rt = createSpaceStationDockRuntime({ initialPackets: [pkt] });
  const snap = rt.getSnapshot();
  assert.equal(snap.trackerStats.decodedPackets, 1);
  assert.equal(snap.trackerStats.lastHyperspaceEvent.ownerId, '987654321');
  assert.equal(decodeStationHyperspacePacket(new Uint8Array([1, 2])), null);
});

test('mountSpaceStationDockPanel supports tabbed DOM interaction, XSS-safe textContent, and idempotent destroy', () => {
  const clock = makeClock(1_000);
  const xssName = '<img src=x onerror="alert(1)"> Outpost';
  const rt = createSpaceStationDockRuntime({
    clock: clock.now,
    credits: 5_000,
    stations: [
      {
        id: 'xss_station',
        name: xssName,
        zone: 'space_tatooine',
        position: { x: 0, y: 0, z: 0 },
        dockingRange: 600,
        faction: 'neutral',
        tollCredits: 100,
        repairRatePerHp: 1,
        refuelRatePerUnit: 1,
        landingPorts: [
          { planet: 'tatooine', starport: 'mos_eisley', label: '<script>evil()</script> Port', feeCredits: 50 },
        ],
      },
    ],
    shipPos: { x: 0, y: 0, z: 0 },
  });

  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const panel = mountSpaceStationDockPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'space-station-dock');
  assert.equal(container.children.length, 1);

  const tabBtns = findAll(panel.el, (n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Stations', 'Repair Dock', 'Landing']);

  // Verify XSS payload is placed verbatim in textContent, never parsed into child <img>/<script> nodes.
  const stationNameEl = findOne(panel.el, (n) => n.className === 'parity-ssd-station-name');
  assert.equal(stationNameEl.textContent, xssName);
  assert.equal(findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT').length, 0);

  // Dock via Stations tab button.
  const dockBtn = findOne(panel.el, (n) => n.getAttribute('data-action') === 'dock');
  dockBtn.dispatch('click');
  assert.equal(rt.getSnapshot().docked, true);

  // Switch to Repair Dock tab and commit Repair All.
  tabBtns[1].dispatch('click');
  assert.equal(tabBtns[1].getAttribute('aria-selected'), 'true');
  const repairAllBtn = findOne(panel.el, (n) => n.getAttribute('data-action') === 'repair-all');
  repairAllBtn.dispatch('click');
  assert.equal(rt.getSnapshot().hullSummary.missingHp, 0);

  // Switch to Landing tab and verify XSS label rendered safely via textContent.
  tabBtns[2].dispatch('click');
  const portOpt = findOne(panel.el, (n) => n.tagName === 'OPTION');
  assert.ok(portOpt.textContent.includes('<script>evil()</script> Port'));
  const landBtn = findOne(panel.el, (n) => n.getAttribute('data-action') === 'land');
  landBtn.dispatch('click');
  assert.equal(rt.getSnapshot().docked, false);
  assert.equal(rt.getSnapshot().lastLanding.starport, 'mos_eisley');

  // Destroy is idempotent and prevents further update() work.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  const creditsBefore = findOne(panel.el, (n) => n.className === 'parity-ssd-credits').textContent;
  panel.update({ ...rt.getSnapshot(), credits: 999_999 });
  assert.equal(findOne(panel.el, (n) => n.className === 'parity-ssd-credits').textContent, creditsBefore);
});

test('static hygiene: zero unsafe sinks, zero Node-only deps, and zero forbidden terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-space-station-dock.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-space-station-dock.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-space-station-dock.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*\(|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must not use unsafe HTML/eval sinks');

  const nodeImportRe = /from\s+['"]node:/;
  const bufferRe = /\bBuffer\b/;
  assert.equal(nodeImportRe.test(libSrc), false, 'runtime must not import node:*');
  assert.equal(nodeImportRe.test(pubSrc), false, 'panel must not import node:*');
  assert.equal(bufferRe.test(libSrc), false, 'runtime must not reference Buffer');
  assert.equal(bufferRe.test(pubSrc), false, 'panel must not reference Buffer');

  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  assert.equal(forbiddenWordRe.test(libSrc), false, 'runtime contains forbidden term');
  assert.equal(forbiddenWordRe.test(pubSrc), false, 'panel contains forbidden term');
  assert.equal(forbiddenWordRe.test(testSrc), false, 'test contains forbidden term');

  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test must be deterministic');
});
