// Pure-DOM tabbed Live Options, Graphics Presets & Keybinds panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps,
// zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'graphics', label: 'Graphics' }),
  Object.freeze({ id: 'audio', label: 'Audio' }),
  Object.freeze({ id: 'controls', label: 'Controls' }),
  Object.freeze({ id: 'hud', label: 'HUD' }),
  Object.freeze({ id: 'keybinds', label: 'Keybinds' }),
  Object.freeze({ id: 'io', label: 'Import/Export' }),
]);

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

function removeAttr(node, name) {
  if (typeof node.removeAttribute === 'function') {
    node.removeAttribute(name);
  }
}

function setHidden(node, hidden) {
  const flag = Boolean(hidden);
  node.hidden = flag;
  if (flag) {
    setAttr(node, 'hidden', '');
    setAttr(node, 'aria-hidden', 'true');
  } else {
    removeAttr(node, 'hidden');
    removeAttr(node, 'aria-hidden');
  }
}

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function capitalize(str) {
  if (!str) return '';
  return str[0].toUpperCase() + str.slice(1);
}

function formatNumberReadout(category, key, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  if (category === 'audio' && key.endsWith('Volume')) {
    return `${Math.round(value * 100)}%`;
  }
  if (category === 'controls' && key === 'cameraFov') {
    return `${Math.round(value)}°`;
  }
  if (category === 'graphics' && key === 'viewDistance') {
    return `${Math.round(value)}m`;
  }
  if (category === 'graphics' && key === 'frameCap') {
    return value === 0 ? 'Uncapped' : `${Math.round(value)} fps`;
  }
  if (category === 'hud' && key === 'scale') {
    return `${Math.round(value * 100)}%`;
  }
  return String(Math.round(value * 100) / 100);
}

function formatActionBinding(combo) {
  return typeof combo === 'string' && combo ? combo : 'Unbound';
}

