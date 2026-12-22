// Pure-DOM Mission Terminal & Active Missions (MISO) panel renderer.
// Zero unsafe HTML sinks, zero dynamic code execution, zero external deps.

const TYPE_OPTIONS = Object.freeze([
  ['all', 'All Types'],
  ['destroy', 'Destroy'],
  ['deliver', 'Deliver'],
  ['bounty', 'Bounty'],
  ['crafting', 'Crafting'],
  ['entertainer', 'Entertainer'],
  ['survey', 'Survey'],
  ['recon', 'Recon'],
  ['hunting', 'Hunting'],
  ['escort', 'Escort'],
  ['other', 'Other'],
]);

const SORT_OPTIONS = Object.freeze([
  ['payment:desc', 'Payout (High -> Low)'],
  ['payment:asc', 'Payout (Low -> High)'],
  ['distance:asc', 'Distance (Near -> Far)'],
  ['distance:desc', 'Distance (Far -> Near)'],
  ['difficulty:asc', 'Difficulty (Easy -> Hard)'],
  ['difficulty:desc', 'Difficulty (Hard -> Easy)'],
  ['title:asc', 'Title (A -> Z)'],
  ['creator:asc', 'Creator (A -> Z)'],
]);

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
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

function formatCredits(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0 cr';
  return `${Math.max(0, Math.trunc(value)).toLocaleString('en-US')} cr`;
}

function formatDistance(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '-';
  return `${Math.round(value)} m`;
}

function formatCoords(loc) {
  if (!loc || typeof loc !== 'object' || Array.isArray(loc)) return '-';
  const c = loc.coordinates && typeof loc.coordinates === 'object' ? loc.coordinates : loc;
  if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) return '-';
  const x = Math.round(c.x);
  const y = Number.isFinite(c.y) ? Math.round(c.y) : 0;
  const z = Math.round(c.z);
  return `${x}, ${y}, ${z}`;
}

