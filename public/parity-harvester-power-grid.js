// Pure-DOM Multi-Harvester Power Grid, Upkeep Scheduler & Refill Alerts UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_DEFS = Object.freeze([
  Object.freeze({ key: 'grid', label: 'Fleet Grid' }),
  Object.freeze({ key: 'refill', label: 'Bulk Refill' }),
  Object.freeze({ key: 'alerts', label: 'Alerts' }),
]);
const TAB_KEY_SET = new Set(TAB_DEFS.map((t) => t.key));

const STRATEGY_DEFS = Object.freeze([
  Object.freeze({ key: 'equal', label: 'Equal Split' }),
  Object.freeze({ key: 'burn-rate', label: 'Burn-Rate Weighted' }),
  Object.freeze({ key: 'soonest-empty', label: 'Soonest-Empty First' }),
]);
const STRATEGY_KEY_SET = new Set(STRATEGY_DEFS.map((s) => s.key));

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

function formatNumber(value, decimals = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals);
}

function formatHours(hours) {
  if (hours === null || hours === undefined) return 'Indefinite';
  if (typeof hours !== 'number' || !Number.isFinite(hours)) return '—';
  if (hours <= 0) return '0h (DEPLETED)';
  if (hours >= 48) {
    const days = Math.floor(hours / 24);
    const rem = Math.round(hours - days * 24);
    return rem > 0 ? `${days}d ${rem}h` : `${days}d`;
  }
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))}m`;
  }
  return `${hours.toFixed(1)}h`;
}

function parseStrictNonNegInt(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return NaN;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 ? n : NaN;
}

function parseStrictNonNegNumber(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return NaN;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

function computeBarPct(runwayHours, thresholdHours) {
  if (runwayHours === null || runwayHours === undefined) return 100;
  if (typeof runwayHours !== 'number' || !Number.isFinite(runwayHours) || runwayHours <= 0) return 0;
  const scale = Math.max(48, (Number.isFinite(thresholdHours) ? thresholdHours : 24) * 3);
  return Math.max(0, Math.min(100, Math.round((runwayHours / scale) * 100)));
}

function runwayLevel(runwayHours, thresholdHours, depleted) {
  if (depleted) return 'critical';
  if (runwayHours === null || runwayHours === undefined) return 'ok';
  if (runwayHours <= thresholdHours * 0.25) return 'critical';
  if (runwayHours <= thresholdHours) return 'warn';
  return 'ok';
}

function makeRunwayBar(doc, label, balanceText, runwayHours, thresholdHours, depleted, role) {
  const level = runwayLevel(runwayHours, thresholdHours, depleted);
  const pct = computeBarPct(runwayHours, thresholdHours);

  const wrap = makeEl(doc, 'div', 'parity-hpg-runway');
  setData(wrap, 'role', role);
  setData(wrap, 'level', level);

  const head = makeEl(doc, 'div', 'parity-hpg-runway-head');
  head.appendChild(makeEl(doc, 'span', 'parity-hpg-runway-label', label));
  head.appendChild(makeEl(doc, 'span', 'parity-hpg-runway-value', `${balanceText} (${formatHours(runwayHours)})`));
  wrap.appendChild(head);

  const track = makeEl(doc, 'div', 'parity-hpg-runway-track');
  const fill = makeEl(doc, 'div', 'parity-hpg-runway-fill');
  setData(fill, 'role', `${role}-fill`);
  setData(fill, 'level', level);
  if (fill.style) {
    fill.style.width = `${pct}%`;
  }
  track.appendChild(fill);
  wrap.appendChild(track);
  return wrap;
}

export function mountHarvesterPowerGridPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  let activeTab = TAB_KEY_SET.has(opts.initialTab) ? opts.initialTab : 'grid';
  let selectedStrategy = STRATEGY_KEY_SET.has(opts.initialStrategy) ? opts.initialStrategy : 'soonest-empty';
  let lastSnapshot = null;
  let statusText = '';
  let statusKind = 'info';
  let destroyed = false;

  const staticCleanups = [];
  let dynamicCleanups = [];

  function bindListener(el, type, fn) {
    if (!el || typeof el.addEventListener !== 'function') return null;
    el.addEventListener(type, fn);
    return () => {
      if (typeof el.removeEventListener === 'function') {
        el.removeEventListener(type, fn);
      }
    };
  }

  function addStatic(el, type, fn) {
    const off = bindListener(el, type, fn);
    if (off) staticCleanups.push(off);
  }

  function addDynamic(el, type, fn) {
    const off = bindListener(el, type, fn);
    if (off) dynamicCleanups.push(off);
  }

  function clearDynamicListeners() {
    while (dynamicCleanups.length > 0) {
      dynamicCleanups.pop()();
    }
  }

  function setStatus(text, kind = 'info') {
    statusText = String(text ?? '');
    statusKind = kind;
    statusEl.textContent = statusText;
    setData(statusEl, 'kind', statusKind);
  }

  const root = makeEl(doc, 'section', 'parity-hpg-panel');
  setData(root, 'parityFeature', 'harvester-power-grid');

  const header = makeEl(doc, 'header', 'parity-hpg-header');
  header.appendChild(makeEl(doc, 'h2', 'parity-hpg-title', 'Harvester Power Grid'));
  const schemaBadge = makeEl(doc, 'span', 'parity-hpg-badge', 'INSO');
  setData(schemaBadge, 'role', 'schema-badge');
  header.appendChild(schemaBadge);
  root.appendChild(header);

  const tabBar = makeEl(doc, 'nav', 'parity-hpg-tabs');
  setData(tabBar, 'role', 'tab-bar');
  const tabButtons = new Map();
  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = makeEl(doc, 'button', 'parity-hpg-tab', def.label);
    btn.type = 'button';
    setData(btn, 'role', 'tab-button');
    setData(btn, 'tab', def.key);
    btn.setAttribute('aria-selected', def.key === activeTab ? 'true' : 'false');
    addStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.key;
      render(lastSnapshot);
    });
    tabButtons.set(def.key, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  const summaryBar = makeEl(doc, 'div', 'parity-hpg-summary');
  setData(summaryBar, 'role', 'summary-bar');
  root.appendChild(summaryBar);

  const statusEl = makeEl(doc, 'div', 'parity-hpg-status', '');
  setData(statusEl, 'role', 'status-banner');
  setData(statusEl, 'kind', statusKind);
  root.appendChild(statusEl);

  const bodyEl = makeEl(doc, 'div', 'parity-hpg-body');
  setData(bodyEl, 'role', 'tab-body');
  root.appendChild(bodyEl);

  function renderSummary(snapshot) {
    clearNode(summaryBar);
    const s = snapshot?.summary && typeof snapshot.summary === 'object' && !Array.isArray(snapshot.summary)
      ? snapshot.summary
      : {};
    const stats = [
      ['units', 'Units', `${s.activeUnits ?? 0}/${s.unitCount ?? 0}`],
      ['credits', 'Credits', formatNumber(s.totalCredits ?? 0, 0)],
      ['power', 'Power', formatNumber(s.totalPower ?? 0, 0)],
      ['min-runway', 'Min Runway', formatHours(s.fleetMinRunwayHours)],
      ['alerts', 'Alerts', String(s.alertCount ?? 0)],
    ];
    for (let i = 0; i < stats.length; i += 1) {
      const [key, label, value] = stats[i];
      const chip = makeEl(doc, 'div', 'parity-hpg-stat');
      setData(chip, 'stat', key);
      chip.appendChild(makeEl(doc, 'span', 'parity-hpg-stat-label', label));
      chip.appendChild(makeEl(doc, 'span', 'parity-hpg-stat-value', value));
      summaryBar.appendChild(chip);
    }
  }

  function renderGridTab(snapshot) {
    const threshold = snapshot?.alertThresholdHours ?? 24;
    const units = (Array.isArray(snapshot?.units) ? snapshot.units : []).filter(
      (u) => u && typeof u === 'object' && !Array.isArray(u),
    );

    const section = makeEl(doc, 'div', 'parity-hpg-grid-view');
    setData(section, 'view', 'grid');

    if (units.length === 0) {
      section.appendChild(makeEl(doc, 'p', 'parity-hpg-empty', 'No harvesters registered in grid.'));
    } else {
      const list = makeEl(doc, 'div', 'parity-hpg-unit-list');
      setData(list, 'role', 'unit-list');
      for (let i = 0; i < units.length; i += 1) {
        const u = units[i];
        const card = makeEl(doc, 'article', 'parity-hpg-unit-card');
        setData(card, 'role', 'unit-card');
        setData(card, 'unitId', u.id);
        setData(card, 'status', u.status);

        const cardHead = makeEl(doc, 'div', 'parity-hpg-unit-head');
        const titleWrap = makeEl(doc, 'div', 'parity-hpg-unit-meta');
        titleWrap.appendChild(makeEl(doc, 'strong', 'parity-hpg-unit-name', u.name));
        const subtitle = [u.planet, u.resource].filter(Boolean).join(' • ');
        if (subtitle) {
          titleWrap.appendChild(makeEl(doc, 'span', 'parity-hpg-unit-sub', subtitle));
        }
        cardHead.appendChild(titleWrap);

        const badge = makeEl(doc, 'span', 'parity-hpg-unit-status', u.status);
        setData(badge, 'status', u.status);
        cardHead.appendChild(badge);

        const removeBtn = makeEl(doc, 'button', 'parity-hpg-btn parity-hpg-btn-remove', 'Remove');
        removeBtn.type = 'button';
        setData(removeBtn, 'action', 'remove-unit');
        setData(removeBtn, 'unitId', u.id);
        addDynamic(removeBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.removeUnit !== 'function') return;
          const res = runtime.removeUnit(u.id);
          if (res && res.ok) {
            setStatus(`Removed ${u.name}`, 'ok');
            if (res.snapshot) render(res.snapshot);
          } else {
            setStatus(`Remove failed: ${res?.error ?? 'error'}`, 'error');
          }
        });
        cardHead.appendChild(removeBtn);
        card.appendChild(cardHead);

        card.appendChild(
          makeRunwayBar(
            doc,
            'Maintenance Credits',
            `${formatNumber(u.credits, 0)} cr @ ${formatNumber(u.maintenanceRatePerHour, 1)}/h`,
            u.creditsRunwayHours,
            threshold,
            u.creditsDepleted,
            'credits-runway',
          ),
        );
        card.appendChild(
          makeRunwayBar(
            doc,
            'Power Reserve',
            `${formatNumber(u.power, 0)} pw @ ${formatNumber(u.effectivePowerBurnPerHour, 1)}/h`,
            u.powerRunwayHours,
            threshold,
            u.powerDepleted,
            'power-runway',
          ),
        );
        list.appendChild(card);
      }
      section.appendChild(list);
    }

    const addForm = makeEl(doc, 'div', 'parity-hpg-add-form');
    setData(addForm, 'role', 'add-unit-form');
    addForm.appendChild(makeEl(doc, 'h3', 'parity-hpg-subtitle', 'Add Harvester'));

    const idInput = makeEl(doc, 'input', 'parity-hpg-input');
    idInput.type = 'text';
    idInput.placeholder = 'Unit ID (e.g. harv-01)';
    setData(idInput, 'role', 'add-unit-id');

    const nameInput = makeEl(doc, 'input', 'parity-hpg-input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Name';
    setData(nameInput, 'role', 'add-unit-name');

    const creditsInput = makeEl(doc, 'input', 'parity-hpg-input');
    creditsInput.type = 'text';
    creditsInput.placeholder = 'Credits';
    setData(creditsInput, 'role', 'add-unit-credits');

    const maintRateInput = makeEl(doc, 'input', 'parity-hpg-input');
    maintRateInput.type = 'text';
    maintRateInput.placeholder = 'Credits/hr';
    setData(maintRateInput, 'role', 'add-unit-maint-rate');

    const powerInput = makeEl(doc, 'input', 'parity-hpg-input');
    powerInput.type = 'text';
    powerInput.placeholder = 'Power';
    setData(powerInput, 'role', 'add-unit-power');

    const powerRateInput = makeEl(doc, 'input', 'parity-hpg-input');
    powerRateInput.type = 'text';
    powerRateInput.placeholder = 'Power/hr';
    setData(powerRateInput, 'role', 'add-unit-power-rate');

    const addBtn = makeEl(doc, 'button', 'parity-hpg-btn', 'Add Unit');
    addBtn.type = 'button';
    setData(addBtn, 'action', 'add-unit');
    addDynamic(addBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.addUnit !== 'function') return;
      const credits = parseStrictNonNegNumber(creditsInput.value || '0');
      const maintRate = parseStrictNonNegNumber(maintRateInput.value || '0');
      const power = parseStrictNonNegNumber(powerInput.value || '0');
      const powerRate = parseStrictNonNegNumber(powerRateInput.value || '0');
      if (!Number.isFinite(credits) || !Number.isFinite(maintRate) || !Number.isFinite(power) || !Number.isFinite(powerRate)) {
        setStatus('Invalid numeric value in unit form', 'error');
        return;
      }
      const res = runtime.addUnit({
        id: String(idInput.value ?? '').trim(),
        name: String(nameInput.value ?? '').trim(),
        credits,
        maintenanceRatePerHour: maintRate,
        power,
        powerRatePerHour: powerRate,
      });
      if (res && res.ok) {
        setStatus(`Added ${res.unit?.name ?? idInput.value}`, 'ok');
        if (res.snapshot) render(res.snapshot);
      } else {
        setStatus(`Add failed: ${res?.error ?? 'error'}`, 'error');
      }
    });

    addForm.appendChild(idInput);
    addForm.appendChild(nameInput);
    addForm.appendChild(creditsInput);
    addForm.appendChild(maintRateInput);
    addForm.appendChild(powerInput);
    addForm.appendChild(powerRateInput);
    addForm.appendChild(addBtn);
    section.appendChild(addForm);
    bodyEl.appendChild(section);
  }

  function renderRefillTab(snapshot) {
    const section = makeEl(doc, 'div', 'parity-hpg-refill-view');
    setData(section, 'view', 'refill');

    const controls = makeEl(doc, 'div', 'parity-hpg-refill-controls');
    const stratLabel = makeEl(doc, 'label', 'parity-hpg-label', 'Strategy');
    const stratSelect = makeEl(doc, 'select', 'parity-hpg-select');
    setData(stratSelect, 'role', 'strategy-select');
    for (let i = 0; i < STRATEGY_DEFS.length; i += 1) {
      const def = STRATEGY_DEFS[i];
      const option = makeEl(doc, 'option', '', def.label);
      option.value = def.key;
      option.selected = def.key === selectedStrategy;
      stratSelect.appendChild(option);
    }
    stratSelect.value = selectedStrategy;
    addDynamic(stratSelect, 'change', () => {
      if (destroyed) return;
      const next = String(stratSelect.value ?? '');
      if (STRATEGY_KEY_SET.has(next)) selectedStrategy = next;
    });
    stratLabel.appendChild(stratSelect);
    controls.appendChild(stratLabel);

    const creditsInput = makeEl(doc, 'input', 'parity-hpg-input');
    creditsInput.type = 'text';
    creditsInput.placeholder = 'Credits budget';
    setData(creditsInput, 'role', 'refill-credits-input');
    const creditsBtn = makeEl(doc, 'button', 'parity-hpg-btn', 'Allocate Credits');
    creditsBtn.type = 'button';
    setData(creditsBtn, 'action', 'allocate-credits');
    addDynamic(creditsBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.allocateCredits !== 'function') return;
      const amount = parseStrictNonNegInt(creditsInput.value);
      if (!Number.isSafeInteger(amount)) {
        setStatus('Credits budget must be a non-negative integer', 'error');
        return;
      }
      const res = runtime.allocateCredits(amount, selectedStrategy);
      if (res && res.ok) {
        setStatus(`Allocated ${res.totalAllocated} cr via ${res.effectiveStrategy}`, 'ok');
        if (res.snapshot) render(res.snapshot);
      } else {
        setStatus(`Credit refill failed: ${res?.error ?? 'error'}`, 'error');
      }
    });

    const powerInput = makeEl(doc, 'input', 'parity-hpg-input');
    powerInput.type = 'text';
    powerInput.placeholder = 'Power budget';
    setData(powerInput, 'role', 'refill-power-input');
    const powerBtn = makeEl(doc, 'button', 'parity-hpg-btn', 'Allocate Power');
    powerBtn.type = 'button';
    setData(powerBtn, 'action', 'allocate-power');
    addDynamic(powerBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.allocatePower !== 'function') return;
      const amount = parseStrictNonNegInt(powerInput.value);
      if (!Number.isSafeInteger(amount)) {
        setStatus('Power budget must be a non-negative integer', 'error');
        return;
      }
      const res = runtime.allocatePower(amount, selectedStrategy);
      if (res && res.ok) {
        setStatus(`Allocated ${res.totalAllocated} pw via ${res.effectiveStrategy}`, 'ok');
        if (res.snapshot) render(res.snapshot);
      } else {
        setStatus(`Power refill failed: ${res?.error ?? 'error'}`, 'error');
      }
    });

    controls.appendChild(creditsInput);
    controls.appendChild(creditsBtn);
    controls.appendChild(powerInput);
    controls.appendChild(powerBtn);
    section.appendChild(controls);

    const last = snapshot?.lastAllocation && typeof snapshot.lastAllocation === 'object' && !Array.isArray(snapshot.lastAllocation)
      ? snapshot.lastAllocation
      : null;
    if (last && Array.isArray(last.allocations)) {
      const box = makeEl(doc, 'div', 'parity-hpg-allocation-result');
      setData(box, 'role', 'last-allocation');
      box.appendChild(
        makeEl(
          doc,
          'h3',
          'parity-hpg-subtitle',
          `Last Allocation: ${last.totalAllocated}/${last.totalRequested} ${last.resource} (${last.effectiveStrategy})`,
        ),
      );
      const list = makeEl(doc, 'ul', 'parity-hpg-alloc-list');
      for (let i = 0; i < last.allocations.length; i += 1) {
        const row = last.allocations[i];
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const li = makeEl(
          doc,
          'li',
          'parity-hpg-alloc-item',
          `${row.name}: +${row.added} (${formatNumber(row.before, 1)} -> ${formatNumber(row.after, 1)}, runway ${formatHours(row.runwayAfterHours)})`,
        );
        setData(li, 'unitId', row.id);
        list.appendChild(li);
      }
      box.appendChild(list);
      section.appendChild(box);
    } else {
      section.appendChild(makeEl(doc, 'p', 'parity-hpg-empty', 'No bulk refill allocations executed yet.'));
    }

    bodyEl.appendChild(section);
  }

  function renderAlertsTab(snapshot) {
    const section = makeEl(doc, 'div', 'parity-hpg-alerts-view');
    setData(section, 'view', 'alerts');

    const cfg = makeEl(doc, 'div', 'parity-hpg-threshold-row');
    const threshInput = makeEl(doc, 'input', 'parity-hpg-input');
    threshInput.type = 'text';
    threshInput.value = String(snapshot?.alertThresholdHours ?? 24);
    threshInput.placeholder = 'Threshold hours';
    setData(threshInput, 'role', 'alert-threshold-input');

    const threshBtn = makeEl(doc, 'button', 'parity-hpg-btn', 'Set Threshold');
    threshBtn.type = 'button';
    setData(threshBtn, 'action', 'set-threshold');
    addDynamic(threshBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.setAlertThresholdHours !== 'function') return;
      const hours = parseStrictNonNegNumber(threshInput.value);
      if (!Number.isFinite(hours)) {
        setStatus('Threshold hours must be a non-negative number', 'error');
        return;
      }
      const res = runtime.setAlertThresholdHours(hours);
      if (res && res.ok) {
        setStatus(`Alert threshold set to ${res.alertThresholdHours}h`, 'ok');
        if (res.snapshot) render(res.snapshot);
      } else {
        setStatus(`Threshold update failed: ${res?.error ?? 'error'}`, 'error');
      }
    });

    cfg.appendChild(makeEl(doc, 'label', 'parity-hpg-label', 'Refill Alert Threshold (hours)'));
    cfg.appendChild(threshInput);
    cfg.appendChild(threshBtn);
    section.appendChild(cfg);

    const alerts = (Array.isArray(snapshot?.alerts) ? snapshot.alerts : []).filter(
      (a) => a && typeof a === 'object' && !Array.isArray(a),
    );
    const listWrap = makeEl(doc, 'div', 'parity-hpg-alert-list');
    setData(listWrap, 'role', 'alert-list');
    if (alerts.length === 0) {
      listWrap.appendChild(makeEl(doc, 'p', 'parity-hpg-empty', 'All harvesters above refill threshold.'));
    } else {
      for (let i = 0; i < alerts.length; i += 1) {
        const a = alerts[i];
        const row = makeEl(doc, 'div', 'parity-hpg-alert-row');
        setData(row, 'role', 'alert-item');
        setData(row, 'severity', a.severity);
        setData(row, 'kind', a.kind);
        row.appendChild(makeEl(doc, 'span', 'parity-hpg-alert-sev', String(a.severity ?? '').toUpperCase()));
        row.appendChild(makeEl(doc, 'span', 'parity-hpg-alert-msg', a.message));
        listWrap.appendChild(row);
      }
    }
    section.appendChild(listWrap);
    bodyEl.appendChild(section);
  }

  function render(snapshot) {
    if (destroyed) return;
    const safeSnap = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot
      : {};
    lastSnapshot = safeSnap;

    if (safeSnap.schema && typeof safeSnap.schema === 'object' && safeSnap.schema.wireTag) {
      schemaBadge.textContent = `${safeSnap.schema.wireTag} (${safeSnap.schema.sharedFieldCount ?? 0}+${safeSnap.schema.uiFieldCount ?? 0})`;
    }

    for (const [key, btn] of tabButtons.entries()) {
      btn.setAttribute('aria-selected', key === activeTab ? 'true' : 'false');
      setData(btn, 'active', key === activeTab ? 'true' : 'false');
    }

    renderSummary(safeSnap);
    clearDynamicListeners();
    clearNode(bodyEl);

    if (activeTab === 'grid') {
      renderGridTab(safeSnap);
    } else if (activeTab === 'refill') {
      renderRefillTab(safeSnap);
    } else {
      renderAlertsTab(safeSnap);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    render(snapshot);
  }

  let unsubscribe = null;
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  const initialSnapshot = runtime && typeof runtime.getSnapshot === 'function'
    ? runtime.getSnapshot()
    : null;
  render(initialSnapshot);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    while (staticCleanups.length > 0) {
      staticCleanups.pop()();
    }
    clearNode(root);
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
