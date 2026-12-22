import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  WIRE_LOGIN_SESSION_MESSAGE_NAMES,
  INTERNAL_SESSION_SIGNALS,
  LOGIN_SESSION_MESSAGE_NAMES,
  parseLoginClientToken,
  encodeLoginClientToken,
  parseLoginIncorrectClientId,
  encodeLoginIncorrectClientId,
  parseSetSessionKey,
  encodeSetSessionKey,
  parseLoginSessionMessage,
  SessionLifecycleModel,
} from '../lib/parity/login-session-messages.js';
import {
  CONTROLLER_WAVE7_CODES,
  parseDisconnect,
  encodeDisconnect,
} from '../lib/parity/controller-wave7.js';
import {
  CM_FLAGS,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  CLIENT_INACTIVITY_WIRE_NAME,
  parseClientInactivityMessage,
  encodeClientInactivityMessage,
} from '../lib/parity/login-central-messages.js';
import {
  parseLogoutMessage,
  encodeLogoutMessage,
} from '../lib/parity/core-world-messages.js';
import { parseGalaxyLoopTimesResponse } from '../lib/parity/galaxy-messages.js';
import {
  SESSION_FSM_STATES,
  DEFAULT_SESSION_LIFECYCLE_OPTS,
  encodeSessionPacket,
  createSessionLifecycleRuntime,
} from '../lib/parity/live-session-lifecycle.js';
import { mountSessionLifecyclePanel } from '../public/parity-session-lifecycle.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function buildGalaxyLoopTimesPacket(currentMs, lastMs) {
  const out = new Uint8Array(14);
  const view = new DataView(out.buffer);
  view.setUint16(0, 3, true);
  view.setUint32(2, opcode('GalaxyLoopTimesResponse'), true);
  view.setUint32(6, currentMs >>> 0, true);
  view.setUint32(10, lastMs >>> 0, true);
  return out;
}

