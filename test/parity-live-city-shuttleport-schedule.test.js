import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLASSIC_SWG_PORTS,
  PARITY_SHUTTLE_WIRING,
  PORT_STATUSES,
  PORT_TYPES,
  ROUTE_MODES,
  SHUTTLEPORT_LIMITS,
  SHUTTLE_SCHEDULE_TAB_IDS,
  TICKET_STATUSES,
  WAYPOINT_OBJECT_TAG,
  createCityShuttleportScheduleRuntime,
} from '../lib/parity/live-city-shuttleport-schedule.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { getParityWireOwner } from '../lib/parity/index.js';
import { mountCityShuttleportSchedulePanel } from '../public/parity-city-shuttleport-schedule.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.checked = false;
      this.selected = false;
      this.disabled = false;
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
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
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
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        fn({ type, target: this, currentTarget: this, ...ev });
      }
    }
    listenerCount() {
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      return total;
    }
  }

  const document = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  function findAll(root, predicate, acc = []) {
    if (predicate(root)) acc.push(root);
    for (const child of root.children) {
      findAll(child, predicate, acc);
    }
    return acc;
  }

  function findByRole(root, role) {
    return findAll(root, (el) => el.dataset?.role === role);
  }

  function collectText(root) {
    let out = root.textContent || '';
    for (const child of root.children) {
      out += ` ${collectText(child)}`;
    }
    return out;
  }

  function countListeners(root) {
    let total = root.listenerCount();
    for (const child of root.children) {
      total += countListeners(child);
    }
    return total;
  }

  return {
    document,
    container: new MockElement('div'),
    findAll,
    findByRole,
    collectText,
    countListeners,
  };
}

test('parity wiring matches object-baselines WAYP, index wire owners, and classic SWG Source ports', () => {
  assert.equal(WAYPOINT_OBJECT_TAG, OBJECT_TAGS.WAYP);
  assert.equal(PARITY_SHUTTLE_WIRING.waypointTag, 'PYAW');
  assert.equal(PARITY_SHUTTLE_WIRING.waypointName, 'WAYP');
  assert.equal(
    PARITY_SHUTTLE_WIRING.wireOwners.enterTicketPurchase,
    getParityWireOwner('EnterTicketPurchaseModeMessage'),
  );
  assert.equal(
    PARITY_SHUTTLE_WIRING.wireOwners.cancelTicket,
    getParityWireOwner('CancelTicketMessage'),
  );
  assert.equal(PARITY_SHUTTLE_WIRING.handlesTicketPurchaseMessage, true);
  assert.equal(PARITY_SHUTTLE_WIRING.handlesPlanetTravelListMessage, true);
  assert.equal(PARITY_SHUTTLE_WIRING.handlesCancelTicketMessage, true);

  assert.deepEqual(PORT_TYPES, ['starport', 'shuttleport']);
  assert.deepEqual(PORT_STATUSES, ['open', 'delayed', 'closed']);
  assert.deepEqual(TICKET_STATUSES, ['valid', 'boarded', 'cancelled', 'expired']);
  assert.deepEqual(ROUTE_MODES, ['cheapest', 'fewest-hops']);
  assert.deepEqual(SHUTTLE_SCHEDULE_TAB_IDS, ['departures', 'planner', 'tickets']);

  const ids = new Set(CLASSIC_SWG_PORTS.map((p) => p.id));
  for (const required of [
    'coronet_starport',
    'coronet_shuttle',
    'theed_starport',
    'mos_eisley_starport',
    'bestine_starport',
    'mos_entha_starport',
    'bela_vistal_shuttle',
    'dearic_starport',
    'tyrena_starport',
    'moenia_starport',
    'keren_starport',
    'nym_stronghold_starport',
    'dantooine_mining_starport',
    'dantooine_agro_starport',
    'narmle_starport',
    'dathomir_science_starport',
    'yavin4_mining_starport',
    'endor_smuggler_starport',
  ]) {
    assert.ok(ids.has(required), `Missing required classic port: ${required}`);
  }
});

