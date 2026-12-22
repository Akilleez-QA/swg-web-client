import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STAGE_BOUNDS,
  STAGE_CUE_KINDS,
  STAGE_EFFECT_CATALOG,
  STAGE_HYPE_TIERS,
  STAGE_LIMITS,
  STAGE_PROP_CATALOG,
  STAGE_VENUES,
  createEntertainerPropsStageRuntime,
} from '../lib/parity/live-entertainer-props-stage.js';
import { mountEntertainerPropsStagePanel } from '../public/parity-entertainer-props-stage.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockDocument() {
  const createdTags = [];
  class MockNode {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.hidden = false;
      this.dataset = {};
      this.attrs = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      createdTags.push(this.tagName);
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(key, value) {
      this.attrs[key] = String(value);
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
      const list = this._listeners.get(type) ?? [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    click() {
      const list = [...(this._listeners.get('click') ?? [])];
      for (const fn of list) fn({ type: 'click', target: this });
    }
    listenerCount(type) {
      if (type) return (this._listeners.get(type) ?? []).length;
      let total = 0;
      for (const list of this._listeners.values()) total += list.length;
      return total;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.children) child.findAll(pred, out);
      return out;
    }
    textAll() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const child of this.children) parts.push(child.textAll());
      return parts.join(' ');
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
    createdTags,
    MockNode,
  };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected frozen object: ${JSON.stringify(value).slice(0, 80)}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('catalog constants and wired parity metadata are complete and frozen', () => {
  assertDeepFrozen(STAGE_BOUNDS);
  assertDeepFrozen(STAGE_LIMITS);
  assertDeepFrozen(STAGE_PROP_CATALOG);
  assertDeepFrozen(STAGE_EFFECT_CATALOG);
  assertDeepFrozen(STAGE_CUE_KINDS);
  assertDeepFrozen(STAGE_HYPE_TIERS);

  assert.deepEqual(
    STAGE_PROP_CATALOG.map((p) => p.type),
    ['spotlight', 'holoprojector', 'fog_machine', 'banner', 'speaker_stack', 'dancer_pad'],
  );
  assert.deepEqual(
    STAGE_EFFECT_CATALOG.map((e) => e.type),
    ['color_wash', 'confetti', 'smoke_burst', 'laser_sweep', 'firework_spark'],
  );
  assert.ok(STAGE_VENUES.includes('mos_eisley_cantina'));

  const rt = createEntertainerPropsStageRuntime();
  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.nowMs, 0);
  assert.ok(snap.parity.uiMediatorModels >= 30);
  assert.equal(snap.parity.hasBuffDisplayModel, true);
  assert.equal(snap.parity.flourishSlots, 8);
});

test('prop placement enforces coordinate clamping, rotation wrap, replacement, cap, and removal', () => {
  const rt = createEntertainerPropsStageRuntime({ maxProps: 3 });

  const p1 = rt.placeProp({
    id: 'spot_1',
    type: 'spotlight',
    x: 999,
    y: -999,
    z: 42,
    rotationDeg: -45,
    color: 'gold',
  });
  assert.equal(p1.ok, true);
  assert.equal(p1.replaced, false);
  assert.equal(p1.prop.x, STAGE_BOUNDS.maxX);
  assert.equal(p1.prop.y, STAGE_BOUNDS.minY);
  assert.equal(p1.prop.z, STAGE_BOUNDS.maxZ);
  assert.equal(p1.prop.rotationDeg, 315);

  const p1Updated = rt.placeProp({
    id: 'spot_1',
    type: 'holoprojector',
    x: -100,
    y: 100,
    z: -10,
    rotationDeg: 725,
  });
  assert.equal(p1Updated.ok, true);
  assert.equal(p1Updated.replaced, true);
  assert.equal(p1Updated.propCount, 1);
  assert.equal(p1Updated.prop.x, STAGE_BOUNDS.minX);
  assert.equal(p1Updated.prop.y, STAGE_BOUNDS.maxY);
  assert.equal(p1Updated.prop.z, STAGE_BOUNDS.minZ);
  assert.equal(p1Updated.prop.rotationDeg, 5);

  assert.equal(rt.placeProp({ type: 'fog_machine', x: 1, y: 1 }).ok, true);
  assert.equal(rt.placeProp({ type: 'dancer_pad', x: 0, y: 0 }).ok, true);
  assert.equal(rt.placeProp({ type: 'banner', x: 2, y: 2 }).code, 'stage_full');

  assert.equal(rt.removeProp('spot_1').ok, true);
  assert.equal(rt.removeProp('spot_1').code, 'prop_not_found');
  assert.equal(rt.getSnapshot().propCount, 2);
});

