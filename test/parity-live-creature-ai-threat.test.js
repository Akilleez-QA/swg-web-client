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
import {
  ATTACK_MODES,
  MOB_AI_STATES,
  THREAT_DEFAULTS,
  THREAT_HYSTERESIS,
  createCreatureAiThreatRuntime,
} from '../lib/parity/live-creature-ai-threat.js';
import { mountCreatureAiThreatPanel } from '../public/parity-creature-ai-threat.js';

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

function makeManualClock(start = 1_000) {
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

test('registers mobs with combat-state-rules enrichment and sorted threat table', () => {
  const manual = makeManualClock(1_000);
  const rt = createCreatureAiThreatRuntime({ clock: manual.clock, playerLevel: 50 });

  assert.equal(Object.isFrozen(rt), true);
  assert.equal(THREAT_HYSTERESIS.melee, 1.1);
  assert.equal(THREAT_HYSTERESIS.ranged, 1.3);

  const reg = rt.registerMob({
    id: 'krayt_1',
    name: 'Ancient Krayt Dragon',
    level: 55,
    leashDistance: 64,
    hp: 4500,
    maxHp: 5000,
    wounds: 200,
    posture: POSTURES.Upright,
    states: 1n << BigInt(CREATURE_STATES.CombatAttitudeAggressive),
    pvpFlags: PVP_FLAGS.YouCanAttack | PVP_FLAGS.CanAttackYou | PVP_FLAGS.IsEnemy,
    factionId: PVP_FACTIONS.Imperial,
  });
  assert.equal(reg.ok, true);

  assert.equal(rt.recordThreat('krayt_1', 'dps_b', 250, 'damage').ok, true);
  assert.equal(rt.recordThreat('krayt_1', 'tank_a', 500, 'damage').ok, true);
  assert.equal(rt.recordThreat('krayt_1', 'healer_c', 250, 'heal').ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.selectedMobId, 'krayt_1');
  assert.equal(snap.selectedMob.aiState, MOB_AI_STATES.COMBAT);
  assert.equal(snap.selectedMob.postureName, 'upright');
  assert.equal(snap.selectedMob.alignedFaction, true);
  assert.equal(snap.selectedMob.pvp.enemy, true);
  assert.equal(snap.selectedMob.con.tier, 'red');
  assert.equal(snap.selectedMob.ham.effectiveMax, 4800);
  assert.equal(snap.selectedMob.targetActorId, 'tank_a');
  assert.equal(snap.selectedMob.stateNames.includes('combat'), true);

  // Sorted descending by threat, deterministic lexicographic tie-break (dps_b before healer_c).
  assert.deepEqual(
    snap.threatTable.map((r) => [r.rank, r.actorId, r.threat]),
    [
      [1, 'tank_a', 500],
      [2, 'dps_b', 250],
      [3, 'healer_c', 250],
    ],
  );
  assert.equal(snap.threatTable[0].barRatio, 1);
  assert.equal(snap.threatTable[1].barRatio, 0.5);
  assert.equal(snap.threatTable[0].isTarget, true);
  assert.equal(snap.threatTable[1].isTarget, false);
});

test('enforces melee 110% and ranged 130% aggro pull hysteresis', () => {
  const manual = makeManualClock(2_000);
  const rt = createCreatureAiThreatRuntime({ clock: manual.clock });

  rt.registerMob({ id: 'melee_mob', attackMode: ATTACK_MODES.MELEE });
  rt.recordThreat('melee_mob', 'tank', 1000, 'damage');
  // 1099 < 1100 (110%) must NOT pull.
  const noPull = rt.recordThreat('melee_mob', 'melee_dps', 1099, 'damage', { isRanged: false });
  assert.equal(noPull.ok, true);
  assert.equal(noPull.pulled, false);
  assert.equal(noPull.targetActorId, 'tank');

  // +1 => 1100 == 110% DOES pull.
  const meleePull = rt.recordThreat('melee_mob', 'melee_dps', 1, 'damage', { isRanged: false });
  assert.equal(meleePull.ok, true);
  assert.equal(meleePull.pulled, true);
  assert.equal(meleePull.targetActorId, 'melee_dps');

  // Verify exact float-boundary edge case: 100 * 1.1 = 110.00000000000001.
  rt.registerMob({ id: 'float_mob', attackMode: ATTACK_MODES.MELEE });
  rt.recordThreat('float_mob', 'tank', 100, 'damage');
  const floatPull = rt.recordThreat('float_mob', 'dps', 110, 'damage', { isRanged: false });
  assert.equal(floatPull.pulled, true);
  assert.equal(floatPull.targetActorId, 'dps');

  // Ranged 130% hysteresis.
  rt.registerMob({ id: 'ranged_mob', attackMode: ATTACK_MODES.RANGED });
  rt.recordThreat('ranged_mob', 'tank', 1000, 'damage', { isRanged: false });
  const rangedNoPull = rt.recordThreat('ranged_mob', 'marksman', 1299, 'damage', { isRanged: true });
  assert.equal(rangedNoPull.pulled, false);
  assert.equal(rangedNoPull.targetActorId, 'tank');

  const rangedPull = rt.recordThreat('ranged_mob', 'marksman', 1, 'damage', { isRanged: true });
  assert.equal(rangedPull.pulled, true);
  assert.equal(rangedPull.targetActorId, 'marksman');
});

test('taunt forces actor to top for duration and expires deterministically via tick(nowMs)', () => {
  const manual = makeManualClock(1_000);
  const rt = createCreatureAiThreatRuntime({
    clock: manual.clock,
    tauntDurationMs: 6_000,
  });

  rt.registerMob({ id: 'boss_1', tauntDurationMs: 6_000 });
  rt.recordThreat('boss_1', 'tank', 100, 'damage');
  rt.recordThreat('boss_1', 'burst_dps', 500, 'damage');
  assert.equal(rt.getSnapshot().selectedMob.targetActorId, 'burst_dps');

  const tauntRes = rt.applyTaunt('boss_1', 'tank', 2_000);
  assert.equal(tauntRes.ok, true);
  assert.equal(tauntRes.targetActorId, 'tank');
  assert.equal(tauntRes.threat, 500);
  assert.equal(tauntRes.tauntExpiresAtMs, 8_000);

  // During active taunt, burst_dps gains more threat but tank remains forced top.
  rt.recordThreat('boss_1', 'burst_dps', 300, 'damage', { nowMs: 4_000 });
  const midSnap = rt.getSnapshot(4_000);
  assert.equal(midSnap.selectedMob.aiState, MOB_AI_STATES.TAUNTED);
  assert.equal(midSnap.selectedMob.targetActorId, 'tank');
  assert.equal(midSnap.threatTable[0].actorId, 'tank');
  assert.equal(midSnap.threatTable[0].isTaunted, true);
  assert.equal(midSnap.threatTable[0].tauntRemainingMs, 4_000);

  // Still taunted 1ms before expiry.
  const preTick = rt.tick(7_999);
  assert.equal(preTick.changed, false);
  assert.equal(rt.getSnapshot(7_999).selectedMob.targetActorId, 'tank');

  // At expiry (8000ms), taunt clears and aggro snaps to highest-threat burst_dps (800).
  const expTick = rt.tick(8_000);
  assert.equal(expTick.changed, true);
  const afterSnap = rt.getSnapshot(8_000);
  assert.equal(afterSnap.selectedMob.aiState, MOB_AI_STATES.COMBAT);
  assert.equal(afterSnap.selectedMob.tauntActive, false);
  assert.equal(afterSnap.selectedMob.targetActorId, 'burst_dps');
  assert.equal(afterSnap.threatTable[0].actorId, 'burst_dps');
});

test('applyAggroDrop reduces threat, transfers aggro, and resets mob when table empties', () => {
  const manual = makeManualClock(1_000);
  const rt = createCreatureAiThreatRuntime({ clock: manual.clock });

  rt.registerMob({ id: 'rancor' });
  rt.recordThreat('rancor', 'tank', 1000, 'damage');
  rt.recordThreat('rancor', 'offtank', 600, 'damage');

  // 50% drop: tank 1000 -> 500, offtank 600 becomes target.
  const drop50 = rt.applyAggroDrop('rancor', 'tank', 50);
  assert.equal(drop50.ok, true);
  assert.equal(drop50.previousThreat, 1000);
  assert.equal(drop50.threat, 500);
  assert.equal(drop50.targetActorId, 'offtank');

  // Reject invalid drop percentages.
  assert.equal(rt.applyAggroDrop('rancor', 'tank', -5).ok, false);
  assert.equal(rt.applyAggroDrop('rancor', 'tank', 101).ok, false);
  assert.equal(rt.applyAggroDrop('rancor', 'tank', Number.NaN).ok, false);
  assert.equal(rt.applyAggroDrop('rancor', 'tank', Number.POSITIVE_INFINITY).ok, false);

  // Full 100% dumps empty the threat table and return mob to IDLE.
  assert.equal(rt.applyAggroDrop('rancor', 'tank', 100).ok, true);
  assert.equal(rt.applyAggroDrop('rancor', 'offtank', 100).ok, true);
  const snap = rt.getSnapshot();
  assert.equal(snap.selectedMob.aiState, MOB_AI_STATES.IDLE);
  assert.equal(snap.selectedMob.targetActorId, null);
  assert.equal(snap.threatTable.length, 0);
});

test('leash distance triggers evade state, clears hate, blocks threat, and resets on tick', () => {
  const manual = makeManualClock(5_000);
  const rt = createCreatureAiThreatRuntime({
    clock: manual.clock,
    evadeDurationMs: 3_000,
  });

  rt.registerMob({ id: 'brawler', leashDistance: 50, hp: 200, maxHp: 1000, wounds: 100 });
  rt.recordThreat('brawler', 'runner', 400, 'damage');

  // Exactly at leash boundary must NOT evade.
  const atBoundary = rt.updateMobDistance('brawler', 50, 5_100);
  assert.equal(atBoundary.ok, true);
  assert.equal(atBoundary.leashed, false);
  assert.equal(atBoundary.aiState, MOB_AI_STATES.COMBAT);

  // Strictly past leash triggers evade & wipes threat table.
  const over = rt.updateMobDistance('brawler', 50.5, 5_200);
  assert.equal(over.ok, true);
  assert.equal(over.leashed, true);
  assert.equal(over.aiState, MOB_AI_STATES.EVADING);
  assert.equal(over.evadeUntilMs, 8_200);

  const evadingSnap = rt.getSnapshot(5_200);
  assert.equal(evadingSnap.threatTable.length, 0);
  assert.equal(evadingSnap.selectedMob.targetActorId, null);
  assert.equal(evadingSnap.selectedMob.leashTrips, 1);

  // Threat and taunt are rejected while evading.
  assert.equal(rt.recordThreat('brawler', 'runner', 500).code, 'mob_evading');
  assert.equal(rt.applyTaunt('brawler', 'runner').code, 'mob_evading');

  // Tick completes evade, restores distance and effective max HP.
  const tickDone = rt.tick(8_200);
  assert.equal(tickDone.changed, true);
  const resetSnap = rt.getSnapshot(8_200);
  assert.equal(resetSnap.selectedMob.aiState, MOB_AI_STATES.IDLE);
  assert.equal(resetSnap.selectedMob.distance, 0);
  assert.equal(resetSnap.selectedMob.ham.current, 900);
  assert.equal(resetSnap.selectedMob.resetCount, 1);
});

test('guards against prototype keys, invalid numbers, enforces caps, and deep-freezes snapshots', () => {
  const rt = createCreatureAiThreatRuntime({
    maxMobs: 2,
    maxActorsPerMob: 2,
    maxLogEntries: 5,
    initialNowMs: 100,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'bad key!', '']) {
    assert.equal(rt.registerMob({ id: badKey }).ok, false);
    assert.equal(rt.selectMob(badKey).ok, false);
  }

  assert.equal(rt.registerMob({ id: 'm1', leashDistance: Number.NaN }).ok, false);
  assert.equal(rt.registerMob({ id: 'm1', leashDistance: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.registerMob({ id: 'm1', distance: -1 }).ok, false);
  assert.equal(rt.registerMob({ id: 'm1' }).ok, true);
  assert.equal(rt.registerMob({ id: 'm2' }).ok, true);
  assert.equal(rt.registerMob({ id: 'm3' }).code, 'mob_cap_reached');

  for (const badActor of ['__proto__', 'constructor', 'prototype', 'x<script>']) {
    assert.equal(rt.recordThreat('m1', badActor, 10).ok, false);
    assert.equal(rt.applyTaunt('m1', badActor).ok, false);
  }
  for (const badAmount of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, '50']) {
    assert.equal(rt.recordThreat('m1', 'a1', badAmount).ok, false);
  }
  assert.equal(rt.updateMobDistance('m1', Number.NaN).ok, false);
  assert.equal(rt.updateMobDistance('m1', -0.1).ok, false);
  assert.equal(rt.tick(Number.NaN).ok, false);

  // Actor cap (2) retains target + higher threat actor.
  assert.equal(rt.recordThreat('m1', 'a1', 100).ok, true);
  assert.equal(rt.recordThreat('m1', 'a2', 50).ok, true);
  assert.equal(rt.recordThreat('m1', 'a3', 80).ok, true);
  assert.equal(rt.getSnapshot().threatTable.length, 2);
  assert.equal(rt.getSnapshot().log.length, 5);

  // Deep-frozen immutable snapshot.
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.mobs), true);
  assert.equal(Object.isFrozen(snap.threatTable), true);
  assert.equal(Object.isFrozen(snap.threatTable[0]), true);
  assert.throws(() => {
    snap.selectedMob.aiState = 'hacked';
  }, TypeError);

  // Reset clears everything deterministically.
  let notified = 0;
  const unsub = rt.subscribe(() => {
    notified += 1;
  });
  rt.reset();
  unsub();
  rt.reset();
  assert.equal(notified, 1);
  assert.equal(rt.getSnapshot().mobCount, 0);
  assert.equal(rt.getSnapshot().log.length, 0);
});

