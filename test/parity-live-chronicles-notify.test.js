import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_ICON_STYLES,
  encodeClientNotificationBoxMessage,
} from '../lib/parity/hud-messages.js';
import {
  encodeCreateSaga,
  CONTROLLER_WAVE3_CODES,
} from '../lib/parity/controller-wave3.js';
import {
  encodeOpenRatingWindow,
  encodeRatingFinished,
  CONTROLLER_WAVE6_CODES,
} from '../lib/parity/controller-wave6.js';
import {
  encodeCommPlayer,
  CONTROLLER_WAVE7_CODES,
} from '../lib/parity/controller-wave7.js';
import { encodeObjControllerMessage } from '../lib/parity/controller-messages.js';
import { encodeNewbieTutorialHighlightUIElement } from '../lib/parity/tutorial-holocron-messages.js';
import { CHAT_SYSTEM_FLAGS } from '../lib/parity/mail-misc-messages.js';
import {
  CHRONICLES_NOTIFY_LIMITS,
  CHRONICLES_RATING_BOUNDS,
  DEFAULT_NOTIFICATION_TTL_MS,
  createChroniclesNotifyRuntime,
} from '../lib/parity/live-chronicles-notify.js';
import { mountChroniclesNotifyPanel } from '../public/parity-chronicles-notify.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function buildChatSystemPacket({ flags, message, outOfBand = '' }) {
  const msgBytes = Buffer.from(message, 'utf16le');
  const oobBytes = Buffer.from(outOfBand, 'utf16le');
  const buf = Buffer.alloc(6 + 1 + 4 + msgBytes.length + 4 + oobBytes.length);
  let pos = 0;
  buf.writeUInt16LE(4, pos); pos += 2;
  buf.writeUInt32LE(opcode('ChatSystemMessage'), pos); pos += 4;
  buf.writeUInt8(flags, pos); pos += 1;
  buf.writeUInt32LE(message.length, pos); pos += 4;
  msgBytes.copy(buf, pos); pos += msgBytes.length;
  buf.writeUInt32LE(outOfBand.length, pos); pos += 4;
  oobBytes.copy(buf, pos);
  return buf;
}

