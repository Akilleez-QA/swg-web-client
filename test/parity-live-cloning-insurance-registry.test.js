import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLONING_DEFAULT_DECAY_RULES,
  CLONING_INSURANCE_LIMITS,
  CLONING_INSURANCE_SCHEMA_READY,
  calculateDeathDecay,
  calculateInsuranceFee,
  createCloningInsuranceRegistryRuntime,
} from '../lib/parity/live-cloning-insurance-registry.js';
import { mountCloningInsuranceRegistryPanel } from '../public/parity-cloning-insurance-registry.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

function createMockElement(tagName, ownerDocument) {
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: tagName.toUpperCase(),
    className: '',
    type: '',
    value: '',
    disabled: false,
    hidden: false,
    textContent: '',
    dataset: {},
    style: {},
    parentNode: null,
    childNodes: [],
    ownerDocument,
    get firstChild() {
      return this.childNodes[0] ?? null;
    },
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    removeEventListener(event, fn) {
      const list = listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event) ?? [])];
      for (const fn of list) fn({ type: event, target: this });
    },
    listenerCount(event) {
      return listeners.get(event)?.length ?? 0;
    },
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.childNodes) {
        child.findAll(pred, out);
      }
      return out;
    },
    findOne(pred) {
      return this.findAll(pred)[0] ?? null;
    },
    collectText() {
      let out = this.textContent ?? '';
      for (const child of this.childNodes) {
        out += ` ${child.collectText()}`;
      }
      return out;
    },
  };
  return node;
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return createMockElement(tag, doc);
    },
  };
  return doc;
}

test('schema readiness and pure quote/decay helpers', () => {
  assert.equal(CLONING_INSURANCE_SCHEMA_READY, true);
  assert.equal(Object.isFrozen(CLONING_INSURANCE_LIMITS), true);
  assert.equal(Object.isFrozen(CLONING_DEFAULT_DECAY_RULES), true);

  assert.equal(calculateInsuranceFee({ value: 1000 }, 0.05), 50);
  assert.equal(calculateInsuranceFee({ value: 1 }, 0.05), 1);
  assert.equal(calculateInsuranceFee({ maxCondition: 200 }, 0.05), 10);
  assert.equal(calculateInsuranceFee({ value: 0, maxCondition: 0 }, 0.05), 0);

  const insuredLoss = calculateDeathDecay({ condition: 1000, maxCondition: 1000 }, true);
  const uninsuredLoss = calculateDeathDecay({ condition: 1000, maxCondition: 1000 }, false);
  assert.equal(insuredLoss, 20);
  assert.equal(uninsuredLoss, 100);
  assert.ok(uninsuredLoss > insuredLoss);
  assert.equal(calculateDeathDecay({ condition: 5, maxCondition: 1000 }, false), 5);
  assert.equal(calculateDeathDecay({ condition: 0, maxCondition: 1000 }, false), 0);
});

test('register facilities, bind clone facility, and rank nearest planet facilities', () => {
  let now = 1000;
  const rt = createCloningInsuranceRegistryRuntime({
    clock: () => now,
    location: { planet: 'tatooine', x: 0, y: 0, z: 0 },
  });

  assert.equal(rt.registerFacility({ id: 'mos_eisley', name: 'Mos Eisley Clone Center', planet: 'tatooine', x: 300, y: 0, z: 400 }).ok, true);
  assert.equal(rt.registerFacility({ id: 'bestine', name: 'Bestine Clone Center', planet: 'tatooine', x: 60, y: 0, z: 80 }).ok, true);
  assert.equal(rt.registerFacility({ id: 'coronet', name: 'Coronet Clone Center', planet: 'corellia', x: 10, y: 0, z: 10 }).ok, true);

  const bindRes = rt.bindCloneFacility('coronet');
  assert.equal(bindRes.ok, true);
  assert.equal(bindRes.boundFacilityId, 'coronet');

  const snap = rt.getSnapshot(now);
  assertDeepFrozen(snap);
  assert.equal(snap.boundFacilityId, 'coronet');
  assert.equal(snap.boundFacility.name, 'Coronet Clone Center');
  assert.deepEqual(
    snap.nearestFacilities.map((f) => f.id),
    ['bestine', 'mos_eisley'],
  );
  assert.equal(snap.nearestFacilities[0].distance, 100);
  assert.equal(snap.nearestFacilities[1].distance, 500);
});

