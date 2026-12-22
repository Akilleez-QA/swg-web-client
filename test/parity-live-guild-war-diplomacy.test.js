import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  SET_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';
import { SWG_GUILD_PERMISSIONS } from '../lib/parity/ui-mediators-wave2.js';
import {
  DIPLOMACY_STATES,
  createGuildWarDiplomacyRuntime,
} from '../lib/parity/live-guild-war-diplomacy.js';
import { mountGuildWarDiplomacyPanel } from '../public/parity-guild-war-diplomacy.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeClock(startMs = 1_000_000) {
  let now = startMs;
  return {
    now: () => now,
    advance(deltaMs) {
      now += deltaMs;
      return now;
    },
    set(nextMs) {
      now = nextMs;
      return now;
    },
  };
}

class WireWriter {
  #parts = [];

  u8(v) {
    this.#parts.push(new Uint8Array([v & 0xff]));
    return this;
  }

  u16(v) {
    const out = new Uint8Array(2);
    new DataView(out.buffer).setUint16(0, v >>> 0, true);
    this.#parts.push(out);
    return this;
  }

  u32(v) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, v >>> 0, true);
    this.#parts.push(out);
    return this;
  }

  i32(v) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setInt32(0, v | 0, true);
    this.#parts.push(out);
    return this;
  }

  f32(v) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setFloat32(0, v, true);
    this.#parts.push(out);
    return this;
  }

  id(v) {
    const out = new Uint8Array(8);
    new DataView(out.buffer).setBigInt64(0, BigInt(v), true);
    this.#parts.push(out);
    return this;
  }

  text(s = '') {
    const raw = new TextEncoder().encode(String(s));
    this.u16(raw.length);
    this.#parts.push(raw);
    return this;
  }

  wide(s = '') {
    const str = String(s);
    this.u32(str.length);
    if (str.length > 0) {
      const out = new Uint8Array(str.length * 2);
      const dv = new DataView(out.buffer);
      for (let i = 0; i < str.length; i += 1) {
        dv.setUint16(i * 2, str.charCodeAt(i), true);
      }
      this.#parts.push(out);
    }
    return this;
  }

  stringId(table = '', index = 0, key = '') {
    return this.text(table).u32(index).text(key);
  }

  ascii(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i) & 0xff;
    this.#parts.push(out);
    return this;
  }

  raw(bytes) {
    this.#parts.push(bytes);
    return this;
  }

  build() {
    let total = 0;
    for (const p of this.#parts) total += p.byteLength;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const p of this.#parts) {
      out.set(p, offset);
      offset += p.byteLength;
    }
    return out;
  }
}

function encodeGildBaseline(targetId, abbrevs) {
  const payload = new WireWriter()
    .u16(5)
    .f32(1)
    .stringId('guild', 0, 'name')
    .wide('Galaxy Guild Registry')
    .i32(1)
    .u32(abbrevs.length)
    .u32(1);
  for (const ab of abbrevs) payload.text(ab);
  const body = payload.build();

  return new WireWriter()
    .u16(5)
    .u32(opcode('BaselinesMessage'))
    .id(targetId)
    .ascii(OBJECT_TAGS.GILD)
    .u8(BASELINE_PACKAGE_IDS.SHARED)
    .u32(body.byteLength)
    .raw(body)
    .build();
}

function encodeGildAbbrevsDelta(targetId, revision, changes) {
  const payload = new WireWriter()
    .u16(1)
    .u16(4)
    .u32(changes.length)
    .u32(revision);
  for (const ch of changes) {
    payload.u8(ch.cmd);
    if (ch.cmd !== SET_DELTA_CMDS.CLEAR) payload.text(ch.value);
  }
  const body = payload.build();

  return new WireWriter()
    .u16(5)
    .u32(opcode('DeltasMessage'))
    .id(targetId)
    .ascii(OBJECT_TAGS.GILD)
    .u8(BASELINE_PACKAGE_IDS.SHARED)
    .u32(body.byteLength)
    .raw(body)
    .build();
}

