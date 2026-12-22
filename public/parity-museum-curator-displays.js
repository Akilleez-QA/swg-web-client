// Pure-DOM Player Museum, Exhibit Provenance & Guestbook Manager UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_KEYS = Object.freeze(['halls', 'tour', 'ledger']);
const TAB_LABELS = Object.freeze({
  halls: 'Exhibit Halls',
  tour: 'Tour & Guestbook',
  ledger: 'Appraisal & Tips',
});

const WING_OPTIONS = Object.freeze([
  'Weapons',
  'Armor',
  'Artifacts',
  'Creature Trophies',
  'Starships',
  'Paintings',
  'Rare Resources',
]);

const ERA_OPTIONS = Object.freeze([
  'Launch',
  'Pre-CU',
  'CU',
  'NGE',
  'Classic',
  'World Event',
]);

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function setData(el, key, value) {
  if (el && el.dataset) {
    el.dataset[key] = String(value);
  }
  if (el && typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function formatInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.trunc(value));
}

function parseStrictInt(raw, { allowZero = false } = {}) {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return NaN;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n)) return NaN;
  if (allowZero ? n < 0 : n <= 0) return NaN;
  return n;
}

function buildSelect(doc, options, selectedValue, fieldName) {
  const select = makeEl(doc, 'select', 'parity-mcd-select');
  setData(select, 'field', fieldName);
  for (let i = 0; i < options.length; i += 1) {
    const optVal = options[i];
    const optEl = makeEl(doc, 'option', '', optVal);
    optEl.value = optVal;
    if (optVal === selectedValue) optEl.selected = true;
    select.appendChild(optEl);
  }
  select.value = selectedValue;
  return select;
}

export function mountMuseumCuratorDisplaysPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountMuseumCuratorDisplaysPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  let activeTab = TAB_KEYS.includes(options.initialTab) ? options.initialTab : 'halls';
  let activeWingFilter = 'All';
  let lastSnapshot = null;
  let lastStatus = '';
  let lastStatusOk = true;
  let destroyed = false;

  const staticListeners = [];
  let dynamicListeners = [];

  function bind(target, eventName, handler, bucket = staticListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i];
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.eventName, entry.handler);
      }
    }
    bucket.length = 0;
  }

  function setStatus(message, ok = true) {
    lastStatus = String(message ?? '');
    lastStatusOk = Boolean(ok);
    statusEl.textContent = lastStatus;
    setData(statusEl, 'ok', lastStatusOk ? 'true' : 'false');
  }

  function getSnap() {
    if (runtime && typeof runtime.getSnapshot === 'function') {
      return runtime.getSnapshot();
    }
    return lastSnapshot;
  }

  function moveExhibitByDelta(exhibitId, delta) {
    if (!runtime || typeof runtime.reorderExhibits !== 'function') return;
    const snap = getSnap();
    if (!snap || !Array.isArray(snap.tourOrder)) return;
    const nextOrder = [...snap.tourOrder];
    const idx = nextOrder.indexOf(exhibitId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= nextOrder.length) return;
    const tmp = nextOrder[idx];
    nextOrder[idx] = nextOrder[targetIdx];
    nextOrder[targetIdx] = tmp;
    const res = runtime.reorderExhibits(nextOrder);
    if (res && res.ok) {
      setStatus(`Moved exhibit to stop #${targetIdx + 1}.`, true);
    } else {
      setStatus(`Reorder failed: ${res?.error ?? 'error'}`, false);
    }
  }

  const el = makeEl(doc, 'section', 'parity-mcd-panel');
  el.dataset.parityFeature = 'museum-curator-displays';
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('data-parity-feature', 'museum-curator-displays');
  }

  // Header
  const header = makeEl(doc, 'header', 'parity-mcd-header');
  const titleEl = makeEl(doc, 'h2', 'parity-mcd-title', options.title ?? 'Player Museum Curator');
  const metrics = makeEl(doc, 'div', 'parity-mcd-metrics');
  const tagBadge = makeEl(doc, 'span', 'parity-mcd-badge', 'ONAT');
  setData(tagBadge, 'mcdMetric', 'objectTag');
  const exhibitsMetric = makeEl(doc, 'span', 'parity-mcd-metric', 'Exhibits: 0');
  setData(exhibitsMetric, 'mcdMetric', 'exhibits');
  const visitorsMetric = makeEl(doc, 'span', 'parity-mcd-metric', 'Views: 0');
  setData(visitorsMetric, 'mcdMetric', 'views');
  const tipsMetric = makeEl(doc, 'span', 'parity-mcd-metric', 'Tips: 0 cr');
  setData(tipsMetric, 'mcdMetric', 'tips');
  metrics.appendChild(tagBadge);
  metrics.appendChild(exhibitsMetric);
  metrics.appendChild(visitorsMetric);
  metrics.appendChild(tipsMetric);
  header.appendChild(titleEl);
  header.appendChild(metrics);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'parity-mcd-tabs');
  setData(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const key = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'parity-mcd-tab', TAB_LABELS[key]);
    btn.type = 'button';
    setData(btn, 'tab', key);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      renderBody(lastSnapshot);
      syncTabButtons();
    });
    tabButtons.set(key, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  function syncTabButtons() {
    for (const [key, btn] of tabButtons.entries()) {
      const selected = key === activeTab;
      setData(btn, 'active', selected ? 'true' : 'false');
    }
  }

  // Body & status
  const bodyEl = makeEl(doc, 'div', 'parity-mcd-body');
  el.appendChild(bodyEl);

  const statusEl = makeEl(doc, 'p', 'parity-mcd-status', '');
  setData(statusEl, 'role', 'status');
  el.appendChild(statusEl);

  function renderHallsTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-mcd-halls');
    const wings = Array.isArray(snap?.wings) && snap.wings.length > 0 ? snap.wings : WING_OPTIONS;
    const wingCounts = snap?.wingCounts && typeof snap.wingCounts === 'object' && !Array.isArray(snap.wingCounts)
      ? snap.wingCounts
      : {};
    const exhibits = (Array.isArray(snap?.exhibits) ? snap.exhibits : []).filter(
      (item) => item && typeof item === 'object' && !Array.isArray(item),
    );

    // Wing filter bar
    const filterBar = makeEl(doc, 'div', 'parity-mcd-wing-filters');
    const filterChoices = ['All', ...wings];
    for (let i = 0; i < filterChoices.length; i += 1) {
      const w = filterChoices[i];
      const count = w === 'All' ? exhibits.length : (wingCounts[w] ?? 0);
      const btn = makeEl(doc, 'button', 'parity-mcd-wing-btn', `${w} (${count})`);
      btn.type = 'button';
      setData(btn, 'wingFilter', w);
      setData(btn, 'active', w === activeWingFilter ? 'true' : 'false');
      bind(btn, 'click', () => {
        if (destroyed) return;
        activeWingFilter = w;
        renderBody(lastSnapshot);
      }, dynamicListeners);
      filterBar.appendChild(btn);
    }
    wrap.appendChild(filterBar);

    // Add exhibit form
    const form = makeEl(doc, 'div', 'parity-mcd-form');
    const titleInput = makeEl(doc, 'input', 'parity-mcd-input');
    titleInput.type = 'text';
    titleInput.placeholder = 'Exhibit title';
    setData(titleInput, 'field', 'exhibitTitle');

    const wingSelect = buildSelect(doc, wings, wings[0], 'exhibitWing');
    const crafterInput = makeEl(doc, 'input', 'parity-mcd-input');
    crafterInput.type = 'text';
    crafterInput.placeholder = 'Crafter';
    setData(crafterInput, 'field', 'exhibitCrafter');

    const eraSelect = buildSelect(doc, ERA_OPTIONS, 'NGE', 'exhibitEra');
    const originInput = makeEl(doc, 'input', 'parity-mcd-input');
    originInput.type = 'text';
    originInput.placeholder = 'Origin planet';
    setData(originInput, 'field', 'exhibitOrigin');

    const valueInput = makeEl(doc, 'input', 'parity-mcd-input');
    valueInput.type = 'number';
    valueInput.placeholder = 'Appraised value (cr)';
    setData(valueInput, 'field', 'exhibitValue');

    const descInput = makeEl(doc, 'input', 'parity-mcd-input');
    descInput.type = 'text';
    descInput.placeholder = 'Exhibit description';
    setData(descInput, 'field', 'exhibitDescription');

    const addBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Add Exhibit');
    addBtn.type = 'button';
    setData(addBtn, 'action', 'add-exhibit');
    bind(addBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.addExhibit !== 'function') return;
      const rawVal = String(valueInput.value ?? '').trim();
      const appraisedValue = rawVal === '' ? 0 : parseStrictInt(rawVal, { allowZero: true });
      if (!Number.isSafeInteger(appraisedValue)) {
        setStatus('Appraised value must be a non-negative integer.', false);
        return;
      }
      const res = runtime.addExhibit({
        title: titleInput.value,
        wing: wingSelect.value,
        description: descInput.value,
        provenance: {
          crafter: crafterInput.value,
          serverEra: eraSelect.value,
          originPlanet: originInput.value,
          appraisedValue,
        },
      });
      if (res && res.ok) {
        setStatus(`Added exhibit "${res.exhibit.title}" (${res.exhibit.wing}).`, true);
      } else {
        setStatus(`Add failed: ${res?.error ?? 'error'}`, false);
      }
    }, dynamicListeners);

    form.appendChild(titleInput);
    form.appendChild(wingSelect);
    form.appendChild(crafterInput);
    form.appendChild(eraSelect);
    form.appendChild(originInput);
    form.appendChild(valueInput);
    form.appendChild(descInput);
    form.appendChild(addBtn);
    wrap.appendChild(form);

    // Exhibit list
    const list = makeEl(doc, 'ul', 'parity-mcd-exhibit-list');
    const filtered = activeWingFilter === 'All'
      ? exhibits
      : exhibits.filter((item) => item.wing === activeWingFilter);

    if (filtered.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'parity-mcd-empty', 'No exhibits in this wing.'));
    } else {
      for (let i = 0; i < filtered.length; i += 1) {
        const item = filtered[i];
        const row = makeEl(doc, 'li', 'parity-mcd-exhibit-row');
        setData(row, 'exhibitId', item.id);
        setData(row, 'wing', item.wing);

        const heading = makeEl(
          doc,
          'div',
          'parity-mcd-exhibit-title',
          `#${item.tourPosition} ${item.title} [${item.wing}]`,
        );
        const prov = item.provenance && typeof item.provenance === 'object' && !Array.isArray(item.provenance)
          ? item.provenance
          : {};
        const meta = makeEl(
          doc,
          'div',
          'parity-mcd-exhibit-meta',
          `Crafter: ${prov.crafter ?? 'Unknown'} | Era: ${prov.serverEra ?? 'NGE'} | Hash: ${prov.serialHash ?? ''} | Value: ${formatInt(prov.appraisedValue)} cr | Views: ${formatInt(item.visitorViews)}`,
        );
        row.appendChild(heading);
        row.appendChild(meta);
        if (item.description) {
          row.appendChild(makeEl(doc, 'div', 'parity-mcd-exhibit-desc', item.description));
        }

        const actions = makeEl(doc, 'div', 'parity-mcd-row-actions');
        const viewBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Record View');
        viewBtn.type = 'button';
        setData(viewBtn, 'action', 'record-view');
        setData(viewBtn, 'exhibitId', item.id);
        bind(viewBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.recordVisitorView !== 'function') return;
          const res = runtime.recordVisitorView({ exhibitId: item.id });
          if (res && res.ok) {
            setStatus(`Recorded view for "${item.title}" (${res.exhibitViews}).`, true);
          } else {
            setStatus(`View failed: ${res?.error ?? 'error'}`, false);
          }
        }, dynamicListeners);

        const upBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Move Up');
        upBtn.type = 'button';
        upBtn.disabled = item.tourPosition <= 1;
        setData(upBtn, 'action', 'move-up');
        setData(upBtn, 'exhibitId', item.id);
        bind(upBtn, 'click', () => {
          if (destroyed) return;
          moveExhibitByDelta(item.id, -1);
        }, dynamicListeners);

        const downBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Move Down');
        downBtn.type = 'button';
        downBtn.disabled = item.tourPosition >= exhibits.length;
        setData(downBtn, 'action', 'move-down');
        setData(downBtn, 'exhibitId', item.id);
        bind(downBtn, 'click', () => {
          if (destroyed) return;
          moveExhibitByDelta(item.id, 1);
        }, dynamicListeners);

        const removeBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Remove');
        removeBtn.type = 'button';
        setData(removeBtn, 'action', 'remove-exhibit');
        setData(removeBtn, 'exhibitId', item.id);
        bind(removeBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.removeExhibit !== 'function') return;
          const res = runtime.removeExhibit(item.id);
          if (res && res.ok) {
            setStatus(`Removed exhibit "${item.title}".`, true);
          } else {
            setStatus(`Remove failed: ${res?.error ?? 'error'}`, false);
          }
        }, dynamicListeners);

        actions.appendChild(viewBtn);
        actions.appendChild(upBtn);
        actions.appendChild(downBtn);
        actions.appendChild(removeBtn);
        row.appendChild(actions);
        list.appendChild(row);
      }
    }
    wrap.appendChild(list);
    return wrap;
  }

  function renderTourTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-mcd-tour');
    const exhibits = (Array.isArray(snap?.exhibits) ? snap.exhibits : []).filter(
      (item) => item && typeof item === 'object' && !Array.isArray(item),
    );
    const guestbook = (Array.isArray(snap?.guestbook) ? snap.guestbook : []).filter(
      (entry) => entry && typeof entry === 'object' && !Array.isArray(entry),
    );

    // Tour sequence
    wrap.appendChild(makeEl(doc, 'h3', 'parity-mcd-subtitle', 'Ordered Tour Sequence'));
    const tourList = makeEl(doc, 'ol', 'parity-mcd-tour-list');
    if (exhibits.length === 0) {
      tourList.appendChild(makeEl(doc, 'li', 'parity-mcd-empty', 'No tour stops configured.'));
    } else {
      for (let i = 0; i < exhibits.length; i += 1) {
        const item = exhibits[i];
        const li = makeEl(doc, 'li', 'parity-mcd-tour-item');
        setData(li, 'exhibitId', item.id);
        li.appendChild(makeEl(
          doc,
          'span',
          'parity-mcd-tour-label',
          `#${item.tourPosition} ${item.title} (${item.wing}) - ${formatInt(item.visitorViews)} views`,
        ));

        const upBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Up');
        upBtn.type = 'button';
        upBtn.disabled = i === 0;
        setData(upBtn, 'action', 'tour-up');
        setData(upBtn, 'exhibitId', item.id);
        bind(upBtn, 'click', () => {
          if (destroyed) return;
          moveExhibitByDelta(item.id, -1);
        }, dynamicListeners);

        const downBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Down');
        downBtn.type = 'button';
        downBtn.disabled = i === exhibits.length - 1;
        setData(downBtn, 'action', 'tour-down');
        setData(downBtn, 'exhibitId', item.id);
        bind(downBtn, 'click', () => {
          if (destroyed) return;
          moveExhibitByDelta(item.id, 1);
        }, dynamicListeners);

        li.appendChild(upBtn);
        li.appendChild(downBtn);
        tourList.appendChild(li);
      }
    }
    wrap.appendChild(tourList);

    // Guestbook form
    wrap.appendChild(makeEl(doc, 'h3', 'parity-mcd-subtitle', 'Sign Guestbook'));
    const gbForm = makeEl(doc, 'div', 'parity-mcd-guestbook-form');
    const authorInput = makeEl(doc, 'input', 'parity-mcd-input');
    authorInput.type = 'text';
    authorInput.placeholder = 'Visitor name';
    setData(authorInput, 'field', 'guestAuthor');

    const ratingSelect = buildSelect(doc, ['5', '4', '3', '2', '1'], '5', 'guestRating');

    const messageInput = makeEl(doc, 'input', 'parity-mcd-input');
    messageInput.type = 'text';
    messageInput.placeholder = 'Leave a note for the curator';
    setData(messageInput, 'field', 'guestMessage');

    const signBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Sign Guestbook');
    signBtn.type = 'button';
    setData(signBtn, 'action', 'sign-guestbook');
    bind(signBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.signGuestbook !== 'function') return;
      const rating = parseStrictInt(ratingSelect.value);
      const res = runtime.signGuestbook({
        author: authorInput.value,
        message: messageInput.value,
        rating: Number.isSafeInteger(rating) ? rating : 5,
      });
      if (res && res.ok) {
        setStatus(`Guestbook signed by ${res.entry.author}.`, true);
      } else {
        setStatus(`Guestbook failed: ${res?.error ?? 'error'}`, false);
      }
    }, dynamicListeners);

    gbForm.appendChild(authorInput);
    gbForm.appendChild(ratingSelect);
    gbForm.appendChild(messageInput);
    gbForm.appendChild(signBtn);
    wrap.appendChild(gbForm);

    const evicted = snap?.guestbookEvictedCount ?? 0;
    if (evicted > 0) {
      wrap.appendChild(makeEl(
        doc,
        'p',
        'parity-mcd-note',
        `Ring buffer evicted ${formatInt(evicted)} older guestbook entries.`,
      ));
    }

    const gbList = makeEl(doc, 'ul', 'parity-mcd-guestbook-list');
    if (guestbook.length === 0) {
      gbList.appendChild(makeEl(doc, 'li', 'parity-mcd-empty', 'No guestbook signatures yet.'));
    } else {
      for (let i = 0; i < guestbook.length; i += 1) {
        const entry = guestbook[i];
        const li = makeEl(
          doc,
          'li',
          'parity-mcd-guestbook-entry',
          `${entry.author} (${entry.rating}/5): ${entry.message}`,
        );
        setData(li, 'entryId', entry.id);
        gbList.appendChild(li);
      }
    }
    wrap.appendChild(gbList);
    return wrap;
  }

  function renderLedgerTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-mcd-ledger');
    const finance = snap?.finance && typeof snap.finance === 'object' && !Array.isArray(snap.finance)
      ? snap.finance
      : {};
    const ledger = (Array.isArray(snap?.ledger) ? snap.ledger : []).filter(
      (entry) => entry && typeof entry === 'object' && !Array.isArray(entry),
    );

    // Summary
    const summary = makeEl(doc, 'div', 'parity-mcd-summary');
    summary.appendChild(makeEl(
      doc,
      'div',
      'parity-mcd-stat',
      `Total Appraised Value: ${formatInt(snap?.totalAppraisedValue)} cr`,
    ));
    summary.appendChild(makeEl(
      doc,
      'div',
      'parity-mcd-stat',
      `Admission Fee: ${formatInt(finance.admissionFee)} cr | Collected: ${formatInt(finance.admissionBalance)} cr`,
    ));
    summary.appendChild(makeEl(
      doc,
      'div',
      'parity-mcd-stat',
      `Tip Jar: ${formatInt(finance.tipJarBalance)} cr | Vault Total: ${formatInt(finance.vaultBalance)} cr`,
    ));
    wrap.appendChild(summary);

    // Admission fee form
    const feeForm = makeEl(doc, 'div', 'parity-mcd-form');
    const feeInput = makeEl(doc, 'input', 'parity-mcd-input');
    feeInput.type = 'number';
    feeInput.placeholder = 'Admission fee (cr)';
    feeInput.value = formatInt(finance.admissionFee);
    setData(feeInput, 'field', 'admissionFee');
    const feeBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Set Admission Fee');
    feeBtn.type = 'button';
    setData(feeBtn, 'action', 'set-fee');
    bind(feeBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.setAdmissionFee !== 'function') return;
      const fee = parseStrictInt(feeInput.value, { allowZero: true });
      if (!Number.isSafeInteger(fee)) {
        setStatus('Admission fee must be a non-negative integer.', false);
        return;
      }
      const res = runtime.setAdmissionFee(fee);
      if (res && res.ok) {
        setStatus(`Admission fee set to ${res.admissionFee} cr.`, true);
      } else {
        setStatus(`Fee update failed: ${res?.error ?? 'error'}`, false);
      }
    }, dynamicListeners);
    feeForm.appendChild(feeInput);
    feeForm.appendChild(feeBtn);
    wrap.appendChild(feeForm);

    // Tip jar form
    const tipForm = makeEl(doc, 'div', 'parity-mcd-form');
    const donorInput = makeEl(doc, 'input', 'parity-mcd-input');
    donorInput.type = 'text';
    donorInput.placeholder = 'Donor name';
    setData(donorInput, 'field', 'tipDonor');
    const tipAmountInput = makeEl(doc, 'input', 'parity-mcd-input');
    tipAmountInput.type = 'number';
    tipAmountInput.placeholder = 'Tip amount (cr)';
    setData(tipAmountInput, 'field', 'tipAmount');
    const tipNoteInput = makeEl(doc, 'input', 'parity-mcd-input');
    tipNoteInput.type = 'text';
    tipNoteInput.placeholder = 'Tip note';
    setData(tipNoteInput, 'field', 'tipNote');
    const tipBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Add Tip');
    tipBtn.type = 'button';
    setData(tipBtn, 'action', 'add-tip');
    bind(tipBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.addTip !== 'function') return;
      const amount = parseStrictInt(tipAmountInput.value);
      if (!Number.isSafeInteger(amount)) {
        setStatus('Tip amount must be a positive integer.', false);
        return;
      }
      const res = runtime.addTip({
        donor: donorInput.value,
        amount,
        note: tipNoteInput.value,
      });
      if (res && res.ok) {
        setStatus(`Received ${res.amount} cr tip.`, true);
      } else {
        setStatus(`Tip failed: ${res?.error ?? 'error'}`, false);
      }
    }, dynamicListeners);
    tipForm.appendChild(donorInput);
    tipForm.appendChild(tipAmountInput);
    tipForm.appendChild(tipNoteInput);
    tipForm.appendChild(tipBtn);
    wrap.appendChild(tipForm);

    // Withdraw form
    const withdrawForm = makeEl(doc, 'div', 'parity-mcd-form');
    const withdrawSource = buildSelect(doc, ['tips', 'admission', 'all'], 'tips', 'withdrawSource');
    const withdrawAmountInput = makeEl(doc, 'input', 'parity-mcd-input');
    withdrawAmountInput.type = 'number';
    withdrawAmountInput.placeholder = 'Amount (blank for all)';
    setData(withdrawAmountInput, 'field', 'withdrawAmount');
    const withdrawBtn = makeEl(doc, 'button', 'parity-mcd-btn', 'Withdraw');
    withdrawBtn.type = 'button';
    setData(withdrawBtn, 'action', 'withdraw-tips');
    bind(withdrawBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.withdrawTips !== 'function') return;
      const raw = String(withdrawAmountInput.value ?? '').trim();
      const payload = { source: withdrawSource.value };
      if (raw !== '') {
        const amount = parseStrictInt(raw);
        if (!Number.isSafeInteger(amount)) {
          setStatus('Withdrawal amount must be a positive integer.', false);
          return;
        }
        payload.amount = amount;
      }
      const res = runtime.withdrawTips(payload);
      if (res && res.ok) {
        setStatus(`Withdrew ${res.withdrawn} cr (${res.source}).`, true);
      } else {
        setStatus(`Withdrawal failed: ${res?.error ?? 'error'}`, false);
      }
    }, dynamicListeners);
    withdrawForm.appendChild(withdrawSource);
    withdrawForm.appendChild(withdrawAmountInput);
    withdrawForm.appendChild(withdrawBtn);
    wrap.appendChild(withdrawForm);

    // Ledger list
    wrap.appendChild(makeEl(doc, 'h3', 'parity-mcd-subtitle', 'Admission & Tip Ledger'));
    const ledgerList = makeEl(doc, 'ul', 'parity-mcd-ledger-list');
    if (ledger.length === 0) {
      ledgerList.appendChild(makeEl(doc, 'li', 'parity-mcd-empty', 'No ledger entries yet.'));
    } else {
      for (let i = 0; i < ledger.length; i += 1) {
        const entry = ledger[i];
        const li = makeEl(
          doc,
          'li',
          'parity-mcd-ledger-entry',
          `#${entry.seq} [${entry.kind}] ${entry.actor}: ${formatInt(entry.amount)} cr (bal ${formatInt(entry.balanceAfter)} cr)${entry.note ? ` - ${entry.note}` : ''}`,
        );
        setData(li, 'ledgerSeq', entry.seq);
        ledgerList.appendChild(li);
      }
    }
    wrap.appendChild(ledgerList);
    return wrap;
  }

  function renderBody(snap) {
    clearBucket(dynamicListeners);
    clearNode(bodyEl);
    if (activeTab === 'halls') {
      bodyEl.appendChild(renderHallsTab(snap));
    } else if (activeTab === 'tour') {
      bodyEl.appendChild(renderTourTab(snap));
    } else {
      bodyEl.appendChild(renderLedgerTab(snap));
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? getSnap();
    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return;
    lastSnapshot = snap;

    if (snap.museumName) {
      titleEl.textContent = String(snap.museumName);
    }
    tagBadge.textContent = String(snap.parity?.objectTag ?? 'ONAT');
    exhibitsMetric.textContent = `Exhibits: ${formatInt(snap.exhibitCount)}`;
    visitorsMetric.textContent = `Views: ${formatInt(snap.visitorStats?.totalViews)}`;
    tipsMetric.textContent = `Tips: ${formatInt(snap.finance?.tipJarBalance)} cr`;

    syncTabButtons();
    renderBody(snap);
  }

  const unsubscribe = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  container.appendChild(el);
  update(getSnap());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearBucket(dynamicListeners);
    clearBucket(staticListeners);
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
