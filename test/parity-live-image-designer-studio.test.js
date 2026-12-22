import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import { OBJECT_TAGS, BASELINE_PACKAGE_IDS } from '../lib/parity/object-baselines.js';
import { SAFE_KEY_RE, SAFE_SLOT_RE } from '../lib/parity/ui-mediators.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  IMAGE_DESIGNER_CREO_TAG,
  IMAGE_DESIGNER_CUSTOMIZATION_SLOTS,
  IMAGE_DESIGNER_SLOT_DEFS,
  IMAGE_DESIGNER_STAT_KEYS,
  IMAGE_DESIGNER_SESSION_PHASES,
  IMAGE_DESIGNER_SPECIES,
  IMAGE_DESIGNER_SPECIES_IDS,
  IMAGE_DESIGNER_LIMITS,
  parseImageDesignerCreoPacket,
  createImageDesignerStudioRuntime,
} from '../lib/parity/live-image-designer-studio.js';
import { mountImageDesignerStudioPanel } from '../public/parity-image-designer-studio.js';

function makeMockDocument() {
  class MockNode {
    constructor(tagName) {
      this.tagName = String(tagName || '').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.dataset = {};
      this.attributes = new Map();
      this.style = {};
      this._listeners = new Map();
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
    addEventListener(event, handler) {
      if (!this._listeners.has(event)) this._listeners.set(event, new Set());
      this._listeners.get(event).add(handler);
    }
    removeEventListener(event, handler) {
      const set = this._listeners.get(event);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) this._listeners.delete(event);
    }
    dispatchEvent(event) {
      const type = typeof event === 'string' ? event : event.type;
      const set = this._listeners.get(type);
      if (!set) return;
      for (const handler of [...set]) {
        handler({ type, target: this, currentTarget: this });
      }
    }
    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) {
        child.findAll(predicate, out);
      }
      return out;
    }
    totalListeners() {
      let count = 0;
      for (const set of this._listeners.values()) count += set.size;
      for (const child of this.children) count += child.totalListeners();
      return count;
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
}

function makeEmptyObjectDelta(targetId, wireTag, packageId = BASELINE_PACKAGE_IDS.SHARED_NP) {
  const bytes = new Uint8Array(25);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 5, true);
  view.setUint32(2, opcode('DeltasMessage'), true);
  view.setBigInt64(6, BigInt(targetId), true);
  for (let i = 0; i < 4; i += 1) {
    bytes[14 + i] = wireTag.charCodeAt(i);
  }
  bytes[18] = packageId;
  view.setUint32(19, 2, true);
  view.setUint16(23, 0, true);
  return bytes;
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Snapshot object must be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('parity wiring: CREO tag, ui-mediators regexes, and index object dispatch', () => {
  assert.equal(IMAGE_DESIGNER_CREO_TAG, OBJECT_TAGS.CREO);
  assert.equal(IMAGE_DESIGNER_CREO_TAG, 'OERC');
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO), true);
  assert.equal(SAFE_KEY_RE.test('designer-1'), true);
  assert.equal(SAFE_SLOT_RE.test('hair'), true);
  assert.deepEqual(IMAGE_DESIGNER_CUSTOMIZATION_SLOTS, ['hair', 'skin', 'makeup', 'body', 'height', 'eye']);
  assert.equal(IMAGE_DESIGNER_SLOT_DEFS.length, 6);
  assert.equal(IMAGE_DESIGNER_STAT_KEYS.length, 9);
  assert.equal(IMAGE_DESIGNER_SESSION_PHASES.includes('timed_out'), true);
  assert.ok(IMAGE_DESIGNER_SPECIES_IDS.length >= 10);
  assert.ok(IMAGE_DESIGNER_LIMITS.studioTentBonusPercent > 0);

  const creoPkt = makeEmptyObjectDelta(4242, OBJECT_TAGS.CREO);
  const parsed = parseImageDesignerCreoPacket(creoPkt);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.wireTag, 'OERC');
  assert.equal(parsed.isSharedPackage, true);
  assertDeepFrozen(parsed.message);

  const tanoPkt = makeEmptyObjectDelta(4243, OBJECT_TAGS.TANO);
  const rejected = parseImageDesignerCreoPacket(tanoPkt);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'unexpected_tag');

  assert.equal(parseImageDesignerCreoPacket(null).ok, false);
});

