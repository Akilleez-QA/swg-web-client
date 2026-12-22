// Pure-DOM Classic SWG Source Architect Structure & Harvester Deed Lot/Maintenance Planner panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero node:* imports,
// zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'lot-planner', label: 'Lot Planner' }),
  Object.freeze({ id: 'deed-compare', label: 'Deed Compare' }),
  Object.freeze({ id: 'escrow-forecast', label: 'Escrow Forecast' }),
]);

const DEFAULT_COMPARE_SET = Object.freeze([
  'small_house',
  'medium_house',
  'large_house',
  'personal_mineral_harvester',
  'heavy_mineral_harvester',
  'elite_mineral_harvester',
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    el.setAttribute(attrName, String(value));
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatNum(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function formatCredits(value) {
  return `${formatNum(value)} cr`;
}

function parseFiniteNumber(raw, fallback) {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : Number.NaN;
}

export function mountArchitectHarvesterDeedsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountArchitectHarvesterDeedsPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountArchitectHarvesterDeedsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountArchitectHarvesterDeedsPanel requires a runtime instance');
  }

  const listeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'lot-planner';
  let lastSnapshot = null;
  let selectedCompareIds = new Set(DEFAULT_COMPARE_SET);
  let lastComparison = null;
  let lastForecast = null;
  let forecastDays = 30;
  let compareDeedCheckboxes = [];

  function listen(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  function makeEl(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeInput(type, role, defaultValue, placeholder) {
    const input = makeEl('input', 'pahd-input');
    input.type = type;
    input.value = defaultValue !== undefined ? String(defaultValue) : '';
    if (placeholder) setDataAttr(input, 'placeholder', 'placeholder', placeholder);
    setDataAttr(input, 'role', 'data-role', role);
    return input;
  }

  function makeButton(role, label, className = 'pahd-btn') {
    const btn = makeEl('button', className, label);
    btn.type = 'button';
    setDataAttr(btn, 'role', 'data-role', role);
    return btn;
  }

  function showStatus(text, isError = false) {
    statusEl.textContent = String(text ?? '');
    setDataAttr(statusEl, 'kind', 'data-kind', isError ? 'error' : 'ok');
  }

  function reportResult(res, okLabel) {
    if (!res || typeof res !== 'object') {
      showStatus(okLabel, false);
      return;
    }
    if (res.ok === false) {
      showStatus(res.error || res.code || 'Action rejected', true);
    } else {
      showStatus(okLabel, false);
    }
  }

  const el = makeEl('div', 'parity-architect-harvester-deeds-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'architect-harvester-deeds');

  // Header
  const header = makeEl('div', 'pahd-header');
  const title = makeEl('h2', 'pahd-title', 'Architect Deed & Harvester Planner');
  const lotBadge = makeEl('span', 'pahd-badge', '0 / 10 lots');
  setDataAttr(lotBadge, 'role', 'data-role', 'lot-badge');
  const taxBadge = makeEl('span', 'pahd-badge', 'Tax 0%');
  setDataAttr(taxBadge, 'role', 'data-role', 'tax-badge');
  header.appendChild(title);
  header.appendChild(lotBadge);
  header.appendChild(taxBadge);
  el.appendChild(header);

  const statusEl = makeEl('p', 'pahd-status', 'Ready');
  setDataAttr(statusEl, 'role', 'data-role', 'status-message');
  el.appendChild(statusEl);

  // Tab bar
  const tabBar = makeEl('div', 'pahd-tabs');
  setDataAttr(tabBar, 'role', 'data-role', 'tab-bar');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    if (destroyed || !tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const [id, btn] of tabButtons) {
      setDataAttr(btn, 'active', 'data-active', id === tabId ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels) {
      panel.hidden = id !== tabId;
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl('button', 'pahd-tab-btn', def.label);
    btn.type = 'button';
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    listen(btn, 'click', () => selectTab(def.id));
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl('section', `pahd-tab-panel pahd-tab-${def.id}`);
    setDataAttr(panel, 'tabPanel', 'data-tab-panel', def.id);
    tabPanels.set(def.id, panel);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Lot Planner ---
  const plannerPanel = tabPanels.get('lot-planner');

  const controlsBar = makeEl('div', 'pahd-controls');
  const budgetLabel = makeEl('label', 'pahd-label', 'Max Lots');
  const budgetInput = makeInput('number', 'lot-budget-input', '10');
  const applyBudgetBtn = makeButton('apply-lot-budget', 'Set Budget');
  const taxLabel = makeEl('label', 'pahd-label', 'City Tax %');
  const taxInput = makeInput('number', 'city-tax-input', '0');
  const applyTaxBtn = makeButton('apply-city-tax', 'Set Tax');
  controlsBar.appendChild(budgetLabel);
  controlsBar.appendChild(budgetInput);
  controlsBar.appendChild(applyBudgetBtn);
  controlsBar.appendChild(taxLabel);
  controlsBar.appendChild(taxInput);
  controlsBar.appendChild(applyTaxBtn);
  plannerPanel.appendChild(controlsBar);

  const summaryBox = makeEl('div', 'pahd-summary');
  setDataAttr(summaryBox, 'role', 'data-role', 'planner-summary');
  plannerPanel.appendChild(summaryBox);

  const addForm = makeEl('div', 'pahd-form');
  const deedSelect = makeEl('select', 'pahd-select');
  setDataAttr(deedSelect, 'role', 'data-role', 'deed-select');
  const qtyInput = makeInput('number', 'deed-quantity-input', '1');
  const labelInput = makeInput('text', 'deed-label-input', '', 'Custom label');
  const concInput = makeInput('number', 'deed-conc-input', '100');
  const escrowInput = makeInput('number', 'deed-escrow-input', '0');
  const powerInput = makeInput('number', 'deed-power-input', '0');
  const addPlanBtn = makeButton('add-deed-plan', 'Add Deed');

  addForm.appendChild(makeEl('label', 'pahd-label', 'Deed'));
  addForm.appendChild(deedSelect);
  addForm.appendChild(makeEl('label', 'pahd-label', 'Qty'));
  addForm.appendChild(qtyInput);
  addForm.appendChild(makeEl('label', 'pahd-label', 'Label'));
  addForm.appendChild(labelInput);
  addForm.appendChild(makeEl('label', 'pahd-label', 'Conc %'));
  addForm.appendChild(concInput);
  addForm.appendChild(makeEl('label', 'pahd-label', 'Escrow'));
  addForm.appendChild(escrowInput);
  addForm.appendChild(makeEl('label', 'pahd-label', 'Power'));
  addForm.appendChild(powerInput);
  addForm.appendChild(addPlanBtn);
  plannerPanel.appendChild(addForm);

  const planList = makeEl('div', 'pahd-plan-list');
  setDataAttr(planList, 'role', 'data-role', 'plan-list');
  plannerPanel.appendChild(planList);

  // --- Tab 2: Deed Compare ---
  const comparePanel = tabPanels.get('deed-compare');

  const compareControls = makeEl('div', 'pahd-controls');
  const compareConcInput = makeInput('number', 'compare-conc-input', '100');
  const compareBerMultInput = makeInput('number', 'compare-ber-mult-input', '1');
  const runCompareBtn = makeButton('run-compare', 'Compare Selected');
  compareControls.appendChild(makeEl('label', 'pahd-label', 'Conc %'));
  compareControls.appendChild(compareConcInput);
  compareControls.appendChild(makeEl('label', 'pahd-label', 'BER Mult'));
  compareControls.appendChild(compareBerMultInput);
  compareControls.appendChild(runCompareBtn);
  comparePanel.appendChild(compareControls);

  const comparePicker = makeEl('div', 'pahd-compare-picker');
  setDataAttr(comparePicker, 'role', 'data-role', 'compare-picker');
  comparePanel.appendChild(comparePicker);

  const compareLeaders = makeEl('div', 'pahd-summary');
  setDataAttr(compareLeaders, 'role', 'data-role', 'compare-leaders');
  comparePanel.appendChild(compareLeaders);

  const compareTable = makeEl('div', 'pahd-compare-table');
  setDataAttr(compareTable, 'role', 'data-role', 'compare-table');
  comparePanel.appendChild(compareTable);

  // --- Tab 3: Escrow Forecast ---
  const escrowPanel = tabPanels.get('escrow-forecast');

  const escrowControls = makeEl('div', 'pahd-controls');
  const daysInput = makeInput('number', 'forecast-days-input', '30');
  const treasuryInput = makeInput('number', 'forecast-treasury-input', '');
  const energyCostInput = makeInput('number', 'forecast-energy-cost-input', '0');
  const runForecastBtn = makeButton('run-forecast', 'Run Forecast');
  escrowControls.appendChild(makeEl('label', 'pahd-label', 'Days'));
  escrowControls.appendChild(daysInput);
  escrowControls.appendChild(makeEl('label', 'pahd-label', 'Treasury Override'));
  escrowControls.appendChild(treasuryInput);
  escrowControls.appendChild(makeEl('label', 'pahd-label', 'Energy Cost/u'));
  escrowControls.appendChild(energyCostInput);
  escrowControls.appendChild(runForecastBtn);
  escrowPanel.appendChild(escrowControls);

  const escrowSummary = makeEl('div', 'pahd-summary');
  setDataAttr(escrowSummary, 'role', 'data-role', 'escrow-summary');
  escrowPanel.appendChild(escrowSummary);

  const escrowSchedule = makeEl('div', 'pahd-escrow-schedule');
  setDataAttr(escrowSchedule, 'role', 'data-role', 'escrow-schedule');
  escrowPanel.appendChild(escrowSchedule);

  for (const def of TAB_DEFS) {
    el.appendChild(tabPanels.get(def.id));
  }

  let catalogInitialized = false;
  let dynamicListenersStart = 0;

  function clearDynamicPlanListeners() {
    // Plan rows are rebuilt cleanly; keep base listeners only.
    while (listeners.length > dynamicListenersStart) {
      const entry = listeners.pop();
      if (entry.target && typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
  }

  function populateCatalog(catalog) {
    if (catalogInitialized || !Array.isArray(catalog)) return;
    catalogInitialized = true;
    clearChildren(deedSelect);
    clearChildren(comparePicker);
    compareDeedCheckboxes = [];

    const safeCatalog = catalog.filter(isRecord);
    for (const deed of safeCatalog) {
      const opt = makeEl('option', '', `${deed.name} (${deed.lots} lot)`);
      opt.value = deed.id;
      deedSelect.appendChild(opt);
      if (!deedSelect.value) deedSelect.value = deed.id;

      const wrap = makeEl('label', 'pahd-check-item');
      const cb = makeEl('input', 'pahd-checkbox');
      cb.type = 'checkbox';
      cb.checked = selectedCompareIds.has(deed.id);
      setDataAttr(cb, 'role', 'data-role', 'compare-deed-toggle');
      setDataAttr(cb, 'deedId', 'data-deed-id', deed.id);
      listen(cb, 'change', () => {
        if (cb.checked) selectedCompareIds.add(deed.id);
        else selectedCompareIds.delete(deed.id);
      });
      compareDeedCheckboxes.push(cb);
      wrap.appendChild(cb);
      wrap.appendChild(makeEl('span', '', `${deed.name} [${deed.objectTag}]`));
      comparePicker.appendChild(wrap);
    }
    dynamicListenersStart = listeners.length;
  }

  function renderPlanner(snap) {
    budgetInput.value = String(snap.lotBudget?.maxLots ?? 10);
    taxInput.value = String(snap.cityTaxRate ?? 0);

    clearChildren(summaryBox);
    const t = isRecord(snap.totals) ? snap.totals : {};
    const stats = [
      `Lots: ${snap.lotBudget?.usedLots ?? 0}/${snap.lotBudget?.maxLots ?? 10} (rem ${snap.lotBudget?.remainingLots ?? 0})`,
      `Maint/hr: ${formatCredits(t.effectiveMaintPerHour ?? 0)}`,
      `Maint/day: ${formatCredits(t.maintPerDay ?? 0)}`,
      `Maint/wk: ${formatCredits(t.maintPerWeek ?? 0)}`,
      `Power/hr: ${formatNum(t.powerPerHour ?? 0)}`,
      `Ext/hr: ${formatNum(t.extractionPerHour ?? 0)}`,
    ];
    for (const s of stats) {
      summaryBox.appendChild(makeEl('span', 'pahd-stat', s));
    }

    clearDynamicPlanListeners();
    clearChildren(planList);
    const plans = Array.isArray(snap.plans) ? snap.plans.filter(isRecord) : [];
    if (plans.length === 0) {
      planList.appendChild(makeEl('p', 'pahd-empty', 'No deed plans added yet.'));
      return;
    }

    for (const plan of plans) {
      const m = isRecord(plan.metrics) ? plan.metrics : {};
      const row = makeEl('div', 'pahd-plan-row');
      setDataAttr(row, 'planId', 'data-plan-id', plan.id);
      setDataAttr(row, 'role', 'data-role', 'plan-row');

      const nameSpan = makeEl(
        'span',
        'pahd-plan-name',
        `${plan.label} (${plan.quantity}x ${plan.name}, ${m.lotsUsed ?? 0} lots)`,
      );
      setDataAttr(nameSpan, 'role', 'data-role', 'plan-label');

      const metaSpan = makeEl(
        'span',
        'pahd-plan-meta',
        `${plan.objectTag} | ${formatCredits(m.effectiveMaintPerHour)}/hr | ${formatCredits(m.maintPerDay)}/d | pwr ${formatNum(m.powerPerHour)}/hr | ext ${formatNum(m.extractionPerHour)}/hr`,
      );
      setDataAttr(metaSpan, 'role', 'data-role', 'plan-meta');

      const toggleBtn = makeButton(
        'toggle-plan-active',
        plan.active ? 'Disable' : 'Enable',
      );
      setDataAttr(toggleBtn, 'planId', 'data-plan-id', plan.id);
      listen(toggleBtn, 'click', () => {
        const res = runtime.updateDeedPlan(plan.id, { active: !plan.active });
        reportResult(res, `${plan.label} ${plan.active ? 'disabled' : 'enabled'}`);
      });

      const removeBtn = makeButton('remove-deed-plan', 'Remove');
      setDataAttr(removeBtn, 'planId', 'data-plan-id', plan.id);
      listen(removeBtn, 'click', () => {
        const res = runtime.removeDeedPlan(plan.id);
        reportResult(res, `Removed ${plan.label}`);
      });

      row.appendChild(nameSpan);
      row.appendChild(metaSpan);
      row.appendChild(toggleBtn);
      row.appendChild(removeBtn);
      planList.appendChild(row);
    }
  }

  function renderComparison(comparison) {
    clearChildren(compareLeaders);
    clearChildren(compareTable);
    if (!isRecord(comparison) || comparison.ok === false || !Array.isArray(comparison.entries)) {
      compareTable.appendChild(makeEl('p', 'pahd-empty', 'No comparison data.'));
      return;
    }

    const best = isRecord(comparison.bestBy) ? comparison.bestBy : {};
    const leaderText = [
      `Tax Mult: x${formatNum(comparison.taxMultiplier ?? 1)}`,
      `Lowest Maint/hr: ${best.lowestMaintPerHour ?? 'n/a'}`,
      `Lowest Maint/lot: ${best.lowestMaintPerLot ?? 'n/a'}`,
      `Best BER/lot: ${best.highestBerPerLot ?? 'n/a'}`,
      `Best BER/pwr: ${best.highestBerPerPower ?? 'n/a'}`,
    ];
    for (const item of leaderText) {
      compareLeaders.appendChild(makeEl('span', 'pahd-stat', item));
    }

    for (const e of comparison.entries.filter(isRecord)) {
      const row = makeEl('div', 'pahd-compare-row');
      setDataAttr(row, 'role', 'data-role', 'compare-row');
      setDataAttr(row, 'deedId', 'data-deed-id', e.id);
      row.appendChild(
        makeEl(
          'span',
          'pahd-compare-text',
          `${e.name} [${e.objectTag}] | ${e.lots} lot | ${formatCredits(e.effectiveMaintPerHour)}/hr | ${formatCredits(e.maintPerDay)}/d | ${formatCredits(e.maintPerLotPerHour)}/lot/hr | pwr ${formatNum(e.powerPerHour)}/hr | BER ${formatNum(e.effectiveBer)} | ext ${formatNum(e.extractionPerHour)}/hr | BER/lot ${formatNum(e.berPerLot)} | BER/pwr ${formatNum(e.berPerPower)}`,
        ),
      );
      compareTable.appendChild(row);
    }
  }

  function renderForecast(forecast) {
    clearChildren(escrowSummary);
    clearChildren(escrowSchedule);
    if (!isRecord(forecast) || forecast.ok === false) {
      escrowSchedule.appendChild(makeEl('p', 'pahd-empty', 'No forecast data.'));
      return;
    }

    const kpis = [
      `Days: ${forecast.days}`,
      `Start: ${formatCredits(forecast.startingTreasury)}`,
      `Maint Total: ${formatCredits(forecast.totalMaintCredits)}`,
      `Energy Total: ${formatCredits(forecast.totalEnergyCredits)}`,
      `Total Cost: ${formatCredits(forecast.totalCredits)}`,
      `Ending: ${formatCredits(forecast.endingTreasury)}`,
      `Shortfall: ${formatCredits(forecast.shortfallCredits)}`,
      `Funded: ${forecast.daysFunded}/${forecast.days}d`,
      `Shortfall Day: ${forecast.firstShortfallDay ?? 'none'}`,
      `Power Out Day: ${forecast.firstPowerDepletionDay ?? 'none'}`,
      `Total Ext: ${formatNum(forecast.totalExtractionUnits)}`,
    ];
    for (const k of kpis) {
      escrowSummary.appendChild(makeEl('span', 'pahd-stat', k));
    }

    const sched = Array.isArray(forecast.schedule) ? forecast.schedule.filter(isRecord) : [];
    const maxVisible = 60;
    for (let i = 0; i < sched.length && i < maxVisible; i += 1) {
      const d = sched[i];
      const row = makeEl('div', 'pahd-escrow-row');
      setDataAttr(row, 'role', 'data-role', 'escrow-row');
      setDataAttr(row, 'day', 'data-day', d.day);
      setDataAttr(row, 'funded', 'data-funded', d.funded ? 'true' : 'false');
      row.appendChild(
        makeEl(
          'span',
          'pahd-escrow-text',
          `Day ${d.day}: cost ${formatCredits(d.dailyTotalCredits)} | bal ${formatCredits(d.remainingTreasury)} | pwr left ${formatNum(d.remainingPowerUnits)} | cum ext ${formatNum(d.cumulativeExtractionUnits)}`,
        ),
      );
      escrowSchedule.appendChild(row);
    }
    if (sched.length > maxVisible) {
      escrowSchedule.appendChild(
        makeEl('p', 'pahd-empty', `Showing first ${maxVisible} of ${sched.length} days.`),
      );
    }
  }

  function render(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? runtime.getSnapshot();
    if (!isRecord(snap)) return;
    lastSnapshot = snap;

    populateCatalog(snap.catalog);

    lotBadge.textContent = `${snap.lotBudget?.usedLots ?? 0} / ${snap.lotBudget?.maxLots ?? 10} lots`;
    taxBadge.textContent = `Tax ${formatNum(snap.cityTaxRate ?? 0)}%`;

    renderPlanner(snap);
    renderComparison(lastComparison ?? snap.defaultComparison);
    renderForecast(lastForecast ?? snap.defaultEscrow);
  }

  // Bind base event listeners
  listen(applyBudgetBtn, 'click', () => {
    const val = parseFiniteNumber(budgetInput.value, Number.NaN);
    const res = runtime.setLotBudget(val);
    reportResult(res, `Lot budget set to ${res.maxLots}`);
  });

  listen(applyTaxBtn, 'click', () => {
    const val = parseFiniteNumber(taxInput.value, Number.NaN);
    const res = runtime.setCityTaxRate(val);
    reportResult(res, `City tax rate set to ${res.cityTaxRate}%`);
  });

  listen(addPlanBtn, 'click', () => {
    const res = runtime.addDeedPlan({
      deedId: deedSelect.value,
      quantity: parseFiniteNumber(qtyInput.value, 1),
      label: labelInput.value,
      concentrationPct: parseFiniteNumber(concInput.value, 100),
      escrowCredits: parseFiniteNumber(escrowInput.value, 0),
      powerReserve: parseFiniteNumber(powerInput.value, 0),
    });
    if (res.ok) {
      labelInput.value = '';
    }
    reportResult(res, `Added ${res.plan?.label ?? 'deed'}`);
  });

  listen(runCompareBtn, 'click', () => {
    const ids = [...selectedCompareIds];
    const res = runtime.compareDeeds(ids, {
      concentrationPct: parseFiniteNumber(compareConcInput.value, 100),
      berMultiplier: parseFiniteNumber(compareBerMultInput.value, 1),
    });
    if (res.ok) {
      lastComparison = res;
      renderComparison(res);
    }
    reportResult(res, `Compared ${res.entries?.length ?? 0} deeds`);
  });

  listen(runForecastBtn, 'click', () => {
    const days = parseFiniteNumber(daysInput.value, forecastDays);
    const rawTreasury = String(treasuryInput.value ?? '').trim();
    const simOpts = {
      energyUnitCost: parseFiniteNumber(energyCostInput.value, 0),
    };
    if (rawTreasury !== '') {
      simOpts.startingTreasury = parseFiniteNumber(rawTreasury, Number.NaN);
    }
    const res = runtime.simulateDays(days, simOpts);
    if (res.ok) {
      forecastDays = res.days;
      lastForecast = res;
      renderForecast(res);
    }
    reportResult(res, `Forecast generated for ${res.days ?? days} days`);
  });

  dynamicListenersStart = listeners.length;

  const unsubscribe =
    typeof runtime.subscribe === 'function'
      ? runtime.subscribe((snap) => {
          lastComparison = null;
          lastForecast = null;
          render(snap);
        })
      : () => {};

  container.appendChild(el);
  selectTab(activeTab);
  render(runtime.getSnapshot());

  function update(snapshot) {
    if (destroyed) return;
    render(snapshot ?? lastSnapshot ?? runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    for (const entry of listeners) {
      if (entry.target && typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    listeners.length = 0;
    compareDeedCheckboxes = [];
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