test('deterministic departure countdowns, boarding windows, delayed offset, and monotonic tick', () => {
  let now = 0;
  const rt = createCityShuttleportScheduleRuntime({ clock: () => now });

  // Coronet Starport: cycle 180_000ms, boardingWindow 30_000ms, phaseOffset 0
  let coronet = rt.getSnapshot().ports.find((p) => p.id === 'coronet_starport');
  assert.equal(coronet.schedule.nextDepartureInMs, 0);
  assert.equal(coronet.schedule.isBoarding, true);
  assert.equal(coronet.schedule.state, 'boarding');

  // Advance to 60_000ms -> 120_000ms until next departure, 90_000ms until boarding
  const t1 = rt.tick(60_000);
  assert.equal(t1.ok, true);
  assert.equal(t1.advanced, true);
  coronet = rt.getSnapshot().ports.find((p) => p.id === 'coronet_starport');
  assert.equal(coronet.schedule.nextDepartureInMs, 120_000);
  assert.equal(coronet.schedule.boardingInMs, 90_000);
  assert.equal(coronet.schedule.isBoarding, false);
  assert.equal(coronet.schedule.state, 'scheduled');

  // Advance into boarding window at 155_000ms -> 25_000ms left, boarding
  rt.tick(155_000);
  coronet = rt.getSnapshot().ports.find((p) => p.id === 'coronet_starport');
  assert.equal(coronet.schedule.nextDepartureInMs, 25_000);
  assert.equal(coronet.schedule.isBoarding, true);

  // Backward tick is clamped monotonically
  const back = rt.tick(10_000);
  assert.equal(back.ok, true);
  assert.equal(back.clamped, true);
  assert.equal(back.advanced, false);
  assert.equal(rt.getSnapshot().nowMs, 155_000);

  // Delayed port shifts schedule deterministically
  const delayRes = rt.setPortStatus('coronet_starport', 'delayed', { delayMs: 45_000 });
  assert.equal(delayRes.ok, true);
  assert.equal(delayRes.port.schedule.state, 'delayed');
  assert.equal(delayRes.port.schedule.delayMs, 45_000);
  assert.equal(delayRes.port.schedule.nextDepartureInMs, 70_000);

  // Closed port clears schedule countdowns
  const closeRes = rt.setPortStatus('coronet_starport', 'closed');
  assert.equal(closeRes.ok, true);
  assert.equal(closeRes.port.schedule.state, 'closed');
  assert.equal(closeRes.port.schedule.nextDepartureInMs, null);
  assert.equal(closeRes.port.schedule.isBoarding, false);

  // Injectable clock advancing forward works monotonically
  now = 200_000;
  assert.equal(rt.getSnapshot().nowMs, 200_000);
  now = 100_000;
  assert.equal(rt.getSnapshot().nowMs, 200_000);
});

test('multi-hop routing supports cheapest vs fewest-hops, disabled port avoidance, taxes, and round-trip', () => {
  const rt = createCityShuttleportScheduleRuntime({ initialNowMs: 0 });

  // Intra-planet shuttle + inter-planet starport multi-hop route
  const multi = rt.planRoute({
    fromPortId: 'bela_vistal_shuttle',
    toPortId: 'theed_starport',
    mode: 'cheapest',
  });
  assert.equal(multi.ok, true);
  assert.equal(multi.hops, 2);
  assert.equal(multi.outbound.legs[0].mode, 'shuttle');
  assert.equal(multi.outbound.legs[0].toPortId, 'coronet_starport');
  assert.equal(multi.outbound.legs[1].mode, 'starport');
  assert.equal(multi.baseFare, 50 + 250);
  assert.equal(multi.totalCost, 300);

  // Apply heavy city tax on Coronet Starport -> cheapest avoids or shifts via Tyrena while fewest-hops differs
  const taxRes = rt.setPortTax('coronet_starport', { cityTaxCredits: 400, cityTaxPercent: 20 });
  assert.equal(taxRes.ok, true);

  const cheapTaxed = rt.planRoute({
    fromPortId: 'bela_vistal_shuttle',
    toPortId: 'theed_starport',
    mode: 'cheapest',
  });
  assert.equal(cheapTaxed.ok, true);
  assert.equal(cheapTaxed.outbound.legs[0].toPortId, 'tyrena_starport');
  assert.equal(cheapTaxed.totalCost, 50 + 390);

  // Test round-trip with asymmetric departure city taxes (Nym's Stronghold has 25 cr tax)
  rt.setPortTax('coronet_starport', { cityTaxCredits: 0, cityTaxPercent: 0 });
  const rtPlan = rt.planRoute({
    fromPortId: 'mos_eisley_starport',
    toPortId: 'nym_stronghold_starport',
    roundTrip: true,
  });
  assert.equal(rtPlan.ok, true);
  assert.equal(rtPlan.roundTrip, true);
  assert.equal(rtPlan.outbound.taxCredits, 0);
  assert.equal(rtPlan.returnRoute.taxCredits, 25);
  assert.equal(rtPlan.baseFare, 440);
  assert.equal(rtPlan.taxCredits, 25);
  assert.equal(rtPlan.totalCost, 465);

  // Closing Coronet Starport forces detour via Tyrena Starport
  rt.setPortStatus('coronet_starport', 'closed');
  const detour = rt.planRoute({
    fromPortId: 'bela_vistal_shuttle',
    toPortId: 'theed_starport',
  });
  assert.equal(detour.ok, true);
  assert.ok(!detour.outbound.path.includes('coronet_starport'));
  assert.ok(detour.outbound.path.includes('tyrena_starport'));

  // Closing origin or destination rejects cleanly
  const closedOrigin = rt.planRoute({ fromPortId: 'coronet_starport', toPortId: 'theed_starport' });
  assert.equal(closedOrigin.ok, false);
  assert.equal(closedOrigin.code, 'port_closed');

  // Player-city custom port integrates and routes through Corellia
  const reg = rt.registerPort({
    id: 'my_player_city',
    name: 'Source Oasis',
    planet: 'tatooine',
    type: 'shuttleport',
    isPlayerCity: true,
    cityTaxCredits: 35,
    x: 100,
    y: 10,
    z: 200,
  });
  assert.equal(reg.ok, true);
  const fromPlayerCity = rt.planRoute({ fromPortId: 'my_player_city', toPortId: 'theed_starport' });
  assert.equal(fromPlayerCity.ok, true);
  assert.equal(fromPlayerCity.outbound.legs[0].taxCredits, 35);
});

