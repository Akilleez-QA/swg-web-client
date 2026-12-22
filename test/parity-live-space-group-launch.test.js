import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { opcode } from '../lib/login.js';
import { encodeObjControllerMessage } from '../lib/parity/controller-messages.js';
import { encodeUpdateShipOnCollision } from '../lib/parity/controller-wave3.js';
import { encodeGroupLaunchInviteResponse } from '../lib/parity/controller-wave4.js';
import {
  encodeAskGroupMemberToLaunchIntoSpace,
  encodeRelayGroupLaunchAnswer,
} from '../lib/parity/controller-wave5.js';
import {
  encodeHyperspaceOrientAndLock,
  encodeInviteGroupToLaunchSpace,
} from '../lib/parity/controller-wave6.js';
import {
  encodeLockPlayerShipInput,
  encodeUnlockPlayerShipInput,
} from '../lib/parity/controller-wave7.js';
import { encodeShipUpdateTransformMessage } from '../lib/parity/space-messages.js';
import {
  createSpaceGroupLaunchRuntime,
  SPACE_CREW_ROLES,
  SPACE_GROUP_LAUNCH_CM_CODES,
  SPACE_GROUP_LAUNCH_CM_OWNERS,
  SPACE_LAUNCH_ZONES,
} from '../lib/parity/live-space-group-launch.js';
import { mountSpaceGroupLaunchPanel } from '../public/parity-space-group-launch.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function makeObjControllerPacket(code, payloadBuf, target = '5001') {
  return encodeObjControllerMessage({
    code,
    target,
    value: 0,
    rawPayload: payloadBuf,
  });
}

function makeWirePacket(name, memberCount, body = Buffer.alloc(0)) {
  const hdr = Buffer.alloc(6);
  hdr.writeUInt16LE(memberCount, 0);
  hdr.writeUInt32LE(opcode(name), 2);
  return Buffer.concat([hdr, body]);
}