test('insurance fee quotes, credit validation, insureAll atomicity, and bounded caps', () => {
  let now = 500;
  const rt = createCloningInsuranceRegistryRuntime({
    clock: () => now,
    credits: 120,
    maxFacilities: 2,
    maxItems: 3,
  });

  const rifle = { id: 'e11_rifle', name: 'E-11 Carbine', value: 1000, condition: 500, maxCondition: 500 };
  const armor = { id: 'ubese_chest', name: 'Ubese Chestplate', value: 1000, condition: 1000, maxCondition: 1000 };
  const boots = { id: 'ubese_boots', name: 'Ubese Boots', value: 1000, condition: 1000, maxCondition: 1000 };
  const helmet = { id: 'extra_helm', name: 'Extra Helmet', value: 100, condition: 100, maxCondition: 100 };

  const r1 = rt.insureItem(rifle, 50);
  assert.equal(r1.ok, true);
  assert.equal(r1.credits, 70);

  // Double-insuring must not drain credits.
  const dup = rt.insureItem(rifle, 50);
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'alreadyInsured');
  assert.equal(rt.getSnapshot().credits, 70);

  // Atomic insureAll failure when total exceeds remaining credits (50 + 50 = 100 > 70).
  const failAll = rt.insureAll([rifle, armor, boots]);
  assert.equal(failAll.ok, false);
  assert.equal(failAll.reason, 'insufficientCredits');
  assert.equal(failAll.required, 100);
  assert.equal(rt.getSnapshot().credits, 70);
  assert.equal(rt.getSnapshot().insuredCount, 1);

  // Single insureItem fits within credits (50 <= 70).
  const r2 = rt.insureItem(armor);
  assert.equal(r2.ok, true);
  assert.equal(r2.fee, 50);
  assert.equal(r2.credits, 20);

  // Remaining 20 cr cannot insure boots (50 cr).
  const noFunds = rt.insureItem(boots);
  assert.equal(noFunds.ok, false);
  assert.equal(noFunds.reason, 'insufficientCredits');

  // Track boots with 0 fee, then verify maxItems cap blocks 4th item.
  assert.equal(rt.insureItem(boots, 0).ok, true);
  const cappedItem = rt.insureItem(helmet, 0);
  assert.equal(cappedItem.ok, false);
  assert.equal(cappedItem.reason, 'itemLimitReached');

  // Bounded facilities cap.
  assert.equal(rt.registerFacility({ id: 'f1', name: 'F1', planet: 'naboo', x: 0, z: 0 }).ok, true);
  assert.equal(rt.registerFacility({ id: 'f2', name: 'F2', planet: 'naboo', x: 1, z: 1 }).ok, true);
  const cappedFac = rt.registerFacility({ id: 'f3', name: 'F3', planet: 'naboo', x: 2, z: 2 });
  assert.equal(cappedFac.ok, false);
  assert.equal(cappedFac.reason, 'facilityLimitReached');
});