function asOffsetView(bytes, pad = 7) {
  const backing = new Uint8Array(bytes.byteLength + pad + 5);
  backing.fill(0xaa);
  backing.set(bytes, pad);
  return backing.subarray(pad, pad + bytes.byteLength);
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.disabled = false;
      this.hidden = false;
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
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
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
    queryByData(key, value) {
      const out = [];
      const walk = (node) => {
        if (node.dataset?.[key] === value) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    collectText() {
      let s = this.textContent || '';
      for (const c of this.children) {
        s += `\n${c.collectText()}`;
      }
      return s;
    }
  }

  const doc = {
    createElement: (tag) => new MockElement(tag),
  };
  const container = new MockElement('div');
  container.ownerDocument = doc;
  return { doc, container };
}

test('full connection FSM walkthrough and all 11 login-session-messages.js exports wired', () => {
  // Confirm exact 11 exports from login-session-messages.js are imported and functional.
  assert.equal(WIRE_LOGIN_SESSION_MESSAGE_NAMES.length, 3);
  assert.equal(INTERNAL_SESSION_SIGNALS.length, 5);
  assert.equal(LOGIN_SESSION_MESSAGE_NAMES.length, 8);
  assert.equal(typeof SessionLifecycleModel, 'function');
  assert.deepEqual(SESSION_FSM_STATES, [
    'disconnected',
    'loginConnecting',
    'loginOpen',
    'clusterSelecting',
    'gameConnecting',
    'active',
    'loggingOut',
  ]);

  let fakeNow = 1000;
  const runtime = createSessionLifecycleRuntime({
    clock: () => fakeNow,
    initialNowMs: 1000,
    logoutDelayMs: 3000,
  });

  // Confirm initial snapshot is deeply frozen.
  const initSnap = runtime.getSnapshot();
  assert.equal(Object.isFrozen(runtime), true);
  assert.equal(Object.isFrozen(initSnap), true);
  assert.equal(Object.isFrozen(initSnap.session), true);
  assert.equal(Object.isFrozen(initSnap.inactivity), true);
  assert.equal(Object.isFrozen(initSnap.loopTimes), true);
  assert.equal(Object.isFrozen(initSnap.transitionLog), true);
  assert.equal(initSnap.state, 'disconnected');

  // Step 1: loginConnecting
  runtime.applyMessage('LoginConnecting');
  assert.equal(runtime.getSnapshot().state, 'loginConnecting');

  // Step 2: loginOpen
  runtime.applyMessage('LoginConnectionOpened');
  assert.equal(runtime.getSnapshot().state, 'loginOpen');

  // Step 3: LoginClientToken wire round-trip (with secret bytes that must never leak).
  const secretToken = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x13, 0x37, 0xca, 0xfe]);
  const tokenPkt = encodeLoginClientToken({
    token: secretToken,
    stationId: 42001,
    username: 'pilot_one',
  });
  assert.equal(parseLoginClientToken(tokenPkt).stationId, 42001);
  assert.equal(parseLoginSessionMessage(tokenPkt).username, 'pilot_one');
  assert.deepEqual(
    new Uint8Array(encodeSessionPacket({ type: 'LoginClientToken', token: secretToken, stationId: 42001, username: 'pilot_one' })),
    new Uint8Array(tokenPkt),
  );
  const tokRes = runtime.applyPacket(asOffsetView(tokenPkt));
  assert.equal(tokRes.applied, true);

  // Step 4: SetSessionKey wire round-trip (secret string must never leak).
  const secretKey = 'SUPER_SECRET_SESSION_KEY_99887766';
  const keyPkt = encodeSetSessionKey({ sessionKey: secretKey });
  assert.equal(parseSetSessionKey(keyPkt).sessionKey, secretKey);
  assert.deepEqual(
    new Uint8Array(encodeSessionPacket({ type: 'SetSessionKey', sessionKey: secretKey })),
    new Uint8Array(keyPkt),
  );
  const keyRes = runtime.applyPacket(asOffsetView(keyPkt));
  assert.equal(keyRes.applied, true);

  // Verify ZERO leakage of raw token bytes/hex or raw sessionKey anywhere in serialized snapshot.
  const snapAfterAuth = runtime.getSnapshot();
  const serialized = JSON.stringify(snapAfterAuth);
  assert.equal(serialized.includes(secretKey), false, 'raw sessionKey leaked into snapshot');
  assert.equal(serialized.includes('SUPER_SECRET'), false, 'partial sessionKey leaked into snapshot');
  assert.equal(serialized.includes('deadbeef'), false, 'token hex leaked into snapshot');
  assert.equal(serialized.includes('222,173,190,239'), false, 'token byte array leaked into snapshot');
  assert.equal(snapAfterAuth.session.hasToken, true);
  assert.equal(snapAfterAuth.session.tokenLength, 8);
  assert.equal(snapAfterAuth.session.tokenDisplay, '[REDACTED:8B]');
  assert.equal(snapAfterAuth.session.hasSessionKey, true);
  assert.equal(snapAfterAuth.session.sessionKeyLength, secretKey.length);
  assert.equal(snapAfterAuth.session.sessionKeyDisplay, `[REDACTED:${secretKey.length} chars]`);
  assert.equal(snapAfterAuth.session.stationId, 42001);
  assert.equal(snapAfterAuth.session.username, 'pilot_one');

  // Step 5: clusterSelecting -> gameConnecting -> active
  runtime.applyMessage('SelectCharacter');
  assert.equal(runtime.getSnapshot().state, 'clusterSelecting');

  runtime.applyMessage('ConnectionServerConnectionOpened');
  assert.equal(runtime.getSnapshot().state, 'gameConnecting');

  runtime.applyMessage('GameConnected');
  assert.equal(runtime.getSnapshot().state, 'active');
  assert.equal(runtime.getSnapshot().gameConnected, true);

  // Step 6: requestLogout -> cancelLogout -> requestLogout -> tick expiry -> disconnected
  fakeNow = 2000;
  const req1 = runtime.requestLogout();
  assert.equal(req1.ok, true);
  assert.equal(runtime.getSnapshot().state, 'loggingOut');
  assert.equal(runtime.getSnapshot().logout.remainingMs, 3000);

  const cancelRes = runtime.cancelLogout();
  assert.equal(cancelRes.ok, true);
  assert.equal(runtime.getSnapshot().state, 'active');

  runtime.requestLogout();
  assert.equal(runtime.getSnapshot().state, 'loggingOut');
  runtime.tick(4000);
  assert.equal(runtime.getSnapshot().state, 'loggingOut');
  assert.equal(runtime.getSnapshot().logout.remainingMs, 1000);

  const doneTick = runtime.tick(5000);
  assert.equal(doneTick.transitioned, true);
  assert.equal(runtime.getSnapshot().state, 'disconnected');
  assert.equal(runtime.getSnapshot().session.hasToken, false);
  assert.equal(runtime.getSnapshot().session.hasSessionKey, false);
  assert.equal(runtime.getSnapshot().session.tokenDisplay, '[NONE]');
  assert.equal(runtime.getSnapshot().session.sessionKeyDisplay, '[NONE]');
  assert.equal(runtime.getSnapshot().disconnectCount, 1);
});

