import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { opcode } from '../lib/login.js';
import {
  ENVIRONMENT_MESSAGE_NAMES,
  ENVIRONMENT_OPCODES,
  encodeServerNowEpochTime,
  encodeServerTimeMessage,
  encodeServerWeatherMessage,
  parseEnvironmentMessage,
  parseServerNowEpochTime,
  parseServerTimeMessage,
  parseServerWeatherMessage,
} from '../lib/parity/environment-messages.js';
import { encodeGodClientSaveBuildoutArea } from '../lib/parity/tutorial-holocron-messages.js';
import {
  DEFAULT_MOONS,
  DEFAULT_WEATHER_PROFILES,
  WORLD_CLOCK_ENVIRONMENT_MESSAGES,
  WORLD_CLOCK_ENVIRONMENT_OPCODES,
  createWorldClockRegionsRuntime,
  encodeWorldClockPacket,
} from '../lib/parity/live-world-clock-regions.js';
import { mountWorldClockRegionsPanel } from '../public/parity-world-clock-regions.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

// ---------------------------------------------------------------------------
// Wire builders matching galaxy-messages.js (pure Uint8Array + DataView)
// ---------------------------------------------------------------------------
function encU16(v) {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, v, true);
  return out;
}

function encU32(v) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, v >>> 0, true);
  return out;
}

function encI32(v) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setInt32(0, v, true);
  return out;
}

function encF32(v) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setFloat32(0, v, true);
  return out;
}

function encAscii(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) bytes[i] = str.charCodeAt(i) & 0xff;
  return concatBytes([encU16(bytes.length), bytes]);
}

