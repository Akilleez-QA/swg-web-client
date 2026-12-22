// Pure-DOM Classic SWG Source Survey Ping Heatmap, Concentration Interpolator & Sample Estimator UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero <canvas> dependency, zero Node dependencies.

const TAB_KEYS = Object.freeze(['heatmap', 'samples', 'estimator']);
const TAB_LABELS = Object.freeze({
  heatmap: 'Heatmap Grid',
  samples: 'Sample Log',
  estimator: 'Yield Estimator',
});

const DEFAULT_PLANETS = Object.freeze([
  'corellia',
  'dantooine',
  'dathomir',
  'endor',
  'lok',
  'naboo',
  'rori',
  'talus',
  'tatooine',
  'yavin4',
]);

const DEFAULT_RESOURCE_CLASSES = Object.freeze([
  'mineral',
  'chemical',
  'gas',
  'flora',
  'water',
  'solar',
  'wind',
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

function concentrationToColor(concentration) {
  const c = typeof concentration === 'number' && Number.isFinite(concentration)
    ? Math.max(0, Math.min(100, concentration))
    : 0;
  if (c <= 0) return 'rgb(20, 28, 38)';
  if (c < 25) {
    const t = c / 25;
    const r = Math.round(20 + t * 14);
    const g = Math.round(45 + t * 55);
    const b = Math.round(78 + t * 52);
    return `rgb(${r}, ${g}, ${b})`;
  }
  if (c < 50) {
    const t = (c - 25) / 25;
    const r = Math.round(34 + t * 18);
    const g = Math.round(100 + t * 68);
    const b = Math.round(130 - t * 32);
    return `rgb(${r}, ${g}, ${b})`;
  }
  if (c < 75) {
    const t = (c - 50) / 25;
    const r = Math.round(52 + t * 172);
    const g = Math.round(168 + t * 24);
    const b = Math.round(98 - t * 58);
    return `rgb(${r}, ${g}, ${b})`;
  }
  const t = (c - 75) / 25;
  const r = Math.round(224 + t * 24);
  const g = Math.round(192 - t * 102);
  const b = Math.round(40 - t * 16);
  return `rgb(${r}, ${g}, ${b})`;
}

function parseFiniteInput(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return NaN;
  const n = Number(text);
  return Number.isFinite(n) ? n : NaN;
}

function formatNum(value, decimals = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return value.toFixed(decimals);
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountSurveySampleHeatmapPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const planets = Array.isArray(opts.planets) && opts.planets.length > 0 ? opts.planets : DEFAULT_PLANETS;
  const resourceClasses =
    Array.isArray(opts.resourceClasses) && opts.resourceClasses.length > 0
      ? opts.resourceClasses
      : DEFAULT_RESOURCE_CLASSES;

  let activeTab = TAB_KEYS.includes(opts.initialTab) ? opts.initialTab : 'heatmap';
  let statusText = '';
  let destroyed = false;

  const estState = {
    skillLevel: 0,
    buffBonus: 0,
    fatigue: 0,
    cooldownMs: 15_000,
  };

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
    for (let i = 0; i < dynamicCleanups.length; i += 1) {
      dynamicCleanups[i]();
    }
    dynamicCleanups = [];
  }

  const root = makeEl(doc, 'div', 'parity-ssh-panel');
  setData(root, 'parityFeature', 'survey-sample-heatmap');

  const header = makeEl(doc, 'div', 'parity-ssh-header');
  const title = makeEl(doc, 'h3', 'parity-ssh-title', 'Survey Ping Heatmap & Sample Estimator');
  const bestSpotBadge = makeEl(doc, 'div', 'parity-ssh-best-spot', 'Best Spot: No pings');
  setData(bestSpotBadge, 'role', 'best-spot');
  header.appendChild(title);
  header.appendChild(bestSpotBadge);
  root.appendChild(header);

  const controlsBar = makeEl(doc, 'div', 'parity-ssh-controls');

  const planetSelect = makeEl(doc, 'select', 'parity-ssh-planet-select');
  setData(planetSelect, 'field', 'planet');
  for (let i = 0; i < planets.length; i += 1) {
    const optEl = makeEl(doc, 'option', '', planets[i]);
    optEl.value = planets[i];
    planetSelect.appendChild(optEl);
  }

  const classSelect = makeEl(doc, 'select', 'parity-ssh-class-select');
  setData(classSelect, 'field', 'resourceClass');
  for (let i = 0; i < resourceClasses.length; i += 1) {
    const optEl = makeEl(doc, 'option', '', resourceClasses[i]);
    optEl.value = resourceClasses[i];
    classSelect.appendChild(optEl);
  }

  const statusEl = makeEl(doc, 'div', 'parity-ssh-status', '');
  setData(statusEl, 'role', 'status-message');

  controlsBar.appendChild(planetSelect);
  controlsBar.appendChild(classSelect);
  root.appendChild(controlsBar);

  const tabBar = makeEl(doc, 'div', 'parity-ssh-tabs');
  if (typeof tabBar.setAttribute === 'function') {
    tabBar.setAttribute('role', 'tablist');
  }

  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const key = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'parity-ssh-tab', TAB_LABELS[key]);
    btn.type = 'button';
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('role', 'tab');
    }
    setData(btn, 'tab', key);
    tabButtons.set(key, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', 'parity-ssh-tab-panel');
    if (typeof panel.setAttribute === 'function') {
      panel.setAttribute('role', 'tabpanel');
    }
    setData(panel, 'panel', key);
    tabPanels.set(key, panel);
  }

  root.appendChild(tabBar);
  root.appendChild(statusEl);

  const contentHost = makeEl(doc, 'div', 'parity-ssh-content');
  for (const key of TAB_KEYS) {
    contentHost.appendChild(tabPanels.get(key));
  }
  root.appendChild(contentHost);

  // --- Static Ping Form inside Heatmap Tab ---
  const heatmapPanel = tabPanels.get('heatmap');
  const pingForm = makeEl(doc, 'div', 'parity-ssh-ping-form');

  const pingXInput = makeEl(doc, 'input', 'parity-ssh-input');
  pingXInput.type = 'number';
  pingXInput.placeholder = 'X';
  pingXInput.value = '0';
  setData(pingXInput, 'field', 'pingX');

  const pingZInput = makeEl(doc, 'input', 'parity-ssh-input');
  pingZInput.type = 'number';
  pingZInput.placeholder = 'Z';
  pingZInput.value = '0';
  setData(pingZInput, 'field', 'pingZ');

  const pingConcInput = makeEl(doc, 'input', 'parity-ssh-input');
  pingConcInput.type = 'number';
  pingConcInput.placeholder = 'Conc %';
  pingConcInput.value = '75';
  setData(pingConcInput, 'field', 'pingConcentration');

  const pingNameInput = makeEl(doc, 'input', 'parity-ssh-input');
  pingNameInput.type = 'text';
  pingNameInput.placeholder = 'Resource name';
  setData(pingNameInput, 'field', 'pingResourceName');

  const recordPingBtn = makeEl(doc, 'button', 'parity-ssh-btn', 'Record Ping');
  recordPingBtn.type = 'button';
  setData(recordPingBtn, 'action', 'record-ping');

  const clearPingsBtn = makeEl(doc, 'button', 'parity-ssh-btn', 'Clear Pings');
  clearPingsBtn.type = 'button';
  setData(clearPingsBtn, 'action', 'clear-pings');

  const sampleBtn = makeEl(doc, 'button', 'parity-ssh-btn', 'Take Sample');
  sampleBtn.type = 'button';
  setData(sampleBtn, 'action', 'record-sample');

  pingForm.appendChild(pingXInput);
  pingForm.appendChild(pingZInput);
  pingForm.appendChild(pingConcInput);
  pingForm.appendChild(pingNameInput);
  pingForm.appendChild(recordPingBtn);
  pingForm.appendChild(clearPingsBtn);
  pingForm.appendChild(sampleBtn);

  const gridContainer = makeEl(doc, 'div', 'parity-ssh-grid');
  setData(gridContainer, 'role', 'heatmap-grid');
  if (gridContainer.style) {
    gridContainer.style.display = 'grid';
    gridContainer.style.gap = '2px';
  }

  const heatmapMeta = makeEl(doc, 'div', 'parity-ssh-meta', '');
  setData(heatmapMeta, 'role', 'heatmap-meta');

  heatmapPanel.appendChild(pingForm);
  heatmapPanel.appendChild(heatmapMeta);
  heatmapPanel.appendChild(gridContainer);

  // --- Sample Log Tab ---
  const samplesPanel = tabPanels.get('samples');
  const samplesSummary = makeEl(doc, 'div', 'parity-ssh-samples-summary', '');
  setData(samplesSummary, 'role', 'samples-summary');
  const samplesList = makeEl(doc, 'div', 'parity-ssh-samples-list');
  setData(samplesList, 'role', 'samples-list');
  samplesPanel.appendChild(samplesSummary);
  samplesPanel.appendChild(samplesList);

  // --- Yield Estimator Tab ---
  const estimatorPanel = tabPanels.get('estimator');
  const estForm = makeEl(doc, 'div', 'parity-ssh-estimator-form');

  const skillInput = makeEl(doc, 'input', 'parity-ssh-input');
  skillInput.type = 'number';
  skillInput.placeholder = 'Skill 0-100';
  skillInput.value = '0';
  setData(skillInput, 'field', 'skillLevel');

  const buffInput = makeEl(doc, 'input', 'parity-ssh-input');
  buffInput.type = 'number';
  buffInput.placeholder = 'Buff 0-100';
  buffInput.value = '0';
  setData(buffInput, 'field', 'buffBonus');

  const fatigueInput = makeEl(doc, 'input', 'parity-ssh-input');
  fatigueInput.type = 'number';
  fatigueInput.placeholder = 'Fatigue 0-100';
  fatigueInput.value = '0';
  setData(fatigueInput, 'field', 'fatigue');

  const cooldownInput = makeEl(doc, 'input', 'parity-ssh-input');
  cooldownInput.type = 'number';
  cooldownInput.placeholder = 'Cooldown ms';
  cooldownInput.value = '15000';
  setData(cooldownInput, 'field', 'cooldownMs');

  const estComputeBtn = makeEl(doc, 'button', 'parity-ssh-btn', 'Estimate Yield');
  estComputeBtn.type = 'button';
  setData(estComputeBtn, 'action', 'compute-estimate');

  estForm.appendChild(skillInput);
  estForm.appendChild(buffInput);
  estForm.appendChild(fatigueInput);
  estForm.appendChild(cooldownInput);
  estForm.appendChild(estComputeBtn);

  const estReadout = makeEl(doc, 'div', 'parity-ssh-estimator-readout', '');
  setData(estReadout, 'role', 'estimator-readout');

  estimatorPanel.appendChild(estForm);
  estimatorPanel.appendChild(estReadout);

  function setActiveTab(nextTab) {
    if (!TAB_KEYS.includes(nextTab)) return;
    activeTab = nextTab;
    syncTabVisibility();
  }

  function syncTabVisibility() {
    for (const key of TAB_KEYS) {
      const btn = tabButtons.get(key);
      const panel = tabPanels.get(key);
      const isSelected = key === activeTab;
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        }
        setData(btn, 'active', isSelected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !isSelected;
      }
    }
  }

  function renderHeatmap(snap) {
    const grid = safeObj(snap.grid);
    const cells = safeObjList(grid.cells);
    const bestSpot = safeObj(snap.bestSpot);
    const cooldown = safeObj(snap.cooldown);
    const pings = Array.isArray(snap.pings) ? snap.pings : [];
    const gridSize = Number.isFinite(grid.gridSize) && grid.gridSize > 0 ? grid.gridSize : 1;
    if (gridContainer.style) {
      gridContainer.style.gridTemplateColumns = `repeat(${gridSize}, minmax(0, 1fr))`;
    }
    clearNode(gridContainer);
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      const conc = Number.isFinite(cell.concentration) ? Math.round(cell.concentration) : 0;
      const cellEl = makeEl(doc, 'div', 'parity-ssh-cell', `${conc}`);
      if (cellEl.style) {
        cellEl.style.backgroundColor = concentrationToColor(cell.concentration);
      }
      setData(cellEl, 'row', cell.row ?? 0);
      setData(cellEl, 'col', cell.col ?? 0);
      setData(cellEl, 'concentration', formatNum(cell.concentration, 1));
      if (cell.hasExactPing) {
        setData(cellEl, 'exactPing', 'true');
      }
      gridContainer.appendChild(cellEl);
    }

    heatmapMeta.textContent =
      `${snap.planet ?? ''} / ${snap.resourceClass ?? ''} | Range ${grid.range ?? 0}m | Grid ${grid.gridSize ?? 0}x${grid.gridSize ?? 0} | Pings ${pings.length}`;

    if (bestSpot.found) {
      bestSpotBadge.textContent =
        `Best Spot: (${formatNum(bestSpot.x, 1)}, ${formatNum(bestSpot.z, 1)}) ${formatNum(bestSpot.concentration, 1)}%`;
    } else {
      bestSpotBadge.textContent = 'Best Spot: No pings';
    }

    const ready = Boolean(cooldown.ready);
    const remMs = Number.isFinite(cooldown.remainingMs) ? cooldown.remainingMs : 0;
    sampleBtn.disabled = !ready;
    sampleBtn.textContent = ready
      ? 'Take Sample'
      : `Cooldown (${Math.ceil(remMs / 1000)}s)`;
  }

  function renderSamples(snap) {
    const cooldown = safeObj(snap.cooldown);
    const remMs = Number.isFinite(cooldown.remainingMs) ? cooldown.remainingMs : 0;
    const sampleLog = safeObjList(snap.sampleLog);
    samplesSummary.textContent =
      `Samples: ${snap.sampleCount ?? 0} | Total Units: ${snap.totalSampledUnits ?? 0} | Cooldown: ${
        cooldown.ready ? 'Ready' : `${Math.ceil(remMs / 1000)}s`
      }`;
    clearNode(samplesList);
    if (sampleLog.length === 0) {
      samplesList.appendChild(makeEl(doc, 'div', 'parity-ssh-empty', 'No samples recorded yet.'));
      return;
    }
    for (let i = 0; i < sampleLog.length; i += 1) {
      const s = sampleLog[i];
      const row = makeEl(doc, 'div', 'parity-ssh-sample-row');
      setData(row, 'sampleId', s.id ?? '');
      const label = makeEl(
        doc,
        'span',
        'parity-ssh-sample-label',
        `${s.resourceName ?? ''} (${s.planet ?? ''}/${s.resourceClass ?? ''}) @ (${formatNum(s.x, 1)}, ${formatNum(s.z, 1)})`,
      );
      const stats = makeEl(
        doc,
        'span',
        'parity-ssh-sample-stats',
        `${formatNum(s.concentration, 1)}% | ${s.units ?? 0} units | ${s.success ? 'OK' : 'FAIL'}`,
      );
      row.appendChild(label);
      row.appendChild(stats);
      if (s.note) {
        row.appendChild(makeEl(doc, 'span', 'parity-ssh-sample-note', s.note));
      }
      samplesList.appendChild(row);
    }
  }

  function renderEstimator(snap) {
    if (typeof runtime.estimateYieldPerHour !== 'function') {
      estReadout.textContent = 'Invalid estimator inputs.';
      return;
    }
    const bestSpot = safeObj(snap.bestSpot);
    const est = runtime.estimateYieldPerHour({
      concentration: bestSpot.concentration,
      skillLevel: estState.skillLevel,
      buffBonus: estState.buffBonus,
      fatigue: estState.fatigue,
      cooldownMs: estState.cooldownMs,
    });
    if (!est || est.ok === false) {
      estReadout.textContent = 'Invalid estimator inputs.';
      return;
    }
    estReadout.textContent =
      `Conc: ${formatNum(est.concentration, 1)}% | Per Sample: ${formatNum(est.expectedPerSample, 1)} | ` +
      `Yield/hr: ${formatNum(est.estimatedYieldPerHour, 0)} | Effective/hr: ${formatNum(est.effectiveYieldPerHour, 0)} | ` +
      `Success: ${formatNum(est.successChance * 100, 1)}%`;
  }

  function update(snapshot) {
    if (destroyed) return null;
    const snap = snapshot !== undefined
      ? snapshot
      : (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return null;
    clearDynamicListeners();
    planetSelect.value = typeof snap.planet === 'string' ? snap.planet : '';
    classSelect.value = typeof snap.resourceClass === 'string' ? snap.resourceClass : '';
    statusEl.textContent = statusText;
    syncTabVisibility();
    renderHeatmap(snap);
    renderSamples(snap);
    renderEstimator(snap);
    return snap;
  }

  // Static listeners
  for (const key of TAB_KEYS) {
    addStatic(tabButtons.get(key), 'click', () => {
      setActiveTab(key);
    });
  }

  addStatic(planetSelect, 'change', () => {
    const res = runtime.setPlanet(planetSelect.value);
    statusText = res.ok ? `Planet set to ${res.planet}.` : `Planet error: ${res.reason}`;
    update();
  });

  addStatic(classSelect, 'change', () => {
    const res = runtime.setResourceClass(classSelect.value);
    statusText = res.ok ? `Resource class set to ${res.resourceClass}.` : `Class error: ${res.reason}`;
    update();
  });

  addStatic(recordPingBtn, 'click', () => {
    const x = parseFiniteInput(pingXInput.value);
    const z = parseFiniteInput(pingZInput.value);
    const concentration = parseFiniteInput(pingConcInput.value);
    const res = runtime.recordSurveyPing({
      x,
      z,
      concentration,
      resourceName: pingNameInput.value || undefined,
    });
    statusText = res.ok ? `Recorded ping ${res.ping.id}.` : `Ping error: ${res.reason}`;
    update();
  });

  addStatic(clearPingsBtn, 'click', () => {
    const snap = runtime.getSnapshot();
    const res = runtime.clearPings({ planet: snap.planet, resourceClass: snap.resourceClass });
    statusText = res.ok ? `Cleared ${res.clearedCount} pings.` : `Clear error: ${res.reason}`;
    update();
  });

  addStatic(sampleBtn, 'click', () => {
    const res = runtime.recordSampleResult({
      skillLevel: estState.skillLevel,
      buffBonus: estState.buffBonus,
      fatigue: estState.fatigue,
      cooldownMs: estState.cooldownMs,
      resourceName: pingNameInput.value || undefined,
    });
    statusText = res.ok
      ? `Sampled ${res.entry.units} units.`
      : `Sample blocked: ${res.reason}`;
    update();
  });

  addStatic(estComputeBtn, 'click', () => {
    const skillLevel = parseFiniteInput(skillInput.value);
    const buffBonus = parseFiniteInput(buffInput.value);
    const fatigue = parseFiniteInput(fatigueInput.value);
    const cooldownMs = parseFiniteInput(cooldownInput.value);
    if (Number.isFinite(skillLevel)) estState.skillLevel = skillLevel;
    if (Number.isFinite(buffBonus)) estState.buffBonus = buffBonus;
    if (Number.isFinite(fatigue)) estState.fatigue = fatigue;
    if (Number.isFinite(cooldownMs) && cooldownMs > 0) estState.cooldownMs = cooldownMs;
    statusText = 'Estimator updated.';
    update();
  });

  const unsubscribe = runtime.subscribe(() => {
    update();
  });

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }
  update();

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    for (let i = 0; i < staticCleanups.length; i += 1) {
      staticCleanups[i]();
    }
    staticCleanups.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
