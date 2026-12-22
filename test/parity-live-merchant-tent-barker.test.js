import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUCTION_RESULT_NAMES,
  BazaarSurveyModel,
  ECONOMY_MESSAGE_NAMES,
  VENDOR_OWNER_RESULT_NAMES,
} from '../lib/parity/economy-messages.js';
import { PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner } from '../lib/parity/index.js';
import {
  BARKER_PROFANITY_TERMS,
  MERCHANT_BARKER_CONVERSION_TYPES,
  MERCHANT_BARKER_IMPRESSION_CHANNELS,
  MERCHANT_BARKER_LIMITS,
  MERCHANT_BARKER_PARITY_META,
  MERCHANT_BARKER_PLANETS,
  MERCHANT_BARKER_TABS,
  MERCHANT_BARKER_TAB_LABELS,
  createMerchantTentBarkerRuntime,
  sanitizeBarkerMessage,
} from '../lib/parity/live-merchant-tent-barker.js';
import { mountMerchantTentBarkerPanel } from '../public/parity-merchant-tent-barker.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.disabled = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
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
    if (idx !== -1) {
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

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
  }

  removeEventListener(event, handler) {
    this.listeners.get(event)?.delete(handler);
  }

  dispatch(event) {
    if (this.disabled && event === 'click') return;
    for (const handler of [...(this.listeners.get(event) ?? [])]) {
      handler({ type: event, target: this });
    }
  }

  click() {
    this.dispatch('click');
  }

  totalListeners() {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    for (const child of this.children) count += child.totalListeners();
    return count;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  findOne(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }

  allText() {
    let out = this.textContent || '';
    for (const child of this.children) out += ` ${child.allText()}`;
    return out;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

function makeContainer() {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  return { doc, container };
}

test('wires existing parity modules and exposes frozen metadata & constants', () => {
  assert.equal(Object.isFrozen(MERCHANT_BARKER_TABS), true);
  assert.deepEqual(MERCHANT_BARKER_TABS, ['rotation', 'funnel', 'log']);
  assert.deepEqual(MERCHANT_BARKER_TAB_LABELS, {
    rotation: 'Ad Rotation',
    funnel: 'Traffic & Funnel',
    log: 'Broadcast Log',
  });
  assert.equal(Object.isFrozen(MERCHANT_BARKER_PLANETS), true);
  assert.ok(MERCHANT_BARKER_PLANETS.includes('tatooine'));
  assert.equal(Object.isFrozen(MERCHANT_BARKER_IMPRESSION_CHANNELS), true);
  assert.equal(Object.isFrozen(MERCHANT_BARKER_CONVERSION_TYPES), true);
  assert.equal(Object.isFrozen(BARKER_PROFANITY_TERMS), true);
  assert.equal(Object.isFrozen(MERCHANT_BARKER_LIMITS), true);
  assert.equal(Object.isFrozen(MERCHANT_BARKER_PARITY_META), true);

  assert.equal(MERCHANT_BARKER_PARITY_META.brand, 'swg-source');
  assert.equal(MERCHANT_BARKER_PARITY_META.vendorOwnerRegistered, true);
  assert.equal(MERCHANT_BARKER_PARITY_META.auctionHeadersRegistered, true);
  assert.equal(
    ECONOMY_MESSAGE_NAMES.includes('IsVendorOwnerResponseMessage'),
    true,
  );
  assert.equal(
    PARITY_WIRE_MESSAGE_NAMES.includes('IsVendorOwnerResponseMessage'),
    true,
  );
  assert.equal(
    MERCHANT_BARKER_PARITY_META.vendorOwnerWireOwner,
    getParityWireOwner('IsVendorOwnerResponseMessage'),
  );
  assert.equal(
    MERCHANT_BARKER_PARITY_META.auctionHeadersWireOwner,
    getParityWireOwner('AuctionQueryHeadersResponseMessage'),
  );
  assert.equal(MERCHANT_BARKER_PARITY_META.supportedAuctionResults, AUCTION_RESULT_NAMES);
  assert.equal(MERCHANT_BARKER_PARITY_META.supportedVendorOwnerResults, VENDOR_OWNER_RESULT_NAMES);

  const model = new BazaarSurveyModel();
  const rt = createMerchantTentBarkerRuntime({ bazaarModel: model, vendorOwner: 'vor_IsOwner' });
  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.vendorContext.ownerResultName, 'vor_IsOwner');
  assert.equal(Object.isFrozen(rt), true);
});

test('sanitizes XSS, control/bidi chars, profanity, and enforces length and queue caps', () => {
  const dirty = '  Buy now! <script>alert(1)</script><img src=x onerror=evil()> damn cheap javascript:void(0)  \u0007\u202E';
  const cleaned = sanitizeBarkerMessage(dirty, 80);
  assert.equal(cleaned.wasSanitized, true);
  assert.equal(cleaned.wasProfanityRedacted, true);
  assert.equal(cleaned.text.includes('<script>'), false);
  assert.equal(cleaned.text.includes('alert(1)'), false);
  assert.equal(cleaned.text.includes('<img'), false);
  assert.equal(cleaned.text.includes('onerror='), false);
  assert.equal(cleaned.text.includes('javascript:'), false);
  assert.equal(cleaned.text.includes('damn'), false);
  assert.equal(cleaned.text.includes('***'), true);

  const long = sanitizeBarkerMessage('A'.repeat(250), 180);
  assert.equal(long.wasTruncated, true);
  assert.equal(long.text.length, 180);

  const rt = createMerchantTentBarkerRuntime({ maxMessages: 2 });
  assert.equal(rt.addBarkerMessage({ id: 'empty', text: '<script>x()</script>' }).error, 'empty_message');
  const first = rt.addBarkerMessage({ id: 'ad1', label: 'Weapon Sale', text: 'Master crafted rifles!' });
  assert.equal(first.ok, true);
  assert.equal(rt.addBarkerMessage({ id: 'ad1', text: 'Duplicate id' }).error, 'duplicate_message_id');
  const second = rt.addBarkerMessage({ id: 'ad2', label: 'Armor Sale', text: 'Composite sets 50k!' });
  assert.equal(second.ok, true);
  assert.equal(rt.addBarkerMessage({ id: 'ad3', text: 'Overflow' }).error, 'queue_limit_reached');

  // Remove adjusts rotation and frees slot
  assert.equal(rt.removeBarkerMessage('missing').error, 'message_not_found');
  assert.equal(rt.removeBarkerMessage('ad1').ok, true);
  assert.equal(rt.addBarkerMessage({ id: 'ad3', text: 'Fresh stimpacks!' }).ok, true);
  assert.equal(rt.getSnapshot().counts.messages, 2);
});

test('deterministic periodic broadcast scheduler, waypoints, toggle, and monotonic clock', () => {
  let fakeNow = 0;
  const rt = createMerchantTentBarkerRuntime({
    clock: () => fakeNow,
    broadcastIntervalMs: 10_000,
    maxLogEntries: 3,
  });

  // Starts at 0 with no Date.now fallback
  assert.equal(rt.getSnapshot().nowMs, 0);
  assert.equal(rt.setBroadcastInterval(1_000).error, 'interval_out_of_range');
  assert.equal(rt.setBroadcastInterval(NaN).error, 'invalid_interval');
  assert.equal(rt.setStoreWaypoint({ planet: 'tatooine', x: 3520, z: -4800, label: 'Mos Eisley Tent' }).ok, true);
  assert.equal(rt.setStoreWaypoint({ planet: 'tatooine', x: 99999, z: 0 }).error, 'coordinates_out_of_range');

  rt.addBarkerMessage({ id: 'a', label: 'Ad A', tag: 'A', text: 'Buffs and rifles at the tent!' });
  rt.addBarkerMessage({ id: 'b', label: 'Ad B', tag: 'B', text: 'Check the vendor inside!', attachWaypoint: false });

  // Before first interval -> 0 broadcasts
  const t0 = rt.tick(9_999);
  assert.equal(t0.ok, true);
  assert.equal(t0.emittedCount, 0);

  // Backwards clock rejected
  assert.equal(rt.tick(5_000).error, 'non_monotonic_now_ms');
  assert.equal(rt.tick(-1).error, 'invalid_now_ms');
  assert.equal(rt.tick(Infinity).error, 'invalid_now_ms');
  assert.equal(rt.tick(NaN).error, 'invalid_now_ms');

  // At 10_000 -> emits Ad A with waypoint
  const t1 = rt.tick(10_000);
  assert.equal(t1.emittedCount, 1);
  assert.equal(t1.emitted[0].messageId, 'a');
  assert.equal(t1.emitted[0].waypointAttached, true);
  assert.equal(t1.emitted[0].waypointPlanet, 'tatooine');

  // Jump to 40_000 -> emits B (20k), A (30k), B (40k); bounded log keeps latest 3
  const t2 = rt.tick(40_000);
  assert.equal(t2.emittedCount, 3);
  assert.deepEqual(t2.emitted.map((e) => e.messageId), ['b', 'a', 'b']);
  assert.equal(t2.emitted[0].waypointAttached, false);

  const snap = rt.getSnapshot();
  assert.equal(snap.funnel.totalBroadcasts, 4);
  assert.equal(snap.counts.logEntries, 3);
  assert.deepEqual(snap.broadcastLog.map((l) => l.seq), [2, 3, 4]);

  // Pause stops broadcasts
  assert.equal(rt.toggleBarker('yes').error, 'invalid_enabled_flag');
  assert.equal(rt.toggleBarker(false).ok, true);
  assert.equal(rt.tick(100_000).emittedCount, 0);
  assert.equal(rt.getSnapshot().funnel.totalBroadcasts, 4);

  // Resume reschedules from current time
  fakeNow = 100_000;
  assert.equal(rt.toggleBarker(true).nextBroadcastAtMs, 110_000);
  assert.equal(rt.tick(109_999).emittedCount, 0);
  assert.equal(rt.tick(110_000).emittedCount, 1);

  // Huge jump hits maxBroadcastsPerTick catch-up guard cleanly
  const huge = rt.tick(50_000_000);
  assert.equal(huge.emittedCount, MERCHANT_BARKER_LIMITS.maxBroadcastsPerTick);
  assert.equal(huge.nextBroadcastAtMs, 50_010_000);
});

test('tracks impressions, clicks, sales, exact conversion/RPB math, and A/B leader ranking', () => {
  const rt = createMerchantTentBarkerRuntime({ broadcastIntervalMs: 10_000, maxConversionEvents: 3 });
  rt.addBarkerMessage({ id: 'ad_a', label: 'Control A', tag: 'A', text: 'Armor for sale' });
  rt.addBarkerMessage({ id: 'ad_b', label: 'Variant B', tag: 'B', text: '20% off composite today!' });

  // Zero-division safe before any activity
  const initial = rt.getSnapshot();
  assert.equal(initial.leaderMessageId, null);
  assert.equal(initial.funnel.overallConversionRate, 0);
  assert.equal(initial.funnel.overallRevenuePerBroadcast, 0);

  // Emit 2 broadcasts each (40s total)
  rt.tick(40_000);

  // Ad A: 20 impressions, 4 clicks, 1 sale @ 5000 cr => conv 0.05, RPB 2500
  assert.equal(rt.recordImpression({ messageId: 'ad_a', count: 20, channel: 'barker_shout' }).ok, true);
  assert.equal(rt.recordConversion({ messageId: 'ad_a', type: 'click', count: 4 }).ok, true);
  assert.equal(rt.recordConversion({ messageId: 'ad_a', type: 'sale', count: 1, revenue: 5000 }).ok, true);

  // Ad B: 10 impressions, 5 clicks, 2 sales @ 6000 cr total => conv 0.2, RPB 3000 (LEADER)
  assert.equal(rt.recordImpression({ messageId: 'ad_b', count: 10, channel: 'waypoint_click' }).ok, true);
  assert.equal(rt.recordConversion({ messageId: 'ad_b', type: 'click', count: 5 }).ok, true);
  assert.equal(rt.recordConversion({ messageId: 'ad_b', type: 'sale', count: 1, revenue: 2500 }).ok, true);
  assert.equal(rt.recordConversion({ messageId: 'ad_b', type: 'sale', count: 1, revenue: 3500 }).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.leaderMessageId, 'ad_b');
  assert.equal(snap.rankings[0].id, 'ad_b');
  assert.equal(snap.rankings[0].isLeader, true);
  assert.equal(snap.rankings[0].rank, 1);
  assert.equal(snap.rankings[0].clickThroughRate, 0.5);
  assert.equal(snap.rankings[0].conversionRate, 0.2);
  assert.equal(snap.rankings[0].clickToSaleRate, 0.4);
  assert.equal(snap.rankings[0].revenuePerBroadcast, 3000);

  assert.equal(snap.rankings[1].id, 'ad_a');
  assert.equal(snap.rankings[1].isLeader, false);
  assert.equal(snap.rankings[1].rank, 2);
  assert.equal(snap.rankings[1].clickThroughRate, 0.2);
  assert.equal(snap.rankings[1].conversionRate, 0.05);
  assert.equal(snap.rankings[1].revenuePerBroadcast, 2500);

  assert.equal(snap.funnel.totalBroadcasts, 4);
  assert.equal(snap.funnel.totalImpressions, 30);
  assert.equal(snap.funnel.totalClicks, 9);
  assert.equal(snap.funnel.totalSales, 3);
  assert.equal(snap.funnel.totalRevenue, 11000);
  assert.equal(snap.funnel.overallClickThroughRate, 0.3);
  assert.equal(snap.funnel.overallConversionRate, 0.1);
  assert.equal(snap.funnel.overallRevenuePerBroadcast, 2750);

  // Bounded conversion event buffer
  assert.equal(snap.counts.conversionEvents, 3);
});

test('rejects prototype keys, non-finite inputs, and keeps snapshots deep-frozen', () => {
  const rt = createMerchantTentBarkerRuntime();
  const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"text":"hello"}');
  assert.equal(rt.addBarkerMessage(protoPayload).error, 'forbidden_key');
  assert.equal(rt.addBarkerMessage({ id: '__proto__', text: 'bad' }).error, 'invalid_message_id');
  assert.equal(rt.addBarkerMessage({ id: 'constructor', text: 'bad' }).error, 'invalid_message_id');
  assert.equal(rt.setStoreWaypoint(JSON.parse('{"prototype":{},"planet":"naboo","x":1,"z":2}')).error, 'forbidden_key');
  assert.equal(rt.setStoreWaypoint({ planet: 'naboo', x: NaN, z: 0 }).error, 'invalid_coordinates');
  assert.equal(rt.setStoreWaypoint({ planet: 'naboo', x: 0, z: Infinity }).error, 'invalid_coordinates');

  assert.equal(rt.addBarkerMessage({ id: 'ok1', text: 'Valid ad' }).ok, true);
  assert.equal(rt.recordImpression({ messageId: 'ok1', count: NaN }).error, 'invalid_count');
  assert.equal(rt.recordImpression({ messageId: 'ok1', count: -1 }).error, 'invalid_count');
  assert.equal(rt.recordImpression({ messageId: 'ok1', count: 1.5 }).error, 'invalid_count');
  assert.equal(rt.recordImpression({ messageId: 'ok1', channel: 'unknown' }).error, 'invalid_channel');
  assert.equal(rt.recordConversion({ messageId: 'ok1', type: 'sale', revenue: -10 }).error, 'invalid_revenue');
  assert.equal(rt.recordConversion({ messageId: 'ok1', type: 'sale', revenue: Infinity }).error, 'invalid_revenue');
  assert.equal(rt.recordConversion({ messageId: 'ok1', type: 'trade', revenue: 0 }).error, 'invalid_conversion_type');

  const events = [];
  const unsub = rt.subscribe((s) => events.push(s));
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.messages), true);
  assert.equal(Object.isFrozen(snap.messages[0]), true);
  assert.equal(Object.isFrozen(snap.rankings), true);
  assert.equal(Object.isFrozen(snap.funnel), true);
  assert.throws(() => {
    snap.messages.push({});
  }, TypeError);
  assert.throws(() => {
    snap.funnel.totalRevenue = 999999;
  }, TypeError);

  rt.reset();
  assert.equal(events.length, 1);
  assert.equal(events[0].counts.messages, 0);
  unsub();
  unsub();
  rt.addBarkerMessage({ id: 'after_unsub', text: 'No callback' });
  assert.equal(events.length, 1);
});