function encodeGuildResponse(targetId, guildName, memberTitle) {
  return new WireWriter()
    .u16(4)
    .u32(opcode('GuildResponseMessage'))
    .id(targetId)
    .text(guildName)
    .text(memberTitle)
    .build();
}

function assertDeepFrozen(value, seen = new Set(), path = 'root') {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDeepFrozen(value[i], seen, `${path}[${i}]`);
    }
  } else {
    for (const key of Object.keys(value)) {
      assertDeepFrozen(value[key], seen, `${path}.${key}`);
    }
  }
}

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.parentNode = null;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
  }

  getAttribute(name) {
    return this.attributes.get(String(name)) ?? null;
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

  addEventListener(type, fn) {
    let list = this.listeners.get(type);
    if (!list) {
      list = [];
      this.listeners.set(type, list);
    }
    list.push(fn);
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(type) {
    const list = this.listeners.get(type);
    if (!list) return;
    for (const fn of [...list]) fn({ type, target: this });
  }

  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll(pred, out);
    return out;
  }

  findByClass(cls) {
    return this.findAll((el) => el.className.split(/\s+/).includes(cls))[0] ?? null;
  }

  collectText() {
    let text = this.textContent ? `${this.textContent}` : '';
    for (const c of this.children) {
      const ct = c.collectText();
      if (ct) text += text ? ` ${ct}` : ct;
    }
    return text;
  }
}

