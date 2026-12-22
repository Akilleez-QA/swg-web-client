import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { encodeObjControllerMessage } from '../lib/parity/controller-messages.js';
import {
  CONTROLLER_WAVE2_CODES,
  encodeSecureTrade,
} from '../lib/parity/controller-wave2.js';
import {
  TRADE_OPCODES,
  encodeAbortTradeMessage,
  encodeAcceptTransactionMessage,
  encodeAddItemMessage,
  encodeDenyTradeMessage,
  encodeGiveMoneyMessage,
  encodeRemoveItemMessage,
  encodeUnAcceptTransactionMessage,
  encodeVerifyTradeMessage,
  INT32_MAX,
} from '../lib/parity/trade-messages.js';
import { getParityControllerOwner } from '../lib/parity/index.js';
import {
  SECURE_TRADE_CM_CODE,
  SECURE_TRADE_MESSAGE_IDS,
  createSecureTradeHandshakeRuntime,
} from '../lib/parity/live-secure-trade-handshake.js';
import { mountSecureTradeHandshakePanel } from '../public/parity-secure-trade-handshake.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function wrapSecureTrade(tradeMessageId, initiator, recipient, value = 0) {
  const payload = encodeSecureTrade({ tradeMessageId, initiator, recipient });
  return encodeObjControllerMessage({
    code: CONTROLLER_WAVE2_CODES.CM_secureTrade,
    target: initiator,
    value,
    rawPayload: payload,
  });
}

function makeWireEmpty(name) {
  const buf = Buffer.alloc(6);
  buf.writeUInt16LE(1, 0);
  buf.writeUInt32LE(TRADE_OPCODES[name], 2);
  return buf;
}

function makeWireId(name, id) {
  const buf = Buffer.alloc(14);
  buf.writeUInt16LE(2, 0);
  buf.writeUInt32LE(TRADE_OPCODES[name], 2);
  buf.writeBigInt64LE(BigInt(id), 6);
  return buf;
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.hidden = false;
      this.disabled = false;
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
    removeAttribute(k) {
      this.attributes.delete(k);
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
    dispatchEvent(event) {
      const set = this._listeners.get(event.type);
      if (!set) return true;
      for (const fn of [...set]) {
        fn(event);
      }
      return true;
    }
    queryByRole(role) {
      if (this.dataset.role === role) return this;
      for (const child of this.children) {
        const found = child.queryByRole(role);
        if (found) return found;
      }
      return null;
    }
    allText() {
      let out = this.textContent || '';
      for (const child of this.children) {
        out += ` ${child.allText()}`;
      }
      return out;
    }
  }

  return {
    document: {
      createElement(tag) {
        return new MockElement(tag);
      },
    },
    container: new MockElement('div'),
  };
}

