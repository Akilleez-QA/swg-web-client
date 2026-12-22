import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXHIBIT_WINGS,
  EXHIBIT_WING_METADATA,
  MUSEUM_LEDGER_KINDS,
  MUSEUM_LIMITS,
  MUSEUM_SERVER_ERAS,
  MUSEUM_TABS,
  MUSEUM_WITHDRAW_SOURCES,
  computeProvenanceHash,
  createMuseumCuratorDisplaysRuntime,
} from '../lib/parity/live-museum-curator-displays.js';
import { OBJECT_TAGS, WIRE_TAG_TO_NAME } from '../lib/parity/object-baselines.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import { mountMuseumCuratorDisplaysPanel } from '../public/parity-museum-curator-displays.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.className = '';
    this.type = '';
    this.placeholder = '';
    this.value = '';
    this.selected = false;
    this.disabled = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
    this._textContent = '';
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(v) {
    this._textContent = String(v ?? '');
    this.children = [];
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
    this._textContent = '';
    for (const n of nodes) this.appendChild(n);
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  dispatchEvent(type) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn({ type, target: this });
    }
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent('click');
  }

  listenerCount() {
    let total = 0;
    for (const set of this._listeners.values()) total += set.size;
    return total;
  }

  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll(pred, out);
    return out;
  }

  findOne(pred) {
    return this.findAll(pred)[0] ?? null;
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

test('wires TANO baseline tag and exports frozen museum constants', () => {
  assert.equal(OBJECT_TAGS.TANO, 'ONAT');
  assert.equal(WIRE_TAG_TO_NAME[OBJECT_TAGS.TANO], 'TANO');
  assert.equal(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.TANO), true);

  assert.ok(Object.isFrozen(MUSEUM_TABS));
  assert.deepEqual(MUSEUM_TABS, ['halls', 'tour', 'ledger']);
  assert.ok(Object.isFrozen(EXHIBIT_WINGS));
  assert.deepEqual(EXHIBIT_WINGS, [
    'Weapons',
    'Armor',
    'Artifacts',
    'Creature Trophies',
    'Starships',
    'Paintings',
    'Rare Resources',
  ]);
  assert.ok(Object.isFrozen(EXHIBIT_WING_METADATA));
  assert.ok(Object.isFrozen(MUSEUM_SERVER_ERAS));
  assert.ok(Object.isFrozen(MUSEUM_LEDGER_KINDS));
  assert.ok(Object.isFrozen(MUSEUM_WITHDRAW_SOURCES));
  assert.equal(MUSEUM_LIMITS.tanoWireTag, 'ONAT');
  assert.equal(MUSEUM_LIMITS.tanoObjectType, 'TANO');
  assert.equal(MUSEUM_LIMITS.tanoTagRegistered, true);

  const rt = createMuseumCuratorDisplaysRuntime();
  assert.ok(Object.isFrozen(rt));
  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.deepEqual(snap.parity, {
    objectTag: 'ONAT',
    objectType: 'TANO',
    tagRegistered: true,
  });
});