test('mountCreatureAiThreatPanel renders tabbed pure DOM, executes controls, blocks XSS, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createCreatureAiThreatRuntime({ initialNowMs: 1_000, tauntDurationMs: 5_000 });

  const xssName = '<script>alert(1)</script>';
  const xssActorLabel = '<img src=x onerror=alert(2)>';
  rt.registerMob({ id: 'mob_xss', name: xssName, leashDistance: 40 });
  rt.recordThreat('mob_xss', 'tank_1', 300, 'damage', { label: xssActorLabel });
  rt.recordThreat('mob_xss', 'dps_1', 200, 'damage');

  const actions = [];
  const panel = mountCreatureAiThreatPanel(container, rt, {
    document: doc,
    onAction: (res) => actions.push(res),
  });

  assert.equal(panel.el.dataset.parityFeature, 'creature-ai-threat');
  assert.equal(container.children.length, 1);

  // Threat table renders XSS payload strictly as textContent and hate bar width.
  const actorLabels = panel.el.findAll((n) => n.dataset.role === 'actor-label');
  assert.equal(actorLabels[0].textContent, xssActorLabel);
  const hateBars = panel.el.findAll((n) => n.dataset.role === 'hate-bar');
  assert.equal(hateBars[0].style.width, '100%');
  assert.equal(hateBars[1].dataset.percent, '67');

  // Switch to Mob State tab and confirm XSS mob name is literal textContent.
  panel.el.findAll((n) => n.dataset.role === 'tab-state')[0].dispatchEvent('click');
  const mobStateName = panel.el.findAll((n) => n.dataset.role === 'state-mob-name')[0];
  assert.equal(mobStateName.textContent, `${xssName} (mob_xss)`);

  // Switch back to Threat Table and trigger Taunt + Drop + Leash controls.
  panel.el.findAll((n) => n.dataset.role === 'tab-threat')[0].dispatchEvent('click');
  const actorInput = panel.el.findAll((n) => n.dataset.role === 'actor-id-input')[0];
  actorInput.value = 'dps_1';
  panel.el.findAll((n) => n.dataset.role === 'taunt-button')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().selectedMob.tauntActorId, 'dps_1');
  assert.equal(panel.el.findAll((n) => n.dataset.role === 'taunt-badge').length, 1);

  const dropInput = panel.el.findAll((n) => n.dataset.role === 'drop-pct-input')[0];
  dropInput.value = '50';
  panel.el.findAll((n) => n.dataset.role === 'drop-aggro-button')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().threatTable.find((r) => r.actorId === 'dps_1').threat, 150);

  // Switch to Aggro Log tab.
  panel.el.findAll((n) => n.dataset.role === 'tab-log')[0].dispatchEvent('click');
  assert.ok(panel.el.findAll((n) => n.dataset.role === 'aggro-log-list').length === 1);

  // Trigger leash button.
  panel.el.findAll((n) => n.dataset.role === 'leash-button')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().selectedMob.aiState, MOB_AI_STATES.EVADING);
  assert.ok(actions.length >= 3);

  // Idempotent destroy removes root and all listeners.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static hygiene checks: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths, zero forbidden brand text', () => {
  const libSrc = readFileSync(fileURLToPath(new URL('../lib/parity/live-creature-ai-threat.js', import.meta.url)), 'utf8');
  const uiSrc = readFileSync(fileURLToPath(new URL('../public/parity-creature-ai-threat.js', import.meta.url)), 'utf8');
  const testSrc = readFileSync(fileURLToPath(import.meta.url), 'utf8');

  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(forbidden), false, `Forbidden sink in public module: ${forbidden}`);
  }

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'public module must have zero Node-only usage');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp('leg' + 'ends', 'i');
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} contains forbidden brand text`);
  }

  // Ensure default constants remain untouched.
  assert.equal(THREAT_DEFAULTS.meleePullRatio, 1.1);
  assert.equal(THREAT_DEFAULTS.rangedPullRatio, 1.3);
});
