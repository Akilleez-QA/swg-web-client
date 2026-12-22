import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { OBJ_CONTROLLER_MESSAGE_OPCODE } from '../lib/parity/controller-messages.js';
import {
  DEFAULT_CAPS,
  INTERIOR_CM_CODES,
  WORLD_PARENT_ID,
  createInteriorCellsPortalRuntime,
  localToWorldPosition,
  worldToLocalPosition,
} from '../lib/parity/live-interior-cells-portal.js';
import { mountInteriorCellsPortalPanel } from '../public/parity-interior-cells-portal.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const cat = (...parts) => Buffer.concat(parts);
const u8 = (n) => Buffer.of(n & 0xff);
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n >>> 0);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const i32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n | 0);
  return b;
};
const f32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(n);
  return b;
};
const id64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(n));
  return b;
};
const vec3 = (x, y, z) => cat(f32(x), f32(y), f32(z));
const quat = (x, y, z, w) => cat(f32(x), f32(y), f32(z), f32(w));

function buildUpdateCellPermissionPacket(allowed, targetId) {
  // UpdateCellPermissionMessage.cpp: memberCount=3, m_allowed BEFORE m_target
  return cat(
    u16(3),
    u32(opcode('UpdateCellPermissionMessage')),
    u8(allowed ? 1 : 0),
    id64(targetId),
  );
}

function buildObjControllerPacket(code, payload, { target = 1001n, flags = 0x18, value = 0 } = {}) {
  return cat(
    u16(5),
    u32(OBJ_CONTROLLER_MESSAGE_OPCODE),
    u32(flags),
    i32(code),
    id64(target),
    f32(value),
    payload,
  );
}

function buildSampleBuilding(overrides = {}) {
  return {
    id: 'cantina_1',
    name: 'Mos Eisley Cantina',
    position: { x: 100, y: 5, z: -200 },
    yaw: Math.PI / 2,
    cells: [
      {
        id: '101',
        name: 'Foyer',
        index: 1,
        allowed: true,
        floorY: 0,
        bounds: { minX: -10, maxX: 10, minY: 0, maxY: 6, minZ: -10, maxZ: 10 },
        spawn: { x: 0, y: 0, z: 0 },
      },
      {
        id: '102',
        name: 'VIP Lounge',
        index: 2,
        allowed: true,
        floorY: 0,
        bounds: { minX: -8, maxX: 8, minY: 0, maxY: 6, minZ: 10, maxZ: 24 },
        spawn: { x: 0, y: 0, z: 12 },
      },
    ],
    portals: [
      {
        id: 'p_exit',
        fromCellId: '101',
        toCellId: '0',
        position: { x: 0, y: 0, z: -10 },
        radius: 2.0,
        bidirectional: false,
      },
      {
        id: 'p_vip',
        fromCellId: '101',
        toCellId: '102',
        position: { x: 0, y: 0, z: 10 },
        radius: 2.0,
        bidirectional: true,
      },
    ],
    ...overrides,
  };
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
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

    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }

    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }

    addEventListener(type, fn) {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }

    removeEventListener(type, fn) {
      const set = this.listeners.get(type);
      if (set) set.delete(fn);
    }

    dispatch(type, event = {}) {
      const set = this.listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn({ type, target: this, ...event });
    }

    queryAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.queryAll(pred, out);
      return out;
    }

    totalListeners() {
      let total = 0;
      for (const set of this.listeners.values()) total += set.size;
      for (const c of this.children) total += c.totalListeners();
      return total;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  return { doc, root: new MockElement('div') };
}

test('static hygiene: zero Node-only deps, zero Buffer, and zero unsafe DOM sinks', () => {
  const libPath = fileURLToPath(new URL('../lib/parity/live-interior-cells-portal.js', import.meta.url));
  const pubPath = fileURLToPath(new URL('../public/parity-interior-cells-portal.js', import.meta.url));
  const libSrc = readFileSync(libPath, 'utf8');
  const pubSrc = readFileSync(pubPath, 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), []);
  assert.equal(/\bnode:[a-z0-9_/-]+/i.test(libSrc), false);
  assert.equal(/\bnode:[a-z0-9_/-]+/i.test(pubSrc), false);
  assert.equal(/\bBuffer\b/.test(libSrc), false);
  assert.equal(/\bBuffer\b/.test(pubSrc), false);

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*[=(]|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must contain zero unsafe sinks');
});

