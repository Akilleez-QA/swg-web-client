import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_EVENT_PRESETS,
  EVENT_CADENCES,
  EVENT_CADENCE_INTERVAL_MS,
  EVENT_CALENDAR_LIMITS,
  EVENT_CATEGORIES,
  GROUP_PARTY_MODEL_READY,
  RSVP_STATUSES,
  createGalacticEventCalendarRuntime,
} from '../lib/parity/live-galactic-event-calendar.js';
import { SWG_GROUP_LIMITS } from '../lib/parity/ui-mediators-wave2.js';
import { mountGalacticEventCalendarPanel } from '../public/parity-galactic-event-calendar.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const BASE_NOW_MS = 1_700_000_000_000;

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
    checked: false,
    hidden: false,
    textContent: '',
    dataset: {},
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
      for (const fn of list) {
        fn({
          type: event,
          target: this,
          preventDefault() {},
        });
      }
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

test('runtime reuses parity GroupPartyModel, exposes SWG categories, and returns deep-frozen snapshots', () => {
  assert.equal(GROUP_PARTY_MODEL_READY, true);
  assert.equal(EVENT_CALENDAR_LIMITS.maxGroupPartySize, SWG_GROUP_LIMITS.maxSize);
  assert.deepEqual(RSVP_STATUSES, ['accepted', 'tentative', 'declined']);
  assert.equal(EVENT_CATEGORIES.includes('guild_raid'), true);
  assert.equal(EVENT_CATEGORIES.includes('heroic_run'), true);
  assert.equal(EVENT_CATEGORIES.includes('city_election'), true);
  assert.equal(EVENT_CATEGORIES.includes('cantina_night'), true);
  assert.equal(EVENT_CATEGORIES.includes('pvp_base'), true);
  assert.equal(EVENT_CATEGORIES.includes('space_sortie'), true);
  assert.equal(EVENT_CADENCES.includes('weekly'), true);
  assert.equal(DEFAULT_EVENT_PRESETS.length, 6);

  const rt = createGalacticEventCalendarRuntime({ nowMs: BASE_NOW_MS });
  assert.equal(Object.isFrozen(rt), true);

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, BASE_NOW_MS);
  assert.equal(snap.eventCount, 6);
  assert.equal(snap.parity.groupPartyModelReady, true);
  assert.equal(snap.parity.maxGroupPartySize, 8);
  assert.ok(snap.parity.uiMediatorModelsCount >= 30);
  assertDeepFrozen(snap);
});

test('create, cancel, category filter, and listUpcoming respect deterministic clock windows', () => {
  const rt = createGalacticEventCalendarRuntime({ nowMs: BASE_NOW_MS, seedPresets: false });

  const ev1 = rt.createEvent({
    id: 'raid_1',
    title: 'Corvette Raid',
    category: 'guild_raid',
    planet: 'corellia',
    startMs: BASE_NOW_MS + 2 * HOUR_MS,
    durationMs: HOUR_MS,
    cadence: 'none',
  });
  assert.equal(ev1.ok, true);
  assertDeepFrozen(ev1);

  const ev2 = rt.createEvent({
    id: 'cantina_1',
    title: 'Evening Cantina',
    category: 'cantina_night',
    planet: 'tatooine',
    startMs: BASE_NOW_MS + 6 * HOUR_MS,
    durationMs: HOUR_MS,
    cadence: 'daily',
  });
  assert.equal(ev2.ok, true);

  assert.deepEqual(rt.listUpcoming(HOUR_MS).map((e) => e.id), []);
  assert.deepEqual(rt.listUpcoming(3 * HOUR_MS).map((e) => e.id), ['raid_1']);
  assert.deepEqual(rt.listUpcoming(7 * HOUR_MS).map((e) => e.id), ['raid_1', 'cantina_1']);

  assert.equal(rt.setCategoryFilter('cantina_night').ok, true);
  assert.deepEqual(rt.listUpcoming(7 * HOUR_MS).map((e) => e.id), ['cantina_1']);
  assert.equal(rt.setCategoryFilter('all').ok, true);

  assert.equal(rt.cancelEvent('raid_1').ok, true);
  assert.equal(rt.cancelEvent('raid_1').code, 'already_cancelled');
  assert.deepEqual(rt.listUpcoming(7 * HOUR_MS).map((e) => e.id), ['cantina_1']);
});