function wrapController(code, rawPayload) {
  return encodeObjControllerMessage({
    code,
    target: '100001',
    value: 0,
    rawPayload,
  });
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.min = '';
      this.max = '';
      this.value = '';
      this.checked = false;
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
    listenerCount(type) {
      if (type) return this._listeners.get(type)?.size ?? 0;
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      return total;
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  function walk(node, predicate, out = []) {
    if (predicate(node)) out.push(node);
    for (const child of node.children ?? []) walk(child, predicate, out);
    return out;
  }

  return { doc, MockElement, walk };
}

test('applies real wire codecs: ClientNotificationBoxMessage, CM_createSaga, CM_openRatingWindow, CM_ratingFinished, ChatSystemMessage, Highlight, CM_commPlayer', () => {
  let now = 1000;
  const rt = createChroniclesNotifyRuntime({ clock: () => now });
  assert.equal(Object.isFrozen(rt), true);

  // ClientNotificationBoxMessage
  const notePkt = encodeClientNotificationBoxMessage({
    sequenceId: 42,
    player: '100001',
    contents: 'Server alert: Bazaar maintenance',
    useNotificationIcon: true,
    iconStyle: NOTIFICATION_ICON_STYLES.IS_EXCLAMATION,
    timeout: 5,
    channel: NOTIFICATION_CHANNELS.NC_HELP,
    sound: 'sound/ui_alert.snd',
  });
  const noteRes = rt.applyPacket(notePkt);
  assert.equal(noteRes.applied, true);
  assert.equal(noteRes.type, 'ClientNotificationBoxMessage');
  assert.equal(noteRes.snapshot.notifications.length, 1);
  assert.equal(noteRes.snapshot.notifications[0].sequenceId, 42);
  assert.equal(noteRes.snapshot.notifications[0].severity, 'warning');
  assert.equal(noteRes.snapshot.notifications[0].expiresAtMs, 6000);

  // Cancel single notification by sequenceId
  const cancelOne = encodeClientNotificationBoxMessage({
    sequenceId: 42,
    player: '100001',
    contents: '',
    useNotificationIcon: false,
    iconStyle: 0,
    timeout: 0,
    channel: NOTIFICATION_CHANNELS.NC_SPECIAL_CANCEL,
    sound: '',
  });
  const cancelRes = rt.applyPacket(cancelOne);
  assert.equal(cancelRes.applied, true);
  assert.equal(cancelRes.removed, 1);
  assert.equal(cancelRes.snapshot.notifications.length, 0);

  // CM_createSaga (1244)
  const sagaPayload = encodeCreateSaga({
    questName: 'Mos Eisley Bounty',
    questDescription: 'Track down the syndicate courier.',
    tasks: [{ taskType: 1, parameters: ['tatooine', 'mos_eisley'] }],
    rewards: '5000 credits',
    recipe: true,
    recipeOID: '9001',
    shareAmount: 250,
  });
  const sagaRes = rt.applyPacket(wrapController(CONTROLLER_WAVE3_CODES.CM_createSaga, sagaPayload));
  assert.equal(sagaRes.applied, true);
  assert.equal(sagaRes.type, 'CM_createSaga');
  assert.equal(sagaRes.snapshot.sagas.length, 1);
  assert.equal(sagaRes.snapshot.sagas[0].questName, 'Mos Eisley Bounty');
  assert.equal(sagaRes.snapshot.sagas[0].recipeOID, '9001');
  assert.equal(sagaRes.snapshot.sagas[0].tasks[0].parameters[1], 'mos_eisley');

  // CM_openRatingWindow (1245) & CM_ratingFinished (1246)
  const openRatingPayload = encodeOpenRatingWindow({
    title: 'Rate Mos Eisley Bounty',
    description: 'How did you enjoy this chronicle?',
  });
  const openRes = rt.applyPacket(wrapController(CONTROLLER_WAVE6_CODES.CM_openRatingWindow, openRatingPayload));
  assert.equal(openRes.applied, true);
  assert.equal(openRes.snapshot.ratingWindow.open, true);
  assert.equal(openRes.snapshot.ratingWindow.title, 'Rate Mos Eisley Bounty');

  const finishPayload = encodeRatingFinished({ value: 5 });
  const finishRes = rt.applyPacket(wrapController(CONTROLLER_WAVE6_CODES.CM_ratingFinished, finishPayload));
  assert.equal(finishRes.applied, true);
  assert.equal(finishRes.snapshot.ratingWindow.open, false);
  assert.equal(finishRes.snapshot.ratingWindow.lastFinishedCode, 5);
  assert.equal(finishRes.snapshot.ratingHistory.length, 1);

  // ChatSystemMessage (broadcast + credits notice)
  const sysPkt = buildChatSystemPacket({
    flags: CHAT_SYSTEM_FLAGS.BROADCAST,
    message: 'You received 2,500 credits from chronicle bonus.',
    outOfBand: 'oob-data',
  });
  const sysRes = rt.applyPacket(sysPkt);
  assert.equal(sysRes.applied, true);
  assert.equal(sysRes.snapshot.news.length, 1);
  assert.equal(sysRes.snapshot.news[0].isBroadcast, true);
  assert.equal(sysRes.snapshot.credits.length, 1);
  assert.equal(sysRes.snapshot.credits[0].amount, 2500);

  // NewbieTutorialHighlightUIElement
  const hlPkt = encodeNewbieTutorialHighlightUIElement({
    time: 4.5,
    widgetPath: 'Hud.Toolbar.Slot0',
  });
  const hlRes = rt.applyPacket(hlPkt);
  assert.equal(hlRes.applied, true);
  assert.equal(hlRes.snapshot.highlights.length, 1);
  assert.equal(hlRes.snapshot.highlights[0].expiresAtMs, 5500);

  // CM_commPlayer (1015)
  const commPayload = encodeCommPlayer({ id: '7777', text: 'Incoming transmission' });
  const commRes = rt.applyPacket(wrapController(CONTROLLER_WAVE7_CODES.CM_commPlayer, commPayload));
  assert.equal(commRes.applied, true);
  assert.ok(commRes.snapshot.news.some((n) => n.source === 'CM_commPlayer' && n.senderId === '7777'));

  // Cancel all notifications via NC_SPECIAL_CANCEL_ALL
  const cancelAllPkt = encodeClientNotificationBoxMessage({
    sequenceId: 0,
    player: '100001',
    contents: '',
    useNotificationIcon: false,
    iconStyle: 0,
    timeout: 0,
    channel: NOTIFICATION_CHANNELS.NC_SPECIAL_CANCEL_ALL,
    sound: '',
  });
  assert.equal(rt.applyPacket(cancelAllPkt).snapshot.notifications.length, 0);

  // Invalid / truncated packet fails closed without throwing
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])).applied, false);
  assert.equal(rt.applyPacket('not-bytes').applied, false);
});

