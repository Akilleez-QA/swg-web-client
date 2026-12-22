import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  BIO_DNA_LIMITS,
  DEFAULT_DNA_CREATURES,
  DNA_COMBINER_SLOTS,
  DNA_QUALITY_GRADES,
  DNA_STAT_KEYS,
  computeDnaQualityScore,
  createBioDnaSamplerRuntime,
  gradeDnaQuality,
} from '../lib/parity/live-bio-dna-sampler.js';
import { mountBioDnaSamplerPanel } from '../public/parity-bio-dna-sampler.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.placeholder = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
    }
    get firstChild() {
      return this.children[0] ?? null;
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
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    addEventListener(event, fn) {
      let list = this.listeners.get(event);
      if (!list) {
        list = [];
        this.listeners.set(event, list);
      }
      list.push(fn);
    }
    removeEventListener(event, fn) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatch(event) {
      const list = this.listeners.get(event);
      if (!list) return;
      for (const fn of [...list]) fn({ type: event, target: this });
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
    findOne(pred) {
      if (pred(this)) return this;
      for (const c of this.children) {
        const hit = c.findOne(pred);
        if (hit) return hit;
      }
      return null;
    }
    totalListenerCount() {
      let count = 0;
      for (const list of this.listeners.values()) count += list.length;
      for (const c of this.children) count += c.totalListenerCount();
      return count;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
  return doc;
}

function makeStats(fill) {
  const out = {};
  for (const k of DNA_STAT_KEYS) out[k] = fill;
  return out;
}

test('parity wiring, quality grade thresholds, and exported constants', () => {
  assert.equal(DNA_STAT_KEYS.length, 10);
  assert.equal(DNA_COMBINER_SLOTS.length, 5);
  assert.equal(DNA_QUALITY_GRADES.length, 7);
  assert.equal(BIO_DNA_LIMITS.slotCount, 5);
  assert.ok(DEFAULT_DNA_CREATURES.length >= 4);

  assert.equal(gradeDnaQuality(0).label, 'Very Low');
  assert.equal(gradeDnaQuality(199).label, 'Very Low');
  assert.equal(gradeDnaQuality(200).label, 'Low');
  assert.equal(gradeDnaQuality(350).label, 'Below Average');
  assert.equal(gradeDnaQuality(500).label, 'Average');
  assert.equal(gradeDnaQuality(650).label, 'Above Average');
  assert.equal(gradeDnaQuality(800).label, 'High');
  assert.equal(gradeDnaQuality(900).label, 'Very High');
  assert.equal(gradeDnaQuality(1000).label, 'Very High');
  assert.equal(computeDnaQualityScore(makeStats(750)), 750);

  const rt = createBioDnaSamplerRuntime();
  const snap = rt.getSnapshot();
  assert.equal(snap.wiredParity.creatureTag, OBJECT_TAGS.CREO);
  assert.equal(snap.wiredParity.indexHasCreoTag, PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO));
  assert.ok(snap.wiredParity.wireMessages > 0);
  assert.ok(snap.wiredParity.objectTags > 0);
});

test('deterministic sampling cooldowns, injectable clock, and repeatable outcomes', () => {
  const opts = { nowMs: 1000, cooldownMs: 5000, baseSkill: 60 };
  const rtA = createBioDnaSamplerRuntime(opts);
  const rtB = createBioDnaSamplerRuntime(opts);

  rtA.selectTarget('bol_calf');
  rtB.selectTarget('bol_calf');

  const firstA = rtA.sampleDna('bol_calf', 40);
  const firstB = rtB.sampleDna('bol_calf', 40);
  assert.equal(firstA.ok, true);
  assert.equal(firstB.ok, true);
  assert.equal(firstA.roll, firstB.roll);
  assert.deepEqual(firstA.sample.stats, firstB.sample.stats);
  assert.equal(firstA.cooldownEndsAtMs, 6000);

  // Blocked while on cooldown.
  const blocked = rtA.sampleDna('bol_calf', 40);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'on_cooldown');
  assert.equal(blocked.remainingMs, 5000);

  // getSnapshot(nowMs) reports remaining cooldown without mutating clock.
  assert.equal(rtA.getSnapshot(4500).cooldownRemainingMs, 1500);
  assert.equal(rtA.getSnapshot(4500).cooldownReady, false);
  assert.equal(rtA.getSnapshot(6000).cooldownReady, true);
  assert.equal(rtA.getSnapshot().cooldownRemainingMs, 5000);

  // Clock regression and non-finite clock values are rejected.
  assert.equal(rtA.tick(500).code, 'clock_regression');
  assert.equal(rtA.tick(NaN).code, 'invalid_clock');
  assert.equal(rtA.tick(Infinity).code, 'invalid_clock');
  assert.equal(rtA.tick(-1).code, 'invalid_clock');

  // Advance clock and verify cooldown clears.
  const ticked = rtA.tick(6000);
  assert.equal(ticked.ok, true);
  assert.equal(ticked.cooldownReady, true);
  assert.equal(ticked.cooldownRemainingMs, 0);

  const secondA = rtA.sampleDna('bol_calf', 40);
  assert.equal(secondA.ok, true);
  assert.equal(secondA.sample.id, 'dna_2');
});

