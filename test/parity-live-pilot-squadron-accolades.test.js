import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { getParityWireOwner } from '../lib/parity/index.js';
import {
  SPACE_MESSAGE_NAMES,
  encodeShipUpdateTransformMessage,
} from '../lib/parity/space-messages.js';
import { SWG_HYPERSPACE_ZONES } from '../lib/parity/ui-mediators-space-custom.js';
import {
  ACE_MEDALS,
  ACE_RANKS,
  FORMATION_PROFILES,
  SHIP_CLASSES,
  SQUADRON_FACTIONS,
  SQUADRON_FACTION_PROFILES,
  SQUADRON_FORMATIONS,
  SQUADRON_LIMITS,
  SQUADRON_WIRE_MESSAGES,
  createPilotSquadronAccoladesRuntime,
} from '../lib/parity/live-pilot-squadron-accolades.js';
import { mountPilotSquadronAccoladesPanel } from '../public/parity-pilot-squadron-accolades.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockDocument() {
  function createNode(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const node = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      hidden: false,
      disabled: false,
      dataset: {},
      style: {},
      parentNode: null,
      children,
      get firstChild() {
        return children[0] ?? null;
      },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = node;
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) {
          children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      replaceChildren(...next) {
        for (const c of children) c.parentNode = null;
        children.length = 0;
        for (const n of next) node.appendChild(n);
      },
      remove() {
        if (node.parentNode) node.parentNode.removeChild(node);
      },
      setAttribute(name, val) {
        attrs.set(String(name), String(val));
      },
      getAttribute(name) {
        return attrs.has(String(name)) ? attrs.get(String(name)) : null;
      },
      addEventListener(type, fn) {
        let list = listeners.get(type);
        if (!list) {
          list = [];
          listeners.set(type, list);
        }
        list.push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(type) {
        const list = [...(listeners.get(type) ?? [])];
        for (const fn of list) fn({ type, target: node });
      },
      _listenerCount() {
        let total = 0;
        for (const list of listeners.values()) total += list.length;
        return total;
      },
    };
    return node;
  }

  return {
    createElement: createNode,
  };
}

