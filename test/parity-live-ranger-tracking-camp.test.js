import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import {
  CREATURE_STATES,
  POSTURES,
  PVP_FACTIONS,
  PVP_FLAGS,
} from '../lib/parity/combat-state-rules.js';
import { SWG_RADAR_LIMITS } from '../lib/parity/ui-mediators.js';
import {
  CAMP_MODULE_SLOTS,
  CAMP_STATES,
  CAMP_TIERS,
  CAMP_TIER_ORDER,
  COMPASS_HEADINGS,
  CONTACT_CATEGORIES,
  MODULE_SPECS,
  RANGER_DEFAULTS,
  bearingDegreesToCompass,
  bearingRadiansToDegrees,
  computeTrackingRadius,
  createRangerTrackingCampRuntime,
} from '../lib/parity/live-ranger-tracking-camp.js';
import { mountRangerTrackingCampPanel } from '../public/parity-ranger-tracking-camp.js';

function makeMockDocument() {
  class MockNode {
    constructor(tagName) {
      this.tagName = String(tagName || '').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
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

function makeManualClock(start = 0) {
  let now = start;
  return {
    clock: () => now,
    advance(ms) {
      now += ms;
      return now;
    },
    set(ms) {
      now = ms;
      return now;
    },
  };
}

test('wires combat-state-rules, ui-mediators, and parity index cleanly', () => {
  const manual = makeManualClock(0);
  const rt = createRangerTrackingCampRuntime({
    clock: manual.clock,
    playerLevel: 50,
    initialSkill: 60,
  });

  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(CONTACT_CATEGORIES, ['creature', 'npc', 'player', 'harvestable']);
  assert.deepEqual(COMPASS_HEADINGS, ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
  assert.deepEqual(CAMP_MODULE_SLOTS, ['healing', 'wound', 'crafting', 'shuttle', 'mission', 'defense']);
  assert.deepEqual(CAMP_TIER_ORDER, ['basic', 'field', 'improved', 'high_tech', 'fortified', 'elite']);
  assert.equal(Object.keys(MODULE_SPECS).length, 6);

  const reg = rt.registerContact({
    id: 'imp_scout',
    name: 'Imperial Scout',
    category: 'npc',
    x: 0,
    y: 5,
    z: 40,
    level: 55,
    hp: 900,
    maxHp: 1000,
    wounds: 100,
    posture: POSTURES.Sneaking,
    states: 1n << BigInt(CREATURE_STATES.Cover),
    pvpFlags: PVP_FLAGS.YouCanAttack | PVP_FLAGS.CanAttackYou | PVP_FLAGS.IsEnemy,
    factionId: PVP_FACTIONS.Imperial,
  });
  assert.equal(reg.ok, true);
  // Cover (35) + Sneaking (25) = 60 effective concealment
  assert.equal(reg.effectiveConcealment, 60);

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.parity.wiredCoverage.wireMessages > 0, true);
  assert.equal(snap.parity.wiredCoverage.controllerCodecs > 0, true);
  assert.equal(snap.parity.wiredCoverage.objectTags > 0, true);
  assert.equal(snap.parity.wiredCoverage.uiMediatorModels > 0, true);
  assert.equal(snap.parity.hasPlayMusicWire, true);
  assert.equal(snap.parity.radarLimits.maxRange, SWG_RADAR_LIMITS.maxRange);

  const c = snap.radar.contacts[0];
  assert.equal(c.postureName, 'sneaking');
  assert.equal(c.stateNames.includes('cover'), true);
  assert.equal(c.alignedFaction, true);
  assert.equal(c.pvp.enemy, true);
  assert.equal(c.con.tier, 'red');
  assert.equal(c.ham.effectiveMax, 900);
  assert.equal(c.detected, true);
});

test('computes deterministic radar distance, bearing degrees, and 8-point compass headings', () => {
  assert.equal(bearingDegreesToCompass(0), 'N');
  assert.equal(bearingDegreesToCompass(45), 'NE');
  assert.equal(bearingDegreesToCompass(90), 'E');
  assert.equal(bearingDegreesToCompass(135), 'SE');
  assert.equal(bearingDegreesToCompass(180), 'S');
  assert.equal(bearingDegreesToCompass(225), 'SW');
  assert.equal(bearingDegreesToCompass(270), 'W');
  assert.equal(bearingDegreesToCompass(315), 'NW');
  assert.equal(bearingDegreesToCompass(359), 'N');
  assert.equal(Math.round(bearingRadiansToDegrees(Math.PI / 2)), 90);
  assert.equal(Math.round(bearingRadiansToDegrees(-Math.PI / 2)), 270);

  const rt = createRangerTrackingCampRuntime({ initialSkill: 50, initialNowMs: 0 });
  assert.equal(rt.setPlayerPosition({ x: 10, y: 0, z: 20, yaw: 0 }).ok, true);

  rt.registerContact({ id: 'n_1', category: 'creature', x: 10, z: 70 });
  rt.registerContact({ id: 'ne_1', category: 'npc', x: 40, z: 50 });
  rt.registerContact({ id: 'e_1', category: 'player', x: 60, z: 20 });
  rt.registerContact({ id: 's_1', category: 'harvestable', x: 10, z: -10 });
  rt.registerContact({ id: 'w_1', category: 'creature', x: -30, z: 20 });

  const scan = rt.scanArea();
  assert.equal(scan.ok, true);
  assert.equal(scan.detectedCount, 5);

  const byId = new Map(scan.contacts.map((c) => [c.id, c]));
  assert.equal(byId.get('n_1').compass, 'N');
  assert.equal(byId.get('n_1').bearingDeg, 0);
  assert.equal(byId.get('n_1').distance, 50);

  assert.equal(byId.get('ne_1').compass, 'NE');
  assert.equal(byId.get('ne_1').bearingDeg, 45);
  assert.equal(byId.get('ne_1').distance, Math.round(Math.hypot(30, 30) * 100) / 100);

  assert.equal(byId.get('e_1').compass, 'E');
  assert.equal(byId.get('e_1').bearingDeg, 90);
  assert.equal(byId.get('e_1').distance, 50);

  assert.equal(byId.get('s_1').compass, 'S');
  assert.equal(byId.get('s_1').bearingDeg, 180);
  assert.equal(byId.get('s_1').distance, 30);

  assert.equal(byId.get('w_1').compass, 'W');
  assert.equal(byId.get('w_1').bearingDeg, 270);
  assert.equal(byId.get('w_1').distance, 40);

  // Sorted deterministically by distance ascending, then id ascending.
  assert.deepEqual(
    scan.contacts.map((c) => c.id),
    ['s_1', 'w_1', 'ne_1', 'e_1', 'n_1'],
  );
});

test('scales tracking radius by Ranger skill and filters scent/concealment and categories', () => {
  assert.equal(computeTrackingRadius(0), RANGER_DEFAULTS.baseTrackRadius);
  assert.equal(computeTrackingRadius(100), RANGER_DEFAULTS.maxTrackRadius);
  assert.ok(computeTrackingRadius(50) > computeTrackingRadius(0));
  assert.ok(computeTrackingRadius(50) < computeTrackingRadius(100));

  const rt = createRangerTrackingCampRuntime({ initialSkill: 0, initialNowMs: 0 });
  rt.registerContact({ id: 'near_creature', category: 'creature', x: 0, z: 40 });
  rt.registerContact({ id: 'far_creature', category: 'creature', x: 0, z: 250 });
  rt.registerContact({
    id: 'scent_npc',
    category: 'npc',
    x: 0,
    z: 30,
    states: 1n << BigInt(CREATURE_STATES.MaskScent),
  });
  rt.registerContact({
    id: 'stealthed_player',
    category: 'player',
    x: 0,
    z: 20,
    concealment: 70,
  });
  rt.registerContact({
    id: 'ore_node',
    category: 'harvestable',
    x: 0,
    z: 15,
    resourceClass: 'ferric_ore',
  });

  // Skill 0: radius 64m -> far_creature out of range, scent_npc (45) and stealthed_player (70) masked.
  const scan0 = rt.scanArea();
  assert.deepEqual(scan0.contacts.map((c) => c.id), ['ore_node', 'near_creature']);
  assert.equal(scan0.outOfRangeCount, 1);
  assert.equal(scan0.maskedCount, 2);

  // Category filter: only harvestable.
  const harvestScan = rt.scanArea({ categories: ['harvestable'] });
  assert.deepEqual(harvestScan.contacts.map((c) => c.id), ['ore_node']);
  assert.equal(harvestScan.filteredOutCount, 4);

  // Skill 50: radius 288m -> reveals far_creature and scent_npc (45), still masks player (70).
  assert.equal(rt.setRangerSkill(50).ok, true);
  const scan50 = rt.scanArea();
  assert.deepEqual(
    scan50.contacts.map((c) => c.id),
    ['ore_node', 'scent_npc', 'near_creature', 'far_creature'],
  );
  assert.equal(scan50.outOfRangeCount, 0);
  assert.equal(scan50.maskedCount, 1);

  // Skill 80: reveals stealthed_player (70) too.
  assert.equal(rt.setRangerSkill(80).ok, true);
  const scan80 = rt.scanArea();
  assert.equal(scan80.detectedCount, 5);
  assert.equal(scan80.maskedCount, 0);

  // Removing a contact removes it cleanly from future scans.
  assert.equal(rt.removeContact('ore_node').ok, true);
  assert.equal(rt.removeContact('ore_node').code, 'contact_not_found');
  assert.equal(rt.scanArea().detectedCount, 4);
});

test('enforces all 6 field camp tiers, skill gates, module budgets, and visitor lifecycle', () => {
  const manual = makeManualClock(0);
  const rt = createRangerTrackingCampRuntime({ clock: manual.clock, initialSkill: 0 });

  assert.equal(CAMP_TIERS.basic.label, 'Basic');
  assert.equal(CAMP_TIERS.field.label, 'Field');
  assert.equal(CAMP_TIERS.improved.label, 'Improved');
  assert.equal(CAMP_TIERS.high_tech.label, 'High-Tech');
  assert.equal(CAMP_TIERS.fortified.label, 'Fortified');
  assert.equal(CAMP_TIERS.elite.label, 'Elite');

  // Skill gate prevents Field camp at skill 0.
  assert.equal(rt.deployCamp({ tier: 'field', modules: ['healing'] }).code, 'insufficient_skill');

  // Module budget & tier allowlist enforced on Basic camp.
  assert.equal(
    rt.deployCamp({ tier: 'basic', modules: ['healing', 'wound'] }).code,
    'module_budget_exceeded',
  );
  assert.equal(
    rt.deployCamp({ tier: 'basic', modules: ['defense'] }).code,
    'module_not_allowed',
  );

  // Deploy Basic camp with healing module.
  const deployed = rt.deployCamp({ tier: 'basic', name: 'Wayfar Outpost', modules: ['healing'] });
  assert.equal(deployed.ok, true);
  assert.equal(deployed.camp.state, CAMP_STATES.ACTIVE);
  assert.equal(deployed.camp.healBonus, CAMP_TIERS.basic.healBonus + 15);

  // Cannot deploy second camp while one is active.
  assert.equal(rt.deployCamp({ tier: 'basic', modules: [] }).code, 'camp_already_active');

  // Visitor radius check.
  assert.equal(rt.enterCamp('far_scout', { x: 100, z: 0 }).code, 'outside_camp_radius');
  assert.equal(rt.enterCamp('near_scout', { x: 5, z: 5, label: 'Near Scout' }).ok, true);
  assert.equal(rt.getSnapshot().camp.visitorCount, 1);

  assert.equal(rt.leaveCamp('missing').code, 'visitor_not_in_camp');
  assert.equal(rt.leaveCamp('near_scout').ok, true);
  assert.equal(rt.getSnapshot().camp.visitorCount, 0);

  // Teardown allows redeploying Elite camp at skill 100 with all 6 modules.
  assert.equal(rt.teardownCamp().ok, true);
  assert.equal(rt.teardownCamp().code, 'no_active_camp');
  assert.equal(rt.setRangerSkill(100).ok, true);

  assert.equal(
    rt.deployCamp({ tier: 'elite', modules: ['healing', 'healing'] }).code,
    'duplicate_module',
  );
  const elite = rt.deployCamp({
    tier: 'elite',
    modules: ['healing', 'wound', 'crafting', 'shuttle', 'mission', 'defense'],
  });
  assert.equal(elite.ok, true);
  assert.equal(elite.camp.moduleCount, 6);
  assert.equal(elite.camp.maxSlots, 6);
  assert.equal(elite.camp.defenseRating, CAMP_TIERS.elite.defenseRating + 25);
});

test('drives camp lifetime decay and expiry monotonically via tick(nowMs)', () => {
  const manual = makeManualClock(1_000);
  const rt = createRangerTrackingCampRuntime({
    clock: manual.clock,
    initialSkill: 20,
    decayWarningFraction: 0.25,
  });

  const dep = rt.deployCamp({
    tier: 'field',
    modules: ['healing', 'wound'],
    lifetimeMs: 100_000,
    nowMs: 1_000,
  });
  assert.equal(dep.ok, true);
  assert.equal(dep.camp.expiresAtMs, 101_000);
  assert.equal(dep.camp.integrity, 100);

  // Halfway through lifetime -> still active at 50%.
  const tHalf = rt.tick(51_000);
  assert.equal(tHalf.ok, true);
  assert.equal(tHalf.campState, CAMP_STATES.ACTIVE);
  assert.equal(tHalf.integrity, 50);
  assert.equal(tHalf.remainingMs, 50_000);

  // Backward tick must NOT rewind clock.
  const tBack = rt.tick(20_000);
  assert.equal(tBack.ok, true);
  assert.equal(tBack.clampedBackward, true);
  assert.equal(tBack.nowMs, 51_000);
  assert.equal(tBack.remainingMs, 50_000);

  // Enter visitor before decay warning.
  assert.equal(rt.enterCamp('camper_1').ok, true);

  // At 25% remaining (76_000ms) -> transitions to DECAYING.
  const tDecay = rt.tick(76_000);
  assert.equal(tDecay.changed, true);
  assert.equal(tDecay.campState, CAMP_STATES.DECAYING);
  assert.equal(tDecay.integrity, 25);

  // At expiry (101_000ms) -> transitions to EXPIRED and clears visitors.
  const tExp = rt.tick(101_000);
  assert.equal(tExp.changed, true);
  assert.equal(tExp.campState, CAMP_STATES.EXPIRED);
  assert.equal(tExp.remainingMs, 0);
  assert.equal(tExp.integrity, 0);
  assert.equal(rt.getSnapshot().camp.visitorCount, 0);
});

test('guards prototype keys, non-finite inputs, enforces caps, deep-freezes snapshots, and resets', () => {
  const rt = createRangerTrackingCampRuntime({
    maxContacts: 2,
    maxCampVisitors: 2,
    maxScanLogEntries: 5,
    initialNowMs: 0,
  });

  for (const badId of ['__proto__', 'constructor', 'prototype', 'bad id!', '']) {
    assert.equal(rt.registerContact({ id: badId, category: 'creature', x: 0, z: 0 }).ok, false);
    assert.equal(rt.removeContact(badId).ok, false);
    assert.equal(rt.enterCamp(badId).ok, false);
    assert.equal(rt.leaveCamp(badId).ok, false);
  }

  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 101]) {
    assert.equal(rt.setRangerSkill(badNum).ok, false);
  }
  assert.equal(rt.setPlayerPosition(Number.NaN, 0).ok, false);
  assert.equal(rt.setPlayerPosition(0, Number.POSITIVE_INFINITY).ok, false);
  assert.equal(rt.registerContact({ id: 'c_bad', category: 'creature', x: Number.NaN, z: 0 }).ok, false);
  assert.equal(rt.registerContact({ id: 'c_bad2', category: 'creature', x: 0, z: 0, concealment: 120 }).ok, false);
  assert.equal(rt.deployCamp({ tier: '__proto__' }).ok, false);
  assert.equal(rt.deployCamp({ tier: 'basic', modules: ['__proto__'] }).ok, false);
  assert.equal(rt.deployCamp({ tier: 'basic', lifetimeMs: Number.NaN }).ok, false);
  assert.equal(rt.tick(Number.NaN).ok, false);

  // Contact cap & log cap.
  assert.equal(rt.registerContact({ id: 'c1', category: 'creature', x: 5, z: 5 }).ok, true);
  assert.equal(rt.registerContact({ id: 'c2', category: 'npc', x: 6, z: 6 }).ok, true);
  assert.equal(rt.registerContact({ id: 'c3', category: 'player', x: 7, z: 7 }).code, 'contact_cap_reached');

  // Visitor cap.
  assert.equal(rt.deployCamp({ tier: 'basic', modules: ['healing'] }).ok, true);
  assert.equal(rt.enterCamp('v1').ok, true);
  assert.equal(rt.enterCamp('v2').ok, true);
  assert.equal(rt.enterCamp('v3').code, 'visitor_cap_reached');

  // Deep-freeze snapshot check.
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.ranger), true);
  assert.equal(Object.isFrozen(snap.ranger.position), true);
  assert.equal(Object.isFrozen(snap.radar.contacts), true);
  assert.equal(Object.isFrozen(snap.camp), true);
  assert.equal(Object.isFrozen(snap.camp.visitors), true);
  assert.equal(snap.scanLog.length, 5);
  assert.throws(() => {
    snap.camp.state = 'tampered';
  }, TypeError);

  // Subscribe / unsubscribe / reset.
  let notified = 0;
  const unsub = rt.subscribe(() => {
    notified += 1;
  });
  rt.reset();
  unsub();
  unsub();
  rt.reset();
  assert.equal(notified, 1);
  assert.equal(rt.getSnapshot().radar.contactCount, 0);
  assert.equal(rt.getSnapshot().camp.state, CAMP_STATES.NONE);
  assert.equal(rt.getSnapshot().scanLog.length, 0);
});