test('recurring cadence advances occurrences and fires reminders once per occurrence', () => {
  const rt = createGalacticEventCalendarRuntime({ nowMs: BASE_NOW_MS, seedPresets: false });
  const startMs = BASE_NOW_MS + HOUR_MS;
  const durationMs = 30 * MINUTE_MS;

  const created = rt.createEvent({
    id: 'daily_heroic',
    title: 'Daily Heroic Run',
    category: 'heroic_run',
    startMs,
    durationMs,
    cadence: 'daily',
    reminderLeadsMs: [30 * MINUTE_MS, 5 * MINUTE_MS],
  });
  assert.equal(created.ok, true);

  // Too early for any reminder
  let t = rt.tick(BASE_NOW_MS + 20 * MINUTE_MS);
  assert.equal(t.ok, true);
  assert.equal(t.firedReminders.length, 0);

  // T-30m reminder fires exactly once
  t = rt.tick(BASE_NOW_MS + 30 * MINUTE_MS);
  assert.equal(t.firedReminders.length, 1);
  assert.equal(t.firedReminders[0].leadMs, 30 * MINUTE_MS);
  assert.equal(t.firedReminders[0].occurrenceStartMs, startMs);

  // Re-ticking at same/later time before T-5m must not duplicate
  t = rt.tick(BASE_NOW_MS + 40 * MINUTE_MS);
  assert.equal(t.firedReminders.length, 0);

  // T-5m reminder fires
  t = rt.tick(BASE_NOW_MS + 55 * MINUTE_MS);
  assert.equal(t.firedReminders.length, 1);
  assert.equal(t.firedReminders[0].leadMs, 5 * MINUTE_MS);

  // Advance past end of occurrence: rolls forward by 1 day
  const afterEnd = startMs + durationMs + MINUTE_MS;
  t = rt.tick(afterEnd);
  assert.equal(t.rolledEvents.length, 1);
  assert.equal(t.rolledEvents[0].eventId, 'daily_heroic');
  assert.equal(t.rolledEvents[0].nextStartMs, startMs + EVENT_CADENCE_INTERVAL_MS.daily);
  assert.equal(t.firedReminders.length, 0);

  // Next day's T-30m reminder fires for the new occurrence
  const nextLead = startMs + DAY_MS - 30 * MINUTE_MS;
  t = rt.tick(nextLead);
  assert.equal(t.firedReminders.length, 1);
  assert.equal(t.firedReminders[0].occurrenceStartMs, startMs + DAY_MS);
  assert.equal(rt.getSnapshot().counts.remindersFired, 3);
  assertDeepFrozen(t);
});

test('RSVP counts and GroupPartyModel ready party cap at 8 with bench overflow', () => {
  const rt = createGalacticEventCalendarRuntime({ nowMs: BASE_NOW_MS, seedPresets: false });
  rt.createEvent({
    id: 'guild_raid_1',
    title: 'Nightly Raid',
    category: 'guild_raid',
    startMs: BASE_NOW_MS + 2 * HOUR_MS,
    durationMs: HOUR_MS,
  });

  for (let i = 1; i <= 10; i += 1) {
    const res = rt.setRsvp('guild_raid_1', `player_${i}`, 'accepted');
    assert.equal(res.ok, true);
  }
  assert.equal(rt.setRsvp('guild_raid_1', 'player_11', 'tentative').ok, true);
  assert.equal(rt.setRsvp('guild_raid_1', 'player_12', 'declined').ok, true);
  // Changing an existing RSVP updates counts cleanly
  assert.equal(rt.setRsvp('guild_raid_1', 'player_11', 'accepted').ok, true);

  const ev = rt.getSnapshot().events[0];
  assert.deepEqual(ev.rsvpCounts, {
    accepted: 11,
    tentative: 0,
    declined: 1,
    total: 12,
  });
  assert.equal(ev.partyRoster.maxPartySize, 8);
  assert.equal(ev.partyRoster.memberCount, 8);
  assert.equal(ev.partyRoster.benchCount, 3);
  assert.equal(ev.partyRoster.leaderKey, 'player_1');
  assertDeepFrozen(ev);
});

