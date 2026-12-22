import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { encodeSceneDestroyObject } from '../lib/parity/core-world-messages.js';
import {
  BOUNTY_TRACKING_LIMITS,
  PROBE_SPECS,
  PROBE_TYPES,
  computeTargetBearing,
  createBountyHunterTrackingRuntime,
} from '../lib/parity/live-bounty-hunter-tracking.js';
import { mountBountyHunterTrackingPanel } from '../public/parity-bounty-hunter-tracking.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class WireWriter {
  parts = [];
  u8(v) { this.parts.push(Buffer.from([v & 0xff])); return this; }
  bool(v) { return this.u8(v ? 1 : 0); }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v >>> 0); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); this.parts.push(b); return this; }
  f32(v) { const b = Buffer.alloc(4); b.writeFloatLE(v); this.parts.push(b); return this; }
  id(v) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); this.parts.push(b); return this; }
  text(s = '') {
    const raw = Buffer.from(s, 'utf8');
    this.u16(raw.length);
    this.parts.push(raw);
    return this;
  }
  wide(s = '') {
    const raw = Buffer.from(s, 'utf16le');
    this.u32(s.length);
    this.parts.push(raw);
    return this;
  }
  vec3(x, y, z) { return this.f32(x).f32(y).f32(z); }
  stringId(table = '', index = 0, key = '') {
    return this.text(table).u32(index).text(key);
  }
  location(coords, cell = '0', sceneIdCrc = 0) {
    return this.vec3(coords.x, coords.y, coords.z).id(cell).u32(sceneIdCrc >>> 0);
  }
  waypoint({ appearanceNameCrc = 1, location = { x: 0, y: 0, z: 0 }, cell = '0', sceneIdCrc = 0, name = '', networkId = '0', color = 2, active = true }) {
    return this.u32(appearanceNameCrc)
      .location(location, cell, sceneIdCrc)
      .wide(name)
      .id(networkId)
      .u8(color)
      .bool(active);
  }
  build() { return Buffer.concat(this.parts); }
}

function makeMisoBaselinePacket(targetId, {
  difficulty = 45,
  reward = 25000,
  targetName = 'Vex Korr',
  missionCreator = 'Bounty Terminal',
  title = { table: 'mission/mission_bounty_informant', index: 0, key: 'm1t' },
  description = { table: 'mission/mission_bounty_informant', index: 0, key: 'm1d' },
  status = 0,
  missionType = opcode('bounty'),
  scenePlanet = 'tatooine',
  waypointCoords = { x: 3500, y: 5, z: -4800 },
  waypointId = '9001',
} = {}) {
  const sceneCrc = opcode(scenePlanet);
  const payload = new WireWriter()
    .u16(17)
    .f32(0) // complexity
    .stringId('mission_n', 0, 'name') // nameStringId
    .wide('Bounty Contract') // objectName
    .i32(1) // volume
    .i32(0) // count
    .i32(difficulty)
    .location(waypointCoords, '0', sceneCrc) // endLocation
    .wide(missionCreator)
    .i32(reward)
    .location({ x: 0, y: 0, z: 0 }, '0', sceneCrc) // startLocation
    .u32(12345) // targetAppearanceCrc
    .stringId(description.table, description.index, description.key)
    .stringId(title.table, title.index, title.key)
    .i32(status)
    .u32(missionType)
    .text(targetName)
    .waypoint({
      location: waypointCoords,
      sceneIdCrc: sceneCrc,
      name: targetName,
      networkId: waypointId,
      color: 2,
      active: true,
    })
    .build();

  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('BaselinesMessage'), 2);
  header.writeBigInt64LE(BigInt(targetId), 6);
  header.write(OBJECT_TAGS.MISO, 14, 4, 'ascii');
  header.writeUInt8(BASELINE_PACKAGE_IDS.SHARED, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function makeWaypBaselinePacket(targetId, {
  name = 'Vex Korr',
  location = { x: 1000, y: 10, z: -2000 },
  active = true,
  cell = '0',
  planetName = 'naboo',
  regionName = 'Theed',
  visible = true,
  color = 'orange',
} = {}) {
  const payload = new WireWriter()
    .u16(12)
    .f32(0)
    .stringId('ui', 0, 'waypoint')
    .wide(name)
    .i32(1)
    .i32(0)
    .vec3(location.x, location.y, location.z)
    .bool(active)
    .id(cell)
    .text(planetName)
    .wide(regionName)
    .bool(visible)
    .text(color)
    .build();

  const header = Buffer.alloc(23);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('BaselinesMessage'), 2);
  header.writeBigInt64LE(BigInt(targetId), 6);
  header.write(OBJECT_TAGS.WAYP, 14, 4, 'ascii');
  header.writeUInt8(BASELINE_PACKAGE_IDS.SHARED, 18);
  header.writeUInt32LE(payload.length, 19);
  return Buffer.concat([header, payload]);
}

