// Pure-DOM Live Inventory, Equipment Paperdoll & Container Tree UI panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.

const UI_TABS = Object.freeze([
  { id: 'inventory', label: 'Inventory' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'containers', label: 'Containers' },
  { id: 'bank-datapad', label: 'Bank/Datapad' },
]);

const PAPERDOLL_SLOT_LABELS = Object.freeze([
  ['hat', 'Hat'],
  ['chest', 'Chest'],
  ['legs', 'Legs'],
  ['feet', 'Feet'],
  ['hands', 'Hands'],
  ['weapon', 'Weapon'],
  ['backpack', 'Backpack'],
  ['utility', 'Utility'],
  ['ring', 'Ring'],
  ['necklace', 'Necklace'],
  ['wrist', 'Wrist'],
  ['shirt', 'Shirt'],
  ['pants', 'Pants'],
  ['robe', 'Robe'],
  ['cloak', 'Cloak'],
  ['earring', 'Earring'],
]);

const TYPE_OPTIONS = Object.freeze([
  ['', 'All types'],
  ['weapon', 'Weapon'],
  ['armor', 'Armor'],
  ['clothing', 'Clothing'],
  ['container', 'Container'],
  ['consumable', 'Consumable'],
  ['resource', 'Resource'],
  ['tool', 'Tool'],
  ['misc', 'Misc'],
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
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function makeButton(doc, className, label, role, handler, bucket) {
  const btn = makeEl(doc, 'button', className, label);
  if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
  if (role) setData(btn, 'role', role);
  if (typeof handler === 'function' && typeof btn.addEventListener === 'function') {
    btn.addEventListener('click', handler);
    if (typeof btn.removeEventListener === 'function' && bucket) {
      bucket.push({ node: btn, event: 'click', handler });
    }
  }
  return btn;
}

function safePercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatActionOutcome(res, label) {
  if (!res || typeof res !== 'object') return `${label}: ignored`;
  if (!res.ok) return `${label} rejected (${res.code ?? 'error'}): ${res.error ?? 'failed'}`;
  if (res.command) {
    const c = res.command;
    const detail = c.slot ? ` -> ${c.slot}` : (c.destContainerId ? ` -> ${c.destContainerId}` : '');
    return `${label} queued (#${c.seq}): ${c.itemId ?? c.itemKey}${detail}`;
  }
  return `${label}: ok`;
}

export function mountInventoryPaperdollPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
  const persistentListeners = [];
  let dynamicListeners = [];
  let activeTab = 'inventory';
  let latestSnap = null;
  let destroyed = false;

  function clearDynamicListeners() {
    for (let i = 0; i < dynamicListeners.length; i += 1) {
      const { node, event, handler } = dynamicListeners[i];
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    dynamicListeners = [];
  }

  function clearPersistentListeners() {
    for (let i = 0; i < persistentListeners.length; i += 1) {
      const { node, event, handler } = persistentListeners[i];
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    persistentListeners.length = 0;
  }

  function bind(node, event, handler, bucket = persistentListeners) {
    if (typeof node?.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    bucket.push({ node, event, handler });
  }

  function emitAction(label, res) {
    statusLine.textContent = formatActionOutcome(res, label);
    if (onAction) onAction(res);
  }

  const root = makeEl(doc, 'div', 'parity-inventory-paperdoll-panel');
  setData(root, 'parityFeature', 'inventory-paperdoll');

  // Header
  const header = makeEl(doc, 'header', 'pip-header');
  const titleEl = makeEl(doc, 'h2', 'pip-title', opts.title || 'Inventory & Paperdoll');
  const statusLine = makeEl(doc, 'div', 'pip-action-status', 'Ready');
  setData(statusLine, 'role', 'action-status');
  header.appendChild(titleEl);
  header.appendChild(statusLine);
  root.appendChild(header);

  // Capacity & Encumbrance meters
  const metersRow = makeEl(doc, 'div', 'pip-meters');
  const capWrap = makeEl(doc, 'div', 'pip-meter pip-capacity-meter');
  setData(capWrap, 'role', 'capacity-bar');
  const capLabel = makeEl(doc, 'span', 'pip-meter-label', 'Capacity: 0 / 80 (0.0%)');
  setData(capLabel, 'role', 'capacity-label');
  const capTrack = makeEl(doc, 'div', 'pip-bar-track');
  const capFill = makeEl(doc, 'div', 'pip-bar-fill');
  setData(capFill, 'role', 'capacity-fill');
  capTrack.appendChild(capFill);
  capWrap.appendChild(capLabel);
  capWrap.appendChild(capTrack);

  const encWrap = makeEl(doc, 'div', 'pip-meter pip-encumbrance-meter');
  const encLabel = makeEl(doc, 'span', 'pip-meter-label', 'Encumbrance: 0 / 100 (none)');
  setData(encLabel, 'role', 'encumbrance-label');
  const encTrack = makeEl(doc, 'div', 'pip-bar-track');
  const encFill = makeEl(doc, 'div', 'pip-bar-fill');
  setData(encFill, 'role', 'encumbrance-fill');
  encTrack.appendChild(encFill);
  encWrap.appendChild(encLabel);
  encWrap.appendChild(encTrack);

  metersRow.appendChild(capWrap);
  metersRow.appendChild(encWrap);
  root.appendChild(metersRow);

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'pip-tab-bar');
  setData(tabBar, 'role', 'tab-bar');
  const tabButtons = new Map();
  for (const tab of UI_TABS) {
    const btn = makeButton(
      doc,
      'pip-tab-btn',
      tab.label,
      'tab-button',
      () => {
        activeTab = tab.id;
        syncTabVisibility();
        if (latestSnap) renderBody(latestSnap);
      },
      persistentListeners,
    );
    setData(btn, 'tab', tab.id);
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  root.appendChild(tabBar);

  // Search & Type filter controls
  const filterRow = makeEl(doc, 'div', 'pip-filter-row');
  const searchInput = makeEl(doc, 'input', 'pip-search-input');
  searchInput.value = '';
  if (typeof searchInput.setAttribute === 'function') {
    searchInput.setAttribute('type', 'search');
    searchInput.setAttribute('placeholder', 'Search items...');
    searchInput.setAttribute('aria-label', 'Search inventory items');
  }
  setData(searchInput, 'role', 'search-input');
  bind(searchInput, 'input', () => {
    if (runtime && typeof runtime.setFilter === 'function') {
      runtime.setFilter({ query: String(searchInput.value ?? '') });
    }
  });

  const typeSelect = makeEl(doc, 'select', 'pip-type-filter');
  if (typeof typeSelect.setAttribute === 'function') {
    typeSelect.setAttribute('aria-label', 'Filter by item type');
  }
  setData(typeSelect, 'role', 'type-filter');
  for (const [val, label] of TYPE_OPTIONS) {
    const optEl = makeEl(doc, 'option', '', label);
    optEl.value = val;
    typeSelect.appendChild(optEl);
  }
  bind(typeSelect, 'change', () => {
    if (runtime && typeof runtime.setFilter === 'function') {
      runtime.setFilter({ type: String(typeSelect.value ?? '') });
    }
  });

  filterRow.appendChild(searchInput);
  filterRow.appendChild(typeSelect);
  root.appendChild(filterRow);

  // Tab body sections
  const inventorySec = makeEl(doc, 'section', 'pip-tab-panel pip-panel-inventory');
  setData(inventorySec, 'panel', 'inventory');
  const inventoryList = makeEl(doc, 'div', 'pip-item-list');
  setData(inventoryList, 'role', 'inventory-list');
  inventorySec.appendChild(inventoryList);

  const equipmentSec = makeEl(doc, 'section', 'pip-tab-panel pip-panel-equipment');
  setData(equipmentSec, 'panel', 'equipment');
  const paperdollGrid = makeEl(doc, 'div', 'pip-paperdoll-grid');
  setData(paperdollGrid, 'role', 'paperdoll-grid');
  equipmentSec.appendChild(paperdollGrid);

  const containersSec = makeEl(doc, 'section', 'pip-tab-panel pip-panel-containers');
  setData(containersSec, 'panel', 'containers');
  const containerTreeEl = makeEl(doc, 'div', 'pip-container-tree');
  setData(containerTreeEl, 'role', 'container-tree');
  containersSec.appendChild(containerTreeEl);

  const bankDatapadSec = makeEl(doc, 'section', 'pip-tab-panel pip-panel-bank-datapad');
  setData(bankDatapadSec, 'panel', 'bank-datapad');
  const bankHeading = makeEl(doc, 'h3', 'pip-subheading', 'Bank');
  setData(bankHeading, 'role', 'bank-heading');
  const bankList = makeEl(doc, 'div', 'pip-item-list');
  setData(bankList, 'role', 'bank-list');
  const datapadHeading = makeEl(doc, 'h3', 'pip-subheading', 'Datapad');
  setData(datapadHeading, 'role', 'datapad-heading');
  const datapadList = makeEl(doc, 'div', 'pip-item-list');
  setData(datapadList, 'role', 'datapad-list');
  bankDatapadSec.appendChild(bankHeading);
  bankDatapadSec.appendChild(bankList);
  bankDatapadSec.appendChild(datapadHeading);
  bankDatapadSec.appendChild(datapadList);

  root.appendChild(inventorySec);
  root.appendChild(equipmentSec);
  root.appendChild(containersSec);
  root.appendChild(bankDatapadSec);

  // Selected item action toolbar
  const actionBar = makeEl(doc, 'footer', 'pip-action-bar');
  setData(actionBar, 'role', 'action-bar');
  const selectedLabel = makeEl(doc, 'span', 'pip-selected-label', 'No item selected');
  setData(selectedLabel, 'role', 'selected-label');

  const slotSelect = makeEl(doc, 'select', 'pip-slot-select');
  setData(slotSelect, 'role', 'slot-select');
  for (const [id, label] of PAPERDOLL_SLOT_LABELS) {
    const optEl = makeEl(doc, 'option', '', label);
    optEl.value = id;
    slotSelect.appendChild(optEl);
  }

  const destSelect = makeEl(doc, 'select', 'pip-dest-select');
  setData(destSelect, 'role', 'dest-select');

  const equipBtn = makeButton(doc, 'pip-btn', 'Equip', 'equip-button', () => {
    if (!latestSnap?.selectedItemId || !runtime?.buildEquipItem) return;
    const slot = String(slotSelect.value || '');
    emitAction('Equip', runtime.buildEquipItem(latestSnap.selectedItemId, slot || undefined));
  }, persistentListeners);

  const unequipBtn = makeButton(doc, 'pip-btn', 'Unequip', 'unequip-button', () => {
    if (!latestSnap?.selectedItemId || !runtime?.buildUnequipItem) return;
    emitAction('Unequip', runtime.buildUnequipItem(latestSnap.selectedItemId));
  }, persistentListeners);

  const moveBtn = makeButton(doc, 'pip-btn', 'Move', 'move-button', () => {
    if (!latestSnap?.selectedItemId || !runtime?.buildMoveItem) return;
    const dest = String(destSelect.value || latestSnap.inventoryId || 'bag');
    emitAction('Move', runtime.buildMoveItem(latestSnap.selectedItemId, dest));
  }, persistentListeners);

  const dropBtn = makeButton(doc, 'pip-btn pip-btn-danger', 'Drop', 'drop-button', () => {
    if (!latestSnap?.selectedItemId || !runtime?.buildDropItem) return;
    emitAction('Drop', runtime.buildDropItem(latestSnap.selectedItemId));
  }, persistentListeners);

  actionBar.appendChild(selectedLabel);
  actionBar.appendChild(slotSelect);
  actionBar.appendChild(destSelect);
  actionBar.appendChild(equipBtn);
  actionBar.appendChild(unequipBtn);
  actionBar.appendChild(moveBtn);
  actionBar.appendChild(dropBtn);
  root.appendChild(actionBar);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  const panels = new Map([
    ['inventory', inventorySec],
    ['equipment', equipmentSec],
    ['containers', containersSec],
    ['bank-datapad', bankDatapadSec],
  ]);

  function syncTabVisibility() {
    for (const [id, btn] of tabButtons) {
      const isActive = id === activeTab;
      setData(btn, 'active', isActive ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      }
    }
    for (const [id, sec] of panels) {
      const isActive = id === activeTab;
      setData(sec, 'active', isActive ? 'true' : 'false');
      if (sec.style) {
        sec.style.display = isActive ? '' : 'none';
      }
    }
  }

  function renderMeters(snap) {
    const inv = snap?.capacity?.inventory && typeof snap.capacity.inventory === 'object'
      ? snap.capacity.inventory
      : { used: 0, max: 80, percent: 0, overfilled: false };
    const invPct = safePercent(inv.percent);
    capLabel.textContent = `Capacity: ${inv.used} / ${inv.max} (${invPct.toFixed(1)}%)${inv.overfilled ? ' OVERFILLED' : ''}`;
    setData(capFill, 'percent', invPct.toFixed(1));
    setData(capFill, 'overfilled', inv.overfilled ? 'true' : 'false');
    if (capFill.style) capFill.style.width = `${invPct.toFixed(1)}%`;

    const enc = snap?.encumbrance && typeof snap.encumbrance === 'object'
      ? snap.encumbrance
      : { carriedWeight: 0, maxWeight: 100, percent: 0, level: 'none' };
    const encPct = safePercent(enc.percent);
    encLabel.textContent = `Encumbrance: ${enc.carriedWeight} / ${enc.maxWeight} (${enc.level})`;
    setData(encFill, 'level', enc.level);
    setData(encFill, 'percent', encPct.toFixed(1));
    if (encFill.style) encFill.style.width = `${encPct.toFixed(1)}%`;
  }

  function renderItemRow(item, selectedId) {
    if (!item || typeof item !== 'object') return null;
    const row = makeEl(doc, 'div', 'pip-item-row');
    setData(row, 'role', 'item-row');
    setData(row, 'itemId', item.id);
    if (selectedId === item.id) setData(row, 'selected', 'true');

    const nameBtn = makeButton(
      doc,
      'pip-item-select-btn',
      `${item.name} [${item.type}] vol:${item.volume} qty:${item.quantity}`,
      'item-select-button',
      () => {
        if (runtime && typeof runtime.selectItem === 'function') {
          runtime.selectItem(item.id);
        }
      },
      dynamicListeners,
    );
    setData(nameBtn, 'itemId', item.id);
    row.appendChild(nameBtn);

    if (item.slot) {
      const slotBadge = makeEl(doc, 'span', 'pip-slot-badge', `Equipped: ${item.slot}`);
      row.appendChild(slotBadge);
    }

    if (item.container) {
      const toggleBtn = makeButton(
        doc,
        'pip-btn pip-btn-sm',
        item.open ? 'Close' : 'Open',
        item.open ? 'close-container-button' : 'open-container-button',
        () => {
          if (!runtime) return;
          if (item.open && typeof runtime.closeContainer === 'function') {
            emitAction('Close', runtime.closeContainer(item.id));
          } else if (typeof runtime.openContainer === 'function') {
            emitAction('Open', runtime.openContainer(item.id));
          }
        },
        dynamicListeners,
      );
      setData(toggleBtn, 'containerId', item.id);
      row.appendChild(toggleBtn);
    }

    return row;
  }

  function renderInventoryList(snap) {
    clearNode(inventoryList);
    const items = Array.isArray(snap?.filteredItems) ? snap.filteredItems : [];
    if (items.length === 0) {
      inventoryList.appendChild(makeEl(doc, 'div', 'pip-empty', 'No matching items'));
      return;
    }
    for (let i = 0; i < items.length; i += 1) {
      const row = renderItemRow(items[i], snap.selectedItemId);
      if (row) inventoryList.appendChild(row);
    }
  }

  function renderPaperdoll(snap) {
    clearNode(paperdollGrid);
    const equipment = snap?.equipment && typeof snap.equipment === 'object' ? snap.equipment : {};
    for (const [slotId, slotLabel] of PAPERDOLL_SLOT_LABELS) {
      const cell = makeEl(doc, 'div', 'pip-paperdoll-slot');
      setData(cell, 'role', 'paperdoll-slot');
      setData(cell, 'slot', slotId);

      const equipped = equipment[slotId] && typeof equipment[slotId] === 'object' ? equipment[slotId] : null;
      const head = makeEl(doc, 'span', 'pip-slot-label', slotLabel);
      const val = makeEl(doc, 'span', 'pip-slot-item', equipped ? equipped.name : 'Empty');
      setData(val, 'role', 'paperdoll-slot-value');
      setData(val, 'slot', slotId);
      cell.appendChild(head);
      cell.appendChild(val);

      if (equipped) {
        const unBtn = makeButton(
          doc,
          'pip-btn pip-btn-sm',
          'Unequip',
          'slot-unequip-button',
          () => {
            if (runtime && typeof runtime.buildUnequipItem === 'function') {
              emitAction('Unequip', runtime.buildUnequipItem(equipped.id));
            }
          },
          dynamicListeners,
        );
        setData(unBtn, 'itemId', equipped.id);
        cell.appendChild(unBtn);
      }

      paperdollGrid.appendChild(cell);
    }
  }

  function appendTreeNode(node, parentEl) {
    if (!node || typeof node !== 'object') return;
    const row = makeEl(doc, 'div', 'pip-tree-node');
    setData(row, 'role', 'tree-node');
    setData(row, 'containerId', node.id);
    setData(row, 'depth', node.depth);
    if (row.style) row.style.paddingLeft = `${Math.min(node.depth, 10) * 16}px`;

    const cap = node.capacity && typeof node.capacity === 'object' ? node.capacity : { used: 0, max: 0, percent: 0 };
    const label = makeEl(
      doc,
      'span',
      'pip-tree-label',
      `${node.name} (${cap.used}/${cap.max}, ${node.itemCount} items)`,
    );
    row.appendChild(label);

    const isOpen = Boolean(node.open);
    const toggleBtn = makeButton(
      doc,
      'pip-btn pip-btn-sm',
      isOpen ? 'Close' : 'Open',
      'tree-toggle-button',
      () => {
        if (!runtime) return;
        if (isOpen && typeof runtime.closeContainer === 'function') {
          emitAction('Close', runtime.closeContainer(node.id));
        } else if (typeof runtime.openContainer === 'function') {
          emitAction('Open', runtime.openContainer(node.id));
        }
      },
      dynamicListeners,
    );
    setData(toggleBtn, 'containerId', node.id);
    row.appendChild(toggleBtn);
    parentEl.appendChild(row);

    const children = Array.isArray(node.containers) ? node.containers : [];
    for (let i = 0; i < children.length; i += 1) {
      appendTreeNode(children[i], parentEl);
    }
  }

  function renderContainerTree(snap) {
    clearNode(containerTreeEl);
    const roots = Array.isArray(snap?.containerTree) ? snap.containerTree : [];
    if (roots.length === 0) {
      containerTreeEl.appendChild(makeEl(doc, 'div', 'pip-empty', 'No containers'));
      return;
    }
    for (let i = 0; i < roots.length; i += 1) {
      appendTreeNode(roots[i], containerTreeEl);
    }
  }

  function renderBankDatapad(snap) {
    const bankCap = snap?.capacity?.bank && typeof snap.capacity.bank === 'object' ? snap.capacity.bank : { used: 0, max: 100 };
    const dpCap = snap?.capacity?.datapad && typeof snap.capacity.datapad === 'object' ? snap.capacity.datapad : { used: 0, max: 100 };
    bankHeading.textContent = `Bank (${bankCap.used}/${bankCap.max}) — ${snap?.bankBalance ?? 0} cr`;
    datapadHeading.textContent = `Datapad (${dpCap.used}/${dpCap.max})`;

    clearNode(bankList);
    const bankItems = Array.isArray(snap?.bankItems) ? snap.bankItems : [];
    if (bankItems.length === 0) {
      bankList.appendChild(makeEl(doc, 'div', 'pip-empty', 'Bank is empty'));
    } else {
      for (let i = 0; i < bankItems.length; i += 1) {
        const row = renderItemRow(bankItems[i], snap.selectedItemId);
        if (row) bankList.appendChild(row);
      }
    }

    clearNode(datapadList);
    const dpItems = Array.isArray(snap?.datapadItems) ? snap.datapadItems : [];
    if (dpItems.length === 0) {
      datapadList.appendChild(makeEl(doc, 'div', 'pip-empty', 'Datapad is empty'));
    } else {
      for (let i = 0; i < dpItems.length; i += 1) {
        const row = renderItemRow(dpItems[i], snap.selectedItemId);
        if (row) datapadList.appendChild(row);
      }
    }
  }

  function renderActionBar(snap) {
    const sel = snap?.selectedItem && typeof snap.selectedItem === 'object' ? snap.selectedItem : null;
    selectedLabel.textContent = sel ? `Selected: ${sel.name} (${sel.id})` : 'No item selected';
    equipBtn.disabled = !sel;
    unequipBtn.disabled = !sel || !sel.slot;
    moveBtn.disabled = !sel;
    dropBtn.disabled = !sel;

    const prevDest = String(destSelect.value ?? '');
    clearNode(destSelect);
    const destinations = [
      [snap?.inventoryId ?? 'bag', 'Inventory'],
      [snap?.bankId ?? 'bank', 'Bank'],
      [snap?.datapadId ?? 'datapad', 'Datapad'],
    ];
    const containers = Array.isArray(snap?.containers) ? snap.containers : [];
    for (let i = 0; i < containers.length; i += 1) {
      if (!containers[i] || typeof containers[i] !== 'object') continue;
      destinations.push([containers[i].id, containers[i].name]);
    }
    for (const [id, name] of destinations) {
      const optEl = makeEl(doc, 'option', '', name);
      optEl.value = id;
      destSelect.appendChild(optEl);
    }
    if (prevDest && destinations.some(([id]) => id === prevDest)) {
      destSelect.value = prevDest;
    } else {
      destSelect.value = destinations[0][0];
    }
  }

  function renderBody(snap) {
    clearDynamicListeners();
    renderInventoryList(snap);
    renderPaperdoll(snap);
    renderContainerTree(snap);
    renderBankDatapad(snap);
    renderActionBar(snap);
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    if (!raw || typeof raw !== 'object') return;
    const snap = raw;
    latestSnap = snap;
    if (snap?.filter && typeof snap.filter.query === 'string' && searchInput.value !== snap.filter.query) {
      searchInput.value = snap.filter.query;
    }
    renderMeters(snap);
    syncTabVisibility();
    renderBody(snap);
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
    clearPersistentListeners();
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

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