test('exhibit CRUD across all 7 wings, provenance hashes, and tour reordering', () => {
  const rt = createMuseumCuratorDisplaysRuntime({ museumName: 'Mos Eisley Archive', maxExhibits: 8 });
  const ids = [];
  for (let i = 0; i < EXHIBIT_WINGS.length; i += 1) {
    const wing = EXHIBIT_WINGS[i];
    const res = rt.addExhibit({
      id: `ex_${i + 1}`,
      title: `Relic ${i + 1}`,
      wing,
      description: `Displayed in ${wing}`,
      provenance: {
        crafter: `Artisan_${i + 1}`,
        serverEra: 'Pre-CU',
        originPlanet: 'Tatooine',
        serialSeed: `seed_${i + 1}`,
        appraisedValue: (i + 1) * 10_000,
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.exhibit.wing, wing);
    assert.equal(res.exhibit.provenance.objectTag, 'ONAT');
    assert.equal(res.exhibit.provenance.objectType, 'TANO');
    assert.match(res.exhibit.provenance.serialHash, /^[0-9a-f]{16}$/);
    ids.push(res.exhibit.id);
  }

  // Deterministic provenance hash stability
  const h1 = computeProvenanceHash({
    id: 'ex_1',
    title: 'Relic 1',
    wing: 'Weapons',
    crafter: 'Artisan_1',
    serverEra: 'Pre-CU',
    originPlanet: 'Tatooine',
    serialSeed: 'seed_1',
  });
  const h2 = computeProvenanceHash({
    id: 'ex_1',
    title: 'Relic 1',
    wing: 'Weapons',
    crafter: 'Artisan_1',
    serverEra: 'Pre-CU',
    originPlanet: 'Tatooine',
    serialSeed: 'seed_1',
  });
  const h3 = computeProvenanceHash({
    id: 'ex_1',
    title: 'Relic 1',
    wing: 'Weapons',
    crafter: 'Artisan_2',
    serverEra: 'Pre-CU',
    originPlanet: 'Tatooine',
    serialSeed: 'seed_1',
  });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(rt.getSnapshot().exhibits[0].provenance.serialHash, h1);

  // Wing slug normalization works; unknown wing and duplicates fail
  const slugAdd = rt.addExhibit({ id: 'ex_slug', title: 'Slug Trophy', wing: 'creature-trophies' });
  assert.equal(slugAdd.ok, true);
  assert.equal(slugAdd.exhibit.wing, 'Creature Trophies');
  assert.equal(rt.addExhibit({ id: 'ex_cap', title: 'Over Cap', wing: 'Weapons' }).error, 'exhibit_cap_reached');
  assert.equal(rt.removeExhibit('ex_slug').ok, true);
  assert.equal(rt.addExhibit({ id: 'ex_bad_wing', title: 'Bad', wing: 'Unknown Wing' }).error, 'invalid_wing');
  assert.equal(rt.addExhibit({ id: 'ex_1', title: 'Dup', wing: 'Weapons' }).error, 'duplicate_exhibit_id');

  // Appraisal sum
  assert.equal(rt.getSnapshot().totalAppraisedValue, 280_000);

  // Tour reordering and guards
  const reversed = [...ids].reverse();
  const reordered = rt.reorderExhibits(reversed);
  assert.equal(reordered.ok, true);
  assert.deepEqual(reordered.tourOrder, reversed);
  assert.equal(rt.getSnapshot().exhibits[0].id, 'ex_7');
  assert.equal(rt.getSnapshot().exhibits[0].tourPosition, 1);
  assert.equal(rt.reorderExhibits('not-an-array').error, 'invalid_order');
  assert.equal(rt.reorderExhibits(['ex_1']).error, 'incomplete_order');
  assert.equal(rt.reorderExhibits(['ex_1', 'ex_1', 'ex_3', 'ex_4', 'ex_5', 'ex_6', 'ex_7']).error, 'duplicate_exhibit_id');
  assert.equal(rt.reorderExhibits(['missing', 'ex_2', 'ex_3', 'ex_4', 'ex_5', 'ex_6', 'ex_7']).error, 'exhibit_not_found');

  // Remove exhibit updates tour and counts
  assert.equal(rt.removeExhibit('ex_7').ok, true);
  assert.equal(rt.removeExhibit('ex_7').error, 'exhibit_not_found');
  assert.equal(rt.getSnapshot().exhibitCount, 6);
  assert.equal(rt.getSnapshot().totalAppraisedValue, 210_000);
});

test('injectable clock and monotonic tick reject invalid and regressing timestamps', () => {
  let fakeNow = 1000;
  const rt = createMuseumCuratorDisplaysRuntime({ initialNowMs: 1000, clock: () => fakeNow });
  assert.equal(rt.getSnapshot().nowMs, 1000);

  assert.equal(rt.tick(500).error, 'clock_regression');
  assert.equal(rt.tick(-1).error, 'invalid_timestamp');
  assert.equal(rt.tick(NaN).error, 'invalid_timestamp');
  assert.equal(rt.tick(Infinity).error, 'invalid_timestamp');

  const t1 = rt.tick(2500);
  assert.equal(t1.ok, true);
  assert.equal(t1.nowMs, 2500);
  assert.equal(t1.deltaMs, 1500);

  // Clock regression inside injected clock is ignored safely
  fakeNow = 1200;
  assert.equal(rt.tick().error, 'clock_regression');
  assert.equal(rt.getSnapshot().nowMs, 2500);

  fakeNow = 4000;
  const t2 = rt.tick();
  assert.equal(t2.ok, true);
  assert.equal(t2.nowMs, 4000);
  assert.equal(t2.deltaMs, 1500);
});

test('visitor metrics, sanitized guestbook ring cap, and exact integer tip/admission ledger', () => {
  const rt = createMuseumCuratorDisplaysRuntime({
    admissionFee: 250,
    maxGuestbookEntries: 2,
    maxLedgerEntries: 4,
  });
  rt.addExhibit({ id: 'w1', title: 'T21 Rifle', wing: 'Weapons', appraisedValue: 50_000 });

  const v1 = rt.recordVisitorView({ exhibitId: 'w1', visitorName: 'Leia' });
  assert.equal(v1.ok, true);
  assert.equal(v1.exhibitViews, 1);
  assert.equal(v1.admissionPaid, 250);

  const v2 = rt.recordVisitorView({ exhibitId: 'w1', visitorName: 'leia', payAdmission: false });
  assert.equal(v2.ok, true);
  assert.equal(v2.exhibitViews, 2);
  assert.equal(v2.admissionPaid, 0);

  const v3 = rt.recordVisitorView({ visitorName: 'Han' });
  assert.equal(v3.ok, true);
  assert.equal(v3.admissionPaid, 250);
  assert.equal(rt.getSnapshot().visitorStats.totalViews, 3);
  assert.equal(rt.getSnapshot().visitorStats.uniqueVisitors, 2);
  assert.equal(rt.getSnapshot().visitorStats.exhibitViewsTotal, 2);
  assert.equal(rt.getSnapshot().finance.admissionBalance, 500);

  // Sanitized guestbook with ring cap eviction
  const gb1 = rt.signGuestbook({ author: '  Obi\u202E-Wan\n', message: 'Hello\u0000  there!\t', rating: 5 });
  assert.equal(gb1.ok, true);
  assert.equal(gb1.entry.author, 'Obi-Wan');
  assert.equal(gb1.entry.message, 'Hello there!');
  assert.equal(rt.signGuestbook({ author: 'Luke', message: 'Bad rating', rating: 6 }).error, 'invalid_rating');
  assert.equal(rt.signGuestbook({ author: 'Luke', message: 'Missing exhibit', exhibitId: 'nope' }).error, 'exhibit_not_found');

  const gb2 = rt.signGuestbook({ author: 'Luke', message: 'Great hall', rating: 4, exhibitId: 'w1' });
  assert.equal(gb2.evicted, false);
  const gb3 = rt.signGuestbook({ author: 'Chewie', message: 'Roar!', rating: 5 });
  assert.equal(gb3.evicted, true);
  assert.equal(rt.getSnapshot().guestbookCount, 2);
  assert.equal(rt.getSnapshot().guestbookEvictedCount, 1);
  assert.deepEqual(rt.getSnapshot().guestbook.map((e) => e.author), ['Luke', 'Chewie']);

  // Exact integer tip jar & admission ledger guards
  assert.equal(rt.addTip({ amount: 12.5 }).error, 'invalid_amount');
  assert.equal(rt.addTip({ amount: NaN }).error, 'invalid_amount');
  assert.equal(rt.addTip({ amount: Infinity }).error, 'invalid_amount');
  assert.equal(rt.addTip({ amount: 0 }).error, 'invalid_amount');
  assert.equal(rt.addTip({ amount: -100 }).error, 'invalid_amount');
  assert.equal(rt.addTip({ amount: '100' }).error, 'invalid_amount');

  assert.equal(rt.addTip({ donor: 'Wedge', amount: 1000, note: 'For upkeep' }).ok, true);
  assert.equal(rt.setAdmissionFee(12.5).error, 'invalid_fee');
  assert.equal(rt.setAdmissionFee(-5).error, 'invalid_fee');
  assert.equal(rt.setAdmissionFee(500).ok, true);
  assert.equal(rt.getSnapshot().finance.admissionFee, 500);

  // Withdrawals
  assert.equal(rt.withdrawTips({ amount: 1500, source: 'tips' }).error, 'insufficient_funds');
  assert.equal(rt.withdrawTips({ amount: 1.5 }).error, 'invalid_amount');
  assert.equal(rt.withdrawTips({ source: 'bogus' }).error, 'invalid_source');

  const wPartial = rt.withdrawTips({ amount: 400, source: 'tips', recipient: 'Curator' });
  assert.equal(wPartial.ok, true);
  assert.equal(wPartial.tipJarBalance, 600);
  const wAll = rt.withdrawTips({ source: 'all' });
  assert.equal(wAll.ok, true);
  assert.equal(wAll.withdrawn, 1100);
  assert.equal(rt.getSnapshot().finance.vaultBalance, 0);
  assert.equal(rt.getSnapshot().finance.ledgerCount, 4);
  assert.ok(rt.getSnapshot().finance.ledgerEvictedCount >= 1);
});

test('guards prototype pollution keys, non-finite values, deep-freezes snapshots, and resets cleanly', () => {
  const protoObj = JSON.parse('{"__proto__":{"polluted":true},"title":"Bad","wing":"Weapons"}');
  assert.throws(() => createMuseumCuratorDisplaysRuntime(protoObj), /Forbidden prototype key/);

  const rt = createMuseumCuratorDisplaysRuntime();
  assert.equal(rt.addExhibit(protoObj).error, 'forbidden_key');
  assert.equal(rt.addExhibit({ id: '__proto__', title: 'Bad', wing: 'Weapons' }).error, 'invalid_exhibit_id');
  assert.equal(rt.addExhibit({ id: 'ok1', title: 'Crate', wing: 'Artifacts', appraisedValue: NaN }).error, 'invalid_appraised_value');
  assert.equal(rt.addExhibit({ id: 'ok1', title: 'Crate', wing: 'Artifacts', appraisedValue: 10.5 }).error, 'invalid_appraised_value');
  assert.equal(rt.signGuestbook(JSON.parse('{"constructor":{},"author":"A","message":"B"}')).error, 'forbidden_key');
  assert.equal(rt.addTip(JSON.parse('{"prototype":{},"amount":10}')).error, 'forbidden_key');

  const seen = [];
  const unsub = rt.subscribe((snap) => seen.push(snap));
  rt.addExhibit({ id: 'ok1', title: 'Holocron', wing: 'Artifacts', appraisedValue: 9000 });
  unsub();
  unsub();
  rt.addExhibit({ id: 'ok2', title: 'Painting', wing: 'Paintings', appraisedValue: 3000 });
  assert.equal(seen.length, 1);

  const snap = rt.getSnapshot();
  assert.ok(Object.isFrozen(snap));
  assert.ok(Object.isFrozen(snap.exhibits));
  assert.ok(Object.isFrozen(snap.exhibits[0]));
  assert.ok(Object.isFrozen(snap.exhibits[0].provenance));
  assert.ok(Object.isFrozen(snap.finance));
  assert.ok(Object.isFrozen(snap.wingCounts));
  assert.throws(() => {
    snap.exhibits[0].title = 'tampered';
  }, TypeError);

  const afterReset = rt.reset();
  assert.equal(afterReset.exhibitCount, 0);
  assert.equal(afterReset.guestbookCount, 0);
  assert.equal(afterReset.finance.vaultBalance, 0);
  assert.equal(afterReset.visitorStats.totalViews, 0);
  assert.equal(afterReset.nowMs, 0);
});

test('panel mounts with 3 tabs, handles actions, blocks XSS via textContent, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createMuseumCuratorDisplaysRuntime({ initialNowMs: 100 });
  const xssTitle = '<img src=x onerror=alert(1)><script>alert(1)</script>';
  rt.addExhibit({ id: 'xss1', title: xssTitle, wing: 'Artifacts', appraisedValue: 5000 });

  const mounted = mountMuseumCuratorDisplaysPanel(container, rt, { document: doc });
  assert.ok(Object.isFrozen(mounted));
  assert.equal(mounted.el.dataset.parityFeature, 'museum-curator-displays');
  assert.equal(mounted.el.getAttribute('data-parity-feature'), 'museum-curator-displays');

  const tabBtns = mounted.el.findAll((n) => n.dataset.tab);
  assert.deepEqual(tabBtns.map((b) => b.textContent), [
    'Exhibit Halls',
    'Tour & Guestbook',
    'Appraisal & Tips',
  ]);

  // XSS stays inert in textContent with zero injected img/script nodes
  assert.equal(mounted.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(mounted.el.textContent.includes(xssTitle));

  // Add second exhibit via Exhibit Halls tab
  mounted.el.findOne((n) => n.dataset.field === 'exhibitTitle').value = 'Boba Helmet';
  mounted.el.findOne((n) => n.dataset.field === 'exhibitWing').value = 'Armor';
  mounted.el.findOne((n) => n.dataset.field === 'exhibitCrafter').value = 'MandoSmith';
  mounted.el.findOne((n) => n.dataset.field === 'exhibitValue').value = '15000';
  mounted.el.findOne((n) => n.dataset.action === 'add-exhibit').click();
  assert.equal(rt.getSnapshot().exhibitCount, 2);

  // Record view and move down
  mounted.el.findOne((n) => n.dataset.action === 'record-view' && n.dataset.exhibitId === 'xss1').click();
  assert.equal(rt.getSnapshot().visitorStats.totalViews, 1);
  mounted.el.findOne((n) => n.dataset.action === 'move-down' && n.dataset.exhibitId === 'xss1').click();
  assert.equal(rt.getSnapshot().exhibits[1].id, 'xss1');

  // Switch to Tour & Guestbook tab and sign with XSS payload
  mounted.el.findOne((n) => n.dataset.tab === 'tour').click();
  mounted.el.findOne((n) => n.dataset.field === 'guestAuthor').value = 'Mara';
  mounted.el.findOne((n) => n.dataset.field === 'guestMessage').value = '<script>boom()</script>';
  mounted.el.findOne((n) => n.dataset.action === 'sign-guestbook').click();
  assert.equal(rt.getSnapshot().guestbookCount, 1);
  assert.equal(mounted.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(mounted.el.textContent.includes('<script>boom()</script>'));

  // Switch to Appraisal & Tips tab: set fee, add tip, withdraw
  mounted.el.findOne((n) => n.dataset.tab === 'ledger').click();
  mounted.el.findOne((n) => n.dataset.field === 'admissionFee').value = '100';
  mounted.el.findOne((n) => n.dataset.action === 'set-fee').click();
  assert.equal(rt.getSnapshot().finance.admissionFee, 100);

  mounted.el.findOne((n) => n.dataset.field === 'tipDonor').value = 'Lando';
  mounted.el.findOne((n) => n.dataset.field === 'tipAmount').value = '750';
  mounted.el.findOne((n) => n.dataset.action === 'add-tip').click();
  assert.equal(rt.getSnapshot().finance.tipJarBalance, 750);

  mounted.el.findOne((n) => n.dataset.field === 'withdrawAmount').value = '250';
  mounted.el.findOne((n) => n.dataset.action === 'withdraw-tips').click();
  assert.equal(rt.getSnapshot().finance.tipJarBalance, 500);

  // Destroy detaches cleanly and is idempotent
  mounted.destroy();
  mounted.destroy();
  assert.equal(container.children.length, 0);
  const tipsBefore = mounted.el.findOne((n) => n.dataset.mcdMetric === 'tips').textContent;
  mounted.update({ ...rt.getSnapshot(), finance: { ...rt.getSnapshot().finance, tipJarBalance: 999999 } });
  assert.equal(mounted.el.findOne((n) => n.dataset.mcdMetric === 'tips').textContent, tipsBefore);
  for (const btn of mounted.el.findAll((n) => n.tagName === 'BUTTON')) {
    assert.equal(btn.listenerCount(), 0);
  }
});

test('static purity and branding checks across all 3 files', () => {
  const files = [
    'lib/parity/live-museum-curator-displays.js',
    'public/parity-museum-curator-displays.js',
    'test/parity-live-museum-curator-displays.test.js',
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenRe = new RegExp('leg' + 'ends|led' + 'gend', 'i');
  const binaryClassRe = new RegExp('\\bBuf' + 'fer\\b');
  const unsafeSinkRe = new RegExp('\\b(?:' + ['inner' + 'HTML', 'outer' + 'HTML', 'insertAdjacent' + 'HTML', 'document\\.' + 'write', 'ev' + 'al'].join('|') + ')\\s*[(=\[]|\\bnew\\s+' + 'Function\\b');

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(forbiddenRe.test(src), false, `${rel} must not contain forbidden branding word`);
    assert.equal(hostPathRe.test(src), false, `${rel} must not contain host paths`);
    assert.equal(binaryClassRe.test(src), false, `${rel} must not reference legacy Node byte container word`);
    if (rel !== 'test/parity-live-museum-curator-displays.test.js') {
      assert.deepEqual(scanNodeOnlyUsage(src), [], `${rel} must have zero Node-only usage`);
      assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${rel} must not import node:*`);
      assert.equal(/\bMath\.random\s*\(/.test(src), false, `${rel} must not use Math.random()`);
      assert.equal(/\bDate\.now\s*\(/.test(src), false, `${rel} must not use Date.now()`);
    }
    if (rel.startsWith('public/')) {
      assert.equal(unsafeSinkRe.test(src), false, `${rel} must contain zero unsafe DOM sinks`);
    }
  }
});