test('effects enforce per-effect cooldowns, active countdown previews, expiry on tick, and caps', () => {
  const rt = createEntertainerPropsStageRuntime({ maxActiveEffects: 2 });

  const wash = rt.triggerEffect('color_wash', { intensity: 1.5, color: 'violet' });
  assert.equal(wash.ok, true);
  assert.equal(wash.cooldownUntilMs, 3000);
  assert.equal(wash.hypeGain, 9);

  // Blocked while on cooldown.
  const blocked = rt.triggerEffect('color_wash');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'cooldown');
  assert.equal(blocked.remainingMs, 3000);

  // Other effect types remain independent.
  const confetti = rt.triggerEffect('confetti');
  assert.equal(confetti.ok, true);
  const smoke = rt.triggerEffect('smoke_burst');
  assert.equal(smoke.ok, true);
  assert.equal(rt.getSnapshot().effects.activeCount, 2); // capped at maxActiveEffects=2

  // Preview snapshot at +1000ms does not mutate internal state.
  const preview = rt.getSnapshot(1000);
  assert.equal(preview.effects.cooldowns.find((c) => c.type === 'color_wash').remainingMs, 2000);
  assert.equal(rt.getSnapshot().nowMs, 0);

  // Monotonic tick ignores backwards timestamp.
  const backwards = rt.tick(-50);
  assert.equal(backwards.skipped, true);
  assert.equal(backwards.nowMs, 0);

  // Advance to 3000ms: smoke_burst expires and color_wash cooldown completes.
  const t1 = rt.tick(3000);
  assert.equal(t1.ok, true);
  assert.equal(t1.expiredEffects.length, 1);
  assert.equal(t1.expiredEffects[0].type, 'smoke_burst');

  const afterTick = rt.getSnapshot();
  assert.equal(afterTick.effects.cooldowns.find((c) => c.type === 'color_wash').ready, true);
  assert.equal(afterTick.effects.activeCount, 1);

  // Advance past confetti expiry.
  const t2 = rt.tick(4000);
  assert.equal(t2.expiredEffects.length, 1);
  assert.equal(rt.getSnapshot().effects.activeCount, 0);
});

test('cue timeline schedules by beat or time, updates on BPM change, executes in order, and cancels cleanly', () => {
  const rt = createEntertainerPropsStageRuntime({ tempoBpm: 120, maxCues: 4 });

  const cBeat = rt.queueCue({
    id: 'beat_cue',
    label: 'Drop Beat',
    flourishSlot: 3,
    beatOffset: 4, // 2000ms at 120 BPM
    effectType: 'laser_sweep',
  });
  assert.equal(cBeat.ok, true);
  assert.equal(cBeat.cue.scheduledAtMs, 2000);

  const cTime = rt.queueCue({
    id: 'time_cue',
    label: 'Intro Spark',
    kind: 'effect',
    atMs: 1500,
    effectType: 'firework_spark',
  });
  assert.equal(cTime.ok, true);

  const cCancel = rt.queueCue({
    id: 'cancel_me',
    label: 'Skipped Cue',
    kind: 'callout',
    beatOffset: 2,
  });
  assert.equal(cCancel.ok, true);

  const cExtra = rt.queueCue({ id: 'extra_cue', label: 'Finale', beatOffset: 6 });
  assert.equal(cExtra.ok, true);
  assert.equal(rt.queueCue({ id: 'overflow', label: 'Too Many', beatOffset: 8 }).code, 'cue_limit_reached');

  // Cancel pending cue.
  assert.equal(rt.cancelCue('cancel_me').ok, true);
  assert.equal(rt.cancelCue('cancel_me').code, 'cue_not_pending');

  // Lower BPM from 120 -> 60 (beatDuration 500ms -> 1000ms); beat_cue moves to 4000ms, time_cue stays at 1500ms.
  const bpmRes = rt.setTempoBpm(60);
  assert.equal(bpmRes.ok, true);
  assert.equal(bpmRes.tempoBpm, 60);
  assert.equal(bpmRes.beatDurationMs, 1000);
  assert.equal(bpmRes.rescheduledCues, 2);

  // Clamp out-of-range positive BPM.
  const clampedHigh = rt.setTempoBpm(999);
  assert.equal(clampedHigh.ok, true);
  assert.equal(clampedHigh.tempoBpm, STAGE_LIMITS.maxTempoBpm);
  assert.equal(clampedHigh.clamped, true);
  rt.setTempoBpm(60);

  // Start show at t=0.
  assert.equal(rt.startShow({ name: 'Mos Eisley Nights', type: 'music' }).ok, true);

  // At t=1500ms: only time_cue fires and triggers firework_spark.
  const tick1 = rt.tick(1500);
  assert.deepEqual(tick1.executedCues.map((c) => c.id), ['time_cue']);
  assert.ok(tick1.executedCues[0].triggeredEffectId);

  // At t=4000ms: beat_cue fires and triggers laser_sweep.
  const tick2 = rt.tick(4000);
  assert.deepEqual(tick2.executedCues.map((c) => c.id), ['beat_cue']);
  assert.ok(tick2.executedCues[0].triggeredEffectId);

  // Stopping show halts further cue execution.
  assert.equal(rt.stopShow().stopped, true);
  const tickAfterStop = rt.tick(10_000);
  assert.equal(tickAfterStop.executedCues.length, 0);
  assert.equal(rt.getSnapshot().cues.pendingCount, 1);
  assert.equal(rt.getSnapshot().cues.executedCount, 2);
  assert.equal(rt.getSnapshot().cues.cancelledCount, 1);
});

