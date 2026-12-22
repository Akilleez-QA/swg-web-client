import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  CH_COMMANDS,
  CREATURE_OBJECT_TAG,
  PET_FOODS,
  PET_TRICKS,
  TAMING_LIMITS,
  TAMING_OUTCOMES,
  createCreatureTamingTrainingRuntime,
} from '../lib/parity/live-creature-taming-training.js';
import { mountCreatureTamingTrainingPanel } from '../public/parity-creature-taming-training.js';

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

function makeClock(start = 1_000) {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
      return current;
    },
  };
}

test('wired parity exports, CH level cap, non-baby rejection, and pet storage cap', () => {
  const clock = makeClock(1_000);
  const rt = createCreatureTamingTrainingRuntime({
    chLevel: 20,
    maxStoredPets: 2,
    clock: clock.now,
  });

  assert.equal(CREATURE_OBJECT_TAG, OBJECT_TAGS.CREO);
  const init = rt.getSnapshot();
  assert.equal(init.objectTag, OBJECT_TAGS.CREO);
  assert.equal(init.creoSupported, true);
  assert.ok(init.parityObjectTagsCount >= 17);
  assert.equal(init.chLevel, 20);
  assert.equal(init.petCount, 0);

  // Wild creature above CH level cap cannot be tamed.
  const highCl = rt.selectWildTarget({ id: 'rancor_1', name: 'Bull Rancor', cl: 25, ferocity: 60 });
  assert.equal(highCl.ok, true);
  const blocked = rt.attemptTame('rancor_1', 40);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'level_cap_exceeded');
  assert.equal(blocked.maxLevel, 20);

  // Non-baby wild creature is not tameable.
  rt.selectWildTarget({ id: 'adult_1', name: 'Adult Gurrcat', cl: 10, isBaby: false });
  assert.equal(rt.attemptTame('adult_1', 50).code, 'not_tameable');

  // Tame up to pet cap (2).
  rt.selectWildTarget({ id: 'pet_1', name: 'Gurrcat Cub', cl: 10, ferocity: 20, diet: 'carnivore' });
  assert.equal(rt.attemptTame('pet_1', 20).outcome, TAMING_OUTCOMES.TAMED);

  rt.selectWildTarget({ id: 'pet_2', name: 'Bol Calf', cl: 12, ferocity: 15, diet: 'herbivore' });
  assert.equal(rt.attemptTame('pet_2', 20).outcome, TAMING_OUTCOMES.TAMED);
  assert.equal(rt.getSnapshot().petCount, 2);

  // Third tame blocked by maxStoredPets cap.
  rt.selectWildTarget({ id: 'pet_3', name: 'Bageraset Fawn', cl: 8, ferocity: 10, diet: 'herbivore' });
  assert.equal(rt.attemptTame('pet_3', 20).code, 'pet_cap_reached');
});

test('deterministic taming outcomes cover tamed, resisted, fled, and aggro', () => {
  const rt = createCreatureTamingTrainingRuntime({ chLevel: 30 });

  // Aggro outcome on very high ferocity & negative skill bonus.
  rt.selectWildTarget({ id: 'krayt_1', name: 'Krayt Hatchling', cl: 30, ferocity: 100 });
  const aggro = rt.attemptTame('krayt_1', -20);
  assert.equal(aggro.ok, true);
  assert.equal(aggro.outcome, TAMING_OUTCOMES.AGGRO);
  assert.equal(aggro.tamed, false);
  assert.equal(rt.attemptTame('krayt_1', 80).code, 'target_aggro');

  // Resisted -> calm bonus climbs deterministically until tamed.
  rt.selectWildTarget({ id: 'bol_1', name: 'Bol Baby', cl: 30, ferocity: 50 });
  const r1 = rt.attemptTame('bol_1', 35); // 50 + 0 + 35 + 0 - 40 = 45 => resisted
  assert.equal(r1.outcome, TAMING_OUTCOMES.RESISTED);
  assert.equal(r1.chance, 45);
  const r2 = rt.attemptTame('bol_1', 35); // +15 attempt bonus => 60 => resisted
  assert.equal(r2.outcome, TAMING_OUTCOMES.RESISTED);
  assert.equal(r2.chance, 60);
  const r3 = rt.attemptTame('bol_1', 35); // +30 attempt bonus => 75 => tamed
  assert.equal(r3.outcome, TAMING_OUTCOMES.TAMED);
  assert.equal(r3.chance, 75);

  // Repeated resisted attempts reach fled cap.
  // chLevel=30, cl=30, ferocity=95 => 50 - 76 = -26; bonus = 66 - attempt*15 keeps chance at 40 (resisted).
  rt.selectWildTarget({ id: 'nerf_1', name: 'Shy Nerf', cl: 30, ferocity: 95 });
  for (let i = 0; i < TAMING_LIMITS.maxAttemptsPerTarget - 1; i += 1) {
    const res = rt.attemptTame('nerf_1', 66 - i * 15);
    assert.equal(res.outcome, TAMING_OUTCOMES.RESISTED);
    assert.equal(res.chance, 40);
  }
  const fled = rt.attemptTame('nerf_1', 66 - (TAMING_LIMITS.maxAttemptsPerTarget - 1) * 15);
  assert.equal(fled.outcome, TAMING_OUTCOMES.FLED);
  assert.equal(rt.attemptTame('nerf_1', 90).code, 'target_fled');
});