test('death decay penalty, respawn flow state machine, wounds, and clone sickness timer', () => {
  let now = 10_000;
  const rt = createCloningInsuranceRegistryRuntime({
    clock: () => now,
    credits: 500,
    cloneSicknessDurationMs: 60_000,
    woundPenalty: 120,
    battleFatiguePenalty: 80,
    maxDeathLog: 2,
    location: { planet: 'tatooine', x: 100, y: 0, z: 100 },
  });

  rt.registerFacility({ id: 'anchorhead', name: 'Anchorhead Clone Lab', planet: 'tatooine', x: 120, y: 0, z: 100 });
  rt.registerFacility({ id: 'bestine', name: 'Bestine Clone Lab', planet: 'tatooine', x: 500, y: 0, z: 500 });
  rt.bindCloneFacility('anchorhead');

  const insuredItem = { id: 'carbine', name: 'T21', value: 200, condition: 1000, maxCondition: 1000 };
  const uninsuredItem = { id: 'boots', name: 'Boots', value: 200, condition: 1000, maxCondition: 1000 };
  assert.equal(rt.insureItem(insuredItem, 10).ok, true);
  // Register uninsured item via insureAll failure? No, seed via second runtime below; test via opts.items.
  assert.equal(rt.recordDeath(now).ok, true);

  let snap = rt.getSnapshot(now);
  assert.equal(snap.lifeState, 'choosingClone');
  assert.equal(snap.wounds.health, 120);
  assert.equal(snap.wounds.battleFatigue, 80);
  assert.equal(snap.items[0].lastDecayAmount, 20);
  assert.equal(snap.items[0].lastDecayInsured, true);
  assert.equal(snap.items[0].insured, false);

  // Cannot complete respawn before selecting facility.
  const premature = rt.completeRespawn(now + 1000);
  assert.equal(premature.ok, false);
  assert.equal(premature.reason, 'facilityNotSelected');

  const sel = rt.selectRespawnFacility('anchorhead');
  assert.equal(sel.ok, true);
  assert.equal(sel.state, 'choosingInsurance');

  const respawn = rt.completeRespawn(15_000);
  assert.equal(respawn.ok, true);
  assert.equal(respawn.state, 'alive');
  assert.equal(respawn.cloneSicknessActive, true);
  assert.equal(respawn.cloneSicknessExpiresAtMs, 75_000);

  // Halfway through clone sickness.
  now = 45_000;
  const midTick = rt.tick(now);
  assert.equal(midTick.cloneSicknessActive, true);
  assert.equal(midTick.cloneSicknessRemainingMs, 30_000);
  snap = rt.getSnapshot(now);
  assert.equal(snap.cloneSickness.progress, 0.5);
  assert.equal(snap.cloneSickness.debuffPercent, 20);

  // Expire clone sickness.
  now = 75_000;
  const endTick = rt.tick(now);
  assert.equal(endTick.cloneSicknessCleared, true);
  assert.equal(endTick.cloneSicknessActive, false);
  assert.equal(endTick.cloneSicknessRemainingMs, 0);
  assert.equal(rt.getSnapshot(now).cloneSickness.debuffPercent, 0);

  // Insured vs uninsured decay comparison + bounded death log ring cap.
  const rt2 = createCloningInsuranceRegistryRuntime({
    clock: () => now,
    credits: 500,
    maxDeathLog: 2,
    items: [insuredItem, uninsuredItem],
  });
  rt2.registerFacility({ id: 'fac_a', name: 'Fac A', planet: 'tatooine', x: 0, z: 0 });
  assert.equal(rt2.insureItem('carbine', 10).ok, true);
  for (let i = 1; i <= 3; i += 1) {
    assert.equal(rt2.recordDeath(1000 * i).ok, true);
    assert.equal(rt2.selectRespawnFacility('fac_a').ok, true);
    assert.equal(rt2.completeRespawn(1000 * i + 100).ok, true);
  }
  const snap2 = rt2.getSnapshot(4000);
  assert.equal(snap2.deathLog.length, 2);
  assert.equal(snap2.deathLog[0].id, 2);
  assert.equal(snap2.deathLog[1].id, 3);
  const carbineItem = snap2.items.find((x) => x.id === 'carbine');
  const bootsItem = snap2.items.find((x) => x.id === 'boots');
  // carbine took 20 (insured) + 100 + 100 = 220; boots took 100 + 100 + 100 = 300.
  assert.equal(carbineItem.condition, 780);
  assert.equal(bootsItem.condition, 700);
  assert.ok(bootsItem.condition < carbineItem.condition);
});