test('LoginIncorrectClientId, CM_disconnect(517), LogoutMessage, ClientInactivityMessage, GalaxyLoopTimesResponse', () => {
  let fakeNow = 0;
  const runtime = createSessionLifecycleRuntime({
    clock: () => fakeNow,
    inactivityTimeoutMs: 10_000,
    inactivityWarningMs: 2_500,
    logoutDelayMs: 2_000,
    loopSampleWindow: 3,
    loopWarnMs: 50,
    loopCriticalMs: 150,
  });

  // LoginIncorrectClientId packet clears token and records mismatch error.
  runtime.applyMessage('LoginConnectionOpened');
  runtime.applyPacket(encodeLoginClientToken({ token: new Uint8Array([1, 2, 3, 4]), stationId: 9, username: 'alice' }));
  const badIdPkt = encodeLoginIncorrectClientId({
    serverId: 'corellia-01',
    serverApplicationVersion: '20100225-17:43',
  });
  assert.equal(parseLoginIncorrectClientId(badIdPkt).serverId, 'corellia-01');
  assert.deepEqual(
    new Uint8Array(encodeSessionPacket({ type: 'LoginIncorrectClientId', serverId: 'corellia-01', serverApplicationVersion: '20100225-17:43' })),
    new Uint8Array(badIdPkt),
  );
  runtime.applyPacket(asOffsetView(badIdPkt));
  const mismatchSnap = runtime.getSnapshot();
  assert.equal(mismatchSnap.state, 'disconnected');
  assert.equal(mismatchSnap.session.hasToken, false);
  assert.equal(mismatchSnap.clientIdMismatch.serverId, 'corellia-01');
  assert.equal(mismatchSnap.clientIdMismatch.serverApplicationVersion, '20100225-17:43');

  // Reconnect and test ClientInactivityMessage (obfuscated wire codec).
  runtime.applyMessage('GameConnected');
  assert.equal(runtime.getSnapshot().state, 'active');

  const inactTruePkt = encodeClientInactivityMessage({ inactive: true });
  assert.equal(parseClientInactivityMessage(inactTruePkt).type, CLIENT_INACTIVITY_WIRE_NAME);
  assert.deepEqual(
    new Uint8Array(encodeSessionPacket({ type: 'ClientInactivityMessage', inactive: true })),
    new Uint8Array(inactTruePkt),
  );
  runtime.applyPacket(asOffsetView(inactTruePkt));
  assert.equal(runtime.getSnapshot().inactivity.serverReportedInactive, true);
  assert.equal(runtime.getSnapshot().inactivity.warningActive, true);

  fakeNow = 8000;
  runtime.tick(8000);
  assert.equal(runtime.getSnapshot().inactivity.remainingMs, 2000);
  assert.equal(runtime.getSnapshot().inactivity.warningActive, true);

  const inactFalsePkt = encodeClientInactivityMessage({ inactive: false });
  runtime.applyPacket(inactFalsePkt);
  assert.equal(runtime.getSnapshot().inactivity.serverReportedInactive, false);
  assert.equal(runtime.getSnapshot().inactivity.remainingMs, 10_000);
  assert.equal(runtime.getSnapshot().inactivity.warningActive, false);

  // Trigger inactivity timeout deterministically.
  runtime.tick(18_000);
  assert.equal(runtime.getSnapshot().state, 'disconnected');
  assert.equal(runtime.getSnapshot().inactivity.timedOut, true);
  assert.equal(runtime.getSnapshot().lastCloseReason, 'InactivityTimeout');

  // Test CM_disconnect (517) inside ObjControllerMessage envelope.
  runtime.applyMessage('GameConnected');
  const emptyDisconnect = encodeDisconnect();
  assert.equal(parseDisconnect(emptyDisconnect).code, CONTROLLER_WAVE7_CODES.CM_disconnect);
  assert.equal(encodeSessionPacket({ type: 'CM_disconnect' }).byteLength, 0);
  const cmDisconnectPkt = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE,
    code: CONTROLLER_WAVE7_CODES.CM_disconnect,
    target: '1001',
    value: 0,
    rawPayload: emptyDisconnect,
  });
  const cmRes = runtime.applyPacket(asOffsetView(cmDisconnectPkt));
  assert.equal(cmRes.applied, true);
  assert.equal(cmRes.type, 'CM_disconnect');
  assert.equal(runtime.getSnapshot().state, 'disconnected');
  assert.equal(runtime.getSnapshot().lastCloseReason, 'CM_disconnect');

  // Test LogoutMessage wire packet enters loggingOut, second LogoutMessage finalizes disconnect.
  runtime.applyMessage('GameConnected');
  const logoutPkt = encodeLogoutMessage();
  assert.equal(parseLogoutMessage(logoutPkt).type, 'LogoutMessage');
  assert.deepEqual(new Uint8Array(encodeSessionPacket({ type: 'LogoutMessage' })), new Uint8Array(logoutPkt));
  runtime.applyPacket(asOffsetView(logoutPkt));
  assert.equal(runtime.getSnapshot().state, 'loggingOut');
  runtime.applyPacket(logoutPkt);
  assert.equal(runtime.getSnapshot().state, 'disconnected');
  assert.equal(runtime.getSnapshot().lastCloseReason, 'LogoutMessage');

  // Test GalaxyLoopTimesResponse rolling average/max/status over window of 3.
  const lt1 = buildGalaxyLoopTimesPacket(20, 15);
  assert.equal(parseGalaxyLoopTimesResponse(lt1).currentFrameMilliseconds, 20);
  runtime.applyPacket(asOffsetView(lt1));
  runtime.applyPacket(buildGalaxyLoopTimesPacket(80, 20));
  runtime.applyPacket(buildGalaxyLoopTimesPacket(200, 80));
  let loopSnap = runtime.getSnapshot().loopTimes;
  assert.equal(loopSnap.sampleCount, 3);
  assert.equal(loopSnap.currentFrameMs, 200);
  assert.equal(loopSnap.lastFrameMs, 80);
  assert.equal(loopSnap.avgFrameMs, 100);
  assert.equal(loopSnap.maxFrameMs, 200);
  assert.equal(loopSnap.status, 'critical');

  // Push 4th sample (evicts 20ms from rolling window of 3, keeps peak=200ms).
  runtime.applyPacket(buildGalaxyLoopTimesPacket(50, 200));
  loopSnap = runtime.getSnapshot().loopTimes;
  assert.equal(loopSnap.sampleCount, 4);
  assert.equal(loopSnap.avgFrameMs, 110);
  assert.equal(loopSnap.maxFrameMs, 200);
  assert.equal(loopSnap.peakFrameMs, 200);
  assert.equal(loopSnap.status, 'warn');
});