export function mountOptionsKeybindsPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountOptionsKeybindsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountOptionsKeybindsPanel requires a runtime instance');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountOptionsKeybindsPanel requires a valid DOM document');
  }

  let destroyed = false;
  let activeTab = 'graphics';
  let unsubscribe = null;
  const listeners = [];
  const rowListeners = [];
  const controlBindings = [];
  const presetButtons = new Map();
  const tabButtons = new Map();
  const tabPanels = new Map();
  const keybindRows = new Map();
  let renderedActionSignature = '';

  function listen(target, event, handler, trackAsRow = false) {
    target.addEventListener(event, handler);
    const entry = { target, event, handler };
    if (trackAsRow) {
      rowListeners.push(entry);
    } else {
      listeners.push(entry);
    }
  }

  function clearRowListeners() {
    while (rowListeners.length > 0) {
      const { target, event, handler } = rowListeners.pop();
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
    }
  }

  function getSnapshotSafe() {
    return typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null;
  }

  const root = makeEl(doc, 'section', 'parity-options-keybinds');
  setData(root, 'parityFeature', 'options-keybinds');
  setAttr(root, 'data-parity-feature', 'options-keybinds');
  setAttr(root, 'aria-label', 'Options and Keybinds');

  // Header
  const header = makeEl(doc, 'header', 'parity-okb-header');
  const title = makeEl(doc, 'h2', 'parity-okb-title', 'Options & Keybinds');
  header.appendChild(title);
  root.appendChild(header);

  // Tab bar
  const tablist = makeEl(doc, 'div', 'parity-okb-tabs');
  setAttr(tablist, 'role', 'tablist');
  for (const tab of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-okb-tab', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'data-tab', tab.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      selectTab(tab.id);
    });
    tabButtons.set(tab.id, btn);
    tablist.appendChild(btn);

    const panel = makeEl(doc, 'div', `parity-okb-panel parity-okb-panel-${tab.id}`);
    setData(panel, 'panel', tab.id);
    setAttr(panel, 'role', 'tabpanel');
    setAttr(panel, 'data-panel', tab.id);
    tabPanels.set(tab.id, panel);
  }
  root.appendChild(tablist);

  const panelsWrap = makeEl(doc, 'div', 'parity-okb-panels');
  for (const tab of TAB_DEFS) {
    panelsWrap.appendChild(tabPanels.get(tab.id));
  }
  root.appendChild(panelsWrap);

  function selectTab(tabId) {
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const tab of TAB_DEFS) {
      const selected = tab.id === activeTab;
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
      setHidden(panel, !selected);
    }
  }

  function makeResetButton(category, labelText = 'Reset Category') {
    const btn = makeEl(doc, 'button', 'parity-okb-reset-btn', labelText);
    btn.type = 'button';
    setData(btn, 'role', 'reset-category');
    setData(btn, 'category', category);
    setAttr(btn, 'data-category', category);
    listen(btn, 'click', () => {
      if (destroyed || typeof runtime.resetCategory !== 'function') return;
      runtime.resetCategory(category);
    });
    return btn;
  }

  function buildOptionControl(parent, category, key, spec) {
    if (!spec || typeof spec !== 'object') return;
    const row = makeEl(doc, 'div', 'parity-okb-field');
    setData(row, 'category', category);
    setData(row, 'key', key);

    const label = makeEl(doc, 'label', 'parity-okb-label', spec.label ?? key);
    row.appendChild(label);

    if (spec.type === 'number') {
      const input = makeEl(doc, 'input', 'parity-okb-range');
      input.type = 'range';
      input.name = `${category}.${key}`;
      input.min = String(spec.min ?? 0);
      input.max = String(spec.max ?? 1);
      input.step = String(spec.step ?? 0.01);
      setData(input, 'category', category);
      setData(input, 'key', key);
      const readout = makeEl(doc, 'span', 'parity-okb-readout', '0');
      setData(readout, 'role', 'readout');
      listen(input, 'input', () => {
        if (destroyed || typeof runtime.setOption !== 'function') return;
        const n = Number(input.value);
        if (Number.isFinite(n)) runtime.setOption(category, key, n);
      });
      listen(input, 'change', () => {
        if (destroyed || typeof runtime.setOption !== 'function') return;
        const n = Number(input.value);
        if (Number.isFinite(n)) runtime.setOption(category, key, n);
      });
      row.appendChild(input);
      row.appendChild(readout);
      controlBindings.push({ category, key, type: 'number', input, readout });
    } else if (spec.type === 'boolean') {
      const input = makeEl(doc, 'input', 'parity-okb-checkbox');
      input.type = 'checkbox';
      input.name = `${category}.${key}`;
      setData(input, 'category', category);
      setData(input, 'key', key);
      listen(input, 'change', () => {
        if (destroyed || typeof runtime.setOption !== 'function') return;
        runtime.setOption(category, key, Boolean(input.checked));
      });
      row.appendChild(input);
      controlBindings.push({ category, key, type: 'boolean', input, readout: null });
    } else if (spec.type === 'enum') {
      const select = makeEl(doc, 'select', 'parity-okb-select');
      select.name = `${category}.${key}`;
      setData(select, 'category', category);
      setData(select, 'key', key);
      for (const optValue of Array.isArray(spec.values) ? spec.values : []) {
        const optionEl = makeEl(doc, 'option', '', optValue);
        optionEl.value = String(optValue);
        select.appendChild(optionEl);
      }
      listen(select, 'change', () => {
        if (destroyed || typeof runtime.setOption !== 'function') return;
        runtime.setOption(category, key, select.value);
      });
      row.appendChild(select);
      controlBindings.push({ category, key, type: 'enum', input: select, readout: null });
    }

    parent.appendChild(row);
  }

  const initialSnap = getSnapshotSafe();
  const schema = initialSnap?.schema && typeof initialSnap.schema === 'object' ? initialSnap.schema : {};

  // --- Graphics Tab ---
  const graphicsPanel = tabPanels.get('graphics');
  const presetBar = makeEl(doc, 'div', 'parity-okb-presets');
  setData(presetBar, 'role', 'preset-bar');
  const presetLabel = makeEl(doc, 'span', 'parity-okb-label', 'Presets');
  presetBar.appendChild(presetLabel);
  const presetNames = Array.isArray(initialSnap?.presets)
    ? initialSnap.presets
    : ['classic', 'remaster', 'ultra'];
  for (const presetName of presetNames) {
    const btn = makeEl(doc, 'button', 'parity-okb-preset-btn', capitalize(presetName));
    btn.type = 'button';
    setData(btn, 'preset', presetName);
    setAttr(btn, 'data-preset', presetName);
    setAttr(btn, 'aria-pressed', 'false');
    listen(btn, 'click', () => {
      if (destroyed || typeof runtime.applyPreset !== 'function') return;
      runtime.applyPreset(presetName);
    });
    presetButtons.set(presetName, btn);
    presetBar.appendChild(btn);
  }
  graphicsPanel.appendChild(presetBar);

  const graphicsFields = makeEl(doc, 'div', 'parity-okb-fields');
  const graphicsSchema = schema.graphics && typeof schema.graphics === 'object' ? schema.graphics : {};
  for (const key of Object.keys(graphicsSchema)) {
    if (key === 'preset') continue;
    buildOptionControl(graphicsFields, 'graphics', key, graphicsSchema[key]);
  }
  graphicsPanel.appendChild(graphicsFields);
  const floraNote = makeEl(doc, 'div', 'parity-okb-meta', '');
  setData(floraNote, 'role', 'flora-summary');
  graphicsPanel.appendChild(floraNote);
  graphicsPanel.appendChild(makeResetButton('graphics'));

  // --- Audio Tab ---
  const audioPanel = tabPanels.get('audio');
  const audioFields = makeEl(doc, 'div', 'parity-okb-fields');
  const audioSchema = schema.audio && typeof schema.audio === 'object' ? schema.audio : {};
  for (const key of Object.keys(audioSchema)) {
    buildOptionControl(audioFields, 'audio', key, audioSchema[key]);
  }
  audioPanel.appendChild(audioFields);
  const audioSummary = makeEl(doc, 'div', 'parity-okb-meta', '');
  setData(audioSummary, 'role', 'audio-summary');
  audioPanel.appendChild(audioSummary);
  audioPanel.appendChild(makeResetButton('audio'));

  // --- Controls Tab ---
  const controlsPanel = tabPanels.get('controls');
  const controlsFields = makeEl(doc, 'div', 'parity-okb-fields');
  const controlsSchema = schema.controls && typeof schema.controls === 'object' ? schema.controls : {};
  for (const key of Object.keys(controlsSchema)) {
    buildOptionControl(controlsFields, 'controls', key, controlsSchema[key]);
  }
  controlsPanel.appendChild(controlsFields);
  const cameraSummary = makeEl(doc, 'div', 'parity-okb-meta', '');
  setData(cameraSummary, 'role', 'camera-summary');
  controlsPanel.appendChild(cameraSummary);
  controlsPanel.appendChild(makeResetButton('controls'));

  // --- HUD Tab (+ Network subsection) ---
  const hudPanel = tabPanels.get('hud');
  const hudFields = makeEl(doc, 'div', 'parity-okb-fields');
  const hudSchema = schema.hud && typeof schema.hud === 'object' ? schema.hud : {};
  for (const key of Object.keys(hudSchema)) {
    buildOptionControl(hudFields, 'hud', key, hudSchema[key]);
  }
  hudPanel.appendChild(hudFields);
  hudPanel.appendChild(makeResetButton('hud'));

  const networkSchema = schema.network && typeof schema.network === 'object' ? schema.network : {};
  if (Object.keys(networkSchema).length > 0) {
    const netSection = makeEl(doc, 'div', 'parity-okb-subsection');
    setData(netSection, 'section', 'network');
    const netHeading = makeEl(doc, 'h3', 'parity-okb-subheading', 'Network');
    netSection.appendChild(netHeading);
    for (const key of Object.keys(networkSchema)) {
      buildOptionControl(netSection, 'network', key, networkSchema[key]);
    }
    netSection.appendChild(makeResetButton('network', 'Reset Network'));
    hudPanel.appendChild(netSection);
  }

  // --- Keybinds Tab ---
  const keybindsPanel = tabPanels.get('keybinds');
  const conflictBadge = makeEl(doc, 'div', 'parity-okb-conflict-badge', '');
  setData(conflictBadge, 'role', 'conflict-badge');
  setAttr(conflictBadge, 'role', 'alert');
  setHidden(conflictBadge, true);
  keybindsPanel.appendChild(conflictBadge);

  const keybindList = makeEl(doc, 'div', 'parity-okb-keybind-list');
  setData(keybindList, 'role', 'keybind-list');
  keybindsPanel.appendChild(keybindList);
  keybindsPanel.appendChild(makeResetButton('keybinds'));

  // --- Import/Export Tab ---
  const ioPanel = tabPanels.get('io');
  const ioLabel = makeEl(doc, 'label', 'parity-okb-label', 'Configuration JSON');
  const ioTextarea = makeEl(doc, 'textarea', 'parity-okb-textarea');
  setData(ioTextarea, 'role', 'config-textarea');
  setAttr(ioTextarea, 'rows', '10');
  setAttr(ioTextarea, 'aria-label', 'Configuration JSON');

  const ioActions = makeEl(doc, 'div', 'parity-okb-io-actions');
  const exportBtn = makeEl(doc, 'button', 'parity-okb-btn', 'Export Config');
  exportBtn.type = 'button';
  setData(exportBtn, 'role', 'export-config');
  const importBtn = makeEl(doc, 'button', 'parity-okb-btn', 'Import Config');
  importBtn.type = 'button';
  setData(importBtn, 'role', 'import-config');
  const resetAllBtn = makeEl(doc, 'button', 'parity-okb-btn parity-okb-btn-danger', 'Reset All');
  resetAllBtn.type = 'button';
  setData(resetAllBtn, 'role', 'reset-all');

  const ioStatus = makeEl(doc, 'div', 'parity-okb-status', '');
  setData(ioStatus, 'role', 'io-status');
  setAttr(ioStatus, 'aria-live', 'polite');

  listen(exportBtn, 'click', () => {
    if (destroyed || typeof runtime.exportConfig !== 'function') return;
    ioTextarea.value = runtime.exportConfig();
    ioStatus.textContent = 'Exported current configuration.';
    setData(ioStatus, 'state', 'ok');
  });

  listen(importBtn, 'click', () => {
    if (destroyed || typeof runtime.importConfig !== 'function') return;
    const res = runtime.importConfig(ioTextarea.value);
    if (res && res.ok) {
      ioStatus.textContent = 'Imported configuration successfully.';
      setData(ioStatus, 'state', 'ok');
    } else {
      const reason = res?.reason ?? 'invalidConfig';
      const where = res?.path ? ` (${res.path})` : '';
      ioStatus.textContent = `Import failed: ${reason}${where}`;
      setData(ioStatus, 'state', 'error');
    }
  });

  listen(resetAllBtn, 'click', () => {
    if (destroyed || typeof runtime.reset !== 'function') return;
    runtime.reset();
    ioStatus.textContent = 'Reset all options and keybinds to defaults.';
    setData(ioStatus, 'state', 'ok');
  });

  ioActions.appendChild(exportBtn);
  ioActions.appendChild(importBtn);
  ioActions.appendChild(resetAllBtn);
  ioPanel.appendChild(ioLabel);
  ioPanel.appendChild(ioTextarea);
  ioPanel.appendChild(ioActions);
  ioPanel.appendChild(ioStatus);

  function rebuildKeybindRows(actions) {
    clearRowListeners();
    clearChildren(keybindList);
    keybindRows.clear();

    for (const action of actions) {
      const row = makeEl(doc, 'div', 'parity-okb-keybind-row');
      setData(row, 'action', action.id);
      setAttr(row, 'data-action', action.id);

      const nameEl = makeEl(doc, 'span', 'parity-okb-keybind-label', action.label ?? action.id);
      const comboEl = makeEl(doc, 'span', 'parity-okb-keybind-current', 'Unbound');
      setData(comboEl, 'role', 'current-combo');

      const input = makeEl(doc, 'input', 'parity-okb-keybind-input');
      input.type = 'text';
      input.name = `keybind.${action.id}`;
      setData(input, 'role', 'keybind-input');
      setData(input, 'action', action.id);
      setAttr(input, 'placeholder', 'e.g. Shift+F1');

      const bindBtn = makeEl(doc, 'button', 'parity-okb-btn', 'Bind');
      bindBtn.type = 'button';
      setData(bindBtn, 'role', 'bind-key');
      setData(bindBtn, 'action', action.id);

      const unbindBtn = makeEl(doc, 'button', 'parity-okb-btn', 'Unbind');
      unbindBtn.type = 'button';
      setData(unbindBtn, 'role', 'unbind-key');
      setData(unbindBtn, 'action', action.id);

      const rowBadge = makeEl(doc, 'span', 'parity-okb-row-conflict', '');
      setData(rowBadge, 'role', 'row-conflict');
      setHidden(rowBadge, true);

      listen(bindBtn, 'click', () => {
        if (destroyed || typeof runtime.bindKey !== 'function') return;
        const res = runtime.bindKey(action.id, input.value);
        if (res && !res.ok) {
          const msg =
            res.reason === 'conflict'
              ? `Conflict: ${res.combo} is already bound to ${res.conflictWith}`
              : `Invalid keybind: ${res.reason}`;
          conflictBadge.textContent = msg;
          setHidden(conflictBadge, false);
          setData(conflictBadge, 'reason', res.reason ?? 'error');
        }
      }, true);

      listen(unbindBtn, 'click', () => {
        if (destroyed || typeof runtime.unbindKey !== 'function') return;
        runtime.unbindKey(action.id);
      }, true);

      row.appendChild(nameEl);
      row.appendChild(comboEl);
      row.appendChild(input);
      row.appendChild(bindBtn);
      row.appendChild(unbindBtn);
      row.appendChild(rowBadge);
      keybindList.appendChild(row);
      keybindRows.set(action.id, { row, comboEl, input, rowBadge });
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? getSnapshotSafe();
    if (!snap || typeof snap !== 'object') return;

    const optsState = snap.options && typeof snap.options === 'object' ? snap.options : {};
    const activePreset = optsState.graphics?.preset ?? '';
    for (const [presetName, btn] of presetButtons.entries()) {
      const pressed = presetName === activePreset;
      setAttr(btn, 'aria-pressed', pressed ? 'true' : 'false');
      setData(btn, 'active', pressed ? 'true' : 'false');
    }

    for (const binding of controlBindings) {
      const val = optsState[binding.category]?.[binding.key];
      if (val === undefined) continue;
      if (binding.type === 'number') {
        binding.input.value = String(val);
        if (binding.readout) {
          binding.readout.textContent = formatNumberReadout(binding.category, binding.key, val);
        }
      } else if (binding.type === 'boolean') {
        binding.input.checked = Boolean(val);
      } else if (binding.type === 'enum') {
        binding.input.value = String(val);
      }
    }

    if (snap.derived?.flora && typeof snap.derived.flora === 'object') {
      const fl = snap.derived.flora;
      floraNote.textContent = `Flora (${fl.profile}): effective density ${fl.densityMultiplier}x`;
    }
    if (snap.derived?.audio && typeof snap.derived.audio === 'object') {
      const au = snap.derived.audio;
      audioSummary.textContent = `Effective — Master ${Math.round(au.master * 100)}% · SFX ${Math.round(au.sfx * 100)}% · Music ${Math.round(au.music * 100)}%`;
    }
    if (snap.derived?.camera && typeof snap.derived.camera === 'object') {
      const cam = snap.derived.camera;
      cameraSummary.textContent = `FOV ${cam.fov}° · Chase ${cam.chaseCam ? 'On' : 'Off'} (${cam.distance}m)`;
    }

    // Keybinds
    const actions = Array.isArray(snap.actions)
      ? snap.actions.filter((a) => a && typeof a === 'object')
      : [];
    const sig = actions.map((a) => a.id).join('|');
    if (sig !== renderedActionSignature) {
      renderedActionSignature = sig;
      rebuildKeybindRows(actions);
    }

    const conflictActions = new Set();
    const conflicts = Array.isArray(snap.conflicts)
      ? snap.conflicts.filter((c) => c && typeof c === 'object')
      : [];
    for (const c of conflicts) {
      if (Array.isArray(c.actions)) {
        for (const aId of c.actions) conflictActions.add(aId);
      }
    }
    const lastConflict = snap.lastConflict && typeof snap.lastConflict === 'object' ? snap.lastConflict : null;
    if (lastConflict) {
      conflictActions.add(lastConflict.actionId);
      if (lastConflict.conflictWith) conflictActions.add(lastConflict.conflictWith);
      conflictBadge.textContent = `Conflict: ${lastConflict.combo} is already bound to ${lastConflict.conflictWith}`;
      setHidden(conflictBadge, false);
      setData(conflictBadge, 'reason', 'conflict');
    } else if (conflicts.length > 0) {
      const first = conflicts[0];
      const actionNames = Array.isArray(first.actions) ? first.actions.join(', ') : '';
      conflictBadge.textContent = `Conflict: ${first.combo} shared by ${actionNames}`;
      setHidden(conflictBadge, false);
      setData(conflictBadge, 'reason', 'conflict');
    } else {
      conflictBadge.textContent = '';
      setHidden(conflictBadge, true);
      setData(conflictBadge, 'reason', '');
    }

    const keybinds = snap.keybinds && typeof snap.keybinds === 'object' ? snap.keybinds : {};
    for (const [actionId, entry] of keybindRows.entries()) {
      const combo = keybinds[actionId] ?? null;
      entry.comboEl.textContent = formatActionBinding(combo);
      entry.input.value = combo ?? '';
      const hasConflict = conflictActions.has(actionId);
      setData(entry.row, 'conflict', hasConflict ? 'true' : 'false');
      if (hasConflict) {
        entry.rowBadge.textContent = 'Conflict';
        setHidden(entry.rowBadge, false);
      } else {
        entry.rowBadge.textContent = '';
        setHidden(entry.rowBadge, true);
      }
    }
  }

  selectTab(activeTab);
  container.appendChild(root);
  update(initialSnap);

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearRowListeners();
    while (listeners.length > 0) {
      const { target, event, handler } = listeners.pop();
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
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