test('mountRangerTrackingCampPanel renders 3 tabs, executes controls, blocks XSS, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createRangerTrackingCampRuntime({ initialSkill: 20, initialNowMs: 0 });

  const xssName = '<script>alert(1)</script>';
  const xssCamp = '<img src=x onerror=alert(2)>';
  rt.registerContact({ id: 'c_xss', name: xssName, category: 'creature', x: 0, z: 25 });
  rt.deployCamp({ tier: 'field', name: xssCamp, modules: ['healing', 'wound'] });

  const actions = [];
  const panel = mountRangerTrackingCampPanel(container, rt, {
    document: doc,
    onAction: (res) => actions.push(res),
  });

  assert.equal(panel.el.dataset.parityFeature, 'ranger-tracking-camp');
  assert.equal(container.children.length, 1);

  // Verify 3 required tab labels.
  const tabLabels = [
    panel.el.findAll((n) => n.dataset.role === 'tab-radar')[0].textContent,
    panel.el.findAll((n) => n.dataset.role === 'tab-camp')[0].textContent,
    panel.el.findAll((n) => n.dataset.role === 'tab-log')[0].textContent,
  ];
  assert.deepEqual(tabLabels, ['Area Radar', 'Field Camp', 'Scan Log']);

  // Area Radar renders XSS name strictly via textContent.
  const contactNames = panel.el.findAll((n) => n.dataset.role === 'contact-name');
  assert.equal(contactNames[0].textContent, xssName);

  // Trigger Scan Area control.
  panel.el.findAll((n) => n.dataset.role === 'scan-button')[0].dispatchEvent('click');
  assert.ok(panel.el.findAll((n) => n.dataset.role === 'last-scan-summary').length === 1);

  // Switch to Field Camp tab and verify XSS camp label rendered literally.
  panel.el.findAll((n) => n.dataset.role === 'tab-camp')[0].dispatchEvent('click');
  assert.equal(panel.el.findAll((n) => n.dataset.role === 'camp-label')[0].textContent, xssCamp);

  // Enter camp via button.
  panel.el.findAll((n) => n.dataset.role === 'enter-camp-button')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().camp.visitorCount, 1);

  // Switch to Scan Log tab.
  panel.el.findAll((n) => n.dataset.role === 'tab-log')[0].dispatchEvent('click');
  assert.ok(panel.el.findAll((n) => n.dataset.role === 'scan-log-list').length === 1);

  // Set skill via control.
  const skillInput = panel.el.findAll((n) => n.dataset.role === 'skill-input')[0];
  skillInput.value = '60';
  panel.el.findAll((n) => n.dataset.role === 'set-skill-button')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().ranger.skill, 60);
  assert.ok(actions.length >= 3);

  // Idempotent destroy cleans up DOM and listeners.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static purity and branding checks: zero unsafe sinks, zero node:* imports, zero forbidden tokens', () => {
  const libSrc = readFileSync(fileURLToPath(new URL('../lib/parity/live-ranger-tracking-camp.js', import.meta.url)), 'utf8');
  const uiSrc = readFileSync(fileURLToPath(new URL('../public/parity-ranger-tracking-camp.js', import.meta.url)), 'utf8');
  const testSrc = readFileSync(fileURLToPath(import.meta.url), 'utf8');

  const unsafeSinks = [
    'inner' + 'HTML',
    'outer' + 'HTML',
    'insertAdjacent' + 'HTML',
    'document.' + 'write',
    'ev' + 'al(',
    'new ' + 'Function',
  ];
  for (const sink of unsafeSinks) {
    assert.equal(uiSrc.includes(sink), false, `Forbidden sink in public module: ${sink}`);
  }

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'public module must have zero Node-only usage');

  const nodeBufRe = new RegExp('\\b' + 'Buff' + 'er\\b');
  const mathRandomRe = new RegExp('Math\\.' + 'random');
  const dateNowRe = new RegExp('Date\\.' + 'now');
  const nodeImportRe = new RegExp('from\\s+[\'"]' + 'node:');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp('leg' + 'ends' + '|' + 'led' + 'gend', 'i');

  assert.equal(nodeBufRe.test(libSrc), false, 'lib must not reference Node byte-buffer global');
  assert.equal(mathRandomRe.test(libSrc), false, 'lib must not call random generator');
  assert.equal(dateNowRe.test(libSrc), false, 'lib must not call wall-clock fallback');
  assert.equal(nodeImportRe.test(libSrc), false, 'lib must not import node:*');

  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} contains forbidden brand text`);
  }
});
