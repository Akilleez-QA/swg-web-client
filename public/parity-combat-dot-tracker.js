// Pure-DOM tabbed Live Combat DoT Tracker panel.
// Safe DOM creation and textContent assignment only; zero unsafe sinks, zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'active', label: 'Active DoTs' }),
  Object.freeze({ id: 'resistances', label: 'Resistances & Cures' }),
  Object.freeze({ id: 'forecast', label: 'Forecast' }),
]);

const DOT_KIND_LIST = Object.freeze(['bleed', 'poison', 'disease', 'fire']);
const DOT_POOL_LIST = Object.freeze(['health', 'action', 'mind']);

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

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attr, String(value));
  }
}

function fmtNum(value, decimals = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals);
}

function fmtDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0.0s';
  return `${(ms / 1000).toFixed(1)}s`;
}

function parseFiniteInput(node, fallback) {
  if (!node) return fallback;
  const raw = String(node.value ?? '').trim();
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : Number.NaN;
}

function populateSelectOptions(doc, selectEl, options, initialValue) {
  clearNode(selectEl);
  for (let i = 0; i < options.length; i += 1) {
    const opt = makeEl(doc, 'option', '', options[i].label);
    opt.value = options[i].value;
    selectEl.appendChild(opt);
  }
  if (initialValue !== undefined) {
    selectEl.value = initialValue;
  }
}