test('fewest-hops beats cheaper multi-hop route when direct lane carries higher fare', () => {
  const rt = createCityShuttleportScheduleRuntime({ seedDefaults: false });
  rt.registerPort({ id: 'hub_a', name: 'Hub A', planet: 'corellia', type: 'starport' });
  rt.registerPort({ id: 'hub_b', name: 'Hub B', planet: 'naboo', type: 'starport' });
  rt.registerPort({ id: 'hub_c', name: 'Hub C', planet: 'tatooine', type: 'starport', connections: [{ toPortId: 'hub_a', baseFare: 500 }, { toPortId: 'hub_b', baseFare: 100 }] });
  rt.registerPort({ id: 'hub_d', name: 'Hub D', planet: 'talus', type: 'starport', connections: [{ toPortId: 'hub_a', baseFare: 50 }, { toPortId: 'hub_b', baseFare: 50 }, { toPortId: 'hub_c', baseFare: 50 }] });

  const cheapest = rt.planRoute({ fromPortId: 'hub_a', toPortId: 'hub_c', mode: 'cheapest' });
  const fewest = rt.planRoute({ fromPortId: 'hub_a', toPortId: 'hub_c', mode: 'fewest-hops' });
  assert.equal(cheapest.ok, true);
  assert.equal(fewest.ok, true);
  assert.equal(cheapest.hops, 2);
  assert.equal(cheapest.totalCost, 100);
  assert.equal(fewest.hops, 1);
  assert.equal(fewest.totalCost, 500);
});