test('deterministic aggro and failure outcomes occur on high-difficulty low-skill attempts', () => {
  const rt = createBioDnaSamplerRuntime({ nowMs: 0, cooldownMs: 1000, baseSkill: 0 });
  const target = rt.selectTarget('giant_kimogila');
  assert.equal(target.ok, true);
  assert.ok(rt.getSnapshot().previewRates.aggroChancePct > 0);

  const outcomes = new Set();
  let t = 0;
  for (let i = 0; i < 25; i += 1) {
    rt.tick(t);
    const res = rt.sampleDna('giant_kimogila', 0);
    outcomes.add(res.outcome);
    t += 1000;
  }
  assert.ok(outcomes.has('aggro'), `expected deterministic aggro outcome, got ${[...outcomes]}`);
  const s = rt.getSnapshot().stats;
  assert.equal(s.attemptCount, 25);
  assert.equal(s.successCount + s.failureCount + s.aggroCount, 25);
});

test('sample storage cap rejects without consuming cooldown', () => {
  const rt = createBioDnaSamplerRuntime({ nowMs: 0, cooldownMs: 2000, maxSamples: 2, baseSkill: 120 });
  rt.selectTarget('bol_calf');

  assert.equal(rt.sampleDna('bol_calf', 80).ok, true);
  rt.tick(2000);
  assert.equal(rt.sampleDna('bol_calf', 80).ok, true);
  rt.tick(4000);

  const full = rt.sampleDna('bol_calf', 80);
  assert.equal(full.ok, false);
  assert.equal(full.code, 'storage_full');
  assert.equal(rt.getSnapshot().cooldownReady, true);
});

test('5-slot DNA combiner math uses 40/15/15/15/15 slot weights and synergy bonus', () => {
  const rt = createBioDnaSamplerRuntime({
    nowMs: 0,
    cooldownMs: 0,
    baseSkill: 140,
    consumeOnCombine: false,
    creatures: [
      {
        id: 'c0',
        name: 'Alpha',
        species: 'alpha',
        biome: 'naboo',
        level: 10,
        aggression: 0,
        ferocity: 0,
        stats: { ...makeStats(100), hardiness: 900, fortitude: 900 },
      },
      {
        id: 'c1',
        name: 'Beta',
        species: 'beta',
        biome: 'naboo',
        level: 10,
        aggression: 0,
        ferocity: 0,
        stats: { ...makeStats(100), dexterity: 800, courage: 800 },
      },
      {
        id: 'c2',
        name: 'Gamma',
        species: 'gamma',
        biome: 'naboo',
        level: 10,
        aggression: 0,
        ferocity: 0,
        stats: { ...makeStats(100), intellect: 700, cleverness: 700 },
      },
      {
        id: 'c3',
        name: 'Delta',
        species: 'delta',
        biome: 'naboo',
        level: 10,
        aggression: 0,
        ferocity: 0,
        stats: { ...makeStats(100), dependability: 600, endurance: 600 },
      },
      {
        id: 'c4',
        name: 'Epsilon',
        species: 'epsilon',
        biome: 'naboo',
        level: 10,
        aggression: 0,
        ferocity: 0,
        stats: { ...makeStats(100), fierceness: 500, power: 500 },
      },
    ],
  });

  const ids = [];
  for (let i = 0; i < 5; i += 1) {
    const res = rt.sampleDna(`c${i}`, 60);
    assert.equal(res.ok, true);
    ids.push(res.sample.id);
  }

  // Reject bad counts, duplicates, and missing IDs.
  assert.equal(rt.combineSamples(ids.slice(0, 4)).code, 'invalid_slot_count');
  assert.equal(rt.combineSamples([ids[0], ids[0], ids[2], ids[3], ids[4]]).code, 'duplicate_sample');
  assert.equal(rt.combineSamples([ids[0], ids[1], ids[2], ids[3], 'missing_id']).code, 'sample_not_found');

  const samples = rt.getSnapshot().samples;
  const combined = rt.combineSamples(ids);
  assert.equal(combined.ok, true);
  assert.equal(combined.template.synergyBonus, 0);

  // Verify exact 40/15/15/15/15 formula for every stat.
  const primaryIdx = {
    hardiness: 0,
    fortitude: 0,
    dexterity: 1,
    courage: 1,
    intellect: 2,
    cleverness: 2,
    dependability: 3,
    endurance: 3,
    fierceness: 4,
    power: 4,
  };
  for (const stat of DNA_STAT_KEYS) {
    let sum = 0;
    for (let s = 0; s < 5; s += 1) {
      sum += samples[s].stats[stat] * (s === primaryIdx[stat] ? 40 : 15);
    }
    assert.equal(combined.template.stats[stat], Math.round(sum / 100), `mismatch for ${stat}`);
  }
  assert.ok(combined.template.ham.health >= 400);
  assert.ok(combined.template.ham.action >= 350);
  assert.ok(combined.template.ham.mind >= 300);
  assert.equal(combined.template.wireTag, OBJECT_TAGS.CREO);

  // Same-species synergy bonus triggers when multiple slots share a species.
  const rtSyn = createBioDnaSamplerRuntime({ nowMs: 0, cooldownMs: 0, baseSkill: 140, consumeOnCombine: true });
  const synIds = [];
  for (let i = 0; i < 5; i += 1) {
    const res = rtSyn.sampleDna('bol_calf', 60);
    assert.equal(res.ok, true);
    synIds.push(res.sample.id);
  }
  const synRes = rtSyn.combineSamples(synIds);
  assert.equal(synRes.ok, true);
  assert.ok(synRes.template.synergyBonus >= 24);
  assert.equal(rtSyn.getSnapshot().sampleCount, 0);
  assert.equal(rtSyn.getSnapshot().templateCount, 1);
});