test('deterministic TTL expiry, tick(), pure getSnapshot(nowMs), and deep-frozen snapshots', () => {
  let now = 5000;
  const rt = createChroniclesNotifyRuntime({ clock: () => now, defaultTtlMs: 3000 });
  const seen = [];
  const unsub = rt.subscribe((snap) => seen.push(snap));

  const sticky = rt.pushNotification({ title: 'Sticky', contents: 'Stay', sticky: true });
  assert.equal(sticky.ok, true);
  assert.equal(sticky.notification.expiresAtMs, null);

  const timed = rt.pushNotification({ title: 'Brief', contents: 'Fade', ttlMs: 2000 });
  assert.equal(timed.ok, true);
  assert.equal(timed.notification.expiresAtMs, 7000);

  rt.applyMessage({ type: 'NewbieTutorialHighlightUIElement', widgetPath: 'hud.map', time: 1.5 });

  // Pure getSnapshot(nowMs) filters without mutating internal state
  const futureSnap = rt.getSnapshot(8000);
  assert.equal(futureSnap.notifications.length, 1);
  assert.equal(futureSnap.notifications[0].title, 'Sticky');
  assert.equal(futureSnap.highlights.length, 0);
  assert.equal(rt.getSnapshot(5500).notifications.length, 2);

  // Deep frozen check
  assert.equal(Object.isFrozen(futureSnap), true);
  assert.equal(Object.isFrozen(futureSnap.notifications), true);
  assert.equal(Object.isFrozen(futureSnap.notifications[0]), true);
  assert.equal(Object.isFrozen(futureSnap.sagaDraft), true);
  assert.equal(Object.isFrozen(futureSnap.ratingWindow), true);
  assert.equal(Object.isFrozen(futureSnap.counts), true);

  // tick advances clock and emits only on expiry
  const eventsBefore = seen.length;
  now = 6400;
  const t1 = rt.tick(now);
  assert.equal(t1.expiredNotifications, 0);
  assert.equal(t1.expiredHighlights, 0);
  assert.equal(seen.length, eventsBefore);

  now = 6500;
  const t2 = rt.tick(now);
  assert.equal(t2.expiredHighlights, 1);
  assert.equal(t2.expiredNotifications, 0);
  assert.equal(seen.length, eventsBefore + 1);

  now = 7000;
  const t3 = rt.tick(now);
  assert.equal(t3.expiredNotifications, 1);
  assert.equal(t3.snapshot.notifications.length, 1);
  assert.equal(t3.snapshot.counts.expiredNotifications, 1);
  assert.equal(t3.snapshot.counts.expiredHighlights, 1);

  // Non-finite tick rejected without mutating clock
  const badTick = rt.tick(Number.NaN);
  assert.equal(badTick.ok, false);
  assert.equal(badTick.nowMs, 7000);

  unsub();
  unsub();
  const afterUnsub = seen.length;
  rt.clearNotifications();
  assert.equal(seen.length, afterUnsub);
  assert.equal(rt.getSnapshot().notifications.length, 0);
  assert.equal(DEFAULT_NOTIFICATION_TTL_MS, 10_000);
});

