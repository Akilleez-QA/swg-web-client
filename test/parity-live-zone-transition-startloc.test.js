import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  CM_FLAGS,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  CONTROLLER_WAVE7_CODES,
  encodeStartingLocations,
  encodeStartingLocationSelectionResult,
  encodePlayerTransitioningOut,
  encodePlayerTransitioningIn,
} from '../lib/parity/controller-wave7.js';
import {
  encodeCmdStartScene,
  encodeCmdSceneReady,
} from '../lib/parity/core-world-messages.js';
import {
  ZONE_TRANSITION_FSM_STATES,
  ZONE_TRANSITION_CM_CODES,
  ZONE_TRANSITION_LIMITS,
  createZoneTransitionStartlocRuntime,
} from '../lib/parity/live-zone-transition-startloc.js';
import { mountZoneTransitionStartlocPanel } from '../public/parity-zone-transition-startloc.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function wrapCtrl(code, rawPayload, target = '1001') {
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_CLIENT,
    code,
    target,
    rawPayload,
  });
}

function encodeAscii(str) {
  const bytes = new TextEncoder().encode(str);
  const out = new Uint8Array(2 + bytes.length);
  new DataView(out.buffer).setUint16(0, bytes.length, true);
  out.set(bytes, 2);
  return out;
}

function concatBytes(chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function encodeHeader(memberCount, name) {
  const out = new Uint8Array(6);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, memberCount, true);
  dv.setUint32(2, opcode(name), true);
  return out;
}

function encodeEnterTicketPurchaseModePacket(planetName, travelPointName, instantTravel) {
  return concatBytes([
    encodeHeader(4, 'EnterTicketPurchaseModeMessage'),
    encodeAscii(planetName),
    encodeAscii(travelPointName),
    new Uint8Array([instantTravel ? 1 : 0]),
  ]);
}

function encodePlanetTravelPointListPacket(planetName, entries) {
  const countBytes = new Uint8Array(4);
  new DataView(countBytes.buffer).setUint32(0, entries.length, true);
  const names = [countBytes, ...entries.map((e) => encodeAscii(e.name))];
  const pts = [
    countBytes,
    ...entries.map((e) => {
      const b = new Uint8Array(12);
      const dv = new DataView(b.buffer);
      dv.setFloat32(0, e.x, true);
      dv.setFloat32(4, e.y, true);
      dv.setFloat32(8, e.z, true);
      return b;
    }),
  ];
  const costs = [
    countBytes,
    ...entries.map((e) => {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setInt32(0, e.cost, true);
      return b;
    }),
  ];
  const inter = [
    countBytes,
    ...entries.map((e) => new Uint8Array([e.interplanetary ? 1 : 0])),
  ];
  return concatBytes([
    encodeHeader(6, 'PlanetTravelPointListResponse'),
    encodeAscii(planetName),
    ...names,
    ...pts,
    ...costs,
    ...inter,
  ]);
}

function createMockDom() {
  class MockNode {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.children = [];
      this.parentNode = null;
      this.dataset = {};
      this.attributes = new Map();
      this.style = {};
      this.listeners = new Map();
      this.disabled = false;
      this.hidden = false;
      this.type = '';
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

    replaceChildren() {
      for (const c of this.children) c.parentNode = null;
      this.children.length = 0;
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }

    addEventListener(eventName, handler) {
      if (!this.listeners.has(eventName)) this.listeners.set(eventName, []);
      this.listeners.get(eventName).push(handler);
    }

    removeEventListener(eventName, handler) {
      const list = this.listeners.get(eventName);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    }

    dispatchEvent(eventName) {
      const list = this.listeners.get(eventName);
      if (!list) return;
      for (const fn of [...list]) fn({ type: eventName, target: this });
    }

    collectText() {
      let text = this.textContent || '';
      for (const c of this.children) {
        text += ` ${c.collectText()}`;
      }
      return text;
    }

    queryByData(key, value) {
      const out = [];
      if (this.dataset[key] === value) out.push(this);
      for (const c of this.children) out.push(...c.queryByData(key, value));
      return out;
    }
  }

  const doc = { createElement: (tag) => new MockNode(tag) };
  const container = new MockNode('div');
  container.ownerDocument = doc;
  return { doc, container };
}