test('audience hype score combines prop bonuses, effect/cue boosts, capping, and decay', () => {
  const rt = createEntertainerPropsStageRuntime({ hypeDecayPerSec: 2 });

  rt.placeProp({ type: 'holoprojector' }); // +5
  rt.placeProp({ type: 'dancer_pad' }); // +5
  assert.equal(rt.getSnapshot().hype.propBonus, 10);
  assert.equal(rt.getSnapshot().hype.score, 10);
  assert.equal(rt.getSnapshot().hype.tier, 'Quiet');

  // Trigger big effects to drive hype into higher tiers & verify cap at 100.
  rt.triggerEffect('firework_spark', { intensity: 2 }); // +30
  rt.triggerEffect('laser_sweep', { intensity: 2 }); // +24
  rt.triggerEffect('confetti', { intensity: 2 }); // +20
  rt.triggerEffect('smoke_burst', { intensity: 2 }); // +14
  rt.triggerEffect('color_wash', { intensity: 2 }); // +12
  const peaked = rt.getSnapshot();
  assert.equal(peaked.hype.score, 100);
  assert.equal(peaked.hype.tier, 'Encore');

  // After 10 seconds at 2/sec decay, dynamic showHype drops by 20 (from 100 -> 80), total 90.
  rt.tick(10_000);
  const decayed = rt.getSnapshot();
  assert.equal(decayed.hype.showHype, 80);
  assert.equal(decayed.hype.score, 90);
  assert.equal(decayed.hype.peakScore, 100);
});

test('prototype-key and non-finite guards reject unsafe inputs without mutating state', () => {
  const rt = createEntertainerPropsStageRuntime();

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.placeProp({ id: badKey, type: 'spotlight' }).code, 'invalid_prop_id');
    assert.equal(rt.placeProp({ type: badKey }).code, 'invalid_prop_type');
    assert.equal(rt.placeProp({ type: 'spotlight', label: badKey }).code, 'invalid_label');
    assert.equal(rt.placeProp({ type: 'spotlight', color: badKey }).code, 'invalid_color');
    assert.equal(rt.removeProp(badKey).code, 'invalid_prop_id');
    assert.equal(rt.triggerEffect(badKey).code, 'invalid_effect_type');
    assert.equal(rt.queueCue({ id: badKey }).code, 'invalid_cue_id');
    assert.equal(rt.queueCue({ label: badKey }).code, 'invalid_label');
    assert.equal(rt.queueCue({ effectType: badKey }).code, 'invalid_effect_type');
    assert.equal(rt.cancelCue(badKey).code, 'invalid_cue_id');
  }

  for (const badNum of [NaN, Infinity, -Infinity, '10', null]) {
    assert.equal(rt.placeProp({ type: 'spotlight', x: badNum }).code, 'invalid_coordinates');
    assert.equal(rt.triggerEffect('color_wash', { intensity: badNum }).code, 'invalid_intensity');
    assert.equal(rt.triggerEffect('color_wash', { durationMs: badNum }).code, 'invalid_duration');
    assert.equal(rt.setTempoBpm(badNum).code, 'invalid_tempo');
    assert.equal(rt.tick(badNum).code, 'invalid_time');
  }
  assert.equal(rt.setTempoBpm(0).code, 'invalid_tempo');
  assert.equal(rt.setTempoBpm(-120).code, 'invalid_tempo');
  assert.equal(rt.queueCue({ beatOffset: -1 }).code, 'invalid_beat_offset');
  assert.equal(rt.queueCue({ atMs: -10 }).code, 'invalid_at_ms');
  assert.equal(rt.queueCue({ flourishSlot: 0 }).code, 'invalid_flourish_slot');
  assert.equal(rt.queueCue({ flourishSlot: 9 }).code, 'invalid_flourish_slot');

  assert.equal(rt.getSnapshot().propCount, 0);
  assert.equal(rt.getSnapshot().effects.activeCount, 0);
  assert.equal(rt.getSnapshot().cues.totalCount, 0);
});

