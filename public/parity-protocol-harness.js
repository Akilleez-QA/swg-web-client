// Pure-DOM Live Protocol Simulator, Archive Codecs & TANO/SCLT Inspector panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero imports,
// zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'scenarios', label: 'Scenarios' }),
  Object.freeze({ id: 'trace', label: 'Packet Trace' }),
  Object.freeze({ id: 'objects', label: 'Objects (TANO/SCLT)' }),
  Object.freeze({ id: 'archive', label: 'Archive/IFF' }),
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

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

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatCompactValue(value) {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value.length > 80 ? `${value.slice(0, 77)}...` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (typeof value === 'object') {
    if (typeof value.table === 'string' && typeof value.key === 'string') {
      return `${value.table}:${value.key}`;
    }
    if (Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z)) {
      return `(${value.x.toFixed(1)}, ${value.y.toFixed(1)}, ${value.z.toFixed(1)})`;
    }
    if (Array.isArray(value.values)) {
      return `vec[${value.values.length}] rev=${value.revision ?? 0}`;
    }
    const keys = Object.keys(value);
    return `{${keys.slice(0, 4).join(', ')}${keys.length > 4 ? ', ...' : ''}}`;
  }
  return String(value);
}

export function mountProtocolHarnessPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountProtocolHarnessPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountProtocolHarnessPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountProtocolHarnessPanel requires a runtime instance');
  }

  const rootBindings = [];
  let dynamicBindings = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'scenarios';
  let selectedScenario = '';
  let lastSnapshot = null;
  let objectTagFilter = 'all';

  function bind(node, event, handler, bucket = rootBindings) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearBindings(bucket) {
    for (const { node, event, handler } of bucket) {
      if (node && typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  const el = makeEl(doc, 'section', 'parity-protocol-harness-panel');
  setData(el, 'parityFeature', 'protocol-harness');
  setAttr(el, 'data-parity-feature', 'protocol-harness');

  // Header & controls bar
  const header = makeEl(doc, 'header', 'pph-header');
  const title = makeEl(doc, 'h2', 'pph-title', options.title || 'Protocol Harness');
  const sceneBadge = makeEl(doc, 'span', 'pph-scene-badge', 'Scene: none');
  setData(sceneBadge, 'role', 'scene-badge');
  setAttr(sceneBadge, 'data-role', 'scene-badge');
  header.appendChild(title);
  header.appendChild(sceneBadge);
  el.appendChild(header);

  const toolbar = makeEl(doc, 'div', 'pph-toolbar');
  const scenarioSelect = makeEl(doc, 'select', 'pph-scenario-select');
  setData(scenarioSelect, 'role', 'scenario-select');
  setAttr(scenarioSelect, 'data-role', 'scenario-select');
  setAttr(scenarioSelect, 'aria-label', 'Select protocol scenario');

  const runBtn = makeEl(doc, 'button', 'pph-btn pph-run-btn', 'Run');
  runBtn.type = 'button';
  setData(runBtn, 'role', 'run-btn');
  setAttr(runBtn, 'data-role', 'run-btn');

  const stepBtn = makeEl(doc, 'button', 'pph-btn pph-step-btn', 'Step');
  stepBtn.type = 'button';
  setData(stepBtn, 'role', 'step-btn');
  setAttr(stepBtn, 'data-role', 'step-btn');

  const clearBtn = makeEl(doc, 'button', 'pph-btn pph-clear-btn', 'Clear');
  clearBtn.type = 'button';
  setData(clearBtn, 'role', 'clear-btn');
  setAttr(clearBtn, 'data-role', 'clear-btn');

  toolbar.appendChild(scenarioSelect);
  toolbar.appendChild(runBtn);
  toolbar.appendChild(stepBtn);
  toolbar.appendChild(clearBtn);
  el.appendChild(toolbar);

  // Summary strip
  const summaryBar = makeEl(doc, 'div', 'pph-summary');
  setData(summaryBar, 'role', 'summary-bar');
  setAttr(summaryBar, 'data-role', 'summary-bar');
  const summaryPackets = makeEl(doc, 'span', 'pph-stat', 'Packets: 0/0');
  const summaryTano = makeEl(doc, 'span', 'pph-stat', 'TANO: 0');
  const summarySclt = makeEl(doc, 'span', 'pph-stat', 'SCLT: 0');
  const summaryStatus = makeEl(doc, 'span', 'pph-stat pph-status', 'Ready');
  setData(summaryStatus, 'role', 'status-text');
  setAttr(summaryStatus, 'data-role', 'status-text');
  summaryBar.appendChild(summaryPackets);
  summaryBar.appendChild(summaryTano);
  summaryBar.appendChild(summarySclt);
  summaryBar.appendChild(summaryStatus);
  el.appendChild(summaryBar);

  // Tab strip
  const tabStrip = makeEl(doc, 'div', 'pph-tab-strip');
  setAttr(tabStrip, 'role', 'tablist');
  const tabButtons = new Map();

  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = makeEl(doc, 'button', 'pph-tab', def.label);
    btn.type = 'button';
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', def.id);
    setAttr(btn, 'data-tab', def.id);
    setAttr(btn, 'aria-selected', def.id === activeTab ? 'true' : 'false');
    setAttr(btn, 'tabindex', def.id === activeTab ? '0' : '-1');
    tabButtons.set(def.id, btn);
    tabStrip.appendChild(btn);

    bind(btn, 'click', () => {
      if (destroyed) return;
      selectTab(def.id);
    });
    bind(btn, 'keydown', (ev) => {
      if (destroyed) return;
      let targetDef = null;
      if (ev.key === 'ArrowRight') {
        targetDef = TAB_DEFS[(i + 1) % TAB_DEFS.length];
      } else if (ev.key === 'ArrowLeft') {
        targetDef = TAB_DEFS[(i - 1 + TAB_DEFS.length) % TAB_DEFS.length];
      } else if (ev.key === 'Home') {
        targetDef = TAB_DEFS[0];
      } else if (ev.key === 'End') {
        targetDef = TAB_DEFS[TAB_DEFS.length - 1];
      }
      if (!targetDef) return;
      if (typeof ev.preventDefault === 'function') ev.preventDefault();
      selectTab(targetDef.id);
      const targetBtn = tabButtons.get(targetDef.id);
      if (targetBtn && typeof targetBtn.focus === 'function') {
        targetBtn.focus();
      }
    });
  }
  el.appendChild(tabStrip);

  // Tab panels
  const panelContainer = makeEl(doc, 'div', 'pph-panels');
  const tabPanels = new Map();
  for (const def of TAB_DEFS) {
    const panel = makeEl(doc, 'div', `pph-panel pph-panel-${def.id}`);
    setAttr(panel, 'role', 'tabpanel');
    setData(panel, 'panel', def.id);
    setAttr(panel, 'data-panel', def.id);
    panel.hidden = def.id !== activeTab;
    tabPanels.set(def.id, panel);
    panelContainer.appendChild(panel);
  }
  el.appendChild(panelContainer);

  function syncTabState() {
    for (const def of TAB_DEFS) {
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      const isSelected = def.id === activeTab;
      if (btn) {
        btn.className = isSelected ? 'pph-tab pph-tab-active' : 'pph-tab';
        setAttr(btn, 'aria-selected', isSelected ? 'true' : 'false');
        setAttr(btn, 'tabindex', isSelected ? '0' : '-1');
      }
      if (panel) {
        panel.hidden = !isSelected;
      }
    }
  }

  function selectTab(tabId) {
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    syncTabState();
  }

  function renderScenarioSelect(scenarios) {
    const safeScenarios = Array.isArray(scenarios) ? scenarios.filter(isRecord) : [];
    const names = safeScenarios.map((s) => s.name);
    if (!selectedScenario || !names.includes(selectedScenario)) {
      selectedScenario = names[0] || '';
    }
    clearChildren(scenarioSelect);
    for (const sc of safeScenarios) {
      const opt = makeEl(doc, 'option', '', `${sc.name} (${sc.packetCount})`);
      opt.value = sc.name;
      if (sc.name === selectedScenario) opt.selected = true;
      scenarioSelect.appendChild(opt);
    }
    scenarioSelect.value = selectedScenario;
  }

  function renderScenariosTab(snapshot) {
    const panel = tabPanels.get('scenarios');
    clearChildren(panel);
    const scenarios = Array.isArray(snapshot?.scenarios) ? snapshot.scenarios.filter(isRecord) : [];
    const list = makeEl(doc, 'ul', 'pph-scenario-list');

    for (const sc of scenarios) {
      const item = makeEl(doc, 'li', sc.name === snapshot?.activeScenario ? 'pph-scenario-item pph-active' : 'pph-scenario-item');
      const head = makeEl(doc, 'div', 'pph-scenario-head');
      const nameEl = makeEl(doc, 'strong', 'pph-scenario-name', sc.name);
      const metaEl = makeEl(doc, 'span', 'pph-scenario-meta', `${sc.packetCount} pkts`);
      const itemRunBtn = makeEl(doc, 'button', 'pph-btn pph-item-run-btn', 'Run');
      itemRunBtn.type = 'button';
      setData(itemRunBtn, 'scenario', sc.name);
      setAttr(itemRunBtn, 'data-scenario', sc.name);
      bind(itemRunBtn, 'click', () => {
        if (destroyed || typeof runtime.runScenario !== 'function') return;
        selectedScenario = sc.name;
        scenarioSelect.value = sc.name;
        runtime.runScenario(sc.name);
      }, dynamicBindings);

      head.appendChild(nameEl);
      head.appendChild(metaEl);
      head.appendChild(itemRunBtn);
      item.appendChild(head);

      const descEl = makeEl(doc, 'p', 'pph-scenario-desc', sc.description || '');
      item.appendChild(descEl);

      if (Array.isArray(sc.objectTags) && sc.objectTags.length > 0) {
        const tagsEl = makeEl(doc, 'span', 'pph-scenario-tags', `Tags: ${sc.objectTags.join(', ')}`);
        item.appendChild(tagsEl);
      }
      list.appendChild(item);
    }

    if (scenarios.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'pph-empty', 'No scenarios available.'));
    }
    panel.appendChild(list);

    if (isRecord(snapshot?.lastRoundTrip)) {
      const rt = snapshot.lastRoundTrip;
      const rtBox = makeEl(doc, 'div', 'pph-roundtrip-box');
      rtBox.textContent = `Last round-trip (${rt.name}): ${rt.decoded}/${rt.total} decoded, ${rt.failed} failed`;
      panel.appendChild(rtBox);
    }
  }

  function renderTraceTab(snapshot) {
    const panel = tabPanels.get('trace');
    clearChildren(panel);
    const history = Array.isArray(snapshot?.history) ? snapshot.history.filter(isRecord) : [];
    if (history.length === 0) {
      panel.appendChild(makeEl(doc, 'div', 'pph-empty', 'No packets traced yet. Run or Step a scenario.'));
      return;
    }

    const list = makeEl(doc, 'ul', 'pph-trace-list');
    for (const entry of history) {
      const row = makeEl(doc, 'li', entry.ok ? 'pph-trace-row pph-ok' : 'pph-trace-row pph-fail');
      setData(row, 'seq', String(entry.seq ?? 0));
      const line = `#${entry.seq} [${entry.kind || 'wire'}] ${entry.name || 'unknown'} (${entry.opcodeHex || 'n/a'}) ${entry.byteLength ?? 0}B | ${entry.owner || 'none'} | ${entry.ok ? 'OK' : 'ERR'} | ${entry.summary || ''}`;
      row.textContent = line;
      if (entry.hexPreview) {
        const hexEl = makeEl(doc, 'div', 'pph-hex-preview', entry.hexPreview);
        row.appendChild(hexEl);
      }
      list.appendChild(row);
    }
    panel.appendChild(list);
  }

  function renderObjectsTab(snapshot) {
    const panel = tabPanels.get('objects');
    clearChildren(panel);

    const filterRow = makeEl(doc, 'div', 'pph-filter-row');
    for (const tag of ['all', 'TANO', 'SCLT']) {
      const fBtn = makeEl(doc, 'button', objectTagFilter === tag ? 'pph-btn pph-filter-active' : 'pph-btn', tag === 'all' ? 'All Objects' : tag);
      fBtn.type = 'button';
      setData(fBtn, 'tagFilter', tag);
      setAttr(fBtn, 'data-tag-filter', tag);
      bind(fBtn, 'click', () => {
        if (destroyed) return;
        objectTagFilter = tag;
        if (lastSnapshot) renderObjectsTab(lastSnapshot);
      }, dynamicBindings);
      filterRow.appendChild(fBtn);
    }
    panel.appendChild(filterRow);

    const allObjects = Array.isArray(snapshot?.objects) ? snapshot.objects.filter(isRecord) : [];
    const filtered = objectTagFilter === 'all'
      ? allObjects
      : allObjects.filter((o) => o.tagName === objectTagFilter);

    if (filtered.length === 0) {
      panel.appendChild(makeEl(doc, 'div', 'pph-empty', `No ${objectTagFilter === 'all' ? '' : `${objectTagFilter} `}objects tracked.`));
      return;
    }

    const list = makeEl(doc, 'ul', 'pph-object-list');
    for (const obj of filtered) {
      const card = makeEl(doc, 'li', obj.destroyed ? 'pph-object-card pph-destroyed' : 'pph-object-card');
      setData(card, 'objectId', String(obj.id));
      const head = makeEl(doc, 'div', 'pph-object-head');
      const badge = makeEl(doc, 'span', 'pph-tag-badge', `${obj.tagName || obj.wireTag || 'OBJ'}`);
      const idSpan = makeEl(doc, 'strong', 'pph-object-id', `#${obj.id}`);
      const statusSpan = makeEl(
        doc,
        'span',
        'pph-object-status',
        obj.destroyed ? 'destroyed' : `gaps:${Array.isArray(obj.gaps) ? obj.gaps.length : 0}`,
      );
      head.appendChild(badge);
      head.appendChild(idSpan);
      head.appendChild(statusSpan);
      card.appendChild(head);

      const fieldList = makeEl(doc, 'ul', 'pph-field-list');
      const fields = isRecord(obj.fields) ? Object.entries(obj.fields) : [];
      for (const [key, val] of fields.slice(0, 12)) {
        const li = makeEl(doc, 'li', 'pph-field-row', `${key}: ${formatCompactValue(val)}`);
        fieldList.appendChild(li);
      }
      card.appendChild(fieldList);
      list.appendChild(card);
    }
    panel.appendChild(list);
  }

  function renderArchiveTab(snapshot) {
    const panel = tabPanels.get('archive');
    clearChildren(panel);

    const archiveHist = Array.isArray(snapshot?.archiveHistory) ? snapshot.archiveHistory.filter(isRecord) : [];
    const iffHist = Array.isArray(snapshot?.iffHistory) ? snapshot.iffHistory.filter(isRecord) : [];
    const stfHist = Array.isArray(snapshot?.stfHistory) ? snapshot.stfHistory.filter(isRecord) : [];

    const archSection = makeEl(doc, 'section', 'pph-sub-section');
    archSection.appendChild(makeEl(doc, 'h3', 'pph-sub-title', `Archive Round-Trips (${archiveHist.length})`));
    if (archiveHist.length === 0) {
      archSection.appendChild(makeEl(doc, 'div', 'pph-empty', 'No archive round-trips recorded.'));
    } else {
      const list = makeEl(doc, 'ul', 'pph-archive-list');
      for (const rec of archiveHist) {
        const li = makeEl(
          doc,
          'li',
          rec.ok ? 'pph-archive-row pph-ok' : 'pph-archive-row pph-fail',
          `${rec.ok ? 'PASS' : 'FAIL'} | ${rec.byteLength ?? 0}B | ${Array.isArray(rec.fields) ? rec.fields.length : 0} fields | ${rec.hex || ''}`,
        );
        list.appendChild(li);
      }
      archSection.appendChild(list);
    }
    panel.appendChild(archSection);

    const iffSection = makeEl(doc, 'section', 'pph-sub-section');
    iffSection.appendChild(makeEl(doc, 'h3', 'pph-sub-title', `IFF Validations (${iffHist.length})`));
    if (iffHist.length === 0) {
      iffSection.appendChild(makeEl(doc, 'div', 'pph-empty', 'No IFF inspections recorded.'));
    } else {
      const list = makeEl(doc, 'ul', 'pph-iff-list');
      for (const rec of iffHist) {
        const validation = isRecord(rec.validation) ? rec.validation : null;
        const chunks = validation?.chunkCount ?? 0;
        const form = validation?.formType ?? rec.formType ?? 'n/a';
        const li = makeEl(
          doc,
          'li',
          rec.ok ? 'pph-iff-row pph-ok' : 'pph-iff-row pph-fail',
          `${rec.ok ? 'VALID' : 'INVALID'} | FORM ${form} | ${chunks} chunks | ${rec.byteLength ?? 0}B`,
        );
        list.appendChild(li);
      }
      iffSection.appendChild(list);
    }
    panel.appendChild(iffSection);

    const stfSection = makeEl(doc, 'section', 'pph-sub-section');
    stfSection.appendChild(makeEl(doc, 'h3', 'pph-sub-title', `STF Tables (${stfHist.length})`));
    if (stfHist.length === 0) {
      stfSection.appendChild(makeEl(doc, 'div', 'pph-empty', 'No STF tables decoded.'));
    } else {
      const list = makeEl(doc, 'ul', 'pph-stf-list');
      for (const rec of stfHist) {
        const li = makeEl(
          doc,
          'li',
          rec.ok ? 'pph-stf-row pph-ok' : 'pph-stf-row pph-fail',
          `${rec.ok ? 'OK' : 'ERR'} | v${rec.version ?? '?'} | ${rec.count ?? 0} entries | ${rec.preview || rec.error || ''}`,
        );
        list.appendChild(li);
      }
      stfSection.appendChild(list);
    }
    panel.appendChild(stfSection);
  }

  function update(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    lastSnapshot = snapshot;
    clearBindings(dynamicBindings);

    sceneBadge.textContent = snapshot.activeScene ? `Scene: ${snapshot.activeScene}` : 'Scene: none';
    const stats = isRecord(snapshot.stats) ? snapshot.stats : {};
    summaryPackets.textContent = `Packets: ${stats.decodedPackets ?? 0}/${stats.totalPackets ?? 0}`;
    summaryTano.textContent = `TANO: ${snapshot.tanoCount ?? 0}`;
    summarySclt.textContent = `SCLT: ${snapshot.scltCount ?? 0}`;
    if (snapshot.lastError) {
      summaryStatus.textContent = `Error: ${snapshot.lastError}`;
    } else if (snapshot.activeScenario) {
      summaryStatus.textContent = `${snapshot.activeScenario} (${snapshot.stepCursor ?? 0}/${snapshot.totalScenarioPackets ?? 0})`;
    } else {
      summaryStatus.textContent = 'Ready';
    }

    renderScenarioSelect(Array.isArray(snapshot.scenarios) ? snapshot.scenarios : []);
    renderScenariosTab(snapshot);
    renderTraceTab(snapshot);
    renderObjectsTab(snapshot);
    renderArchiveTab(snapshot);
    syncTabState();
  }

  bind(scenarioSelect, 'change', () => {
    if (destroyed) return;
    selectedScenario = scenarioSelect.value;
  });

  bind(runBtn, 'click', () => {
    if (destroyed || typeof runtime.runScenario !== 'function') return;
    const target = selectedScenario || scenarioSelect.value;
    if (target) runtime.runScenario(target);
  });

  bind(stepBtn, 'click', () => {
    if (destroyed || typeof runtime.stepNext !== 'function') return;
    runtime.stepNext();
  });

  bind(clearBtn, 'click', () => {
    if (destroyed || typeof runtime.clearHistory !== 'function') return;
    runtime.clearHistory();
  });

  let unsubscribe = null;
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  container.appendChild(el);
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearBindings(dynamicBindings);
    clearBindings(rootBindings);
    clearChildren(el);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
    lastSnapshot = null;
  }

  return Object.freeze({ el, update, destroy });
}