test('CM_secureTrade (277) is owned by controller-wave2 and full binary handshake round-trips cleanly', () => {
  assert.equal(SECURE_TRADE_CM_CODE, 277);
  assert.equal(getParityControllerOwner(277), 'controller-wave2');

  const rt = createSecureTradeHandshakeRuntime({
    selfId: '1001',
    nowMs: 1_000,
    timeoutMs: 30_000,
  });

  // 1. Incoming CM_secureTrade TMI_TradeRequested from partner 2002
  const reqPkt = wrapSecureTrade(SECURE_TRADE_MESSAGE_IDS.TMI_TradeRequested, '2002', '1001');
  const reqRes = rt.applyPacket(reqPkt);
  assert.equal(reqRes.applied, true);
  assert.equal(reqRes.snapshot.phase, 'incoming_request');
  assert.equal(reqRes.snapshot.partnerId, '2002');
  assert.equal(reqRes.snapshot.controllerOwner, 'controller-wave2');
  assert.ok(Object.isFrozen(reqRes.snapshot));
  assert.ok(Object.isFrozen(reqRes.snapshot.auditLog));

  // 2. Accept handshake by requestId
  const acceptHs = rt.acceptHandshake(reqRes.requestId);
  assert.equal(acceptHs.ok, true);
  assert.equal(acceptHs.command.code, 277);
  assert.equal(acceptHs.command.tradeMessageId, SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade);
  assert.equal(acceptHs.snapshot.phase, 'negotiating');

  // 3. Exchange binary wire packets: BeginTradeMessage, AddItemMessage, GiveMoneyMessage
  assert.equal(rt.applyPacket(makeWireId('BeginTradeMessage', '2002')).applied, true);
  assert.equal(rt.applyPacket(encodeAddItemMessage('5001')).applied, true);
  assert.equal(rt.applyPacket(encodeGiveMoneyMessage(2500)).applied, true);
  assert.equal(rt.addOfferedItem({ id: '6001', name: 'Krayt Tissue', quantity: 2 }).ok, true);
  assert.equal(rt.setOfferedCredits(750).ok, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.selfItems.length, 1);
  assert.equal(snap.partnerItems.length, 1);
  assert.equal(snap.selfCredits, 750);
  assert.equal(snap.partnerCredits, 2500);

  // 4. Mutual acceptance -> BeginVerificationMessage -> mutual Verify -> TradeCompleteMessage
  assert.equal(rt.toggleAccept().accepted, true);
  assert.equal(rt.applyPacket(encodeAcceptTransactionMessage()).applied, true);
  assert.equal(rt.getSnapshot().bothAccepted, true);

  const beginVerifyRes = rt.applyPacket(makeWireEmpty('BeginVerificationMessage'));
  assert.equal(beginVerifyRes.applied, true);
  assert.equal(beginVerifyRes.snapshot.phase, 'verifying');
  assert.equal(beginVerifyRes.snapshot.verifiedOfferRevision, beginVerifyRes.snapshot.offerRevision);

  // TradeCompleteMessage must fail before both sides verify
  assert.equal(rt.applyPacket(makeWireEmpty('TradeCompleteMessage')).applied, false);

  assert.equal(rt.confirmVerify().ok, true);
  assert.equal(rt.applyPacket(encodeVerifyTradeMessage()).applied, true);
  assert.equal(rt.getSnapshot().bothVerified, true);

  const doneRes = rt.applyPacket(makeWireEmpty('TradeCompleteMessage'));
  assert.equal(doneRes.applied, true);
  assert.equal(doneRes.snapshot.phase, 'completed');
  assert.equal(doneRes.snapshot.completedReceipt.selfCredits, 750);
  assert.equal(doneRes.snapshot.completedReceipt.partnerCredits, 2500);
  assert.equal(doneRes.snapshot.completedReceipt.selfItems[0].id, '6001');
  assert.equal(doneRes.snapshot.completedReceipt.partnerItems[0].id, '5001');
});

test('anti-scam invalidation resets mutual acceptance and demotes verifying back to negotiating', () => {
  const rt = createSecureTradeHandshakeRuntime({ selfId: '1001', nowMs: 5_000 });
  assert.equal(rt.initiateTrade('2002').ok, true);
  assert.equal(
    rt.applyPacket(wrapSecureTrade(SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade, '1001', '2002')).applied,
    true,
  );
  assert.equal(rt.addOfferedItem({ id: '7001', name: 'Rifle Barrel' }).ok, true);
  assert.equal(rt.toggleAccept().ok, true);
  assert.equal(rt.applyPacket(encodeAcceptTransactionMessage()).applied, true);
  assert.equal(rt.applyPacket(makeWireEmpty('BeginVerificationMessage')).applied, true);
  assert.equal(rt.confirmVerify().ok, true);
  assert.equal(rt.getSnapshot().phase, 'verifying');

  // Partner swaps out item during verification -> must demote and clear BOTH accept & verify flags!
  assert.equal(rt.applyPacket(encodeAddItemMessage('7002')).applied, true);
  let snap = rt.getSnapshot();
  assert.equal(snap.phase, 'negotiating');
  assert.equal(snap.selfAccepted, false);
  assert.equal(snap.partnerAccepted, false);
  assert.equal(snap.selfVerified, false);
  assert.equal(snap.partnerVerified, false);
  assert.equal(snap.antiScamInvalidations, 1);

  // Re-accept & enter verifying, then partner changes credits -> must demote again!
  assert.equal(rt.toggleAccept().ok, true);
  assert.equal(rt.applyPacket(encodeAcceptTransactionMessage()).applied, true);
  assert.equal(rt.applyPacket(makeWireEmpty('BeginVerificationMessage')).applied, true);
  assert.equal(rt.applyPacket(encodeGiveMoneyMessage(1)).applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.phase, 'negotiating');
  assert.equal(snap.bothAccepted, false);
  assert.equal(snap.antiScamInvalidations, 2);

  // Partner removes item -> revision advances & clears acceptance
  assert.equal(rt.toggleAccept().ok, true);
  assert.equal(rt.applyPacket(encodeAcceptTransactionMessage()).applied, true);
  assert.equal(rt.applyPacket(encodeRemoveItemMessage('7002')).applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.bothAccepted, false);
  assert.equal(snap.partnerItems.length, 0);

  // Partner UnAcceptTransactionMessage and AddItemFailedMessage
  assert.equal(rt.toggleAccept().ok, true);
  assert.equal(rt.applyPacket(encodeAcceptTransactionMessage()).applied, true);
  assert.equal(rt.applyPacket(makeWireEmpty('BeginVerificationMessage')).applied, true);
  assert.equal(rt.applyPacket(encodeUnAcceptTransactionMessage()).applied, true);
  assert.equal(rt.getSnapshot().phase, 'negotiating');
  assert.equal(rt.applyPacket(makeWireId('AddItemFailedMessage', '7001')).applied, true);
  assert.equal(rt.getSnapshot().selfItems.length, 0);
});

