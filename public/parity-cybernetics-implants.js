// Pure-DOM Cybernetics Implants, Repair & Installation panel.
// Zero external dependencies, zero Node-only APIs, textContent-only safe DOM.

const TABS = Object.freeze([
  Object.freeze({ id: 'slots', label: 'Slots' }),
  Object.freeze({ id: 'install', label: 'Install/Remove' }),
  Object.freeze({ id: 'repair', label: 'Repair & Fees' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'Ready';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.trunc(ms)}ms`;
}

function formatCredits(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '0 cr';
  return `${Math.trunc(amount)} cr`;
}

function makeDurabilityGauge(doc, condition, maxCondition, destroyed) {
  const safeMax = typeof maxCondition === 'number' && Number.isFinite(maxCondition) && maxCondition > 0
    ? maxCondition
    : 100;
  const safeCur = typeof condition === 'number' && Number.isFinite(condition)
    ? Math.max(0, Math.min(safeMax, condition))
    : 0;
  const pct = Math.round((safeCur / safeMax) * 100);

  const wrap = makeEl(doc, 'div', 'pci-gauge');
  setAttr(wrap, 'role', 'progressbar');
  setAttr(wrap, 'aria-valuemin', '0');
  setAttr(wrap, 'aria-valuemax', String(safeMax));
  setAttr(wrap, 'aria-valuenow', String(safeCur));
  setData(wrap, 'role', 'durability-gauge');

  const fill = makeEl(doc, 'div', destroyed ? 'pci-gauge-fill pci-gauge-destroyed' : 'pci-gauge-fill');
  if (fill.style) fill.style.width = `${pct}%`;
  setData(fill, 'percent', String(pct));

  const label = makeEl(
    doc,
    'span',
    'pci-gauge-label',
    destroyed ? `0 / ${safeMax} (Destroyed)` : `${safeCur} / ${safeMax} (${pct}%)`,
  );
  setData(label, 'role', 'durability-label');

  wrap.appendChild(fill);
  wrap.appendChild(label);
  return wrap;
}

export function mountCyberneticsImplantsPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCyberneticsImplantsPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountCyberneticsImplantsPanel requires a cybernetics runtime');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCyberneticsImplantsPanel requires a valid DOM document');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'slots';
  let lastSnapshot = null;

  const staticListeners = [];
  const dynamicListeners = [];

  function bind(node, event, handler, bucket = staticListeners) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearListeners(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { node, event, handler } = bucket[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  const el = makeEl(doc, 'section', 'parity-cybernetics-implants-panel');
  setData(el, 'parityFeature', 'cybernetics-implants');
  setAttr(el, 'data-parity-feature', 'cybernetics-implants');
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Cybernetics Implants');

  // --- Header ---
  const header = makeEl(doc, 'header', 'pci-header');
  const titleEl = makeEl(doc, 'h2', 'pci-title', options.title ?? 'Cybernetics Implants');
  const badges = makeEl(doc, 'div', 'pci-badges');

  const terminalBadge = makeEl(doc, 'span', 'pci-badge pci-terminal-badge', 'Terminal: Closed');
  setData(terminalBadge, 'role', 'terminal-badge');
  const countBadge = makeEl(doc, 'span', 'pci-badge pci-count-badge', '0 installed');
  setData(countBadge, 'role', 'installed-count-badge');
  const feeBadge = makeEl(doc, 'span', 'pci-badge pci-fee-badge', 'Fee: 0 cr');
  setData(feeBadge, 'role', 'fee-badge');

  badges.appendChild(terminalBadge);
  badges.appendChild(countBadge);
  badges.appendChild(feeBadge);
  header.appendChild(titleEl);
  header.appendChild(badges);
  el.appendChild(header);

  // --- Tabs ---
  const tabList = makeEl(doc, 'div', 'pci-tablist');
  setAttr(tabList, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabVisibility() {
    for (const tab of TABS) {
      const active = tab.id === activeTab;
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      if (btn) {
        setAttr(btn, 'aria-selected', active ? 'true' : 'false');
        btn.className = active ? 'pci-tab-btn pci-tab-active' : 'pci-tab-btn';
      }
      if (panel) {
        panel.hidden = !active;
      }
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pci-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'data-tab', tab.id);
    tabButtons.set(tab.id, btn);
    tabList.appendChild(btn);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      applyTabVisibility();
    });

    const panel = makeEl(doc, 'div', `pci-tabpanel pci-tabpanel-${tab.id}`);
    setData(panel, 'tabpanel', tab.id);
    setAttr(panel, 'role', 'tabpanel');
    tabPanels.set(tab.id, panel);
  }
  el.appendChild(tabList);

  const feedbackEl = makeEl(doc, 'div', 'pci-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  el.appendChild(feedbackEl);

  const body = makeEl(doc, 'div', 'pci-body');
  for (const tab of TABS) {
    body.appendChild(tabPanels.get(tab.id));
  }
  el.appendChild(body);

  function showFeedback(res, okText) {
    if (!res) return;
    if (res.ok) {
      feedbackEl.textContent = okText ?? res.message ?? 'OK';
      feedbackEl.className = 'pci-feedback pci-feedback-ok';
    } else {
      feedbackEl.textContent = res.message ?? res.reason ?? 'Operation failed';
      feedbackEl.className = 'pci-feedback pci-feedback-err';
    }
  }

  // --- Tab 1: Slots ---
  const slotsContainer = makeEl(doc, 'div', 'pci-slots-list');
  setData(slotsContainer, 'role', 'slots-list');
  tabPanels.get('slots').appendChild(slotsContainer);

  // --- Tab 2: Install/Remove ---
  const installPanel = tabPanels.get('install');
  const selectedSlotLabel = makeEl(doc, 'p', 'pci-selected-slot', 'Selected Slot: Torso / Chest');
  setData(selectedSlotLabel, 'role', 'selected-slot-label');
  installPanel.appendChild(selectedSlotLabel);

  const formEl = makeEl(doc, 'div', 'pci-install-form');
  const keyInput = makeEl(doc, 'input', 'pci-input pci-input-key');
  keyInput.type = 'text';
  keyInput.placeholder = 'Implant key (e.g. cyb_arm_mk1)';
  setData(keyInput, 'role', 'implant-key-input');

  const nameInput = makeEl(doc, 'input', 'pci-input pci-input-name');
  nameInput.type = 'text';
  nameInput.placeholder = 'Implant display name';
  setData(nameInput, 'role', 'implant-name-input');

  const condInput = makeEl(doc, 'input', 'pci-input pci-input-cond');
  condInput.type = 'number';
  condInput.placeholder = 'Condition (default 100)';
  setData(condInput, 'role', 'implant-condition-input');

  const maxCondInput = makeEl(doc, 'input', 'pci-input pci-input-maxcond');
  maxCondInput.type = 'number';
  maxCondInput.placeholder = 'Max condition (default 100)';
  setData(maxCondInput, 'role', 'implant-max-condition-input');

  const abilityKeyInput = makeEl(doc, 'input', 'pci-input pci-input-ability-key');
  abilityKeyInput.type = 'text';
  abilityKeyInput.placeholder = 'Ability key (optional)';
  setData(abilityKeyInput, 'role', 'ability-key-input');

  const abilityNameInput = makeEl(doc, 'input', 'pci-input pci-input-ability-name');
  abilityNameInput.type = 'text';
  abilityNameInput.placeholder = 'Ability name (optional)';
  setData(abilityNameInput, 'role', 'ability-name-input');

  const cooldownInput = makeEl(doc, 'input', 'pci-input pci-input-cooldown');
  cooldownInput.type = 'number';
  cooldownInput.placeholder = 'Cooldown ms (optional)';
  setData(cooldownInput, 'role', 'ability-cooldown-input');

  const wearInput = makeEl(doc, 'input', 'pci-input pci-input-wear');
  wearInput.type = 'number';
  wearInput.placeholder = 'Wear per use (optional)';
  setData(wearInput, 'role', 'ability-wear-input');

  const installBtn = makeEl(doc, 'button', 'pci-btn pci-btn-install', 'Install Implant');
  installBtn.type = 'button';
  setData(installBtn, 'role', 'install-btn');

  const removeBtn = makeEl(doc, 'button', 'pci-btn pci-btn-remove', 'Remove Implant');
  removeBtn.type = 'button';
  setData(removeBtn, 'role', 'remove-btn');

  const catalogListEl = makeEl(doc, 'div', 'pci-catalog-list');
  setData(catalogListEl, 'role', 'catalog-list');

  formEl.appendChild(keyInput);
  formEl.appendChild(nameInput);
  formEl.appendChild(condInput);
  formEl.appendChild(maxCondInput);
  formEl.appendChild(abilityKeyInput);
  formEl.appendChild(abilityNameInput);
  formEl.appendChild(cooldownInput);
  formEl.appendChild(wearInput);
  formEl.appendChild(installBtn);
  formEl.appendChild(removeBtn);
  installPanel.appendChild(formEl);
  installPanel.appendChild(makeEl(doc, 'h3', 'pci-subtitle', 'Known Implants'));
  installPanel.appendChild(catalogListEl);

  bind(installBtn, 'click', () => {
    if (destroyed || !lastSnapshot || typeof runtime.installImplant !== 'function') return;
    const key = String(keyInput.value ?? '').trim();
    const name = String(nameInput.value ?? '').trim() || key;
    const spec = { key, name, isCybernetic: true };
    if (condInput.value !== '' && condInput.value !== undefined && condInput.value !== null) {
      spec.condition = Number(condInput.value);
    }
    if (maxCondInput.value !== '' && maxCondInput.value !== undefined && maxCondInput.value !== null) {
      spec.maxCondition = Number(maxCondInput.value);
    }
    const abilityKey = String(abilityKeyInput.value ?? '').trim();
    if (abilityKey) {
      spec.ability = {
        key: abilityKey,
        name: String(abilityNameInput.value ?? '').trim() || abilityKey,
        cooldownMs: cooldownInput.value !== '' ? Number(cooldownInput.value) : 0,
        conditionWear: wearInput.value !== '' ? Number(wearInput.value) : 0,
      };
    }
    const res = runtime.installImplant(lastSnapshot.selectedSlot, spec);
    showFeedback(res, `Installed ${name} in ${lastSnapshot.selectedSlot}`);
  });

  bind(removeBtn, 'click', () => {
    if (destroyed || !lastSnapshot || typeof runtime.removeImplant !== 'function') return;
    const res = runtime.removeImplant(lastSnapshot.selectedSlot);
    showFeedback(res, `Removed implant from ${lastSnapshot.selectedSlot}`);
  });

  // --- Tab 3: Repair & Fees ---
  const repairPanel = tabPanels.get('repair');
  const repairSummaryEl = makeEl(doc, 'div', 'pci-repair-summary');
  setData(repairSummaryEl, 'role', 'repair-summary');
  const repairGaugeHost = makeEl(doc, 'div', 'pci-repair-gauge-host');
  setData(repairGaugeHost, 'role', 'repair-gauge-host');

  const repairControls = makeEl(doc, 'div', 'pci-repair-controls');
  const repairAmountInput = makeEl(doc, 'input', 'pci-input pci-input-repair-amount');
  repairAmountInput.type = 'number';
  repairAmountInput.placeholder = 'Repair amount (blank = full)';
  setData(repairAmountInput, 'role', 'repair-amount-input');

  const repairBtn = makeEl(doc, 'button', 'pci-btn pci-btn-repair', 'Repair Selected');
  repairBtn.type = 'button';
  setData(repairBtn, 'role', 'repair-btn');

  repairControls.appendChild(repairAmountInput);
  repairControls.appendChild(repairBtn);

  const feeControls = makeEl(doc, 'div', 'pci-fee-controls');
  const feeInput = makeEl(doc, 'input', 'pci-input pci-input-fee');
  feeInput.type = 'number';
  feeInput.placeholder = 'Fee quote (credits)';
  setData(feeInput, 'role', 'fee-quote-input');

  const feeBtn = makeEl(doc, 'button', 'pci-btn pci-btn-fee', 'Set Fee Quote');
  feeBtn.type = 'button';
  setData(feeBtn, 'role', 'set-fee-btn');

  feeControls.appendChild(feeInput);
  feeControls.appendChild(feeBtn);

  const historyListEl = makeEl(doc, 'ul', 'pci-history-list');
  setData(historyListEl, 'role', 'history-list');

  repairPanel.appendChild(repairSummaryEl);
  repairPanel.appendChild(repairGaugeHost);
  repairPanel.appendChild(repairControls);
  repairPanel.appendChild(feeControls);
  repairPanel.appendChild(makeEl(doc, 'h3', 'pci-subtitle', 'Recent Activity'));
  repairPanel.appendChild(historyListEl);

  bind(repairBtn, 'click', () => {
    if (destroyed || !lastSnapshot || typeof runtime.repairImplant !== 'function') return;
    const raw = repairAmountInput.value;
    const amount = raw === '' || raw === undefined || raw === null ? undefined : Number(raw);
    const res = runtime.repairImplant(lastSnapshot.selectedSlot, amount);
    showFeedback(res, res.ok ? `Repaired +${res.repaired} (${res.cost} cr)` : undefined);
  });

  bind(feeBtn, 'click', () => {
    if (destroyed || typeof runtime.setFeeQuote !== 'function') return;
    const res = runtime.setFeeQuote(Number(feeInput.value));
    showFeedback(res, res.ok ? `Fee quote set to ${res.feeQuote} cr` : undefined);
  });

  function renderSlots(snapshot) {
    clearNode(slotsContainer);
    const slots = Array.isArray(snapshot.slots) ? snapshot.slots : [];
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      if (!slot || typeof slot !== 'object') continue;
      const row = makeEl(
        doc,
        'div',
        slot.selected ? 'pci-slot-row pci-slot-selected' : 'pci-slot-row',
      );
      setData(row, 'slot', slot.id);
      setData(row, 'occupied', slot.occupied ? 'true' : 'false');

      const selectBtn = makeEl(
        doc,
        'button',
        slot.selected ? 'pci-slot-btn pci-slot-btn-selected' : 'pci-slot-btn',
        slot.label,
      );
      selectBtn.type = 'button';
      setData(selectBtn, 'role', 'select-slot-btn');
      setData(selectBtn, 'slot', slot.id);
      bind(selectBtn, 'click', () => {
        if (destroyed || typeof runtime.selectSlot !== 'function') return;
        const res = runtime.selectSlot(slot.id);
        showFeedback(res, `Selected ${slot.label}`);
      }, dynamicListeners);
      row.appendChild(selectBtn);

      if (slot.implant && typeof slot.implant === 'object') {
        const imp = slot.implant;
        const info = makeEl(doc, 'span', 'pci-implant-name', `${imp.name} [${imp.key}]`);
        setData(info, 'role', 'implant-name');
        row.appendChild(info);

        row.appendChild(makeDurabilityGauge(doc, imp.condition, imp.maxCondition, imp.destroyed));

        if (imp.ability && typeof imp.ability === 'object') {
          const cdText = imp.destroyed
            ? `${imp.ability.name} (Destroyed)`
            : imp.ability.ready
              ? `Use ${imp.ability.name}`
              : `${imp.ability.name} (${formatDuration(imp.ability.remainingCooldownMs)})`;
          const abilBtn = makeEl(doc, 'button', 'pci-btn pci-btn-ability', cdText);
          abilBtn.type = 'button';
          abilBtn.disabled = Boolean(imp.destroyed || !imp.ability.ready);
          setData(abilBtn, 'role', 'ability-trigger-btn');
          setData(abilBtn, 'slot', slot.id);
          bind(abilBtn, 'click', () => {
            if (destroyed || typeof runtime.triggerImplantAbility !== 'function') return;
            const res = runtime.triggerImplantAbility(slot.id);
            showFeedback(res, res.ok ? `Triggered ${res.abilityName}` : undefined);
          }, dynamicListeners);
          row.appendChild(abilBtn);
        }
      } else {
        const empty = makeEl(doc, 'span', 'pci-slot-empty', 'Empty');
        setData(empty, 'role', 'slot-empty');
        row.appendChild(empty);
      }

      slotsContainer.appendChild(row);
    }
  }

  function renderInstallCatalog(snapshot) {
    const slots = Array.isArray(snapshot.slots) ? snapshot.slots : [];
    const sel = slots.find((s) => s && typeof s === 'object' && s.id === snapshot.selectedSlot);
    selectedSlotLabel.textContent = `Selected Slot: ${sel ? sel.label : snapshot.selectedSlot}`;

    clearNode(catalogListEl);
    const catalog = Array.isArray(snapshot.catalog) ? snapshot.catalog : [];
    if (catalog.length === 0) {
      catalogListEl.appendChild(makeEl(doc, 'p', 'pci-empty', 'No catalog implants registered.'));
      return;
    }
    for (let i = 0; i < catalog.length; i += 1) {
      const item = catalog[i];
      if (!item || typeof item !== 'object') continue;
      const card = makeEl(doc, 'div', 'pci-catalog-item');
      setData(card, 'implantKey', item.key);
      const label = makeEl(doc, 'span', 'pci-catalog-label', `${item.name} (${item.key})`);
      const quickBtn = makeEl(doc, 'button', 'pci-btn pci-btn-quick-install', 'Install Here');
      quickBtn.type = 'button';
      setData(quickBtn, 'role', 'catalog-install-btn');
      bind(quickBtn, 'click', () => {
        if (destroyed || !lastSnapshot || typeof runtime.installImplant !== 'function') return;
        const res = runtime.installImplant(lastSnapshot.selectedSlot, item);
        showFeedback(res, res.ok ? `Installed ${item.name}` : undefined);
      }, dynamicListeners);
      card.appendChild(label);
      card.appendChild(quickBtn);
      catalogListEl.appendChild(card);
    }
  }

  function renderRepairAndFees(snapshot) {
    clearNode(repairSummaryEl);
    clearNode(repairGaugeHost);
    clearNode(historyListEl);

    const slots = Array.isArray(snapshot.slots) ? snapshot.slots : [];
    const sel = slots.find((s) => s && typeof s === 'object' && s.id === snapshot.selectedSlot);
    const imp = sel?.implant && typeof sel.implant === 'object' ? sel.implant : null;

    repairSummaryEl.appendChild(
      makeEl(doc, 'p', 'pci-kv', `Fee Quote: ${formatCredits(snapshot.feeQuote)}`),
    );
    repairSummaryEl.appendChild(
      makeEl(doc, 'p', 'pci-kv', `Total Repair Spent: ${formatCredits(snapshot.totalRepairSpent)}`),
    );
    repairSummaryEl.appendChild(
      makeEl(doc, 'p', 'pci-kv', `Est. All Repairs: ${formatCredits(snapshot.totalEstimatedRepairCost)}`),
    );
    if (snapshot.credits !== null && snapshot.credits !== undefined) {
      repairSummaryEl.appendChild(
        makeEl(doc, 'p', 'pci-kv', `Credits: ${formatCredits(snapshot.credits)}`),
      );
    }

    if (imp) {
      repairGaugeHost.appendChild(makeEl(doc, 'p', 'pci-kv', `Selected: ${imp.name} (${sel.label})`));
      repairGaugeHost.appendChild(makeDurabilityGauge(doc, imp.condition, imp.maxCondition, imp.destroyed));
      repairGaugeHost.appendChild(
        makeEl(
          doc,
          'p',
          'pci-kv',
          `Full Repair Cost: ${formatCredits(imp.estimatedFullRepairCost)}${imp.destroyed ? ' (destroyed multiplier active)' : ''}`,
        ),
      );
    } else {
      repairGaugeHost.appendChild(makeEl(doc, 'p', 'pci-empty', 'Select a slot with an installed implant to repair.'));
    }

    const hist = Array.isArray(snapshot.history) ? snapshot.history : [];
    if (hist.length === 0) {
      historyListEl.appendChild(makeEl(doc, 'li', 'pci-empty', 'No activity recorded.'));
    } else {
      const recent = hist.slice(-10).reverse();
      for (let i = 0; i < recent.length; i += 1) {
        const entry = recent[i];
        if (!entry || typeof entry !== 'object') continue;
        historyListEl.appendChild(makeEl(doc, 'li', 'pci-history-item', entry.detail ?? entry.action));
      }
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot && typeof snapshot === 'object'
      ? snapshot
      : (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!raw || typeof raw !== 'object') return;
    const snap = raw;
    lastSnapshot = snap;
    clearListeners(dynamicListeners);

    terminalBadge.textContent = snap.terminal?.open ? 'Terminal: Open' : 'Terminal: Closed';
    countBadge.textContent = `${snap.installedCount ?? 0} installed`;
    feeBadge.textContent = `Fee: ${formatCredits(snap.feeQuote)}`;

    renderSlots(snap);
    renderInstallCatalog(snap);
    renderRepairAndFees(snap);

    if (snap.lastAction && typeof snap.lastAction === 'object' && !feedbackEl.textContent) {
      feedbackEl.textContent = snap.lastAction.message ?? '';
    }
    applyTabVisibility();
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  container.appendChild(el);
  update(runtime.getSnapshot());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearListeners(dynamicListeners);
    clearListeners(staticListeners);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
