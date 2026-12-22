// Pure-DOM Macros, 24-Slot Toolbar & Pet Toolbar panel.
// Zero external dependencies, zero Node-only APIs, safe DOM construction only.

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

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0.0s';
  return `${(ms / 1000).toFixed(1)}s`;
}

export function mountMacrosHotbarsPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountMacrosHotbarsPanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountMacrosHotbarsPanel requires a valid DOM document');
  }

  const root = makeEl(doc, 'section', 'parity-macros-hotbars-panel');
  setData(root, 'parityFeature', 'macros-hotbars');
  root.setAttribute?.('aria-label', 'Macros and Hotbars');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-macros-header');
  const titleEl = makeEl(doc, 'h3', 'parity-macros-title', options.title ?? 'Macros & Hotbars');
  const summaryEl = makeEl(doc, 'div', 'parity-macros-summary', 'Pane 1 | 0 macros');
  setData(summaryEl, 'role', 'summary');
  header.appendChild(titleEl);
  header.appendChild(summaryEl);
  root.appendChild(header);

  // --- 24-Slot 2-Row Toolbar ---
  const toolbarSection = makeEl(doc, 'div', 'parity-macros-toolbar');
  setData(toolbarSection, 'section', 'toolbar');
  const toolbarTitle = makeEl(doc, 'h4', 'parity-macros-subtitle', 'Toolbar (24 Slots)');
  const row0 = makeEl(doc, 'div', 'parity-macros-toolbar-row');
  setData(row0, 'row', '0');
  const row1 = makeEl(doc, 'div', 'parity-macros-toolbar-row');
  setData(row1, 'row', '1');
  toolbarSection.appendChild(toolbarTitle);
  toolbarSection.appendChild(row0);
  toolbarSection.appendChild(row1);
  root.appendChild(toolbarSection);

  // --- Pet Toolbar (9 Slots) ---
  const petSection = makeEl(doc, 'div', 'parity-macros-pet-toolbar');
  setData(petSection, 'section', 'pet-toolbar');
  const petTitle = makeEl(doc, 'h4', 'parity-macros-subtitle', 'Pet Toolbar');
  const petRow = makeEl(doc, 'div', 'parity-macros-pet-row');
  setData(petRow, 'role', 'pet-slots');
  petSection.appendChild(petTitle);
  petSection.appendChild(petRow);
  root.appendChild(petSection);

  // --- Macro Editor & List ---
  const macroSection = makeEl(doc, 'div', 'parity-macros-editor-section');
  setData(macroSection, 'section', 'macros');
  const macroTitle = makeEl(doc, 'h4', 'parity-macros-subtitle', 'Macro Editor');

  const nameLabel = makeEl(doc, 'label', 'parity-macros-label', 'Name');
  const nameInput = makeEl(doc, 'input', 'parity-macros-name-input');
  nameInput.type = 'text';
  nameInput.placeholder = 'macro_name';
  setData(nameInput, 'role', 'macro-name');

  const scriptLabel = makeEl(doc, 'label', 'parity-macros-label', 'Script');
  const scriptInput = makeEl(doc, 'textarea', 'parity-macros-script-input');
  scriptInput.placeholder = '/target target; /pause 1.0; /attack';
  setData(scriptInput, 'role', 'macro-script');

  const controls = makeEl(doc, 'div', 'parity-macros-controls');
  const saveBtn = makeEl(doc, 'button', 'parity-macros-save-btn', 'Save Macro');
  saveBtn.type = 'button';
  setData(saveBtn, 'action', 'save-macro');

  const runBtn = makeEl(doc, 'button', 'parity-macros-run-btn', 'Run Macro');
  runBtn.type = 'button';
  setData(runBtn, 'action', 'run-macro');

  controls.appendChild(saveBtn);
  controls.appendChild(runBtn);

  const listTitle = makeEl(doc, 'h4', 'parity-macros-subtitle', 'Saved Macros');
  const macroList = makeEl(doc, 'ul', 'parity-macros-list');
  setData(macroList, 'role', 'macro-list');

  macroSection.appendChild(macroTitle);
  macroSection.appendChild(nameLabel);
  macroSection.appendChild(nameInput);
  macroSection.appendChild(scriptLabel);
  macroSection.appendChild(scriptInput);
  macroSection.appendChild(controls);
  macroSection.appendChild(listTitle);
  macroSection.appendChild(macroList);
  root.appendChild(macroSection);

  // --- Last Run / Execution Plan ---
  const planSection = makeEl(doc, 'div', 'parity-macros-plan-section');
  setData(planSection, 'section', 'last-run');
  const planTitle = makeEl(doc, 'h4', 'parity-macros-subtitle', 'Execution Plan');
  const planSummary = makeEl(doc, 'div', 'parity-macros-plan-summary', 'No macro run yet');
  setData(planSummary, 'role', 'plan-summary');
  const planList = makeEl(doc, 'ul', 'parity-macros-plan-list');
  setData(planList, 'role', 'plan-list');
  planSection.appendChild(planTitle);
  planSection.appendChild(planSummary);
  planSection.appendChild(planList);
  root.appendChild(planSection);

  container.appendChild(root);

  let destroyed = false;
  let staticHandlers = [];
  let dynamicHandlers = [];
  let unsubscribe = null;

  function addStaticClick(node, handler) {
    if (typeof node.addEventListener === 'function') {
      node.addEventListener('click', handler);
      staticHandlers.push({ node, event: 'click', handler });
    }
  }

  function addDynamicClick(node, handler) {
    if (typeof node.addEventListener === 'function') {
      node.addEventListener('click', handler);
      dynamicHandlers.push({ node, event: 'click', handler });
    }
  }

  function clearDynamicHandlers() {
    for (const { node, event, handler } of dynamicHandlers) {
      node.removeEventListener?.(event, handler);
    }
    dynamicHandlers = [];
  }

  function createSlotButton(slotEntry, currentPane) {
    const entry = slotEntry && typeof slotEntry === 'object' && !Array.isArray(slotEntry)
      ? slotEntry
      : {};
    const slot = entry.slot ?? 0;
    const binding = entry.binding && typeof entry.binding === 'object' && !Array.isArray(entry.binding)
      ? entry.binding
      : null;
    const cooldown = entry.cooldown && typeof entry.cooldown === 'object' && !Array.isArray(entry.cooldown)
      ? entry.cooldown
      : null;
    const labelText = binding
      ? `${slot + 1}: ${binding.label || binding.actionId || binding.itemKey || 'Macro'}`
      : `${slot + 1}: --`;
    const btnText = cooldown && cooldown.active
      ? `${labelText} (${formatDuration(cooldown.remainingMs)})`
      : labelText;
    const btn = makeEl(doc, 'button', 'parity-macros-slot-btn', btnText);
    btn.type = 'button';
    setData(btn, 'slot', String(slot));
    setData(btn, 'pane', String(currentPane));
    setData(btn, 'row', String(slot < 12 ? 0 : 1));
    setData(btn, 'bound', binding ? 'true' : 'false');
    if (binding?.kind) setData(btn, 'kind', binding.kind);
    addDynamicClick(btn, () => {
      if (destroyed || !runtime || typeof runtime.triggerSlot !== 'function') return;
      runtime.triggerSlot(currentPane, slot);
    });
    return btn;
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    clearDynamicHandlers();

    const currentPane = Number.isInteger(snapshot.currentPane) ? snapshot.currentPane : 0;
    const macros = (Array.isArray(snapshot.macros) ? snapshot.macros : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    const slotCount = Number.isInteger(snapshot.slotCount) ? snapshot.slotCount : 24;
    summaryEl.textContent = `Pane ${currentPane + 1} | ${slotCount} slots | ${macros.length} macros`;

    // 24-slot 2-row toolbar
    clearNode(row0);
    clearNode(row1);
    const slots = Array.isArray(snapshot.slots) ? snapshot.slots : [];
    for (let i = 0; i < 24; i += 1) {
      const entry = slots[i] ?? { slot: i, binding: null, cooldown: null };
      const btn = createSlotButton(entry, currentPane);
      if (i < 12) row0.appendChild(btn);
      else row1.appendChild(btn);
    }

    // Pet toolbar
    clearNode(petRow);
    const petSlots = Array.isArray(snapshot.petSlots) ? snapshot.petSlots : [];
    const petCount = Number.isInteger(snapshot.petSlotCount) ? snapshot.petSlotCount : (petSlots.length || 9);
    for (let i = 0; i < petCount; i += 1) {
      const rawEntry = petSlots[i];
      const entry = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry)
        ? rawEntry
        : { slot: i, binding: null };
      const binding = entry.binding && typeof entry.binding === 'object' && !Array.isArray(entry.binding)
        ? entry.binding
        : null;
      const label = binding ? `P${i + 1}: ${binding.label || binding.actionId || 'Pet'}` : `P${i + 1}: --`;
      const btn = makeEl(doc, 'button', 'parity-macros-pet-slot-btn', label);
      btn.type = 'button';
      setData(btn, 'petSlot', String(i));
      setData(btn, 'bound', binding ? 'true' : 'false');
      petRow.appendChild(btn);
    }

    // Saved macros list
    clearNode(macroList);
    if (macros.length === 0) {
      macroList.appendChild(makeEl(doc, 'li', 'parity-macros-empty', 'No saved macros'));
    } else {
      for (const macro of macros) {
        const li = makeEl(doc, 'li', 'parity-macros-list-item');
        setData(li, 'macroName', macro.name);

        const label = makeEl(
          doc,
          'span',
          'parity-macros-item-label',
          `${macro.name} (${macro.stepCount ?? 0} steps)`,
        );
        li.appendChild(label);

        const runItemBtn = makeEl(doc, 'button', 'parity-macros-item-run', 'Run');
        runItemBtn.type = 'button';
        setData(runItemBtn, 'action', 'run-saved-macro');
        setData(runItemBtn, 'macroName', macro.name);
        addDynamicClick(runItemBtn, () => {
          if (destroyed || !runtime || typeof runtime.runMacro !== 'function') return;
          runtime.runMacro(macro.name);
        });
        li.appendChild(runItemBtn);

        const delBtn = makeEl(doc, 'button', 'parity-macros-item-delete', 'Delete');
        delBtn.type = 'button';
        setData(delBtn, 'action', 'delete-macro');
        setData(delBtn, 'macroName', macro.name);
        addDynamicClick(delBtn, () => {
          if (destroyed || !runtime || typeof runtime.deleteMacro !== 'function') return;
          runtime.deleteMacro(macro.name);
        });
        li.appendChild(delBtn);

        macroList.appendChild(li);
      }
    }

    // Execution plan
    clearNode(planList);
    const lastRun = snapshot.lastRun && typeof snapshot.lastRun === 'object' && !Array.isArray(snapshot.lastRun)
      ? snapshot.lastRun
      : null;
    if (!lastRun) {
      planSummary.textContent = 'No macro run yet';
      planList.appendChild(makeEl(doc, 'li', 'parity-macros-empty', 'No execution plan'));
    } else {
      const status = lastRun.aborted ? `aborted (${lastRun.abortReason})` : 'ok';
      planSummary.textContent = `Last: ${lastRun.macroName} | ${lastRun.stepCount} steps | ${formatDuration(lastRun.totalDurationMs)} | ${status}`;
      const steps = Array.isArray(lastRun.plan) ? lastRun.plan : [];
      if (steps.length === 0) {
        planList.appendChild(makeEl(doc, 'li', 'parity-macros-empty', '0 steps executed'));
      } else {
        for (const step of steps) {
          if (!step || typeof step !== 'object' || Array.isArray(step)) continue;
          const desc = step.type === 'pause'
            ? `/pause ${step.seconds}s`
            : step.type === 'uiAction'
              ? `/ui action ${step.action}`
              : step.type === 'say'
                ? `/say ${step.text}`
                : step.type === 'target'
                  ? `/target ${step.target}`
                  : `/${step.command}${step.params ? ` ${step.params}` : ''}`;
          const li = makeEl(doc, 'li', 'parity-macros-plan-item', `[d${step.depth}] ${desc}`);
          setData(li, 'stepType', step.type);
          planList.appendChild(li);
        }
      }
    }
  }

  addStaticClick(saveBtn, () => {
    if (destroyed || !runtime || typeof runtime.saveMacro !== 'function') return;
    runtime.saveMacro(nameInput.value ?? '', scriptInput.value ?? '');
  });

  addStaticClick(runBtn, () => {
    if (destroyed || !runtime || typeof runtime.runMacro !== 'function') return;
    runtime.runMacro(nameInput.value ?? '');
  });

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  if (options.initialSnapshot) {
    update(options.initialSnapshot);
  } else if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicHandlers();
    for (const { node, event, handler } of staticHandlers) {
      node.removeEventListener?.(event, handler);
    }
    staticHandlers = [];
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