test('mounts panel with 3 tabs, renders XSS strictly as textContent, handles actions & idempotent destroy', () => {
  const { doc, container } = makeContainer();
  const rt = createMerchantTentBarkerRuntime({ broadcastIntervalMs: 10_000 });
  const xssLabel = '<img src=x onerror=alert(1)> Tent';
  const xssText = 'Visit us now! <script>window.__xss=1</script> great prices';
  rt.addBarkerMessage({ id: 'ad1', label: xssLabel, tag: 'A', text: xssText });
  rt.setStoreWaypoint({ planet: 'corellia', x: -120, z: 450, label: 'Coronet Bazaar' });
  rt.tick(10_000);
  rt.recordImpression({ messageId: 'ad1', count: 5 });
  rt.recordConversion({ messageId: 'ad1', type: 'sale', count: 1, revenue: 2500 });

  const panel = mountMerchantTentBarkerPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'merchant-tent-barker');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'merchant-tent-barker');

  // Verify zero script or img elements created
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.equal(panel.el.allText().includes('<script>'), false);

  // Verify 3 tab labels
  const tabs = panel.el.findAll((n) => n.dataset.tab !== undefined);
  assert.deepEqual(tabs.map((t) => t.textContent), ['Ad Rotation', 'Traffic & Funnel', 'Broadcast Log']);

  // UI interactions on Ad Rotation tab
  const labelInput = panel.el.findOne((n) => n.dataset.role === 'message-label-input');
  const textInput = panel.el.findOne((n) => n.dataset.role === 'message-text-input');
  const addBtn = panel.el.findOne((n) => n.dataset.action === 'add-message');
  labelInput.value = 'UI Ad';
  textInput.value = 'UI barker shout!';
  addBtn.click();
  assert.equal(rt.getSnapshot().counts.messages, 2);

  // Toggle barker via button
  const toggleBtn = panel.el.findOne((n) => n.dataset.action === 'toggle-barker');
  toggleBtn.click();
  assert.equal(rt.getSnapshot().enabled, false);
  toggleBtn.click();
  assert.equal(rt.getSnapshot().enabled, true);

  // Switch to Traffic & Funnel tab
  const funnelTab = panel.el.findOne((n) => n.dataset.tab === 'funnel');
  funnelTab.click();
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'funnel-summary'));
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'leaderboard-table'));
  assert.ok(panel.el.allText().includes('2500 cr'));

  // Switch to Broadcast Log tab
  const logTab = panel.el.findOne((n) => n.dataset.tab === 'log');
  logTab.click();
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'broadcast-log-table'));
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Idempotent destroy removes all listeners and detaches element
  assert.ok(panel.el.totalListeners() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.totalListeners(), 0);
  assert.equal(container.children.length, 0);

  // Post-destroy mutations do not throw
  rt.addBarkerMessage({ id: 'after_destroy', text: 'Ignored' });
  panel.update(rt.getSnapshot());
});