test('prototype-key guards, non-finite guards, rating bounds, and bounded caps', () => {
  const rt = createChroniclesNotifyRuntime({ maxNotifications: 3, maxNews: 3, maxRatings: 2 });

  const protoDraft = JSON.parse('{"questName":"ok","__proto__":{"polluted":true}}');
  assert.equal(rt.saveSagaDraft(protoDraft).ok, false);
  assert.equal(rt.saveSagaDraft({ constructor: { prototype: {} }, questName: 'bad' }).ok, false);
  assert.equal(rt.saveSagaDraft({ questName: 'x', shareAmount: Number.NaN }).ok, false);
  assert.equal(rt.saveSagaDraft({ questName: 'x', shareAmount: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.saveSagaDraft({ questName: 'Good Draft', shareAmount: 50, tasks: [{ taskType: 2, parameters: ['a'] }] }).ok, true);

  assert.equal(rt.pushNotification(JSON.parse('{"contents":"bad","__proto__":{"x":1}}')).ok, false);
  assert.equal(rt.pushNotification({ contents: 'bad', ttlMs: Number.NaN }).ok, false);
  assert.equal(rt.pushNotification({ contents: 'bad', ttlMs: -10 }).ok, false);
  assert.equal(rt.dismissNotification('__proto__').ok, false);
  assert.equal(rt.dismissNotification('constructor').ok, false);
  assert.equal(rt.dismissNotification(Number.NaN).ok, false);

  assert.equal(rt.applyMessage({ type: 'NewbieTutorialHighlightUIElement', widgetPath: 'x', time: Number.POSITIVE_INFINITY }).applied, false);
  assert.equal(rt.applyMessage({ type: 'NewbieTutorialHighlightUIElement', widgetPath: 'x', time: -1 }).applied, false);
  assert.equal(rt.applyMessage({ type: 'ClientNotificationBoxMessage', channel: 0, sequenceId: 1, timeout: Number.NaN }).applied, false);
  assert.equal(rt.applyMessage({ type: 'CreditsNotice', text: 'bad', amount: Number.POSITIVE_INFINITY }).applied, false);

  assert.equal(rt.submitRating(Number.NaN).ok, false);
  assert.equal(rt.submitRating(CHRONICLES_RATING_BOUNDS.min - 1).ok, false);
  assert.equal(rt.submitRating(CHRONICLES_RATING_BOUNDS.max + 1).ok, false);
  assert.equal(rt.submitRating(3.5).ok, false);
  assert.equal(rt.submitRating(4, 'Solid saga').ok, true);
  assert.equal(rt.submitRating(5, 'Great').ok, true);
  assert.equal(rt.submitRating(3, 'Trimmed oldest').ok, true);
  assert.equal(rt.getSnapshot().ratingHistory.length, 2);

  // Bounded notification cap
  for (let i = 0; i < 6; i += 1) {
    rt.pushNotification({ title: `T${i}`, contents: `Body ${i}` });
  }
  const snap = rt.getSnapshot();
  assert.equal(snap.notifications.length, 3);
  assert.equal(snap.notifications[0].title, 'T3');
  assert.equal(snap.notifications[2].title, 'T5');
  assert.ok(CHRONICLES_NOTIFY_LIMITS.maxNotifications >= 3);

  // Reset restores clean state
  const resetSnap = rt.reset();
  assert.equal(resetSnap.notifications.length, 0);
  assert.equal(resetSnap.ratingHistory.length, 0);
  assert.equal(resetSnap.sagaDraft.status, 'empty');
});

test('mountChroniclesNotifyPanel renders tabs, handles dismiss/clear/draft/rating, escapes XSS via textContent, and destroys idempotently', () => {
  const { doc, MockElement, walk } = createMockDom();
  const container = new MockElement('div');
  const rt = createChroniclesNotifyRuntime({ initialNowMs: 100 });

  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.pushNotification({ title: xssPayload, contents: `<script>${xssPayload}</script>` });
  rt.applyMessage({ type: 'CM_openRatingWindow', title: xssPayload, description: 'Rate safely' });
  rt.applyMessage({ type: 'ChatSystemMessage', flags: CHAT_SYSTEM_FLAGS.BROADCAST, message: `${xssPayload} 100 credits` });

  const panel = mountChroniclesNotifyPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'chronicles-notify');
  assert.equal(container.children.length, 1);

  // Verify tabs switch visibility
  const tabBtns = walk(panel.el, (n) => n.dataset?.role === 'tab');
  assert.equal(tabBtns.length, 3);
  tabBtns.find((b) => b.dataset.tab === 'chronicles').dispatchEvent('click');
  const panels = walk(panel.el, (n) => n.dataset?.role === 'tabpanel');
  assert.equal(panels.find((p) => p.dataset.tabPanel === 'chronicles').hidden, false);
  assert.equal(panels.find((p) => p.dataset.tabPanel === 'notifications').hidden, true);

  // Verify XSS stays plain textContent
  const toastTitle = walk(panel.el, (n) => n.className === 'swg-cn-toast-title')[0];
  assert.equal(toastTitle.textContent, xssPayload);

  // Save draft from UI
  const nameInput = walk(panel.el, (n) => n.dataset?.role === 'saga-name')[0];
  const descInput = walk(panel.el, (n) => n.dataset?.role === 'saga-description')[0];
  const shareInput = walk(panel.el, (n) => n.dataset?.role === 'saga-share')[0];
  const saveBtn = walk(panel.el, (n) => n.dataset?.role === 'save-saga')[0];
  nameInput.value = 'UI Draft Quest';
  descInput.value = 'Created via panel';
  shareInput.value = '125';
  saveBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().sagaDraft.questName, 'UI Draft Quest');
  assert.equal(rt.getSnapshot().sagaDraft.shareAmount, 125);

  // Submit rating from UI
  tabBtns.find((b) => b.dataset.tab === 'ratings-news').dispatchEvent('click');
  const ratingInput = walk(panel.el, (n) => n.dataset?.role === 'rating-input')[0];
  const commentInput = walk(panel.el, (n) => n.dataset?.role === 'rating-comment')[0];
  const submitRatingBtn = walk(panel.el, (n) => n.dataset?.role === 'submit-rating')[0];
  ratingInput.value = '5';
  commentInput.value = xssPayload;
  submitRatingBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().ratingHistory.length, 1);
  assert.equal(rt.getSnapshot().ratingHistory[0].rating, 5);

  // Dismiss notification from UI
  tabBtns.find((b) => b.dataset.tab === 'notifications').dispatchEvent('click');
  const dismissBtns = walk(panel.el, (n) => n.dataset?.role === 'dismiss-notification');
  assert.ok(dismissBtns.length >= 1);
  dismissBtns[0].dispatchEvent('click');

  // Clear remaining notifications
  const clearBtn = walk(panel.el, (n) => n.dataset?.role === 'clear-notifications')[0];
  clearBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().notifications.length, 0);

  // Destroy idempotently and verify zero listeners remain
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  const remaining = walk(panel.el, () => true).reduce((sum, n) => sum + n.listenerCount(), 0);
  assert.equal(remaining, 0);

  // update() after destroy is a no-op
  panel.update(rt.getSnapshot());
});

