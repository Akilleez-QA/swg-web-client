// Pure-DOM Architect Furniture Placement, Yaw/Pitch/Roll & House Deco Editor panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'items', label: 'Room Items' }),
  Object.freeze({ id: 'transform', label: 'Transform Controls' }),
  Object.freeze({ id: 'io', label: 'Import/Export' }),
]);

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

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

function setAttr(el, name, value) {
  if (typeof el.setAttribute === 'function') {
    el.setAttribute(name, String(value));
  }
}

function fmtNum(v, decimals = 2) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(decimals) : '0.00';
}

function fmtDeg(rad) {
  if (typeof rad !== 'number' || !Number.isFinite(rad)) return '0.0°';
  return `${(rad * RAD_TO_DEG).toFixed(1)}°`;
}

export function mountHouseDecoEditorPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
  const defaultMoveStep =
    typeof opts.moveStep === 'number' && Number.isFinite(opts.moveStep) && opts.moveStep > 0
      ? opts.moveStep
      : 0.5;
  const defaultRotateDeg =
    typeof opts.rotateStepDeg === 'number' && Number.isFinite(opts.rotateStepDeg) && opts.rotateStepDeg > 0
      ? opts.rotateStepDeg
      : 15;

  const root = makeEl(doc, 'div', 'parity-house-deco-panel');
  setData(root, 'parityFeature', 'house-deco-editor');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-house-deco-header');
  const titleEl = makeEl(doc, 'h3', 'parity-house-deco-title', 'House Deco Editor');
  const roomSummaryEl = makeEl(doc, 'div', 'parity-house-deco-summary', 'Room: — | 0 / 0');
  setData(roomSummaryEl, 'role', 'room-summary');
  header.appendChild(titleEl);
  header.appendChild(roomSummaryEl);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'div', 'parity-house-deco-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'parity-house-deco-tab-btn', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);

    const panel = makeEl(doc, 'section', `parity-house-deco-tab-panel parity-house-deco-${tab.id}`);
    setAttr(panel, 'role', 'tabpanel');
    setData(panel, 'tabPanel', tab.id);
    tabPanels.set(tab.id, panel);
  }

  // --- Tab 1: Room Items ---
  const itemsPanel = tabPanels.get('items');
  const placeForm = makeEl(doc, 'div', 'parity-house-deco-place-form');
  const idInput = makeEl(doc, 'input', 'parity-house-deco-input');
  setAttr(idInput, 'type', 'text');
  setAttr(idInput, 'placeholder', 'Item ID (e.g. chair_1)');
  setAttr(idInput, 'aria-label', 'Item ID');
  setData(idInput, 'role', 'place-id');
  const nameInput = makeEl(doc, 'input', 'parity-house-deco-input');
  setAttr(nameInput, 'type', 'text');
  setAttr(nameInput, 'placeholder', 'Display Name');
  setAttr(nameInput, 'aria-label', 'Item Name');
  setData(nameInput, 'role', 'place-name');
  const placeBtn = makeEl(doc, 'button', 'parity-house-deco-place-btn', 'Place Item');
  setAttr(placeBtn, 'type', 'button');
  setData(placeBtn, 'role', 'place-submit');
  placeForm.appendChild(idInput);
  placeForm.appendChild(nameInput);
  placeForm.appendChild(placeBtn);

  const itemsListEl = makeEl(doc, 'div', 'parity-house-deco-items-list');
  setData(itemsListEl, 'role', 'items-list');

  itemsPanel.appendChild(placeForm);
  itemsPanel.appendChild(itemsListEl);

  // --- Tab 2: Transform Controls ---
  const transformPanel = tabPanels.get('transform');
  const selectedReadout = makeEl(doc, 'div', 'parity-house-deco-selected', 'No item selected');
  const boundsReadout = makeEl(doc, 'div', 'parity-house-deco-bounds', 'Bounds: —');
  const commandReadout = makeEl(doc, 'div', 'parity-house-deco-commands', 'Commands: none');
  setData(selectedReadout, 'role', 'selected-readout');
  setData(boundsReadout, 'role', 'bounds-readout');
  setData(commandReadout, 'role', 'command-readout');

  const moveRow = makeEl(doc, 'div', 'parity-house-deco-btn-group');
  const moveButtons = [];
  const moveSpecs = [
    { role: 'move-forward', label: 'Forward (+Z)', dx: 0, dy: 0, dz: 1 },
    { role: 'move-back', label: 'Back (-Z)', dx: 0, dy: 0, dz: -1 },
    { role: 'move-left', label: 'Left (-X)', dx: -1, dy: 0, dz: 0 },
    { role: 'move-right', label: 'Right (+X)', dx: 1, dy: 0, dz: 0 },
    { role: 'move-up', label: 'Up (+Y)', dx: 0, dy: 1, dz: 0 },
    { role: 'move-down', label: 'Down (-Y)', dx: 0, dy: -1, dz: 0 },
  ];
  for (let i = 0; i < moveSpecs.length; i += 1) {
    const spec = moveSpecs[i];
    const btn = makeEl(doc, 'button', 'parity-house-deco-move-btn', spec.label);
    setAttr(btn, 'type', 'button');
    setData(btn, 'role', spec.role);
    moveRow.appendChild(btn);
    moveButtons.push({ btn, spec });
  }

  const rotateRow = makeEl(doc, 'div', 'parity-house-deco-btn-group');
  const rotateButtons = [];
  const rotateSpecs = [
    { role: 'rotate-yaw-neg', label: 'Yaw -', dy: -1, dp: 0, dr: 0 },
    { role: 'rotate-yaw-pos', label: 'Yaw +', dy: 1, dp: 0, dr: 0 },
    { role: 'rotate-pitch-neg', label: 'Pitch -', dy: 0, dp: -1, dr: 0 },
    { role: 'rotate-pitch-pos', label: 'Pitch +', dy: 0, dp: 1, dr: 0 },
    { role: 'rotate-roll-neg', label: 'Roll -', dy: 0, dp: 0, dr: -1 },
    { role: 'rotate-roll-pos', label: 'Roll +', dy: 0, dp: 0, dr: 1 },
  ];
  for (let i = 0; i < rotateSpecs.length; i += 1) {
    const spec = rotateSpecs[i];
    const btn = makeEl(doc, 'button', 'parity-house-deco-rotate-btn', spec.label);
    setAttr(btn, 'type', 'button');
    setData(btn, 'role', spec.role);
    rotateRow.appendChild(btn);
    rotateButtons.push({ btn, spec });
  }

  const historyRow = makeEl(doc, 'div', 'parity-house-deco-btn-group');
  const undoBtn = makeEl(doc, 'button', 'parity-house-deco-undo-btn', 'Undo');
  const redoBtn = makeEl(doc, 'button', 'parity-house-deco-redo-btn', 'Redo');
  setAttr(undoBtn, 'type', 'button');
  setAttr(redoBtn, 'type', 'button');
  setData(undoBtn, 'role', 'undo');
  setData(redoBtn, 'role', 'redo');
  historyRow.appendChild(undoBtn);
  historyRow.appendChild(redoBtn);

  transformPanel.appendChild(selectedReadout);
  transformPanel.appendChild(boundsReadout);
  transformPanel.appendChild(moveRow);
  transformPanel.appendChild(rotateRow);
  transformPanel.appendChild(historyRow);
  transformPanel.appendChild(commandReadout);

  // --- Tab 3: Import/Export ---
  const ioPanel = tabPanels.get('io');
  const ioTextarea = makeEl(doc, 'textarea', 'parity-house-deco-io-text');
  setAttr(ioTextarea, 'aria-label', 'Layout JSON');
  setData(ioTextarea, 'role', 'io-json');
  const ioControls = makeEl(doc, 'div', 'parity-house-deco-btn-group');
  const exportBtn = makeEl(doc, 'button', 'parity-house-deco-export-btn', 'Export Layout');
  const importBtn = makeEl(doc, 'button', 'parity-house-deco-import-btn', 'Import Layout');
  setAttr(exportBtn, 'type', 'button');
  setAttr(importBtn, 'type', 'button');
  setData(exportBtn, 'role', 'export-layout');
  setData(importBtn, 'role', 'import-layout');
  ioControls.appendChild(exportBtn);
  ioControls.appendChild(importBtn);
  ioPanel.appendChild(ioControls);
  ioPanel.appendChild(ioTextarea);

  // --- Shared Status Bar ---
  const statusEl = makeEl(doc, 'div', 'parity-house-deco-status', '');
  setData(statusEl, 'role', 'status');

  root.appendChild(header);
  root.appendChild(tabBar);
  root.appendChild(itemsPanel);
  root.appendChild(transformPanel);
  root.appendChild(ioPanel);
  root.appendChild(statusEl);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  let destroyed = false;
  let activeTab = 'items';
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

  function setStatus(text) {
    statusEl.textContent = String(text ?? '');
  }

  function emitAction(action, result) {
    if (onAction) onAction({ action, result });
  }

  function setActiveTab(tabId) {
    if (!tabButtons.has(tabId)) return;
    activeTab = tabId;
    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
      const panel = tabPanels.get(id);
      if (panel) panel.hidden = !selected;
    }
  }

  for (const [id, btn] of tabButtons) {
    bindListener(btn, 'click', () => {
      if (destroyed) return;
      setActiveTab(id);
    }, staticCleanups);
  }

  bindListener(placeBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.placeItem !== 'function') return;
    const rawId = typeof idInput.value === 'string' ? idInput.value.trim() : '';
    const rawName = typeof nameInput.value === 'string' ? nameInput.value.trim() : '';
    if (!rawId) {
      setStatus('Place failed: item ID required');
      return;
    }
    const res = runtime.placeItem({ id: rawId, name: rawName || rawId });
    setStatus(res?.ok ? `Placed ${res.item.id}` : `Place failed: ${res?.reason ?? 'error'}`);
    if (res?.ok) {
      idInput.value = '';
      nameInput.value = '';
    }
    emitAction('place', res);
  }, staticCleanups);

  for (let i = 0; i < moveButtons.length; i += 1) {
    const { btn, spec } = moveButtons[i];
    bindListener(btn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.moveItem !== 'function') return;
      const selId = lastSnapshot?.selectedId;
      if (!selId) {
        setStatus('Move failed: no item selected');
        return;
      }
      const res = runtime.moveItem(
        selId,
        spec.dx * defaultMoveStep,
        spec.dy * defaultMoveStep,
        spec.dz * defaultMoveStep,
      );
      if (res?.ok) {
        const suffix = res.clamped ? ' (clamped)' : '';
        setStatus(`Moved ${selId}${suffix}`);
      } else {
        setStatus(`Move failed: ${res?.reason ?? 'error'}`);
      }
      emitAction('move', res);
    }, staticCleanups);
  }

  for (let i = 0; i < rotateButtons.length; i += 1) {
    const { btn, spec } = rotateButtons[i];
    bindListener(btn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.rotateItem !== 'function') return;
      const selId = lastSnapshot?.selectedId;
      if (!selId) {
        setStatus('Rotate failed: no item selected');
        return;
      }
      const stepRad = defaultRotateDeg * DEG_TO_RAD;
      const res = runtime.rotateItem(
        selId,
        spec.dy * stepRad,
        spec.dp * stepRad,
        spec.dr * stepRad,
      );
      setStatus(res?.ok ? `Rotated ${selId}` : `Rotate failed: ${res?.reason ?? 'error'}`);
      emitAction('rotate', res);
    }, staticCleanups);
  }

  bindListener(undoBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.undo !== 'function') return;
    const res = runtime.undo();
    setStatus(res?.ok ? 'Undid last change' : `Undo failed: ${res?.reason ?? 'empty_history'}`);
    emitAction('undo', res);
  }, staticCleanups);

  bindListener(redoBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.redo !== 'function') return;
    const res = runtime.redo();
    setStatus(res?.ok ? 'Redid change' : `Redo failed: ${res?.reason ?? 'empty_history'}`);
    emitAction('redo', res);
  }, staticCleanups);

  bindListener(exportBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.exportLayout !== 'function') return;
    const layout = runtime.exportLayout();
    ioTextarea.value = JSON.stringify(layout, null, 2);
    setStatus(`Exported ${layout.items?.length ?? 0} items`);
    emitAction('export', { ok: true, layout });
  }, staticCleanups);

  bindListener(importBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.importLayout !== 'function') return;
    const res = runtime.importLayout(typeof ioTextarea.value === 'string' ? ioTextarea.value : '');
    setStatus(
      res?.ok
        ? `Imported ${res.itemCount} items into ${res.roomId}`
        : `Import failed: ${res?.reason ?? 'error'}`,
    );
    emitAction('import', res);
  }, staticCleanups);

  function renderItems(snap) {
    clearNode(itemsListEl);
    const items = (Array.isArray(snap?.items) ? snap.items : []).filter(
      (it) => it && typeof it === 'object' && !Array.isArray(it),
    );
    if (items.length === 0) {
      itemsListEl.appendChild(makeEl(doc, 'div', 'parity-house-deco-empty', 'Room is empty'));
      return;
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const isSelected = item.id === snap.selectedId;
      const row = makeEl(
        doc,
        'div',
        isSelected ? 'parity-house-deco-item-row is-selected' : 'parity-house-deco-item-row',
      );
      setData(row, 'itemId', item.id);
      setData(row, 'selected', isSelected ? 'true' : 'false');

      const labelBtn = makeEl(
        doc,
        'button',
        'parity-house-deco-select-btn',
        `${item.name} [${item.id}] (${fmtNum(item.x)}, ${fmtNum(item.y)}, ${fmtNum(item.z)})`,
      );
      setAttr(labelBtn, 'type', 'button');
      setData(labelBtn, 'role', 'select-item');
      setData(labelBtn, 'itemId', item.id);
      bindListener(labelBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.selectItem !== 'function') return;
        const res = runtime.selectItem(item.id);
        setStatus(res?.ok ? `Selected ${item.id}` : `Select failed: ${res?.reason ?? 'error'}`);
        emitAction('select', res);
      }, dynamicCleanups);

      const pickupBtn = makeEl(doc, 'button', 'parity-house-deco-pickup-btn', 'Pickup');
      setAttr(pickupBtn, 'type', 'button');
      setData(pickupBtn, 'role', 'pickup-item');
      setData(pickupBtn, 'itemId', item.id);
      bindListener(pickupBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.pickupItem !== 'function') return;
        const res = runtime.pickupItem(item.id);
        setStatus(res?.ok ? `Picked up ${item.id}` : `Pickup failed: ${res?.reason ?? 'error'}`);
        emitAction('pickup', res);
      }, dynamicCleanups);

      row.appendChild(labelBtn);
      row.appendChild(pickupBtn);
      itemsListEl.appendChild(row);
    }
  }

  function renderTransform(snap) {
    const sel = snap?.selectedItem && typeof snap.selectedItem === 'object' && !Array.isArray(snap.selectedItem)
      ? snap.selectedItem
      : null;
    if (sel) {
      selectedReadout.textContent = `${sel.name} [${sel.id}] | pos (${fmtNum(sel.x)}, ${fmtNum(sel.y)}, ${fmtNum(sel.z)}) | rot (${fmtDeg(sel.yaw)}, ${fmtDeg(sel.pitch)}, ${fmtDeg(sel.roll)})`;
    } else {
      selectedReadout.textContent = 'No item selected';
    }

    const b = snap?.bounds && typeof snap.bounds === 'object' && !Array.isArray(snap.bounds)
      ? snap.bounds
      : null;
    boundsReadout.textContent = b
      ? `Bounds: X[${fmtNum(b.minX)}..${fmtNum(b.maxX)}] Y[${fmtNum(b.minY)}..${fmtNum(b.maxY)}] Z[${fmtNum(b.minZ)}..${fmtNum(b.maxZ)}]`
      : 'Bounds: —';

    const hasSelection = Boolean(sel);
    for (let i = 0; i < moveButtons.length; i += 1) {
      moveButtons[i].btn.disabled = !hasSelection;
    }
    for (let i = 0; i < rotateButtons.length; i += 1) {
      rotateButtons[i].btn.disabled = !hasSelection;
    }

    undoBtn.disabled = !snap?.canUndo;
    redoBtn.disabled = !snap?.canRedo;

    const cmds = Array.isArray(snap?.lastCommands) ? snap.lastCommands : [];
    commandReadout.textContent = cmds.length > 0 ? `Commands: ${cmds.join(' | ')}` : 'Commands: none';
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw =
      snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    const snap = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    lastSnapshot = snap;
    clearDynamicListeners();
    roomSummaryEl.textContent = `Room: ${snap.roomId ?? '—'} | ${snap.itemCount ?? 0} / ${snap.maxItems ?? 0} | Tag: ${snap.buildingTag ?? '—'}`;
    renderItems(snap);
    renderTransform(snap);
  }

  setActiveTab(activeTab);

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
