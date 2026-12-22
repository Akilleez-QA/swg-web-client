// Pure-DOM Resource Splitter, Factory Crates & Inventory Bulk Ops UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_KEYS = Object.freeze(['splitter', 'crates']);
const TAB_LABELS = Object.freeze({
  splitter: 'Resource Splitter',
  crates: 'Factory Crates',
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

function parseStrictPositiveInt(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return NaN;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : NaN;
}

function formatAttributes(attrs) {
  if (!attrs || typeof attrs !== 'object') return '';
  const keys = Object.keys(attrs);
  if (keys.length === 0) return '';
  const parts = [];
  for (let i = 0; i < keys.length; i += 1) {
    parts.push(`${keys[i]} ${attrs[keys[i]]}`);
  }
  return parts.join(' | ');
}

export function mountResourceSplitterCratesPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  let activeTab = TAB_KEYS.includes(opts.initialTab) ? opts.initialTab : 'splitter';
  let lastSnapshot = null;
  let statusText = '';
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

  const root = makeEl(doc, 'div', 'parity-rsc-panel');
  setData(root, 'parityFeature', 'resource-splitter-crates');

  const header = makeEl(doc, 'div', 'parity-rsc-header');
  const title = makeEl(doc, 'h3', 'parity-rsc-title', 'Resource Splitter & Factory Crates');
  const badge = makeEl(doc, 'span', 'parity-rsc-badge', 'Conserved: 0 / 0 units');
  setData(badge, 'role', 'conservation-badge');
  header.appendChild(title);
  header.appendChild(badge);
  root.appendChild(header);

  const filterBar = makeEl(doc, 'div', 'parity-rsc-filter-bar');
  const filterInput = makeEl(doc, 'input', 'parity-rsc-filter-input');
  filterInput.type = 'search';
  filterInput.placeholder = 'Filter by name, type, ID, or serial...';
  setData(filterInput, 'role', 'filter-input');

  const clearFilterBtn = makeEl(doc, 'button', 'parity-rsc-btn', 'Clear Filter');
  clearFilterBtn.type = 'button';
  setData(clearFilterBtn, 'action', 'clear-filter');

  const statusEl = makeEl(doc, 'div', 'parity-rsc-status', '');
  setData(statusEl, 'role', 'status-message');

  filterBar.appendChild(filterInput);
  filterBar.appendChild(clearFilterBtn);
  root.appendChild(filterBar);

  const tabBar = makeEl(doc, 'div', 'parity-rsc-tabs');
  if (typeof tabBar.setAttribute === 'function') {
    tabBar.setAttribute('role', 'tablist');
  }

  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const key = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'parity-rsc-tab', TAB_LABELS[key]);
    btn.type = 'button';
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('role', 'tab');
    }
    setData(btn, 'tab', key);
    tabButtons.set(key, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', 'parity-rsc-tab-panel');
    if (typeof panel.setAttribute === 'function') {
      panel.setAttribute('role', 'tabpanel');
    }
    setData(panel, 'panel', key);
    tabPanels.set(key, panel);

    addStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      if (runtime && typeof runtime.setFilter === 'function') {
        runtime.setFilter({ tab: key });
      } else {
        syncTabVisibility();
      }
    });
  }

  root.appendChild(tabBar);
  root.appendChild(statusEl);

  // Resource Splitter tab controls
  const splitterPanel = tabPanels.get('splitter');
  const addStackForm = makeEl(doc, 'div', 'parity-rsc-form');
  const addTypeInput = makeEl(doc, 'input', 'parity-rsc-input');
  addTypeInput.type = 'text';
  addTypeInput.placeholder = 'resource_type';
  setData(addTypeInput, 'role', 'add-resource-type');

  const addNameInput = makeEl(doc, 'input', 'parity-rsc-input');
  addNameInput.type = 'text';
  addNameInput.placeholder = 'Resource Name';
  setData(addNameInput, 'role', 'add-resource-name');

  const addQtyInput = makeEl(doc, 'input', 'parity-rsc-input');
  addQtyInput.type = 'number';
  addQtyInput.placeholder = 'Quantity';
  setData(addQtyInput, 'role', 'add-resource-qty');

  const addStackBtn = makeEl(doc, 'button', 'parity-rsc-btn parity-rsc-primary', 'Add Stack');
  addStackBtn.type = 'button';
  setData(addStackBtn, 'action', 'add-stack');

  addStackForm.appendChild(addTypeInput);
  addStackForm.appendChild(addNameInput);
  addStackForm.appendChild(addQtyInput);
  addStackForm.appendChild(addStackBtn);

  const stackList = makeEl(doc, 'div', 'parity-rsc-list');
  setData(stackList, 'role', 'stack-list');

  splitterPanel.appendChild(addStackForm);
  splitterPanel.appendChild(stackList);

  // Factory Crates tab controls
  const cratesPanel = tabPanels.get('crates');
  const packForm = makeEl(doc, 'div', 'parity-rsc-form');
  const packTypeInput = makeEl(doc, 'input', 'parity-rsc-input');
  packTypeInput.type = 'text';
  packTypeInput.placeholder = 'item_type';
  setData(packTypeInput, 'role', 'pack-item-type');

  const packNameInput = makeEl(doc, 'input', 'parity-rsc-input');
  packNameInput.type = 'text';
  packNameInput.placeholder = 'Item Name';
  setData(packNameInput, 'role', 'pack-item-name');

  const packQtyInput = makeEl(doc, 'input', 'parity-rsc-input');
  packQtyInput.type = 'number';
  packQtyInput.placeholder = 'Qty';
  setData(packQtyInput, 'role', 'pack-item-qty');

  const packCapInput = makeEl(doc, 'input', 'parity-rsc-input');
  packCapInput.type = 'number';
  packCapInput.placeholder = 'Cap (100)';
  setData(packCapInput, 'role', 'pack-crate-cap');

  const packBtn = makeEl(doc, 'button', 'parity-rsc-btn parity-rsc-primary', 'Pack Crate');
  packBtn.type = 'button';
  setData(packBtn, 'action', 'pack-crate');

  packForm.appendChild(packTypeInput);
  packForm.appendChild(packNameInput);
  packForm.appendChild(packQtyInput);
  packForm.appendChild(packCapInput);
  packForm.appendChild(packBtn);

  const crateList = makeEl(doc, 'div', 'parity-rsc-list');
  setData(crateList, 'role', 'crate-list');

  const unpackedHeading = makeEl(doc, 'h4', 'parity-rsc-subheading', 'Recent Unpacked Lots');
  const unpackedList = makeEl(doc, 'div', 'parity-rsc-list');
  setData(unpackedList, 'role', 'unpacked-list');

  cratesPanel.appendChild(packForm);
  cratesPanel.appendChild(crateList);
  cratesPanel.appendChild(unpackedHeading);
  cratesPanel.appendChild(unpackedList);

  root.appendChild(splitterPanel);
  root.appendChild(cratesPanel);

  function setStatus(message) {
    statusText = message;
    statusEl.textContent = statusText;
  }

  function syncTabVisibility() {
    for (let i = 0; i < TAB_KEYS.length; i += 1) {
      const key = TAB_KEYS[i];
      const active = key === activeTab;
      const btn = tabButtons.get(key);
      const panel = tabPanels.get(key);
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
        }
        setData(btn, 'active', active ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !active;
        setData(panel, 'active', active ? 'true' : 'false');
      }
    }
  }

  function renderConservationBadge(snap) {
    const c = snap?.conservation && typeof snap.conservation === 'object' ? snap.conservation : null;
    if (!c) {
      badge.textContent = 'Conserved: 0 / 0 units';
      setData(badge, 'conserved', 'true');
      return;
    }
    const resOk = c.conserved === true;
    const crateOk = c.cratesConserved === true;
    const allOk = resOk && crateOk;
    setData(badge, 'conserved', allOk ? 'true' : 'false');
    const resLabel = resOk
      ? `Conserved: ${c.totalCurrentUnits} / ${c.totalAddedUnits} units`
      : `Mismatch: ${c.totalCurrentUnits} / ${c.totalAddedUnits} (delta ${c.delta})`;
    const crateLabel = crateOk
      ? `Crates: ${c.totalCrateUnits} packed / ${c.totalUnpackedUnits} unpacked`
      : `Crate mismatch (delta ${c.crateDelta})`;
    badge.textContent = `${resLabel} | ${crateLabel}`;
  }

  function renderStacks(snap) {
    clearNode(stackList);
    const allStacks = Array.isArray(snap?.stacks) ? snap.stacks : [];
    const shown = Array.isArray(snap?.filteredStacks) ? snap.filteredStacks : allStacks;

    if (shown.length === 0) {
      stackList.appendChild(makeEl(doc, 'div', 'parity-rsc-empty', 'No resource stacks match the current filter.'));
      return;
    }

    for (let i = 0; i < shown.length; i += 1) {
      const stack = shown[i];
      if (!stack || typeof stack !== 'object') continue;
      const row = makeEl(doc, 'div', 'parity-rsc-row');
      setData(row, 'role', 'stack-row');
      setData(row, 'stackId', stack.id);

      const info = makeEl(doc, 'div', 'parity-rsc-row-info');
      const titleLine = makeEl(doc, 'div', 'parity-rsc-row-title', `${stack.name} (${stack.resourceType})`);
      const qtyLine = makeEl(
        doc,
        'div',
        'parity-rsc-row-meta',
        `${stack.quantity} / ${stack.maxQuantity} units | ${stack.wireTag} | ${stack.serial} | id:${stack.id}`,
      );
      info.appendChild(titleLine);
      info.appendChild(qtyLine);

      const attrStr = formatAttributes(stack.attributes);
      if (attrStr) {
        info.appendChild(makeEl(doc, 'div', 'parity-rsc-row-attrs', attrStr));
      }

      const controls = makeEl(doc, 'div', 'parity-rsc-row-controls');
      const splitInput = makeEl(doc, 'input', 'parity-rsc-qty-input');
      splitInput.type = 'number';
      splitInput.placeholder = 'Split qty';
      setData(splitInput, 'role', 'split-amount-input');
      setData(splitInput, 'stackId', stack.id);

      const splitBtn = makeEl(doc, 'button', 'parity-rsc-btn', 'Split');
      splitBtn.type = 'button';
      setData(splitBtn, 'action', 'split-stack');
      setData(splitBtn, 'stackId', stack.id);

      addDynamic(splitBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.splitStack !== 'function') return;
        const amt = parseStrictPositiveInt(splitInput.value);
        const res = runtime.splitStack(stack.id, amt);
        if (!res.ok) {
          setStatus(`Split rejected: ${res.reason}`);
        } else {
          setStatus(`Split ${res.transferred} units into ${res.created.id}`);
        }
      });

      controls.appendChild(splitInput);
      controls.appendChild(splitBtn);

      const sameTypeTargets = allStacks.filter(
        (other) => other && typeof other === 'object' && other.id !== stack.id && other.resourceType === stack.resourceType,
      );
      if (sameTypeTargets.length > 0) {
        const mergeSelect = makeEl(doc, 'select', 'parity-rsc-select');
        setData(mergeSelect, 'role', 'merge-target-select');
        setData(mergeSelect, 'stackId', stack.id);
        for (let j = 0; j < sameTypeTargets.length; j += 1) {
          const target = sameTypeTargets[j];
          const opt = makeEl(doc, 'option', '', `${target.id} (${target.quantity})`);
          opt.value = target.id;
          mergeSelect.appendChild(opt);
        }
        if (!mergeSelect.value) {
          mergeSelect.value = sameTypeTargets[0].id;
        }

        const mergeBtn = makeEl(doc, 'button', 'parity-rsc-btn', 'Merge Into');
        mergeBtn.type = 'button';
        setData(mergeBtn, 'action', 'merge-stack');
        setData(mergeBtn, 'stackId', stack.id);

        addDynamic(mergeBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.mergeStacks !== 'function') return;
          const targetId = mergeSelect.value || sameTypeTargets[0].id;
          const res = runtime.mergeStacks(targetId, stack.id);
          if (!res.ok) {
            setStatus(`Merge rejected: ${res.reason}`);
          } else if (res.partial) {
            setStatus(`Partially merged ${res.transferred} into ${res.target.id}`);
          } else {
            setStatus(`Merged ${res.transferred} into ${res.target.id}`);
          }
        });

        controls.appendChild(mergeSelect);
        controls.appendChild(mergeBtn);
      }

      row.appendChild(info);
      row.appendChild(controls);
      stackList.appendChild(row);
    }
  }

  function renderCrates(snap) {
    clearNode(crateList);
    clearNode(unpackedList);

    const shown = Array.isArray(snap?.filteredCrates) ? snap.filteredCrates : [];
    if (shown.length === 0) {
      crateList.appendChild(makeEl(doc, 'div', 'parity-rsc-empty', 'No factory crates match the current filter.'));
    } else {
      for (let i = 0; i < shown.length; i += 1) {
        const crate = shown[i];
        if (!crate || typeof crate !== 'object') continue;
        const row = makeEl(doc, 'div', 'parity-rsc-row');
        setData(row, 'role', 'crate-row');
        setData(row, 'crateId', crate.id);

        const info = makeEl(doc, 'div', 'parity-rsc-row-info');
        const titleLine = makeEl(doc, 'div', 'parity-rsc-row-title', `${crate.name} (${crate.itemType})`);
        const metaLine = makeEl(
          doc,
          'div',
          'parity-rsc-row-meta',
          `${crate.quantity} / ${crate.maxCapacity} | ${crate.wireTag} | ${crate.serial} | unpacked:${crate.unpackedCount} | ${crate.auctionStatus}`,
        );
        info.appendChild(titleLine);
        info.appendChild(metaLine);

        const controls = makeEl(doc, 'div', 'parity-rsc-row-controls');
        const unpackInput = makeEl(doc, 'input', 'parity-rsc-qty-input');
        unpackInput.type = 'number';
        unpackInput.placeholder = 'Unpack qty';
        setData(unpackInput, 'role', 'unpack-qty-input');
        setData(unpackInput, 'crateId', crate.id);

        const unpackBtn = makeEl(doc, 'button', 'parity-rsc-btn', 'Unpack');
        unpackBtn.type = 'button';
        setData(unpackBtn, 'action', 'unpack-crate');
        setData(unpackBtn, 'crateId', crate.id);

        addDynamic(unpackBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.unpackCrate !== 'function') return;
          const qty = parseStrictPositiveInt(unpackInput.value);
          const res = runtime.unpackCrate(crate.id, qty);
          if (!res.ok) {
            setStatus(`Unpack rejected: ${res.reason}`);
          } else {
            setStatus(`Unpacked ${res.unpacked.quantity}x ${res.unpacked.name} (${res.remaining} left)`);
          }
        });

        controls.appendChild(unpackInput);
        controls.appendChild(unpackBtn);
        row.appendChild(info);
        row.appendChild(controls);
        crateList.appendChild(row);
      }
    }

    const unpacked = Array.isArray(snap?.unpackedItems) ? snap.unpackedItems : [];
    if (unpacked.length === 0) {
      unpackedList.appendChild(makeEl(doc, 'div', 'parity-rsc-empty', 'No items unpacked yet.'));
    } else {
      for (let i = unpacked.length - 1; i >= 0; i -= 1) {
        const entry = unpacked[i];
        if (!entry || typeof entry !== 'object') continue;
        const row = makeEl(
          doc,
          'div',
          'parity-rsc-unpacked-row',
          `${entry.quantity}x ${entry.name} (${entry.itemType}) from ${entry.serial}`,
        );
        setData(row, 'role', 'unpacked-row');
        unpackedList.appendChild(row);
      }
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!raw || typeof raw !== 'object') return;
    const snap = raw;
    lastSnapshot = snap;
    if (snap && TAB_KEYS.includes(snap.tab)) {
      activeTab = snap.tab;
    }
    syncTabVisibility();
    clearDynamicListeners();
    renderConservationBadge(snap);
    renderStacks(snap);
    renderCrates(snap);
    if (snap && snap.filter && typeof snap.filter.query === 'string' && filterInput.value !== snap.filter.query) {
      filterInput.value = snap.filter.query;
    }
    if (statusText) {
      statusEl.textContent = statusText;
    } else if (snap && snap.lastError) {
      statusEl.textContent = `Last error: ${snap.lastError}`;
    } else {
      statusEl.textContent = '';
    }
  }

  addStatic(filterInput, 'input', () => {
    if (destroyed || !runtime || typeof runtime.setFilter !== 'function') return;
    runtime.setFilter({ query: filterInput.value });
  });

  addStatic(clearFilterBtn, 'click', () => {
    if (destroyed) return;
    filterInput.value = '';
    if (runtime && typeof runtime.setFilter === 'function') {
      runtime.setFilter({ query: '', resourceType: '', itemType: '' });
    }
    setStatus('Filter cleared');
  });

  addStatic(addStackBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.addResourceStack !== 'function') return;
    const qty = parseStrictPositiveInt(addQtyInput.value);
    const res = runtime.addResourceStack({
      resourceType: addTypeInput.value,
      name: addNameInput.value || addTypeInput.value,
      quantity: qty,
    });
    if (!res.ok) {
      setStatus(`Add stack rejected: ${res.reason}`);
    } else {
      setStatus(`Added ${res.stack.quantity} ${res.stack.name}`);
      addQtyInput.value = '';
    }
  });

  addStatic(packBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.packCrate !== 'function') return;
    const qty = parseStrictPositiveInt(packQtyInput.value);
    const spec = {
      itemType: packTypeInput.value,
      name: packNameInput.value || packTypeInput.value,
    };
    const capTrimmed = String(packCapInput.value ?? '').trim();
    if (capTrimmed) {
      spec.maxCapacity = parseStrictPositiveInt(capTrimmed);
    }
    const res = runtime.packCrate(spec, qty);
    if (!res.ok) {
      setStatus(`Pack crate rejected: ${res.reason}`);
    } else {
      setStatus(`Packed ${res.crate.quantity}x ${res.crate.name} (${res.crate.serial})`);
      packQtyInput.value = '';
    }
  });

  let unsubscribe = null;
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  update(lastSnapshot);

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
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