test('binary CM_startingLocations (508), CM_startingLocationSelectionResult (509), CM_playerTransitioningOut/In (1023/1024), CmdStartScene, and CmdSceneReady', () => {
  let fakeNow = 1000;
  const rt = createZoneTransitionStartlocRuntime({
    clock: () => fakeNow,
    loadingDurationMs: 4000,
    requestTimeoutMs: 10000,
    loadingTimeoutMs: 20000,
  });

  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(ZONE_TRANSITION_CM_CODES, {
    CM_startingLocations: 508,
    CM_startingLocationSelectionResult: 509,
    CM_playerTransitioningOut: 1023,
    CM_playerTransitioningIn: 1024,
  });
  assert.deepEqual(ZONE_TRANSITION_FSM_STATES, [
    'idle',
    'requesting',
    'loadingScene',
    'ready',
    'error',
  ]);

  // 1. CM_startingLocations (508)
  const locsPkt = wrapCtrl(
    CONTROLLER_WAVE7_CODES.CM_startingLocations,
    encodeStartingLocations({
      locations: [
        {
          location: {
            name: 'mos_eisley',
            planet: 'tatooine',
            x: 3528,
            z: -4804,
            cellId: '0',
            image: 'mos_eisley_img',
            descriptionId: 'desc_mos_eisley',
          },
          available: true,
        },
        {
          location: {
            name: 'theed',
            planet: 'naboo',
            x: -4856,
            z: 4162,
            cellId: '0',
            image: 'theed_img',
            descriptionId: 'desc_theed',
          },
          available: false,
        },
      ],
    }),
  );
  const res508 = rt.applyPacket(locsPkt);
  assert.equal(res508.applied, true);
  assert.equal(res508.count, 2);

  let snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.startLocations), true);
  assert.equal(Object.isFrozen(snap.startLocations[0]), true);
  assert.equal(snap.startLocations.length, 2);

  // Reject unavailable location selection
  assert.equal(rt.selectStartLocation('naboo:theed').ok, false);
  // Select available location
  const sel = rt.selectStartLocation('tatooine:mos_eisley');
  assert.equal(sel.ok, true);
  assert.equal(rt.getSnapshot().selectedStartLocationId, 'tatooine:mos_eisley');

  // 2. CM_startingLocationSelectionResult (509) — accepted
  const accept509 = wrapCtrl(
    CONTROLLER_WAVE7_CODES.CM_startingLocationSelectionResult,
    encodeStartingLocationSelectionResult({ locationName: 'mos_eisley', accepted: true }),
  );
  assert.equal(rt.applyPacket(accept509).applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.state, 'requesting');
  assert.equal(snap.acceptedStartLocationName, 'mos_eisley');
  assert.equal(snap.progress, 0.1);

  // 3. CM_playerTransitioningOut (1023)
  const out1023 = wrapCtrl(
    CONTROLLER_WAVE7_CODES.CM_playerTransitioningOut,
    encodePlayerTransitioningOut(),
  );
  assert.equal(rt.applyPacket(out1023).applied, true);
  assert.equal(rt.getSnapshot().transitioningOut, true);
  assert.equal(rt.getSnapshot().state, 'requesting');

  // 4. CmdStartScene -> loadingScene
  const startScene = encodeCmdStartScene({
    disableWorldSnapshot: false,
    objectId: '42001',
    sceneName: 'tatooine',
    startPosition: { x: 3528, y: 5, z: -4804 },
    startYaw: 1.25,
    templateName: 'object/creature/player/human_male.iff',
    timeSeconds: '12345',
    serverEpoch: 7,
  });
  const startView = new Uint8Array(startScene.buffer.slice(startScene.byteOffset, startScene.byteOffset + startScene.byteLength));
  assert.equal(rt.applyPacket(startView).applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.state, 'loadingScene');
  assert.equal(snap.currentScene, 'tatooine');
  assert.equal(snap.progress, 0.25);
  assert.equal(snap.transitioningOut, false);

  // Advance clock mid-load -> progress ramps
  fakeNow = 3000;
  snap = rt.tick(fakeNow);
  assert.ok(snap.progress > 0.25 && snap.progress <= 0.95);

  // 5. CM_playerTransitioningIn (1024)
  const in1024 = wrapCtrl(
    CONTROLLER_WAVE7_CODES.CM_playerTransitioningIn,
    encodePlayerTransitioningIn(),
  );
  assert.equal(rt.applyPacket(in1024).applied, true);
  assert.equal(rt.getSnapshot().transitioningIn, true);
  assert.ok(rt.getSnapshot().progress >= 0.75);

  // 6. CmdSceneReady -> ready (progress 1)
  const readyPkt = encodeCmdSceneReady();
  assert.equal(rt.applyPacket(readyPkt).applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.state, 'ready');
  assert.equal(snap.progress, 1);
  assert.equal(snap.pendingTransfer, null);
  assert.equal(snap.transitioningIn, false);
  assert.equal(snap.stats.transitionsCompleted, 1);

  // 7. CM_startingLocationSelectionResult (509) — rejected -> error
  const reject509 = wrapCtrl(
    CONTROLLER_WAVE7_CODES.CM_startingLocationSelectionResult,
    encodeStartingLocationSelectionResult({ locationName: 'coronet', accepted: false }),
  );
  assert.equal(rt.applyPacket(reject509).applied, true);
  assert.equal(rt.getSnapshot().state, 'error');
  assert.equal(rt.getSnapshot().errorReason, 'start_location_rejected');
});