function createMockDocument() {
  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

test('diplomacy FSM enforces mutual acceptance across war and peace transitions', () => {
  const clock = makeClock(5_000);
  const rt = createGuildWarDiplomacyRuntime({
    ownGuildTag: 'REB',
    ownGuildName: 'Red Squadron',
    clock: clock.now,
  });

  // Cannot accept war or offer peace before declaration.
  assert.equal(rt.acceptWar('IMP').ok, false);
  assert.equal(rt.offerPeace('IMP').ok, false);
  assert.equal(rt.acceptPeace('IMP').ok, false);

  // Self-war and self-alliance rejected.
  assert.equal(rt.declareWar('REB').ok, false);
  assert.equal(rt.setAlliance('REB', true).ok, false);

  // Declare -> warPending -> acceptWar -> atWar.
  const decl = rt.declareWar('imp');
  assert.equal(decl.ok, true);
  assert.equal(decl.state, DIPLOMACY_STATES.WAR_PENDING);
  assert.equal(rt.setAlliance('IMP', true).ok, false);
  assert.equal(rt.acceptPeace('IMP').ok, false);

  clock.advance(2_000);
  const pendingSnap = rt.getSnapshot();
  assert.equal(pendingSnap.wars[0].warPendingDurationMs, 2_000);
  assert.equal(pendingSnap.wars[0].warDurationMs, 0);

  // Cannot self-accept an outgoing war declaration.
  const selfAcc = rt.acceptWar('IMP');
  assert.equal(selfAcc.ok, false);
  assert.equal(selfAcc.reason, 'cannot-accept-own-offer');

  const accMsg = rt.applyMessage({ type: 'GuildWarAccepted', guildTag: 'IMP' });
  assert.equal(accMsg.handled, true);
  const acc = accMsg.result;
  assert.equal(acc.ok, true);
  assert.equal(acc.state, DIPLOMACY_STATES.AT_WAR);
  assert.ok(acc.warId);

  // Cannot accept peace directly from atWar.
  assert.equal(rt.acceptPeace('IMP').ok, false);
  assert.equal(rt.setAlliance('IMP', true).ok, false);

  clock.advance(10_000);
  assert.equal(rt.getSnapshot().wars[0].warDurationMs, 10_000);

  // offerPeace -> peaceOffered -> acceptPeace -> neutral.
  const off = rt.offerPeace('IMP');
  assert.equal(off.ok, true);
  assert.equal(off.state, DIPLOMACY_STATES.PEACE_OFFERED);

  clock.advance(5_000);
  // Cannot self-accept an outgoing peace offer.
  const selfTreaty = rt.acceptPeace('IMP');
  assert.equal(selfTreaty.ok, false);
  assert.equal(selfTreaty.reason, 'cannot-accept-own-offer');

  const treatyMsg = rt.applyMessage({ type: 'GuildPeaceAccepted', guildTag: 'IMP' });
  assert.equal(treatyMsg.handled, true);
  const treaty = treatyMsg.result;
  assert.equal(treaty.ok, true);
  assert.equal(treaty.state, DIPLOMACY_STATES.NEUTRAL);

  const after = rt.getSnapshot();
  assert.equal(after.summary.neutralCount, 1);
  assert.equal(after.summary.atWarCount, 0);
  assert.equal(after.diplomacy[0].totalWarDurationMs, 15_000);
  assert.equal(after.diplomacy[0].warsCompleted, 1);
});

test('mutual incoming war declaration and incoming peace offer transition immediately', () => {
  const clock = makeClock(10_000);
  const rt = createGuildWarDiplomacyRuntime({ clock: clock.now });

  const incWar = rt.applyMessage({
    type: 'GuildWarDeclared',
    guildTag: 'BH',
    incoming: true,
  });
  assert.equal(incWar.handled, true);
  assert.equal(incWar.result.state, DIPLOMACY_STATES.WAR_PENDING);

  // Declaring back completes mutual war acceptance immediately.
  const mutualWar = rt.declareWar('BH');
  assert.equal(mutualWar.ok, true);
  assert.equal(mutualWar.mutual, true);
  assert.equal(mutualWar.state, DIPLOMACY_STATES.AT_WAR);

  const incPeace = rt.applyMessage({
    type: 'GuildPeaceOffered',
    guildTag: 'BH',
    incoming: true,
  });
  assert.equal(incPeace.handled, true);
  assert.equal(incPeace.result.state, DIPLOMACY_STATES.PEACE_OFFERED);

  // Offering peace back completes mutual treaty immediately.
  const mutualPeace = rt.offerPeace('BH');
  assert.equal(mutualPeace.ok, true);
  assert.equal(mutualPeace.mutual, true);
  assert.equal(mutualPeace.state, DIPLOMACY_STATES.NEUTRAL);
});

test('alliances, timeout expiration, and monotonic clock guards work deterministically', () => {
  const clock = makeClock(1_000);
  const rt = createGuildWarDiplomacyRuntime({
    clock: clock.now,
    warPendingTimeoutMs: 5_000,
    peaceOfferTimeoutMs: 3_000,
  });

  // Alliance lifecycle.
  assert.equal(rt.setAlliance('SOL', true).ok, true);
  clock.advance(4_000);
  assert.equal(rt.getSnapshot().alliances[0].allianceDurationMs, 4_000);
  assert.equal(rt.setAlliance('SOL', false).ok, true);
  assert.equal(rt.getSnapshot().summary.alliedCount, 0);

  // Declaring war breaks an active alliance cleanly.
  assert.equal(rt.setAlliance('ALL', true).ok, true);
  const broken = rt.declareWar('ALL');
  assert.equal(broken.ok, true);
  assert.equal(broken.previousState, DIPLOMACY_STATES.ALLIED);
  assert.equal(broken.state, DIPLOMACY_STATES.WAR_PENDING);

  // Non-finite and backwards tick values are ignored safely.
  rt.tick(NaN);
  rt.tick(Infinity);
  rt.tick(-Infinity);
  rt.tick(500);
  assert.equal(rt.getSnapshot().nowMs, 5_000);

  // War pending times out to neutral.
  rt.tick(10_000);
  assert.equal(rt.getSnapshot().diplomacy[0].state, DIPLOMACY_STATES.NEUTRAL);

  // Peace offer times out back to atWar.
  rt.declareWar('KAI');
  rt.applyMessage({ type: 'GuildWarAccepted', guildTag: 'KAI' });
  rt.offerPeace('KAI');
  assert.equal(rt.getSnapshot().wars.find((w) => w.tag === 'KAI').state, DIPLOMACY_STATES.PEACE_OFFERED);
  rt.tick(13_500);
  assert.equal(rt.getSnapshot().wars.find((w) => w.tag === 'KAI').state, DIPLOMACY_STATES.AT_WAR);
});

test('killboard tracks K/D ratios, streaks, caps, and rejects non-war or self kills', () => {
  const clock = makeClock(100);
  const rt = createGuildWarDiplomacyRuntime({
    clock: clock.now,
    maxKillFeed: 3,
    maxCombatants: 4,
  });

  // Neutral / allied kills rejected.
  rt.setAlliance('ALY', true);
  assert.equal(rt.recordKill('ALY', 'Luke', 'Vader').ok, false);
  assert.equal(rt.recordKill('UNK', 'Luke', 'Vader').ok, false);

  rt.declareWar('IMP');
  assert.equal(rt.recordKill('IMP', 'Luke', 'Vader').ok, false);
  rt.applyMessage({ type: 'GuildWarAccepted', guildTag: 'IMP' });

  // Self-kill rejected.
  assert.equal(rt.recordKill('IMP', 'Luke', 'luke').ok, false);

  clock.advance(10);
  assert.equal(rt.recordKill('IMP', 'Luke', 'Storm1').ok, true);
  clock.advance(10);
  assert.equal(rt.recordKill('IMP', 'Luke', 'Storm2').ok, true);
  clock.advance(10);
  assert.equal(rt.recordKill('IMP', 'Storm1', 'Luke').ok, true);
  clock.advance(10);
  assert.equal(rt.recordKill('IMP', 'Luke', 'Storm3').ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.killboard.entries.length, 3); // bounded by maxKillFeed
  assert.equal(snap.killboard.totalKills, 4);

  const luke = snap.killboard.combatants.find((c) => c.name === 'Luke');
  assert.equal(luke.kills, 3);
  assert.equal(luke.deaths, 1);
  assert.equal(luke.kdRatio, 3);
  assert.equal(luke.currentStreak, 1);
  assert.equal(luke.bestStreak, 2);

  // Evicts oldest combatant when exceeding maxCombatants = 4.
  clock.advance(10);
  assert.equal(rt.recordKill('IMP', 'Han', 'Storm1').ok, true);
  assert.equal(rt.getSnapshot().summary.totalCombatants, 4);
});

test('GILD packet integration, GuildResponseMessage, and GuildRosterModel wiring work', () => {
  const clock = makeClock(2_000);
  const rt = createGuildWarDiplomacyRuntime({ clock: clock.now });

  // Declare war on IMP first, then make sure GILD baseline doesn't clobber its state.
  rt.declareWar('IMP');
  rt.applyMessage({ type: 'GuildWarAccepted', guildTag: 'IMP' });

  const gildBase = encodeGildBaseline(9001n, ['IMP', 'REB', 'ACE']);
  const baseRes = rt.applyPacket(gildBase);
  assert.equal(baseRes.handled, true);
  assert.equal(baseRes.wireTag, OBJECT_TAGS.GILD);

  const gildDelta = encodeGildAbbrevsDelta(9001n, 3, [
    { cmd: SET_DELTA_CMDS.INSERT, value: 'SOL' },
    { cmd: SET_DELTA_CMDS.INSERT, value: '__proto__' },
  ]);
  const deltaRes = rt.applyPacket(gildDelta);
  assert.equal(deltaRes.handled, true);

  const respRes = rt.applyPacket(encodeGuildResponse(100n, 'Red Squadron', 'Leader'));
  assert.equal(respRes.handled, true);

  // Malformed/truncated packets never throw.
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).handled, false);
  assert.equal(rt.applyPacket(new Uint8Array(24)).handled, false);
  assert.equal(rt.applyPacket(null).handled, false);

  // GuildRosterModel integration with SWG_GUILD_PERMISSIONS.
  assert.equal(
    rt.applyMessage({
      type: 'GuildMemberUpdate',
      member: {
        key: 'm_wedge',
        name: 'Wedge',
        rank: 8,
        permissions: SWG_GUILD_PERMISSIONS.WAR | SWG_GUILD_PERMISSIONS.MAIL,
        online: true,
      },
    }).handled,
    true,
  );
  assert.equal(
    rt.applyMessage({
      type: 'GuildMemberUpdate',
      member: { key: '__proto__', name: 'Evil' },
    }).handled,
    false,
  );

  const snap = rt.getSnapshot();
  assert.equal(snap.schema.gildTag, OBJECT_TAGS.GILD);
  assert.equal(snap.schema.gildSchemaReady, true);
  assert.equal(snap.ownGuildName, 'Red Squadron');
  assert.equal(snap.wars.find((w) => w.tag === 'IMP').state, DIPLOMACY_STATES.AT_WAR);
  assert.ok(snap.guildAbbrevs.includes('SOL'));
  assert.equal(snap.guildAbbrevs.includes('__proto__'), false);
  assert.ok(snap.diplomacy.some((d) => d.tag === 'ACE'));
  assert.equal(snap.roster.count, 1);
  assert.equal(snap.roster.members[0].canDeclareWar, true);
});