function findAll(root, predicate, out = []) {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function findOne(root, predicate) {
  return findAll(root, predicate)[0] ?? null;
}

function countAllListeners(root) {
  let count = typeof root._listenerCount === 'function' ? root._listenerCount() : 0;
  for (const child of root.children ?? []) {
    count += countAllListeners(child);
  }
  return count;
}

function makeClock(startMs = 1_000_000) {
  let current = startMs;
  return {
    now: () => current,
    advance: (delta) => {
      current += delta;
      return current;
    },
    set: (val) => {
      current = val;
      return current;
    },
  };
}

test('static hygiene: zero node:* imports, zero Buffer, zero host paths, zero unsafe DOM sinks, zero forbidden branding', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-pilot-squadron-accolades.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-pilot-squadron-accolades.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-pilot-squadron-accolades.test.js'), 'utf8');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  const mathRandomRe = new RegExp(`\\bMath\\.${'random'}\\s*\\(`);

  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc]]) {
    assert.equal(/['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(hostPathRe.test(src), false, `${label} must not contain host paths`);
    assert.equal(mathRandomRe.test(src), false, `${label} must not use non-deterministic RNG`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} must not include forbidden word`);
  }
  assert.equal(mathRandomRe.test(testSrc), false, 'test must not use non-deterministic RNG');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test must not include forbidden word');

  const unsafeSinks = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function'];
  for (const sink of unsafeSinks) {
    assert.equal(uiSrc.includes(sink), false, `UI panel contains unsafe sink: ${sink}`);
  }

  for (const name of SPACE_MESSAGE_NAMES) {
    assert.equal(SQUADRON_WIRE_MESSAGES[name].owner, getParityWireOwner(name));
    assert.equal(SQUADRON_WIRE_MESSAGES[name].registered, true);
  }
  for (const faction of SQUADRON_FACTIONS) {
    assert.ok(SWG_HYPERSPACE_ZONES.includes(SQUADRON_FACTION_PROFILES[faction].hqZone));
  }
});

test('faction switch, formation changes, wingman roster & bounded caps', () => {
  const clock = makeClock(10_000);
  const rt = createPilotSquadronAccoladesRuntime({ clock: clock.now });

  const initial = rt.getSnapshot();
  assert.equal(initial.squadron.faction, 'rebel');
  assert.equal(initial.squadron.hqZone, 'space_yavin4');
  assert.equal(initial.formation.id, 'wedge');
  assert.deepEqual(initial.availableZones, [...SWG_HYPERSPACE_ZONES]);

  const badFaction = rt.setSquadronFaction('neutral');
  assert.equal(badFaction.ok, false);
  assert.equal(badFaction.code, 'invalid_faction');

  const imp = rt.setSquadronFaction('imperial');
  assert.equal(imp.ok, true);
  assert.equal(imp.snapshot.squadron.faction, 'imperial');
  assert.equal(imp.snapshot.squadron.hqZone, 'space_endor');
  assert.equal(imp.snapshot.squadron.name, 'Black Squadron');

  const free = rt.setSquadronFaction('freelance');
  assert.equal(free.ok, true);
  assert.equal(free.snapshot.squadron.faction, 'freelance');
  assert.equal(free.snapshot.squadron.hqZone, 'space_tatooine');

  // Wingman roster + wing_leader medal at 3+
  assert.equal(rt.addWingman({ id: 'w1', callsign: 'Viper-2', shipClass: 'firespray' }).ok, true);
  assert.equal(rt.addWingman({ id: 'w2', callsign: 'Viper-3', shipClass: 'z95' }).ok, true);
  const third = rt.addWingman({ id: 'w3', callsign: 'Viper-4', shipClass: 'xwing', integrityPct: 85, shieldPct: 90 });
  assert.equal(third.ok, true);
  assert.ok(third.snapshot.ace.unlockedMedalIds.includes('wing_leader'));
  assert.equal(third.snapshot.wingmanCount, 3);

  // Bounded cap enforcement
  for (let i = 4; i <= SQUADRON_LIMITS.maxWingmen; i += 1) {
    assert.equal(rt.addWingman({ id: `w${i}`, callsign: `Viper-${i + 1}` }).ok, true);
  }
  const overCap = rt.addWingman({ id: 'w_overflow', callsign: 'Extra-9' });
  assert.equal(overCap.ok, false);
  assert.equal(overCap.code, 'wingman_cap_reached');

  // Updating an existing wingman inside a full roster is allowed
  const updated = rt.addWingman({ id: 'w1', callsign: 'Viper-2-Prime', integrityPct: 60, shieldPct: 75 });
  assert.equal(updated.ok, true);
  assert.equal(updated.snapshot.wingmanCount, SQUADRON_LIMITS.maxWingmen);
  assert.equal(updated.snapshot.wingmen[0].callsign, 'Viper-2-Prime');

  // Remove wingman
  assert.equal(rt.removeWingman('nonexistent').ok, false);
  const removed = rt.removeWingman('w2');
  assert.equal(removed.ok, true);
  assert.equal(removed.snapshot.wingmanCount, SQUADRON_LIMITS.maxWingmen - 1);

  // Formations & formation_master medal
  assert.equal(rt.setFormation('diamond').ok, false);
  assert.equal(rt.setFormation('echelon').ok, true);
  assert.equal(rt.setFormation('spread').ok, true);
  const escort = rt.setFormation('escort');
  assert.equal(escort.ok, true);
  assert.ok(escort.snapshot.ace.unlockedMedalIds.includes('formation_master'));
  assert.deepEqual(
    escort.snapshot.wingmen[0].offset,
    FORMATION_PROFILES.escort.offsets[0] && {
      x: FORMATION_PROFILES.escort.offsets[0].x,
      y: FORMATION_PROFILES.escort.offsets[0].y,
      z: FORMATION_PROFILES.escort.offsets[0].z,
    },
  );
});

test('sortie kills, deterministic streak clock tick, ace ranks, medals & milestones', () => {
  const clock = makeClock(50_000);
  const rt = createPilotSquadronAccoladesRuntime({ clock: clock.now, maxRecentKills: 5 });

  // First kill unlocks first_sortie
  const k1 = rt.recordSortieKill('tie_fighter', 1);
  assert.equal(k1.ok, true);
  assert.equal(k1.snapshot.kills.total, 1);
  assert.equal(k1.snapshot.kills.streak, 1);
  assert.ok(k1.unlockedMedals.includes('first_sortie'));

  // 4 more kills reach hot streak (5)
  for (let i = 0; i < 4; i += 1) {
    assert.equal(rt.tick(clock.advance(5_000)).ok, true);
    rt.recordSortieKill('tie_interceptor', 2);
  }
  let snap = rt.getSnapshot();
  assert.equal(snap.kills.total, 5);
  assert.equal(snap.kills.streak, 5);
  assert.equal(snap.kills.bestStreak, 5);
  assert.equal(snap.kills.recent.length, 5);
  assert.ok(snap.ace.unlockedMedalIds.includes('five_streak'));
  assert.ok(snap.ace.rank.index >= 1, 'should promote past Novice Pilot');

  // Projected future snapshot does not mutate internal state
  const projected = rt.getSnapshot(clock.now() + SQUADRON_LIMITS.streakTimeoutMs + 1_000);
  assert.equal(projected.kills.streak, 0);
  assert.equal(projected.kills.streakRemainingMs, 0);
  assert.equal(rt.getSnapshot().kills.streak, 5);

  // Real tick past streak timeout expires active streak while preserving bestStreak
  const expired = rt.tick(clock.advance(SQUADRON_LIMITS.streakTimeoutMs));
  assert.equal(expired.ok, true);
  assert.equal(expired.streakExpired, true);
  assert.equal(expired.snapshot.kills.streak, 0);
  assert.equal(expired.snapshot.kills.bestStreak, 5);

  // Backward tick is safely clamped
  const backward = rt.tick(1_000);
  assert.equal(backward.ok, true);
  assert.equal(backward.dtMs, 0);

  // Tier 4 & Tier 5 kills unlock hunter/slayer medals
  const t4 = rt.recordSortieKill('decimator', 4);
  assert.ok(t4.unlockedMedals.includes('tier4_hunter'));
  const t5 = rt.recordSortieKill('frigate', 5);
  assert.ok(t5.unlockedMedals.includes('tier5_slayer'));

  // Bounded recent kills cap
  assert.equal(t5.snapshot.kills.recent.length, 5);
  assert.equal(t5.snapshot.kills.recent[0].shipClass, 'frigate');

  // Manual ace milestones (catalog + custom + idempotency)
  const m1 = rt.recordAceMilestone('deep_space_scout');
  assert.equal(m1.ok, true);
  assert.equal(m1.alreadyRecorded, false);
  assert.ok(m1.snapshot.ace.unlockedMedalIds.includes('deep_space_scout'));

  const m1Dup = rt.recordAceMilestone('deep_space_scout');
  assert.equal(m1Dup.ok, true);
  assert.equal(m1Dup.alreadyRecorded, true);

  const custom = rt.recordAceMilestone('sector_ace_bonus');
  assert.equal(custom.ok, true);
  assert.equal(custom.medal, null);
  assert.equal(custom.snapshot.ace.milestoneCount, 2);

  // Push to max rank (star_ace)
  for (let i = 0; i < 300; i += 1) {
    rt.recordSortieKill('corvette', 5);
  }
  snap = rt.getSnapshot();
  assert.equal(snap.ace.rank.id, ACE_RANKS[ACE_RANKS.length - 1].id);
  assert.equal(snap.ace.nextRank, null);
  assert.equal(snap.ace.progressRatio, 1);
  assert.ok(snap.ace.unlockedMedalIds.includes('ace_wing'));
  assert.equal(snap.ace.medals.length, ACE_MEDALS.length);
  assert.ok(SHIP_CLASSES.length >= 10);

  // Reset restores clean baseline
  const resetSnap = rt.reset();
  assert.equal(resetSnap.kills.total, 0);
  assert.equal(resetSnap.kills.streak, 0);
  assert.equal(resetSnap.wingmanCount, 0);
  assert.equal(resetSnap.ace.unlockedCount, 0);
  assert.equal(resetSnap.ace.milestoneCount, 0);
});

test('prototype-key, non-finite guards, immutability, subscriber isolation & seed packets', () => {
  const clock = makeClock(2_000);
  const seedPacket = encodeShipUpdateTransformMessage({
    shipId: 777,
    transform: {
      rotation: { w: 1, x: 0, y: 0, z: 0 },
      position: { x: 100, y: 50, z: -200 },
    },
    velocity: { x: 10, y: 0, z: -5 },
    yawRate: 0,
    pitchRate: 0,
    rollRate: 0,
    syncStampLong: 10,
  });

  const rt = createPilotSquadronAccoladesRuntime({
    clock: clock.now,
    initialPackets: [seedPacket],
  });

  assert.equal(rt.getSnapshot().spaceTelemetry.trackedShips, 1);

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.setSquadronFaction(badKey).ok, false);
    assert.equal(rt.setFormation(badKey).ok, false);
    assert.equal(rt.addWingman({ id: badKey, callsign: 'Bad' }).ok, false);
    assert.equal(rt.removeWingman(badKey).ok, false);
    assert.equal(rt.recordSortieKill(badKey, 1).ok, false);
    assert.equal(rt.recordAceMilestone(badKey).ok, false);
  }
  assert.equal(({}).polluted, undefined);

  // Non-finite guards
  for (const badNum of [NaN, Infinity, -Infinity]) {
    assert.equal(rt.recordSortieKill('xwing', badNum).ok, false);
    assert.equal(rt.tick(badNum).ok, false);
    assert.equal(rt.addWingman({ id: 'nf1', integrityPct: badNum }).ok, false);
    assert.equal(rt.addWingman({ id: 'nf2', shieldPct: badNum }).ok, false);
    assert.equal(rt.addWingman({ id: 'nf3', kills: badNum }).ok, false);
  }
  assert.equal(rt.recordSortieKill('xwing', 0).ok, false);
  assert.equal(rt.recordSortieKill('xwing', 6).ok, false);
  assert.equal(rt.recordSortieKill('xwing', 2.5).ok, false);

  // Deep-frozen immutable snapshot
  const snap = rt.getSnapshot();
  assert.throws(() => {
    snap.kills.total = 999;
  }, TypeError);
  assert.throws(() => {
    snap.squadron.faction = 'imperial';
  }, TypeError);
  assert.throws(() => {
    snap.availableZones.push('space_fake');
  }, TypeError);

  // Subscriber receives updates and errors are isolated
  let calls = 0;
  const unsubBad = rt.subscribe(() => {
    throw new Error('boom');
  });
  const unsubGood = rt.subscribe(() => {
    calls += 1;
  });
  rt.setFormation('spread');
  assert.equal(calls, 1);
  unsubGood();
  unsubGood(); // idempotent
  unsubBad();
  rt.setFormation('wedge');
  assert.equal(calls, 1);
});

test('mock-DOM panel mount, tab interactions, XSS-safe textContent & idempotent destroy', () => {
  const clock = makeClock(100_000);
  const rt = createPilotSquadronAccoladesRuntime({
    clock: clock.now,
    squadronName: '<script>alert(1)</script>',
  });
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const panel = mountPilotSquadronAccoladesPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'pilot-squadron-accolades');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'pilot-squadron-accolades');
  assert.equal(container.children.length, 1);

  const tabBtns = findAll(panel.el, (n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(
    tabBtns.map((b) => b.textContent),
    ['Squadron & Formation', 'Sortie Kills', 'Ace Medals'],
  );

  // XSS check: script tag rendered only as literal textContent
  const summaryName = findOne(panel.el, (n) => n.className === 'ppsa-summary-name');
  assert.ok(summaryName.textContent.includes('<script>alert(1)</script>'));
  assert.equal(findOne(panel.el, (n) => n.tagName === 'SCRIPT'), null);

  // Click Imperial faction button
  const impBtn = findOne(panel.el, (n) => n.getAttribute('data-faction') === 'imperial');
  impBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().squadron.faction, 'imperial');

  // Click Spread formation button
  const spreadBtn = findOne(panel.el, (n) => n.getAttribute('data-formation') === 'spread');
  spreadBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().formation.id, 'spread');

  // Add wingman with XSS payload in callsign
  const callsignInput = findOne(panel.el, (n) => n.className.includes('ppsa-wingman-callsign'));
  callsignInput.value = '<img src=x onerror=alert(2)>';
  const addBtn = findOne(panel.el, (n) => n.getAttribute('data-action') === 'add-wingman');
  addBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().wingmanCount, 1);
  assert.equal(findOne(panel.el, (n) => n.tagName === 'IMG'), null);
  const wmName = findOne(panel.el, (n) => n.className === 'ppsa-wingman-name');
  assert.ok(wmName.textContent.includes('<img src=x onerror=alert(2)>'));

  // Remove wingman
  const removeBtn = findOne(panel.el, (n) => n.getAttribute('data-remove-wingman') !== null);
  removeBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().wingmanCount, 0);

  // Switch to Sortie Kills tab and record a kill
  tabBtns[1].dispatchEvent('click');
  const killShip = findOne(panel.el, (n) => n.className.includes('ppsa-kill-ship'));
  const killTier = findOne(panel.el, (n) => n.className.includes('ppsa-kill-tier'));
  killShip.value = 'corvette';
  killTier.value = '4';
  const recordBtn = findOne(panel.el, (n) => n.getAttribute('data-action') === 'record-kill');
  recordBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().kills.total, 1);
  assert.equal(rt.getSnapshot().kills.byTier['4'], 1);

  // Switch to Ace Medals tab and log milestone
  tabBtns[2].dispatchEvent('click');
  const msBtn = findOne(panel.el, (n) => n.getAttribute('data-milestone') === 'wing_savior');
  msBtn.dispatchEvent('click');
  assert.ok(rt.getSnapshot().ace.unlockedMedalIds.includes('wing_savior'));

  // Idempotent destroy cleans up listeners and detaches element
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(countAllListeners(panel.el), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
});