test('prototype-key, unsafe-key, and non-finite guards reject malicious payloads', () => {
  const rt = createBioDnaSamplerRuntime({ nowMs: 0, cooldownMs: 0, baseSkill: 100 });

  const protoCreature = JSON.parse('{"id":"evil","level":10,"__proto__":{"polluted":true},"stats":{}}');
  assert.equal(rt.selectTarget(protoCreature).code, 'forbidden_key');

  const protoStats = JSON.parse('{"id":"evil2","level":10,"stats":{"__proto__":{"polluted":true}}}');
  assert.equal(rt.selectTarget(protoStats).code, 'forbidden_key');

  assert.equal(rt.selectTarget({ id: 'bad/id', level: 10, stats: makeStats(100) }).code, 'invalid_creature_id');
  assert.equal(rt.selectTarget({ id: '__proto__', level: 10, stats: makeStats(100) }).code, 'invalid_creature_id');
  assert.equal(rt.selectTarget({ id: 'nan_c', level: NaN, stats: makeStats(100) }).code, 'invalid_level');
  assert.equal(rt.selectTarget({ id: 'inf_c', level: 10, aggression: Infinity, stats: makeStats(100) }).code, 'invalid_aggression');
  assert.equal(rt.selectTarget({ id: 'nan_stat', level: 10, stats: { ...makeStats(100), hardiness: NaN } }).code, 'invalid_stat');
  assert.equal(rt.selectTarget({ id: 'big_stat', level: 10, stats: { ...makeStats(100), power: 1001 } }).code, 'stat_out_of_range');

  assert.equal(rt.sampleDna('bol_calf', NaN).code, 'invalid_skill_bonus');
  assert.equal(rt.sampleDna('bol_calf', -5).code, 'invalid_skill_bonus');
  assert.equal(rt.sampleDna('constructor', 10).code, 'invalid_creature_id');

  const protoFilter = JSON.parse('{"__proto__":{"x":1}}');
  assert.equal(rt.setFilter(protoFilter).code, 'forbidden_key');
  assert.equal(rt.setFilter({ minQuality: NaN }).code, 'invalid_filter');
  assert.equal(rt.setFilter({ minGradeRank: 9 }).code, 'invalid_filter');

  // Deep-frozen snapshots prevent external mutation.
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.creatures), true);
  assert.equal(Object.isFrozen(snap.creatures[0].stats), true);
  assert.throws(() => {
    snap.creatures[0].stats.hardiness = 9999;
  }, TypeError);
  assert.equal(({}).polluted, undefined);
});

test('filter, subscribe, and reset lifecycle behave deterministically', () => {
  const rt = createBioDnaSamplerRuntime({ nowMs: 0, cooldownMs: 0, baseSkill: 140 });
  const events = [];
  const unsub = rt.subscribe((s) => events.push(s.sampleCount));

  rt.sampleDna('bol_calf', 60);
  rt.sampleDna('fanned_rawl', 60);
  assert.equal(rt.getSnapshot().sampleCount, 2);
  assert.ok(events.length >= 2);

  const f1 = rt.setFilter({ query: 'rawl' });
  assert.equal(f1.ok, true);
  assert.equal(f1.filteredSamples.length, 1);
  assert.equal(f1.filteredSamples[0].species, 'fanned_rawl');

  unsub();
  unsub();
  const prevLen = events.length;
  rt.reset();
  assert.equal(events.length, prevLen);
  assert.equal(rt.getSnapshot().sampleCount, 0);
  assert.equal(rt.getSnapshot().selectedCreature, null);
});