test('decay, pure snapshot projection, monotonic tick, feeding diet multipliers, and tricks', () => {
  const clock = makeClock(0);
  const rt = createCreatureTamingTrainingRuntime({ chLevel: 40, clock: clock.now });
  rt.selectWildTarget({ id: 'cat_1', name: 'Sand Panther', cl: 15, ferocity: 20, diet: 'carnivore' });
  const tamed = rt.attemptTame('cat_1', 30);
  assert.equal(tamed.ok, true);

  // Pure projection via getSnapshot(futureMs) does not mutate stored state.
  const projected = rt.getSnapshot(10 * 60_000);
  assert.equal(projected.selectedPet.gauges.hunger, 65);
  assert.equal(projected.selectedPet.gauges.happiness, 60);
  assert.equal(rt.getSnapshot().selectedPet.gauges.hunger, 85);

  // Commit decay with tick(nowMs).
  const ticked = rt.tick(20 * 60_000);
  assert.equal(ticked.ok, true);
  assert.equal(ticked.elapsedMs, 20 * 60_000);
  assert.equal(ticked.snapshot.selectedPet.gauges.hunger, 45);
  assert.equal(ticked.snapshot.selectedPet.gauges.happiness, 50);
  assert.equal(ticked.snapshot.selectedPet.gauges.loyalty, 56);

  // Backward tick is monotonic (0 elapsed, no rewind).
  const rewind = rt.tick(5 * 60_000);
  assert.equal(rewind.ok, true);
  assert.equal(rewind.elapsedMs, 0);
  assert.equal(rewind.snapshot.selectedPet.gauges.hunger, 45);

  // Preferred diet (meat for carnivore) gets 1.25x bonus.
  clock.advance(20 * 60_000);
  const meatRes = rt.feedPet('cat_1', PET_FOODS.meat.key);
  assert.equal(meatRes.ok, true);
  assert.equal(meatRes.dietMatch, true);
  assert.equal(meatRes.pet.gauges.hunger, 80); // 45 + 28 * 1.25 = 80

  // Diet mismatch (fruit for carnivore) gets reduced bonus.
  const fruitRes = rt.feedPet('cat_1', 'fruit');
  assert.equal(fruitRes.ok, true);
  assert.equal(fruitRes.dietMatch, false);
  assert.equal(fruitRes.pet.gauges.hunger, 96.8); // 80 + 24 * 0.7 = 96.8

  // Custom object food validated.
  assert.equal(rt.feedPet('cat_1', 'rocks').code, 'invalid_food');
  assert.equal(rt.feedPet('cat_1', { name: 'Bad', hunger: Number.NaN }).code, 'invalid_food');

  // Tricks cost energy, boost happiness/loyalty/xp, and gate on loyalty.
  const trickRes = rt.playTrick('cat_1', PET_TRICKS.spin.key);
  assert.equal(trickRes.ok, true);
  assert.equal(trickRes.xpGained, PET_TRICKS.spin.xp);
  assert.equal(trickRes.pet.gauges.energy, 88);
  assert.equal(rt.playTrick('cat_1', 'backflip').code, 'invalid_trick');

  // Starving & long decay drops loyalty below dance requirement.
  rt.tick(200 * 60_000);
  assert.equal(rt.playTrick('cat_1', 'dance').code, 'loyalty_too_low');
});

