// Pure-DOM JTL Space Chassis Paint, Trim Colors & Decal Presets panel.
// Zero unsafe sinks; strictly uses DOM APIs (createElement / textContent / setAttribute).

const TABS = Object.freeze([
  Object.freeze({ id: 'chassis', label: 'Chassis & Slots' }),
  Object.freeze({ id: 'presets', label: 'Presets & Decals' }),
  Object.freeze({ id: 'schemes', label: 'Saved Schemes' }),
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

function safeText(value, fallback = '') {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function safeHex(value, fallback = '#000000') {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountSpaceChassisPaintPanel(container, runtime, opts = {}) {
  const doc = container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceChassisPaintPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const baseListeners = [];
  let chassisListeners = [];
  let slotListeners = [];
  let presetListeners = [];
  let schemeListeners = [];
  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'chassis';
  let feedbackText = '';
  let feedbackOk = true;

  function on(target, eventName, handler, bucket = baseListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (const { target, eventName, handler } of bucket) {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    bucket.length = 0;
  }

  function setFeedback(message, ok = true) {
    feedbackText = safeText(message);
    feedbackOk = ok !== false;
    feedbackEl.textContent = feedbackText;
    feedbackEl.setAttribute('data-ok', feedbackOk ? 'true' : 'false');
  }

  const el = makeEl(doc, 'section', 'parity-scp-panel');
  el.dataset.parityFeature = 'space-chassis-paint';
  el.setAttribute('data-parity-feature', 'space-chassis-paint');
  el.setAttribute('data-parity-panel', 'space-chassis-paint');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-scp-header');
  const titleEl = makeEl(doc, 'h2', 'parity-scp-title', options.title ?? 'Space Chassis Paint & Decals');
  const statusEl = makeEl(doc, 'div', 'parity-scp-status', 'Ready');
  statusEl.setAttribute('data-scp-role', 'status');
  const feedbackEl = makeEl(doc, 'div', 'parity-scp-feedback', '');
  feedbackEl.setAttribute('data-scp-role', 'feedback');
  feedbackEl.setAttribute('data-ok', 'true');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'parity-scp-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabState() {
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const pane = tabPanels.get(tab.id);
      const isActive = tab.id === activeTab;
      if (btn) {
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        btn.setAttribute('data-active', isActive ? 'true' : 'false');
      }
      if (pane) {
        pane.setAttribute('data-active', isActive ? 'true' : 'false');
        if (isActive) {
          if (typeof pane.removeAttribute === 'function') pane.removeAttribute('hidden');
          pane.hidden = false;
        } else {
          pane.setAttribute('hidden', 'hidden');
          pane.hidden = true;
        }
      }
    }
    el.setAttribute('data-active-tab', activeTab);
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'parity-scp-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-scp-tab', tab.id);
    on(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      applyTabState();
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);

    const pane = makeEl(doc, 'div', 'parity-scp-tabpanel');
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('data-scp-panel', tab.id);
    tabPanels.set(tab.id, pane);
  }

  el.appendChild(tabBar);
  for (const tab of TABS) {
    el.appendChild(tabPanels.get(tab.id));
  }
  applyTabState();

  // --- Tab 1: Chassis & Slots ---
  const chassisPane = tabPanels.get('chassis');
  const chassisListWrap = makeEl(doc, 'div', 'parity-scp-chassis-list');
  const chassisMetaEl = makeEl(doc, 'div', 'parity-scp-chassis-meta', '');
  chassisMetaEl.setAttribute('data-scp-role', 'chassis-meta');
  const summaryEl = makeEl(doc, 'div', 'parity-scp-summary', '');
  summaryEl.setAttribute('data-scp-role', 'appearance-summary');
  const slotsWrap = makeEl(doc, 'div', 'parity-scp-slots');
  const resetPaintBtn = makeEl(doc, 'button', 'parity-scp-btn parity-scp-reset', 'Reset Chassis Paint');
  resetPaintBtn.type = 'button';
  resetPaintBtn.setAttribute('data-scp-action', 'reset-paint');
  on(resetPaintBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.resetPaint !== 'function') return;
    const res = runtime.resetPaint();
    if (res && res.ok === false) setFeedback(res.error ?? 'Failed to reset paint.', false);
    else setFeedback('Chassis paint reset to defaults.', true);
  });
  chassisPane.appendChild(makeEl(doc, 'h3', 'parity-scp-subtitle', 'Chassis Catalog'));
  chassisPane.appendChild(chassisListWrap);
  chassisPane.appendChild(chassisMetaEl);
  chassisPane.appendChild(summaryEl);
  chassisPane.appendChild(makeEl(doc, 'h3', 'parity-scp-subtitle', 'Paint Slots'));
  chassisPane.appendChild(slotsWrap);
  chassisPane.appendChild(resetPaintBtn);

  // --- Tab 2: Presets & Decals ---
  const presetsPane = tabPanels.get('presets');
  const presetsWrap = makeEl(doc, 'div', 'parity-scp-presets');
  const decalControls = makeEl(doc, 'div', 'parity-scp-decal-controls');
  const decalSlotSelect = makeEl(doc, 'select', 'parity-scp-select');
  decalSlotSelect.setAttribute('data-scp-control', 'decal-slot');
  const decalIdSelect = makeEl(doc, 'select', 'parity-scp-select');
  decalIdSelect.setAttribute('data-scp-control', 'decal-id');
  const decalOpacityInput = makeEl(doc, 'input', 'parity-scp-input');
  decalOpacityInput.type = 'text';
  decalOpacityInput.value = '1';
  decalOpacityInput.setAttribute('data-scp-control', 'decal-opacity');
  const applyDecalBtn = makeEl(doc, 'button', 'parity-scp-btn', 'Apply Decal');
  applyDecalBtn.type = 'button';
  applyDecalBtn.setAttribute('data-scp-action', 'apply-decal');
  const clearDecalBtn = makeEl(doc, 'button', 'parity-scp-btn', 'Clear Decal');
  clearDecalBtn.type = 'button';
  clearDecalBtn.setAttribute('data-scp-action', 'clear-decal');
  const decalStateList = makeEl(doc, 'ul', 'parity-scp-decal-list');

  on(applyDecalBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.setDecal !== 'function') return;
    const slot = decalSlotSelect.value;
    const decalId = decalIdSelect.value;
    const opacity = Number(decalOpacityInput.value);
    const res = runtime.setDecal(slot, decalId, opacity);
    if (res && res.ok === false) setFeedback(res.error ?? 'Failed to apply decal.', false);
    else setFeedback(`Applied decal ${decalId} to ${slot}.`, true);
  });

  on(clearDecalBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.setDecal !== 'function') return;
    const slot = decalSlotSelect.value;
    const res = runtime.setDecal(slot, 'none', 1);
    if (res && res.ok === false) setFeedback(res.error ?? 'Failed to clear decal.', false);
    else setFeedback(`Cleared decal on ${slot}.`, true);
  });

  decalControls.appendChild(makeEl(doc, 'label', 'parity-scp-label', 'Slot'));
  decalControls.appendChild(decalSlotSelect);
  decalControls.appendChild(makeEl(doc, 'label', 'parity-scp-label', 'Decal'));
  decalControls.appendChild(decalIdSelect);
  decalControls.appendChild(makeEl(doc, 'label', 'parity-scp-label', 'Opacity (0-1)'));
  decalControls.appendChild(decalOpacityInput);
  decalControls.appendChild(applyDecalBtn);
  decalControls.appendChild(clearDecalBtn);

  presetsPane.appendChild(makeEl(doc, 'h3', 'parity-scp-subtitle', 'Faction & Squadron Presets'));
  presetsPane.appendChild(presetsWrap);
  presetsPane.appendChild(makeEl(doc, 'h3', 'parity-scp-subtitle', 'Decals'));
  presetsPane.appendChild(decalControls);
  presetsPane.appendChild(decalStateList);

  // --- Tab 3: Saved Schemes ---
  const schemesPane = tabPanels.get('schemes');
  const schemeForm = makeEl(doc, 'div', 'parity-scp-scheme-form');
  const schemeNameInput = makeEl(doc, 'input', 'parity-scp-input');
  schemeNameInput.type = 'text';
  schemeNameInput.setAttribute('data-scp-control', 'scheme-name');
  schemeNameInput.setAttribute('placeholder', 'Scheme name');
  const saveSchemeBtn = makeEl(doc, 'button', 'parity-scp-btn', 'Save Scheme');
  saveSchemeBtn.type = 'button';
  saveSchemeBtn.setAttribute('data-scp-action', 'save-scheme');
  const schemeCapEl = makeEl(doc, 'div', 'parity-scp-scheme-cap', '');
  schemeCapEl.setAttribute('data-scp-role', 'scheme-cap');
  const schemesListWrap = makeEl(doc, 'ul', 'parity-scp-scheme-list');

  on(saveSchemeBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.saveCustomScheme !== 'function') return;
    const res = runtime.saveCustomScheme(schemeNameInput.value);
    if (res && res.ok === false) {
      setFeedback(res.error ?? 'Failed to save scheme.', false);
    } else {
      schemeNameInput.value = '';
      setFeedback(`Saved scheme ${safeText(res?.scheme?.name)}.`, true);
    }
  });

  schemeForm.appendChild(makeEl(doc, 'label', 'parity-scp-label', 'Name'));
  schemeForm.appendChild(schemeNameInput);
  schemeForm.appendChild(saveSchemeBtn);

  schemesPane.appendChild(makeEl(doc, 'h3', 'parity-scp-subtitle', 'Custom Paint Schemes'));
  schemesPane.appendChild(schemeForm);
  schemesPane.appendChild(schemeCapEl);
  schemesPane.appendChild(schemesListWrap);

  function renderChassisTab(snap) {
    const catalog = safeObj(snap.catalog);
    const chassisList = safeObjList(catalog.chassis);
    const slotList = safeObjList(catalog.slots);
    const colors = safeObj(snap.colors);

    clearBucket(chassisListeners);
    clearChildren(chassisListWrap);
    for (const chassis of chassisList) {
      const isSelected = chassis.id === snap.selectedChassisId;
      const btn = makeEl(doc, 'button', 'parity-scp-btn', `${safeText(chassis.name)} (${safeText(chassis.faction)})`);
      btn.type = 'button';
      btn.setAttribute('data-scp-chassis', safeText(chassis.id));
      btn.setAttribute('data-selected', isSelected ? 'true' : 'false');
      on(btn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.selectChassis !== 'function') return;
        const res = runtime.selectChassis(chassis.id);
        if (res && res.ok === false) setFeedback(res.error ?? 'Failed to select chassis.', false);
        else setFeedback(`Selected ${safeText(chassis.name)}.`, true);
      }, chassisListeners);
      chassisListWrap.appendChild(btn);
    }

    const sel = safeObj(snap.selectedChassis);
    chassisMetaEl.textContent =
      `Chassis: ${safeText(sel.name, '-')} | Class: ${safeText(sel.shipClass, '-')} | ` +
      `Faction: ${safeText(sel.faction, '-')} | Wire: ${safeText(sel.wireTag, 'PIHS')}`;
    summaryEl.textContent = safeText(snap.appearanceSummary, '');

    clearBucket(slotListeners);
    clearChildren(slotsWrap);
    for (const slot of slotList) {
      const entry = safeObj(colors[slot.key]);
      const hex = safeHex(entry.hex, '#000000');
      const row = makeEl(doc, 'div', 'parity-scp-slot-row');
      row.setAttribute('data-slot-key', safeText(slot.key));

      const swatch = makeEl(doc, 'span', 'parity-scp-swatch', '');
      swatch.setAttribute('data-slot-swatch', safeText(slot.key));
      if (swatch.style) swatch.style.backgroundColor = hex;

      const label = makeEl(doc, 'span', 'parity-scp-slot-label', `${safeText(slot.label)} (${hex})`);
      const input = makeEl(doc, 'input', 'parity-scp-input');
      input.type = 'text';
      input.value = hex;
      input.setAttribute('data-scp-slot-input', safeText(slot.key));

      const applyBtn = makeEl(doc, 'button', 'parity-scp-btn', 'Apply');
      applyBtn.type = 'button';
      applyBtn.setAttribute('data-scp-action', 'apply-slot');
      applyBtn.setAttribute('data-slot-key', safeText(slot.key));
      on(applyBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.setPaintSlot !== 'function') return;
        const res = runtime.setPaintSlot(slot.key, input.value);
        if (res && res.ok === false) setFeedback(res.error ?? 'Invalid color.', false);
        else setFeedback(`Updated ${safeText(slot.label)} to ${safeText(res?.color?.hex)}.`, true);
      }, slotListeners);

      row.appendChild(swatch);
      row.appendChild(label);
      row.appendChild(input);
      row.appendChild(applyBtn);
      slotsWrap.appendChild(row);
    }
  }

  function renderPresetsTab(snap) {
    const catalog = safeObj(snap.catalog);
    const presets = safeObjList(catalog.presets);
    const decalSlots = safeObjList(catalog.decalSlots);
    const decals = safeObjList(catalog.decals);
    const activeDecals = safeObj(snap.decals);

    clearBucket(presetListeners);
    clearChildren(presetsWrap);
    for (const preset of presets) {
      const isActive = preset.id === snap.activePresetId;
      const btn = makeEl(doc, 'button', 'parity-scp-btn', `${safeText(preset.name)} [${safeText(preset.faction)}]`);
      btn.type = 'button';
      btn.setAttribute('data-scp-preset', safeText(preset.id));
      btn.setAttribute('data-active', isActive ? 'true' : 'false');
      on(btn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.applyPreset !== 'function') return;
        const res = runtime.applyPreset(preset.id);
        if (res && res.ok === false) setFeedback(res.error ?? 'Failed to apply preset.', false);
        else setFeedback(`Applied preset ${safeText(preset.name)}.`, true);
      }, presetListeners);
      presetsWrap.appendChild(btn);
    }

    const prevSlot = decalSlotSelect.value;
    clearChildren(decalSlotSelect);
    for (const slot of decalSlots) {
      const opt = makeEl(doc, 'option', '', safeText(slot.label));
      opt.value = safeText(slot.key);
      decalSlotSelect.appendChild(opt);
    }
    if (prevSlot && decalSlots.some((s) => s.key === prevSlot)) {
      decalSlotSelect.value = prevSlot;
    } else if (decalSlots.length > 0) {
      decalSlotSelect.value = safeText(decalSlots[0].key);
    }

    const prevDecal = decalIdSelect.value;
    clearChildren(decalIdSelect);
    for (const d of decals) {
      const opt = makeEl(doc, 'option', '', `${safeText(d.label)} (${safeText(d.faction)})`);
      opt.value = safeText(d.id);
      decalIdSelect.appendChild(opt);
    }
    if (prevDecal && decals.some((d) => d.id === prevDecal)) {
      decalIdSelect.value = prevDecal;
    } else if (decals.length > 0) {
      decalIdSelect.value = safeText(decals[0].id);
    }

    clearChildren(decalStateList);
    for (const slot of decalSlots) {
      const rawState = activeDecals[slot.key];
      const state = rawState && typeof rawState === 'object' && !Array.isArray(rawState)
        ? rawState
        : { decalId: 'none', opacity: 1 };
      const li = makeEl(
        doc,
        'li',
        'parity-scp-decal-item',
        `${safeText(slot.label)}: ${safeText(state.decalId, 'none')} (${Math.round((Number(state.opacity) || 0) * 100)}%)`,
      );
      li.setAttribute('data-decal-slot', safeText(slot.key));
      decalStateList.appendChild(li);
    }
  }

  function renderSchemesTab(snap) {
    const schemes = safeObjList(snap.savedSchemes);
    const maxSchemes = Number.isFinite(snap.maxCustomSchemes) ? snap.maxCustomSchemes : 16;
    schemeCapEl.textContent = `Saved Schemes: ${schemes.length} / ${maxSchemes}`;

    clearBucket(schemeListeners);
    clearChildren(schemesListWrap);
    for (const scheme of schemes) {
      const li = makeEl(doc, 'li', 'parity-scp-scheme-item');
      li.setAttribute('data-scheme-id', safeText(scheme.id));

      const nameSpan = makeEl(
        doc,
        'span',
        'parity-scp-scheme-name',
        `${safeText(scheme.name)} [${safeText(scheme.chassisId)}]`,
      );

      const loadBtn = makeEl(doc, 'button', 'parity-scp-btn', 'Load');
      loadBtn.type = 'button';
      loadBtn.setAttribute('data-scp-action', 'load-scheme');
      loadBtn.setAttribute('data-scheme-id', safeText(scheme.id));
      on(loadBtn, 'click', () => {
        if (destroyed || !runtime) return;
        if (typeof runtime.selectChassis === 'function' && scheme.chassisId) {
          runtime.selectChassis(scheme.chassisId);
        }
        if (typeof runtime.setPaintSlot === 'function' && scheme.colors && typeof scheme.colors === 'object' && !Array.isArray(scheme.colors)) {
          for (const [slotKey, colorObj] of Object.entries(scheme.colors)) {
            runtime.setPaintSlot(slotKey, colorObj?.hex ?? colorObj);
          }
        }
        if (typeof runtime.setDecal === 'function' && scheme.decals && typeof scheme.decals === 'object' && !Array.isArray(scheme.decals)) {
          for (const [decalSlot, decalObj] of Object.entries(scheme.decals)) {
            runtime.setDecal(decalSlot, decalObj?.decalId ?? 'none', decalObj?.opacity ?? 1);
          }
        }
        setFeedback(`Loaded scheme ${safeText(scheme.name)}.`, true);
      }, schemeListeners);

      const deleteBtn = makeEl(doc, 'button', 'parity-scp-btn', 'Delete');
      deleteBtn.type = 'button';
      deleteBtn.setAttribute('data-scp-action', 'delete-scheme');
      deleteBtn.setAttribute('data-scheme-id', safeText(scheme.id));
      on(deleteBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.deleteCustomScheme !== 'function') return;
        const res = runtime.deleteCustomScheme(scheme.id);
        if (res && res.ok === false) setFeedback(res.error ?? 'Failed to delete scheme.', false);
        else setFeedback(`Deleted scheme ${safeText(scheme.name)}.`, true);
      }, schemeListeners);

      li.appendChild(nameSpan);
      li.appendChild(loadBtn);
      li.appendChild(deleteBtn);
      schemesListWrap.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    const sel = safeObj(snapshot.selectedChassis);
    const schema = safeObj(snapshot.schema);
    const chassisName = safeText(sel.name, '-');
    const schemeCount = safeObjList(snapshot.savedSchemes).length;
    const wireTag = safeText(schema.shipWireTag, 'PIHS');
    statusEl.textContent = `Chassis: ${chassisName} | Schemes: ${schemeCount} | Wire: ${wireTag}`;

    renderChassisTab(snapshot);
    renderPresetsTab(snapshot);
    renderSchemesTab(snapshot);
  }

  container.appendChild(el);
  const unsub = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  const initial = options.snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initial) update(initial);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsub === 'function') unsub();
    clearBucket(chassisListeners);
    clearBucket(slotListeners);
    clearBucket(presetListeners);
    clearBucket(schemeListeners);
    clearBucket(baseListeners);
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