test('ticket FSM supports purchase, boarding window check, cancel refund, expiry, caps, and reset', () => {
  const rt = createCityShuttleportScheduleRuntime({
    initialNowMs: 0,
    maxTickets: 2,
    cancelFeePercent: 10,
    ticketTtlMs: 60_000,
  });

  // Purchase ticket #1 at Coronet (boarding at t=0)
  const p1 = rt.purchaseTicket({
    fromPortId: 'coronet_starport',
    toPortId: 'mos_eisley_starport',
    passengerName: 'Pilot One',
  });
  assert.equal(p1.ok, true);
  assert.equal(p1.ticket.status, 'valid');
  assert.equal(p1.ticket.waypointTag, 'PYAW');
  assert.equal(p1.ticket.totalCost, 250);

  // Purchase ticket #2 and cancel -> 10% fee, 90% refund
  const p2 = rt.purchaseTicket({
    fromPortId: 'theed_starport',
    toPortId: 'coronet_starport',
    roundTrip: true,
    passengerName: 'Pilot Two',
  });
  assert.equal(p2.ok, true);
  assert.equal(p2.ticket.totalCost, 500);

  const c2 = rt.cancelTicket(p2.ticket.id);
  assert.equal(c2.ok, true);
  assert.equal(c2.ticket.status, 'cancelled');
  assert.equal(c2.refundCredits, 450);
  assert.equal(c2.cancelFeeCredits, 50);

  // Double-cancel and board-after-cancel fail
  assert.equal(rt.cancelTicket(p2.ticket.id).code, 'invalid_transition');
  assert.equal(rt.boardShuttle(p2.ticket.id).code, 'invalid_transition');

  // Ticket #3 evicts oldest terminal ticket (#2) so active cap holds
  const p3 = rt.purchaseTicket({
    fromPortId: 'mos_eisley_starport',
    toPortId: 'bestine_starport',
    passengerName: 'Pilot Three',
  });
  assert.equal(p3.ok, true);
  assert.equal(rt.getSnapshot().counts.tickets, 2);

  // Cap rejects when all slots hold valid tickets
  const p4 = rt.purchaseTicket({
    fromPortId: 'theed_starport',
    toPortId: 'moenia_starport',
  });
  assert.equal(p4.ok, false);
  assert.equal(p4.code, 'ticket_cap_reached');

  // Boarding requires boarding window when flag is set
  rt.tick(50_000);
  const blocked = rt.boardShuttle(p1.ticket.id, { requireBoardingWindow: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'not_boarding');

  // Board without window restriction succeeds
  const boarded = rt.boardShuttle(p1.ticket.id);
  assert.equal(boarded.ok, true);
  assert.equal(boarded.ticket.status, 'boarded');
  assert.equal(rt.boardShuttle(p1.ticket.id).code, 'invalid_transition');
  assert.equal(rt.cancelTicket(p1.ticket.id).code, 'invalid_transition');

  // Tick past TTL expires remaining valid ticket (#3)
  rt.tick(60_000);
  const expired = rt.getSnapshot().tickets.find((t) => t.id === p3.ticket.id);
  assert.equal(expired.status, 'expired');

  // Subscribe receives updates and reset restores clean initial state
  let events = 0;
  const unsub = rt.subscribe(() => { events += 1; });
  rt.reset();
  unsub();
  rt.tick(5_000);
  assert.equal(events, 1);
  assert.equal(rt.getSnapshot().counts.tickets, 0);
  assert.equal(rt.getSnapshot().totals.spentCredits, 0);
});

test('prototype-key guards, non-finite guards, and deep-freeze snapshot immutability', () => {
  const rt = createCityShuttleportScheduleRuntime({ initialNowMs: 0 });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.registerPort({ id: badKey, planet: 'corellia', name: 'Bad' }).ok, false);
    assert.equal(rt.registerPort({ id: 'safe_port', planet: badKey, name: 'Bad' }).ok, false);
    assert.equal(rt.setPortTax(badKey, 10).ok, false);
    assert.equal(rt.setPortStatus(badKey, 'open').ok, false);
    assert.equal(rt.planRoute({ fromPortId: badKey, toPortId: 'coronet_starport' }).ok, false);
    assert.equal(rt.boardShuttle(badKey).ok, false);
    assert.equal(rt.cancelTicket(badKey).ok, false);
  }

  for (const badNum of [NaN, Infinity, -Infinity, -5]) {
    assert.equal(rt.tick(badNum).ok, false);
    assert.equal(rt.setPortTax('coronet_starport', badNum).ok, false);
    assert.equal(rt.setPortTax('coronet_starport', { cityTaxPercent: badNum }).ok, false);
    assert.equal(rt.registerPort({ id: 'bad_num', planet: 'corellia', cycleMs: badNum }).ok, false);
  }

  assert.equal(rt.setPortTax('coronet_starport', SHUTTLEPORT_LIMITS.maxTaxCredits + 1).ok, false);
  assert.equal(rt.setPortStatus('coronet_starport', 'teleporting').ok, false);

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.ports), true);
  assert.equal(Object.isFrozen(snap.ports[0]), true);
  assert.equal(Object.isFrozen(snap.ports[0].schedule), true);
  assert.equal(Object.isFrozen(snap.totals), true);
  assert.throws(() => { snap.nowMs = 999; }, TypeError);
  assert.throws(() => { snap.ports[0].cityTaxCredits = 999; }, TypeError);
});