test('command training slots, duplicate phrase rejection, rename validation, subscribe, and reset', () => {
  const clock = makeClock(0);
  const rt = createCreatureTamingTrainingRuntime({
    chLevel: 40,
    maxCommandSlots: 2,
    clock: clock.now,
  });

  let events = 0;
  const unsub = rt.subscribe(() => {
    events += 1;
  });
  rt.subscribe(() => {
    throw new Error('listener boom isolated');
  });

  rt.selectWildTarget({ id: 'dew_1', name: 'Dewback Calf', cl: 10, ferocity: 10 });
  rt.attemptTame('dew_1', 30);

  // Train 2 commands to fill slots.
  const c1 = rt.trainCommand('dew_1', 'follow', 'heel boy');
  assert.equal(c1.ok, true);
  assert.equal(c1.updated, false);
  const c2 = rt.trainCommand('dew_1', 'attack', 'sic em');
  assert.equal(c2.ok, true);
  assert.equal(rt.getSnapshot().selectedPet.usedCommandSlots, 2);

  // Duplicate phrase across different command rejected.
  assert.equal(rt.trainCommand('dew_1', 'follow', 'SIC EM').code, 'duplicate_phrase');

  // Updating existing command succeeds without taking an extra slot.
  const upd = rt.trainCommand('dew_1', 'follow', 'come here');
  assert.equal(upd.ok, true);
  assert.equal(upd.updated, true);
  assert.equal(rt.getSnapshot().selectedPet.usedCommandSlots, 2);

  // Adding a 3rd command exceeds slot cap.
  assert.equal(rt.trainCommand('dew_1', 'stay', 'hold').code, 'command_slots_full');
  assert.equal(rt.trainCommand('dew_1', 'bogusCmd', 'nope').code, 'invalid_command');
  assert.equal(rt.trainCommand('dew_1', 'stay', '   ').code, 'invalid_phrase');

  // Rename validation.
  assert.equal(rt.setPetName('dew_1', 'Sandstrider').ok, true);
  assert.equal(rt.getSnapshot().selectedPet.name, 'Sandstrider');
  assert.equal(rt.setPetName('dew_1', 'x').code, 'invalid_name');
  assert.equal(rt.setPetName('dew_1', '__proto__').code, 'invalid_name');
  assert.equal(rt.setPetName('missing', 'Good Name').code, 'unknown_pet');

  assert.ok(events >= 5);
  unsub();
  const countAfterUnsub = events;
  rt.reset();
  assert.equal(events, countAfterUnsub);
  assert.equal(rt.getSnapshot().petCount, 0);
  assert.equal(rt.getSnapshot().wildTarget, null);
  assert.ok(CH_COMMANDS.includes('follow'));
});

test('prototype-key guards, non-finite guards, and deep snapshot immutability', () => {
  const rt = createCreatureTamingTrainingRuntime({ chLevel: 30 });
  const protoObj = Object.defineProperty({}, '__proto__', { value: { polluted: true }, enumerable: true });

  assert.equal(rt.selectWildTarget(protoObj).code, 'invalid_target');
  assert.equal(rt.selectWildTarget({ id: '__proto__', name: 'Evil', cl: 5 }).code, 'invalid_target');
  assert.equal(rt.selectWildTarget({ id: 'constructor', name: 'Evil', cl: 5 }).code, 'invalid_target');
  assert.equal(rt.selectWildTarget({ id: 'w1', name: 'Bad', cl: Number.NaN }).code, 'invalid_level');
  assert.equal(rt.selectWildTarget({ id: 'w1', name: 'Bad', cl: 5.5 }).code, 'invalid_level');
  assert.equal(rt.selectWildTarget({ id: 'w1', name: 'Bad', cl: 5, ferocity: Number.POSITIVE_INFINITY }).code, 'invalid_ferocity');
  assert.equal(rt.attemptTame('__proto__', 10).code, 'invalid_target');

  rt.selectWildTarget({ id: 'ok_1', name: 'Ok Creature', cl: 5, ferocity: 10 });
  assert.equal(rt.attemptTame('ok_1', Number.NaN).code, 'invalid_skill_bonus');
  assert.equal(rt.attemptTame('ok_1', Number.POSITIVE_INFINITY).code, 'invalid_skill_bonus');
  assert.equal(rt.attemptTame('ok_1', 20).ok, true);

  assert.equal(rt.feedPet('__proto__', 'meat').code, 'unknown_pet');
  assert.equal(rt.feedPet('ok_1', protoObj).code, 'invalid_food');
  assert.equal(rt.playTrick('ok_1', '__proto__').code, 'invalid_trick');
  assert.equal(rt.trainCommand('ok_1', 'constructor', 'hi').code, 'invalid_command');
  assert.equal(rt.tick(Number.NaN).code, 'invalid_time');
  assert.equal(rt.tick(-1).code, 'invalid_time');

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.wildTarget), true);
  assert.equal(Object.isFrozen(snap.pets), true);
  assert.equal(Object.isFrozen(snap.selectedPet), true);
  assert.equal(Object.isFrozen(snap.selectedPet.gauges), true);
  assert.equal(Object.isFrozen(snap.selectedPet.commands), true);
  assert.equal(Object.isFrozen(snap.availableCommands), true);
  assert.equal(Object.isFrozen(snap.history), true);
});

