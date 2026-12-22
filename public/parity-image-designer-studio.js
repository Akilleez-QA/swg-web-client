// Pure-DOM Classic SWG Source Image Designer Studio, Stat Migration & Consent Session panel.
// Strictly textContent for all dynamic values, zero unsafe HTML sinks, zero external deps.

const UI_TABS = Object.freeze([
  Object.freeze({ id: 'appearance', label: 'Appearance' }),
  Object.freeze({ id: 'stat-migration', label: 'Stat Migration' }),
  Object.freeze({ id: 'session-fee', label: 'Session & Fee' }),
]);

const CUSTOMIZATION_SLOTS = Object.freeze([
  Object.freeze({ id: 'hair', label: 'Hair Style' }),
  Object.freeze({ id: 'skin', label: 'Skin Tone' }),
  Object.freeze({ id: 'makeup', label: 'Makeup / Markings' }),
  Object.freeze({ id: 'body', label: 'Body Build' }),
  Object.freeze({ id: 'height', label: 'Height Scale' }),
  Object.freeze({ id: 'eye', label: 'Eye Color' }),
]);

const STAT_DEFS = Object.freeze([
  Object.freeze({ id: 'health', label: 'Health' }),
  Object.freeze({ id: 'strength', label: 'Strength' }),
  Object.freeze({ id: 'constitution', label: 'Constitution' }),
  Object.freeze({ id: 'action', label: 'Action' }),
  Object.freeze({ id: 'quickness', label: 'Quickness' }),
  Object.freeze({ id: 'stamina', label: 'Stamina' }),
  Object.freeze({ id: 'mind', label: 'Mind' }),
  Object.freeze({ id: 'focus', label: 'Focus' }),
  Object.freeze({ id: 'willpower', label: 'Willpower' }),
]);