test('runtime exposes exact frozen API and starts deterministically at 0ms', () => {
  const rt = createImageDesignerStudioRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(
    Object.keys(rt).sort(),
    [
      'acceptClient',
      'acceptDesigner',
      'cancelSession',
      'completeSession',
      'getSnapshot',
      'reset',
      'setCustomizationSlot',
      'setOfferFee',
      'setStatAllocation',
      'startSession',
      'subscribe',
      'tick',
    ].sort(),
  );

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.phase, 'idle');
  assert.equal(snap.creoTag, 'OERC');
  assert.equal(snap.stats.conserved, true);
  assert.equal(snap.stats.allocatedTotal, snap.stats.poolTotal);
  assertDeepFrozen(snap);
});

test('customization slots enforce species support, ranges, and integer checks', () => {
  const rt = createImageDesignerStudioRuntime({ initialNowMs: 100 });
  assert.equal(rt.setCustomizationSlot('hair', 3).code, 'no_active_session');

  assert.equal(rt.startSession({ species: 'trandoshan' }).ok, true);
  const hairUnsupported = rt.setCustomizationSlot('hair', 1);
  assert.equal(hairUnsupported.ok, false);
  assert.equal(hairUnsupported.code, 'slot_unsupported_for_species');

  assert.equal(rt.setCustomizationSlot('skin', 15).ok, true);
  assert.equal(rt.setCustomizationSlot('skin', 999).code, 'out_of_range');
  assert.equal(rt.setCustomizationSlot('skin', 12.5).code, 'must_be_integer');
  assert.equal(rt.setCustomizationSlot('height', 1.15).ok, true);
  assert.equal(rt.setCustomizationSlot('height', 2.0).code, 'out_of_range');
  assert.equal(rt.setCustomizationSlot('eye', 5).ok, true);
  assert.equal(rt.setCustomizationSlot('body', 70).ok, true);
  assert.equal(rt.setCustomizationSlot('makeup', 4).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.customization.staged.skin, 15);
  assert.equal(snap.customization.staged.height, 1.15);
  assert.equal(snap.customization.staged.eye, 5);
  assert.equal(snap.customization.staged.body, 70);
  assert.equal(snap.customization.staged.makeup, 4);
  assert.equal(snap.customization.dirtySlots.includes('skin'), true);

  assert.equal(rt.cancelSession('switch species').ok, true);
  assert.equal(rt.startSession({ species: 'wookiee' }).ok, true);
  assert.equal(rt.setCustomizationSlot('makeup', 1).code, 'slot_unsupported_for_species');
  assert.equal(rt.setCustomizationSlot('height', 1.0).code, 'out_of_range');
  assert.equal(rt.setCustomizationSlot('height', 1.35).ok, true);
  assert.equal(IMAGE_DESIGNER_SPECIES.wookiee.slots.height.min, 1.15);
});