test('static checks: zero unsafe sinks in public/parity-chronicles-notify.js and zero Node deps/Buffer in lib/parity/live-chronicles-notify.js', () => {
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-chronicles-notify.js'), 'utf8');
  const uiForbidden = [
    ['innerHTML', /\binnerHTML\b/],
    ['outerHTML', /\bouterHTML\b/],
    ['insertAdjacentHTML', /\binsertAdjacentHTML\b/],
    ['document.write', /\bdocument\.write\b/],
    ['eval()', /\beval\s*\(/],
    ['new Function', /\bnew\s+Function\b/],
    ['process.', /\bprocess\./],
    ['node:', /['"]node:/],
  ];
  for (const [label, re] of uiForbidden) {
    assert.equal(re.test(uiSrc), false, `Found forbidden pattern ${label} in public UI`);
  }

  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-chronicles-notify.js'), 'utf8');
  const libForbidden = [
    ['node:', /['"]node:/],
    ['Buffer', /\bBuffer\b/],
    ['process.', /\bprocess\./],
    ['document.', /\bdocument\./],
    ['window.', /\bwindow\./],
    ['innerHTML', /\binnerHTML\b/],
    ['eval()', /\beval\s*\(/],
    ['new Function', /\bnew\s+Function\b/],
  ];
  for (const [label, re] of libForbidden) {
    assert.equal(re.test(libSrc), false, `Found forbidden pattern ${label} in lib runtime`);
  }
});
