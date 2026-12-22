// Pure-DOM Live Appearance Tab, Wardrobe Outfits & Dye Palette UI panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.

const UI_TABS = Object.freeze([
  Object.freeze({ id: 'slots', label: 'Appearance Slots' }),
  Object.freeze({ id: 'outfits', label: 'Outfits' }),
  Object.freeze({ id: 'hue', label: 'Hue Palette' }),
]);

const SWATCH_PRESETS = Object.freeze([
  Object.freeze({ index: 0, label: '0 · Chalk' }),
  Object.freeze({ index: 32, label: '32 · Ochre' }),
  Object.freeze({ index: 64, label: '64 · Ember' }),
  Object.freeze({ index: 128, label: '128 · Forest' }),
  Object.freeze({ index: 192, label: '192 · Slate' }),
  Object.freeze({ index: 255, label: '255 · Obsidian' }),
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
    if (bucket) bucket.push({ node: btn, event: 'click', handler });
  }
  return btn;
}

function formatOutcome(res, label) {
  if (!res || typeof res !== 'object') return `${label}: ignored`;
  if (!res.ok) return `${label} rejected (${res.code ?? 'error'}): ${res.error ?? 'failed'}`;
  return `${label}: ok`;
}

function parseHueNumber(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return Number.NaN;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.NaN;
}

export function mountAppearanceTabWardrobePanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
  const persistentListeners = [];
  let dynamicListeners = [];
  let activeTab = 'slots';
  let selectedHueSlot = 'helmet';
  let latestSnap = null;
  let destroyed = false;

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { node, event, handler } = bucket[i];
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  function bind(node, event, handler, bucket = persistentListeners) {
    if (typeof node?.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    bucket.push({ node, event, handler });
  }

  function emitOutcome(label, res) {
    statusLine.textContent = formatOutcome(res, label);
    if (onAction) onAction(res);
  }

  const root = makeEl(doc, 'div', 'parity-appearance-tab-wardrobe-panel');
  setData(root, 'parityFeature', 'appearance-tab-wardrobe');

  // Header
  const header = makeEl(doc, 'header', 'patw-header');
  const titleEl = makeEl(doc, 'h2', 'patw-title', opts.title || 'Appearance Tab & Wardrobe');
  const tabToggleBtn = makeButton(
    doc,
    'patw-tab-enabled-btn',
    'Tab: Enabled',
    'tab-enabled-toggle',
    () => {
      if (destroyed || !runtime || typeof runtime.setTabEnabled !== 'function') return;
      const next = !(latestSnap ? latestSnap.tabEnabled : true);
      emitOutcome('Toggle tab', runtime.setTabEnabled(next));
    },
    persistentListeners,
  );
  const summaryLine = makeEl(doc, 'div', 'patw-summary', 'Equipped: 0 / 16 · Outfits: 0 / 24');
  setData(summaryLine, 'role', 'summary-line');
  const statusLine = makeEl(doc, 'div', 'patw-action-status', 'Ready');
  setData(statusLine, 'role', 'action-status');
  header.appendChild(titleEl);
  header.appendChild(tabToggleBtn);
  header.appendChild(summaryLine);
  header.appendChild(statusLine);
  root.appendChild(header);

  // Navigation Tabs
  const tabBar = makeEl(doc, 'nav', 'patw-tab-bar');
  setData(tabBar, 'role', 'tab-bar');
  const tabButtons = new Map();
  for (let i = 0; i < UI_TABS.length; i += 1) {
    const tab = UI_TABS[i];
    const btn = makeButton(
      doc,
      'patw-tab-btn',
      tab.label,
      'tab-button',
      () => {
        if (destroyed) return;
        activeTab = tab.id;
        syncTabState();
        if (latestSnap) renderActiveBody(latestSnap);
      },
      persistentListeners,
    );
    setData(btn, 'tab', tab.id);
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Tab Sections
  const slotsSection = makeEl(doc, 'section', 'patw-section patw-slots-section');
  setData(slotsSection, 'role', 'tab-panel');
  setData(slotsSection, 'tab', 'slots');

  const outfitsSection = makeEl(doc, 'section', 'patw-section patw-outfits-section');
  setData(outfitsSection, 'role', 'tab-panel');
  setData(outfitsSection, 'tab', 'outfits');

  const outfitsForm = makeEl(doc, 'div', 'patw-outfits-form');
  const outfitInput = makeEl(doc, 'input', 'patw-outfit-input');
  if (typeof outfitInput.setAttribute === 'function') {
    outfitInput.setAttribute('type', 'text');
    outfitInput.setAttribute('placeholder', 'Outfit preset name');
  }
  setData(outfitInput, 'role', 'outfit-name-input');
  const saveOutfitBtn = makeButton(
    doc,
    'patw-save-outfit-btn',
    'Save Outfit',
    'save-outfit-button',
    () => {
      if (destroyed || !runtime || typeof runtime.saveOutfit !== 'function') return;
      const res = runtime.saveOutfit(outfitInput.value ?? '');
      emitOutcome('Save outfit', res);
      if (res && res.ok) outfitInput.value = '';
    },
    persistentListeners,
  );
  outfitsForm.appendChild(outfitInput);
  outfitsForm.appendChild(saveOutfitBtn);
  const outfitsList = makeEl(doc, 'div', 'patw-outfits-list');
  setData(outfitsList, 'role', 'outfits-list');
  outfitsSection.appendChild(outfitsForm);
  outfitsSection.appendChild(outfitsList);

  const hueSection = makeEl(doc, 'section', 'patw-section patw-hue-section');
  setData(hueSection, 'role', 'tab-panel');
  setData(hueSection, 'tab', 'hue');

  const hueControls = makeEl(doc, 'div', 'patw-hue-controls');
  const hueSlotSelect = makeEl(doc, 'select', 'patw-hue-slot-select');
  setData(hueSlotSelect, 'role', 'hue-slot-select');
  bind(hueSlotSelect, 'change', () => {
    if (destroyed) return;
    selectedHueSlot = hueSlotSelect.value || 'helmet';
    if (latestSnap) renderHueInputs(latestSnap);
  });

  const primaryInput = makeEl(doc, 'input', 'patw-hue-input');
  if (typeof primaryInput.setAttribute === 'function') {
    primaryInput.setAttribute('type', 'number');
    primaryInput.setAttribute('min', '0');
    primaryInput.setAttribute('max', '255');
  }
  primaryInput.value = '0';
  setData(primaryInput, 'role', 'hue-primary-input');
  const applyPrimaryBtn = makeButton(
    doc,
    'patw-hue-apply-btn',
    'Apply Primary Hue',
    'hue-apply-primary',
    () => {
      if (destroyed || !runtime || typeof runtime.setHueIndex !== 'function') return;
      emitOutcome('Set primary hue', runtime.setHueIndex(selectedHueSlot, 'primary', parseHueNumber(primaryInput.value)));
    },
    persistentListeners,
  );

  const secondaryInput = makeEl(doc, 'input', 'patw-hue-input');
  if (typeof secondaryInput.setAttribute === 'function') {
    secondaryInput.setAttribute('type', 'number');
    secondaryInput.setAttribute('min', '0');
    secondaryInput.setAttribute('max', '255');
  }
  secondaryInput.value = '0';
  setData(secondaryInput, 'role', 'hue-secondary-input');
  const applySecondaryBtn = makeButton(
    doc,
    'patw-hue-apply-btn',
    'Apply Secondary Hue',
    'hue-apply-secondary',
    () => {
      if (destroyed || !runtime || typeof runtime.setHueIndex !== 'function') return;
      emitOutcome('Set secondary hue', runtime.setHueIndex(selectedHueSlot, 'secondary', parseHueNumber(secondaryInput.value)));
    },
    persistentListeners,
  );

  const swatchRow = makeEl(doc, 'div', 'patw-swatch-row');
  for (let i = 0; i < SWATCH_PRESETS.length; i += 1) {
    const swatch = SWATCH_PRESETS[i];
    const swatchBtn = makeButton(
      doc,
      'patw-swatch-btn',
      swatch.label,
      'hue-swatch',
      () => {
        if (destroyed || !runtime || typeof runtime.setHueIndex !== 'function') return;
        primaryInput.value = String(swatch.index);
        emitOutcome('Swatch hue', runtime.setHueIndex(selectedHueSlot, 'primary', swatch.index));
      },
      persistentListeners,
    );
    setData(swatchBtn, 'hueIndex', swatch.index);
    swatchRow.appendChild(swatchBtn);
  }

  const huePreviewList = makeEl(doc, 'div', 'patw-hue-preview-list');
  setData(huePreviewList, 'role', 'hue-preview-list');

  hueControls.appendChild(hueSlotSelect);
  hueControls.appendChild(primaryInput);
  hueControls.appendChild(applyPrimaryBtn);
  hueControls.appendChild(secondaryInput);
  hueControls.appendChild(applySecondaryBtn);
  hueSection.appendChild(hueControls);
  hueSection.appendChild(swatchRow);
  hueSection.appendChild(huePreviewList);

  root.appendChild(slotsSection);
  root.appendChild(outfitsSection);
  root.appendChild(hueSection);

  function syncTabState() {
    for (const [id, btn] of tabButtons.entries()) {
      setData(btn, 'active', id === activeTab ? 'true' : 'false');
    }
    if (slotsSection.style) slotsSection.style.display = activeTab === 'slots' ? '' : 'none';
    if (outfitsSection.style) outfitsSection.style.display = activeTab === 'outfits' ? '' : 'none';
    if (hueSection.style) hueSection.style.display = activeTab === 'hue' ? '' : 'none';
    setData(slotsSection, 'hidden', activeTab === 'slots' ? 'false' : 'true');
    setData(outfitsSection, 'hidden', activeTab === 'outfits' ? 'false' : 'true');
    setData(hueSection, 'hidden', activeTab === 'hue' ? 'false' : 'true');
  }

  function renderHeader(snap) {
    const enabled = Boolean(snap?.tabEnabled);
    tabToggleBtn.textContent = enabled ? 'Tab: Enabled' : 'Tab: Disabled';
    setData(tabToggleBtn, 'enabled', enabled ? 'true' : 'false');
    const equipped = Number.isFinite(snap?.equippedCount) ? snap.equippedCount : 0;
    const totalSlots = Array.isArray(snap?.slots) ? snap.slots.length : 16;
    const outfitCount = Number.isFinite(snap?.outfitCount) ? snap.outfitCount : 0;
    const maxOutfits = Number.isFinite(snap?.maxOutfits) ? snap.maxOutfits : 24;
    summaryLine.textContent = `Equipped: ${equipped} / ${totalSlots} · Outfits: ${outfitCount} / ${maxOutfits}`;
  }

  function renderSlots(snap) {
    clearNode(slotsSection);
    const slots = Array.isArray(snap?.slots)
      ? snap.slots.filter((s) => s && typeof s === 'object')
      : [];
    for (let i = 0; i < slots.length; i += 1) {
      const entry = slots[i];
      const row = makeEl(doc, 'div', 'patw-slot-row');
      setData(row, 'role', 'appearance-slot');
      setData(row, 'slot', entry.slot);

      const labelEl = makeEl(doc, 'span', 'patw-slot-label', `${entry.label} (${entry.category})`);
      const itemLabel = entry.item && typeof entry.item === 'object' ? entry.item.name : 'Empty';
      const itemEl = makeEl(doc, 'span', 'patw-slot-item', itemLabel);
      setData(itemEl, 'role', 'slot-item-name');

      const hueEl = makeEl(
        doc,
        'span',
        'patw-slot-hue',
        `P:${entry.hue?.primary ?? 0} S:${entry.hue?.secondary ?? 0}`,
      );
      setData(hueEl, 'role', 'slot-hue-readout');

      const visBtn = makeButton(
        doc,
        'patw-visibility-btn',
        entry.visible ? 'Hide' : 'Show',
        'slot-visibility-toggle',
        () => {
          if (destroyed || !runtime || typeof runtime.setSlotVisible !== 'function') return;
          emitOutcome(`Visibility ${entry.slot}`, runtime.setSlotVisible(entry.slot, !entry.visible));
        },
        dynamicListeners,
      );
      setData(visBtn, 'slot', entry.slot);
      setData(visBtn, 'visible', entry.visible ? 'true' : 'false');

      row.appendChild(labelEl);
      row.appendChild(itemEl);
      row.appendChild(hueEl);
      row.appendChild(visBtn);

      if (entry.item) {
        const clearBtn = makeButton(
          doc,
          'patw-clear-btn',
          'Clear',
          'slot-clear-button',
          () => {
            if (destroyed || !runtime || typeof runtime.clearSlot !== 'function') return;
            emitOutcome(`Clear ${entry.slot}`, runtime.clearSlot(entry.slot));
          },
          dynamicListeners,
        );
        setData(clearBtn, 'slot', entry.slot);
        row.appendChild(clearBtn);
      }

      slotsSection.appendChild(row);
    }
  }

  function renderOutfits(snap) {
    clearNode(outfitsList);
    const outfits = Array.isArray(snap?.outfits) ? snap.outfits : [];
    if (outfits.length === 0) {
      outfitsList.appendChild(makeEl(doc, 'div', 'patw-empty', 'No saved outfits yet.'));
      return;
    }
    for (let i = 0; i < outfits.length; i += 1) {
      const outfit = outfits[i];
      if (!outfit || typeof outfit !== 'object') continue;
      const row = makeEl(doc, 'div', 'patw-outfit-row');
      setData(row, 'role', 'outfit-row');
      setData(row, 'outfitName', outfit.name);
      setData(row, 'active', outfit.active ? 'true' : 'false');

      const nameEl = makeEl(doc, 'span', 'patw-outfit-name', outfit.name);
      setData(nameEl, 'role', 'outfit-name');
      const countEl = makeEl(doc, 'span', 'patw-outfit-count', `${outfit.equippedCount} items`);

      const loadBtn = makeButton(
        doc,
        'patw-load-outfit-btn',
        outfit.active ? 'Loaded' : 'Load',
        'load-outfit-button',
        () => {
          if (destroyed || !runtime || typeof runtime.loadOutfit !== 'function') return;
          emitOutcome('Load outfit', runtime.loadOutfit(outfit.name));
        },
        dynamicListeners,
      );
      setData(loadBtn, 'outfitName', outfit.name);

      const deleteBtn = makeButton(
        doc,
        'patw-delete-outfit-btn',
        'Delete',
        'delete-outfit-button',
        () => {
          if (destroyed || !runtime || typeof runtime.deleteOutfit !== 'function') return;
          emitOutcome('Delete outfit', runtime.deleteOutfit(outfit.name));
        },
        dynamicListeners,
      );
      setData(deleteBtn, 'outfitName', outfit.name);

      row.appendChild(nameEl);
      row.appendChild(countEl);
      row.appendChild(loadBtn);
      row.appendChild(deleteBtn);
      outfitsList.appendChild(row);
    }
  }

  function renderHueInputs(snap) {
    const slots = Array.isArray(snap?.slots)
      ? snap.slots.filter((s) => s && typeof s === 'object')
      : [];
    const activeEntry = slots.find((s) => s.slot === selectedHueSlot) ?? slots[0] ?? null;
    if (activeEntry) {
      selectedHueSlot = activeEntry.slot;
      hueSlotSelect.value = activeEntry.slot;
      primaryInput.value = String(activeEntry.hue?.primary ?? 0);
      secondaryInput.value = String(activeEntry.hue?.secondary ?? 0);
    }
  }

  function renderHuePalette(snap) {
    const slots = Array.isArray(snap?.slots)
      ? snap.slots.filter((s) => s && typeof s === 'object')
      : [];
    clearNode(hueSlotSelect);
    for (let i = 0; i < slots.length; i += 1) {
      const s = slots[i];
      const opt = makeEl(doc, 'option', '', s.label);
      opt.value = s.slot;
      if (typeof opt.setAttribute === 'function') opt.setAttribute('value', s.slot);
      hueSlotSelect.appendChild(opt);
    }
    renderHueInputs(snap);

    clearNode(huePreviewList);
    for (let i = 0; i < slots.length; i += 1) {
      const s = slots[i];
      const line = makeEl(
        doc,
        'div',
        'patw-hue-preview-row',
        `${s.label}: Primary ${s.hue?.primary ?? 0} / Secondary ${s.hue?.secondary ?? 0}`,
      );
      setData(line, 'role', 'hue-preview-row');
      setData(line, 'slot', s.slot);
      huePreviewList.appendChild(line);
    }
  }

  function renderActiveBody(snap) {
    clearBucket(dynamicListeners);
    renderSlots(snap);
    renderOutfits(snap);
    renderHuePalette(snap);
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    if (!raw || typeof raw !== 'object') return;
    const snap = raw;
    latestSnap = snap;
    renderHeader(snap);
    syncTabState();
    renderActiveBody(snap);
  }

  let unsubscribe = null;
  if (opts.autoSubscribe !== false && runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  syncTabState();
  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearBucket(dynamicListeners);
    clearBucket(persistentListeners);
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