test('prototype-key, non-finite, malformed packet guards and reset()', () => {
  const runtime = createSessionLifecycleRuntime({ initialNowMs: 100 });
  assert.equal(DEFAULT_SESSION_LIFECYCLE_OPTS.inactivityTimeoutMs, 900_000);

  for (const key of ['__proto__', 'constructor', 'prototype', '', null, 123]) {
    assert.equal(runtime.applyMessage({ type: key }).applied, false);
  }
  assert.equal(runtime.tick(Number.NaN).ticked, false);
  assert.equal(runtime.tick(Number.POSITIVE_INFINITY).ticked, false);
  assert.equal(runtime.tick(-5).ticked, false);
  assert.equal(runtime.recordActivity(Number.NaN).ok, false);
  assert.equal(
    runtime.applyMessage({
      type: 'GalaxyLoopTimesResponse',
      currentFrameMilliseconds: Number.NaN,
      lastFrameMilliseconds: 10,
    }).applied,
    false,
  );
  assert.equal(
    runtime.applyMessage({
      type: 'GalaxyLoopTimesResponse',
      currentFrameMilliseconds: -1,
      lastFrameMilliseconds: 10,
    }).applied,
    false,
  );

  // Invalid / truncated / detached packet handling.
  assert.equal(runtime.applyPacket('not-bytes').invalid, true);
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2])).invalid, true);
  assert.equal(runtime.applyPacket(new Uint8Array([4, 0, 0x11, 0x22, 0x33, 0x44])).ignored, true);
  assert.ok(runtime.getSnapshot().stats.packetsInvalid >= 2);

  // Ensure Object.prototype was not polluted.
  assert.equal(({}).polluted, undefined);

  // Reset restores baseline state.
  runtime.applyMessage('GameConnected');
  runtime.reset();
  const afterReset = runtime.getSnapshot();
  assert.equal(afterReset.state, 'disconnected');
  assert.equal(afterReset.transitionLog.length, 0);
  assert.equal(afterReset.loopTimes.sampleCount, 0);
  assert.equal(afterReset.stats.packetsInvalid, 0);
  assert.equal(afterReset.nowMs, 100);
});