test('classic 9-stat HAM migration enforces exact total point conservation', () => {
  const rt = createImageDesignerStudioRuntime({ poolTotal: 4500 });
  assert.equal(rt.startSession({ species: 'human' }).ok, true);

  const mismatch = rt.setStatAllocation({
    health: 600,
    strength: 500,
    constitution: 500,
    action: 500,
    quickness: 500,
    stamina: 500,
    mind: 500,
    focus: 500,
    willpower: 500,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'pool_mismatch');
  assert.equal(mismatch.delta, 100);
  assert.equal(rt.getSnapshot().stats.staged.health, 500);

  const belowFloor = rt.setStatAllocation({
    health: 950,
    strength: 50,
    constitution: 500,
    action: 500,
    quickness: 500,
    stamina: 500,
    mind: 500,
    focus: 500,
    willpower: 500,
  });
  assert.equal(belowFloor.ok, false);
  assert.equal(belowFloor.code, 'stat_out_of_range');

  const valid = rt.setStatAllocation({
    health: 800,
    strength: 400,
    constitution: 600,
    action: 400,
    quickness: 400,
    stamina: 400,
    mind: 500,
    focus: 500,
    willpower: 500,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.allocatedTotal, 4500);
  const snap = rt.getSnapshot();
  assert.equal(snap.stats.conserved, true);
  assert.equal(snap.stats.deltas.health, 300);
  assert.equal(snap.stats.deltas.strength, -100);
  assert.equal(snap.stats.deltas.constitution, 100);
});

test('dual-consent resets on edit, escrow settles with studio tent bonus on complete', () => {
  const rt = createImageDesignerStudioRuntime({ clientCredits: 5000 });
  assert.equal(rt.startSession({
    species: 'human',
    inStudioTent: true,
    designerName: 'Aayla',
    clientName: 'Han',
  }).ok, true);

  assert.equal(rt.setOfferFee(2000).ok, true);
  assert.equal(rt.getSnapshot().economy.escrowCredits, 2000);
  assert.equal(rt.getSnapshot().economy.availableClientCredits, 3000);
  assert.equal(rt.getSnapshot().economy.projectedBonusCredits, 500);

  assert.equal(rt.acceptDesigner().ok, true);
  assert.equal(rt.acceptClient().ok, true);
  assert.equal(rt.getSnapshot().consent.readyToComplete, true);

  // Appearance edit resets both approvals
  assert.equal(rt.setCustomizationSlot('hair', 12).ok, true);
  assert.equal(rt.getSnapshot().consent.designerAccepted, false);
  assert.equal(rt.getSnapshot().consent.clientAccepted, false);
  assert.equal(rt.completeSession().code, 'consent_required');

  // Stat migration edit resets both approvals
  assert.equal(rt.acceptDesigner().ok, true);
  assert.equal(rt.acceptClient().ok, true);
  assert.equal(rt.setStatAllocation({
    health: 600,
    strength: 400,
    constitution: 500,
    action: 500,
    quickness: 500,
    stamina: 500,
    mind: 500,
    focus: 500,
    willpower: 500,
  }).ok, true);
  assert.equal(rt.getSnapshot().consent.designerAccepted, false);
  assert.equal(rt.getSnapshot().consent.clientAccepted, false);

  // Fee edit resets both approvals
  assert.equal(rt.acceptDesigner().ok, true);
  assert.equal(rt.acceptClient().ok, true);
  assert.equal(rt.setOfferFee(1000).ok, true);
  assert.equal(rt.getSnapshot().consent.designerAccepted, false);
  assert.equal(rt.getSnapshot().consent.clientAccepted, false);
  assert.equal(rt.setOfferFee(999999).code, 'insufficient_credits');

  // Final dual consent & complete
  assert.equal(rt.acceptDesigner().ok, true);
  assert.equal(rt.acceptClient().ok, true);
  const done = rt.completeSession();
  assert.equal(done.ok, true);
  assert.equal(done.paidFee, 1000);
  assert.equal(done.bonusCredits, 250);
  assert.equal(done.designerPayout, 1250);
  assert.equal(done.clientCredits, 4000);

  const snap = rt.getSnapshot();
  assert.equal(snap.phase, 'completed');
  assert.equal(snap.customization.committed.hair, 12);
  assert.equal(snap.stats.committed.health, 600);
  assert.equal(snap.economy.escrowCredits, 0);
  assert.equal(snap.economy.totalDesignerEarned, 1250);
  assert.equal(snap.economy.completedSessions, 1);
  assertDeepFrozen(snap);
});

test('monotonic tick(nowMs) handles session timeout, cancel refund, and reset', () => {
  let clockMs = 1000;
  const rt = createImageDesignerStudioRuntime({
    clock: () => clockMs,
    initialNowMs: 1000,
    clientCredits: 2500,
  });

  assert.equal(rt.startSession({ timeoutMs: 5000 }).ok, true);
  assert.equal(rt.setOfferFee(1000).ok, true);

  // Backwards tick clamps monotonically
  const back = rt.tick(500);
  assert.equal(back.ok, true);
  assert.equal(back.clamped, true);
  assert.equal(back.nowMs, 1000);
  assert.equal(rt.tick(Number.NaN).code, 'invalid_time');
  assert.equal(rt.tick(Number.POSITIVE_INFINITY).code, 'invalid_time');

  // Advance before expiry
  const mid = rt.tick(4000);
  assert.equal(mid.timedOut, false);
  assert.equal(mid.remainingMs, 2000);

  // Advance past expiry
  const exp = rt.tick(6000);
  assert.equal(exp.timedOut, true);
  assert.equal(exp.phase, 'timed_out');
  assert.equal(rt.getSnapshot().economy.escrowCredits, 0);
  assert.equal(rt.getSnapshot().economy.clientCredits, 2500);

  // Cancel refunds escrow and reverts staged edits
  clockMs = 7000;
  assert.equal(rt.startSession({ timeoutMs: 5000 }).ok, true);
  assert.equal(rt.setCustomizationSlot('skin', 42).ok, true);
  assert.equal(rt.setOfferFee(500).ok, true);
  const cancelled = rt.cancelSession('changed mind');
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.refundedCredits, 500);
  assert.equal(rt.getSnapshot().phase, 'cancelled');
  assert.equal(rt.getSnapshot().customization.staged.skin, IMAGE_DESIGNER_SPECIES.human.slots.skin.defaultValue);
  assert.equal(rt.getSnapshot().economy.escrowCredits, 0);

  // Reset returns to clean idle state
  assert.equal(rt.reset().ok, true);
  assert.equal(rt.getSnapshot().phase, 'idle');
  assert.equal(rt.getSnapshot().history.length, 0);
});

test('prototype-key and non-finite guards reject hostile inputs', () => {
  const rt = createImageDesignerStudioRuntime();

  const evilStart = Object.create(null);
  Object.defineProperty(evilStart, '__proto__', { value: { polluted: true }, enumerable: true });
  assert.equal(rt.startSession(evilStart).code, 'forbidden_key');

  assert.equal(rt.startSession({ designerId: '__proto__' }).code, 'invalid_id');
  assert.equal(rt.startSession({ timeoutMs: Number.NaN }).code, 'invalid_timeout');
  assert.equal(rt.startSession({ clientCredits: Number.POSITIVE_INFINITY }).code, 'invalid_credits');
  assert.equal(rt.startSession().ok, true);

  assert.equal(rt.setCustomizationSlot('__proto__', 1).code, 'invalid_slot');
  assert.equal(rt.setCustomizationSlot('constructor', 1).code, 'invalid_slot');
  assert.equal(rt.setCustomizationSlot('prototype', 1).code, 'invalid_slot');
  assert.equal(rt.setCustomizationSlot('hair', Number.NaN).code, 'invalid_value');
  assert.equal(rt.setCustomizationSlot('hair', Number.POSITIVE_INFINITY).code, 'invalid_value');

  const evilStats = Object.create(null);
  Object.defineProperty(evilStats, 'prototype', { value: 1, enumerable: true });
  assert.equal(rt.setStatAllocation(evilStats).code, 'forbidden_key');
  assert.equal(rt.setStatAllocation({ unknown_stat: 500 }).code, 'unknown_stat');
  assert.equal(rt.setStatAllocation({ health: Number.NaN }).code, 'invalid_stat_value');

  assert.equal(rt.setOfferFee(Number.NaN).code, 'invalid_fee');
  assert.equal(rt.setOfferFee(Number.POSITIVE_INFINITY).code, 'invalid_fee');
  assert.equal(rt.setOfferFee(-10).code, 'fee_out_of_range');
  assert.equal(({}).polluted, undefined);
});

test('UI panel mounts 3 tabs, renders XSS strictly via textContent, updates state, and destroys idempotently', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createImageDesignerStudioRuntime({ clientCredits: 5000 });
  const xssPayload = '<img src=x onerror=alert(1)>';
  const actions = [];

  const panel = mountImageDesignerStudioPanel(container, rt, {
    document: doc,
    onAction: (res) => actions.push(res),
  });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'image-designer-studio');
  assert.equal(container.children.length, 1);

  const tabButtons = panel.el.findAll((n) => n.dataset.role === 'tab-button');
  assert.deepEqual(tabButtons.map((b) => b.textContent), ['Appearance', 'Stat Migration', 'Session & Fee']);
  for (const btn of tabButtons) {
    btn.dispatchEvent('click');
    assert.equal(btn.dataset.active, 'true');
  }

  // Start session via UI with XSS names & studio tent checked
  panel.el.findAll((n) => n.dataset.role === 'designer-name-input')[0].value = xssPayload;
  panel.el.findAll((n) => n.dataset.role === 'client-name-input')[0].value = '<script>alert(2)</script>';
  panel.el.findAll((n) => n.dataset.role === 'studio-tent-checkbox')[0].checked = true;
  panel.el.findAll((n) => n.dataset.role === 'start-session-button')[0].dispatchEvent('click');

  const meta = panel.el.findAll((n) => n.dataset.role === 'session-meta')[0];
  assert.equal(meta.textContent.includes(xssPayload), true);
  assert.equal(meta.textContent.includes('<script>alert(2)</script>'), true);

  // Edit hair slot via UI
  const hairInput = panel.el.findAll((n) => n.dataset.role === 'slot-input' && n.dataset.slot === 'hair')[0];
  hairInput.value = '7';
  panel.el.findAll((n) => n.dataset.role === 'slot-apply-button' && n.dataset.slot === 'hair')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().customization.staged.hair, 7);

  // Set offer fee & dual-consent complete via UI
  panel.el.findAll((n) => n.dataset.role === 'fee-input')[0].value = '800';
  panel.el.findAll((n) => n.dataset.role === 'set-fee-button')[0].dispatchEvent('click');
  panel.el.findAll((n) => n.dataset.role === 'accept-designer-button')[0].dispatchEvent('click');
  panel.el.findAll((n) => n.dataset.role === 'accept-client-button')[0].dispatchEvent('click');
  panel.el.findAll((n) => n.dataset.role === 'complete-session-button')[0].dispatchEvent('click');

  assert.equal(rt.getSnapshot().phase, 'completed');
  assert.equal(rt.getSnapshot().economy.totalDesignerEarned, 1000);
  assert.ok(actions.length >= 5);

  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static purity and branding checks across all 3 new files', () => {
  const libSrc = readFileSync(fileURLToPath(new URL('../lib/parity/live-image-designer-studio.js', import.meta.url)), 'utf8');
  const uiSrc = readFileSync(fileURLToPath(new URL('../public/parity-image-designer-studio.js', import.meta.url)), 'utf8');
  const testSrc = readFileSync(fileURLToPath(import.meta.url), 'utf8');

  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(forbidden), false, `Forbidden sink in UI module: ${forbidden}`);
  }

  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc]]) {
    assert.deepEqual(scanNodeOnlyUsage(src), [], `${label} must have zero Node-only usage`);
    assert.equal(/\bnode:/i.test(src), false, `${label} must not import node:*`);
    assert.equal(new RegExp('\\b' + 'Buf' + 'fer\\b').test(src), false, `${label} must not reference Node byte-view global`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${label} must not use Math.random`);
    assert.equal(/\bDate\.now\s*\(/.test(src), false, `${label} must not use Date.now`);
  }

  const forbiddenBrandRe = new RegExp('(?:' + 'leg' + 'ends|' + 'led' + 'gend)', 'i');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(forbiddenBrandRe.test(src), false, `${label} contains forbidden brand text`);
    assert.equal(hostPathRe.test(src), false, `${label} contains host path`);
  }
});