test('snapshots are deep-frozen, subscribe/unsubscribe and reset work deterministically', () => {
  const rt = createEntertainerPropsStageRuntime();
  let seen = 0;
  const unsub = rt.subscribe((snap) => {
    seen += 1;
    assertDeepFrozen(snap);
  });

  rt.placeProp({ type: 'spotlight' });
  rt.triggerEffect('color_wash');
  rt.queueCue({ label: 'Opening', beatOffset: 1 });
  assert.equal(seen, 3);

  const resetSnap = rt.reset();
  assertDeepFrozen(resetSnap);
  assert.equal(seen, 4);
  assert.equal(resetSnap.seq, 0);
  assert.equal(resetSnap.propCount, 0);
  assert.equal(resetSnap.effects.activeCount, 0);
  assert.equal(resetSnap.cues.totalCount, 0);
  assert.equal(resetSnap.hype.score, 0);

  unsub();
  unsub();
  rt.placeProp({ type: 'banner' });
  assert.equal(seen, 4);
});

test('mountEntertainerPropsStagePanel supports 3 tabs, actions, XSS-safe textContent, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createEntertainerPropsStageRuntime();

  const panel = mountEntertainerPropsStagePanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'entertainer-props-stage');
  assert.equal(container.children.length, 1);

  // Verify 3 tabs and switching.
  const tabBtns = panel.el.findAll((n) => n.dataset?.tab !== undefined);
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Stage Layout', 'Effect Triggers', 'Cue Timeline']);

  tabBtns[1].click();
  assert.equal(panel.el.findAll((n) => n.dataset?.panel === 'effects')[0].hidden, false);
  assert.equal(panel.el.findAll((n) => n.dataset?.panel === 'layout')[0].hidden, true);
  tabBtns[2].click();
  assert.equal(panel.el.findAll((n) => n.dataset?.panel === 'cues')[0].hidden, false);
  tabBtns[0].click();

  // Place & remove prop via UI.
  panel.el.findAll((n) => n.dataset?.action === 'place-prop')[0].click();
  assert.equal(rt.getSnapshot().propCount, 1);
  panel.el.findAll((n) => n.dataset?.action === 'remove-prop')[0].click();
  assert.equal(rt.getSnapshot().propCount, 0);

  // Trigger effect via UI.
  panel.el.findAll((n) => n.dataset?.action === 'trigger-effect')[0].click();
  assert.equal(rt.getSnapshot().effects.activeCount, 1);

  // Start show, queue cue, cancel cue via UI.
  panel.el.findAll((n) => n.dataset?.action === 'start-show')[0].click();
  assert.equal(rt.getSnapshot().show.active, true);
  panel.el.findAll((n) => n.dataset?.action === 'queue-cue')[0].click();
  assert.equal(rt.getSnapshot().cues.pendingCount, 1);
  panel.el.findAll((n) => n.dataset?.action === 'cancel-cue')[0].click();
  assert.equal(rt.getSnapshot().cues.cancelledCount, 1);

  // XSS payloads render strictly as literal textContent.
  const xssPayload = '<img src=x onerror=alert(1)><script>evil()</script>';
  rt.placeProp({ type: 'banner', label: xssPayload });
  rt.queueCue({ label: xssPayload, beatOffset: 4 });
  assert.match(panel.el.textAll(), /<img src=x onerror=alert\(1\)>/);
  assert.equal(doc.createdTags.includes('IMG'), false);
  assert.equal(doc.createdTags.includes('SCRIPT'), false);

  // Idempotent destroy removes node, detaches listeners, and ignores later updates.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  for (const node of panel.el.findAll(() => true)) {
    assert.equal(node.listenerCount(), 0);
  }
  rt.placeProp({ type: 'fog_machine' });
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static purity, security, and branding checks pass across all three files', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-entertainer-props-stage.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-entertainer-props-stage.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-entertainer-props-stage.test.js'), 'utf8');

  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(panelSrc), false, `Unsafe sink found in panel: ${re}`);
  }

  const mathRandomRe = new RegExp(`\\bMath\\.${'ran' + 'dom'}\\s*\\(`);
  const dateNowRe = new RegExp(`\\bDate\\.${'n' + 'ow'}\\s*\\(`);
  const bufRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  for (const [label, src] of [['runtime', runtimeSrc], ['panel', panelSrc]]) {
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(bufRe.test(src), false, `${label} must not reference byte-buffer global`);
    assert.equal(/\bfrom\s+['"]https?:/.test(src), false, `${label} must not import external URLs`);
    assert.equal(mathRandomRe.test(src), false, `${label} must not use non-deterministic RNG`);
    assert.equal(dateNowRe.test(src), false, `${label} must not use wall-clock fallback`);
  }

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`\\b(?:${'leg' + 'ends'}|${'led' + 'gend'})\\b`, 'i');
  for (const [label, src] of [['runtime', runtimeSrc], ['panel', panelSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} contains forbidden brand term`);
  }
  assert.equal(mathRandomRe.test(testSrc), false, 'test must not use non-deterministic RNG');
});