test('prototype-key, non-finite, and bounded-cap guards hold across all mutators', () => {
  const rt = createGalacticEventCalendarRuntime({
    nowMs: BASE_NOW_MS,
    seedPresets: false,
    maxEvents: 2,
    maxRsvpsPerEvent: 2,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'toString', 'bad key!', '']) {
    const createRes = rt.createEvent({
      id: badKey === '' ? 'ok_empty' : badKey,
      title: 'Test',
      category: 'guild_raid',
      startMs: BASE_NOW_MS + HOUR_MS,
    });
    if (badKey !== '') {
      assert.equal(createRes.ok, false);
    }
    assert.equal(rt.cancelEvent(badKey).ok, false);
    assert.equal(rt.setCategoryFilter(badKey).ok, false);
  }

  const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"title":"Bad","startMs":1700003600000}');
  assert.equal(rt.createEvent(protoPayload).code, 'forbidden_key');
  assert.equal(({}).polluted, undefined);

  assert.equal(rt.createEvent({ id: 'nan_start', title: 'NaN', startMs: NaN }).code, 'invalid_start_time');
  assert.equal(rt.createEvent({ id: 'inf_start', title: 'Inf', startMs: Infinity }).code, 'invalid_start_time');
  assert.equal(rt.createEvent({ id: 'nan_dur', title: 'BadDur', startMs: BASE_NOW_MS + HOUR_MS, durationMs: NaN }).code, 'invalid_duration');
  assert.equal(rt.createEvent({ id: 'neg_lead', title: 'BadLead', startMs: BASE_NOW_MS + HOUR_MS, reminderLeadMs: -1 }).code, 'invalid_reminder_lead');
  assert.equal(rt.tick(NaN).code, 'invalid_time');
  assert.equal(rt.tick(Infinity).code, 'invalid_time');
  assert.equal(rt.listUpcoming(NaN).length, 0);

  // Bounded event & RSVP caps (ok_empty already used slot 1)
  assert.equal(rt.createEvent({ id: 'slot_2', title: 'Slot 2', startMs: BASE_NOW_MS + HOUR_MS }).ok, true);
  assert.equal(rt.createEvent({ id: 'slot_3', title: 'Slot 3', startMs: BASE_NOW_MS + HOUR_MS }).code, 'event_limit_reached');

  assert.equal(rt.setRsvp('slot_2', '__proto__', 'accepted').code, 'invalid_player_id');
  assert.equal(rt.setRsvp('slot_2', 'p1', 'maybe').code, 'invalid_rsvp_status');
  assert.equal(rt.setRsvp('slot_2', 'p1', 'accepted').ok, true);
  assert.equal(rt.setRsvp('slot_2', 'p2', 'tentative').ok, true);
  assert.equal(rt.setRsvp('slot_2', 'p3', 'declined').code, 'rsvp_limit_reached');
});