test('localToWorldPosition / worldToLocalPosition roundtrip with yaw rotation and guards', () => {
  const building = { position: { x: 100, y: 5, z: -200 }, yaw: Math.PI / 2 };
  const local = { x: 3, y: 1.5, z: 4 };
  const world = localToWorldPosition(local, building);
  assert.ok(Math.abs(world.x - 104) < 1e-5);
  assert.ok(Math.abs(world.y - 6.5) < 1e-5);
  assert.ok(Math.abs(world.z - (-203)) < 1e-5);

  const back = worldToLocalPosition(world, building);
  assert.ok(Math.abs(back.x - local.x) < 1e-5);
  assert.ok(Math.abs(back.y - local.y) < 1e-5);
  assert.ok(Math.abs(back.z - local.z) < 1e-5);

  assert.equal(localToWorldPosition({ x: NaN, y: 0, z: 0 }, building), null);
  assert.equal(worldToLocalPosition({ x: Infinity, y: 0, z: 0 }, building), null);
});

test('building registration, prototype-key & non-finite guards, and UpdateCellPermissionMessage binary codec', () => {
  const rt = createInteriorCellsPortalRuntime({ actorId: '1001' });

  // Pre-registration UpdateCellPermissionMessage for cell 102 -> denied
  const preDeny = rt.applyPacket(new Uint8Array(buildUpdateCellPermissionPacket(false, 102n)));
  assert.equal(preDeny.ok, true);
  assert.equal(preDeny.cellId, '102');
  assert.equal(preDeny.allowed, false);

  // Forbidden prototype keys rejected
  assert.equal(rt.registerBuilding({ id: '__proto__', cells: [] }).ok, false);
  assert.equal(rt.registerBuilding({ id: 'constructor', cells: [] }).ok, false);
  assert.equal(rt.checkDoorAccess('__proto__', '1001').allowed, false);
  assert.equal(rt.checkDoorAccess('101', 'prototype').allowed, false);

  // Register valid building; cell 102 inherits pre-registered denial!
  const reg = rt.registerBuilding(buildSampleBuilding());
  assert.equal(reg.ok, true);
  assert.equal(reg.cellCount, 2);
  assert.equal(reg.portalCount, 2);

  assert.equal(rt.checkDoorAccess('101', '1001').allowed, true);
  assert.equal(rt.checkDoorAccess('102', '1001').allowed, false);
  assert.equal(rt.checkDoorAccess('102', '1001').reason, 'permission_denied');

  // Entering denied cell fails; entering allowed cell succeeds
  assert.equal(rt.enterCell('cantina_1', '102').ok, false);
  const entered = rt.enterCell('cantina_1', '101', { x: 0, y: 0, z: 2 });
  assert.equal(entered.ok, true);
  assert.equal(entered.cellId, '101');

  // Grant permission via binary UpdateCellPermissionMessage (reversed wire order: allowed before target)
  const grant = rt.applyPacket(new Uint8Array(buildUpdateCellPermissionPacket(true, 102n)));
  assert.equal(grant.ok, true);
  assert.equal(grant.allowed, true);
  assert.equal(rt.checkDoorAccess('102', '1001').allowed, true);

  // Revoke current cell permission marks accessRevoked without corrupting coordinates
  const revokeCur = rt.applyPacket(new Uint8Array(buildUpdateCellPermissionPacket(false, 101n)));
  assert.equal(revokeCur.ok, true);
  assert.equal(rt.getSnapshot().stats.accessRevoked, true);
  assert.deepEqual(rt.getSnapshot().localPosition, { x: 0, y: 0, z: 2 });
});