export function mountCombatDotTrackerPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountCombatDotTrackerPanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCombatDotTrackerPanel requires a DOM document');
  }

  let destroyed = false;
  let unsubscribe = null;
  let latestSnap = null;
  const listeners = [];

  function bindListener(node, event, handler) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    listeners.push(() => {
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    });
  }

  const root = makeEl(doc, 'section', 'parity-cdt-panel');
  setData(root, 'parityFeature', 'combat-dot-tracker');
  root.setAttribute('aria-label', options.title || 'Combat DoT Tracker');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-cdt-header');
  const titleEl = makeEl(doc, 'h3', 'parity-cdt-title', options.title || 'Combat DoT Tracker');
  const statusEl = makeEl(doc, 'span', 'parity-cdt-status', 'Ready');
  setData(statusEl, 'role', 'status-line');
  const activeCountEl = makeEl(doc, 'span', 'parity-cdt-count', 'Active: 0');
  setData(activeCountEl, 'role', 'active-count');
  header.appendChild(titleEl);
  header.appendChild(activeCountEl);
  header.appendChild(statusEl);
  root.appendChild(header);

  function setStatus(res, actionLabel) {
    if (!res || typeof res !== 'object') {
      statusEl.textContent = `${actionLabel}: done`;
      return;
    }
    if (!res.ok) {
      statusEl.textContent = `${actionLabel} rejected (${res.code ?? 'error'}): ${res.error ?? 'failed'}`;
      return;
    }
    statusEl.textContent = `${actionLabel}: ok`;
  }

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'parity-cdt-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'active';

  function setActiveTab(tabId) {
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    setData(root, 'activeTab', tabId);
    for (const [id, btn] of tabButtons) {
      const selected = id === tabId;
      setData(btn, 'active', selected ? 'true' : 'false');
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels) {
      const selected = id === tabId;
      setData(panel, 'active', selected ? 'true' : 'false');
      panel.hidden = !selected;
    }
  }

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'parity-cdt-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'tab', tab.id);
    bindListener(btn, 'click', () => {
      if (destroyed) return;
      setActiveTab(tab.id);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', `parity-cdt-tabpanel parity-cdt-panel-${tab.id}`);
    panel.setAttribute('role', 'tabpanel');
    setData(panel, 'panel', tab.id);
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tabBar);
  for (const panel of tabPanels.values()) {
    root.appendChild(panel);
  }

  // --- Panel 1: Active DoTs ---
  const activePanel = tabPanels.get('active');
  const applyForm = makeEl(doc, 'div', 'parity-cdt-apply-form');

  const inputTarget = makeEl(doc, 'input', 'parity-cdt-input');
  inputTarget.type = 'text';
  inputTarget.value = options.defaultTargetId || 'target-1';
  setData(inputTarget, 'role', 'apply-target');

  const selectKind = makeEl(doc, 'select', 'parity-cdt-select');
  setData(selectKind, 'role', 'apply-kind');
  populateSelectOptions(
    doc,
    selectKind,
    DOT_KIND_LIST.map((k) => ({ value: k, label: k })),
    'bleed',
  );

  const selectPool = makeEl(doc, 'select', 'parity-cdt-select');
  setData(selectPool, 'role', 'apply-pool');
  populateSelectOptions(
    doc,
    selectPool,
    DOT_POOL_LIST.map((p) => ({ value: p, label: p })),
    'health',
  );

  const inputStrength = makeEl(doc, 'input', 'parity-cdt-input');
  inputStrength.type = 'number';
  inputStrength.value = '100';
  setData(inputStrength, 'role', 'apply-strength');

  const inputDuration = makeEl(doc, 'input', 'parity-cdt-input');
  inputDuration.type = 'number';
  inputDuration.value = '15000';
  setData(inputDuration, 'role', 'apply-duration');

  const inputLabel = makeEl(doc, 'input', 'parity-cdt-input');
  inputLabel.type = 'text';
  inputLabel.value = '';
  setData(inputLabel, 'role', 'apply-label');

  const btnApply = makeEl(doc, 'button', 'parity-cdt-btn parity-cdt-btn-apply', 'Apply DoT');
  btnApply.type = 'button';
  setData(btnApply, 'action', 'apply-dot');

  const btnClearTarget = makeEl(doc, 'button', 'parity-cdt-btn parity-cdt-btn-clear', 'Clear Target');
  btnClearTarget.type = 'button';
  setData(btnClearTarget, 'action', 'clear-target');

  const btnTick = makeEl(doc, 'button', 'parity-cdt-btn parity-cdt-btn-tick', 'Tick +3s');
  btnTick.type = 'button';
  setData(btnTick, 'action', 'tick');

  applyForm.appendChild(inputTarget);
  applyForm.appendChild(selectKind);
  applyForm.appendChild(selectPool);
  applyForm.appendChild(inputStrength);
  applyForm.appendChild(inputDuration);
  applyForm.appendChild(inputLabel);
  applyForm.appendChild(btnApply);
  applyForm.appendChild(btnClearTarget);
  applyForm.appendChild(btnTick);

  const poolSummary = makeEl(doc, 'div', 'parity-cdt-pool-summary');
  setData(poolSummary, 'role', 'pool-summary');

  const dotsList = makeEl(doc, 'ul', 'parity-cdt-dots-list');
  setData(dotsList, 'role', 'dots-list');

  activePanel.appendChild(applyForm);
  activePanel.appendChild(poolSummary);
  activePanel.appendChild(dotsList);

  // --- Panel 2: Resistances & Cures ---
  const resistPanel = tabPanels.get('resistances');
  const resistHeader = makeEl(doc, 'div', 'parity-cdt-subhead', 'Resistances (%)');
  const resistList = makeEl(doc, 'div', 'parity-cdt-resist-list');
  setData(resistList, 'role', 'resist-list');

  const resistInputs = new Map();
  for (let i = 0; i < DOT_KIND_LIST.length; i += 1) {
    const kind = DOT_KIND_LIST[i];
    const row = makeEl(doc, 'div', 'parity-cdt-resist-row');
    setData(row, 'kind', kind);

    const lbl = makeEl(doc, 'span', 'parity-cdt-resist-label', `${kind}: 0%`);
    setData(lbl, 'role', `resist-label-${kind}`);

    const input = makeEl(doc, 'input', 'parity-cdt-input');
    input.type = 'number';
    input.value = '0';
    setData(input, 'role', `resist-input-${kind}`);

    const btn = makeEl(doc, 'button', 'parity-cdt-btn', 'Set Resist');
    btn.type = 'button';
    setData(btn, 'action', 'set-resistance');
    setData(btn, 'kind', kind);

    bindListener(btn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.setResistance !== 'function') return;
      const pct = parseFiniteInput(input, Number.NaN);
      const res = runtime.setResistance(kind, pct);
      setStatus(res, `Set ${kind} resist`);
    });

    resistInputs.set(kind, { lbl, input });
    row.appendChild(lbl);
    row.appendChild(input);
    row.appendChild(btn);
    resistList.appendChild(row);
  }

  const cureHeader = makeEl(doc, 'div', 'parity-cdt-subhead', 'Cure DoTs');
  const cureRow = makeEl(doc, 'div', 'parity-cdt-cure-row');

  const selectCureKind = makeEl(doc, 'select', 'parity-cdt-select');
  setData(selectCureKind, 'role', 'cure-kind');
  populateSelectOptions(
    doc,
    selectCureKind,
    [
      ...DOT_KIND_LIST.map((k) => ({ value: k, label: k })),
      { value: 'all', label: 'all' },
    ],
    'poison',
  );

  const inputCurePotency = makeEl(doc, 'input', 'parity-cdt-input');
  inputCurePotency.type = 'number';
  inputCurePotency.value = '150';
  setData(inputCurePotency, 'role', 'cure-potency');

  const btnCure = makeEl(doc, 'button', 'parity-cdt-btn parity-cdt-btn-cure', 'Cure DoT');
  btnCure.type = 'button';
  setData(btnCure, 'action', 'cure-dot');

  cureRow.appendChild(selectCureKind);
  cureRow.appendChild(inputCurePotency);
  cureRow.appendChild(btnCure);

  resistPanel.appendChild(resistHeader);
  resistPanel.appendChild(resistList);
  resistPanel.appendChild(cureHeader);
  resistPanel.appendChild(cureRow);

  // --- Panel 3: Forecast ---
  const forecastPanel = tabPanels.get('forecast');
  const forecastControls = makeEl(doc, 'div', 'parity-cdt-forecast-controls');
  const inputHorizon = makeEl(doc, 'input', 'parity-cdt-input');
  inputHorizon.type = 'number';
  inputHorizon.value = '15000';
  setData(inputHorizon, 'role', 'forecast-horizon');

  const btnForecast = makeEl(doc, 'button', 'parity-cdt-btn', 'Refresh Forecast');
  btnForecast.type = 'button';
  setData(btnForecast, 'action', 'refresh-forecast');

  forecastControls.appendChild(inputHorizon);
  forecastControls.appendChild(btnForecast);

  const forecastSummary = makeEl(doc, 'div', 'parity-cdt-forecast-summary', 'Forecast Total: 0');
  setData(forecastSummary, 'role', 'forecast-summary');

  const forecastPools = makeEl(doc, 'div', 'parity-cdt-forecast-pools');
  setData(forecastPools, 'role', 'forecast-pools');

  const forecastList = makeEl(doc, 'ul', 'parity-cdt-forecast-list');
  setData(forecastList, 'role', 'forecast-list');

  forecastPanel.appendChild(forecastControls);
  forecastPanel.appendChild(forecastSummary);
  forecastPanel.appendChild(forecastPools);
  forecastPanel.appendChild(forecastList);

  function renderForecast(snapshot) {
    const horizonMs = parseFiniteInput(inputHorizon, 15_000);
    const targetId = String(inputTarget.value ?? '').trim() || snapshot?.defaultTargetId || 'target-1';
    let fc = snapshot?.forecast ?? null;
    if (
      runtime &&
      typeof runtime.forecastDamage === 'function' &&
      Number.isFinite(horizonMs) &&
      horizonMs >= 0
    ) {
      const targetRes = runtime.forecastDamage(targetId, horizonMs);
      if (targetRes && targetRes.ok) {
        fc = targetRes;
      }
    }
    if (!fc) {
      forecastSummary.textContent = 'Forecast Total: 0';
      clearNode(forecastPools);
      clearNode(forecastList);
      return;
    }

    forecastSummary.textContent =
      `Forecast (${fmtDuration(fc.horizonMs)}): ${fmtNum(fc.totalDamage)} dmg ` +
      `(raw ${fmtNum(fc.totalRawDamage)}, resisted ${fmtNum(fc.totalResistedDamage)}, ${fc.totalTicks ?? 0} ticks)`;

    clearNode(forecastPools);
    const pools = fc.byPool ?? {};
    for (let i = 0; i < DOT_POOL_LIST.length; i += 1) {
      const p = DOT_POOL_LIST[i];
      const cell = makeEl(doc, 'span', 'parity-cdt-pool-chip', `${p}: ${fmtNum(pools[p] ?? 0)}`);
      setData(cell, 'pool', p);
      forecastPools.appendChild(cell);
    }

    clearNode(forecastList);
    const perDot = Array.isArray(fc.perDot) ? fc.perDot : [];
    for (let i = 0; i < perDot.length; i += 1) {
      const row = perDot[i];
      if (!row || typeof row !== 'object') continue;
      const li = makeEl(
        doc,
        'li',
        'parity-cdt-forecast-item',
        `${row.label ?? row.kind} [${row.kind}/${row.pool}]: ${fmtNum(row.damage)} dmg over ${row.upcomingTicks ?? 0} ticks`,
      );
      setData(li, 'dotId', row.id ?? '');
      forecastList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnap = snapshot;

    const count = Number.isFinite(snapshot.activeCount) ? snapshot.activeCount : 0;
    activeCountEl.textContent = `Active: ${count}`;

    // Pool summary
    clearNode(poolSummary);
    const byPool = snapshot.byPool ?? {};
    for (let i = 0; i < DOT_POOL_LIST.length; i += 1) {
      const p = DOT_POOL_LIST[i];
      const info = byPool[p] ?? {};
      const chip = makeEl(
        doc,
        'span',
        'parity-cdt-pool-chip',
        `${p}: ${info.count ?? 0} (${fmtNum(info.damagePerTick ?? 0)}/tick)`,
      );
      setData(chip, 'pool', p);
      poolSummary.appendChild(chip);
    }

    // Active DoTs list
    clearNode(dotsList);
    const dots = Array.isArray(snapshot.dots) ? snapshot.dots : [];
    for (let i = 0; i < dots.length; i += 1) {
      const d = dots[i];
      if (!d || typeof d !== 'object') continue;
      const text =
        `${d.label ?? d.kind} [${d.kind}/${d.pool}] on ${d.targetId ?? 'target'} — ` +
        `${fmtNum(d.effectiveDamagePerTick)}/tick (${fmtNum(d.strength)} raw, -${fmtNum(d.resistPct)}%), ` +
        `${fmtDuration(d.remainingMs)} left`;
      const li = makeEl(doc, 'li', 'parity-cdt-dot-item', text);
      setData(li, 'dotId', d.id ?? '');
      setData(li, 'kind', d.kind ?? '');
      setData(li, 'pool', d.pool ?? '');
      dotsList.appendChild(li);
    }

    // Resistances
    const resMap = snapshot.resistances ?? {};
    for (let i = 0; i < DOT_KIND_LIST.length; i += 1) {
      const kind = DOT_KIND_LIST[i];
      const entry = resistInputs.get(kind);
      if (entry) {
        const pct = Number.isFinite(resMap[kind]) ? resMap[kind] : 0;
        entry.lbl.textContent = `${kind}: ${fmtNum(pct)}%`;
        entry.input.value = String(pct);
      }
    }

    renderForecast(snapshot);
  }

  // Bind controls
  bindListener(btnApply, 'click', () => {
    if (destroyed || !runtime || typeof runtime.applyDot !== 'function') return;
    const res = runtime.applyDot({
      targetId: String(inputTarget.value ?? '').trim(),
      kind: String(selectKind.value ?? 'bleed'),
      pool: String(selectPool.value ?? 'health'),
      strength: parseFiniteInput(inputStrength, Number.NaN),
      durationMs: parseFiniteInput(inputDuration, 15_000),
      label: String(inputLabel.value ?? ''),
    });
    setStatus(res, 'Apply DoT');
  });

  bindListener(btnClearTarget, 'click', () => {
    if (destroyed || !runtime || typeof runtime.clearTargetDots !== 'function') return;
    const targetId = String(inputTarget.value ?? '').trim();
    const res = runtime.clearTargetDots(targetId);
    setStatus(res, 'Clear target');
  });

  bindListener(btnTick, 'click', () => {
    if (destroyed || !runtime || typeof runtime.tick !== 'function') return;
    const baseNow = latestSnap && Number.isFinite(latestSnap.nowMs) ? latestSnap.nowMs : 0;
    const res = runtime.tick(baseNow + 3_000);
    setStatus(res, 'Tick +3s');
  });

  bindListener(btnCure, 'click', () => {
    if (destroyed || !runtime || typeof runtime.cureDot !== 'function') return;
    const res = runtime.cureDot(
      String(selectCureKind.value ?? 'poison'),
      parseFiniteInput(inputCurePotency, Number.NaN),
    );
    setStatus(res, 'Cure DoT');
  });

  bindListener(btnForecast, 'click', () => {
    if (destroyed) return;
    renderForecast(latestSnap);
  });

  setActiveTab(activeTab);
  container.appendChild(root);

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  const initial =
    options.initialSnapshot ??
    (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initial) {
    update(initial);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (let i = 0; i < listeners.length; i += 1) {
      listeners[i]();
    }
    listeners.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