test('mountSessionLifecyclePanel renders pure DOM, handles buttons, redacts secrets, resists XSS, and destroys idempotently', () => {
  assert.equal(globalThis.document, undefined);

  const { container } = createMockDom();
  let fakeNow = 0;
  const runtime = createSessionLifecycleRuntime({
    clock: () => fakeNow,
    inactivityTimeoutMs: 60_000,
    inactivityWarningMs: 15_000,
    logoutDelayMs: 5_000,
  });

  const panel = mountSessionLifecyclePanel(container, runtime);
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'session-lifecycle');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'session-lifecycle');
  assert.equal(container.children.length, 1);

  const secretKey = 'DO_NOT_DISPLAY_KEY_XYZ';
  const xssUser = '<img src=x onerror=alert(1)>';
  runtime.applyMessage('LoginConnectionOpened');
  runtime.applyPacket(encodeLoginClientToken({
    token: new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05]),
    stationId: 777,
    username: xssUser,
  }));
  runtime.applyPacket(encodeSetSessionKey({ sessionKey: secretKey }));
  runtime.applyMessage('GameConnected');
  runtime.applyPacket(buildGalaxyLoopTimesPacket(42, 38));

  const fullText = panel.el.collectText();
  assert.match(fullText, /active/);
  assert.match(fullText, /\[REDACTED:5B\]/);
  assert.match(fullText, /\[REDACTED:22 chars\]/);
  assert.equal(fullText.includes(secretKey), false, 'UI leaked raw sessionKey');
  assert.match(fullText, /<img src=x onerror=alert\(1\)>/);
  assert.match(fullText, /Current: 42 ms/);

  // Test Logout / Cancel / Record Activity buttons.
  const logoutBtn = panel.el.queryByData('role', 'btn-logout')[0];
  const cancelBtn = panel.el.queryByData('role', 'btn-cancel-logout')[0];
  const activityBtn = panel.el.queryByData('role', 'btn-record-activity')[0];

  assert.equal(logoutBtn.disabled, false);
  assert.equal(cancelBtn.disabled, true);

  logoutBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().state, 'loggingOut');
  assert.equal(logoutBtn.disabled, true);
  assert.equal(cancelBtn.disabled, false);

  cancelBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().state, 'active');

  fakeNow = 50_000;
  runtime.tick(50_000);
  const inactBar = panel.el.queryByData('role', 'inactivity-bar')[0];
  assert.equal(inactBar.dataset.warning, 'true');

  activityBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().inactivity.remainingMs, 60_000);
  assert.equal(inactBar.dataset.warning, 'false');

  // Idempotent destroy removes element and stops updates.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  runtime.markDisconnected('after_destroy');
  assert.equal(panel.el.queryByData('role', 'fsm-state')[0].textContent, 'active');
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths, zero Math.random', () => {
  const rtSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-session-lifecycle.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-session-lifecycle.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-session-lifecycle.test.js'), 'utf8');

  const forbiddenSinks = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write\s*\(|eval\s*\(|new\s+Function\b)/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(forbiddenSinks.test(rtSrc), false, 'live-session-lifecycle.js contains unsafe sink');
  assert.equal(forbiddenSinks.test(uiSrc), false, 'parity-session-lifecycle.js contains unsafe sink');

  assert.equal(/['"]node:/.test(rtSrc), false, 'live-session-lifecycle.js imports node:*');
  assert.equal(/\bBuffer\b/.test(rtSrc), false, 'live-session-lifecycle.js references Buffer');
  assert.equal(/^\s*import\s+/m.test(uiSrc), false, 'parity-session-lifecycle.js must have zero imports');

  assert.equal(hostPathRe.test(rtSrc), false, 'live-session-lifecycle.js contains host path');
  assert.equal(hostPathRe.test(uiSrc), false, 'parity-session-lifecycle.js contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test contains host path');

  assert.equal(/\bMath\.random\s*\(/.test(rtSrc), false, 'live-session-lifecycle.js uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(uiSrc), false, 'parity-session-lifecycle.js uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test uses Math.random');
});