test('all 8 CM_* ObjControllerMessage binary codecs wire cleanly into runtime state', () => {
  const rt = createInteriorCellsPortalRuntime({ actorId: '1001' });
  rt.registerBuilding(buildSampleBuilding());

  // 1. CM_transferObjectToCell (301): quat (x,y,z,w) then vec3 (x,y,z)
  const transferPayload = cat(id64(101n), quat(0, 0, 0, 1), vec3(1, 0, 2));
  const transferRes = rt.applyPacket(
    buildObjControllerPacket(INTERIOR_CM_CODES.CM_transferObjectToCell, transferPayload),
  );
  assert.equal(transferRes.ok, true);
  assert.equal(transferRes.cellId, '101');
  assert.deepEqual(rt.getSnapshot().localPosition, { x: 1, y: 0, z: 2 });

  // 2. CM_netUpdateTransformWithParent (241): syncStamp u32, seq i32, parent i64, quat, pos, speed, lookAtYaw, useLookAtYaw
  const txNew = cat(u32(100), i32(50), id64(101n), quat(0, 0, 0, 1), vec3(3, 0, 4), f32(2.0), f32(0.5), u8(1));
  const txRes = rt.applyPacket(
    buildObjControllerPacket(INTERIOR_CM_CODES.CM_netUpdateTransformWithParent, txNew, { target: 1001n }),
  );
  assert.equal(txRes.ok, true);
  assert.equal(txRes.stale, false);
  assert.deepEqual(rt.getSnapshot().localPosition, { x: 3, y: 0, z: 4 });
  assert.ok(Math.abs(rt.getSnapshot().yaw - 0.5) < 1e-5);

  // Stale transform rejected via uint32 wrap-safe compareSequenceUint32
  const txStale = cat(u32(99), i32(49), id64(101n), quat(0, 0, 0, 1), vec3(-5, 0, -5), f32(1.0), f32(0), u8(0));
  const staleRes = rt.applyPacket(
    buildObjControllerPacket(INTERIOR_CM_CODES.CM_netUpdateTransformWithParent, txStale, { target: 1001n }),
  );
  assert.equal(staleRes.ok, true);
  assert.equal(staleRes.stale, true);
  assert.equal(rt.getSnapshot().stats.staleTransformsRejected, 1);
  assert.deepEqual(rt.getSnapshot().localPosition, { x: 3, y: 0, z: 4 });

  // Remote actor transform tracked separately
  const txRemote = cat(u32(101), i32(1), id64(102n), quat(0, 0, 0, 1), vec3(1, 0, 14), f32(1.5), f32(0), u8(0));
  rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_netUpdateTransformWithParent, txRemote, { target: 2002n }));
  assert.equal(rt.getSnapshot().actors.length, 1);
  assert.equal(rt.getSnapshot().actors[0].id, '2002');

  // 3. CM_sitOnObject (315)
  const sitPayload = cat(id64(101n), vec3(2, 0, 2));
  const sitRes = rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_sitOnObject, sitPayload));
  assert.equal(sitRes.ok, true);
  assert.equal(rt.getSnapshot().seated.active, true);

  // 4. CM_teleportAck (319)
  const ackRes = rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_teleportAck, i32(77)));
  assert.equal(ackRes.ok, true);
  assert.equal(rt.getSnapshot().stats.teleportAckSeq, 77);
  assert.equal(rt.getSnapshot().stats.teleportAckCount, 1);

  // 5. CM_addIgnoreIntersect (1042)
  const addIgnRes = rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_addIgnoreIntersect, id64(9001n)));
  assert.equal(addIgnRes.ok, true);
  assert.deepEqual(rt.getSnapshot().ignoreIntersectIds, ['9001']);

  // 6. CM_removeIgnoreIntersect (1043)
  const rmIgnRes = rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_removeIgnoreIntersect, id64(9001n)));
  assert.equal(rmIgnRes.ok, true);
  assert.deepEqual(rt.getSnapshot().ignoreIntersectIds, []);

  // 7. CM_pushCreature (1090): attacker, defender, attackerPos, defenderPos, distance
  const pushPayload = cat(id64(3003n), id64(1001n), vec3(0, 0, 0), vec3(0, 0, 2), f32(50));
  const pushRes = rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_pushCreature, pushPayload));
  assert.equal(pushRes.ok, true);
  // Clamped to cell 101 bounds maxZ=10
  assert.equal(rt.getSnapshot().localPosition.z, 10);
  assert.equal(rt.getSnapshot().seated, null);
  assert.equal(rt.getSnapshot().stats.pushCount, 1);

  // 8. CM_jump (1215): empty payload
  const jumpRes = rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_jump, Buffer.alloc(0)));
  assert.equal(jumpRes.ok, true);
  assert.equal(rt.getSnapshot().grounded, false);
  assert.equal(rt.getSnapshot().stats.jumpCount, 1);
  assert.ok(rt.getSnapshot().velocity.y > 0);

  // Transfer back to world (cellId=0)
  const toWorld = cat(id64(0n), quat(0, 0, 0, 1), vec3(50, 0, 60));
  const worldRes = rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_transferObjectToCell, toWorld));
  assert.equal(worldRes.ok, true);
  assert.equal(rt.getSnapshot().cellId, WORLD_PARENT_ID);
  assert.equal(rt.getSnapshot().inInterior, false);
  assert.deepEqual(rt.getSnapshot().worldPosition, { x: 50, y: 0, z: 60 });
});