test('mock-DOM panel mounts, switches tabs, filters, creates, RSVPs, escapes XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createGalacticEventCalendarRuntime({ nowMs: BASE_NOW_MS, seedPresets: false });

  const xssTitle = '<script>window.__xss = 1</script>Guild Rally';
  rt.createEvent({
    id: 'xss_event',
    title: xssTitle,
    category: 'guild_raid',
    planet: 'tatooine',
    location: '<img src=x onerror=alert(1)>',
    startMs: BASE_NOW_MS + HOUR_MS,
    durationMs: HOUR_MS,
    reminderLeadMs: 30 * MINUTE_MS,
  });

  const panel = mountGalacticEventCalendarPanel(container, rt, { document: doc, playerId: 'ace_pilot' });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'galactic-event-calendar');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'galactic-event-calendar');

  // Verify XSS string rendered strictly as plain textContent
  const titleNode = panel.el.findOne((n) => n.className === 'pgec-card-title');
  assert.equal(titleNode.textContent, xssTitle);
  assert.equal(globalThis.__xss, undefined);

  // Quick RSVP button interaction
  const acceptBtn = panel.el.findOne((n) => n.dataset.rsvpAction === 'accepted');
  assert.ok(acceptBtn);
  acceptBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().events[0].rsvpCounts.accepted, 1);

  // Category filter interaction
  const filterSelect = panel.el.findOne((n) => n.dataset.role === 'category-filter');
  filterSelect.value = 'space_sortie';
  filterSelect.dispatchEvent('change');
  assert.equal(rt.getSnapshot().categoryFilter, 'space_sortie');
  assert.equal(panel.el.findOne((n) => n.className === 'pgec-empty') !== null, true);

  filterSelect.value = 'all';
  filterSelect.dispatchEvent('change');

  // Tab switch to Create Event and schedule a new event
  const createTabBtn = panel.el.findOne((n) => n.dataset.tab === 'create');
  createTabBtn.dispatchEvent('click');
  assert.equal(panel.el.findOne((n) => n.dataset.panel === 'create').hidden, false);

  panel.el.findOne((n) => n.dataset.role === 'create-title').value = 'New Space Sortie';
  panel.el.findOne((n) => n.dataset.role === 'create-category').value = 'space_sortie';
  panel.el.findOne((n) => n.dataset.role === 'create-submit').dispatchEvent('click');
  assert.equal(rt.getSnapshot().eventCount, 2);

  // Fire reminder and verify RSVPs & Reminders tab renders it
  rt.tick(BASE_NOW_MS + 40 * MINUTE_MS);
  const rsvpTabBtn = panel.el.findOne((n) => n.dataset.tab === 'rsvps');
  rsvpTabBtn.dispatchEvent('click');
  assert.equal(panel.el.findOne((n) => n.dataset.panel === 'rsvps').hidden, false);
  const remItem = panel.el.findOne((n) => n.className === 'pgec-reminder-item');
  assert.ok(remItem);
  assert.match(remItem.textContent, /Guild Rally/);

  // Idempotent destroy removes node and listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.childNodes.length, 0);
  assert.equal(panel.el.childNodes.length, 0);
  assert.equal(createTabBtn.listenerCount('click'), 0);
  assert.equal(filterSelect.listenerCount('change'), 0);
});

test('static hygiene: zero unsafe sinks, zero node:* deps, zero Buffer, and zero forbidden brand token', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-galactic-event-calendar.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-galactic-event-calendar.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-galactic-event-calendar.test.js'), 'utf8');

  const unsafeSinks = [
    ['inner', 'HTML'].join(''),
    ['outer', 'HTML'].join(''),
    ['insertAdjacent', 'HTML'].join(''),
    ['document.', 'write'].join(''),
    'eval(',
    ['new ', 'Function'].join(''),
  ];
  for (const sink of unsafeSinks) {
    assert.equal(uiSrc.includes(sink), false, `public UI must not contain unsafe sink: ${sink}`);
  }

  for (const [label, src] of [['lib', libSrc], ['public', uiSrc]]) {
    assert.equal(/['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${label} must not call Math.random`);
  }

  const forbiddenWord = ['leg', 'ends'].join('');
  const forbiddenRe = new RegExp(forbiddenWord, 'i');
  assert.equal(forbiddenRe.test(libSrc), false, 'lib must not contain forbidden brand word');
  assert.equal(forbiddenRe.test(uiSrc), false, 'public UI must not contain forbidden brand word');
  assert.equal(forbiddenRe.test(testSrc), false, 'test must not contain forbidden brand word');
});