const SPECIES_OPTIONS = Object.freeze([
  Object.freeze({ id: 'human', label: 'Human' }),
  Object.freeze({ id: 'twilek', label: "Twi'lek" }),
  Object.freeze({ id: 'wookiee', label: 'Wookiee' }),
  Object.freeze({ id: 'zabrak', label: 'Zabrak' }),
  Object.freeze({ id: 'trandoshan', label: 'Trandoshan' }),
  Object.freeze({ id: 'bothan', label: 'Bothan' }),
  Object.freeze({ id: 'mon_calamari', label: 'Mon Calamari' }),
  Object.freeze({ id: 'rodian', label: 'Rodian' }),
  Object.freeze({ id: 'sullustan', label: 'Sullustan' }),
  Object.freeze({ id: 'ithorian', label: 'Ithorian' }),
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
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function parseFiniteNumber(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return Number.NaN;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.NaN;
}

function formatOutcome(res, label) {
  if (!res || typeof res !== 'object') return `${label}: ignored`;
  if (!res.ok) return `${label} rejected (${res.code ?? 'error'}): ${res.error ?? 'failed'}`;
  return `${label}: ok`;
}

export function mountImageDesignerStudioPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
  const persistentListeners = [];
  let dynamicListeners = [];
  let activeTab = 'appearance';
  let latestSnap = null;
  let destroyed = false;

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { node, event, handler } = bucket[i];
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  function bind(node, event, handler, bucket = persistentListeners) {
    if (typeof node?.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    bucket.push({ node, event, handler });
  }

  function makeButton(className, label, role, handler, bucket = persistentListeners) {
    const btn = makeEl(doc, 'button', className, label);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
    if (role) setData(btn, 'role', role);
    if (typeof handler === 'function') bind(btn, 'click', handler, bucket);
    return btn;
  }

  function emitOutcome(label, res) {
    statusLine.textContent = formatOutcome(res, label);
    if (onAction) onAction(res);
  }

  const root = makeEl(doc, 'div', 'parity-image-designer-studio-panel');
  setData(root, 'parityFeature', 'image-designer-studio');

  // Header
  const header = makeEl(doc, 'header', 'pids-header');
  const titleEl = makeEl(doc, 'h2', 'pids-title', opts.title || 'Image Designer Studio');
  const phaseBadge = makeEl(doc, 'span', 'pids-phase-badge', 'Phase: idle');
  setData(phaseBadge, 'role', 'phase-badge');
  const consentBadge = makeEl(doc, 'span', 'pids-consent-badge', 'Designer: No · Client: No');
  setData(consentBadge, 'role', 'consent-badge');
  const summaryLine = makeEl(doc, 'div', 'pids-summary', 'Species: Human · Fee: 0 · Pool: 4500 / 4500');
  setData(summaryLine, 'role', 'summary-line');
  const statusLine = makeEl(doc, 'div', 'pids-action-status', 'Ready');
  setData(statusLine, 'role', 'action-status');
  header.appendChild(titleEl);
  header.appendChild(phaseBadge);
  header.appendChild(consentBadge);
  header.appendChild(summaryLine);
  header.appendChild(statusLine);
  root.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pids-tab-bar');
  setData(tabBar, 'role', 'tab-bar');
  const tabButtons = new Map();
  for (let i = 0; i < UI_TABS.length; i += 1) {
    const tab = UI_TABS[i];
    const btn = makeButton('pids-tab-btn', tab.label, 'tab-button', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabState();
      if (latestSnap) renderActiveBody(latestSnap);
    });
    setData(btn, 'tab', tab.id);
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Sections
  const sections = new Map();

  // Tab 1: Appearance
  const appearanceSection = makeEl(doc, 'section', 'pids-section pids-appearance');
  setData(appearanceSection, 'tabPanel', 'appearance');
  const speciesLine = makeEl(doc, 'div', 'pids-species-line', 'Species: Human');
  setData(speciesLine, 'role', 'species-line');
  const slotsContainer = makeEl(doc, 'div', 'pids-slots-list');
  setData(slotsContainer, 'role', 'slots-container');
  appearanceSection.appendChild(speciesLine);
  appearanceSection.appendChild(slotsContainer);
  sections.set('appearance', appearanceSection);
  root.appendChild(appearanceSection);

  // Tab 2: Stat Migration
  const statSection = makeEl(doc, 'section', 'pids-section pids-stat-migration');
  setData(statSection, 'tabPanel', 'stat-migration');
  const poolLine = makeEl(doc, 'div', 'pids-pool-line', 'Allocated: 4500 / 4500 (Conserved)');
  setData(poolLine, 'role', 'pool-line');
  const statRowsContainer = makeEl(doc, 'div', 'pids-stat-rows');
  setData(statRowsContainer, 'role', 'stat-rows');
  const statInputs = new Map();
  const statDeltaLabels = new Map();
  for (let i = 0; i < STAT_DEFS.length; i += 1) {
    const stat = STAT_DEFS[i];
    const row = makeEl(doc, 'div', 'pids-stat-row');
    setData(row, 'role', 'stat-row');
    setData(row, 'stat', stat.id);
    const labelEl = makeEl(doc, 'span', 'pids-stat-label', stat.label);
    const input = makeEl(doc, 'input', 'pids-stat-input');
    input.setAttribute?.('type', 'number');
    setData(input, 'role', 'stat-input');
    setData(input, 'stat', stat.id);
    const deltaEl = makeEl(doc, 'span', 'pids-stat-delta', '0');
    setData(deltaEl, 'role', 'stat-delta');
    setData(deltaEl, 'stat', stat.id);
    statInputs.set(stat.id, input);
    statDeltaLabels.set(stat.id, deltaEl);
    row.appendChild(labelEl);
    row.appendChild(input);
    row.appendChild(deltaEl);
    statRowsContainer.appendChild(row);
  }
  const applyStatsBtn = makeButton('pids-apply-stats-btn', 'Apply Stat Allocation', 'apply-stats-button', () => {
    if (destroyed || !runtime || typeof runtime.setStatAllocation !== 'function') return;
    const nextStats = {};
    for (let i = 0; i < STAT_DEFS.length; i += 1) {
      const id = STAT_DEFS[i].id;
      nextStats[id] = parseFiniteNumber(statInputs.get(id).value);
    }
    emitOutcome('Apply stats', runtime.setStatAllocation(nextStats));
  });
  statSection.appendChild(poolLine);
  statSection.appendChild(statRowsContainer);
  statSection.appendChild(applyStatsBtn);
  sections.set('stat-migration', statSection);
  root.appendChild(statSection);

  // Tab 3: Session & Fee
  const sessionSection = makeEl(doc, 'section', 'pids-section pids-session-fee');
  setData(sessionSection, 'tabPanel', 'session-fee');

  const sessionMeta = makeEl(doc, 'div', 'pids-session-meta', 'No active session');
  setData(sessionMeta, 'role', 'session-meta');
  const startControls = makeEl(doc, 'div', 'pids-start-controls');
  const designerNameInput = makeEl(doc, 'input', 'pids-designer-name-input');
  setData(designerNameInput, 'role', 'designer-name-input');
  designerNameInput.value = 'Image Designer';
  const clientNameInput = makeEl(doc, 'input', 'pids-client-name-input');
  setData(clientNameInput, 'role', 'client-name-input');
  clientNameInput.value = 'Client';
  const speciesSelect = makeEl(doc, 'select', 'pids-species-select');
  setData(speciesSelect, 'role', 'species-select');
  for (let i = 0; i < SPECIES_OPTIONS.length; i += 1) {
    const sp = SPECIES_OPTIONS[i];
    const opt = makeEl(doc, 'option', '', sp.label);
    opt.value = sp.id;
    speciesSelect.appendChild(opt);
  }
  speciesSelect.value = 'human';
  const tentCheckbox = makeEl(doc, 'input', 'pids-tent-checkbox');
  tentCheckbox.setAttribute?.('type', 'checkbox');
  setData(tentCheckbox, 'role', 'studio-tent-checkbox');
  tentCheckbox.checked = false;
  const startBtn = makeButton('pids-start-btn', 'Start Session', 'start-session-button', () => {
    if (destroyed || !runtime || typeof runtime.startSession !== 'function') return;
    emitOutcome('Start session', runtime.startSession({
      designerName: designerNameInput.value,
      clientName: clientNameInput.value,
      species: speciesSelect.value || 'human',
      inStudioTent: Boolean(tentCheckbox.checked),
    }));
  });
  startControls.appendChild(designerNameInput);
  startControls.appendChild(clientNameInput);
  startControls.appendChild(speciesSelect);
  startControls.appendChild(tentCheckbox);
  startControls.appendChild(startBtn);

  const economyBox = makeEl(doc, 'div', 'pids-economy-box');
  const economyLine = makeEl(doc, 'div', 'pids-economy-line', 'Credits: 0 · Escrow: 0 · Bonus: 0');
  setData(economyLine, 'role', 'economy-line');
  const feeInput = makeEl(doc, 'input', 'pids-fee-input');
  feeInput.setAttribute?.('type', 'number');
  setData(feeInput, 'role', 'fee-input');
  feeInput.value = '0';
  const setFeeBtn = makeButton('pids-set-fee-btn', 'Set Offer Fee', 'set-fee-button', () => {
    if (destroyed || !runtime || typeof runtime.setOfferFee !== 'function') return;
    emitOutcome('Set fee', runtime.setOfferFee(parseFiniteNumber(feeInput.value)));
  });
  economyBox.appendChild(economyLine);
  economyBox.appendChild(feeInput);
  economyBox.appendChild(setFeeBtn);

  const consentControls = makeEl(doc, 'div', 'pids-consent-controls');
  const acceptDesignerBtn = makeButton('pids-accept-designer-btn', 'Designer Accept', 'accept-designer-button', () => {
    if (destroyed || !runtime || typeof runtime.acceptDesigner !== 'function') return;
    emitOutcome('Designer accept', runtime.acceptDesigner());
  });
  const acceptClientBtn = makeButton('pids-accept-client-btn', 'Client Accept', 'accept-client-button', () => {
    if (destroyed || !runtime || typeof runtime.acceptClient !== 'function') return;
    emitOutcome('Client accept', runtime.acceptClient());
  });
  const completeBtn = makeButton('pids-complete-btn', 'Complete Session', 'complete-session-button', () => {
    if (destroyed || !runtime || typeof runtime.completeSession !== 'function') return;
    emitOutcome('Complete session', runtime.completeSession());
  });
  const cancelReasonInput = makeEl(doc, 'input', 'pids-cancel-reason-input');
  setData(cancelReasonInput, 'role', 'cancel-reason-input');
  cancelReasonInput.value = 'Cancelled by user';
  const cancelBtn = makeButton('pids-cancel-btn', 'Cancel Session', 'cancel-session-button', () => {
    if (destroyed || !runtime || typeof runtime.cancelSession !== 'function') return;
    emitOutcome('Cancel session', runtime.cancelSession(cancelReasonInput.value));
  });
  consentControls.appendChild(acceptDesignerBtn);
  consentControls.appendChild(acceptClientBtn);
  consentControls.appendChild(completeBtn);
  consentControls.appendChild(cancelReasonInput);
  consentControls.appendChild(cancelBtn);

  const historyList = makeEl(doc, 'div', 'pids-history-list');
  setData(historyList, 'role', 'history-list');

  sessionSection.appendChild(sessionMeta);
  sessionSection.appendChild(startControls);
  sessionSection.appendChild(economyBox);
  sessionSection.appendChild(consentControls);
  sessionSection.appendChild(historyList);
  sections.set('session-fee', sessionSection);
  root.appendChild(sessionSection);

  function syncTabState() {
    for (const [id, btn] of tabButtons.entries()) {
      const isActive = id === activeTab;
      setData(btn, 'active', isActive ? 'true' : 'false');
      if (btn.attributes && typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      }
    }
    for (const [id, sec] of sections.entries()) {
      const isActive = id === activeTab;
      setData(sec, 'active', isActive ? 'true' : 'false');
      if (sec.style) sec.style.display = isActive ? '' : 'none';
    }
  }

  function renderAppearance(snap) {
    clearBucket(dynamicListeners);
    clearNode(slotsContainer);
    const custom = snap.customization || {};
    speciesLine.textContent = `Species: ${custom.speciesLabel ?? custom.species ?? 'Human'}`;
    const staged = custom.staged || {};
    const specs = custom.slotSpecs || {};

    for (let i = 0; i < CUSTOMIZATION_SLOTS.length; i += 1) {
      const slot = CUSTOMIZATION_SLOTS[i];
      const spec = specs[slot.id] || { supported: true, min: 0, max: 100 };
      const card = makeEl(doc, 'div', 'pids-slot-row');
      setData(card, 'role', 'customization-slot');
      setData(card, 'slot', slot.id);

      const labelEl = makeEl(doc, 'span', 'pids-slot-label', slot.label);
      const rangeEl = makeEl(
        doc,
        'span',
        'pids-slot-range',
        spec.supported ? `${spec.min}..${spec.max}` : 'Unsupported',
      );
      setData(rangeEl, 'role', 'slot-range');
      const valueEl = makeEl(doc, 'span', 'pids-slot-value', String(staged[slot.id] ?? 0));
      setData(valueEl, 'role', 'slot-value');

      const input = makeEl(doc, 'input', 'pids-slot-input');
      input.setAttribute?.('type', 'number');
      setData(input, 'role', 'slot-input');
      setData(input, 'slot', slot.id);
      input.value = String(staged[slot.id] ?? 0);

      const applyBtn = makeButton('pids-slot-apply-btn', 'Apply', 'slot-apply-button', () => {
        if (destroyed || !runtime || typeof runtime.setCustomizationSlot !== 'function') return;
        emitOutcome(`Set ${slot.id}`, runtime.setCustomizationSlot(slot.id, parseFiniteNumber(input.value)));
      }, dynamicListeners);
      setData(applyBtn, 'slot', slot.id);

      card.appendChild(labelEl);
      card.appendChild(rangeEl);
      card.appendChild(valueEl);
      card.appendChild(input);
      card.appendChild(applyBtn);
      slotsContainer.appendChild(card);
    }
  }

  function renderStats(snap) {
    const stats = snap.stats || {};
    const staged = stats.staged || {};
    const deltas = stats.deltas || {};
    const total = stats.allocatedTotal ?? 0;
    const pool = stats.poolTotal ?? 0;
    poolLine.textContent = `Allocated: ${total} / ${pool} (${stats.conserved ? 'Conserved' : 'Mismatch'})`;

    for (let i = 0; i < STAT_DEFS.length; i += 1) {
      const id = STAT_DEFS[i].id;
      const input = statInputs.get(id);
      if (input) input.value = String(staged[id] ?? 0);
      const deltaLabel = statDeltaLabels.get(id);
      if (deltaLabel) {
        const d = deltas[id] ?? 0;
        deltaLabel.textContent = d > 0 ? `+${d}` : String(d);
      }
    }
  }

  function renderSessionAndFee(snap) {
    const s = snap.session;
    const econ = snap.economy || {};
    if (s) {
      const tentTag = s.inStudioTent ? 'Studio Tent (+bonus)' : 'Field';
      const cancelNote = s.cancelReason ? ` · Reason: ${s.cancelReason}` : '';
      sessionMeta.textContent = `${s.designerName} -> ${s.clientName} · ${tentTag} · Remaining: ${s.remainingMs}ms${cancelNote}`;
    } else {
      sessionMeta.textContent = 'No active session';
    }
    economyLine.textContent = `Credits: ${econ.clientCredits ?? 0} · Escrow: ${econ.escrowCredits ?? 0} · Bonus: ${econ.projectedBonusCredits ?? 0} · Payout: ${econ.projectedDesignerPayout ?? 0}`;

    clearNode(historyList);
    const entries = Array.isArray(snap.history) ? snap.history : [];
    for (let i = 0; i < entries.length; i += 1) {
      const item = entries[i];
      const text = item.reason
        ? `[${item.atMs}ms] ${item.type}: ${item.reason}`
        : `[${item.atMs}ms] ${item.type}`;
      const row = makeEl(doc, 'div', 'pids-history-row', text);
      setData(row, 'role', 'history-entry');
      historyList.appendChild(row);
    }
  }

  function renderActiveBody(snap) {
    if (activeTab === 'appearance') {
      renderAppearance(snap);
    } else if (activeTab === 'stat-migration') {
      renderStats(snap);
    } else {
      renderSessionAndFee(snap);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!snap) return;
    latestSnap = snap;

    const custom = snap.customization || {};
    const stats = snap.stats || {};
    const consent = snap.consent || {};
    const econ = snap.economy || {};

    phaseBadge.textContent = `Phase: ${snap.phase ?? 'idle'}`;
    consentBadge.textContent = `Designer: ${consent.designerAccepted ? 'Yes' : 'No'} · Client: ${consent.clientAccepted ? 'Yes' : 'No'}`;
    summaryLine.textContent = `Species: ${custom.speciesLabel ?? custom.species ?? 'Human'} · Fee: ${econ.offerFee ?? 0} · Pool: ${stats.allocatedTotal ?? 0} / ${stats.poolTotal ?? 0}`;

    renderAppearance(snap);
    renderStats(snap);
    renderSessionAndFee(snap);
    syncTabState();
  }

  const unsubscribe = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }
  syncTabState();
  update();

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearBucket(dynamicListeners);
    clearBucket(persistentListeners);
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
