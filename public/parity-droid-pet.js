// Pure-DOM R3 Droid Control, Pet Toolbar & Companion Manager panel.
// Zero external dependencies, zero Node-only APIs, strictly safe DOM nodes.

const MODE_BUTTONS = Object.freeze([
  { mode: 'follow', label: 'Follow' },
  { mode: 'stay', label: 'Stay' },
  { mode: 'guard', label: 'Guard' },
  { mode: 'attack', label: 'Attack' },
]);

function clearNode(node) {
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

function formatVitals(companion) {
  if (!companion || typeof companion !== 'object') return '';
  if (
    typeof companion.health === 'number'
    && Number.isFinite(companion.health)
    && typeof companion.maxHealth === 'number'
    && Number.isFinite(companion.maxHealth)
    && companion.maxHealth > 0
  ) {
    return `HP ${companion.health}/${companion.maxHealth}`;
  }
  if (
    typeof companion.condition === 'number'
    && Number.isFinite(companion.condition)
    && typeof companion.maxHitPoints === 'number'
    && Number.isFinite(companion.maxHitPoints)
    && companion.maxHitPoints > 0
  ) {
    const taken = typeof companion.damageTaken === 'number' && Number.isFinite(companion.damageTaken) ? companion.damageTaken : 0;
    const remaining = Math.max(0, companion.maxHitPoints - taken);
    return `Cond ${remaining}/${companion.maxHitPoints}`;
  }
  return '';
}

export function mountDroidPetPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountDroidPetPanel requires a valid container element and document');
  }

  const root = makeEl(doc, 'section', 'parity-droid-pet-panel');
  root.dataset.parityFeature = 'droid-pet';

  // Header & toolbar toggle
  const header = makeEl(doc, 'header', 'parity-droid-pet-header');
  const titleEl = makeEl(doc, 'h3', 'parity-droid-pet-title', opts?.title ?? 'Droid & Pet Manager');
  const statusEl = makeEl(doc, 'div', 'parity-droid-pet-status');
  const toolbarToggleBtn = makeEl(doc, 'button', 'parity-droid-pet-toolbar-toggle', 'Pet Toolbar');
  toolbarToggleBtn.type = 'button';
  toolbarToggleBtn.dataset.action = 'toggle-toolbar';
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  header.appendChild(toolbarToggleBtn);
  root.appendChild(header);

  // Active companions list
  const listSection = makeEl(doc, 'div', 'parity-droid-pet-companions');
  listSection.dataset.section = 'companions';
  listSection.appendChild(makeEl(doc, 'h4', 'parity-droid-pet-subtitle', 'Active Companions'));
  const companionListEl = makeEl(doc, 'ul', 'parity-droid-pet-list');
  listSection.appendChild(companionListEl);
  root.appendChild(listSection);

  // Selected companion controls: follow / stay / guard / attack + dismiss
  const controlsSection = makeEl(doc, 'div', 'parity-droid-pet-controls');
  controlsSection.dataset.section = 'controls';
  controlsSection.appendChild(makeEl(doc, 'h4', 'parity-droid-pet-subtitle', 'Companion Controls'));
  const selectedLabelEl = makeEl(doc, 'div', 'parity-droid-pet-selected');
  const modeBarEl = makeEl(doc, 'div', 'parity-droid-pet-modes');
  const dismissBtn = makeEl(doc, 'button', 'parity-droid-pet-dismiss', 'Dismiss');
  dismissBtn.type = 'button';
  dismissBtn.dataset.action = 'dismiss';
  controlsSection.appendChild(selectedLabelEl);
  controlsSection.appendChild(modeBarEl);
  controlsSection.appendChild(dismissBtn);
  root.appendChild(controlsSection);

  // Pet toolbar buttons
  const toolbarSection = makeEl(doc, 'div', 'parity-droid-pet-toolbar');
  toolbarSection.dataset.section = 'toolbar';
  toolbarSection.appendChild(makeEl(doc, 'h4', 'parity-droid-pet-subtitle', 'Pet Toolbar'));
  const toolbarButtonsEl = makeEl(doc, 'div', 'parity-droid-pet-toolbar-buttons');
  toolbarSection.appendChild(toolbarButtonsEl);
  root.appendChild(toolbarSection);

  // Command phrase trainer
  const trainerSection = makeEl(doc, 'div', 'parity-droid-pet-trainer');
  trainerSection.dataset.section = 'trainer';
  trainerSection.appendChild(makeEl(doc, 'h4', 'parity-droid-pet-subtitle', 'Command Phrase Trainer'));
  const trainerFormEl = makeEl(doc, 'div', 'parity-droid-pet-trainer-form');
  const slotInput = makeEl(doc, 'input', 'parity-droid-pet-slot-input');
  slotInput.type = 'text';
  slotInput.dataset.field = 'slot';
  slotInput.value = 'follow';
  const phraseInput = makeEl(doc, 'input', 'parity-droid-pet-phrase-input');
  phraseInput.type = 'text';
  phraseInput.dataset.field = 'phrase';
  phraseInput.value = '';
  const trainBtn = makeEl(doc, 'button', 'parity-droid-pet-train-btn', 'Train Command');
  trainBtn.type = 'button';
  trainBtn.dataset.action = 'train-command';
  trainerFormEl.appendChild(slotInput);
  trainerFormEl.appendChild(phraseInput);
  trainerFormEl.appendChild(trainBtn);
  const trainedListEl = makeEl(doc, 'ul', 'parity-droid-pet-trained-list');
  trainerSection.appendChild(trainerFormEl);
  trainerSection.appendChild(trainedListEl);
  root.appendChild(trainerSection);

  // Error banner
  const errorEl = makeEl(doc, 'div', 'parity-droid-pet-error');
  errorEl.dataset.section = 'error';
  root.appendChild(errorEl);

  container.appendChild(root);

  let destroyed = false;
  let lastSnapshot = null;
  let dynamicHandlers = [];
  const staticHandlers = [];

  function bindStatic(el, event, handler) {
    if (typeof el.addEventListener === 'function') {
      el.addEventListener(event, handler);
      staticHandlers.push({ el, event, handler });
    }
  }

  function clearDynamicHandlers() {
    for (const { el, event, handler } of dynamicHandlers) {
      el.removeEventListener?.(event, handler);
    }
    dynamicHandlers = [];
  }

  function bindDynamic(el, event, handler) {
    if (typeof el.addEventListener === 'function') {
      el.addEventListener(event, handler);
      dynamicHandlers.push({ el, event, handler });
    }
  }

  bindStatic(toolbarToggleBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.togglePetToolbar !== 'function') return;
    runtime.togglePetToolbar();
  });

  bindStatic(dismissBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.dismissCompanion !== 'function') return;
    const id = lastSnapshot?.selectedId;
    if (id) runtime.dismissCompanion(id);
  });

  bindStatic(trainBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.trainCommand !== 'function') return;
    const id = lastSnapshot?.selectedId;
    if (!id) return;
    runtime.trainCommand(id, slotInput.value, phraseInput.value);
  });

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    clearDynamicHandlers();

    const companions = (Array.isArray(snapshot.companions) ? snapshot.companions : []).filter((c) => c && typeof c === 'object');
    const rawSelected = snapshot.selected && typeof snapshot.selected === 'object' && !Array.isArray(snapshot.selected)
      ? snapshot.selected
      : null;
    const selected = rawSelected ?? companions.find((c) => c.id === snapshot.selectedId) ?? null;
    const toolbarOpen = Boolean(snapshot.toolbarOpen);

    statusEl.textContent = `${companions.length} active | ${snapshot.dismissedCount ?? 0} dismissed`;
    toolbarToggleBtn.dataset.open = toolbarOpen ? 'true' : 'false';
    toolbarToggleBtn.textContent = toolbarOpen ? 'Hide Pet Toolbar' : 'Show Pet Toolbar';
    toolbarSection.dataset.open = toolbarOpen ? 'true' : 'false';
    toolbarSection.hidden = !toolbarOpen;

    // Companion list
    clearNode(companionListEl);
    if (companions.length === 0) {
      companionListEl.appendChild(makeEl(doc, 'li', 'parity-droid-pet-empty', 'No active droids or pets'));
    } else {
      for (const comp of companions) {
        const li = makeEl(doc, 'li', 'parity-droid-pet-item');
        li.dataset.companionId = String(comp.id);
        li.dataset.kind = String(comp.kind ?? 'pet');
        li.dataset.mode = String(comp.mode ?? 'follow');
        li.dataset.selected = selected && selected.id === comp.id ? 'true' : 'false';

        const vitals = formatVitals(comp);
        const labelText = [
          `${comp.name} (${comp.kind})`,
          `#${comp.id}`,
          `[${comp.mode}]`,
          comp.level > 0 ? `Lv ${comp.level}` : '',
          vitals,
        ].filter(Boolean).join(' ');

        const selectBtn = makeEl(doc, 'button', 'parity-droid-pet-select-btn', labelText);
        selectBtn.type = 'button';
        selectBtn.dataset.action = 'select-companion';
        selectBtn.dataset.companionId = String(comp.id);
        bindDynamic(selectBtn, 'click', () => {
          if (runtime && typeof runtime.selectCompanion === 'function') {
            runtime.selectCompanion(comp.id);
          }
        });
        li.appendChild(selectBtn);
        companionListEl.appendChild(li);
      }
    }

    // Selected companion summary + mode controls
    clearNode(modeBarEl);
    if (selected) {
      selectedLabelEl.textContent = `Selected: ${selected.name} (${selected.kind}) | Mode: ${selected.mode}${selected.targetId ? ` | Target: ${selected.targetId}` : ''}`;
      dismissBtn.disabled = false;
      dismissBtn.dataset.companionId = String(selected.id);
      trainBtn.disabled = false;

      for (const spec of MODE_BUTTONS) {
        const btn = makeEl(doc, 'button', 'parity-droid-pet-mode-btn', spec.label);
        btn.type = 'button';
        btn.dataset.action = 'set-mode';
        btn.dataset.mode = spec.mode;
        btn.dataset.active = selected.mode === spec.mode ? 'true' : 'false';
        bindDynamic(btn, 'click', () => {
          if (!runtime) return;
          if (typeof runtime.setFollowMode === 'function') {
            runtime.setFollowMode(selected.id, spec.mode);
          } else if (typeof runtime.issueCommand === 'function') {
            runtime.issueCommand(selected.id, spec.mode);
          }
        });
        modeBarEl.appendChild(btn);
      }
    } else {
      selectedLabelEl.textContent = 'No companion selected';
      dismissBtn.disabled = true;
      dismissBtn.dataset.companionId = '';
      trainBtn.disabled = true;
    }

    // Pet toolbar buttons
    clearNode(toolbarButtonsEl);
    const rawToolbarCommands = selected && Array.isArray(selected.trainedCommands)
      ? selected.trainedCommands
      : (Array.isArray(snapshot.commands) ? snapshot.commands : []);
    const toolbarCommands = rawToolbarCommands.filter((cmd) => cmd && typeof cmd === 'object');
    if (toolbarCommands.length === 0) {
      toolbarButtonsEl.appendChild(makeEl(doc, 'span', 'parity-droid-pet-empty', 'No commands'));
    } else {
      for (const cmd of toolbarCommands) {
        const btnText = cmd.phrase ? `${cmd.label} ("${cmd.phrase}")` : cmd.label;
        const btn = makeEl(doc, 'button', 'parity-droid-pet-cmd-btn', btnText);
        btn.type = 'button';
        btn.dataset.action = 'issue-command';
        btn.dataset.commandKey = String(cmd.commandKey ?? cmd.key ?? cmd.slot);
        btn.dataset.slot = String(cmd.slot ?? cmd.key);
        btn.disabled = !selected || cmd.ready === false;
        bindDynamic(btn, 'click', () => {
          if (selected && runtime && typeof runtime.issueCommand === 'function') {
            runtime.issueCommand(selected.id, cmd.slot ?? cmd.commandKey ?? cmd.key);
          }
        });
        toolbarButtonsEl.appendChild(btn);
      }
    }

    // Trained phrases list
    clearNode(trainedListEl);
    const trained = (selected && Array.isArray(selected.trainedCommands) ? selected.trainedCommands : [])
      .filter((entry) => entry && typeof entry === 'object');
    if (trained.length === 0) {
      trainedListEl.appendChild(makeEl(doc, 'li', 'parity-droid-pet-empty', 'No trained commands'));
    } else {
      for (const entry of trained) {
        const cdText = typeof entry.remainingMs === 'number' && Number.isFinite(entry.remainingMs) && entry.remainingMs > 0
          ? ` (${(entry.remainingMs / 1000).toFixed(1)}s)`
          : ' (ready)';
        const li = makeEl(
          doc,
          'li',
          'parity-droid-pet-trained-item',
          `${entry.slot}: "${entry.phrase}"${cdText}`,
        );
        li.dataset.slot = String(entry.slot);
        trainedListEl.appendChild(li);
      }
    }

    // Error banner
    if (snapshot.lastError && typeof snapshot.lastError === 'object' && snapshot.lastError.error) {
      errorEl.textContent = `[${snapshot.lastError.code}] ${snapshot.lastError.error}`;
      errorEl.dataset.hasError = 'true';
    } else {
      errorEl.textContent = '';
      errorEl.dataset.hasError = 'false';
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
    for (const { el, event, handler } of staticHandlers) {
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