test('travel ticket codecs/validation, timeouts, cancelTransfer, cloning respawn, guards, and caps', () => {
  let fakeNow = 0;
  const rt = createZoneTransitionStartlocRuntime({
    clock: () => fakeNow,
    requestTimeoutMs: 5000,
    loadingTimeoutMs: 10000,
    maxStartLocations: 2,
    maxHistory: 4,
    maxSubscribers: 2,
  });

  // Binary EnterTicketPurchaseModeMessage + PlanetTravelPointListResponse
  assert.equal(
    rt.applyPacket(encodeEnterTicketPurchaseModePacket('tatooine', 'Mos Eisley Starport', false)).applied,
    true,
  );
  assert.equal(
    rt.applyPacket(
      encodePlanetTravelPointListPacket('tatooine', [
        { name: 'Mos Eisley Starport', x: 3528, y: 5, z: -4804, cost: 250, interplanetary: true },
        { name: 'Bestine Starport', x: -1290, y: 12, z: -3590, cost: 150, interplanetary: false },
      ]),
    ).applied,
    true,
  );
  assert.equal(rt.getSnapshot().ticketPurchaseMode.travelPointName, 'Mos Eisley Starport');
  assert.equal(rt.getSnapshot().travelPointsByPlanet.tatooine.length, 2);

  // Invalid tickets rejected
  assert.equal(
    rt.requestZoneTransfer('tatooine', 3528, -4804, {
      ticket: { destinationPlanet: 'naboo', destinationPoint: 'Theed' },
    }).ok,
    false,
  );
  assert.equal(
    rt.requestZoneTransfer('tatooine', 3528, -4804, {
      ticket: { destinationPlanet: 'tatooine', destinationPoint: 'Nonexistent' },
    }).ok,
    false,
  );
  assert.equal(
    rt.requestZoneTransfer('tatooine', 3528, -4804, {
      ticket: { destinationPlanet: 'tatooine', destinationPoint: 'Mos Eisley Starport', used: true },
    }).ok,
    false,
  );
  assert.equal(
    rt.requestZoneTransfer('tatooine', 3528, -4804, {
      ticket: { destinationPlanet: 'tatooine', destinationPoint: 'Mos Eisley Starport', expiresAtMs: -1 },
    }).ok,
    false,
  );

  // Valid ticket -> requesting -> request_timeout -> error
  assert.equal(
    rt.requestZoneTransfer('tatooine', 3528, -4804, {
      ticket: { destinationPlanet: 'tatooine', destinationPoint: 'Mos Eisley Starport', cost: 250, expiresAtMs: 2000 },
    }).ok,
    true,
  );
  assert.equal(rt.getSnapshot().state, 'requesting');
  assert.equal(rt.getSnapshot().activeTicket.destinationPoint, 'Mos Eisley Starport');

  fakeNow = 6000;
  rt.tick(fakeNow);
  assert.equal(rt.getSnapshot().state, 'error');
  assert.equal(rt.getSnapshot().errorReason, 'request_timeout');

  // cancelTransfer clears error state
  assert.equal(rt.cancelTransfer().ok, true);
  assert.equal(rt.getSnapshot().state, 'idle');
  assert.equal(rt.cancelTransfer().ok, false);

  // Cloning respawn
  assert.equal(
    rt.applyMessage({ type: 'CloningRespawn', planet: 'corellia', x: -120, y: 20, z: -4500, facilityName: 'Coronet Cloner' }).applied,
    true,
  );
  assert.equal(rt.getSnapshot().pendingTransfer.kind, 'cloning_respawn');
  assert.equal(rt.getSnapshot().stats.cloningRespawns, 1);

  // Start scene then load_timeout
  rt.applyPacket(
    encodeCmdStartScene({
      objectId: '99',
      sceneName: 'corellia',
      startPosition: { x: -120, y: 20, z: -4500 },
      startYaw: 0,
      templateName: 'object/creature/player/human_male.iff',
    }),
  );
  fakeNow = 20000;
  rt.tick(fakeNow);
  assert.equal(rt.getSnapshot().state, 'error');
  assert.equal(rt.getSnapshot().errorReason, 'load_timeout');

  // Prototype-key & non-finite guards
  assert.equal(rt.requestZoneTransfer('__proto__', 0, 0).ok, false);
  assert.equal(rt.requestZoneTransfer('constructor', 0, 0).ok, false);
  assert.equal(rt.requestZoneTransfer('prototype', 0, 0).ok, false);
  assert.equal(rt.requestZoneTransfer('tatooine', Number.NaN, 0).ok, false);
  assert.equal(rt.requestZoneTransfer('tatooine', 0, Number.POSITIVE_INFINITY).ok, false);
  assert.equal(rt.requestZoneTransfer('tatooine', ZONE_TRANSITION_LIMITS.maxCoord + 1, 0).ok, false);
  assert.equal(({}).polluted, undefined);

  // Bounded caps for startLocations and history
  rt.applyMessage({
    type: 'CM_startingLocations',
    locations: [
      { name: 'a', planet: 'tatooine', x: 1, z: 1, available: true },
      { name: 'b', planet: 'naboo', x: 2, z: 2, available: true },
      { name: 'c', planet: 'corellia', x: 3, z: 3, available: true },
    ],
  });
  assert.equal(rt.getSnapshot().startLocations.length, 2);
  assert.ok(rt.getSnapshot().history.length <= 4);

  // Malformed/truncated packets
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])).invalid, true);
  assert.equal(rt.applyPacket('not-bytes').invalid, true);
  assert.ok(rt.getSnapshot().stats.packetsInvalid >= 2);

  // Reset restores baseline
  rt.reset();
  const after = rt.getSnapshot();
  assert.equal(after.state, 'idle');
  assert.equal(after.startLocations.length, 0);
  assert.equal(after.history.length, 0);
  assert.equal(after.stats.packetsInvalid, 0);
  assert.equal(after.nowMs, 0);
});