test('prototype-key, non-finite, immutability, subscription, and reset guards', () => {
  const rt = createCloningInsuranceRegistryRuntime({
    credits: 1000,
    items: [{ id: 'safe_item', name: 'Item', value: 100, condition: 100, maxCondition: 100 }],
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype', '../bad', '']) {
    assert.equal(rt.registerFacility({ id: badKey, name: 'Bad', planet: 'tatooine', x: 0, z: 0 }).ok, false);
    assert.equal(rt.bindCloneFacility(badKey).ok, false);
    assert.equal(rt.insureItem({ id: badKey, name: 'Bad', value: 10 }, 5).ok, false);
    assert.equal(rt.selectRespawnFacility(badKey).ok, false);
  }

  for (const badNum of [NaN, Infinity, -Infinity]) {
    assert.equal(rt.registerFacility({ id: 'bad_loc', name: 'Bad', planet: 'tatooine', x: badNum, z: 0 }).ok, false);
    assert.equal(rt.insureItem({ id: 'bad_fee', name: 'Bad', value: 10 }, badNum).ok, false);
    assert.equal(rt.insureItem({ id: 'bad_val', name: 'Bad', value: badNum }).ok, false);
    assert.equal(rt.recordDeath(badNum).ok, false);
    assert.equal(rt.completeRespawn(badNum).ok, false);
    assert.equal(rt.tick(badNum).ok, false);
  }

  let calls = 0;
  const unsub = rt.subscribe((snap) => {
    calls += 1;
    assertDeepFrozen(snap);
  });
  rt.registerFacility({ id: 'good_fac', name: 'Good', planet: 'naboo', x: 10, y: 0, z: 20 });
  assert.equal(calls, 1);

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.throws(() => { snap.credits = 999999; }, TypeError);
  assert.throws(() => { snap.facilities.push({}); }, TypeError);

  unsub();
  unsub(); // idempotent
  rt.bindCloneFacility('good_fac');
  assert.equal(calls, 1);

  rt.reset();
  const afterReset = rt.getSnapshot();
  assert.equal(afterReset.facilities.length, 0);
  assert.equal(afterReset.items.length, 0);
  assert.equal(afterReset.credits, 1000);
  assert.equal(afterReset.deathLog.length, 0);
  assert.equal(afterReset.boundFacilityId, null);
});

test('panel mounts with tabs, Bind/Insure/Respawn controls, sickness bar, XSS safety, and idempotent destroy', () => {
  let now = 1000;
  const doc = createMockDocument();
  const host = doc.createElement('div');
  const rt = createCloningInsuranceRegistryRuntime({
    clock: () => now,
    credits: 500,
    cloneSicknessDurationMs: 20_000,
    location: { planet: 'tatooine', x: 0, y: 0, z: 0 },
    items: [
      { id: 'xss_item', name: '<img src=x onerror=alert(1)>', value: 200, condition: 100, maxCondition: 100 },
    ],
  });
  rt.registerFacility({
    id: 'xss_fac',
    name: '<script>alert("xss")</script>',
    planet: 'tatooine',
    city: 'Mos Eisley',
    x: 50,
    y: 0,
    z: 0,
  });

  const panel = mountCloningInsuranceRegistryPanel(host, rt, {
    document: doc,
    getNow: () => now,
  });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'cloning-insurance-registry');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'cloning-insurance-registry');

  // Verify XSS payload lands in textContent safely and never creates script/img elements.
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(panel.el.collectText().includes('<script>alert("xss")</script>'));

  // Click Bind button.
  const bindBtn = panel.el.findOne((n) => n.dataset.role === 'btn-bind' && n.dataset.facilityId === 'xss_fac');
  assert.ok(bindBtn);
  bindBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().boundFacilityId, 'xss_fac');

  // Switch to Insurance Policies tab and click Insure.
  const insTab = panel.el.findOne((n) => n.dataset.role === 'tab-insurance');
  insTab.dispatchEvent('click');
  assert.ok(panel.el.collectText().includes('<img src=x onerror=alert(1)>'));
  const insureBtn = panel.el.findOne((n) => n.dataset.role === 'btn-insure' && n.dataset.itemId === 'xss_item');
  assert.ok(insureBtn);
  insureBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().insuredCount, 1);

  // Trigger death, select respawn, and complete respawn.
  rt.recordDeath(now);
  panel.el.findOne((n) => n.dataset.role === 'tab-facilities').dispatchEvent('click');
  const selectRespawnBtn = panel.el.findOne((n) => n.dataset.role === 'btn-select-respawn');
  assert.ok(selectRespawnBtn);
  selectRespawnBtn.dispatchEvent('click');

  now = 2000;
  const respawnBtn = panel.el.findOne((n) => n.dataset.role === 'btn-respawn');
  assert.equal(respawnBtn.disabled, false);
  respawnBtn.dispatchEvent('click');

  const sicknessBar = panel.el.findOne((n) => n.dataset.role === 'sickness-bar');
  assert.equal(sicknessBar.getAttribute('aria-valuenow'), '100');
  assert.equal(panel.el.findOne((n) => n.dataset.role === 'sickness-fill').style.width, '100%');

  now = 12_000;
  rt.tick(now);
  panel.update(rt.getSnapshot(now));
  assert.equal(sicknessBar.getAttribute('aria-valuenow'), '50');
  assert.equal(panel.el.findOne((n) => n.dataset.role === 'sickness-fill').style.width, '50%');

  // Switch to Death Log tab.
  panel.el.findOne((n) => n.dataset.role === 'tab-deaths').dispatchEvent('click');
  assert.ok(panel.el.collectText().includes('Death #1'));

  // Idempotent destroy removes panel & listeners.
  panel.destroy();
  panel.destroy();
  assert.equal(host.childNodes.length, 0);
  panel.update(rt.getSnapshot(now)); // safe no-op after destroy
});

test('static audit: zero unsafe sinks, zero Node deps, zero host paths, zero forbidden brand references', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-cloning-insurance-registry.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-cloning-insurance-registry.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-cloning-insurance-registry.test.js'), 'utf8');

  const forbiddenBrandRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const randomCallRe = new RegExp(`\\b${'Math'}\\.${'random'}\\s*\\(`);

  for (const [label, src] of [
    ['lib', libSrc],
    ['public', pubSrc],
  ]) {
    assert.equal(/\bnode:/.test(src), false, `${label} must not import built-in node modules`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(randomCallRe.test(src), false, `${label} must not use non-deterministic RNG`);
    assert.equal(hostPathRe.test(src), false, `${label} must not contain host paths`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} must not contain forbidden brand term`);
  }

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(pubSrc.includes(sink), false, `public panel must not use ${sink}`);
  }

  assert.equal(randomCallRe.test(testSrc), false, 'test must not use non-deterministic RNG');
  assert.equal(hostPathRe.test(testSrc), false, 'test must not contain host paths');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test must not contain forbidden brand term');
});
