// Pure-DOM Armor/Clothing Sockets, SEA Skill Tapes & RE Bit Crafting panel.
// Zero external dependencies, zero dynamic code execution, works in both real
// browsers and minimal mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'garments', label: 'Garments & Sockets' }),
  Object.freeze({ id: 'crafting', label: 'SEA Crafting' }),
  Object.freeze({ id: 'totals', label: 'Total Skill Mods' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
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

function ensureDataset(node) {
  if (!node.dataset) node.dataset = {};
  return node.dataset;
}

function setData(node, key, value) {
  const ds = ensureDataset(node);
  ds[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attr, String(value));
  }
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatMods(mods) {
  if (!isRecord(mods)) return 'none';
  const keys = Object.keys(mods).sort();
  if (keys.length === 0) return 'none';
  return keys.map((k) => `${k} +${mods[k]}`).join(', ');
}

export function mountArmorSocketsSealingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountArmorSocketsSealingPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountArmorSocketsSealingPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountArmorSocketsSealingPanel requires an armor-sockets-sealing runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'garments';
  let selectedPowerBitId = '';
  const staticListeners = [];
  const dynamicListeners = [];

  function trackStatic(node, event, handler) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      staticListeners.push({ node, event, handler });
    }
  }

  function clearDynamicListeners() {
    for (const entry of dynamicListeners) {
      entry.node.removeEventListener?.(entry.event, entry.handler);
    }
    dynamicListeners.length = 0;
  }

  function trackDynamic(node, event, handler) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      dynamicListeners.push({ node, event, handler });
    }
  }

  const root = makeEl(doc, 'section', 'parity-armor-sockets-sealing-panel');
  setData(root, 'parityFeature', 'armor-sockets-sealing');

  // Header
  const header = makeEl(doc, 'header', 'pass-header');
  header.appendChild(makeEl(doc, 'h2', 'pass-title', options.title ?? 'Armor & Clothing Sockets'));
  const badgeEl = makeEl(doc, 'span', 'pass-tag-badge', 'TANO');
  setData(badgeEl, 'role', 'object-tag');
  header.appendChild(badgeEl);
  root.appendChild(header);

  // Feedback bar
  const feedbackEl = makeEl(doc, 'div', 'pass-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  root.appendChild(feedbackEl);

  function setFeedback(text, kind = 'info') {
    feedbackEl.textContent = String(text ?? '');
    setData(feedbackEl, 'kind', kind);
  }

  // Tab bar
  const tablist = makeEl(doc, 'div', 'pass-tablist');
  setAttr(tablist, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    if (destroyed || !tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      const selected = tab.id === activeTab;
      if (btn) {
        setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
        setData(btn, 'active', selected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !selected;
        setData(panel, 'active', selected ? 'true' : 'false');
      }
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pass-tab', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackStatic(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tablist.appendChild(btn);

    const panel = makeEl(doc, 'div', `pass-tabpanel pass-panel-${tab.id}`);
    setData(panel, 'tabpanel', tab.id);
    setAttr(panel, 'role', 'tabpanel');
    panel.hidden = tab.id !== activeTab;
    setData(panel, 'active', tab.id === activeTab ? 'true' : 'false');
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tablist);

  // --- Tab 1: Garments & Sockets ---
  const garmentsPanel = tabPanels.get('garments');
  const socketControls = makeEl(doc, 'div', 'pass-socket-controls');
  const garmentSelect = makeEl(doc, 'select', 'pass-garment-select');
  setData(garmentSelect, 'role', 'socket-garment-select');
  const attachmentSelect = makeEl(doc, 'select', 'pass-attachment-select');
  setData(attachmentSelect, 'role', 'socket-attachment-select');
  const socketBtn = makeEl(doc, 'button', 'pass-socket-btn', 'Socket');
  socketBtn.type = 'button';
  setData(socketBtn, 'role', 'socket-btn');

  socketControls.appendChild(garmentSelect);
  socketControls.appendChild(attachmentSelect);
  socketControls.appendChild(socketBtn);
  garmentsPanel.appendChild(socketControls);

  const garmentList = makeEl(doc, 'div', 'pass-garment-list');
  setData(garmentList, 'role', 'garment-list');
  garmentsPanel.appendChild(garmentList);

  trackStatic(socketBtn, 'click', () => {
    if (destroyed || typeof runtime.socketAttachment !== 'function') return;
    const gid = garmentSelect.value;
    const aid = attachmentSelect.value;
    const res = runtime.socketAttachment(gid, aid);
    if (res && res.ok) {
      setFeedback(`Socketed ${res.attachment.name} into ${res.garment.name}.`, 'ok');
    } else {
      setFeedback(res?.error ?? 'Failed to socket attachment.', 'error');
    }
  });

  // --- Tab 2: SEA Crafting ---
  const craftingPanel = tabPanels.get('crafting');
  const craftForm = makeEl(doc, 'div', 'pass-craft-form');

  const modKeyInput = makeEl(doc, 'input', 'pass-mod-key-input');
  modKeyInput.type = 'text';
  modKeyInput.value = 'rifle_speed';
  setData(modKeyInput, 'role', 'mod-key-input');

  const modValueInput = makeEl(doc, 'input', 'pass-mod-value-input');
  modValueInput.type = 'number';
  modValueInput.value = '5';
  setData(modValueInput, 'role', 'mod-value-input');

  const powerKeyInput = makeEl(doc, 'input', 'pass-power-key-input');
  powerKeyInput.type = 'text';
  powerKeyInput.value = 'precision';
  setData(powerKeyInput, 'role', 'power-key-input');

  const powerValueInput = makeEl(doc, 'input', 'pass-power-value-input');
  powerValueInput.type = 'number';
  powerValueInput.value = '25';
  setData(powerValueInput, 'role', 'power-value-input');

  const ratioInput = makeEl(doc, 'input', 'pass-ratio-input');
  ratioInput.type = 'number';
  ratioInput.value = '5';
  setData(ratioInput, 'role', 'ratio-input');

  const seaKindSelect = makeEl(doc, 'select', 'pass-sea-kind-select');
  setData(seaKindSelect, 'role', 'sea-kind-select');
  for (const kind of ['clothing', 'armor']) {
    const opt = makeEl(doc, 'option', '', kind);
    opt.value = kind;
    seaKindSelect.appendChild(opt);
  }
  seaKindSelect.value = 'clothing';

  const createPowerBtn = makeEl(doc, 'button', 'pass-power-btn', 'Create Power Bit');
  createPowerBtn.type = 'button';
  setData(createPowerBtn, 'role', 'create-power-bit-btn');

  const combineBtn = makeEl(doc, 'button', 'pass-combine-btn', 'Combine SEA');
  combineBtn.type = 'button';
  setData(combineBtn, 'role', 'combine-btn');

  craftForm.appendChild(modKeyInput);
  craftForm.appendChild(modValueInput);
  craftForm.appendChild(powerKeyInput);
  craftForm.appendChild(powerValueInput);
  craftForm.appendChild(ratioInput);
  craftForm.appendChild(seaKindSelect);
  craftForm.appendChild(createPowerBtn);
  craftForm.appendChild(combineBtn);
  craftingPanel.appendChild(craftForm);

  const powerBitList = makeEl(doc, 'div', 'pass-powerbit-list');
  setData(powerBitList, 'role', 'power-bit-list');
  craftingPanel.appendChild(powerBitList);

  const attachmentList = makeEl(doc, 'div', 'pass-attachment-list');
  setData(attachmentList, 'role', 'attachment-list');
  craftingPanel.appendChild(attachmentList);

  trackStatic(createPowerBtn, 'click', () => {
    if (destroyed || typeof runtime.createPowerBit !== 'function') return;
    const res = runtime.createPowerBit(
      String(powerKeyInput.value ?? '').trim(),
      Number(powerValueInput.value),
    );
    if (res && res.ok) {
      selectedPowerBitId = res.powerBit.id;
      setFeedback(`Created power bit ${res.powerBit.modKey} (${res.powerBit.value}).`, 'ok');
    } else {
      setFeedback(res?.error ?? 'Failed to create power bit.', 'error');
    }
  });

  trackStatic(combineBtn, 'click', () => {
    if (destroyed || typeof runtime.combineSea !== 'function') return;
    const modBit = {
      modKey: String(modKeyInput.value ?? '').trim(),
      value: Number(modValueInput.value),
    };
    const powerBit = selectedPowerBitId
      ? selectedPowerBitId
      : {
          modKey: String(powerKeyInput.value ?? '').trim(),
          value: Number(powerValueInput.value),
        };
    const ratio = Number(ratioInput.value);
    const kind = seaKindSelect.value || 'clothing';
    const res = runtime.combineSea([modBit], powerBit, ratio, { kind });
    if (res && res.ok) {
      const warnCount = Array.isArray(res.warnings) ? res.warnings.length : 0;
      const suffix = warnCount > 0 ? ` (${warnCount} cap warning${warnCount === 1 ? '' : 's'})` : '';
      setFeedback(`Combined ${res.attachment.name}${suffix}.`, warnCount > 0 ? 'warn' : 'ok');
    } else {
      setFeedback(res?.error ?? 'Failed to combine SEA.', 'error');
    }
  });

  // --- Tab 3: Total Skill Mods ---
  const totalsPanel = tabPanels.get('totals');
  const totalsSummary = makeEl(doc, 'div', 'pass-totals-summary', 'Total: 0 / 150');
  setData(totalsSummary, 'role', 'totals-summary');
  totalsPanel.appendChild(totalsSummary);

  const warningsBox = makeEl(doc, 'div', 'pass-cap-warnings');
  setData(warningsBox, 'role', 'cap-warnings');
  totalsPanel.appendChild(warningsBox);

  const totalsList = makeEl(doc, 'div', 'pass-totals-list');
  setData(totalsList, 'role', 'totals-list');
  totalsPanel.appendChild(totalsList);

  for (const tab of TABS) {
    root.appendChild(tabPanels.get(tab.id));
  }

  container.appendChild(root);

  function renderSelectOptions(selectEl, items, formatLabel, emptyLabel) {
    const prevValue = selectEl.value;
    clearNode(selectEl);
    if (!items || items.length === 0) {
      const opt = makeEl(doc, 'option', '', emptyLabel);
      opt.value = '';
      selectEl.appendChild(opt);
      selectEl.value = '';
      return;
    }
    let foundPrev = false;
    for (const item of items) {
      const opt = makeEl(doc, 'option', '', formatLabel(item));
      opt.value = item.id;
      if (item.id === prevValue) foundPrev = true;
      selectEl.appendChild(opt);
    }
    selectEl.value = foundPrev ? prevValue : items[0].id;
  }

  function render(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    clearDynamicListeners();

    badgeEl.textContent = snapshot.objectTag ? String(snapshot.objectTag) : 'TANO';

    const garments = Array.isArray(snapshot.garments) ? snapshot.garments.filter(isRecord) : [];
    const attachments = Array.isArray(snapshot.attachments) ? snapshot.attachments.filter(isRecord) : [];
    const powerBits = Array.isArray(snapshot.powerBits) ? snapshot.powerBits.filter(isRecord) : [];
    const unsocketed = attachments.filter((a) => !a.socketedInto);

    // Tab 1: Garments & Sockets
    renderSelectOptions(
      garmentSelect,
      garments,
      (g) => `${g.name} [${g.kind}] (${g.socketsUsed}/${g.sockets})`,
      'No garments',
    );
    renderSelectOptions(
      attachmentSelect,
      unsocketed,
      (a) => `${a.name} [${a.kind}]`,
      'No available attachments',
    );

    clearNode(garmentList);
    if (garments.length === 0) {
      garmentList.appendChild(makeEl(doc, 'div', 'pass-empty', 'No garments registered.'));
    } else {
      for (const g of garments) {
        const card = makeEl(doc, 'div', 'pass-garment-card');
        setData(card, 'role', 'garment-card');
        setData(card, 'garmentId', g.id);

        const titleRow = makeEl(doc, 'div', 'pass-garment-title-row');
        titleRow.appendChild(makeEl(doc, 'strong', 'pass-garment-name', g.name));
        titleRow.appendChild(makeEl(doc, 'span', `pass-kind-badge pass-kind-${g.kind}`, g.kind));
        titleRow.appendChild(
          makeEl(doc, 'span', 'pass-socket-count', `Sockets: ${g.socketsUsed}/${g.sockets}`),
        );
        card.appendChild(titleRow);

        const socketedIds = Array.isArray(g.socketedAttachmentIds) ? g.socketedAttachmentIds : [];
        const socketedEl = makeEl(
          doc,
          'div',
          'pass-socketed-items',
          socketedIds.length > 0
            ? `Socketed: ${socketedIds.join(', ')}`
            : 'Socketed: none',
        );
        card.appendChild(socketedEl);
        garmentList.appendChild(card);
      }
    }

    // Tab 2: SEA Crafting
    clearNode(powerBitList);
    if (powerBits.length === 0) {
      powerBitList.appendChild(makeEl(doc, 'div', 'pass-empty', 'No power bits created.'));
    } else {
      for (const pb of powerBits) {
        const row = makeEl(doc, 'button', 'pass-powerbit-item', `${pb.id}: ${pb.modKey} (${pb.value})`);
        row.type = 'button';
        setData(row, 'role', 'power-bit-item');
        setData(row, 'selected', pb.id === selectedPowerBitId ? 'true' : 'false');
        trackDynamic(row, 'click', () => {
          selectedPowerBitId = pb.id;
          setFeedback(`Selected power bit ${pb.id} (${pb.modKey} ${pb.value}).`, 'info');
          render(snapshot);
        });
        powerBitList.appendChild(row);
      }
    }

    clearNode(attachmentList);
    if (attachments.length === 0) {
      attachmentList.appendChild(makeEl(doc, 'div', 'pass-empty', 'No attachments or SEAs crafted.'));
    } else {
      for (const a of attachments) {
        const row = makeEl(doc, 'div', 'pass-attachment-card');
        setData(row, 'role', 'attachment-card');
        setData(row, 'attachmentId', a.id);
        row.appendChild(makeEl(doc, 'strong', 'pass-attachment-name', a.name));
        row.appendChild(makeEl(doc, 'span', `pass-kind-badge pass-kind-${a.kind}`, a.kind));
        row.appendChild(makeEl(doc, 'span', 'pass-attachment-mods', formatMods(a.mods)));
        if (a.capped) {
          const warn = makeEl(doc, 'span', 'pass-cap-badge', 'CAPPED');
          setData(warn, 'role', 'cap-warning-badge');
          row.appendChild(warn);
        }
        const stateText = a.socketedInto ? `In ${a.socketedInto}` : 'Available';
        row.appendChild(makeEl(doc, 'span', 'pass-attachment-state', stateText));
        attachmentList.appendChild(row);
      }
    }

    // Tab 3: Total Skill Mods
    const totals = isRecord(snapshot.statTotals) ? snapshot.statTotals : {
      perStatCap: 25,
      totalCap: 150,
      rawTotal: 0,
      effectiveTotal: 0,
      totalCapExceeded: false,
      stats: {},
      warnings: [],
    };
    totalsSummary.textContent = `Effective Total: ${totals.effectiveTotal} / ${totals.totalCap} (Raw: ${totals.rawTotal})`;

    clearNode(warningsBox);
    const warnings = Array.isArray(totals.warnings) ? totals.warnings.filter(isRecord) : [];
    for (const w of warnings) {
      const badge = makeEl(doc, 'span', 'pass-warning-badge', w.message ?? 'Cap exceeded');
      setData(badge, 'role', 'cap-warning-badge');
      setData(badge, 'scope', w.scope ?? 'unknown');
      warningsBox.appendChild(badge);
    }

    clearNode(totalsList);
    const statKeys = isRecord(totals.stats)
      ? Object.keys(totals.stats).sort()
      : [];
    if (statKeys.length === 0) {
      totalsList.appendChild(makeEl(doc, 'div', 'pass-empty', 'No active skill mods.'));
    } else {
      for (const key of statKeys) {
        const entry = totals.stats[key];
        if (!isRecord(entry)) continue;
        const row = makeEl(doc, 'div', 'pass-stat-row');
        setData(row, 'role', 'stat-row');
        setData(row, 'modKey', key);
        row.appendChild(makeEl(doc, 'span', 'pass-stat-key', key));
        row.appendChild(
          makeEl(
            doc,
            'span',
            'pass-stat-val',
            `+${entry.effective} / +${entry.cap} (raw +${entry.raw})`,
          ),
        );
        if (entry.capped) {
          const capBadge = makeEl(doc, 'span', 'pass-cap-badge', `CAP +${entry.overflow} wasted`);
          setData(capBadge, 'role', 'cap-warning-badge');
          row.appendChild(capBadge);
        }
        totalsList.appendChild(row);
      }
    }
  }

  let unsubscribe = null;
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snapshot) => {
      render(snapshot);
    });
  }

  render(runtime.getSnapshot());
  selectTab(activeTab);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    for (const entry of staticListeners) {
      entry.node.removeEventListener?.(entry.event, entry.handler);
    }
    staticListeners.length = 0;
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update: render,
    destroy,
  });
}