function encWide(str) {
  const out = new Uint8Array(str.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < str.length; i += 1) {
    view.setUint16(i * 2, str.charCodeAt(i), true);
  }
  return concatBytes([encU32(str.length), out]);
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function buildRegionCirclePacket({
  name,
  planet = 'tatooine',
  worldX = 0,
  worldZ = 0,
  pvp = 0,
  buildable = 1,
  spawnable = 1,
  mission = 0,
  municipal = 0,
  geographical = 0,
  minDifficulty = 1,
  maxDifficulty = 5,
  radius = 100,
}) {
  return concatBytes([
    encU16(14),
    encU32(opcode('MessageRegionListCircleResponse')),
    encWide(name),
    encAscii(planet),
    encF32(worldX),
    encF32(worldZ),
    encI32(pvp),
    encI32(buildable),
    encI32(spawnable),
    encI32(mission),
    encI32(municipal),
    encI32(geographical),
    encI32(minDifficulty),
    encI32(maxDifficulty),
    encF32(radius),
  ]);
}

function buildRegionRectPacket({
  name,
  planet = 'tatooine',
  worldX = 0,
  worldZ = 0,
  pvp = 0,
  buildable = 1,
  spawnable = 1,
  mission = 0,
  municipal = 0,
  geographical = 0,
  minDifficulty = 1,
  maxDifficulty = 5,
  radius = 0,
  urWorldX = 100,
  urWorldZ = 100,
}) {
  return concatBytes([
    encU16(16),
    encU32(opcode('MessageRegionListRectResponse')),
    encWide(name),
    encAscii(planet),
    encF32(worldX),
    encF32(worldZ),
    encI32(pvp),
    encI32(buildable),
    encI32(spawnable),
    encI32(mission),
    encI32(municipal),
    encI32(geographical),
    encI32(minDifficulty),
    encI32(maxDifficulty),
    encF32(radius),
    encF32(urWorldX),
    encF32(urWorldZ),
  ]);
}

// ---------------------------------------------------------------------------
// Minimal pure-JS mock DOM
// ---------------------------------------------------------------------------
function createMockElement(tagName, ownerDocument) {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  let text = '';

  const node = {
    tagName: tagName.toUpperCase(),
    ownerDocument,
    parentNode: null,
    className: '',
    hidden: false,
    dataset: {},
    style: {},
    type: '',
    name: '',
    value: '',
    step: '',
    get children() {
      return children;
    },
    get firstChild() {
      return children[0] ?? null;
    },
    get textContent() {
      if (children.length === 0) return text;
      return text + children.map((c) => c.textContent).join('');
    },
    set textContent(v) {
      children.length = 0;
      text = String(v ?? '');
    },
    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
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
    setAttribute(name, val) {
      attrs.set(name, String(val));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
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
    dispatchEvent(type, extra = {}) {
      const list = listeners.get(type);
      if (!list) return;
      const evt = { type, target: node, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
      for (const fn of [...list]) fn(evt);
      return evt;
    },
    listenerCount(type) {
      if (type) return listeners.get(type)?.length ?? 0;
      let total = 0;
      for (const list of listeners.values()) total += list.length;
      return total;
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

function collectNodes(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children) collectNodes(child, predicate, out);
  return out;
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

// ---------------------------------------------------------------------------
// 1. Static hygiene & zero-Node-dep / zero-unsafe-sink checks
// ---------------------------------------------------------------------------
test('static checks: zero node:* imports, zero Buffer, zero host paths, zero unsafe DOM sinks, all 9 env exports wired', () => {
  const runtimeSrc = readFileSync(
    join(REPO_ROOT, 'lib/parity/live-world-clock-regions.js'),
    'utf8',
  );
  const uiSrc = readFileSync(
    join(REPO_ROOT, 'public/parity-world-clock-regions.js'),
    'utf8',
  );
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  for (const [label, src] of [
    ['lib/parity/live-world-clock-regions.js', runtimeSrc],
    ['public/parity-world-clock-regions.js', uiSrc],
  ]) {
    assert.equal(/['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(/\bDate\.now\s*\(/.test(src), false, `${label} must not call Date.now()`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${label} must not call Math.random()`);
    assert.equal(hostPathRe.test(src), false, `${label} must not contain host paths`);
  }

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(sink), false, `UI panel contains unsafe sink: ${sink}`);
  }

  // Verify ALL 9 exports from environment-messages.js are wired into live-world-clock-regions.js.
  const requiredEnvExports = [
    'ENVIRONMENT_MESSAGE_NAMES',
    'ENVIRONMENT_OPCODES',
    'parseServerTimeMessage',
    'encodeServerTimeMessage',
    'parseServerWeatherMessage',
    'encodeServerWeatherMessage',
    'parseServerNowEpochTime',
    'encodeServerNowEpochTime',
    'parseEnvironmentMessage',
  ];
  for (const sym of requiredEnvExports) {
    assert.match(runtimeSrc, new RegExp(`\\b${sym}\\b`), `missing wired env export: ${sym}`);
  }

  assert.deepEqual(WORLD_CLOCK_ENVIRONMENT_MESSAGES, ENVIRONMENT_MESSAGE_NAMES);
  assert.deepEqual(WORLD_CLOCK_ENVIRONMENT_OPCODES, ENVIRONMENT_OPCODES);
});

// ---------------------------------------------------------------------------
// 2. All 9 environment-messages.js exports round-trip via runtime
// ---------------------------------------------------------------------------
test('all 9 environment-messages.js exports round-trip through runtime and encodeWorldClockPacket', () => {
  const rt = createWorldClockRegionsRuntime({
    planet: 'naboo',
    dayCycleSeconds: 3600,
    initialNowMs: 1_000_000,
  });

  // ServerTimeMessage (int64 string -> exact preserved + game-time noon at 1800s)
  const timePkt = encodeWorldClockPacket({ type: 'ServerTimeMessage', timeSeconds: '1800' });
  assert.ok(timePkt instanceof Uint8Array);
  assert.deepEqual(parseServerTimeMessage(timePkt), {
    type: 'ServerTimeMessage',
    timeSeconds: '1800',
  });
  assert.deepEqual(parseEnvironmentMessage(timePkt), {
    type: 'ServerTimeMessage',
    timeSeconds: '1800',
  });
  const timeRes = rt.applyPacket(timePkt);
  assert.equal(timeRes.ok, true);
  assert.equal(timeRes.type, 'ServerTimeMessage');

  // ServerNowEpochTime (signed int32 incl. negative sanity via direct codec check)
  const negEpochPkt = encodeServerNowEpochTime(-42);
  assert.equal(parseServerNowEpochTime(negEpochPkt).epoch, -42);

  const epochPkt = encodeWorldClockPacket({ type: 'ServerNowEpochTime', epoch: 1734809600 });
  assert.ok(epochPkt instanceof Uint8Array);
  assert.deepEqual(parseServerNowEpochTime(epochPkt), {
    type: 'ServerNowEpochTime',
    epoch: 1734809600,
  });
  const epochRes = rt.applyPacket(epochPkt);
  assert.equal(epochRes.ok, true);
  assert.equal(epochRes.type, 'ServerNowEpochTime');

  // ServerWeatherMessage
  const weatherPkt = encodeWorldClockPacket({
    type: 'ServerWeatherMessage',
    index: 2,
    windVelocity: { x: 3.0, y: 0.0, z: 4.0 },
  });
  assert.ok(weatherPkt instanceof Uint8Array);
  assert.deepEqual(parseServerWeatherMessage(weatherPkt), {
    type: 'ServerWeatherMessage',
    index: 2,
    windVelocity: { x: 3, y: 0, z: 4 },
  });
  const weatherRes = rt.applyPacket(weatherPkt);
  assert.equal(weatherRes.ok, true);
  assert.equal(weatherRes.type, 'ServerWeatherMessage');

  const snap = rt.getSnapshot();
  assert.equal(snap.planet, 'naboo');
  assert.equal(snap.clock.serverTimeSeconds, '1800');
  assert.equal(snap.clock.formattedTime, '12:00');
  assert.equal(snap.clock.phase, 'noon');
  assert.equal(snap.clock.isDay, true);
  assert.equal(snap.clock.epochSeconds, 1734809600);
  assert.ok(snap.sky.solar.elevation > 1.5);
  assert.equal(snap.weather.index, 2);
  assert.equal(snap.weather.label, DEFAULT_WEATHER_PROFILES[2].label);
  assert.equal(snap.weather.windSpeed, 5);
  assert.equal(snap.stats.packetsApplied, 3);
  assertDeepFrozen(snap);

  // Confirm raw encodeServerTimeMessage / encodeServerWeatherMessage also accepted
  const rawTime = encodeServerTimeMessage(0);
  assert.equal(rt.applyPacket(rawTime).ok, true);
  const rawWeather = encodeServerWeatherMessage({ index: 3, windVelocity: { x: -1, y: 0, z: 0 } });
  assert.equal(rt.applyPacket(rawWeather).ok, true);
  assert.equal(rt.getWeather().index, 3);
  assert.equal(encodeWorldClockPacket({ type: 'Unknown' }), null);
});

// ---------------------------------------------------------------------------
// 3. Deterministic clock progression, solar phases, moons, lock, render profile
// ---------------------------------------------------------------------------
test('deterministic tick(nowMs), solar phases, moons, wind interpolation, lockedRatio, and renderProfile', () => {
  const rt = createWorldClockRegionsRuntime({
    planet: 'corellia',
    dayCycleSeconds: 1000,
    windTransitionSeconds: 10,
    renderProfile: 'hd',
    renderOverrides: { shadowCascadeCount: 4 },
    initialNowMs: 0,
  });

  // Start at midnight
  rt.applyMessage({ type: 'ServerTimeMessage', timeSeconds: 0 });
  assert.equal(rt.getSkyState().phase, 'night');
  assert.equal(rt.getSkyState().isNight, true);
  assert.equal(rt.getSkyState().moons.length, DEFAULT_MOONS.length);
  assert.equal(rt.getSkyState().renderSettings.mode, 'hd');
  assert.equal(rt.getSkyState().renderSettings.shadowCascadeCount, 4);

  // Non-mutating getSnapshot(nowMs) projection
  const projected = rt.getSnapshot(500_000);
  assert.equal(projected.clock.phase, 'noon');
  assert.equal(rt.getSkyState().phase, 'night');

  // Dawn (220s -> ratio 0.22)
  const dawn = rt.tick(220_000);
  assert.equal(dawn.clock.phase, 'dawn');

  // Monotonic guard: backwards timestamp does not rewind
  const rewound = rt.tick(100_000);
  assert.equal(rewound.clock.timeSeconds, 220);

  // Noon (500s -> ratio 0.50)
  const moonBefore = rt.getSkyState().moons[0].orbitRatio;
  const noon = rt.tick(500_000);
  assert.equal(noon.clock.phase, 'noon');
  assert.ok(Math.abs(noon.sky.solar.intensity - 1) < 1e-6);
  const moonAfter = rt.getSkyState().moons[0].orbitRatio;
  assert.notEqual(moonBefore, moonAfter);

  // Dusk (750s -> ratio 0.75)
  assert.equal(rt.tick(750_000).clock.phase, 'dusk');

  // Wind transition interpolation (0 -> [10, 0, 0] over 10s)
  rt.applyMessage({ type: 'ServerWeatherMessage', index: 1, wind: [10, 0, 0] });
  assert.equal(rt.getWeather().wind.x, 0);
  rt.tick(755_000);
  assert.ok(Math.abs(rt.getWeather().wind.x - 5) < 1e-6);
  assert.ok(Math.abs(rt.getWeather().transitionProgress - 0.5) < 1e-6);
  rt.tick(760_000);
  assert.equal(rt.getWeather().wind.x, 10);
  assert.equal(rt.getWeather().transitionProgress, 1);

  // Locked clock ignores elapsed time for solar ratio
  const lockedRt = createWorldClockRegionsRuntime({
    dayCycleSeconds: 1000,
    lockedRatio: 0.5,
    initialNowMs: 0,
  });
  lockedRt.applyMessage({ type: 'ServerTimeMessage', timeSeconds: 0 });
  assert.equal(lockedRt.getSkyState().phase, 'noon');
  assert.equal(lockedRt.getSnapshot().clock.locked, true);
  assert.equal(lockedRt.tick(900_000).sky.phase, 'noon');
  assert.equal(lockedRt.getSkyState().renderSettings.mode, 'historical');
  assert.equal(lockedRt.getSkyState().renderSettings.useColorRampOnly, true);
});

// ---------------------------------------------------------------------------
// 4. Region list circle/rect codecs + ExclusionIndex hit-testing + caps
// ---------------------------------------------------------------------------
test('circle and rect region wire packets integrate with ExclusionIndex and enforce maxRegions cap', () => {
  const rt = createWorldClockRegionsRuntime({
    planet: 'tatooine',
    maxRegions: 2,
  });

  const circlePkt = buildRegionCirclePacket({
    name: 'Mos Eisley',
    planet: 'tatooine',
    worldX: 3500,
    worldZ: -4800,
    radius: 300,
    pvp: 0,
    buildable: 0, // triggers ExclusionIndex 'exclude'
    spawnable: 0,
    municipal: 1,
    minDifficulty: 1,
    maxDifficulty: 10,
  });
  assert.equal(rt.applyPacket(circlePkt).ok, true);

  const rectPkt = buildRegionRectPacket({
    name: 'Beggar Canyon',
    planet: 'tatooine',
    worldX: 100,
    worldZ: 200,
    urWorldX: -100, // intentionally reversed corners
    urWorldZ: -200,
    pvp: 1,
    buildable: 1,
    spawnable: 1,
  });
  assert.equal(rt.applyPacket(rectPkt).ok, true);

  assert.equal(rt.listRegions().length, 2);

  // Inside no-build circle
  const hitCity = rt.queryPoint(3550, -4750);
  assert.equal(hitCity.valid, true);
  assert.equal(hitCity.exclusion.excluded, true);
  assert.deepEqual(hitCity.regions.map((r) => r.name), ['Mos Eisley']);

  // Outside circle
  const missCity = rt.queryPoint(4000, -4800);
  assert.equal(missCity.regions.length, 0);
  assert.equal(missCity.exclusion.excluded, false);

  // Inside reversed-corner rect
  const hitRect = rt.queryPoint(0, 0);
  assert.equal(hitRect.exclusion.excluded, false);
  assert.deepEqual(hitRect.regions.map((r) => r.name), ['Beggar Canyon']);

  // Eviction when exceeding maxRegions=2 evicts oldest ('Mos Eisley') from ExclusionIndex too
  const thirdPkt = buildRegionCirclePacket({
    name: 'Anchorhead',
    planet: 'tatooine',
    worldX: 50,
    worldZ: -5350,
    radius: 200,
    buildable: 0,
  });
  assert.equal(rt.applyPacket(thirdPkt).ok, true);
  assert.equal(rt.listRegions().length, 2);
  assert.equal(rt.queryPoint(3550, -4750).regions.length, 0);
  assert.equal(rt.queryPoint(3550, -4750).exclusion.excluded, false);
  assert.deepEqual(rt.queryPoint(50, -5350).regions.map((r) => r.name), ['Anchorhead']);
});

// ---------------------------------------------------------------------------
// 5. GodClientSaveBuildoutArea wire packet + WorldSpatialIndex integration
// ---------------------------------------------------------------------------
test('GodClientSaveBuildoutArea wire packet integrates with WorldSpatialIndex and enforces caps', () => {
  const rt = createWorldClockRegionsRuntime({
    planet: 'tatooine',
    maxBuildoutAreas: 2,
    maxBuildoutRowsPerArea: 2,
    queryRadius: 100,
  });

  const buildoutPkt = encodeGodClientSaveBuildoutArea({
    scene: 'tatooine',
    area: 'cantina_square',
    serverRows: [
      {
        id: 1,
        container: 0,
        serverTemplateCrc: 101,
        cellIndex: 0,
        position: { x: 100, y: 10, z: 200 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        scripts: 'npc.script',
        objvars: '',
      },
    ],
    clientRows: [
      {
        id: 11,
        container: 0,
        type: 1,
        sharedTemplateCrc: 201,
        cellIndex: 0,
        position: { x: 120, y: 10, z: 210 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        radius: 25,
        portalLayoutCrc: 0,
      },
      {
        id: 12,
        container: 0,
        type: 1,
        sharedTemplateCrc: 202,
        cellIndex: 0,
        position: { x: 150, y: 10, z: 240 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        radius: 10,
        portalLayoutCrc: 0,
      },
      // Third row should be capped by maxBuildoutRowsPerArea=2
      {
        id: 13,
        container: 0,
        type: 1,
        sharedTemplateCrc: 203,
        cellIndex: 0,
        position: { x: 900, y: 10, z: 900 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        radius: 5,
        portalLayoutCrc: 0,
      },
    ],
  });

  const res = rt.applyPacket(buildoutPkt);
  assert.equal(res.ok, true);
  assert.equal(res.type, 'GodClientSaveBuildoutArea');

  const hit = rt.queryPoint(125, 215);
  assert.equal(hit.buildoutAreas.length, 1);
  assert.equal(hit.buildoutAreas[0].area, 'cantina_square');
  assert.equal(hit.buildoutAreas[0].clientRowCount, 2);
  assert.equal(hit.buildoutAreas[0].truncatedClientRows, true);
  assert.equal(hit.nearbyBuildoutNodes.length, 2);
  assert.equal(rt.getSnapshot().stats.buildoutNodeCount, 2);

  // Updating the same area cleans up previous nodes rather than leaking them
  rt.applyMessage({
    type: 'GodClientSaveBuildoutArea',
    scene: 'tatooine',
    area: 'cantina_square',
    serverRows: [],
    clientRows: [
      { id: 99, position: { x: 500, y: 0, z: 500 }, radius: 20 },
    ],
  });
  assert.equal(rt.getSnapshot().stats.buildoutNodeCount, 1);
  assert.equal(rt.queryPoint(125, 215).buildoutAreas.length, 0);
  assert.equal(rt.queryPoint(505, 505).buildoutAreas.length, 1);
});

// ---------------------------------------------------------------------------
// 6. Security guards, immutability, subscribe & reset
// ---------------------------------------------------------------------------
test('rejects prototype keys, non-finite inputs, invalid packets, and supports subscribe/reset', () => {
  const rt = createWorldClockRegionsRuntime({ planet: 'lok', initialNowMs: 1000 });
  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap));

  // Prototype-key injection rejected
  const protoMsg = Object.create(null);
  protoMsg.type = 'ServerTimeMessage';
  protoMsg.timeSeconds = 123;
  Object.defineProperty(protoMsg, '__proto__', { value: { polluted: true }, enumerable: false });
  assert.equal(rt.applyMessage(protoMsg).ok, false);
  assert.equal(({}).polluted, undefined);

  // Non-finite coords / invalid packets
  assert.equal(rt.applyPacket('not-bytes').ok, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  const unknown = concatBytes([encU16(1), encU32(opcode('NotAnEnvMessage'))]);
  assert.equal(rt.applyPacket(unknown).ok, false);
  assert.equal(rt.queryPoint(NaN, 0).valid, false);
  assert.equal(rt.queryPoint(0, Infinity).valid, false);
  assert.equal(
    rt.applyMessage({
      type: 'MessageRegionListCircleResponse',
      name: 'Bad',
      worldX: 0,
      worldZ: 0,
      radius: -5,
    }).ok,
    false,
  );

  // Deep-freeze checks
  assertDeepFrozen(rt.getWeather());
  assertDeepFrozen(rt.getSkyState());
  assertDeepFrozen(rt.listRegions());
  assertDeepFrozen(rt.getSnapshot());

  // Reset clears state & notifies
  rt.applyMessage({ type: 'ServerTimeMessage', timeSeconds: 900 });
  rt.applyMessage({
    type: 'MessageRegionListCircleResponse',
    name: 'Nym',
    planet: 'lok',
    worldX: 0,
    worldZ: 0,
    radius: 50,
    buildable: 0,
  });
  const countBeforeReset = events.length;
  const resetSnap = rt.reset();
  assert.equal(events.length, countBeforeReset + 1);
  assert.equal(resetSnap.regions.length, 0);
  assert.equal(resetSnap.buildoutAreas.length, 0);
  assert.equal(resetSnap.stats.packetsApplied, 0);
  assert.equal(resetSnap.stats.messagesApplied, 0);

  // Unsubscribe is idempotent
  unsub();
  unsub();
  const countAfterUnsub = events.length;
  rt.applyMessage({ type: 'ServerTimeMessage', timeSeconds: 50 });
  assert.equal(events.length, countAfterUnsub);
});

// ---------------------------------------------------------------------------
// 7. Mock-DOM UI mount, tabs, sun gauge, point query, XSS safety, idempotent destroy
// ---------------------------------------------------------------------------
test('UI panel mounts, switches tabs, runs point queries, renders XSS safely, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = createMockElement('div', doc);
  const rt = createWorldClockRegionsRuntime({
    planet: '<img src=x onerror=alert(1)>',
    dayCycleSeconds: 1000,
    weatherProfiles: {
      1: { label: '<script>evil()</script>', cloud: 0.5, rain: 0.2, fog: 0.3 },
    },
    initialNowMs: 0,
  });

  rt.applyMessage({ type: 'ServerTimeMessage', timeSeconds: 500 });
  rt.applyMessage({ type: 'ServerWeatherMessage', index: 1, wind: [2, 0, 2] });
  rt.applyMessage({
    type: 'MessageRegionListCircleResponse',
    name: '<b>SafeRegion</b>',
    planet: 'tatooine',
    worldX: 10,
    worldZ: 20,
    radius: 50,
    buildable: 0,
  });
  rt.applyMessage({
    type: 'GodClientSaveBuildoutArea',
    scene: 'tatooine',
    area: '<svg onload=1>',
    serverRows: [],
    clientRows: [{ id: 1, position: { x: 10, y: 0, z: 20 }, radius: 15 }],
  });

  const panel = mountWorldClockRegionsPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'world-clock-regions');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'world-clock-regions');
  assert.equal(container.children.length, 1);

  // Tab buttons & panels
  const tabBtns = collectNodes(panel.el, (n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), [
    'World Clock & Sky',
    'Weather',
    'Regions & Buildouts',
  ]);
  const [clockTab, weatherTab, regionsTab] = tabBtns;
  const tabPanels = collectNodes(panel.el, (n) => n.getAttribute('role') === 'tabpanel');
  assert.equal(tabPanels[0].hidden, false);
  assert.equal(tabPanels[1].hidden, true);
  assert.equal(tabPanels[2].hidden, true);

  // Sun phase gauge positioned at 50% (noon)
  const sunMarker = collectNodes(panel.el, (n) => n.getAttribute('data-sun-marker') === 'true')[0];
  assert.equal(sunMarker.style.left, '50%');

  // Switch to Weather tab
  weatherTab.dispatchEvent('click');
  assert.equal(tabPanels[0].hidden, true);
  assert.equal(tabPanels[1].hidden, false);
  assert.ok(tabPanels[1].textContent.includes('<script>evil()</script>'));

  // Switch to Regions & Buildouts tab and run point query
  regionsTab.dispatchEvent('click');
  assert.equal(tabPanels[2].hidden, false);
  const inputX = collectNodes(panel.el, (n) => n.name === 'queryX')[0];
  const inputZ = collectNodes(panel.el, (n) => n.name === 'queryZ')[0];
  const queryBtn = collectNodes(panel.el, (n) => n.getAttribute('data-action') === 'query-point')[0];
  const queryOut = collectNodes(panel.el, (n) => n.getAttribute('data-query-result') === 'true')[0];

  inputX.value = '15';
  inputZ.value = '25';
  queryBtn.dispatchEvent('click');
  assert.ok(queryOut.textContent.includes('<b>SafeRegion</b>'));
  assert.ok(queryOut.textContent.includes('Excluded: yes'));
  assert.ok(queryOut.textContent.includes('<svg onload=1>'));

  // XSS payloads remain plain text; no script/img/svg/b elements were created
  const dangerousTags = collectNodes(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'B'].includes(n.tagName));
  assert.equal(dangerousTags.length, 0);

  // Switch back to clock tab & test external update(snapshot)
  clockTab.dispatchEvent('click');
  const nightSnap = rt.tick(900_000);
  panel.update(nightSnap);
  assert.equal(sunMarker.style.left, '40%');

  // Idempotent destroy removes listeners & detaches from container
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(clockTab.listenerCount(), 0);
  assert.equal(queryBtn.listenerCount(), 0);

  // Post-destroy update is safe no-op
  const prevText = queryOut.textContent;
  panel.update(rt.getSnapshot());
  assert.equal(queryOut.textContent, prevText);
});