test('mountBioDnaSamplerPanel mounts 3 tabs, filters, combines 5 slots, stays XSS-safe, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createBioDnaSamplerRuntime({ nowMs: 0, cooldownMs: 5000, baseSkill: 140 });
  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.selectTarget({
    id: 'xss_beast',
    name: xssPayload,
    species: 'test_beast',
    biome: 'naboo',
    level: 10,
    aggression: 0,
    ferocity: 0,
    stats: makeStats(500),
  });

  const handle = mountBioDnaSamplerPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(handle), true);
  assert.equal(handle.el.dataset.parityFeature, 'bio-dna-sampler');

  // Verify 3 tabs and tab switching.
  const tabs = handle.el.findAll((n) => n.dataset?.tab);
  assert.equal(tabs.length, 3);
  const libTab = tabs.find((t) => t.dataset.tab === 'library');
  const combTab = tabs.find((t) => t.dataset.tab === 'combiner');
  libTab.dispatch('click');
  assert.equal(handle.el.findOne((n) => n.dataset?.tabpanel === 'library').hidden, false);
  assert.equal(handle.el.findOne((n) => n.dataset?.tabpanel === 'sampling').hidden, true);

  // Verify XSS payload rendered strictly as textContent and no <img> exists.
  assert.equal(handle.el.findOne((n) => n.tagName === 'IMG'), null);
  const targetSummary = handle.el.findOne((n) => n.className === 'pbds-target-summary');
  assert.ok(targetSummary.textContent.includes(xssPayload));

  // Verify stat bars exist (10 stats on target).
  const statBars = handle.el.findAll((n) => n.className === 'pbds-stat-row');
  assert.equal(statBars.length, 10);

  // Harvest 5 samples via UI button using deterministic clock ticks.
  const skillInput = handle.el.findOne((n) => n.dataset?.field === 'skillBonus');
  const sampleBtn = handle.el.findOne((n) => n.dataset?.action === 'sample');
  skillInput.value = '60';
  for (let i = 0; i < 5; i += 1) {
    sampleBtn.dispatch('click');
    if (i === 0) {
      assert.equal(sampleBtn.disabled, true);
    }
    rt.tick((i + 1) * 5000);
  }
  assert.equal(rt.getSnapshot().sampleCount, 5);

  // Filter library via UI.
  const filterInput = handle.el.findOne((n) => n.dataset?.field === 'filterQuery');
  const applyFilterBtn = handle.el.findOne((n) => n.dataset?.action === 'applyFilter');
  filterInput.value = 'no_such_creature';
  applyFilterBtn.dispatch('click');
  assert.equal(rt.getSnapshot().filteredSamples.length, 0);
  handle.el.findOne((n) => n.dataset?.action === 'clearFilter').dispatch('click');
  assert.equal(rt.getSnapshot().filteredSamples.length, 5);

  // Assign all 5 samples into combiner slots and combine.
  const assignBtns = handle.el.findAll((n) => n.dataset?.action === 'assignSlot');
  assert.equal(assignBtns.length, 5);
  for (const btn of assignBtns) btn.dispatch('click');

  combTab.dispatch('click');
  const combineBtn = handle.el.findOne((n) => n.dataset?.action === 'combine');
  assert.equal(combineBtn.disabled, false);
  combineBtn.dispatch('click');
  assert.equal(rt.getSnapshot().templateCount, 1);
  assert.equal(rt.getSnapshot().sampleCount, 0);

  // Reset via UI button.
  handle.el.findOne((n) => n.dataset?.action === 'reset').dispatch('click');
  assert.equal(rt.getSnapshot().templateCount, 0);

  // Idempotent destroy removes node and listeners.
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(handle.el.totalListenerCount(), 0);
});

test('static hygiene: zero unsafe sinks, zero Node deps, zero Math.random, zero forbidden brand text', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bMath\.random\s*\(/,
    /\bBuffer\b/,
    /['"]node:/,
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`${'leg' + 'ends'}`, 'i');

  for (const rel of ['lib/parity/live-bio-dna-sampler.js', 'public/parity-bio-dna-sampler.js']) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden pattern ${re}`);
    }
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${rel} contains forbidden brand term`);
  }

  const mathRandRe = new RegExp(`\\b${'Math'}\\.${'random'}\\s*\\(`);
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-bio-dna-sampler.test.js'), 'utf8');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test file contains forbidden brand term');
  assert.equal(mathRandRe.test(testSrc), false, 'test file uses Math random');
  assert.equal(hostPathRe.test(testSrc), false, 'test file contains host path');
});