test('stepMovement handles jump gravity, wall collision, portal traversal/block, and camera clamping', () => {
  const rt = createInteriorCellsPortalRuntime({ actorId: '1001', playerSpeed: 10, maxDt: 0.25 });
  rt.registerBuilding(buildSampleBuilding());
  rt.enterCell('cantina_1', '101', { x: 0, y: 0, z: 8.5 });

  // Non-finite / negative dt rejected
  assert.equal(rt.stepMovement(NaN, {}).ok, false);
  assert.equal(rt.stepMovement(-0.1, {}).ok, false);

  // Step forward (+Z, yaw=0) into portal p_vip at z=10 -> traverses to cell 102
  const step1 = rt.stepMovement(0.1, { forward: 1, run: true, yaw: 0 });
  assert.equal(step1.ok, true);
  assert.equal(step1.portalEvent?.status, 'traversed');
  assert.equal(step1.cellId, '102');

  // Lock cell 101 and walk back toward portal -> blocked and clamped inside cell 102
  rt.applyMessage({ type: 'UpdateCellPermissionMessage', target: '101', allowed: false });
  const step2 = rt.stepMovement(0.1, { forward: 1, run: true, yaw: Math.PI });
  assert.equal(step2.ok, true);
  assert.equal(step2.portalEvent?.status, 'blocked');
  assert.equal(step2.cellId, '102');
  assert.ok(rt.getSnapshot().stats.portalBlocked >= 1);

  // Wall collision clamp against maxX=8
  const stepWall = rt.stepMovement(0.25, { strafe: 1, run: true, yaw: 0, targetPosition: null });
  assert.equal(stepWall.ok, true);
  const stepWall2 = rt.stepMovement(0.25, { targetPosition: { x: 20, y: 0, z: 16 } });
  assert.equal(stepWall2.ok, true);

  // Jump physics + landing
  const j = rt.stepMovement(0.1, { jump: true });
  assert.equal(j.jumped, true);
  assert.equal(j.grounded, false);
  for (let i = 0; i < 10; i += 1) rt.stepMovement(0.1, {});
  assert.equal(rt.getSnapshot().grounded, true);
  assert.equal(rt.getSnapshot().localPosition.y, 0);

  // Camera pose clamping when looking sharply upward near ground
  const camStep = rt.stepMovement(0.01, { pitch: -1.0, cameraDistance: 10, groundHeight: 0 });
  assert.equal(camStep.cameraPose.terrainClamped, true);
});