test('mountCreatureTamingTrainingPanel renders 3 tabs, gauges, handles interactions, stays XSS-safe, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createCreatureTamingTrainingRuntime({ chLevel: 40 });
  const xssName = '<img src=x onerror=alert(1)>';
  rt.selectWildTarget({ id: 'xss_1', name: xssName, cl: 10, ferocity: 10, diet: 'omnivore' });

  const handle = mountCreatureTamingTrainingPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(handle), true);
  assert.equal(handle.el.dataset.parityFeature, 'creature-taming-training');

  // Verify 3 tabs and switching.
  const tabs = handle.el.findAll((n) => n.dataset?.tab);
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((t) => t.textContent), ['Wild Taming', 'Pet Care', 'Command Training']);

  // XSS safety on wild target name.
  assert.equal(handle.el.findOne((n) => n.tagName === 'IMG'), null);
  const wildCard = handle.el.findOne((n) => n.dataset?.role === 'wild-target');
  assert.ok(wildCard.findOne((n) => n.className === 'pctt-wild-name').textContent.includes(xssName));

  // Tame via button.
  const bonusInput = handle.el.findOne((n) => n.dataset?.field === 'skillBonus');
  bonusInput.value = '30';
  const tameBtn = handle.el.findOne((n) => n.dataset?.action === 'tame');
  tameBtn.dispatch('click');
  assert.equal(rt.getSnapshot().petCount, 1);

  // Switch to Pet Care tab and inspect loyalty & happiness progress bars.
  tabs.find((t) => t.dataset.tab === 'care').dispatch('click');
  const carePanel = handle.el.findOne((n) => n.dataset?.tabpanel === 'care');
  const tamingPanel = handle.el.findOne((n) => n.dataset?.tabpanel === 'taming');
  assert.equal(carePanel.hidden, false);
  assert.equal(tamingPanel.hidden, true);

  const loyaltyBar = handle.el.findOne((n) => n.dataset?.gauge === 'loyalty' && n.getAttribute('role') === 'progressbar');
  const happinessBar = handle.el.findOne((n) => n.dataset?.gauge === 'happiness' && n.getAttribute('role') === 'progressbar');
  assert.equal(loyaltyBar.getAttribute('aria-valuenow'), '60');
  assert.equal(happinessBar.getAttribute('aria-valuenow'), '70');

  // Feed & play trick via buttons.
  handle.el.findOne((n) => n.dataset?.action === 'feed' && n.dataset?.food === 'treat').dispatch('click');
  assert.ok(rt.getSnapshot().selectedPet.gauges.happiness > 70);
  handle.el.findOne((n) => n.dataset?.action === 'trick' && n.dataset?.trick === 'sit').dispatch('click');
  assert.equal(rt.getSnapshot().selectedPet.tricksPerformed, 1);

  // Rename with XSS payload stays pure textContent.
  const renameInput = handle.el.findOne((n) => n.dataset?.field === 'rename');
  renameInput.value = '<script>alert(2)</script>';
  handle.el.findOne((n) => n.dataset?.action === 'rename').dispatch('click');
  assert.equal(handle.el.findOne((n) => n.tagName === 'SCRIPT'), null);
  assert.ok(rt.getSnapshot().selectedPet.name.includes('<script>alert(2)</script>'));

  // Switch to Command Training tab and train a command.
  tabs.find((t) => t.dataset.tab === 'training').dispatch('click');
  handle.el.findOne((n) => n.dataset?.cmd === 'guard').dispatch('click');
  const phraseInput = handle.el.findOne((n) => n.dataset?.field === 'phrase');
  phraseInput.value = 'watch my back';
  handle.el.findOne((n) => n.dataset?.action === 'train').dispatch('click');
  assert.equal(rt.getSnapshot().selectedPet.usedCommandSlots, 1);
  assert.equal(handle.el.findOne((n) => n.className === 'pctt-trained-item').textContent, 'guard -> "watch my back"');

  // Idempotent destroy removes element and detaches all listeners.
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(handle.el.totalListenerCount(), 0);
});

test('static hygiene, zero-Node-dep, zero-unsafe-sink, and naming audit', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bMath\.random\s*\(/,
    /\bnode:[a-z]+/,
    /\bBuffer\b/,
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');

  for (const rel of [
    'lib/parity/live-creature-taming-training.js',
    'public/parity-creature-taming-training.js',
  ]) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden pattern ${re}`);
    }
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(forbiddenWordRe.test(src), false, `${rel} contains forbidden word`);
  }
});
