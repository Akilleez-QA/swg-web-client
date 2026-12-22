// Pure-DOM Waypoints, Client Paths & AI Pathing tabbed control panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero node:* imports,
// zero Buffer usage, zero browser globals required at module import time.

const WAYPOINT_COLOR_PILLS = Object.freeze([
  'all',
  'blue',
  'green',
  'orange',
  'yellow',
  'purple',
  'white',
]);

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'waypoints', label: 'Waypoints' }),
  Object.freeze({ id: 'client-paths', label: 'Client Paths' }),
  Object.freeze({ id: 'ai-pathing', label: 'AI Pathing' }),
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (el.dataset) el.dataset[key] = value;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, value);
}

function fmtNum(v, digits = 1) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '0.0';
}

function formatVec3(vec) {
  if (!vec || typeof vec !== 'object') return '(0.0, 0.0, 0.0)';
  return `(${fmtNum(vec.x)}, ${fmtNum(vec.y)}, ${fmtNum(vec.z)})`;
}

function formatColorLabel(color) {
  if (typeof color !== 'string' || !color) return 'All';
  return color.charAt(0).toUpperCase() + color.slice(1);
}

export function mountWaypointsPathingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountWaypointsPathingPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountWaypointsPathingPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountWaypointsPathingPanel requires a runtime instance');
  }

  const listeners = [];
  const dynamicListeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'waypoints';
  let activeColorFilter = 'all';
  let lastSnapshot = null;

  function listen(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  function listenDynamic(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    dynamicListeners.push({ target, event, handler });
  }

  function clearDynamicListeners() {
    for (const entry of dynamicListeners) {
      if (entry.target && typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    dynamicListeners.length = 0;
  }

  const el = doc.createElement('div');
  el.className = 'parity-waypoints-pathing-panel';
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'waypoints-pathing');

  // Header
  const header = doc.createElement('div');
  header.className = 'parity-waypoints-pathing-header';
  const title = doc.createElement('h2');
  title.className = 'parity-waypoints-pathing-title';
  title.textContent = 'Waypoints & Pathing';

  const countBadge = doc.createElement('span');
  countBadge.className = 'parity-waypoints-pathing-count';
  setDataAttr(countBadge, 'role', 'data-role', 'summary-count');
  countBadge.textContent = '0 waypoints';

  const clearPathsBtn = doc.createElement('button');
  clearPathsBtn.type = 'button';
  clearPathsBtn.className = 'parity-waypoints-pathing-clear-btn';
  setDataAttr(clearPathsBtn, 'role', 'data-role', 'clear-paths');
  clearPathsBtn.textContent = 'Clear Paths';

  listen(clearPathsBtn, 'click', () => {
    if (destroyed || typeof runtime.clearPaths !== 'function') return;
    runtime.clearPaths();
  });

  header.appendChild(title);
  header.appendChild(countBadge);
  header.appendChild(clearPathsBtn);
  el.appendChild(header);

  // Tab bar
  const tabBar = doc.createElement('div');
  tabBar.className = 'parity-waypoints-pathing-tabs';
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');

  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabState() {
    for (const def of TAB_DEFS) {
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      const isSelected = def.id === activeTab;
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        }
        if (btn.dataset) btn.dataset.active = isSelected ? 'true' : 'false';
      }
      if (panel) {
        panel.hidden = !isSelected;
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'parity-waypoints-pathing-tab';
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    btn.textContent = def.label;
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      applyTabState();
    });
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Waypoints ---
  const wpPanel = doc.createElement('section');
  wpPanel.className = 'parity-waypoints-pathing-section';
  setDataAttr(wpPanel, 'panel', 'data-panel', 'waypoints');
  if (typeof wpPanel.setAttribute === 'function') wpPanel.setAttribute('role', 'tabpanel');

  const filterBar = doc.createElement('div');
  filterBar.className = 'parity-waypoints-pathing-filters';

  const planetLabel = doc.createElement('label');
  planetLabel.className = 'parity-waypoints-pathing-filter-label';
  planetLabel.textContent = 'Planet';

  const planetSelect = doc.createElement('select');
  planetSelect.className = 'parity-waypoints-pathing-planet-select';
  setDataAttr(planetSelect, 'role', 'data-role', 'planet-filter');
  listen(planetSelect, 'change', () => {
    if (destroyed || typeof runtime.setPlanetFilter !== 'function') return;
    const val = typeof planetSelect.value === 'string' ? planetSelect.value : '';
    runtime.setPlanetFilter(val === '' ? null : val);
  });

  planetLabel.appendChild(planetSelect);
  filterBar.appendChild(planetLabel);

  const colorBar = doc.createElement('div');
  colorBar.className = 'parity-waypoints-pathing-colors';
  setDataAttr(colorBar, 'role', 'data-role', 'color-pills');

  const colorPillButtons = new Map();
  function syncColorPills() {
    for (const color of WAYPOINT_COLOR_PILLS) {
      const pill = colorPillButtons.get(color);
      if (!pill) continue;
      const pressed = activeColorFilter === color;
      if (typeof pill.setAttribute === 'function') {
        pill.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      }
      if (pill.dataset) pill.dataset.active = pressed ? 'true' : 'false';
    }
  }

  for (const color of WAYPOINT_COLOR_PILLS) {
    const pill = doc.createElement('button');
    pill.type = 'button';
    pill.className = `parity-waypoints-pathing-pill parity-wp-color-${color}`;
    setDataAttr(pill, 'colorPill', 'data-color-pill', color);
    pill.textContent = formatColorLabel(color);
    listen(pill, 'click', () => {
      if (destroyed) return;
      activeColorFilter = color;
      syncColorPills();
      if (lastSnapshot) renderWaypoints(lastSnapshot);
    });
    colorPillButtons.set(color, pill);
    colorBar.appendChild(pill);
  }
  syncColorPills();

  filterBar.appendChild(colorBar);
  wpPanel.appendChild(filterBar);

  const wpEmpty = doc.createElement('p');
  wpEmpty.className = 'parity-waypoints-pathing-empty';
  wpEmpty.textContent = 'No waypoints match the current filter.';
  wpPanel.appendChild(wpEmpty);

  const wpList = doc.createElement('ul');
  wpList.className = 'parity-waypoints-pathing-list';
  setDataAttr(wpList, 'role', 'data-role', 'waypoint-list');
  wpPanel.appendChild(wpList);

  tabPanels.set('waypoints', wpPanel);
  el.appendChild(wpPanel);

  // --- Tab 2: Client Paths ---
  const pathPanel = doc.createElement('section');
  pathPanel.className = 'parity-waypoints-pathing-section';
  setDataAttr(pathPanel, 'panel', 'data-panel', 'client-paths');
  if (typeof pathPanel.setAttribute === 'function') pathPanel.setAttribute('role', 'tabpanel');

  const pathSummary = doc.createElement('p');
  pathSummary.className = 'parity-waypoints-pathing-path-summary';
  setDataAttr(pathSummary, 'role', 'data-role', 'client-path-summary');
  pathSummary.textContent = 'No active client path.';
  pathPanel.appendChild(pathSummary);

  const pathList = doc.createElement('ol');
  pathList.className = 'parity-waypoints-pathing-path-list';
  setDataAttr(pathList, 'role', 'data-role', 'client-path-list');
  pathPanel.appendChild(pathList);

  tabPanels.set('client-paths', pathPanel);
  el.appendChild(pathPanel);

  // --- Tab 3: AI Pathing ---
  const aiPanel = doc.createElement('section');
  aiPanel.className = 'parity-waypoints-pathing-section';
  setDataAttr(aiPanel, 'panel', 'data-panel', 'ai-pathing');
  if (typeof aiPanel.setAttribute === 'function') aiPanel.setAttribute('role', 'tabpanel');

  const aiSummary = doc.createElement('p');
  aiSummary.className = 'parity-waypoints-pathing-ai-summary';
  setDataAttr(aiSummary, 'role', 'data-role', 'ai-summary');
  aiSummary.textContent = '0 AI paths | 0 AI nodes';
  aiPanel.appendChild(aiSummary);

  const aiPathsHeading = doc.createElement('h3');
  aiPathsHeading.textContent = 'AI Paths';
  aiPanel.appendChild(aiPathsHeading);

  const aiPathsList = doc.createElement('ul');
  aiPathsList.className = 'parity-waypoints-pathing-ai-paths';
  setDataAttr(aiPathsList, 'role', 'data-role', 'ai-path-list');
  aiPanel.appendChild(aiPathsList);

  const aiNodesHeading = doc.createElement('h3');
  aiNodesHeading.textContent = 'AI Nodes';
  aiPanel.appendChild(aiNodesHeading);

  const aiNodesList = doc.createElement('ul');
  aiNodesList.className = 'parity-waypoints-pathing-ai-nodes';
  setDataAttr(aiNodesList, 'role', 'data-role', 'ai-node-list');
  aiPanel.appendChild(aiNodesList);

  tabPanels.set('ai-pathing', aiPanel);
  el.appendChild(aiPanel);

  applyTabState();

  function renderPlanetOptions(snapshot) {
    const planets = Array.isArray(snapshot.planets) ? snapshot.planets : [];
    const currentFilter = typeof snapshot.planetFilter === 'string' ? snapshot.planetFilter : '';
    clearChildren(planetSelect);

    const allOpt = doc.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All Planets';
    planetSelect.appendChild(allOpt);

    const seen = new Set(['']);
    for (const planet of planets) {
      if (typeof planet !== 'string' || seen.has(planet)) continue;
      seen.add(planet);
      const opt = doc.createElement('option');
      opt.value = planet;
      opt.textContent = planet;
      planetSelect.appendChild(opt);
    }
    if (currentFilter && !seen.has(currentFilter)) {
      const extraOpt = doc.createElement('option');
      extraOpt.value = currentFilter;
      extraOpt.textContent = currentFilter;
      planetSelect.appendChild(extraOpt);
    }
    planetSelect.value = currentFilter;
  }

  function renderWaypoints(snapshot) {
    const baseList = Array.isArray(snapshot.filteredWaypoints)
      ? snapshot.filteredWaypoints
      : (Array.isArray(snapshot.waypoints) ? snapshot.waypoints : []);
    const items = activeColorFilter === 'all'
      ? baseList
      : baseList.filter((wp) => wp && wp.color === activeColorFilter);
    const selectedId = snapshot.selectedWaypointId ?? null;

    clearDynamicListeners();
    clearChildren(wpList);
    if (items.length === 0) {
      wpEmpty.hidden = false;
      return;
    }
    wpEmpty.hidden = true;

    for (const wp of items) {
      if (!wp || typeof wp !== 'object') continue;
      const li = doc.createElement('li');
      li.className = 'parity-waypoints-pathing-item';
      setDataAttr(li, 'waypointId', 'data-waypoint-id', String(wp.id ?? ''));
      setDataAttr(li, 'selected', 'data-selected', wp.id === selectedId ? 'true' : 'false');

      const dot = doc.createElement('span');
      dot.className = `parity-waypoints-pathing-dot parity-wp-color-${wp.color || 'blue'}`;
      setDataAttr(dot, 'color', 'data-color', String(wp.color || 'blue'));
      dot.textContent = wp.color || 'blue';

      const info = doc.createElement('span');
      info.className = 'parity-waypoints-pathing-info';
      const regionSuffix = wp.regionName ? ` [${wp.regionName}]` : '';
      info.textContent = `${wp.name || 'Waypoint'} | ${wp.planet || 'unknown'}${regionSuffix} @ (${fmtNum(wp.x)}, ${fmtNum(wp.y)}, ${fmtNum(wp.z)})`;

      const selectBtn = doc.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'parity-waypoints-pathing-select-btn';
      setDataAttr(selectBtn, 'role', 'data-role', 'select-waypoint');
      setDataAttr(selectBtn, 'waypointId', 'data-waypoint-id', String(wp.id ?? ''));
      selectBtn.textContent = wp.id === selectedId ? 'Selected' : 'Select';
      listenDynamic(selectBtn, 'click', () => {
        if (destroyed || typeof runtime.selectWaypoint !== 'function') return;
        runtime.selectWaypoint(wp.id);
      });

      const activeBtn = doc.createElement('button');
      activeBtn.type = 'button';
      activeBtn.className = 'parity-waypoints-pathing-active-btn';
      setDataAttr(activeBtn, 'role', 'data-role', 'toggle-active');
      setDataAttr(activeBtn, 'waypointId', 'data-waypoint-id', String(wp.id ?? ''));
      const isActive = Boolean(wp.active);
      if (typeof activeBtn.setAttribute === 'function') {
        activeBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      }
      activeBtn.textContent = isActive ? 'Active' : 'Inactive';
      listenDynamic(activeBtn, 'click', () => {
        if (destroyed || typeof runtime.setWaypointActive !== 'function') return;
        runtime.setWaypointActive(wp.id, !isActive);
      });

      const deleteBtn = doc.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'parity-waypoints-pathing-delete-btn';
      setDataAttr(deleteBtn, 'role', 'data-role', 'delete-waypoint');
      setDataAttr(deleteBtn, 'waypointId', 'data-waypoint-id', String(wp.id ?? ''));
      deleteBtn.textContent = 'Delete';
      listenDynamic(deleteBtn, 'click', () => {
        if (destroyed || typeof runtime.removeWaypoint !== 'function') return;
        runtime.removeWaypoint(wp.id);
      });

      li.appendChild(dot);
      li.appendChild(info);
      li.appendChild(selectBtn);
      li.appendChild(activeBtn);
      li.appendChild(deleteBtn);
      wpList.appendChild(li);
    }
  }

  function renderClientPaths(snapshot) {
    const active = snapshot.activeClientPath ?? null;
    clearChildren(pathList);
    if (!active || !Array.isArray(active.points) || active.points.length === 0) {
      pathSummary.textContent = 'No active client path.';
      return;
    }
    const len = fmtNum(active.totalLength, 2);
    pathSummary.textContent = `Path #${active.id ?? 0}: ${active.points.length} points | ${len}m total`;
    const segs = Array.isArray(active.segments) ? active.segments : [];
    for (let i = 0; i < active.points.length; i += 1) {
      const pt = active.points[i];
      const li = doc.createElement('li');
      li.className = 'parity-waypoints-pathing-path-point';
      const segText = i > 0 && Number.isFinite(segs[i - 1]) ? ` (+${fmtNum(segs[i - 1], 2)}m)` : '';
      li.textContent = `#${i}: ${formatVec3(pt)}${segText}`;
      pathList.appendChild(li);
    }
  }

  function renderAiPathing(snapshot) {
    const aiPaths = Array.isArray(snapshot.aiPaths) ? snapshot.aiPaths : [];
    const aiNodes = Array.isArray(snapshot.aiNodes) ? snapshot.aiNodes : [];
    aiSummary.textContent = `${aiPaths.length} AI paths | ${aiNodes.length} AI nodes`;

    clearChildren(aiPathsList);
    for (const p of aiPaths) {
      if (!p || typeof p !== 'object') continue;
      const li = doc.createElement('li');
      li.className = 'parity-waypoints-pathing-ai-path-item';
      const nodes = Array.isArray(p.nodes) ? p.nodes : [];
      const steps = nodes
        .map((n) => {
          const flags = Array.isArray(n.flags) && n.flags.length > 0 ? `[${n.flags.join(', ')}]` : `[${n.state ?? 0}]`;
          return `${n.node}${flags}`;
        })
        .join(' -> ');
      li.textContent = `Obj ${p.objectId}: ${nodes.length} nodes${steps ? ` | ${steps}` : ''}`;
      aiPathsList.appendChild(li);
    }

    clearChildren(aiNodesList);
    for (const n of aiNodes) {
      if (!n || typeof n !== 'object') continue;
      const li = doc.createElement('li');
      li.className = 'parity-waypoints-pathing-ai-node-item';
      const childCount = Array.isArray(n.children) ? n.children.length : 0;
      const sibCount = Array.isArray(n.siblings) ? n.siblings.length : 0;
      li.textContent = `Node ${n.nodeId} @ ${formatVec3(n.location)} | parent ${n.parent} | type ${n.nodeType} | lvl ${n.level} | ch ${childCount} sib ${sibCount}`;
      aiNodesList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    const totalWp = Array.isArray(snapshot.waypoints) ? snapshot.waypoints.length : 0;
    const activeWp = Array.isArray(snapshot.activeWaypoints) ? snapshot.activeWaypoints.length : 0;
    countBadge.textContent = `${totalWp} waypoints (${activeWp} active)`;
    renderPlanetOptions(snapshot);
    renderWaypoints(snapshot);
    renderClientPaths(snapshot);
    renderAiPathing(snapshot);
  }

  container.appendChild(el);

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe(update)
    : () => {};

  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    clearDynamicListeners();
    for (const entry of listeners) {
      if (entry.target && typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    listeners.length = 0;
    clearDynamicListeners();
    clearChildren(wpList);
    clearChildren(pathList);
    clearChildren(aiPathsList);
    clearChildren(aiNodesList);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
