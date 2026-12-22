// Pure-DOM Interior Cells, Portal Traversal & Ground Kinematics panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.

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
  if (el.dataset) {
    el.dataset[key] = String(value);
  }
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function fmtCoord(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '0.00';
}

function fmtPos(pos) {
  if (!pos) return '(0.00, 0.00, 0.00)';
  return `(${fmtCoord(pos.x)}, ${fmtCoord(pos.y)}, ${fmtCoord(pos.z)})`;
}

function makeSection(doc, name, headingText) {
  const section = makeEl(doc, 'section', `parity-interior-section parity-interior-${name}`);
  setData(section, 'section', name);
  const heading = makeEl(doc, 'h3', 'parity-interior-heading', headingText);
  const body = makeEl(doc, 'div', 'parity-interior-body');
  section.appendChild(heading);
  section.appendChild(body);
  return { section, body };
}

export function mountInteriorCellsPortalPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;

  const root = makeEl(doc, 'div', 'parity-interior-panel');
  setData(root, 'parityFeature', 'interior-cells-portal');

  // --- Header / Location & Exit ---
  const locationSec = makeSection(doc, 'location', 'Interior Location');
  const locationLabel = makeEl(doc, 'div', 'parity-interior-location-label', 'World (Outdoor)');
  const accessBadge = makeEl(doc, 'span', 'parity-interior-badge', 'OPEN');
  const exitBtn = makeEl(doc, 'button', 'parity-interior-exit-btn', 'Exit to World');
  if (typeof exitBtn.setAttribute === 'function') {
    exitBtn.setAttribute('type', 'button');
  }
  const actionStatus = makeEl(doc, 'div', 'parity-interior-status', '');
  setData(locationLabel, 'role', 'location-label');
  setData(accessBadge, 'role', 'access-badge');
  setData(exitBtn, 'role', 'exit-world');
  setData(actionStatus, 'role', 'action-status');
  locationSec.body.appendChild(locationLabel);
  locationSec.body.appendChild(accessBadge);
  locationSec.body.appendChild(exitBtn);
  locationSec.body.appendChild(actionStatus);

  // --- Position & Kinematics Readout ---
  const posSec = makeSection(doc, 'position', 'Position & Kinematics');
  const localPosEl = makeEl(doc, 'div', 'parity-interior-local-pos', 'Local: (0.00, 0.00, 0.00)');
  const worldPosEl = makeEl(doc, 'div', 'parity-interior-world-pos', 'World: (0.00, 0.00, 0.00)');
  const kinMetaEl = makeEl(doc, 'div', 'parity-interior-kin-meta', 'Yaw: 0.00 rad | Grounded | Jumps: 0');
  const camMetaEl = makeEl(doc, 'div', 'parity-interior-cam-meta', 'Camera: dist 0.00m | pitch 0.00');
  setData(localPosEl, 'role', 'local-position');
  setData(worldPosEl, 'role', 'world-position');
  setData(kinMetaEl, 'role', 'kinematics-meta');
  setData(camMetaEl, 'role', 'camera-meta');
  posSec.body.appendChild(localPosEl);
  posSec.body.appendChild(worldPosEl);
  posSec.body.appendChild(kinMetaEl);
  posSec.body.appendChild(camMetaEl);

  // --- Building & Cell Graph Selector ---
  const graphSec = makeSection(doc, 'graph', 'Buildings & Cells');
  const buildingListEl = makeEl(doc, 'div', 'parity-interior-buildings');
  const cellListEl = makeEl(doc, 'div', 'parity-interior-cells');
  setData(buildingListEl, 'role', 'building-list');
  setData(cellListEl, 'role', 'cell-list');
  graphSec.body.appendChild(buildingListEl);
  graphSec.body.appendChild(cellListEl);

  // --- Portals & Ignore-Intersect ---
  const portalSec = makeSection(doc, 'portals', 'Portals & Colliders');
  const portalListEl = makeEl(doc, 'div', 'parity-interior-portals');
  const ignoreEl = makeEl(doc, 'div', 'parity-interior-ignore', 'Ignore Intersect: none');
  const statsEl = makeEl(doc, 'div', 'parity-interior-stats', '');
  setData(portalListEl, 'role', 'portal-list');
  setData(ignoreEl, 'role', 'ignore-intersect');
  setData(statsEl, 'role', 'stats');
  portalSec.body.appendChild(portalListEl);
  portalSec.body.appendChild(ignoreEl);
  portalSec.body.appendChild(statsEl);

  // --- Recent History ---
  const historySec = makeSection(doc, 'history', 'Recent Events');
  const historyListEl = makeEl(doc, 'ul', 'parity-interior-history');
  setData(historyListEl, 'role', 'history-list');
  historySec.body.appendChild(historyListEl);

  root.appendChild(locationSec.section);
  root.appendChild(posSec.section);
  root.appendChild(graphSec.section);
  root.appendChild(portalSec.section);
  root.appendChild(historySec.section);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  let destroyed = false;
  let selectedBuildingId = null;
  let lastSnapshot = null;
  const dynamicCleanups = [];
  const staticCleanups = [];

  function bindListener(el, type, handler, bucket) {
    if (!el || typeof el.addEventListener !== 'function') return;
    el.addEventListener(type, handler);
    bucket.push(() => {
      if (typeof el.removeEventListener === 'function') {
        el.removeEventListener(type, handler);
      }
    });
  }

  function clearDynamicListeners() {
    while (dynamicCleanups.length > 0) {
      const fn = dynamicCleanups.pop();
      fn();
    }
  }

  function handleExitClick() {
    if (destroyed || !runtime || typeof runtime.exitToWorld !== 'function') return;
    const res = runtime.exitToWorld();
    actionStatus.textContent = res?.ok ? 'Exited to World' : `Exit failed: ${res?.reason ?? 'error'}`;
    if (onAction) onAction({ action: 'exit', result: res });
  }

  bindListener(exitBtn, 'click', handleExitClick, staticCleanups);

  function renderLocation(snap) {
    const inInterior = Boolean(snap?.inInterior);
    if (inInterior) {
      const bLabel = snap.buildingName || snap.buildingId || 'Interior';
      const cLabel = snap.cellName || snap.cellId || '?';
      locationLabel.textContent = `${bLabel} / ${cLabel} [${snap.cellId}]`;
    } else {
      locationLabel.textContent = 'World (Outdoor) [0]';
    }

    let badgeText = 'OPEN';
    let badgeState = 'open';
    if (snap?.stats?.accessRevoked) {
      badgeText = 'REVOKED';
      badgeState = 'revoked';
    } else if (snap?.cellLocked) {
      badgeText = 'LOCKED';
      badgeState = 'locked';
    } else if (snap?.cellAllowed === false) {
      badgeText = 'DENIED';
      badgeState = 'denied';
    }
    accessBadge.textContent = badgeText;
    setData(accessBadge, 'state', badgeState);

    exitBtn.disabled = !inInterior;
    if (typeof exitBtn.setAttribute === 'function') {
      exitBtn.setAttribute('aria-disabled', inInterior ? 'false' : 'true');
    }
  }

  function renderPosition(snap) {
    localPosEl.textContent = `Local: ${fmtPos(snap?.localPosition)}`;
    worldPosEl.textContent = `World: ${fmtPos(snap?.worldPosition)}`;

    const yawStr = fmtCoord(snap?.yaw);
    const groundStr = snap?.grounded ? 'Grounded' : 'Airborne';
    const seatedStr = snap?.seated?.active ? ` | Seated (${snap.seated.chairCellId})` : '';
    const jumps = snap?.stats?.jumpCount ?? 0;
    kinMetaEl.textContent = `Yaw: ${yawStr} rad | ${groundStr} | Jumps: ${jumps}${seatedStr}`;

    const cam = snap?.cameraPose && typeof snap.cameraPose === 'object' ? snap.cameraPose : null;
    if (cam) {
      const clamped = cam.terrainClamped ? ' | Clamped' : '';
      camMetaEl.textContent = `Camera: dist ${fmtCoord(cam.distance)}m | pitch ${fmtCoord(cam.effectivePitch)}${clamped}`;
    } else {
      camMetaEl.textContent = 'Camera: unavailable';
    }
  }

  function renderGraph(snap) {
    clearNode(buildingListEl);
    clearNode(cellListEl);

    const buildings = Array.isArray(snap?.buildings)
      ? snap.buildings.filter((b) => b && typeof b === 'object')
      : [];
    if (buildings.length === 0) {
      buildingListEl.appendChild(makeEl(doc, 'div', 'parity-interior-empty', 'No buildings registered'));
      return;
    }

    if (!selectedBuildingId || !buildings.some((b) => b.id === selectedBuildingId)) {
      selectedBuildingId = snap?.buildingId && buildings.some((b) => b.id === snap.buildingId)
        ? snap.buildingId
        : buildings[0].id;
    }

    for (let i = 0; i < buildings.length; i += 1) {
      const b = buildings[i];
      const lockMark = b.doorLocked ? ' [LOCKED]' : '';
      const cellCount = Array.isArray(b.cells) ? b.cells.length : 0;
      const btn = makeEl(
        doc,
        'button',
        `parity-interior-building-btn${b.id === selectedBuildingId ? ' is-selected' : ''}`,
        `${b.name} (${cellCount})${lockMark}`,
      );
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('type', 'button');
        btn.setAttribute('aria-pressed', b.id === selectedBuildingId ? 'true' : 'false');
      }
      setData(btn, 'buildingId', b.id);
      bindListener(btn, 'click', () => {
        if (destroyed) return;
        selectedBuildingId = b.id;
        if (lastSnapshot) {
          clearDynamicListeners();
          renderGraph(lastSnapshot);
          renderPortals(lastSnapshot);
        }
      }, dynamicCleanups);
      buildingListEl.appendChild(btn);
    }

    const activeBuilding = buildings.find((b) => b.id === selectedBuildingId);
    if (!activeBuilding) return;

    const cells = Array.isArray(activeBuilding.cells) ? activeBuilding.cells : [];
    if (cells.length === 0) {
      cellListEl.appendChild(makeEl(doc, 'div', 'parity-interior-empty', 'No cells in building'));
      return;
    }

    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (!cell || typeof cell !== 'object') continue;
      const isCurrent = snap?.cellId === cell.id;
      const row = makeEl(doc, 'div', `parity-interior-cell-row${isCurrent ? ' is-current' : ''}`);
      setData(row, 'cellId', cell.id);

      const title = makeEl(doc, 'span', 'parity-interior-cell-name', `${cell.name} [${cell.id}]`);
      let permState = 'allowed';
      let permText = 'ALLOWED';
      if (cell.allowed === false) {
        permState = 'denied';
        permText = 'DENIED';
      } else if (cell.locked || activeBuilding.doorLocked) {
        permState = 'locked';
        permText = 'LOCKED';
      }
      const badge = makeEl(doc, 'span', 'parity-interior-cell-badge', permText);
      setData(badge, 'role', 'cell-lock-badge');
      setData(badge, 'state', permState);

      const exitsText = Array.isArray(cell.exits) && cell.exits.length > 0
        ? `Exits: ${cell.exits.join(', ')}`
        : 'Exits: none';
      const exitsEl = makeEl(doc, 'span', 'parity-interior-cell-exits', exitsText);

      const enterBtn = makeEl(doc, 'button', 'parity-interior-enter-btn', isCurrent ? 'Current' : 'Enter');
      if (typeof enterBtn.setAttribute === 'function') {
        enterBtn.setAttribute('type', 'button');
      }
      enterBtn.disabled = isCurrent;
      setData(enterBtn, 'role', 'enter-cell');
      setData(enterBtn, 'cellId', cell.id);
      bindListener(enterBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.enterCell !== 'function') return;
        const res = runtime.enterCell(activeBuilding.id, cell.id);
        actionStatus.textContent = res?.ok
          ? `Entered ${cell.name}`
          : `Denied: ${res?.reason ?? 'blocked'}`;
        if (onAction) onAction({ action: 'enter', buildingId: activeBuilding.id, cellId: cell.id, result: res });
      }, dynamicCleanups);

      row.appendChild(title);
      row.appendChild(badge);
      row.appendChild(exitsEl);
      row.appendChild(enterBtn);
      cellListEl.appendChild(row);
    }
  }

  function renderPortals(snap) {
    clearNode(portalListEl);
    const buildings = Array.isArray(snap?.buildings) ? snap.buildings : [];
    const activeBuilding = buildings.find((b) => b && typeof b === 'object' && b.id === selectedBuildingId) ?? null;
    const portals = activeBuilding && Array.isArray(activeBuilding.portals) ? activeBuilding.portals : [];

    if (portals.length === 0) {
      portalListEl.appendChild(makeEl(doc, 'div', 'parity-interior-empty', 'No portals'));
    } else {
      for (let i = 0; i < portals.length; i += 1) {
        const p = portals[i];
        if (!p || typeof p !== 'object') continue;
        const arrow = p.bidirectional ? '↔' : '→';
        const state = p.locked ? 'LOCKED' : 'OPEN';
        const line = makeEl(
          doc,
          'div',
          'parity-interior-portal-row',
          `${p.id}: ${p.fromCellId} ${arrow} ${p.toCellId} (r=${fmtCoord(p.radius)}m) [${state}]`,
        );
        setData(line, 'portalId', p.id);
        setData(line, 'state', p.locked ? 'locked' : 'open');
        portalListEl.appendChild(line);
      }
    }

    const ignores = Array.isArray(snap?.ignoreIntersectIds) ? snap.ignoreIntersectIds : [];
    ignoreEl.textContent = ignores.length > 0
      ? `Ignore Intersect: ${ignores.join(', ')}`
      : 'Ignore Intersect: none';

    const st = snap?.stats && typeof snap.stats === 'object' ? snap.stats : {};
    statsEl.textContent = `Pkts: ${st.packetsApplied ?? 0} | Msgs: ${st.messagesApplied ?? 0} | Portals: ${st.portalTraversals ?? 0} (blk ${st.portalBlocked ?? 0}) | Stale: ${st.staleTransformsRejected ?? 0} | Ack: ${st.teleportAckCount ?? 0}`;
  }

  function renderHistory(snap) {
    clearNode(historyListEl);
    const items = Array.isArray(snap?.history) ? snap.history : [];
    const tail = items.slice(-8).reverse();
    if (tail.length === 0) {
      historyListEl.appendChild(makeEl(doc, 'li', 'parity-interior-empty', 'No events yet'));
      return;
    }
    for (let i = 0; i < tail.length; i += 1) {
      const h = tail[i];
      if (!h || typeof h !== 'object') continue;
      historyListEl.appendChild(
        makeEl(doc, 'li', 'parity-interior-history-item', `#${h.seq} ${h.kind}: ${h.detail}`),
      );
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    if (!raw || typeof raw !== 'object') return;
    const snap = raw;
    lastSnapshot = snap;
    clearDynamicListeners();
    renderLocation(snap);
    renderPosition(snap);
    renderGraph(snap);
    renderPortals(snap);
    renderHistory(snap);
  }

  let unsubscribe = null;
  if (opts.autoSubscribe !== false && runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    while (staticCleanups.length > 0) {
      const fn = staticCleanups.pop();
      fn();
    }
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