test('bounded caps, malformed/detached packets, deep snapshot immutability, subscribe, and reset', () => {
  const rt = createInteriorCellsPortalRuntime({ maxIgnoreIntersect: 2, maxBuildings: 2 });
  assert.equal(DEFAULT_CAPS.maxBuildings, 64);

  assert.equal(rt.applyMessage({ code: 1042, id: '1' }).ok, true);
  assert.equal(rt.applyMessage({ code: 1042, id: '2' }).ok, true);
  assert.equal(rt.applyMessage({ code: 1042, id: '3' }).ok, false);

  assert.equal(rt.applyPacket(new Uint8Array(2)).ok, false);
  assert.equal(rt.applyPacket('not-bytes').ok, false);
  assert.equal(rt.applyPacket(buildObjControllerPacket(99999, Buffer.alloc(0))).ok, false);
  assert.equal(rt.applyPacket(buildObjControllerPacket(INTERIOR_CM_CODES.CM_teleportAck, Buffer.alloc(1))).ok, false);

  const ab = new ArrayBuffer(16);
  const view = new Uint8Array(ab);
  if (typeof ab.transfer === 'function') {
    ab.transfer();
    assert.equal(rt.applyPacket(view).ok, false);
  }

  let notified = 0;
  const unsub = rt.subscribe(() => { notified += 1; });
  rt.registerBuilding(buildSampleBuilding());
  assert.ok(notified >= 1);
  unsub();
  unsub();
  const afterUnsub = notified;
  rt.enterCell('cantina_1', '101');
  assert.equal(notified, afterUnsub);

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.localPosition), true);
  assert.equal(Object.isFrozen(snap.buildings), true);
  assert.equal(Object.isFrozen(snap.buildings[0].cells), true);
  assert.throws(() => { snap.localPosition.x = 999; }, TypeError);

  rt.reset();
  assert.equal(rt.getSnapshot().buildings.length, 0);
  assert.equal(rt.getSnapshot().cellId, WORLD_PARENT_ID);
  assert.equal(rt.getSnapshot().ignoreIntersectIds.length, 0);
});

test('mountInteriorCellsPortalPanel renders pure DOM, badges, interactions, XSS safety, and idempotent destroy', () => {
  const { doc, root } = createMockDom();
  const rt = createInteriorCellsPortalRuntime({ actorId: '1001' });
  const xssName = '<script>alert(1)</script><img src=x onerror=boom()>';
  rt.registerBuilding(buildSampleBuilding({
    name: xssName,
    cells: [
      { id: '101', name: 'Main Hall', index: 1, allowed: true, floorY: 0 },
      { id: '102', name: 'Vault', index: 2, allowed: false, floorY: 0 },
    ],
  }));

  const actions = [];
  const panel = mountInteriorCellsPortalPanel(root, rt, {
    document: doc,
    onAction: (ev) => actions.push(ev),
  });

  assert.equal(panel.el.dataset.parityFeature, 'interior-cells-portal');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'interior-cells-portal');
  assert.equal(root.children.length, 1);

  // XSS strings appear strictly as textContent on button node, never parsed HTML
  const bBtns = panel.el.queryAll((e) => e.className.includes('parity-interior-building-btn'));
  assert.equal(bBtns.length, 1);
  assert.ok(bBtns[0].textContent.includes(xssName));

  // Lock badges rendered
  const badges = panel.el.queryAll((e) => e.getAttribute('data-role') === 'cell-lock-badge');
  assert.deepEqual(badges.map((b) => b.textContent), ['ALLOWED', 'DENIED']);

  // Enter allowed cell 101 via click
  const enterBtns = panel.el.queryAll((e) => e.getAttribute('data-role') === 'enter-cell');
  enterBtns[0].dispatch('click');
  assert.equal(rt.getSnapshot().cellId, '101');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, 'enter');

  // Exit button enabled in interior and exits back to world
  const exitBtn = panel.el.queryAll((e) => e.getAttribute('data-role') === 'exit-world')[0];
  assert.equal(exitBtn.disabled, false);
  exitBtn.dispatch('click');
  assert.equal(rt.getSnapshot().cellId, '0');
  assert.equal(exitBtn.disabled, true);

  // Destroy cleans up DOM and listeners and is idempotent
  assert.ok(panel.el.totalListeners() > 0);
  panel.destroy();
  assert.equal(root.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  panel.destroy();
  // Further runtime updates do not throw after destroy
  rt.enterCell('cantina_1', '101');
});
