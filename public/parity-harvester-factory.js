// Pure-DOM Harvester, Factory Schematic & Survey Heatmap UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_KEYS = Object.freeze(['survey', 'harvesters', 'factories']);
const TAB_LABELS = Object.freeze({
  survey: 'Survey Heatmap',
  harvesters: 'Harvesters',
  factories: 'Factories',
});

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

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampRatio(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function formatPct(ratio) {
  return `${(clampRatio(ratio) * 100).toFixed(1)}%`;
}

function formatNum(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function efficiencyColor(efficiency) {
  const e = clampRatio(efficiency);
  if (e <= 0.1) return '#1f2937';
  const hue = Math.round(e * 120);
  const light = Math.round(28 + e * 22);
  return `hsl(${hue}, 70%, ${light}%)`;
}

function makeGaugeBar(doc, label, current, max, ratio, role) {
  const wrap = makeEl(doc, 'div', 'parity-hf-gauge');
  setData(wrap, 'role', role);

  const header = makeEl(doc, 'div', 'parity-hf-gauge-header');
  const titleEl = makeEl(doc, 'span', 'parity-hf-gauge-label', label);
  const pct = clampRatio(ratio);
  const valueText = max > 0
    ? `${formatNum(current)} / ${formatNum(max)} (${formatPct(pct)})`
    : formatNum(current);
  const valEl = makeEl(doc, 'span', 'parity-hf-gauge-value', valueText);
  header.appendChild(titleEl);
  header.appendChild(valEl);

  const track = makeEl(doc, 'div', 'parity-hf-gauge-track');
  const fill = makeEl(doc, 'div', 'parity-hf-gauge-fill');
  setData(fill, 'role', `${role}-fill`);
  if (fill.style) {
    fill.style.width = `${Math.round(pct * 100)}%`;
  }
  track.appendChild(fill);

  wrap.appendChild(header);
  wrap.appendChild(track);
  return wrap;
}

export function mountHarvesterFactoryPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onSendPacket = typeof opts.onSendPacket === 'function' ? opts.onSendPacket : null;
  const heatmapWidth = Number.isInteger(opts.canvasWidth) && opts.canvasWidth >= 64 && opts.canvasWidth <= 1024
    ? opts.canvasWidth
    : 240;
  const heatmapHeight = Number.isInteger(opts.canvasHeight) && opts.canvasHeight >= 64 && opts.canvasHeight <= 1024
    ? opts.canvasHeight
    : 240;
  const fallbackGridSize = Number.isInteger(opts.heatmapSize) && opts.heatmapSize >= 3 && opts.heatmapSize <= 15
    ? opts.heatmapSize
    : 5;

  let activeTab = TAB_KEYS.includes(opts.initialTab) ? opts.initialTab : 'survey';
  let lastSnapshot = null;
  let lastFeedback = '';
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
    for (let i = 0; i < dynamicCleanups.length; i += 1) {
      dynamicCleanups[i]();
    }
    dynamicCleanups = [];
  }

  const root = makeEl(doc, 'div', 'parity-hf-panel');
  setData(root, 'parityFeature', 'harvester-factory');

  const tabBar = makeEl(doc, 'div', 'parity-hf-tabs');
  if (typeof tabBar.setAttribute === 'function') {
    tabBar.setAttribute('role', 'tablist');
  }

  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const key = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'parity-hf-tab', TAB_LABELS[key]);
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('type', 'button');
      btn.setAttribute('role', 'tab');
    }
    setData(btn, 'tab', key);
    addStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      syncTabVisibility();
    });
    tabButtons.set(key, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'section', `parity-hf-tabpanel parity-hf-${key}`);
    if (typeof panel.setAttribute === 'function') {
      panel.setAttribute('role', 'tabpanel');
    }
    setData(panel, 'panel', key);
    tabPanels.set(key, panel);
  }

  // --- Survey Heatmap panel ---
  const surveyPanel = tabPanels.get('survey');
  const surveyStatsEl = makeEl(doc, 'div', 'parity-hf-survey-stats', 'No survey data');
  setData(surveyStatsEl, 'role', 'survey-stats');
  const surveyResourcesEl = makeEl(doc, 'div', 'parity-hf-survey-resources');
  setData(surveyResourcesEl, 'role', 'survey-resources');

  const heatmapCanvas = makeEl(doc, 'canvas', 'parity-hf-heatmap-canvas');
  setData(heatmapCanvas, 'role', 'heatmap-canvas');
  heatmapCanvas.width = heatmapWidth;
  heatmapCanvas.height = heatmapHeight;
  if (typeof heatmapCanvas.setAttribute === 'function') {
    heatmapCanvas.setAttribute('width', String(heatmapWidth));
    heatmapCanvas.setAttribute('height', String(heatmapHeight));
  }

  const heatmapFallback = makeEl(doc, 'div', 'parity-hf-heatmap-fallback');
  setData(heatmapFallback, 'role', 'heatmap-fallback');
  if (heatmapFallback.style) {
    heatmapFallback.style.display = 'grid';
    heatmapFallback.style.gridTemplateColumns = `repeat(${fallbackGridSize}, 1fr)`;
  }

  const surveyPointsEl = makeEl(doc, 'div', 'parity-hf-survey-points');
  setData(surveyPointsEl, 'role', 'survey-points');

  surveyPanel.appendChild(surveyStatsEl);
  surveyPanel.appendChild(surveyResourcesEl);
  surveyPanel.appendChild(heatmapCanvas);
  surveyPanel.appendChild(heatmapFallback);
  surveyPanel.appendChild(surveyPointsEl);

  // --- Harvesters panel ---
  const harvesterPanel = tabPanels.get('harvesters');
  const harvesterListEl = makeEl(doc, 'div', 'parity-hf-harvester-list');
  setData(harvesterListEl, 'role', 'harvester-list');
  const harvesterDetailEl = makeEl(doc, 'div', 'parity-hf-harvester-detail');
  setData(harvesterDetailEl, 'role', 'harvester-detail');
  harvesterPanel.appendChild(harvesterListEl);
  harvesterPanel.appendChild(harvesterDetailEl);

  // --- Factories panel ---
  const factoryPanel = tabPanels.get('factories');
  const factoryListEl = makeEl(doc, 'div', 'parity-hf-factory-list');
  setData(factoryListEl, 'role', 'factory-list');
  const factoryDetailEl = makeEl(doc, 'div', 'parity-hf-factory-detail');
  setData(factoryDetailEl, 'role', 'factory-detail');
  const factoryFeedbackEl = makeEl(doc, 'div', 'parity-hf-factory-feedback', '');
  setData(factoryFeedbackEl, 'role', 'factory-feedback');
  factoryPanel.appendChild(factoryListEl);
  factoryPanel.appendChild(factoryDetailEl);
  factoryPanel.appendChild(factoryFeedbackEl);

  root.appendChild(tabBar);
  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    root.appendChild(tabPanels.get(TAB_KEYS[i]));
  }

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  function syncTabVisibility() {
    for (let i = 0; i < TAB_KEYS.length; i += 1) {
      const key = TAB_KEYS[i];
      const isSelected = key === activeTab;
      const btn = tabButtons.get(key);
      const panel = tabPanels.get(key);
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        }
        setData(btn, 'active', isSelected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !isSelected;
        setData(panel, 'active', isSelected ? 'true' : 'false');
      }
    }
  }

  function getSafeCanvas2d() {
    if (!heatmapCanvas || typeof heatmapCanvas.getContext !== 'function') return null;
    try {
      const ctx = heatmapCanvas.getContext('2d');
      return ctx && typeof ctx === 'object' ? ctx : null;
    } catch {
      return null;
    }
  }

  function drawCanvasHeatmap(ctx, points, peak) {
    const w = heatmapWidth;
    const h = heatmapHeight;
    if (typeof ctx.clearRect === 'function') {
      ctx.clearRect(0, 0, w, h);
    }
    if (typeof ctx.fillRect === 'function') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
    }
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      if (!isRecord(p)) continue;
      const nx = typeof p.nx === 'number' && Number.isFinite(p.nx) ? p.nx : 0;
      const ny = typeof p.ny === 'number' && Number.isFinite(p.ny) ? p.ny : 0;
      const px = ((nx + 1) / 2) * w;
      const py = ((ny + 1) / 2) * h;
      const radius = 6 + clampRatio(p.efficiency) * 14;
      ctx.fillStyle = efficiencyColor(p.efficiency);
      if (typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function' && typeof ctx.fill === 'function') {
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (typeof ctx.fillRect === 'function') {
        ctx.fillRect(Math.max(0, px - radius / 2), Math.max(0, py - radius / 2), radius, radius);
      }
    }
    if (isRecord(peak) && typeof ctx.strokeRect === 'function') {
      const nx = typeof peak.nx === 'number' && Number.isFinite(peak.nx) ? peak.nx : 0;
      const ny = typeof peak.ny === 'number' && Number.isFinite(peak.ny) ? peak.ny : 0;
      const px = ((nx + 1) / 2) * w;
      const py = ((ny + 1) / 2) * h;
      ctx.strokeStyle = '#f8fafc';
      ctx.strokeRect(px - 6, py - 6, 12, 12);
    }
  }

  function renderSurvey(snap) {
    clearNode(surveyResourcesEl);
    clearNode(heatmapFallback);
    clearNode(surveyPointsEl);

    const survey = isRecord(snap?.survey) ? snap.survey : {};
    const stats = isRecord(survey.stats) ? survey.stats : {};
    const points = Array.isArray(survey.points) ? survey.points.filter(isRecord) : [];
    const resources = Array.isArray(survey.resources) ? survey.resources.filter(isRecord) : [];

    if (!survey.hasSurvey) {
      surveyStatsEl.textContent = `Tool: ${survey.surveyType || survey.surveyToolId || '—'} | No survey data`;
    } else {
      const peakStr = isRecord(stats.peak)
        ? `${formatPct(stats.peak.efficiency)} at (${formatNum(stats.peak.x)}, ${formatNum(stats.peak.z)})`
        : '—';
      const avgStr = typeof stats.avgEfficiency === 'number' ? formatPct(stats.avgEfficiency) : '—';
      surveyStatsEl.textContent = `Points: ${stats.pointCount ?? points.length} (${stats.visibleCount ?? 0} visible) | Avg: ${avgStr} | Peak: ${peakStr} | Range: ${stats.displayRange ?? 0}`;
    }

    if (resources.length === 0) {
      surveyResourcesEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'No resources scanned'));
    } else {
      for (let i = 0; i < resources.length; i += 1) {
        const res = resources[i];
        const btn = makeEl(
          doc,
          'button',
          'parity-hf-resource-btn',
          `${res.resourceName}${res.parentClassName ? ` (${res.parentClassName})` : ''}`,
        );
        if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
        setData(btn, 'resourceId', res.resourceId);
        setData(btn, 'selected', res.resourceId === survey.selectedResourceId ? 'true' : 'false');
        addDynamic(btn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.selectResource !== 'function') return;
          runtime.selectResource(res.resourceId);
        });
        surveyResourcesEl.appendChild(btn);
      }
    }

    const ctx = getSafeCanvas2d();
    if (ctx) {
      heatmapCanvas.hidden = false;
      heatmapFallback.hidden = true;
      drawCanvasHeatmap(ctx, points, stats.peak ?? null);
    } else {
      heatmapCanvas.hidden = true;
      heatmapFallback.hidden = false;
      const total = fallbackGridSize * fallbackGridSize;
      const cells = new Array(total).fill(0);
      for (let i = 0; i < points.length; i += 1) {
        const p = points[i];
        const nx = typeof p.nx === 'number' && Number.isFinite(p.nx) ? p.nx : 0;
        const ny = typeof p.ny === 'number' && Number.isFinite(p.ny) ? p.ny : 0;
        const col = Math.max(0, Math.min(fallbackGridSize - 1, Math.floor(((nx + 1) / 2) * fallbackGridSize)));
        const row = Math.max(0, Math.min(fallbackGridSize - 1, Math.floor(((ny + 1) / 2) * fallbackGridSize)));
        const idx = row * fallbackGridSize + col;
        if (p.efficiency > cells[idx]) cells[idx] = p.efficiency;
      }
      for (let i = 0; i < total; i += 1) {
        const eff = cells[i];
        const cell = makeEl(doc, 'div', 'parity-hf-heatmap-cell', eff > 0 ? `${Math.round(eff * 100)}%` : '·');
        setData(cell, 'role', 'heatmap-cell');
        setData(cell, 'efficiency', eff.toFixed(3));
        if (cell.style) cell.style.backgroundColor = efficiencyColor(eff);
        heatmapFallback.appendChild(cell);
      }
    }

    if (points.length === 0) {
      surveyPointsEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'No survey points'));
    } else {
      const sorted = [...points].sort((a, b) => (Number.isFinite(b.efficiency) ? b.efficiency : 0) - (Number.isFinite(a.efficiency) ? a.efficiency : 0));
      const shown = Math.min(sorted.length, 16);
      for (let i = 0; i < shown; i += 1) {
        const p = sorted[i];
        const row = makeEl(
          doc,
          'div',
          'parity-hf-point-row',
          `(${formatNum(p.x)}, ${formatNum(p.z)}) — ${formatPct(p.efficiency)}${p.aboveThreshold ? '' : ' [low]'}`,
        );
        surveyPointsEl.appendChild(row);
      }
    }
  }

  function renderHarvesters(snap) {
    clearNode(harvesterListEl);
    clearNode(harvesterDetailEl);

    const harvState = isRecord(snap?.harvesters) ? snap.harvesters : {};
    const list = Array.isArray(harvState.list) ? harvState.list.filter(isRecord) : [];
    const selected = isRecord(harvState.selected) ? harvState.selected : null;

    if (list.length === 0) {
      harvesterListEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'No harvesters'));
      harvesterDetailEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'Select a harvester'));
      return;
    }

    for (let i = 0; i < list.length; i += 1) {
      const h = list[i];
      const btn = makeEl(
        doc,
        'button',
        'parity-hf-harvester-btn',
        `${h.name} [${h.active ? 'Active' : 'Inactive'}]`,
      );
      if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
      setData(btn, 'harvesterId', h.id);
      setData(btn, 'selected', selected && h.id === selected.id ? 'true' : 'false');
      addDynamic(btn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.selectHarvester !== 'function') return;
        runtime.selectHarvester(h.id);
      });
      harvesterListEl.appendChild(btn);
    }

    if (!selected) {
      harvesterDetailEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'Select a harvester'));
      return;
    }

    const title = makeEl(
      doc,
      'div',
      'parity-hf-detail-title',
      `${selected.name} (${selected.id}) — ${selected.active ? 'Active' : 'Inactive'}`,
    );
    setData(title, 'role', 'harvester-title');
    harvesterDetailEl.appendChild(title);

    const meta = makeEl(
      doc,
      'div',
      'parity-hf-harvester-meta',
      `Resource: ${selected.resourceName || selected.resourceId || 'None'} | Rate: ${formatNum(selected.extractionRate)} / hr${selected.activationBlocker ? ` | Blocker: ${selected.activationBlocker}` : ''}`,
    );
    harvesterDetailEl.appendChild(meta);

    harvesterDetailEl.appendChild(
      makeGaugeBar(doc, 'Power', selected.power, selected.powerMax, selected.powerRatio, 'power-bar'),
    );
    harvesterDetailEl.appendChild(
      makeGaugeBar(doc, 'Maintenance', selected.maintenance, selected.maintenanceMax, selected.maintenanceRatio, 'maintenance-bar'),
    );
    harvesterDetailEl.appendChild(
      makeGaugeBar(doc, 'Hopper', selected.hopperCurrent, selected.hopperMax, selected.hopperRatio, 'hopper-bar'),
    );
    harvesterDetailEl.appendChild(
      makeGaugeBar(doc, 'Condition', selected.condition, selected.maxCondition, selected.conditionRatio, 'condition-bar'),
    );

    const toggleBtn = makeEl(
      doc,
      'button',
      'parity-hf-toggle-btn',
      selected.active ? 'Deactivate' : 'Activate',
    );
    if (typeof toggleBtn.setAttribute === 'function') toggleBtn.setAttribute('type', 'button');
    setData(toggleBtn, 'role', 'harvester-toggle');
    setData(toggleBtn, 'harvesterId', selected.id);
    addDynamic(toggleBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.setHarvesterActive !== 'function') return;
      const res = runtime.setHarvesterActive(selected.id, !selected.active);
      if (res && res.ok && res.packet && onSendPacket) {
        onSendPacket(res.packet);
      }
    });
    harvesterDetailEl.appendChild(toggleBtn);

    const hResources = Array.isArray(selected.resources) ? selected.resources.filter(isRecord) : [];
    if (hResources.length > 0) {
      const resWrap = makeEl(doc, 'div', 'parity-hf-harvester-resources');
      for (let i = 0; i < hResources.length; i += 1) {
        const r = hResources[i];
        resWrap.appendChild(
          makeEl(doc, 'div', 'parity-hf-harvester-resource', `${r.name} (${r.parentName}): ${r.efficiency}%`),
        );
      }
      harvesterDetailEl.appendChild(resWrap);
    }
  }

  function renderFactories(snap) {
    clearNode(factoryListEl);
    clearNode(factoryDetailEl);
    factoryFeedbackEl.textContent = lastFeedback;

    const facState = isRecord(snap?.factories) ? snap.factories : {};
    const list = Array.isArray(facState.list) ? facState.list.filter(isRecord) : [];
    const selected = isRecord(facState.selected) ? facState.selected : null;

    if (list.length === 0) {
      factoryListEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'No factories'));
      factoryDetailEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'Select a factory'));
      return;
    }

    for (let i = 0; i < list.length; i += 1) {
      const f = list[i];
      const btn = makeEl(
        doc,
        'button',
        'parity-hf-factory-btn',
        `${f.name} (Crates: ${f.outputCrateCount}, Queue: ${f.runQueue})`,
      );
      if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
      setData(btn, 'factoryId', f.id);
      setData(btn, 'selected', selected && f.id === selected.id ? 'true' : 'false');
      addDynamic(btn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.selectFactory !== 'function') return;
        lastFeedback = '';
        runtime.selectFactory(f.id);
      });
      factoryListEl.appendChild(btn);
    }

    if (!selected) {
      factoryDetailEl.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'Select a factory'));
      return;
    }

    const title = makeEl(
      doc,
      'div',
      'parity-hf-detail-title',
      `${selected.name} (${selected.id}) — ${selected.active ? 'Running' : 'Idle'} | Queue: ${selected.runQueue}`,
    );
    setData(title, 'role', 'factory-title');
    factoryDetailEl.appendChild(title);

    factoryDetailEl.appendChild(
      makeGaugeBar(doc, 'Condition', selected.condition, selected.maxCondition, selected.conditionRatio, 'factory-condition-bar'),
    );
    factoryDetailEl.appendChild(
      makeGaugeBar(doc, 'Output Crates', selected.outputCrateCount, selected.maxOutputCrates, selected.outputCrateRatio, 'output-crates-bar'),
    );

    const schemWrap = makeEl(doc, 'div', 'parity-hf-schematics');
    setData(schemWrap, 'role', 'factory-schematics');
    const schematics = Array.isArray(selected.schematics) ? selected.schematics.filter(isRecord) : [];
    if (schematics.length === 0) {
      schemWrap.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'No schematics loaded'));
    } else {
      for (let i = 0; i < schematics.length; i += 1) {
        const s = schematics[i];
        const sBtn = makeEl(
          doc,
          'button',
          'parity-hf-schematic-btn',
          `${s.name} (x${s.outputPerRun})`,
        );
        if (typeof sBtn.setAttribute === 'function') sBtn.setAttribute('type', 'button');
        setData(sBtn, 'schematicId', s.schematicId);
        setData(sBtn, 'selected', s.schematicId === selected.activeSchematicId ? 'true' : 'false');
        addDynamic(sBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.setSchematic !== 'function') return;
          const res = runtime.setSchematic(selected.id, s.schematicId);
          lastFeedback = res && res.ok ? `Selected schematic: ${s.name}` : `Schematic error: ${res?.code ?? 'failed'}`;
          factoryFeedbackEl.textContent = lastFeedback;
        });
        schemWrap.appendChild(sBtn);
      }
    }
    factoryDetailEl.appendChild(schemWrap);

    const ingWrap = makeEl(doc, 'div', 'parity-hf-ingredients');
    setData(ingWrap, 'role', 'factory-ingredients');
    const ingStatus = Array.isArray(selected.ingredientStatus) ? selected.ingredientStatus.filter(isRecord) : [];
    if (ingStatus.length === 0) {
      ingWrap.appendChild(makeEl(doc, 'div', 'parity-hf-empty', 'No schematic ingredients'));
    } else {
      for (let i = 0; i < ingStatus.length; i += 1) {
        const ing = ingStatus[i];
        const row = makeEl(
          doc,
          'div',
          'parity-hf-ingredient-row',
          `${ing.name}: ${formatNum(ing.available)} / ${formatNum(ing.required)}${ing.sufficient ? '' : ' [short]'}`,
        );
        ingWrap.appendChild(row);
      }
    }
    factoryDetailEl.appendChild(ingWrap);

    const controls = makeEl(doc, 'div', 'parity-hf-run-controls');
    const qtyInput = makeEl(doc, 'input', 'parity-hf-run-input');
    qtyInput.value = '1';
    if (typeof qtyInput.setAttribute === 'function') {
      qtyInput.setAttribute('type', 'number');
      qtyInput.setAttribute('min', '1');
      qtyInput.setAttribute('aria-label', `Run quantity for ${selected.name}`);
    }
    setData(qtyInput, 'role', 'run-qty-input');

    const queueBtn = makeEl(doc, 'button', 'parity-hf-queue-btn', 'Queue Run');
    if (typeof queueBtn.setAttribute === 'function') queueBtn.setAttribute('type', 'button');
    setData(queueBtn, 'role', 'queue-run-button');
    setData(queueBtn, 'factoryId', selected.id);
    addDynamic(queueBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.queueRun !== 'function') return;
      const raw = Number.parseInt(String(qtyInput.value ?? ''), 10);
      const qty = Number.isInteger(raw) ? raw : NaN;
      const res = runtime.queueRun(selected.id, qty);
      lastFeedback = res && res.ok
        ? `Queued ${res.qty} run(s). Total queue: ${res.runQueue}`
        : `Queue error: ${res?.code ?? 'failed'}`;
      factoryFeedbackEl.textContent = lastFeedback;
    });

    controls.appendChild(qtyInput);
    controls.appendChild(queueBtn);
    factoryDetailEl.appendChild(controls);
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    if (!isRecord(snap)) return;
    lastSnapshot = snap;
    clearDynamicListeners();
    syncTabVisibility();
    renderSurvey(snap);
    renderHarvesters(snap);
    renderFactories(snap);
  }

  let unsubscribe = null;
  if (opts.autoSubscribe !== false && runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  syncTabVisibility();
  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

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
      unsubscribe = null;
    }
    lastSnapshot = null;
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