test('prototype-key guards, non-finite guards, deep-frozen snapshots, subscribe, and reset', () => {
  const clock = makeClock(1_000);
  const rt = createGuildWarDiplomacyRuntime({ clock: clock.now });

  for (const bad of ['__proto__', 'constructor', 'prototype', '../evil', 'a/b', '']) {
    assert.equal(rt.declareWar(bad).ok, false);
    assert.equal(rt.acceptWar(bad).ok, false);
    assert.equal(rt.offerPeace(bad).ok, false);
    assert.equal(rt.acceptPeace(bad).ok, false);
    assert.equal(rt.setAlliance(bad, true).ok, false);
    assert.equal(rt.recordKill('IMP', bad, 'Victim').ok, false);
    assert.equal(rt.recordKill('IMP', 'Killer', bad).ok, false);
  }
  assert.equal(rt.setAlliance('IMP', 'true').ok, false);

  let notifications = 0;
  const unsub = rt.subscribe(() => {
    notifications += 1;
  });
  // Throwing subscriber must not break runtime.
  const unsubBad = rt.subscribe(() => {
    throw new Error('boom');
  });

  rt.declareWar('IMP');
  rt.applyMessage({ type: 'GuildWarAccepted', guildTag: 'IMP' });
  rt.recordKill('IMP', 'Alpha', 'Beta');
  assert.equal(notifications, 3);

  const snap = rt.getSnapshot(NaN);
  assertDeepFrozen(snap);
  assert.throws(() => {
    snap.wars.push({});
  }, TypeError);

  unsub();
  unsub(); // idempotent
  unsubBad();

  rt.reset();
  const after = rt.getSnapshot();
  assert.equal(after.summary.totalGuilds, 0);
  assert.equal(after.summary.totalKills, 0);
  assert.equal(after.summary.totalCombatants, 0);
  assert.equal(notifications, 3);
});

