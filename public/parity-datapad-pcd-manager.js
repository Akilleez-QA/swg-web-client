// Pure-DOM Live Datapad, Data Storage & PCD Manager UI panel.
// Zero external dependencies, zero Node APIs, strictly safe DOM node construction.

export const DATAPAD_TABS = Object.freeze([
  Object.freeze({ id: 'all', label: 'All Data' }),
  Object.freeze({ id: 'vehicles-ships', label: 'Vehicles & Ships' }),
  Object.freeze({ id: 'pets-droids', label: 'Pets & Droids' }),
  Object.freeze({ id: 'schematics', label: 'Schematics' }),
]);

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

function safePercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

function formatCooldownSeconds(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  return `${(ms / 1000).toFixed(1)}s`;
}

export function mountDatapadPcdManagerPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountDatapadPcdManagerPanel requires a container element');
  }
  const doc = opts?.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountDatapadPcdManagerPanel requires a valid document');
  }

  let destroyed = false;
  const staticHandlers = [];
  let dynamicHandlers = [];

  function bindStatic(el, event, handler) {
    if (typeof el?.addEventListener === 'function') {
      el.addEventListener(event, handler);
      staticHandlers.push({ el, event, handler });
    }
  }

  function bindDynamic(el, event, handler) {
    if (typeof el?.addEventListener === 'function') {
      el.addEventListener(event, handler);
      dynamicHandlers.push({ el, event, handler });
    }
  }

  function clearDynamicHandlers() {
    for (let i = 0; i < dynamicHandlers.length; i += 1) {
      const { el, event, handler } = dynamicHandlers[i];
      el.removeEventListener?.(event, handler);
    }
    dynamicHandlers = [];
  }

  const root = makeEl(doc, 'section', 'parity-datapad-pcd-manager');
  setData(root, 'parityFeature', 'datapad-pcd-manager');

  // Header
  const header = makeEl(doc, 'header', 'pdpm-header');
  const titleEl = makeEl(doc, 'h3', 'pdpm-title', opts?.title ?? 'Datapad & PCD Manager');
  const summaryEl = makeEl(doc, 'span', 'pdpm-summary', '0 / 0 slots');
  setData(summaryEl, 'role', 'summary');
  header.appendChild(titleEl);
  header.appendChild(summaryEl);
  root.appendChild(header);

  // Capacity meter bar
  const meterWrap = makeEl(doc, 'div', 'pdpm-capacity-wrap');
  setData(meterWrap, 'role', 'capacity-meter');
  const meterTrack = makeEl(doc, 'div', 'pdpm-capacity-track');
  const meterFill = makeEl(doc, 'div', 'pdpm-capacity-fill');
  setData(meterFill, 'role', 'capacity-fill');
  const meterLabel = makeEl(doc, 'span', 'pdpm-capacity-label', '0 / 0 slots (0%)');
  setData(meterLabel, 'role', 'capacity-label');
  meterTrack.appendChild(meterFill);
  meterWrap.appendChild(meterTrack);
  meterWrap.appendChild(meterLabel);
  root.appendChild(meterWrap);

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'pdpm-tabs');
  setData(tabBar, 'role', 'tabs');
  tabBar.setAttribute?.('role', 'tablist');
  const tabButtons = [];
  for (let i = 0; i < DATAPAD_TABS.length; i += 1) {
    const tab = DATAPAD_TABS[i];
    const btn = makeEl(doc, 'button', 'pdpm-tab-btn', tab.label);
    btn.type = 'button';
    btn.setAttribute?.('type', 'button');
    btn.setAttribute?.('role', 'tab');
    setData(btn, 'tab', tab.id);
    setData(btn, 'active', i === 0 ? 'true' : 'false');
    btn.setAttribute?.('aria-selected', i === 0 ? 'true' : 'false');
    bindStatic(btn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.setCategoryFilter !== 'function') return;
      runtime.setCategoryFilter(tab.id);
    });
    tabButtons.push({ id: tab.id, btn });
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Search box
  const searchBar = makeEl(doc, 'div', 'pdpm-search-bar');
  const searchInput = makeEl(doc, 'input', 'pdpm-search-input');
  searchInput.type = 'search';
  searchInput.setAttribute?.('type', 'search');
  searchInput.setAttribute?.('placeholder', 'Search datapad...');
  setData(searchInput, 'role', 'search');
  searchInput.value = '';
  bindStatic(searchInput, 'input', () => {
    if (destroyed || !runtime || typeof runtime.setSearch !== 'function') return;
    runtime.setSearch(searchInput.value);
  });

  const clearBtn = makeEl(doc, 'button', 'pdpm-clear-search-btn', 'Clear');
  clearBtn.type = 'button';
  clearBtn.setAttribute?.('type', 'button');
  setData(clearBtn, 'action', 'clear-search');
  bindStatic(clearBtn, 'click', () => {
    if (destroyed) return;
    searchInput.value = '';
    if (runtime && typeof runtime.setSearch === 'function') {
      runtime.setSearch('');
    }
  });

  searchBar.appendChild(searchInput);
  searchBar.appendChild(clearBtn);
  root.appendChild(searchBar);

  // Error banner
  const errorEl = makeEl(doc, 'div', 'pdpm-error', '');
  setData(errorEl, 'role', 'error');
  setData(errorEl, 'hasError', 'false');
  root.appendChild(errorEl);

  // PCD item list
  const listEl = makeEl(doc, 'ul', 'pdpm-list');
  setData(listEl, 'role', 'pcd-list');
  root.appendChild(listEl);

  container.appendChild(root);

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    clearDynamicHandlers();

    const capacity = Number.isFinite(snapshot.capacity) ? snapshot.capacity : 0;
    const usedSlots = Number.isFinite(snapshot.usedSlots) ? snapshot.usedSlots : 0;
    const pct = capacity > 0 ? safePercent(usedSlots / capacity) : 0;

    summaryEl.textContent = `${usedSlots} / ${capacity} slots`;
    meterLabel.textContent = `${usedSlots} / ${capacity} slots (${pct}%)`;
    if (meterFill.style) {
      meterFill.style.width = `${pct}%`;
    }
    setData(meterFill, 'percent', String(pct));

    const activeFilter = typeof snapshot.categoryFilter === 'string' ? snapshot.categoryFilter : 'all';
    for (let i = 0; i < tabButtons.length; i += 1) {
      const { id, btn } = tabButtons[i];
      const isActive = id === activeFilter;
      setData(btn, 'active', isActive ? 'true' : 'false');
      btn.setAttribute?.('aria-selected', isActive ? 'true' : 'false');
    }

    if (typeof snapshot.search === 'string' && searchInput.value !== snapshot.search) {
      searchInput.value = snapshot.search;
    }

    if (snapshot.lastError && typeof snapshot.lastError === 'object' && snapshot.lastError.error) {
      errorEl.textContent = `[${snapshot.lastError.code ?? 'error'}] ${snapshot.lastError.error}`;
      setData(errorEl, 'hasError', 'true');
    } else {
      errorEl.textContent = '';
      setData(errorEl, 'hasError', 'false');
    }

    clearNode(listEl);
    const items = (Array.isArray(snapshot.items) ? snapshot.items : []).filter((item) => item && typeof item === 'object');
    if (items.length === 0) {
      const empty = makeEl(doc, 'li', 'pdpm-empty', 'No datapad entries match the current filter.');
      setData(empty, 'role', 'empty');
      listEl.appendChild(empty);
      return;
    }

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const li = makeEl(doc, 'li', 'pdpm-item');
      setData(li, 'pcdId', item.id);
      setData(li, 'category', item.category);
      setData(li, 'active', item.active ? 'true' : 'false');
      setData(li, 'onCooldown', item.onCooldown ? 'true' : 'false');

      const info = makeEl(doc, 'div', 'pdpm-item-info');
      const nameEl = makeEl(doc, 'span', 'pdpm-item-name', item.name);
      setData(nameEl, 'role', 'item-name');
      const metaParts = [item.category];
      if (item.planet) metaParts.push(item.planet);
      if (Number.isFinite(item.slotCost) && item.slotCost > 1) metaParts.push(`${item.slotCost} slots`);
      if (item.description) metaParts.push(item.description);
      const metaEl = makeEl(doc, 'span', 'pdpm-item-meta', metaParts.join(' | '));
      setData(metaEl, 'role', 'item-meta');

      let statusText = item.callable ? 'Stored' : 'Data';
      if (item.active) statusText = 'Active';
      else if (item.onCooldown) statusText = `Cooldown ${formatCooldownSeconds(item.remainingCooldownMs)}`;
      const statusEl = makeEl(doc, 'span', 'pdpm-item-status', statusText);
      setData(statusEl, 'role', 'item-status');

      info.appendChild(nameEl);
      info.appendChild(metaEl);
      info.appendChild(statusEl);
      li.appendChild(info);

      const actions = makeEl(doc, 'div', 'pdpm-item-actions');
      if (item.callable) {
        const callBtn = makeEl(doc, 'button', 'pdpm-btn pdpm-call-btn', 'Call');
        callBtn.type = 'button';
        callBtn.setAttribute?.('type', 'button');
        callBtn.disabled = Boolean(item.active || item.onCooldown);
        setData(callBtn, 'action', 'call');
        setData(callBtn, 'pcdId', item.id);
        bindDynamic(callBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.callPcd !== 'function') return;
          runtime.callPcd(item.id);
        });
        actions.appendChild(callBtn);

        const storeBtn = makeEl(doc, 'button', 'pdpm-btn pdpm-store-btn', 'Store');
        storeBtn.type = 'button';
        storeBtn.setAttribute?.('type', 'button');
        storeBtn.disabled = !item.active;
        setData(storeBtn, 'action', 'store');
        setData(storeBtn, 'pcdId', item.id);
        bindDynamic(storeBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.storePcd !== 'function') return;
          runtime.storePcd(item.id);
        });
        actions.appendChild(storeBtn);
      }

      const deleteBtn = makeEl(doc, 'button', 'pdpm-btn pdpm-delete-btn', 'Delete');
      deleteBtn.type = 'button';
      deleteBtn.setAttribute?.('type', 'button');
      setData(deleteBtn, 'action', 'delete');
      setData(deleteBtn, 'pcdId', item.id);
      bindDynamic(deleteBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.removePcd !== 'function') return;
        runtime.removePcd(item.id);
      });
      actions.appendChild(deleteBtn);

      li.appendChild(actions);
      listEl.appendChild(li);
    }
  }

  let unsubscribe = null;
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  if (opts?.snapshot) {
    update(opts.snapshot);
  } else if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicHandlers();
    for (let i = 0; i < staticHandlers.length; i += 1) {
      const { el, event, handler } = staticHandlers[i];
      el.removeEventListener?.(event, handler);
    }
    staticHandlers.length = 0;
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