test('mountZoneTransitionStartlocPanel renders cards, progress bar, Confirm/Cancel, XSS-safe text, and idempotent destroy', () => {
  const { container } = createMockDom();
  let fakeNow = 0;
  const rt = createZoneTransitionStartlocRuntime({
    clock: () => fakeNow,
    loadingDurationMs: 2000,
  });

  const panel = mountZoneTransitionStartlocPanel(container, rt);
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'zone-transition-startloc');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'zone-transition-startloc');
  assert.equal(container.children.length, 1);

  const xssName = '<script>alert(1)</script>';
  rt.applyPacket(
    wrapCtrl(
      CONTROLLER_WAVE7_CODES.CM_startingLocations,
      encodeStartingLocations({
        locations: [
          {
            location: {
              name: xssName,
              planet: 'tatooine',
              x: 100,
              z: 200,
              cellId: '0',
              image: 'img',
              descriptionId: 'desc',
            },
            available: true,
          },
        ],
      }),
    ),
  );

  // XSS text rendered literally via textContent
  assert.match(panel.el.collectText(), /<script>alert\(1\)<\/script>/);
  const cards = panel.el.queryByData('role', 'startloc-card');
  assert.equal(cards.length, 1);

  // Click card -> selects start location
  cards[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().selectedStartLocationId, cards[0].dataset.startlocId);

  // Confirm button -> requesting
  const confirmBtn = panel.el.queryByData('role', 'btn-confirm')[0];
  const cancelBtn = panel.el.queryByData('role', 'btn-cancel')[0];
  assert.equal(confirmBtn.disabled, false);
  confirmBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().state, 'requesting');
  assert.equal(panel.el.queryByData('role', 'fsm-state')[0].textContent, 'requesting');

  // CmdStartScene + tick updates progress bar
  rt.applyPacket(
    encodeCmdStartScene({
      objectId: '7',
      sceneName: 'tatooine',
      startPosition: { x: 100, y: 0, z: 200 },
      startYaw: 0,
      templateName: 'object/creature/player/human_male.iff',
    }),
  );
  fakeNow = 1000;
  rt.tick(fakeNow);
  const bar = panel.el.queryByData('role', 'progress-bar')[0];
  assert.ok(Number(bar.dataset.progress) > 25);

  // Cancel button -> idle
  cancelBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().state, 'idle');
  assert.equal(panel.el.queryByData('role', 'progress-label')[0].textContent, '0%');

  // Idempotent destroy stops updates
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  rt.requestZoneTransfer('naboo', 10, 20);
  assert.equal(panel.el.queryByData('role', 'fsm-state')[0].textContent, 'idle');
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths, zero Math.random, zero forbidden branding', () => {
  const rtSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-zone-transition-startloc.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-zone-transition-startloc.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-zone-transition-startloc.test.js'), 'utf8');

  const forbiddenSinks = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write\s*\(|eval\s*\(|new\s+Function\b)/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`${'leg' + 'ends'}`, 'i');

  assert.equal(forbiddenSinks.test(rtSrc), false, 'runtime contains unsafe sink');
  assert.equal(forbiddenSinks.test(uiSrc), false, 'ui panel contains unsafe sink');

  assert.equal(/['"]node:/.test(rtSrc), false, 'runtime imports node:*');
  assert.equal(/\bBuffer\b/.test(rtSrc), false, 'runtime references Buffer');
  assert.equal(/['"]node:/.test(uiSrc), false, 'ui panel imports node:*');
  assert.equal(/\bBuffer\b/.test(uiSrc), false, 'ui panel references Buffer');
  assert.equal(/^\s*import\s+/m.test(uiSrc), false, 'ui panel must have zero imports');

  assert.equal(hostPathRe.test(rtSrc), false, 'runtime contains host path');
  assert.equal(hostPathRe.test(uiSrc), false, 'ui panel contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test contains host path');

  assert.equal(/\bMath\.random\s*\(/.test(rtSrc), false, 'runtime uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(uiSrc), false, 'ui panel uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test uses Math.random');

  assert.equal(forbiddenBrandRe.test(rtSrc), false, 'runtime contains forbidden word');
  assert.equal(forbiddenBrandRe.test(uiSrc), false, 'ui panel contains forbidden word');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test contains forbidden word');
});