test('static checks: pure browser ESM, zero unsafe sinks, zero bare Buffer/Math.random/Date.now, clean branding', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-merchant-tent-barker.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-merchant-tent-barker.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-merchant-tent-barker.test.js'), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'public panel must have zero Node-only usage');

  const nodeToken = ['node', ':'].join('');
  const bufToken = ['Buf', 'fer'].join('');
  const randToken = ['Math', '.random'].join('');
  const nowToken = ['Date', '.now'].join('');
  for (const [label, src] of [
    ['lib', libSrc],
    ['public', uiSrc],
  ]) {
    assert.equal(src.includes(nodeToken), false, `${label} must not import node specifiers`);
    assert.equal(new RegExp(`\\b${bufToken}\\b`).test(src), false, `${label} must not mention bare ${bufToken}`);
    assert.equal(src.includes(randToken), false, `${label} must not use ${randToken}`);
    assert.equal(src.includes(nowToken), false, `${label} must not use ${nowToken}`);
  }

  const unsafeSinks = [
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
    'document.write',
    'eval(',
    'new Function',
  ];
  for (const sink of unsafeSinks) {
    assert.equal(uiSrc.includes(sink), false, `public panel must not use unsafe sink: ${sink}`);
  }

  const forbiddenBrands = [
    ['leg', 'ends'].join(''),
    ['ledg', 'end'].join(''),
  ];
  for (const [label, src] of [
    ['lib', libSrc],
    ['public', uiSrc],
    ['test', testSrc],
  ]) {
    const lower = src.toLowerCase();
    for (const term of forbiddenBrands) {
      assert.equal(lower.includes(term), false, `${label} must not contain forbidden brand term`);
    }
  }
});