export function mountMissionTerminalPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const persistentBindings = [];
  const dynamicBindings = [];
  const emitPacket = typeof opts.onSendPacket === 'function' ? opts.onSendPacket : null;
  const onError = typeof opts.onError === 'function' ? opts.onError : null;

  let activeTab = opts.initialTab === 'active' || opts.initialTab === 'details'
    ? opts.initialTab
    : 'available';
  let lastSnapshot = null;
  let destroyed = false;

  function bind(node, event, handler, bucket = persistentBindings) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function unbindAll(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { node, event, handler } = bucket[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  function reportStatus(text) {
    statusEl.textContent = String(text ?? '');
  }

  const root = makeEl(doc, 'section', 'parity-mission-terminal');
  setData(root, 'parityFeature', 'mission-terminal');
  setAttr(root, 'data-parity-feature', 'mission-terminal');

  // Header
  const header = makeEl(doc, 'header', 'pmt-header');
  const titleEl = makeEl(doc, 'h2', 'pmt-title', opts.title || 'Mission Terminal');
  const sessionBadge = makeEl(doc, 'span', 'pmt-session-badge', 'Closed');
  setData(sessionBadge, 'role', 'session-badge');
  setAttr(sessionBadge, 'data-role', 'session-badge');
  const statusEl = makeEl(doc, 'span', 'pmt-status', 'Ready');
  setData(statusEl, 'role', 'status');
  setAttr(statusEl, 'data-role', 'status');
  header.appendChild(titleEl);
  header.appendChild(sessionBadge);
  header.appendChild(statusEl);
  root.appendChild(header);

  // Filter / Sort Controls
  const controls = makeEl(doc, 'div', 'pmt-controls');
  setData(controls, 'section', 'controls');

  const typeLabel = makeEl(doc, 'label', 'pmt-control', 'Type ');
  const typeSelect = makeEl(doc, 'select', 'pmt-select pmt-type-select');
  setData(typeSelect, 'role', 'type-filter');
  setAttr(typeSelect, 'data-role', 'type-filter');
  setAttr(typeSelect, 'aria-label', 'Mission type');
  for (const [value, label] of TYPE_OPTIONS) {
    const opt = makeEl(doc, 'option', '', label);
    opt.value = value;
    setAttr(opt, 'value', value);
    typeSelect.appendChild(opt);
  }
  typeLabel.appendChild(typeSelect);

  const planetLabel = makeEl(doc, 'label', 'pmt-control', 'Planet ');
  const planetInput = makeEl(doc, 'input', 'pmt-input pmt-planet-input');
  planetInput.type = 'text';
  setAttr(planetInput, 'type', 'text');
  setAttr(planetInput, 'placeholder', 'e.g. tatooine');
  setAttr(planetInput, 'aria-label', 'Planet filter');
  setData(planetInput, 'role', 'planet-filter');
  setAttr(planetInput, 'data-role', 'planet-filter');
  planetLabel.appendChild(planetInput);

  const payoutLabel = makeEl(doc, 'label', 'pmt-control', 'Min Payout ');
  const payoutInput = makeEl(doc, 'input', 'pmt-input pmt-payout-input');
  payoutInput.type = 'number';
  setAttr(payoutInput, 'type', 'number');
  setAttr(payoutInput, 'min', '0');
  setAttr(payoutInput, 'step', '100');
  setAttr(payoutInput, 'placeholder', '0');
  setAttr(payoutInput, 'aria-label', 'Minimum payout');
  setData(payoutInput, 'role', 'min-payout-filter');
  setAttr(payoutInput, 'data-role', 'min-payout-filter');
  payoutLabel.appendChild(payoutInput);

  const sortLabel = makeEl(doc, 'label', 'pmt-control', 'Sort ');
  const sortSelect = makeEl(doc, 'select', 'pmt-select pmt-sort-select');
  setData(sortSelect, 'role', 'sort-select');
  setAttr(sortSelect, 'data-role', 'sort-select');
  setAttr(sortSelect, 'aria-label', 'Sort missions');
  for (const [value, label] of SORT_OPTIONS) {
    const opt = makeEl(doc, 'option', '', label);
    opt.value = value;
    setAttr(opt, 'value', value);
    sortSelect.appendChild(opt);
  }
  sortLabel.appendChild(sortSelect);

  controls.appendChild(typeLabel);
  controls.appendChild(planetLabel);
  controls.appendChild(payoutLabel);
  controls.appendChild(sortLabel);
  root.appendChild(controls);

  // Tabs
  const tabBar = makeEl(doc, 'div', 'pmt-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabAvailableBtn = makeEl(doc, 'button', 'pmt-tab', 'Available');
  const tabActiveBtn = makeEl(doc, 'button', 'pmt-tab', 'Active Missions');
  const tabDetailsBtn = makeEl(doc, 'button', 'pmt-tab', 'Details');

  const tabSpecs = [
    ['available', tabAvailableBtn],
    ['active', tabActiveBtn],
    ['details', tabDetailsBtn],
  ];
  for (const [key, btn] of tabSpecs) {
    btn.type = 'button';
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', key);
    setAttr(btn, 'data-tab', key);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Tab Panels
  const availablePanel = makeEl(doc, 'div', 'pmt-panel pmt-panel-available');
  setData(availablePanel, 'panel', 'available');
  setAttr(availablePanel, 'data-panel', 'available');
  const availableList = makeEl(doc, 'ul', 'pmt-list pmt-available-list');
  setData(availableList, 'role', 'available-list');
  setAttr(availableList, 'data-role', 'available-list');
  availablePanel.appendChild(availableList);

  const activePanel = makeEl(doc, 'div', 'pmt-panel pmt-panel-active');
  setData(activePanel, 'panel', 'active');
  setAttr(activePanel, 'data-panel', 'active');
  const activeList = makeEl(doc, 'ul', 'pmt-list pmt-active-list');
  setData(activeList, 'role', 'active-list');
  setAttr(activeList, 'data-role', 'active-list');
  activePanel.appendChild(activeList);

  const detailsPanel = makeEl(doc, 'div', 'pmt-panel pmt-panel-details');
  setData(detailsPanel, 'panel', 'details');
  setAttr(detailsPanel, 'data-panel', 'details');
  const detailsBody = makeEl(doc, 'div', 'pmt-details-body');
  setData(detailsBody, 'role', 'details-body');
  setAttr(detailsBody, 'data-role', 'details-body');
  detailsPanel.appendChild(detailsBody);

  root.appendChild(availablePanel);
  root.appendChild(activePanel);
  root.appendChild(detailsPanel);

  // Actions Footer
  const actions = makeEl(doc, 'footer', 'pmt-actions');
  const refreshBtn = makeEl(doc, 'button', 'pmt-btn pmt-refresh-btn', 'Refresh');
  refreshBtn.type = 'button';
  setAttr(refreshBtn, 'type', 'button');
  setData(refreshBtn, 'action', 'refresh');
  setAttr(refreshBtn, 'data-action', 'refresh');

  const acceptBtn = makeEl(doc, 'button', 'pmt-btn pmt-accept-btn', 'Accept');
  acceptBtn.type = 'button';
  setAttr(acceptBtn, 'type', 'button');
  setData(acceptBtn, 'action', 'accept');
  setAttr(acceptBtn, 'data-action', 'accept');

  const abortBtn = makeEl(doc, 'button', 'pmt-btn pmt-abort-btn', 'Abort');
  abortBtn.type = 'button';
  setAttr(abortBtn, 'type', 'button');
  setData(abortBtn, 'action', 'abort');
  setAttr(abortBtn, 'data-action', 'abort');

  actions.appendChild(refreshBtn);
  actions.appendChild(acceptBtn);
  actions.appendChild(abortBtn);
  root.appendChild(actions);

  function syncTabVisibility() {
    availablePanel.hidden = activeTab !== 'available';
    activePanel.hidden = activeTab !== 'active';
    detailsPanel.hidden = activeTab !== 'details';
    for (const [key, btn] of tabSpecs) {
      const selected = activeTab === key;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
  }

  function renderMissionList(listEl, items, selectedId, emptyText, isActiveList) {
    clearChildren(listEl);
    const list = (Array.isArray(items) ? items : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    if (list.length === 0) {
      const empty = makeEl(doc, 'li', 'pmt-empty', emptyText);
      listEl.appendChild(empty);
      return;
    }

    for (let i = 0; i < list.length; i += 1) {
      const mission = list[i];
      const li = makeEl(doc, 'li', 'pmt-item');
      const rowBtn = makeEl(doc, 'button', 'pmt-item-btn');
      rowBtn.type = 'button';
      setAttr(rowBtn, 'type', 'button');
      setData(rowBtn, 'missionId', mission.id);
      setAttr(rowBtn, 'data-mission-id', mission.id);
      const isSelected = mission.id === selectedId;
      setAttr(rowBtn, 'aria-pressed', isSelected ? 'true' : 'false');
      if (isSelected) setData(rowBtn, 'selected', 'true');

      const headline = makeEl(doc, 'span', 'pmt-item-title', mission.title || `Mission ${mission.id}`);
      const metaParts = [
        mission.type || 'other',
        formatCredits(mission.payment),
        `diff ${mission.difficulty ?? 0}`,
        mission.planet || 'unknown planet',
      ];
      if (mission.distance > 0) metaParts.push(formatDistance(mission.distance));
      if (isActiveList && mission.targetName) metaParts.push(`target: ${mission.targetName}`);

      const meta = makeEl(doc, 'span', 'pmt-item-meta', metaParts.join(' | '));
      rowBtn.appendChild(headline);
      rowBtn.appendChild(meta);

      bind(rowBtn, 'click', () => {
        if (destroyed) return;
        if (runtime && typeof runtime.selectMission === 'function') {
          runtime.selectMission(mission.id);
        }
        activeTab = 'details';
        syncTabVisibility();
        if (runtime && typeof runtime.getSnapshot === 'function') {
          update(runtime.getSnapshot());
        }
      }, dynamicBindings);

      li.appendChild(rowBtn);
      listEl.appendChild(li);
    }
  }

  function renderDetails(selected) {
    clearChildren(detailsBody);
    if (!selected || typeof selected !== 'object' || Array.isArray(selected)) {
      detailsBody.appendChild(makeEl(doc, 'p', 'pmt-empty', 'Select a mission to inspect details.'));
      return;
    }

    const heading = makeEl(doc, 'h3', 'pmt-details-title', selected.title || `Mission ${selected.id}`);
    detailsBody.appendChild(heading);

    const rows = [
      ['ID', selected.id],
      ['Status', selected.accepted ? 'Active' : 'Available'],
      ['Type', selected.type || 'other'],
      ['Creator', selected.creator || 'Unknown'],
      ['Target', selected.targetName || '-'],
      ['Payout', formatCredits(selected.payment)],
      ['Bond', formatCredits(selected.bond)],
      ['Difficulty', String(selected.difficulty ?? 0)],
      ['Start Planet', selected.planet || '-'],
      ['End Planet', selected.endPlanet || selected.planet || '-'],
      ['Distance', formatDistance(selected.distance)],
    ];

    if (selected.startRegion) rows.push(['Start Region', selected.startRegion]);
    if (selected.endRegion) rows.push(['End Region', selected.endRegion]);
    if (selected.startLocation) rows.push(['Start Coords', formatCoords(selected.startLocation)]);
    if (selected.endLocation) rows.push(['End Coords', formatCoords(selected.endLocation)]);
    if (selected.waypoint?.name) rows.push(['Waypoint', selected.waypoint.name]);
    if (selected.description) rows.push(['Description', selected.description]);

    if (selected.details && typeof selected.details === 'object') {
      if (selected.details.profession) rows.push(['Profession', selected.details.profession]);
      if (selected.details.factionName) rows.push(['Faction', selected.details.factionName]);
      if (selected.details.timeLimit > 0) rows.push(['Time Limit', `${selected.details.timeLimit}s`]);
      if (selected.details.targetCount > 0) rows.push(['Target Count', String(selected.details.targetCount)]);
    }

    const dl = makeEl(doc, 'dl', 'pmt-details-list');
    for (const [label, value] of rows) {
      dl.appendChild(makeEl(doc, 'dt', 'pmt-detail-key', label));
      dl.appendChild(makeEl(doc, 'dd', 'pmt-detail-val', value));
    }
    detailsBody.appendChild(dl);
  }

  function applyFilterPatch(patch) {
    if (destroyed || !runtime || typeof runtime.setFilter !== 'function') return;
    runtime.setFilter(patch);
  }

  function triggerPacketAction(kind, builder) {
    if (destroyed || typeof builder !== 'function') return;
    try {
      const packet = builder();
      if (packet && emitPacket) {
        emitPacket(packet, kind, {
          terminalId: lastSnapshot?.terminalId ?? null,
          missionId: lastSnapshot?.selectedId ?? null,
        });
      }
      reportStatus(`${kind} request queued`);
    } catch (err) {
      reportStatus(err?.message || `${kind} failed`);
      if (onError) onError(err);
    }
  }

  // Bind persistent UI events
  for (const [key, btn] of tabSpecs) {
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      syncTabVisibility();
    });
  }

  bind(typeSelect, 'change', () => {
    applyFilterPatch({ type: typeSelect.value || 'all' });
  });

  bind(planetInput, 'input', () => {
    applyFilterPatch({ planet: planetInput.value || '' });
  });

  bind(payoutInput, 'input', () => {
    const raw = String(payoutInput.value ?? '').trim();
    if (!raw) {
      applyFilterPatch({ minPayout: 0 });
      return;
    }
    const parsed = Number(raw);
    applyFilterPatch({ minPayout: Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : 0 });
  });

  bind(sortSelect, 'change', () => {
    const [sortBy, sortDir] = String(sortSelect.value || 'payment:desc').split(':');
    applyFilterPatch({ sortBy, sortDir: sortDir === 'asc' ? 'asc' : 'desc' });
  });

  bind(refreshBtn, 'click', () => {
    triggerPacketAction('refresh', () => runtime?.buildRefreshRequest?.());
  });

  bind(acceptBtn, 'click', () => {
    const missionId = lastSnapshot?.selectedId;
    if (!missionId) {
      reportStatus('Select an available mission to accept');
      return;
    }
    triggerPacketAction('accept', () => runtime?.buildAcceptRequest?.(missionId));
  });

  bind(abortBtn, 'click', () => {
    const missionId = lastSnapshot?.selectedId;
    if (!missionId) {
      reportStatus('Select an active mission to abort');
      return;
    }
    triggerPacketAction('abort', () => runtime?.buildAbortRequest?.(missionId));
  });

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;
    unbindAll(dynamicBindings);

    const available = Array.isArray(snapshot.available) ? snapshot.available : [];
    const active = Array.isArray(snapshot.active) ? snapshot.active : [];
    const selected = snapshot.selected && typeof snapshot.selected === 'object' && !Array.isArray(snapshot.selected)
      ? snapshot.selected
      : null;

    if (snapshot.open) {
      const typeText = snapshot.terminalType && snapshot.terminalType !== 'all'
        ? ` (${snapshot.terminalType})`
        : '';
      sessionBadge.textContent = `Terminal #${snapshot.terminalId ?? '?'}${typeText}`;
    } else {
      sessionBadge.textContent = 'Terminal Closed';
    }

    tabAvailableBtn.textContent = `Available (${available.length})`;
    tabActiveBtn.textContent = `Active Missions (${active.length})`;
    tabDetailsBtn.textContent = selected ? 'Details *' : 'Details';

    if (snapshot.filter && typeof snapshot.filter === 'object') {
      if (snapshot.filter.type) typeSelect.value = snapshot.filter.type;
      const sortVal = `${snapshot.filter.sortBy || 'payment'}:${snapshot.filter.sortDir === 'asc' ? 'asc' : 'desc'}`;
      sortSelect.value = sortVal;
    }

    renderMissionList(
      availableList,
      available,
      snapshot.selectedId,
      snapshot.open ? 'No missions match the current filters.' : 'Open a mission terminal to browse missions.',
      false,
    );
    renderMissionList(
      activeList,
      active,
      snapshot.selectedId,
      'No active missions.',
      true,
    );
    renderDetails(selected);

    refreshBtn.disabled = !snapshot.open;
    acceptBtn.disabled = !selected || Boolean(selected.accepted);
    abortBtn.disabled = !selected || !selected.accepted;

    if (snapshot.lastEvent?.kind) {
      reportStatus(snapshot.lastEvent.kind);
    }

    syncTabVisibility();
  }

  let unsubscribe = null;
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  container.appendChild(root);
  syncTabVisibility();

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    unbindAll(dynamicBindings);
    unbindAll(persistentBindings);
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    } else if (typeof root.remove === 'function') {
      root.remove();
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