test('CM_secureTrade denials, reversed request, timeout via injectable nowMs, bounds & prototype guards', () => {
  const rt = createSecureTradeHandshakeRuntime({
    selfId: '1001',
    nowMs: 10_000,
    timeoutMs: 5_000,
    maxCredits: 10_000,
  });

  // Self trade rejected
  assert.equal(rt.initiateTrade('1001').ok, false);
  assert.equal(rt.initiateTrade('1001').error, 'selfTrade');

  // Denied busy
  assert.equal(rt.initiateTrade('2002').ok, true);
  const busyRes = rt.applyPacket(
    wrapSecureTrade(SECURE_TRADE_MESSAGE_IDS.TMI_DeniedPlayerBusy, '1001', '2002'),
  );
  assert.equal(busyRes.applied, true);
  assert.equal(busyRes.snapshot.phase, 'denied');
  assert.equal(busyRes.snapshot.endReason, 'busy');

  // Reversed request -> incoming_request
  const revRes = rt.applyPacket(
    wrapSecureTrade(SECURE_TRADE_MESSAGE_IDS.TMI_RequestTradeReversed, '1001', '3003'),
  );
  assert.equal(revRes.applied, true);
  assert.equal(revRes.snapshot.phase, 'incoming_request');
  assert.equal(revRes.snapshot.partnerId, '3003');

  // Timeout via injectable tick(nowMs)
  assert.equal(rt.tick(12_000).timedOut, false);
  assert.equal(rt.getSnapshot(12_000).remainingMs, 3_000);
  const timeoutRes = rt.tick(15_000);
  assert.equal(timeoutRes.timedOut, true);
  assert.equal(timeoutRes.snapshot.phase, 'timed_out');
  assert.equal(timeoutRes.snapshot.endReason, 'timeout');

  // Non-finite tick rejected
  assert.equal(rt.tick(Number.NaN).ok, false);
  assert.equal(rt.tick(Number.POSITIVE_INFINITY).ok, false);

  // Start trade & test credit bounds, DenyTradeMessage, AbortTradeMessage, prototype guards
  assert.equal(rt.initiateTrade('4004').ok, true);
  assert.equal(
    rt.applyPacket(wrapSecureTrade(SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade, '1001', '4004')).applied,
    true,
  );
  assert.equal(rt.setOfferedCredits(-1).ok, false);
  assert.equal(rt.setOfferedCredits(Number.NaN).ok, false);
  assert.equal(rt.setOfferedCredits(1.5).ok, false);
  assert.equal(rt.setOfferedCredits(10_001).ok, false);
  assert.equal(rt.setOfferedCredits(INT32_MAX).ok, false);
  assert.equal(rt.setOfferedCredits(10_000).ok, true);

  // Prototype pollution keys rejected
  const protoMsg = JSON.parse('{"type":"AddItemMessage","itemId":"9999","__proto__":{"polluted":true}}');
  assert.equal(rt.applyMessage(protoMsg).applied, false);
  assert.equal(rt.applyMessage(protoMsg).error, 'forbiddenKey');
  const protoItem = JSON.parse('{"id":"9998","name":"Bad","constructor":{"x":1}}');
  assert.equal(rt.addOfferedItem(protoItem).ok, false);
  assert.equal(rt.addOfferedItem(protoItem).error, 'forbiddenKey');

  // DenyTradeMessage resets negotiating approvals
  assert.equal(rt.toggleAccept().ok, true);
  assert.equal(rt.applyPacket(encodeDenyTradeMessage()).applied, true);
  assert.equal(rt.getSnapshot().selfAccepted, false);

  // Non-finite ObjControllerMessage float rejected
  const badFloat = Buffer.from(
    wrapSecureTrade(SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade, '1001', '4004', 0),
  );
  badFloat.writeFloatLE(Number.NaN, 22);
  assert.equal(rt.applyPacket(badFloat).error, 'nonFinite');

  // AbortTradeMessage clears state
  assert.equal(rt.applyPacket(encodeAbortTradeMessage()).applied, true);
  assert.equal(rt.getSnapshot().phase, 'aborted');
  assert.equal(rt.getSnapshot().selfCredits, 0);

  // Deep-frozen snapshot check
  assert.throws(() => {
    rt.getSnapshot().phase = 'tampered';
  });
  assert.throws(() => {
    rt.getSnapshot().auditLog.push({ hacked: true });
  });

  // Reset returns clean idle state
  const resetSnap = rt.reset();
  assert.equal(resetSnap.phase, 'idle');
  assert.equal(resetSnap.partnerId, null);
  assert.equal(resetSnap.auditLog.length, 0);

  // Unrelated packet ignored cleanly
  const unrelated = Buffer.alloc(6);
  unrelated.writeUInt16LE(1, 0);
  unrelated.writeUInt32LE(opcode('ClientLogout'), 2);
  assert.equal(rt.applyPacket(unrelated).applied, false);
});