function assertDeepFrozen(value, path = 'root', seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDeepFrozen(value[i], `${path}[${i}]`, seen);
    }
    return;
  }
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`, seen);
  }
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.type = '';
      this.textContent = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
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

    addEventListener(event, handler) {
      let list = this.listeners.get(event);
      if (!list) {
        list = [];
        this.listeners.set(event, list);
      }
      list.push(handler);
    }

    removeEventListener(event, handler) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    }

    click() {
      const list = [...(this.listeners.get('click') ?? [])];
      for (const fn of list) fn({ type: 'click', target: this });
    }

    listenerCount(event) {
      return (this.listeners.get(event) ?? []).length;
    }

    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) {
        child.findAll(predicate, out);
      }
      return out;
    }

    findOne(predicate) {
      return this.findAll(predicate)[0] ?? null;
    }
  }

  const doc = {
    createElement: (tag) => new MockElement(tag),
  };

  const container = new MockElement('div');
  return { doc, container, MockElement };
}

test('CM_* constants match all 8 canonical codes and wave owners', () => {
  assert.deepEqual(SPACE_GROUP_LAUNCH_CM_CODES, {
    CM_updateShipOnCollision: 1021,
    CM_hyperspaceOrientShipToPointAndLockPlayerInput: 1069,
    CM_lockPlayerShipInputOnClient: 1070,
    CM_unlockPlayerShipInputOnClient: 1071,
    CM_inviteOtherGroupMembersToLaunchIntoSpace: 1079,
    CM_askGroupMemberToLaunchIntoSpace: 1080,
    CM_groupMemberInvitationToLaunchIntoSpaceResponse: 1081,
    CM_relayGroupMemberInvitationToLaunchAnswer: 1082,
  });
  assert.deepEqual(SPACE_GROUP_LAUNCH_CM_OWNERS, {
    CM_updateShipOnCollision: 'controller-wave3',
    CM_hyperspaceOrientShipToPointAndLockPlayerInput: 'controller-wave6',
    CM_lockPlayerShipInputOnClient: 'controller-wave7',
    CM_unlockPlayerShipInputOnClient: 'controller-wave7',
    CM_inviteOtherGroupMembersToLaunchIntoSpace: 'controller-wave6',
    CM_askGroupMemberToLaunchIntoSpace: 'controller-wave5',
    CM_groupMemberInvitationToLaunchIntoSpaceResponse: 'controller-wave4',
    CM_relayGroupMemberInvitationToLaunchAnswer: 'controller-wave5',
  });
  assert.deepEqual(SPACE_CREW_ROLES, ['pilot', 'gunner', 'engineer', 'copilot']);
  assert.ok(SPACE_LAUNCH_ZONES.length >= 12);
});

test('all 8 CM_* packets round-trip through applyPacket and update runtime state', () => {
  const rt = createSpaceGroupLaunchRuntime({
    nowMs: 1_000,
    shipId: '9001',
    nebulas: [
      { id: 'neb_alpha', center: { x: 0, y: 0, z: 500 }, radius: 120 },
    ],
  });

  // 1. CM_inviteOtherGroupMembersToLaunchIntoSpace (1079)
  assert.equal(
    rt.applyPacket(makeObjControllerPacket(1079, encodeInviteGroupToLaunchSpace({ id: '9002' }))),
    true,
  );
  let snap = rt.getSnapshot();
  assert.equal(snap.shipId, '9002');
  assert.equal(snap.launchState, 'inviting');

  // 2. CM_askGroupMemberToLaunchIntoSpace (1080)
  assert.equal(
    rt.applyPacket(makeObjControllerPacket(1080, encodeAskGroupMemberToLaunchIntoSpace({ id: '9003' }))),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.pendingAskShipId, '9003');
  assert.equal(snap.pendingInvites.length, 1);

  // 3. CM_groupMemberInvitationToLaunchIntoSpaceResponse (1081)
  assert.equal(
    rt.applyPacket(makeObjControllerPacket(1081, encodeGroupLaunchInviteResponse({ memberId: '101', accepted: true }))),
    true,
  );
  assert.equal(
    rt.applyPacket(makeObjControllerPacket(1081, encodeGroupLaunchInviteResponse({ memberId: '102', accepted: false }))),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.crew.length, 2);
  assert.equal(snap.crew.find((m) => m.memberId === '101').ready, true);
  assert.equal(snap.crew.find((m) => m.memberId === '102').inviteStatus, 'declined');

  // 4. CM_relayGroupMemberInvitationToLaunchAnswer (1082)
  assert.equal(
    rt.applyPacket(makeObjControllerPacket(1082, encodeRelayGroupLaunchAnswer({ memberId: '103', accepted: true }))),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.relayedAnswers, 1);
  assert.equal(snap.crew.find((m) => m.memberId === '103').ready, true);

  // 5. CM_updateShipOnCollision (1021)
  assert.equal(
    rt.applyPacket(
      makeObjControllerPacket(
        1021,
        encodeUpdateShipOnCollision({
          deltaToMove: { x: 10, y: 0, z: -5 },
          newVelocity: { x: 0, y: 0, z: 20 },
          clampedStrengthOfImpact: 0.75,
        }),
      ),
    ),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.telemetry.collisionCount, 1);
  assert.equal(snap.telemetry.lastCollisionStrength, 0.75);
  assert.equal(snap.telemetry.position.x, 10);
  assert.equal(snap.telemetry.position.z, -5);

  // 6. CM_hyperspaceOrientShipToPointAndLockPlayerInput (1069)
  assert.equal(
    rt.applyPacket(
      makeObjControllerPacket(
        1069,
        encodeHyperspaceOrientAndLock({
          sceneName: 'space_tatooine',
          position: { x: 0, y: 0, z: 1500 },
        }),
      ),
    ),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.inputLocked, true);
  assert.equal(snap.launchState, 'orienting');
  assert.equal(snap.selectedZoneId, 'space_tatooine');
  assert.ok(snap.telemetry.lastNebulaIntersection, 'Expected nebula intersection along path');
  assert.equal(snap.telemetry.lastNebulaIntersection.nebulaId, 'neb_alpha');

  // 7. CM_lockPlayerShipInputOnClient (1070)
  assert.equal(
    rt.applyPacket(makeObjControllerPacket(1070, encodeLockPlayerShipInput())),
    true,
  );
  assert.equal(rt.getSnapshot().inputLocked, true);

  // 8. CM_unlockPlayerShipInputOnClient (1071)
  assert.equal(
    rt.applyPacket(makeObjControllerPacket(1071, encodeUnlockPlayerShipInput())),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.inputLocked, false);
  assert.equal(snap.launchState, 'idle');
  assert.equal(snap.stats.cmHandled, 9);
  assert.equal(snap.stats.packetsApplied, 9);
  assertDeepFrozen(snap);
});

test('space-flight-math kinematics, lead intercept, nebula intersection, and sample interpolation', () => {
  const rt = createSpaceGroupLaunchRuntime({
    nowMs: 1_000,
    shipId: '777',
    initialPosition: { x: 0, y: 0, z: 0 },
    initialOrientation: { w: 1, x: 0, y: 0, z: 0 },
    initialVelocity: { x: 0, y: 0, z: 0 },
    nebulas: [
      { id: 'neb_mid', center: { x: 100, y: 0, z: 0 }, radius: 40 },
    ],
  });

  // Lead intercept with clear line of sight along +Z
  const clearLead = rt.computeLeadIntercept(
    { x: 0, y: 0, z: 200 },
    { x: 50, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    200,
  );
  assert.equal(clearLead.ok, true);
  assert.equal(clearLead.nebulaClear, true);
  assert.ok(clearLead.time > 0 && clearLead.time < 2);
  assert.ok(clearLead.point.x > 0);
  assert.ok(Math.abs(clearLead.turnRates.yawError) > 0);
  assertDeepFrozen(clearLead);

  // Lead intercept intersecting nebula sphere along +X
  const blockedLead = rt.computeLeadIntercept(
    { x: 250, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    250,
  );
  assert.equal(blockedLead.ok, true);
  assert.equal(blockedLead.nebulaClear, false);
  assert.equal(blockedLead.nebulaHit.nebulaId, 'neb_mid');

  // Impossible intercept (target fleeing faster than projectile)
  const impossible = rt.computeLeadIntercept(
    { x: 0, y: 0, z: 100 },
    { x: 0, y: 0, z: 500 },
    { x: 0, y: 0, z: 0 },
    100,
  );
  assert.equal(impossible.ok, false);
  assert.equal(impossible.reason, 'no_solution');

  // Consecutive ShipUpdateTransformMessage samples trigger interpolation mode in tick()
  const pkt1 = encodeShipUpdateTransformMessage({
    shipId: 7,
    transform: { rotation: { w: 1, x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 } },
    velocity: { x: 0, y: 0, z: 40 },
    yawRate: 0,
    pitchRate: 0,
    rollRate: 0,
    syncStampLong: 10,
  });
  assert.equal(rt.applyPacket(pkt1), true);
  rt.tick(1_500);
  const pkt2 = encodeShipUpdateTransformMessage({
    shipId: 7,
    transform: { rotation: { w: 1, x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 40 } },
    velocity: { x: 0, y: 0, z: 40 },
    yawRate: 0,
    pitchRate: 0,
    rollRate: 0,
    syncStampLong: 20,
  });
  assert.equal(rt.applyPacket(pkt2), true);
  const snap = rt.tick(1_750);
  assert.equal(snap.telemetry.interpolationMode, 'extrapolated');
  assert.ok(snap.telemetry.position.z >= 40);

  // Wire HyperspaceMessage & DestroyShipMessage through SpaceFlightTracker
  const hsBody = Buffer.alloc(8);
  hsBody.writeBigInt64LE(777n, 0);
  assert.equal(rt.applyPacket(makeWirePacket('HyperspaceMessage', 2, hsBody)), true);
  assert.equal(rt.getSnapshot().launchState, 'hyperspacing');
  assert.equal(rt.getSnapshot().telemetry.inHyperspace, true);

  const destroyBody = Buffer.alloc(12);
  destroyBody.writeBigInt64LE(777n, 0);
  destroyBody.writeFloatLE(1.0, 8);
  assert.equal(rt.applyPacket(makeWirePacket('DestroyShipMessage', 3, destroyBody)), true);
  assert.equal(rt.getSnapshot().telemetry.destroyed, true);
  assert.equal(rt.getSnapshot().launchState, 'destroyed');
  assert.equal(rt.buildLaunchRequest('space_naboo').reason, 'ship_destroyed');
});

test('multi-crew role assignment, ready gating, launch countdown, and invite expiry', () => {
  const rt = createSpaceGroupLaunchRuntime({
    nowMs: 10_000,
    shipId: '4200',
    countdownMs: 3_000,
    inviteTimeoutMs: 5_000,
  });

  // No crew -> gated
  assert.equal(rt.buildLaunchRequest('space_corellia').reason, 'no_crew');

  // Add crew via role assignment
  assert.equal(rt.setRole('p1', 'pilot').ok, true);
  assert.equal(rt.setRole('p2', 'gunner').ok, true);
  assert.equal(rt.setRole('p3', 'engineer').ok, true);

  // Exclusive pilot handoff demotes p1 to copilot
  assert.equal(rt.setRole('p2', 'pilot').ok, true);
  let snap = rt.getSnapshot();
  assert.equal(snap.crew.find((m) => m.memberId === 'p1').role, 'copilot');
  assert.equal(snap.crew.find((m) => m.memberId === 'p2').role, 'pilot');

  // Missing ready -> gated with missingMemberIds
  let req = rt.buildLaunchRequest('space_corellia');
  assert.equal(req.ok, false);
  assert.equal(req.reason, 'crew_not_ready');
  assert.deepEqual(req.missingMemberIds, ['p1', 'p2', 'p3']);

  // Declined member does not block launch
  rt.applyMessage({
    code: 1081,
    type: 'CM_groupMemberInvitationToLaunchIntoSpaceResponse',
    memberId: 'p3',
    accepted: false,
  });
  rt.toggleReady('p1', true);
  rt.toggleReady('p2', true);

  // Invalid zone rejected
  assert.equal(rt.selectLaunchZone('space_unknown').ok, false);
  assert.equal(rt.buildLaunchRequest('space_unknown').reason, 'invalid_zone');

  // Input locked blocks launch
  rt.applyMessage({ code: 1070 });
  assert.equal(rt.buildLaunchRequest('space_corellia').reason, 'input_locked');
  rt.applyMessage({ code: 1071 });

  // Pending invite expires via injectable clock tick()
  rt.applyMessage({ code: 1080, id: '4201' });
  assert.equal(rt.getSnapshot().pendingInvites.length, 1);
  rt.tick(15_000);
  assert.equal(rt.getSnapshot().pendingInvites.length, 0);

  // Valid launch request succeeds and transitions through countdown -> in_space
  req = rt.buildLaunchRequest('space_naboo');
  assert.equal(req.ok, true);
  assert.equal(req.command.code, 1069);
  assert.equal(req.command.sceneName, 'space_naboo');
  assert.equal(req.request.pilotId, 'p2');
  assert.equal(req.request.cmInvites.length, 1);
  assertDeepFrozen(req);

  assert.equal(rt.getSnapshot().launchState, 'counting_down');
  rt.tick(17_999);
  assert.equal(rt.getSnapshot().launchState, 'counting_down');
  rt.tick(18_000);
  assert.equal(rt.getSnapshot().launchState, 'in_space');

  // Reset restores initial state deterministically
  const resetSnap = rt.reset();
  assert.equal(resetSnap.launchState, 'idle');
  assert.equal(resetSnap.crew.length, 0);
  assert.equal(resetSnap.nowMs, 10_000);
});

test('prototype-key, non-finite, malformed packet, and bounded cap guards', () => {
  const rt = createSpaceGroupLaunchRuntime({
    nowMs: 0,
    maxCrew: 2,
    maxEvents: 3,
    maxPendingInvites: 2,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'toString']) {
    assert.equal(rt.setRole(badKey, 'pilot').ok, false);
    assert.equal(rt.toggleReady(badKey, true).ok, false);
    assert.equal(rt.selectLaunchZone(badKey).ok, false);
    assert.equal(
      rt.applyMessage({ code: 1069, sceneName: badKey, position: { x: 0, y: 0, z: 0 } }),
      false,
    );
  }

  // Non-finite numbers rejected
  assert.equal(
    rt.applyMessage({
      code: 1021,
      deltaToMove: { x: Number.NaN, y: 0, z: 0 },
      newVelocity: { x: 0, y: 0, z: 0 },
      clampedStrengthOfImpact: 0.5,
    }),
    false,
  );
  assert.equal(
    rt.applyMessage({
      code: 1021,
      deltaToMove: { x: 0, y: 0, z: 0 },
      newVelocity: { x: 0, y: Infinity, z: 0 },
      clampedStrengthOfImpact: 0.5,
    }),
    false,
  );
  assert.equal(
    rt.computeLeadIntercept({ x: NaN, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }).ok,
    false,
  );
  assert.equal(
    rt.computeLeadIntercept({ x: 10, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, -5).ok,
    false,
  );

  // Detached/malformed packets rejected without throwing
  assert.equal(rt.applyPacket(null), false);
  assert.equal(rt.applyPacket(new Uint8Array(2)), false);
  assert.equal(rt.applyPacket(new Uint8Array(40)), false);

  // Bounded caps enforced
  assert.equal(rt.setRole('c1', 'pilot').ok, true);
  assert.equal(rt.setRole('c2', 'gunner').ok, true);
  assert.equal(rt.setRole('c3', 'engineer').ok, false);
  rt.applyMessage({ code: 1080, id: '1' });
  rt.applyMessage({ code: 1080, id: '2' });
  rt.applyMessage({ code: 1080, id: '3' });
  const snap = rt.getSnapshot();
  assert.equal(snap.crew.length, 2);
  assert.equal(snap.pendingInvites.length, 2);
  assert.equal(snap.events.length, 3);
  assert.equal(rt.tick(Number.NaN).nowMs, 0);
});

test('mock-DOM panel mount, tabs, interactions, XSS escaping, and idempotent destroy', () => {
  const { doc, container } = createMockDom();
  const xssName = '<img src=x onerror=alert(1)><script>evil()</script>';
  const rt = createSpaceGroupLaunchRuntime({
    nowMs: 500,
    shipId: '888',
    crew: [
      { memberId: 'm1', name: xssName, role: 'pilot', ready: false },
      { memberId: 'm2', name: 'Han', role: 'gunner', ready: true },
    ],
  });

  const panel = mountSpaceGroupLaunchPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'space-group-launch');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'space-group-launch');

  // Verify XSS text is strictly textContent, never parsed into script/img elements
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  const nameNode = panel.el.findOne((n) => n.className === 'parity-sgl-crew-name');
  assert.equal(nameNode.textContent, xssName);

  // Tab switching across all 3 tabs
  const zonesTabBtn = panel.el.findOne((n) => n.getAttribute('data-tab') === 'zones');
  const telTabBtn = panel.el.findOne((n) => n.getAttribute('data-tab') === 'telemetry');
  const crewPanel = panel.el.findOne((n) => n.getAttribute('data-panel') === 'crew');
  const zonesPanel = panel.el.findOne((n) => n.getAttribute('data-panel') === 'zones');
  const telPanel = panel.el.findOne((n) => n.getAttribute('data-panel') === 'telemetry');

  assert.equal(crewPanel.hidden, false);
  zonesTabBtn.click();
  assert.equal(zonesPanel.hidden, false);
  assert.equal(crewPanel.hidden, true);
  telTabBtn.click();
  assert.equal(telPanel.hidden, false);
  assert.equal(zonesPanel.hidden, true);

  // Zone selection updates runtime
  const nabooBtn = panel.el.findOne(
    (n) => n.getAttribute('data-role') === 'select-zone' && n.getAttribute('data-zone-id') === 'space_naboo',
  );
  nabooBtn.click();
  assert.equal(rt.getSnapshot().selectedZoneId, 'space_naboo');

  // Role & ready controls update runtime
  const gunnerBtn = panel.el.findOne(
    (n) => n.getAttribute('data-role') === 'set-role-engineer' && n.getAttribute('data-member-id') === 'm2',
  );
  gunnerBtn.click();
  assert.equal(rt.getSnapshot().crew.find((m) => m.memberId === 'm2').role, 'engineer');

  const readyBtn = panel.el.findOne(
    (n) => n.getAttribute('data-role') === 'toggle-ready' && n.getAttribute('data-member-id') === 'm1',
  );
  readyBtn.click();
  assert.equal(rt.getSnapshot().canLaunch, true);

  // Launch button queues launch and updates feedback
  const launchBtn = panel.el.findOne((n) => n.getAttribute('data-role') === 'launch-btn');
  launchBtn.click();
  assert.equal(rt.getSnapshot().launchState, 'counting_down');
  const feedback = panel.el.findOne((n) => n.getAttribute('data-role') === 'launch-feedback');
  assert.match(feedback.textContent, /Queued launch #1 to space_naboo/);

  // Idempotent destroy unsubscribes, removes listeners, detaches element
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.children.length, 0);
  assert.equal(launchBtn.listenerCount('click'), 0);

  // Updating after destroy is a safe no-op
  panel.update(rt.getSnapshot());
  assert.equal(panel.el.children.length, 0);
});

test('static purity, unsafe-sink, and naming invariants across created files', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-space-group-launch.js');
  const uiPath = join(REPO_ROOT, 'public/parity-space-group-launch.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-space-group-launch.test.js');

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const forbiddenWordRe = new RegExp(`leg` + `ends`, 'i');
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(forbiddenWordRe.test(src), false, `${label} must not contain forbidden word`);
  }

  // Zero Node-only imports or Buffer usage in runtime & UI
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc]]) {
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${label} must not call require()`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(/\bprocess\.(?:env|cwd)\b/.test(src), false, `${label} must not access process.env/cwd`);
  }

  // Zero unsafe DOM sinks in public UI module
  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(uiSrc), false, `public UI must not use unsafe sink ${re}`);
  }
});