function makePopulateMissionBrowserPacket(missionIds = []) {
  const w = new WireWriter()
    .u16(2)
    .u32(opcode('PopulateMissionBrowserMessage'))
    .i32(missionIds.length);
  for (const id of missionIds) w.id(id);
  return w.build();
}

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.className = '';
    this.type = '';
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this._listeners = new Map();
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
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  addEventListener(event, handler) {
    let list = this._listeners.get(event);
    if (!list) {
      list = [];
      this._listeners.set(event, list);
    }
    list.push(handler);
  }
  removeEventListener(event, handler) {
    const list = this._listeners.get(event);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }
  listenerCount(event) {
    return this._listeners.get(event)?.length ?? 0;
  }
  dispatchEvent(event) {
    const list = this._listeners.get(event);
    if (!list) return;
    for (const fn of [...list]) fn({ type: event, target: this });
  }
  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }
  findOne(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }
}

function createMockDocument() {
  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

test('initial snapshot is deep-frozen and exposes SWG schema metadata', () => {
  const rt = createBountyHunterTrackingRuntime({ initialNowMs: 1000 });
  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.deepEqual(PROBE_TYPES, ['arakyd', 'seeker']);
  assert.equal(PROBE_SPECS.arakyd.scope, 'planet');
  assert.equal(PROBE_SPECS.seeker.scope, 'local');
  assert.equal(snap.nowMs, 1000);
  assert.equal(snap.counts.bounties, 0);
  assert.equal(snap.counts.pingHistory, 0);
  assert.equal(snap.schemas.misoTag, OBJECT_TAGS.MISO);
  assert.equal(snap.schemas.waypTag, OBJECT_TAGS.WAYP);
  assert.ok(snap.schemas.misoFields >= 12);
  assert.ok(snap.schemas.waypFields >= 10);
  assert.ok(snap.schemas.galaxyMessages >= 10);
});

test('applyPacket integrates MISO, WAYP, PopulateMissionBrowserMessage, and SceneDestroyObject', () => {
  const rt = createBountyHunterTrackingRuntime({
    initialNowMs: 5000,
    playerPosition: { planet: 'tatooine', x: 3500, y: 5, z: -5000 },
  });

  // Bounty MISO packet
  const bountyRes = rt.applyPacket(makeMisoBaselinePacket('5001', {
    targetName: 'Vex Korr',
    reward: 35000,
    difficulty: 60,
    scenePlanet: 'tatooine',
    waypointCoords: { x: 3500, y: 5, z: -4800 },
    waypointId: '9001',
  }));
  assert.equal(bountyRes.ok, true);
  assert.equal(bountyRes.kind, 'bounty_miso');

  // Non-bounty MISO routes to MissionBrowserModel without polluting bounties
  const nonBountyRes = rt.applyPacket(makeMisoBaselinePacket('5002', {
    targetName: 'Crate',
    missionType: opcode('delivery'),
    reward: 1200,
  }));
  assert.equal(nonBountyRes.ok, true);
  assert.equal(nonBountyRes.kind, 'mission_non_bounty');

  // WAYP updates target location & planet
  const waypRes = rt.applyPacket(makeWaypBaselinePacket('9001', {
    name: 'Vex Korr',
    planetName: 'naboo',
    regionName: 'Theed',
    location: { x: 1000, y: 10, z: -2000 },
  }));
  assert.equal(waypRes.ok, true);
  assert.equal(waypRes.updatedBounties, 1);

  // PopulateMissionBrowserMessage logs terminal hits
  const popRes = rt.applyPacket(makePopulateMissionBrowserPacket(['7001', '7002']));
  assert.equal(popRes.ok, true);
  assert.equal(popRes.count, 2);

  let snap = rt.getSnapshot();
  assert.equal(snap.counts.bounties, 1);
  assert.equal(snap.counts.missionBrowser, 2);
  assert.equal(snap.counts.terminalHits, 2);
  assert.equal(snap.bounties[0].lastKnownPlanet, 'naboo');
  assert.equal(snap.bounties[0].lastKnownRegion, 'Theed');
  assert.equal(snap.bounties[0].bearing.samePlanet, false);

  // SceneDestroyObject clears bounty
  const destroyRes = rt.applyPacket(encodeSceneDestroyObject({ networkId: '5001', hyperspace: false }));
  assert.equal(destroyRes.ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.counts.bounties, 0);
  assert.equal(snap.selectedBountyId, null);
});

test('CM_missionListResponse (code 246) populates bounties and MissionBrowserModel', () => {
  const rt = createBountyHunterTrackingRuntime({ initialNowMs: 0 });
  const res = rt.applyMessage({
    code: 246,
    type: 'CM_missionListResponse',
    bountyTerminal: true,
    entries: [
      {
        missionData: '8101',
        missionType: 'bounty',
        creatorName: 'Informant Daro',
        targetName: 'Rask Ren',
        title: { table: 'mission', index: 0, key: 'bounty_high' },
        difficulty: 80,
        reward: 90000,
        endLocationPlanetName: 'corellia',
        endLocationRegionName: 'Coronet',
      },
      {
        missionData: '8102',
        missionType: 'bounty',
        creatorName: 'Informant Daro',
        targetName: 'Syla Vane',
        title: 'Low Bounty',
        difficulty: 20,
        reward: 15000,
        endLocationPlanetName: 'tatooine',
        endLocationRegionName: 'Anchorhead',
      },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.addedBounties, 2);

  const snap = rt.getSnapshot();
  assert.equal(snap.counts.bounties, 2);
  assert.equal(snap.bounties[0].id, '8101'); // sorted by reward desc
  assert.equal(snap.bounties[0].reward, 90000);
  assert.equal(snap.bounties[1].id, '8102');
  assert.equal(snap.counts.terminalHits, 1);
  assert.equal(snap.terminalHits[0].bountyTerminal, true);
});

test('deterministic probe droid cooldowns, ticks, and independent arakyd/seeker timers', () => {
  let clock = 10_000;
  const rt = createBountyHunterTrackingRuntime({
    now: () => clock,
    arakydCooldownMs: 60_000,
    arakydTravelMs: 15_000,
    seekerCooldownMs: 20_000,
    seekerTravelMs: 5_000,
  });
  rt.applyMessage({ type: 'bounty', id: '101', targetName: 'Nyx', reward: 50000 });

  // Dispatch Arakyd
  const d1 = rt.dispatchProbeDroid('101', 'arakyd');
  assert.equal(d1.ok, true);
  assert.equal(d1.readyAtMs, 70_000);
  assert.equal(d1.etaMs, 25_000);

  // Immediate re-dispatch blocked by cooldown
  const d2 = rt.dispatchProbeDroid('101', 'arakyd');
  assert.equal(d2.ok, false);
  assert.equal(d2.reason, 'cooldown');
  assert.equal(d2.remainingMs, 60_000);

  // Seeker is independent and succeeds
  const s1 = rt.dispatchProbeDroid('101', 'seeker');
  assert.equal(s1.ok, true);
  assert.equal(s1.readyAtMs, 30_000);

  // Advance clock halfway via tick
  clock = 25_000;
  const tickRes = rt.tick(25_000);
  assert.equal(tickRes.ok, true);
  assert.equal(tickRes.updatedProbes, 2);
  assert.equal(tickRes.activeCooldowns.arakyd, 45_000);
  assert.equal(tickRes.activeCooldowns.seeker, 5_000);

  // Non-finite tick rejected
  assert.equal(rt.tick(Number.NaN).ok, false);
  assert.equal(rt.tick(Number.POSITIVE_INFINITY).ok, false);

  // Advance past seeker cooldown
  clock = 30_000;
  const snap = rt.getSnapshot();
  assert.equal(snap.probes.seeker.ready, true);
  assert.equal(snap.probes.seeker.remainingMs, 0);
  assert.equal(snap.probes.arakyd.ready, false);
  assert.equal(snap.probes.arakyd.remainingMs, 40_000);
  assert.ok(snap.probes.arakyd.progress > 0.3 && snap.probes.arakyd.progress < 0.35);
});

test('ping results update location/waypoint, compute SWG bearing, and respect bounded history cap', () => {
  const rt = createBountyHunterTrackingRuntime({
    initialNowMs: 1000,
    maxPingHistory: 3,
    playerPosition: { planet: 'tatooine', x: 0, y: 0, z: 0 },
  });
  rt.applyMessage({ type: 'bounty', id: '201', targetName: 'Kael', reward: 40000 });
  rt.dispatchProbeDroid('201', 'arakyd');

  // Planet sweep hit
  const p1 = rt.recordPingResult('201', {
    probeType: 'arakyd',
    planet: 'tatooine',
    region: 'Mos Eisley Outskirts',
    notes: 'Orbital sweep positive',
  });
  assert.equal(p1.ok, true);
  assert.equal(p1.entry.status, 'planet_found');
  assert.equal(rt.getSnapshot().inFlightProbes.length, 0);

  // Seeker coordinate ping East (+X -> 90 deg)
  const p2 = rt.recordPingResult('201', {
    probeType: 'seeker',
    planet: 'tatooine',
    coordinates: { x: 100, y: 0, z: 0 },
    confidence: 98,
  });
  assert.equal(p2.ok, true);
  assert.equal(p2.entry.status, 'coordinates_updated');
  assert.equal(Math.round(p2.entry.bearing.bearingDeg), 90);
  assert.equal(p2.entry.bearing.cardinal, 'E');
  assert.equal(Math.round(p2.entry.bearing.distance2d), 100);

  // Two more pings to verify cap of 3 (oldest evicted)
  rt.recordPingResult('201', { probeType: 'seeker', status: 'miss', notes: 'ping3' });
  rt.recordPingResult('201', { probeType: 'seeker', status: 'miss', notes: 'ping4' });
  const snap = rt.getSnapshot();
  assert.equal(snap.pingHistory.length, 3);
  assert.deepEqual(
    snap.pingHistory.map((h) => h.seq),
    [4, 3, 2],
  );

  // Direct bearing math checks: N=0, E=90, S=180, W=270
  assert.equal(computeTargetBearing({ planet: 'lok', x: 0, y: 0, z: 0 }, { planet: 'lok', x: 0, y: 0, z: 50 }).cardinal, 'N');
  assert.equal(computeTargetBearing({ planet: 'lok', x: 0, y: 0, z: 0 }, { planet: 'lok', x: 50, y: 0, z: 0 }).cardinal, 'E');
  assert.equal(computeTargetBearing({ planet: 'lok', x: 0, y: 0, z: 0 }, { planet: 'lok', x: 0, y: 0, z: -50 }).cardinal, 'S');
  assert.equal(computeTargetBearing({ planet: 'lok', x: 0, y: 0, z: 0 }, { planet: 'lok', x: -50, y: 0, z: 0 }).cardinal, 'W');
});

test('prototype-key, non-finite, and malformed input guards plus reset()', () => {
  const rt = createBountyHunterTrackingRuntime({ initialNowMs: 0 });
  assert.equal(rt.selectBounty('__proto__').ok, false);
  assert.equal(rt.selectBounty('constructor').ok, false);
  assert.equal(rt.dispatchProbeDroid('prototype', 'arakyd').ok, false);
  assert.equal(rt.dispatchProbeDroid('101', '__proto__').ok, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  assert.equal(rt.applyPacket('not-bytes').ok, false);
  assert.equal(rt.applyMessage(null).ok, false);
  assert.equal(rt.applyMessage({ type: '__proto__' }).ok, false);
  assert.equal(
    rt.applyMessage({ type: 'PlayerPositionUpdate', planet: 'tatooine', x: Number.NaN, y: 0, z: 0 }).ok,
    false,
  );
  assert.equal(rt.applyMessage({ type: 'bounty', id: '301', targetName: 'Guard Test', reward: -999 }).ok, true);
  assert.equal(rt.getSnapshot().bounties[0].reward, 0);

  let notified = 0;
  const unsub = rt.subscribe(() => { notified += 1; });
  rt.reset();
  assert.equal(notified, 1);
  assert.equal(rt.getSnapshot().counts.bounties, 0);
  unsub();
  rt.applyMessage({ type: 'bounty', id: '302', targetName: 'After Unsub' });
  assert.equal(notified, 1);
  assert.ok(BOUNTY_TRACKING_LIMITS.defaultMaxBounties > 0);
});

test('mock-DOM mount, tabs, dispatch gauges, XSS safety, and idempotent destroy', () => {
  let clock = 0;
  const rt = createBountyHunterTrackingRuntime({
    now: () => clock,
    playerPosition: { planet: 'tatooine', x: 0, y: 0, z: 0 },
  });
  const xssName = '<img src=x onerror=alert(1)>';
  const xssNote = '<script>window.pwned=1</script>';
  rt.applyMessage({
    type: 'bounty',
    id: '401',
    targetName: xssName,
    title: 'High Risk <svg onload=1>',
    reward: 42000,
    difficulty: 55,
    planet: 'tatooine',
    region: 'Mos Espa',
  });
  rt.recordPingResult('401', {
    probeType: 'seeker',
    planet: 'tatooine',
    coordinates: { x: 0, y: 0, z: 250 },
    notes: xssNote,
  });

  const doc = createMockDocument();
  const container = doc.createElement('div');
  const panel = mountBountyHunterTrackingPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'bounty-hunter-tracking');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'bounty-hunter-tracking');

  // Verify XSS payloads are rendered strictly as textContent
  const nameEl = panel.el.findOne((n) => n.className === 'parity-bh-bounty-name');
  assert.equal(nameEl.textContent, xssName);
  assert.equal(nameEl.children.length, 0);

  const notesEl = panel.el.findOne((n) => n.className === 'parity-bh-ping-notes');
  assert.equal(notesEl.textContent, xssNote);
  assert.equal(notesEl.children.length, 0);

  // Tab switching
  const bountiesTab = panel.el.findOne((n) => n.dataset?.tabPanel === 'bounties');
  const probesTab = panel.el.findOne((n) => n.dataset?.tabPanel === 'probes');
  const pingsTab = panel.el.findOne((n) => n.dataset?.tabPanel === 'pings');
  assert.equal(bountiesTab.hidden, false);
  assert.equal(probesTab.hidden, true);
  assert.equal(pingsTab.hidden, true);

  panel.el.findOne((n) => n.dataset?.tab === 'probes').dispatchEvent('click');
  assert.equal(probesTab.hidden, false);
  assert.equal(bountiesTab.hidden, true);

  panel.el.findOne((n) => n.dataset?.tab === 'pings').dispatchEvent('click');
  assert.equal(pingsTab.hidden, false);
  assert.equal(probesTab.hidden, true);

  // Dispatch Arakyd button triggers runtime dispatch and updates gauge & disabled state
  const dispatchArakydBtn = panel.el.findOne((n) => n.dataset?.role === 'dispatch-arakyd');
  assert.equal(dispatchArakydBtn.disabled, false);
  dispatchArakydBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().probes.arakyd.ready, false);
  assert.equal(dispatchArakydBtn.disabled, true);
  assert.match(panel.el.findOne((n) => n.dataset?.role === 'gauge-label-arakyd').textContent, /60s/);

  // Advance clock & update reflects Ready again
  clock = 60_000;
  rt.tick(clock);
  assert.equal(dispatchArakydBtn.disabled, false);
  assert.match(panel.el.findOne((n) => n.dataset?.role === 'gauge-label-arakyd').textContent, /Ready/);

  // Clear bounty button
  panel.el.findOne((n) => n.dataset?.tab === 'bounties').dispatchEvent('click');
  panel.el.findOne((n) => n.dataset?.role === 'clear-bounty' && n.dataset?.bountyId === '401').dispatchEvent('click');
  assert.equal(rt.getSnapshot().counts.bounties, 0);

  // Idempotent destroy
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.parentNode, null);
  assert.equal(dispatchArakydBtn.listenerCount('click'), 0);
  panel.update(rt.getSnapshot());
});

test('static audit: zero unsafe sinks in public/ and zero node:* or Buffer deps', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-bounty-hunter-tracking.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-bounty-hunter-tracking.js'), 'utf8');

  for (const [name, src] of [
    ['lib/parity/live-bounty-hunter-tracking.js', runtimeSrc],
    ['public/parity-bounty-hunter-tracking.js', panelSrc],
  ]) {
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    assert.equal(/['"]node:/.test(codeOnly), false, `${name} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(codeOnly), false, `${name} must not reference Buffer`);
    assert.equal(/(?:\/home\/|\/mnt\/|\/Users\/)[A-Za-z0-9_-]+/.test(src), false, `${name} must not contain host paths`);
  }

  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(panelSrc), false, `public/parity-bounty-hunter-tracking.js matched unsafe sink ${re}`);
  }
});