test('panel mounts two-pane DOM, handles buttons, neutralizes XSS via textContent, and destroys idempotently', () => {
  const { document, container } = createMockDom();
  const rt = createSecureTradeHandshakeRuntime({ selfId: '1001', nowMs: 100 });
  const panel = mountSecureTradeHandshakePanel(container, rt, { document });

  assert.equal(panel.el.dataset.parityFeature, 'secure-trade-handshake');
  assert.equal(container.children.length, 1);

  const acceptBtn = panel.el.queryByRole('btn-accept');
  const verifyBtn = panel.el.queryByRole('btn-verify');
  const abortBtn = panel.el.queryByRole('btn-abort');
  const banner = panel.el.queryByRole('anti-scam-banner');

  assert.equal(acceptBtn.disabled, true);
  assert.equal(verifyBtn.disabled, true);
  assert.equal(abortBtn.disabled, true);

  // Start trade with XSS-like item name and reason
  rt.initiateTrade('2002');
  rt.applyPacket(wrapSecureTrade(SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade, '1001', '2002'));
  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.addOfferedItem({ id: '8888', name: xssPayload, quantity: 3 });

  assert.equal(acceptBtn.disabled, false);
  assert.equal(verifyBtn.disabled, true);
  assert.equal(abortBtn.disabled, false);

  const renderedText = panel.el.queryByRole('self-items').allText();
  assert.ok(renderedText.includes('<img src=x onerror=alert(1)> x3'));

  // Accept button triggers runtime.toggleAccept()
  acceptBtn.dispatchEvent({ type: 'click' });
  assert.equal(rt.getSnapshot().selfAccepted, true);
  assert.equal(acceptBtn.textContent, 'Unaccept');

  // Partner accepts & enters verifying
  rt.applyPacket(encodeAcceptTransactionMessage());
  rt.applyPacket(makeWireEmpty('BeginVerificationMessage'));
  assert.equal(verifyBtn.disabled, false);

  // Anti-scam banner shows when partner changes offer during verify
  rt.applyPacket(encodeGiveMoneyMessage(500));
  assert.equal(banner.hidden, false);
  assert.ok(banner.textContent.includes('Anti-scam reset:'));

  // Re-accept, begin verify, click Verify button
  acceptBtn.dispatchEvent({ type: 'click' });
  rt.applyPacket(encodeAcceptTransactionMessage());
  rt.applyPacket(makeWireEmpty('BeginVerificationMessage'));
  verifyBtn.dispatchEvent({ type: 'click' });
  assert.equal(rt.getSnapshot().selfVerified, true);

  // Abort button aborts trade
  abortBtn.dispatchEvent({ type: 'click' });
  assert.equal(rt.getSnapshot().phase, 'aborted');

  // Idempotent destroy removes element and unsubscribes
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);

  // Subsequent runtime updates do not throw or re-attach
  rt.reset();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static hygiene: zero unsafe sinks, zero Node built-ins/Buffer, zero forbidden brand string', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-secure-trade-handshake.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-secure-trade-handshake.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-secure-trade-handshake.test.js'), 'utf8');

  // Zero unsafe DOM/eval sinks in public panel
  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(sink), false, `public panel must not use ${sink}`);
  }

  // Zero Node-only dependencies in lib runtime and public panel
  for (const [label, src] of [
    ['lib/parity/live-secure-trade-handshake.js', libSrc],
    ['public/parity-secure-trade-handshake.js', uiSrc],
  ]) {
    assert.equal(/['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(/\bprocess\./.test(src), false, `${label} must not reference process.*`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${label} must not call require()`);
  }

  // Enforce repo brand hygiene across all 3 created files
  const banned = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  assert.equal(banned.test(libSrc), false);
  assert.equal(banned.test(uiSrc), false);
  assert.equal(banned.test(testSrc), false);
});