test('mountGuildWarDiplomacyPanel renders tabs, handles buttons, escapes XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const clock = makeClock(1_000);
  const rt = createGuildWarDiplomacyRuntime({
    ownGuildTag: 'REB',
    ownGuildName: 'Rebel<script>x</script>',
    clock: clock.now,
  });

  const panel = mountGuildWarDiplomacyPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'guild-war-diplomacy');
  assert.equal(container.children.length, 1);

  // Declare war via UI input & button.
  const warInput = panel.el.findByClass('pgwd-war-tag-input');
  const declareBtn = panel.el.findByClass('pgwd-declare-war-btn');
  warInput.value = 'IMP';
  declareBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().wars[0].state, DIPLOMACY_STATES.WAR_PENDING);

  // Self-accepting an outgoing war declaration via row button is rejected.
  const acceptWarBtn = panel.el.findByClass('pgwd-btn-accept-war');
  assert.ok(acceptWarBtn);
  acceptWarBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().wars[0].state, DIPLOMACY_STATES.WAR_PENDING);

  // Authoritative server acceptance transitions to atWar.
  rt.applyMessage({ type: 'GuildWarAccepted', guildTag: 'IMP' });
  assert.equal(rt.getSnapshot().wars[0].state, DIPLOMACY_STATES.AT_WAR);

  // Offer peace via row button; self-accepting outgoing offer is rejected until authoritative acceptance.
  clock.advance(5_000);
  rt.tick();
  assert.match(panel.el.collectText(), /Duration: 5s/);
  panel.el.findByClass('pgwd-btn-offer-peace').dispatchEvent('click');
  assert.equal(rt.getSnapshot().wars[0].state, DIPLOMACY_STATES.PEACE_OFFERED);
  panel.el.findByClass('pgwd-btn-accept-peace').dispatchEvent('click');
  assert.equal(rt.getSnapshot().wars[0].state, DIPLOMACY_STATES.PEACE_OFFERED);
  rt.applyMessage({ type: 'GuildPeaceAccepted', guildTag: 'IMP' });
  assert.equal(rt.getSnapshot().diplomacy[0].state, DIPLOMACY_STATES.NEUTRAL);

  // Switch to Alliances tab and form/break alliance.
  panel.el.findByClass('pgwd-tab-alliances').dispatchEvent('click');
  const allyInput = panel.el.findByClass('pgwd-alliance-tag-input');
  allyInput.value = 'SOL';
  panel.el.findByClass('pgwd-add-alliance-btn').dispatchEvent('click');
  assert.equal(rt.getSnapshot().alliances[0].tag, 'SOL');
  panel.el.findByClass('pgwd-btn-break-alliance').dispatchEvent('click');
  assert.equal(rt.getSnapshot().alliances.length, 0);

  // Record XSS kill and verify safe textContent rendering in Killboard tab.
  rt.declareWar('IMP');
  rt.applyMessage({ type: 'GuildWarAccepted', guildTag: 'IMP' });
  rt.recordKill('IMP', 'Killer<script>alert(1)</script>', 'Victim<img onerror=alert(2)>');
  panel.el.findByClass('pgwd-tab-killboard').dispatchEvent('click');
  const kbText = panel.el.collectText();
  assert.match(kbText, /Killer<script>alert\(1\)<\/script>/);
  assert.match(kbText, /Victim<img onerror=alert\(2\)>/);

  // Destroy detaches element, cleans listeners, and ignores subsequent update/destroy.
  panel.destroy();
  panel.destroy(); // idempotent
  assert.equal(container.children.length, 0);
  const textBefore = panel.el.collectText();
  panel.update(rt.getSnapshot());
  assert.equal(panel.el.collectText(), textBefore);
});

test('static checks enforce zero unsafe DOM sinks, zero node:* imports, and zero Buffer usage', () => {
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-guild-war-diplomacy.js'), 'utf8');
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-guild-war-diplomacy.js'), 'utf8');

  const uiForbidden = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bimport\s+.*\s+from\s+['"]/,
    /\bfetch\s*\(/,
    /\bBuffer\b/,
    /['"]node:/,
  ];
  for (const re of uiForbidden) {
    assert.equal(re.test(uiSrc), false, `Forbidden pattern in public/parity-guild-war-diplomacy.js: ${re}`);
  }

  const libForbidden = [/['"]node:/, /\bBuffer\b/, /\brequire\s*\(/, /\bprocess\./];
  for (const re of libForbidden) {
    assert.equal(re.test(libSrc), false, `Forbidden pattern in lib/parity/live-guild-war-diplomacy.js: ${re}`);
  }
});