test('mock-DOM panel mounts, switches 3 tabs, plans/buys/boards/cancels, prevents XSS, and destroys idempotently', () => {
  const dom = createMockDom();
  const rt = createCityShuttleportScheduleRuntime({ initialNowMs: 0 });
  const panel = mountCityShuttleportSchedulePanel(dom.container, rt, {
    document: dom.document,
    defaultFromPortId: 'bela_vistal_shuttle',
    defaultToPortId: 'theed_starport',
  });

  assert.equal(panel.el.dataset.parityFeature, 'city-shuttleport-schedule');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'city-shuttleport-schedule');

  const tabs = dom.findByRole(panel.el, 'tab');
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((b) => b.textContent), ['Departures', 'Route Planner', 'My Tickets']);

  // Departures tab lists classic ports
  assert.ok(dom.findByRole(panel.el, 'port-row').length >= 18);

  // Switch to Route Planner and plan route
  const plannerTab = tabs.find((b) => b.dataset.tab === 'planner');
  plannerTab.dispatchEvent('click');
  const planBtn = dom.findByRole(panel.el, 'btn-plan-route')[0];
  planBtn.dispatchEvent('click');
  assert.ok(dom.collectText(dom.findByRole(panel.el, 'route-summary')[0]).includes('300 cr'));

  // Enter XSS-like passenger name and purchase ticket
  const xssName = '<img src=x onerror=alert(1)>';
  const passInput = dom.findByRole(panel.el, 'passenger-input')[0];
  passInput.value = xssName;
  passInput.dispatchEvent('input');
  const buyBtn = dom.findByRole(panel.el, 'btn-purchase-ticket')[0];
  buyBtn.dispatchEvent('click');

  // Auto-switched to My Tickets tab; verify literal text rendered with zero <img> element created
  assert.equal(dom.findAll(panel.el, (n) => n.tagName === 'IMG').length, 0);
  assert.ok(dom.collectText(dom.findByRole(panel.el, 'ticket-header')[0]).includes(xssName));

  // Board via UI button
  const boardBtn = dom.findByRole(panel.el, 'btn-board-ticket')[0];
  boardBtn.dispatchEvent('click');
  assert.ok(dom.collectText(dom.findByRole(panel.el, 'ticket-header')[0]).includes('BOARDED'));

  // Purchase another ticket and cancel via UI button
  plannerTab.dispatchEvent('click');
  dom.findByRole(panel.el, 'btn-purchase-ticket')[0].dispatchEvent('click');
  dom.findByRole(panel.el, 'btn-cancel-ticket')[0].dispatchEvent('click');
  assert.ok(dom.collectText(dom.findByRole(panel.el, 'ticket-header')[0]).includes('CANCELLED'));

  // Idempotent destroy removes element & listeners cleanly
  panel.destroy();
  panel.destroy();
  assert.equal(dom.container.children.length, 0);
  assert.equal(dom.countListeners(panel.el), 0);
});

test('static purity: zero node imports, zero global binary buffer, zero Math.random/Date.now, zero unsafe sinks, clean branding', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-city-shuttleport-schedule.js');
  const uiPath = join(REPO_ROOT, 'public/parity-city-shuttleport-schedule.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-city-shuttleport-schedule.test.js');

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const nodeImportRe = new RegExp(`from\\s+['"]${'node'}:`, 'i');
  const bufferRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const randRe = new RegExp(`\\b${'Math'}\\.${'random'}\\b`);
  const dateNowRe = new RegExp(`\\b${'Date'}\\.${'now'}\\b`);
  const unsafeSinkRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document\\.' + 'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'}\\s*\\()`,
  );
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const brandBanRe = new RegExp(`\\b(?:${'leg' + 'ends'}|${'ledg' + 'end'})\\b`, 'i');

  assert.equal(nodeImportRe.test(libSrc), false, 'lib must not import node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public must not import node:*');
  assert.equal(bufferRe.test(libSrc), false, 'lib must not mention global binary buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'public must not mention global binary buffer');
  assert.equal(bufferRe.test(testSrc), false, 'test must not mention global binary buffer');
  assert.equal(randRe.test(libSrc), false, 'lib must not use Math random');
  assert.equal(randRe.test(uiSrc), false, 'public must not use Math random');
  assert.equal(dateNowRe.test(libSrc), false, 'lib must not use Date now fallback');
  assert.equal(dateNowRe.test(uiSrc), false, 'public must not use Date now fallback');
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public must not contain unsafe DOM sinks');
  assert.equal(hostPathRe.test(libSrc), false, 'lib must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'public must not contain host paths');
  assert.equal(hostPathRe.test(testSrc), false, 'test must not contain host paths');
  assert.equal(brandBanRe.test(libSrc), false, 'lib must not contain forbidden brand text');
  assert.equal(brandBanRe.test(uiSrc), false, 'public must not contain forbidden brand text');
  assert.equal(brandBanRe.test(testSrc), false, 'test must not contain forbidden brand text');
});
