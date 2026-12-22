// Pure-DOM Static Loot Item Data & Object Script Attachment UI panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero Node dependencies.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'catalog', label: 'Static Loot Catalog' }),
  Object.freeze({ id: 'scripts', label: 'Attached Scripts' }),
  Object.freeze({ id: 'log', label: 'Event Log' }),
]);

const TAB_SET = new Set(TAB_DEFS.map((t) => t.id));

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function setData(el, key, value) {
  if (!el) return;
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function setAttr(el, name, value) {
  if (el && typeof el.setAttribute === 'function') {
    el.setAttribute(name, String(value));
  }
}

function removeAttr(el, name) {
  if (el && typeof el.removeAttribute === 'function') {
    el.removeAttribute(name);
  }
}

function setHidden(el, hidden) {
  const flag = Boolean(hidden);
  el.hidden = flag;
  if (flag) {
    setAttr(el, 'hidden', '');
    setAttr(el, 'aria-hidden', 'true');
  } else {
    removeAttr(el, 'hidden');
    removeAttr(el, 'aria-hidden');
  }
}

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

function formatKeyValueMap(mapObj) {
  if (!mapObj || typeof mapObj !== 'object') return '';
  const keys = Object.keys(mapObj);
  if (keys.length === 0) return '';
  const parts = [];
  for (let i = 0; i < keys.length; i += 1) {
    parts.push(`${keys[i]}: ${String(mapObj[keys[i]])}`);
  }
  return parts.join(', ');
}

export function mountStaticLootScriptsPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountStaticLootScriptsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountStaticLootScriptsPanel requires a runtime instance');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountStaticLootScriptsPanel requires a valid DOM document');
  }

  let destroyed = false;
  let activeTab = TAB_SET.has(options.initialTab) ? options.initialTab : 'catalog';
  let statusText = '';
  let lastSnapshot = null;
  let unsubscribe = null;

  const staticCleanups = [];
  let dynamicCleanups = [];

  function bindListener(target, type, fn, store) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn);
    store.push(() => {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(type, fn);
      }
    });
  }

  function addStatic(target, type, fn) {
    bindListener(target, type, fn, staticCleanups);
  }

  function addDynamic(target, type, fn) {
    bindListener(target, type, fn, dynamicCleanups);
  }

  function clearDynamicListeners() {
    while (dynamicCleanups.length > 0) {
      const off = dynamicCleanups.pop();
      off();
    }
  }

  // Root container
  const root = makeEl(doc, 'section', 'parity-sls-panel');
  setData(root, 'parityFeature', 'static-loot-scripts');
  setAttr(root, 'aria-label', 'Static Loot Item Data and Object Scripts');

  // Header
  const header = makeEl(doc, 'header', 'parity-sls-header');
  const titleEl = makeEl(doc, 'h3', 'parity-sls-title', 'Static Loot & Object Scripts');
  const badgeEl = makeEl(doc, 'span', 'parity-sls-badge', '0 items · 0 objects · 0 scripts');
  setData(badgeEl, 'role', 'summary-badge');
  header.appendChild(titleEl);
  header.appendChild(badgeEl);
  root.appendChild(header);

  // Filter bar
  const filterBar = makeEl(doc, 'div', 'parity-sls-filter-bar');
  const filterInput = makeEl(doc, 'input', 'parity-sls-filter-input');
  filterInput.type = 'search';
  filterInput.placeholder = 'Filter loot items, scripts, or event log...';
  setData(filterInput, 'role', 'filter-input');
  setAttr(filterInput, 'aria-label', 'Search static loot and scripts');

  const clearFilterBtn = makeEl(doc, 'button', 'parity-sls-btn', 'Clear');
  clearFilterBtn.type = 'button';
  setData(clearFilterBtn, 'action', 'clear-filter');

  filterBar.appendChild(filterInput);
  filterBar.appendChild(clearFilterBtn);
  root.appendChild(filterBar);

  // Status line
  const statusEl = makeEl(doc, 'div', 'parity-sls-status', '');
  setData(statusEl, 'role', 'status-message');
  root.appendChild(statusEl);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'parity-sls-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = makeEl(doc, 'button', 'parity-sls-tab', def.label);
    btn.type = 'button';
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', def.id);
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', `parity-sls-tabpanel parity-sls-tabpanel-${def.id}`);
    setAttr(panel, 'role', 'tabpanel');
    setData(panel, 'panel', def.id);
    tabPanels.set(def.id, panel);

    addStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      if (typeof runtime.setFilter === 'function') {
        runtime.setFilter({ tab: def.id });
      }
      syncTabs();
    });
  }

  root.appendChild(tabBar);

  // --- Tab 1: Static Loot Catalog ---
  const catalogPanel = tabPanels.get('catalog');
  const catalogMetaBar = makeEl(doc, 'div', 'parity-sls-meta-bar');
  const catalogCountEl = makeEl(doc, 'span', 'parity-sls-count', '0 loot items');
  setData(catalogCountEl, 'role', 'catalog-count');
  const tierSummaryEl = makeEl(doc, 'span', 'parity-sls-tiers', 'Tiers: none');
  setData(tierSummaryEl, 'role', 'tier-summary');
  catalogMetaBar.appendChild(catalogCountEl);
  catalogMetaBar.appendChild(tierSummaryEl);
  catalogPanel.appendChild(catalogMetaBar);

  const lootList = makeEl(doc, 'ul', 'parity-sls-loot-list');
  setData(lootList, 'role', 'loot-list');
  catalogPanel.appendChild(lootList);
  root.appendChild(catalogPanel);

  // --- Tab 2: Attached Scripts ---
  const scriptsPanel = tabPanels.get('scripts');

  const objectBar = makeEl(doc, 'div', 'parity-sls-object-bar');
  const objectLabel = makeEl(doc, 'span', 'parity-sls-label', 'Objects:');
  const objectChips = makeEl(doc, 'div', 'parity-sls-object-chips');
  setData(objectChips, 'role', 'object-list');
  objectBar.appendChild(objectLabel);
  objectBar.appendChild(objectChips);
  scriptsPanel.appendChild(objectBar);

  const scriptForm = makeEl(doc, 'div', 'parity-sls-script-form');
  const objectIdInput = makeEl(doc, 'input', 'parity-sls-input');
  objectIdInput.type = 'text';
  objectIdInput.placeholder = 'Object ID';
  setData(objectIdInput, 'role', 'object-id-input');

  const scriptInput = makeEl(doc, 'input', 'parity-sls-input');
  scriptInput.type = 'text';
  scriptInput.placeholder = 'Script name (e.g. systems.combat.base)';
  setData(scriptInput, 'role', 'script-name-input');

  const attachBtn = makeEl(doc, 'button', 'parity-sls-btn parity-sls-btn-primary', 'Attach Script');
  attachBtn.type = 'button';
  setData(attachBtn, 'action', 'attach-script');

  scriptForm.appendChild(objectIdInput);
  scriptForm.appendChild(scriptInput);
  scriptForm.appendChild(attachBtn);
  scriptsPanel.appendChild(scriptForm);

  const selectedHeader = makeEl(doc, 'div', 'parity-sls-selected-header', 'Selected object: none');
  setData(selectedHeader, 'role', 'selected-object-label');
  scriptsPanel.appendChild(selectedHeader);

  const scriptList = makeEl(doc, 'ul', 'parity-sls-script-list');
  setData(scriptList, 'role', 'script-list');
  scriptsPanel.appendChild(scriptList);
  root.appendChild(scriptsPanel);

  // --- Tab 3: Event Log ---
  const logPanel = tabPanels.get('log');
  const logActions = makeEl(doc, 'div', 'parity-sls-log-actions');
  const logCountEl = makeEl(doc, 'span', 'parity-sls-count', '0 events');
  setData(logCountEl, 'role', 'event-count');
  const clearLogBtn = makeEl(doc, 'button', 'parity-sls-btn', 'Clear Log');
  clearLogBtn.type = 'button';
  setData(clearLogBtn, 'action', 'clear-history');
  logActions.appendChild(logCountEl);
  logActions.appendChild(clearLogBtn);
  logPanel.appendChild(logActions);

  const eventLogList = makeEl(doc, 'ul', 'parity-sls-event-list');
  setData(eventLogList, 'role', 'event-log-list');
  logPanel.appendChild(eventLogList);
  root.appendChild(logPanel);

  // Static listeners
  addStatic(filterInput, 'input', () => {
    if (destroyed) return;
    const nextQuery = filterInput.value ?? '';
    if (typeof runtime.setFilter === 'function') {
      runtime.setFilter({ query: nextQuery });
    }
  });

  addStatic(clearFilterBtn, 'click', () => {
    if (destroyed) return;
    filterInput.value = '';
    if (typeof runtime.setFilter === 'function') {
      runtime.setFilter({ query: '', tier: '', objectId: '' });
    }
    setStatus('Filter cleared');
  });

  addStatic(attachBtn, 'click', () => {
    if (destroyed) return;
    const target = (objectIdInput.value ?? '').trim() || (lastSnapshot?.selectedObjectId ?? '');
    const scriptName = (scriptInput.value ?? '').trim();
    if (!target || !scriptName) {
      setStatus('Enter both an object ID and script name');
      return;
    }
    if (typeof runtime.applyMessage === 'function') {
      const res = runtime.applyMessage({
        code: 313,
        target,
        text: scriptName,
      });
      if (res && res.ok) {
        scriptInput.value = '';
        if (typeof runtime.selectObject === 'function') {
          runtime.selectObject(target);
        }
        setStatus(res.duplicate ? `Already attached: ${scriptName}` : `Attached: ${scriptName}`);
      } else {
        setStatus(`Attach rejected: ${res?.code ?? 'error'}`);
      }
    }
  });

  addStatic(clearLogBtn, 'click', () => {
    if (destroyed) return;
    if (typeof runtime.clearHistory === 'function') {
      const res = runtime.clearHistory();
      setStatus(`Cleared ${res?.cleared ?? 0} log events`);
    }
  });

  function setStatus(message) {
    statusText = String(message ?? '');
    statusEl.textContent = statusText;
  }

  function syncTabs() {
    for (const def of TAB_DEFS) {
      const isSelected = def.id === activeTab;
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      if (btn) {
        setAttr(btn, 'aria-selected', isSelected ? 'true' : 'false');
        setData(btn, 'active', isSelected ? 'true' : 'false');
      }
      if (panel) {
        setHidden(panel, !isSelected);
      }
    }
  }

  function renderCatalog(snapshot) {
    const items = Array.isArray(snapshot.filteredCatalog) ? snapshot.filteredCatalog : [];
    const total = snapshot.stats?.lootItemCount ?? items.length;
    catalogCountEl.textContent = `${items.length} / ${total} loot items`;

    const tiers = Array.isArray(snapshot.tiers) ? snapshot.tiers : [];
    tierSummaryEl.textContent = tiers.length > 0 ? `Tiers: ${tiers.join(', ')}` : 'Tiers: none';

    clearChildren(lootList);
    if (items.length === 0) {
      lootList.appendChild(makeEl(doc, 'li', 'parity-sls-empty', 'No static loot items match the filter.'));
      return;
    }

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || typeof item !== 'object') continue;
      const row = makeEl(doc, 'li', 'parity-sls-loot-row');
      setData(row, 'itemId', item.id);

      const top = makeEl(doc, 'div', 'parity-sls-loot-top');
      top.appendChild(makeEl(doc, 'strong', 'parity-sls-loot-name', item.name));
      top.appendChild(makeEl(doc, 'span', 'parity-sls-loot-tier', `[${item.tier}]`));
      row.appendChild(top);

      if (item.template) {
        row.appendChild(makeEl(doc, 'div', 'parity-sls-loot-template', `Template: ${item.template}`));
      }
      if (item.description) {
        row.appendChild(makeEl(doc, 'div', 'parity-sls-loot-desc', item.description));
      }

      const statsText = formatKeyValueMap(item.stats);
      if (statsText) {
        row.appendChild(makeEl(doc, 'div', 'parity-sls-loot-stats', `Stats: ${statsText}`));
      }

      const attrsText = formatKeyValueMap(item.attributes);
      if (attrsText) {
        row.appendChild(makeEl(doc, 'div', 'parity-sls-loot-attrs', `Attributes: ${attrsText}`));
      }

      const metaParts = [`ID: ${item.id}`];
      if (item.stackSize !== null && item.stackSize !== undefined) metaParts.push(`Stack: ${item.stackSize}`);
      if (item.minLevel !== null && item.minLevel !== undefined) metaParts.push(`Lvl: ${item.minLevel}`);
      if (item.value !== null && item.value !== undefined) metaParts.push(`Value: ${item.value}`);
      if (item.weight !== null && item.weight !== undefined) metaParts.push(`Weight: ${item.weight}`);
      if (item.quality !== null && item.quality !== undefined) metaParts.push(`Quality: ${item.quality}`);
      row.appendChild(makeEl(doc, 'div', 'parity-sls-loot-meta', metaParts.join(' · ')));

      lootList.appendChild(row);
    }
  }

  function renderScripts(snapshot) {
    const objects = Array.isArray(snapshot.objects) ? snapshot.objects : [];
    const selectedId = snapshot.selectedObjectId ?? null;
    const scripts = Array.isArray(snapshot.selectedObjectScripts) ? snapshot.selectedObjectScripts : [];

    clearChildren(objectChips);
    if (objects.length === 0) {
      objectChips.appendChild(makeEl(doc, 'span', 'parity-sls-empty-inline', 'No objects with attached scripts'));
    } else {
      for (let i = 0; i < objects.length; i += 1) {
        const obj = objects[i];
        if (!obj || typeof obj !== 'object') continue;
        const chip = makeEl(
          doc,
          'button',
          'parity-sls-object-chip',
          `${obj.objectId} (${obj.scriptCount})`,
        );
        chip.type = 'button';
        setData(chip, 'action', 'select-object');
        setData(chip, 'objectId', obj.objectId);
        setAttr(chip, 'aria-pressed', obj.objectId === selectedId ? 'true' : 'false');
        addDynamic(chip, 'click', () => {
          if (destroyed) return;
          if (typeof runtime.selectObject === 'function') {
            runtime.selectObject(obj.objectId);
          }
          objectIdInput.value = obj.objectId;
        });
        objectChips.appendChild(chip);
      }
    }

    selectedHeader.textContent = selectedId
      ? `Selected object: ${selectedId} (${scripts.length} scripts)`
      : 'Selected object: none';

    if (selectedId && !objectIdInput.value) {
      objectIdInput.value = selectedId;
    }

    clearChildren(scriptList);
    if (scripts.length === 0) {
      scriptList.appendChild(makeEl(doc, 'li', 'parity-sls-empty', 'No scripts attached to the selected object.'));
      return;
    }

    for (let i = 0; i < scripts.length; i += 1) {
      const scriptName = scripts[i];
      if (typeof scriptName !== 'string') continue;
      const row = makeEl(doc, 'li', 'parity-sls-script-row');
      setData(row, 'scriptName', scriptName);
      row.appendChild(makeEl(doc, 'span', 'parity-sls-script-name', scriptName));

      const detachBtn = makeEl(doc, 'button', 'parity-sls-btn parity-sls-btn-small', 'Detach');
      detachBtn.type = 'button';
      setData(detachBtn, 'action', 'detach-script');
      setData(detachBtn, 'scriptName', scriptName);
      addDynamic(detachBtn, 'click', () => {
        if (destroyed || !selectedId) return;
        if (typeof runtime.applyMessage === 'function') {
          const res = runtime.applyMessage({
            code: 314,
            target: selectedId,
            text: scriptName,
          });
          setStatus(res?.ok ? `Detached: ${scriptName}` : `Detach rejected: ${res?.code ?? 'error'}`);
        }
      });
      row.appendChild(detachBtn);
      scriptList.appendChild(row);
    }
  }

  function renderEventLog(snapshot) {
    const entries = Array.isArray(snapshot.filteredHistory) ? snapshot.filteredHistory : [];
    const total = snapshot.stats?.historyCount ?? entries.length;
    logCountEl.textContent = `${entries.length} / ${total} events`;

    clearChildren(eventLogList);
    if (entries.length === 0) {
      eventLogList.appendChild(makeEl(doc, 'li', 'parity-sls-empty', 'No events recorded.'));
      return;
    }

    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (!entry || typeof entry !== 'object') continue;
      const row = makeEl(doc, 'li', 'parity-sls-event-row');
      setData(row, 'eventCode', entry.code);
      setData(row, 'outcome', entry.outcome);

      const parts = [
        `#${entry.seq}`,
        `${entry.type} (${entry.code})`,
        `obj=${entry.objectId}`,
      ];
      if (entry.script) parts.push(`script=${entry.script}`);
      if (entry.detail) parts.push(entry.detail);
      parts.push(`[${entry.outcome}]`);
      row.textContent = parts.join(' | ');
      eventLogList.appendChild(row);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!snap || typeof snap !== 'object') return;
    lastSnapshot = snap;

    if (snap.filter && typeof snap.filter.tab === 'string' && TAB_SET.has(snap.filter.tab)) {
      activeTab = snap.filter.tab;
    }
    if (snap.filter && typeof snap.filter.query === 'string' && filterInput.value !== snap.filter.query) {
      filterInput.value = snap.filter.query;
    }

    const stats = snap.stats && typeof snap.stats === 'object' ? snap.stats : {};
    badgeEl.textContent = `${stats.lootItemCount ?? 0} items · ${stats.objectCount ?? 0} objects · ${stats.totalAttachedScripts ?? 0} scripts`;

    clearDynamicListeners();
    syncTabs();
    renderCatalog(snap);
    renderScripts(snap);
    renderEventLog(snap);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    while (staticCleanups.length > 0) {
      const off = staticCleanups.pop();
      off();
    }
    clearChildren(root);
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  container.appendChild(root);
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  update(typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
