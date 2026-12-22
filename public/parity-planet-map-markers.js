// Pure-DOM Planetary Map Markers, Category Filters & Nearest-Service Finder panel.
// Zero external dependencies; zero unsafe HTML sinks; strictly uses safe DOM APIs and textContent.

const TABS = Object.freeze([
  Object.freeze({ id: 'map-markers', label: 'Map Markers' }),
  Object.freeze({ id: 'nearest-services', label: 'Nearest Services' }),
  Object.freeze({ id: 'add-import', label: 'Add / Import' }),
]);

const DEFAULT_CATEGORIES = Object.freeze([
  'starport',
  'shuttleport',
  'cloning',
  'bank',
  'bazaar',
  'cantina',
  'hospital',
  'garage',
  'mission_terminal',
  'poi',
  'city',
  'custom',
]);

function clearChildren(node) {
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
  if (!node) return;
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatNum(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  if (decimals > 0) return value.toFixed(decimals);
  return String(Math.round(value));
}

function formatCategoryLabel(category) {
  return String(category ?? '')
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function syncSelectOptions(doc, selectEl, items, selectedValue) {
  clearChildren(selectEl);
  let matched = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const opt = makeEl(doc, 'option', '', item.label);
    opt.setAttribute('value', item.value);
    opt.value = item.value;
    if (selectedValue !== undefined && item.value === selectedValue) {
      opt.selected = true;
      matched = true;
    }
    selectEl.appendChild(opt);
  }
  if (matched) selectEl.value = selectedValue;
}

export function mountPlanetMapMarkersPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountPlanetMapMarkersPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const bindings = [];
  const dynamicBindings = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = TABS[0].id;
  let lastExportText = '';
  let nearestCategory = '';
  let nearestLimit = 10;

  function on(target, eventName, handler, bucket = bindings) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBindings(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { target, eventName, handler } = bucket[i];
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    bucket.length = 0;
  }

  const el = makeEl(doc, 'section', 'parity-planet-map-markers');
  setData(el, 'parityFeature', 'planet-map-markers');
  el.setAttribute('data-parity-feature', 'planet-map-markers');

  // --- Header ---
  const header = makeEl(doc, 'header', 'ppmm-header');
  const titleEl = makeEl(doc, 'h2', 'ppmm-title', options.title ?? 'Planetary Map Markers');
  const statusBadge = makeEl(doc, 'span', 'ppmm-status-badge', 'Planet: tatooine | 0 markers');
  statusBadge.setAttribute('data-role', 'status-badge');
  setData(statusBadge, 'role', 'status-badge');
  header.appendChild(titleEl);
  header.appendChild(statusBadge);
  el.appendChild(header);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'ppmm-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    if (destroyed || !tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const [id, btn] of tabButtons.entries()) {
      const isActive = id === tabId;
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      setData(btn, 'active', isActive ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels.entries()) {
      const isActive = id === tabId;
      panel.hidden = !isActive;
      panel.setAttribute('data-active', isActive ? 'true' : 'false');
      setData(panel, 'active', isActive ? 'true' : 'false');
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'ppmm-tab-btn', tab.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab', tab.id);
    setData(btn, 'tab', tab.id);
    on(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // --- Feedback Bar ---
  const feedbackEl = makeEl(doc, 'div', 'ppmm-feedback', '');
  feedbackEl.setAttribute('data-role', 'feedback');
  setData(feedbackEl, 'role', 'feedback');
  el.appendChild(feedbackEl);

  function setFeedback(text, tone = 'info') {
    feedbackEl.textContent = String(text ?? '');
    feedbackEl.setAttribute('data-tone', tone);
    setData(feedbackEl, 'tone', tone);
  }

  // --- Tab 1: Map Markers ---
  const markersPanel = makeEl(doc, 'div', 'ppmm-panel');
  markersPanel.setAttribute('data-panel', 'map-markers');
  setData(markersPanel, 'panel', 'map-markers');

  const filterBar = makeEl(doc, 'div', 'ppmm-filter-bar');
  const planetLabel = makeEl(doc, 'label', 'ppmm-label', 'Planet');
  const planetSelect = makeEl(doc, 'select', 'ppmm-select');
  planetSelect.setAttribute('data-role', 'planet-select');
  setData(planetSelect, 'role', 'planet-select');
  planetLabel.appendChild(planetSelect);

  const searchLabel = makeEl(doc, 'label', 'ppmm-label', 'Search');
  const searchInput = makeEl(doc, 'input', 'ppmm-input');
  searchInput.type = 'text';
  searchInput.setAttribute('type', 'text');
  searchInput.setAttribute('data-role', 'search-input');
  searchInput.setAttribute('placeholder', 'Filter label, city, notes...');
  setData(searchInput, 'role', 'search-input');
  searchLabel.appendChild(searchInput);

  const exportBtn = makeEl(doc, 'button', 'ppmm-btn', 'Export Waypoints');
  exportBtn.setAttribute('type', 'button');
  exportBtn.setAttribute('data-action', 'export-waypoints');
  setData(exportBtn, 'action', 'export-waypoints');

  filterBar.appendChild(planetLabel);
  filterBar.appendChild(searchLabel);
  filterBar.appendChild(exportBtn);
  markersPanel.appendChild(filterBar);

  const categoryBar = makeEl(doc, 'div', 'ppmm-category-bar');
  categoryBar.setAttribute('data-role', 'category-bar');
  setData(categoryBar, 'role', 'category-bar');
  const categoryButtons = new Map();
  for (const cat of DEFAULT_CATEGORIES) {
    const btn = makeEl(doc, 'button', 'ppmm-cat-btn', formatCategoryLabel(cat));
    btn.setAttribute('type', 'button');
    btn.setAttribute('data-role', 'category-toggle');
    btn.setAttribute('data-category', cat);
    setData(btn, 'category', cat);
    on(btn, 'click', () => {
      if (destroyed || typeof runtime?.toggleCategory !== 'function') return;
      const res = runtime.toggleCategory(cat);
      if (res?.ok) {
        setFeedback(`${formatCategoryLabel(cat)}: ${res.enabled ? 'shown' : 'hidden'}`, 'info');
      }
      render(runtime.getSnapshot?.());
    });
    categoryButtons.set(cat, btn);
    categoryBar.appendChild(btn);
  }
  markersPanel.appendChild(categoryBar);

  const markersList = makeEl(doc, 'ul', 'ppmm-marker-list');
  markersList.setAttribute('data-role', 'marker-list');
  setData(markersList, 'role', 'marker-list');
  markersPanel.appendChild(markersList);

  const exportOut = makeEl(doc, 'pre', 'ppmm-export-out', '');
  exportOut.setAttribute('data-role', 'export-output');
  setData(exportOut, 'role', 'export-output');
  markersPanel.appendChild(exportOut);

  tabPanels.set('map-markers', markersPanel);
  el.appendChild(markersPanel);

  // --- Tab 2: Nearest Services ---
  const nearestPanel = makeEl(doc, 'div', 'ppmm-panel');
  nearestPanel.setAttribute('data-panel', 'nearest-services');
  setData(nearestPanel, 'panel', 'nearest-services');

  const nearestControls = makeEl(doc, 'div', 'ppmm-nearest-controls');

  const posXInput = makeEl(doc, 'input', 'ppmm-input');
  posXInput.type = 'number';
  posXInput.value = '0';
  posXInput.setAttribute('type', 'number');
  posXInput.setAttribute('data-role', 'player-x');
  setData(posXInput, 'role', 'player-x');

  const posZInput = makeEl(doc, 'input', 'ppmm-input');
  posZInput.type = 'number';
  posZInput.value = '0';
  posZInput.setAttribute('type', 'number');
  posZInput.setAttribute('data-role', 'player-z');
  setData(posZInput, 'role', 'player-z');

  const setPosBtn = makeEl(doc, 'button', 'ppmm-btn', 'Set Position');
  setPosBtn.setAttribute('type', 'button');
  setPosBtn.setAttribute('data-action', 'set-position');
  setData(setPosBtn, 'action', 'set-position');

  const nearestCatSelect = makeEl(doc, 'select', 'ppmm-select');
  nearestCatSelect.setAttribute('data-role', 'nearest-category');
  setData(nearestCatSelect, 'role', 'nearest-category');
  syncSelectOptions(
    doc,
    nearestCatSelect,
    [
      { value: '', label: 'All Categories' },
      ...DEFAULT_CATEGORIES.map((c) => ({ value: c, label: formatCategoryLabel(c) })),
    ],
    '',
  );

  const nearestLimitInput = makeEl(doc, 'input', 'ppmm-input');
  nearestLimitInput.type = 'number';
  nearestLimitInput.value = '10';
  nearestLimitInput.setAttribute('type', 'number');
  nearestLimitInput.setAttribute('data-role', 'nearest-limit');
  setData(nearestLimitInput, 'role', 'nearest-limit');

  nearestControls.appendChild(makeEl(doc, 'span', 'ppmm-inline-label', 'X:'));
  nearestControls.appendChild(posXInput);
  nearestControls.appendChild(makeEl(doc, 'span', 'ppmm-inline-label', 'Z:'));
  nearestControls.appendChild(posZInput);
  nearestControls.appendChild(setPosBtn);
  nearestControls.appendChild(nearestCatSelect);
  nearestControls.appendChild(nearestLimitInput);
  nearestPanel.appendChild(nearestControls);

  const nearestList = makeEl(doc, 'ul', 'ppmm-nearest-list');
  nearestList.setAttribute('data-role', 'nearest-list');
  setData(nearestList, 'role', 'nearest-list');
  nearestPanel.appendChild(nearestList);

  tabPanels.set('nearest-services', nearestPanel);
  el.appendChild(nearestPanel);

  // --- Tab 3: Add / Import ---
  const addImportPanel = makeEl(doc, 'div', 'ppmm-panel');
  addImportPanel.setAttribute('data-panel', 'add-import');
  setData(addImportPanel, 'panel', 'add-import');

  const addHeading = makeEl(doc, 'h3', 'ppmm-subhead', 'Add Marker');
  addImportPanel.appendChild(addHeading);

  const addLabelInput = makeEl(doc, 'input', 'ppmm-input');
  addLabelInput.type = 'text';
  addLabelInput.setAttribute('type', 'text');
  addLabelInput.setAttribute('data-role', 'add-label');
  addLabelInput.setAttribute('placeholder', 'Marker label');
  setData(addLabelInput, 'role', 'add-label');

  const addCategorySelect = makeEl(doc, 'select', 'ppmm-select');
  addCategorySelect.setAttribute('data-role', 'add-category');
  setData(addCategorySelect, 'role', 'add-category');
  syncSelectOptions(
    doc,
    addCategorySelect,
    DEFAULT_CATEGORIES.map((c) => ({ value: c, label: formatCategoryLabel(c) })),
    'custom',
  );

  const addXInput = makeEl(doc, 'input', 'ppmm-input');
  addXInput.type = 'number';
  addXInput.value = '0';
  addXInput.setAttribute('type', 'number');
  addXInput.setAttribute('data-role', 'add-x');
  setData(addXInput, 'role', 'add-x');

  const addZInput = makeEl(doc, 'input', 'ppmm-input');
  addZInput.type = 'number';
  addZInput.value = '0';
  addZInput.setAttribute('type', 'number');
  addZInput.setAttribute('data-role', 'add-z');
  setData(addZInput, 'role', 'add-z');

  const addYInput = makeEl(doc, 'input', 'ppmm-input');
  addYInput.type = 'number';
  addYInput.value = '0';
  addYInput.setAttribute('type', 'number');
  addYInput.setAttribute('data-role', 'add-y');
  setData(addYInput, 'role', 'add-y');

  const addCityInput = makeEl(doc, 'input', 'ppmm-input');
  addCityInput.type = 'text';
  addCityInput.setAttribute('type', 'text');
  addCityInput.setAttribute('data-role', 'add-city');
  addCityInput.setAttribute('placeholder', 'City (optional)');
  setData(addCityInput, 'role', 'add-city');

  const addNotesInput = makeEl(doc, 'input', 'ppmm-input');
  addNotesInput.type = 'text';
  addNotesInput.setAttribute('type', 'text');
  addNotesInput.setAttribute('data-role', 'add-notes');
  addNotesInput.setAttribute('placeholder', 'Notes (optional)');
  setData(addNotesInput, 'role', 'add-notes');

  const addBtn = makeEl(doc, 'button', 'ppmm-btn', 'Add Marker');
  addBtn.setAttribute('type', 'button');
  addBtn.setAttribute('data-action', 'add-marker');
  setData(addBtn, 'action', 'add-marker');

  addImportPanel.appendChild(addLabelInput);
  addImportPanel.appendChild(addCategorySelect);
  addImportPanel.appendChild(addXInput);
  addImportPanel.appendChild(addYInput);
  addImportPanel.appendChild(addZInput);
  addImportPanel.appendChild(addCityInput);
  addImportPanel.appendChild(addNotesInput);
  addImportPanel.appendChild(addBtn);

  const importHeading = makeEl(doc, 'h3', 'ppmm-subhead', 'Batch Import (JSON Array)');
  addImportPanel.appendChild(importHeading);

  const importTextarea = makeEl(doc, 'textarea', 'ppmm-textarea');
  importTextarea.setAttribute('data-role', 'import-json');
  importTextarea.setAttribute('placeholder', '[{"label":"Camp","category":"poi","x":100,"z":-200}]');
  setData(importTextarea, 'role', 'import-json');

  const importBtn = makeEl(doc, 'button', 'ppmm-btn', 'Import Batch');
  importBtn.setAttribute('type', 'button');
  importBtn.setAttribute('data-action', 'import-batch');
  setData(importBtn, 'action', 'import-batch');

  const importResult = makeEl(doc, 'div', 'ppmm-import-result', '');
  importResult.setAttribute('data-role', 'import-result');
  setData(importResult, 'role', 'import-result');

  addImportPanel.appendChild(importTextarea);
  addImportPanel.appendChild(importBtn);
  addImportPanel.appendChild(importResult);

  tabPanels.set('add-import', addImportPanel);
  el.appendChild(addImportPanel);

  // --- Wire Controls ---
  on(planetSelect, 'change', () => {
    if (destroyed || typeof runtime?.setPlanet !== 'function') return;
    const res = runtime.setPlanet(planetSelect.value);
    if (res?.ok) {
      setFeedback(`Switched to ${res.displayName ?? res.planet}`, 'info');
    } else {
      setFeedback(`Invalid planet: ${res?.code ?? 'error'}`, 'error');
    }
    render(runtime.getSnapshot?.());
  });

  on(searchInput, 'input', () => {
    if (destroyed || typeof runtime?.setSearchQuery !== 'function') return;
    runtime.setSearchQuery(searchInput.value);
    render(runtime.getSnapshot?.());
  });

  on(exportBtn, 'click', () => {
    if (destroyed || typeof runtime?.exportWaypoints !== 'function') return;
    const exported = runtime.exportWaypoints();
    lastExportText = exported?.text ?? '';
    exportOut.textContent = lastExportText;
    setFeedback(`Exported ${exported?.count ?? 0} waypoints (${exported?.tag ?? 'PYAW'})`, 'ok');
  });

  on(setPosBtn, 'click', () => {
    if (destroyed || typeof runtime?.setPlayerPosition !== 'function') return;
    const x = Number(posXInput.value);
    const z = Number(posZInput.value);
    const res = runtime.setPlayerPosition({ x, y: 0, z });
    if (res?.ok) {
      setFeedback(`Position set to (${formatNum(x)}, ${formatNum(z)})`, 'ok');
    } else {
      setFeedback(`Invalid position: ${res?.code ?? 'error'}`, 'error');
    }
    render(runtime.getSnapshot?.());
  });

  on(nearestCatSelect, 'change', () => {
    if (destroyed) return;
    nearestCategory = nearestCatSelect.value;
    render(runtime.getSnapshot?.());
  });

  on(nearestLimitInput, 'input', () => {
    if (destroyed) return;
    const parsed = Math.trunc(Number(nearestLimitInput.value));
    if (Number.isFinite(parsed) && parsed > 0) {
      nearestLimit = Math.min(50, parsed);
    }
    render(runtime.getSnapshot?.());
  });

  on(addBtn, 'click', () => {
    if (destroyed || typeof runtime?.addMarker !== 'function') return;
    const res = runtime.addMarker({
      label: addLabelInput.value,
      category: addCategorySelect.value,
      x: Number(addXInput.value),
      y: Number(addYInput.value),
      z: Number(addZInput.value),
      city: addCityInput.value,
      notes: addNotesInput.value,
    });
    if (res?.ok) {
      setFeedback(`Added marker: ${res.marker?.label ?? ''}`, 'ok');
      addLabelInput.value = '';
      addNotesInput.value = '';
    } else {
      setFeedback(`Add failed: ${res?.code ?? 'error'}`, 'error');
    }
    render(runtime.getSnapshot?.());
  });

  on(importBtn, 'click', () => {
    if (destroyed || typeof runtime?.importBatch !== 'function') return;
    let parsed;
    try {
      parsed = JSON.parse(importTextarea.value);
    } catch {
      importResult.textContent = 'Invalid JSON payload.';
      setFeedback('Import failed: invalid_json', 'error');
      return;
    }
    const res = runtime.importBatch(parsed);
    if (res?.ok) {
      const msg = `Imported ${res.imported}, dup ${res.skippedDuplicate}, invalid ${res.skippedInvalid}, capped ${res.skippedCap}`;
      importResult.textContent = msg;
      setFeedback(msg, 'ok');
    } else {
      const msg = `Import rejected: ${res?.code ?? 'error'}`;
      importResult.textContent = msg;
      setFeedback(msg, 'error');
    }
    render(runtime.getSnapshot?.());
  });

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;

    const planet = String(snapshot.planet ?? 'tatooine');
    const displayName = String(snapshot.planetDisplayName ?? planet);
    const filteredCount = Number.isFinite(snapshot.filteredCount) ? snapshot.filteredCount : 0;
    const planetCount = Number.isFinite(snapshot.planetMarkerCount) ? snapshot.planetMarkerCount : 0;
    statusBadge.textContent = `Planet: ${displayName} | ${filteredCount}/${planetCount} markers`;

    if (Array.isArray(snapshot.planets)) {
      syncSelectOptions(
        doc,
        planetSelect,
        snapshot.planets.map((p) => ({ value: p, label: p === planet ? displayName : formatCategoryLabel(p) })),
        planet,
      );
    }

    const enabledSet = new Set(Array.isArray(snapshot.enabledCategories) ? snapshot.enabledCategories : []);
    const catCounts = snapshot.categoryCounts && typeof snapshot.categoryCounts === 'object' && !Array.isArray(snapshot.categoryCounts)
      ? snapshot.categoryCounts
      : null;
    for (const [cat, btn] of categoryButtons.entries()) {
      const onState = enabledSet.has(cat);
      btn.setAttribute('aria-pressed', onState ? 'true' : 'false');
      setData(btn, 'enabled', onState ? 'true' : 'false');
      const count = catCounts?.[cat] ?? 0;
      btn.textContent = `${formatCategoryLabel(cat)} (${count})`;
    }

    // Filtered markers list
    clearBindings(dynamicBindings);
    clearChildren(markersList);
    const markers = (Array.isArray(snapshot.filteredMarkers) ? snapshot.filteredMarkers : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    for (let i = 0; i < markers.length; i += 1) {
      const m = markers[i];
      const li = makeEl(doc, 'li', 'ppmm-marker-item');
      li.setAttribute('data-marker-id', m.id);
      const cityPart = m.city ? ` — ${m.city}` : '';
      const info = makeEl(
        doc,
        'span',
        'ppmm-marker-text',
        `${m.label} [${formatCategoryLabel(m.category)}]${cityPart} (${formatNum(m.x)}, ${formatNum(m.z)}) ${formatNum(m.distance)}m ${m.compass ?? 'N'}`,
      );
      const rmBtn = makeEl(doc, 'button', 'ppmm-remove-btn', 'Remove');
      rmBtn.setAttribute('type', 'button');
      rmBtn.setAttribute('data-action', 'remove-marker');
      rmBtn.setAttribute('data-marker-id', m.id);
      on(rmBtn, 'click', () => {
        if (destroyed || typeof runtime?.removeMarker !== 'function') return;
        const res = runtime.removeMarker(m.id);
        if (res?.ok) {
          setFeedback(`Removed marker: ${m.label}`, 'info');
        }
        render(runtime.getSnapshot?.());
      }, dynamicBindings);
      li.appendChild(info);
      li.appendChild(rmBtn);
      markersList.appendChild(li);
    }

    if (lastExportText) {
      exportOut.textContent = lastExportText;
    }

    // Nearest services list
    clearChildren(nearestList);
    const rawNearest = typeof runtime?.findNearest === 'function'
      ? runtime.findNearest({
          ...(nearestCategory ? { category: nearestCategory } : {}),
          limit: nearestLimit,
        })
      : snapshot.nearest;
    const nearestItems = (Array.isArray(rawNearest) ? rawNearest : []).filter(
      (item) => item && typeof item === 'object' && !Array.isArray(item),
    );
    for (let i = 0; i < nearestItems.length; i += 1) {
      const item = nearestItems[i];
      const li = makeEl(
        doc,
        'li',
        'ppmm-nearest-item',
        `${i + 1}. ${item.label} [${formatCategoryLabel(item.category)}] — ${formatNum(item.distance, 1)}m ${item.compass ?? 'N'} (${formatNum(item.headingDeg, 0)}°)`,
      );
      nearestList.appendChild(li);
    }
  }

  selectTab(activeTab);
  container.appendChild(el);

  if (typeof runtime?.getSnapshot === 'function') {
    render(runtime.getSnapshot());
  }
  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => render(snap));
  }

  function update(snapshot) {
    if (destroyed) return;
    if (snapshot === null || snapshot === undefined) return;
    render(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      try {
        unsubscribe();
      } catch {
        // Ignore unsubscribe error during teardown.
      }
      unsubscribe = null;
    }
    clearBindings(dynamicBindings);
    clearBindings(bindings);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
