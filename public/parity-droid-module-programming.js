// Pure-DOM SWG Droid Engineer Module Programming, Chassis & Battery panel.
// Zero external dependencies, zero Node-only APIs, zero unsafe HTML/script sinks.

const TABS = Object.freeze([
  Object.freeze({ id: 'chassis-modules', label: 'Chassis & Modules' }),
  Object.freeze({ id: 'command-memory', label: 'Command Memory' }),
  Object.freeze({ id: 'battery-power', label: 'Battery & Power' }),
]);

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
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

function setStyleProp(node, prop, value) {
  if (node && node.style && typeof node.style === 'object') {
    node.style[prop] = value;
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function fmtNum(value, decimals = 1) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(decimals) : '0.0';
}

export function mountDroidModuleProgrammingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountDroidModuleProgrammingPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountDroidModuleProgrammingPanel requires a valid document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountDroidModuleProgrammingPanel requires a valid runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'chassis-modules';
  let lastSnapshot = null;
  const staticHandlers = [];
  let dynamicHandlers = [];

  function bindStatic(el, event, handler) {
    if (el && typeof el.addEventListener === 'function') {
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
    if (el && typeof el.addEventListener === 'function') {
      el.addEventListener(event, handler);
      dynamicHandlers.push({ el, event, handler });
    }
  }

  const root = makeEl(doc, 'section', 'parity-dmp-panel');
  root.dataset.parityFeature = 'droid-module-programming';

  // Header & always-visible battery power bar
  const header = makeEl(doc, 'header', 'parity-dmp-header');
  const titleEl = makeEl(doc, 'h3', 'parity-dmp-title', options.title ?? 'Droid Module Programming');
  const statusEl = makeEl(doc, 'div', 'parity-dmp-status');
  const powerBarWrap = makeEl(doc, 'div', 'parity-dmp-power-bar');
  powerBarWrap.dataset.role = 'power-bar';
  const powerFill = makeEl(doc, 'div', 'parity-dmp-power-fill');
  powerFill.dataset.role = 'power-fill';
  const powerLabel = makeEl(doc, 'span', 'parity-dmp-power-label');
  powerLabel.dataset.role = 'power-label';
  powerBarWrap.appendChild(powerFill);
  powerBarWrap.appendChild(powerLabel);
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  header.appendChild(powerBarWrap);
  root.appendChild(header);

  // Tab navigation
  const tabNav = makeEl(doc, 'nav', 'parity-dmp-tabs');
  tabNav.dataset.role = 'tabs';
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'parity-dmp-tab-btn', tab.label);
    btn.type = 'button';
    btn.dataset.action = 'switch-tab';
    btn.dataset.tab = tab.id;
    bindStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      applyTabState();
    });
    tabButtons.set(tab.id, btn);
    tabNav.appendChild(btn);
  }
  root.appendChild(tabNav);

  // Tab 1: Chassis & Modules
  const chassisPane = makeEl(doc, 'div', 'parity-dmp-pane');
  chassisPane.dataset.tabPane = 'chassis-modules';

  const chassisRow = makeEl(doc, 'div', 'parity-dmp-row');
  chassisRow.appendChild(makeEl(doc, 'label', 'parity-dmp-label', 'Chassis'));
  const chassisSelect = makeEl(doc, 'select', 'parity-dmp-select');
  chassisSelect.dataset.field = 'chassis';
  const chassisApplyBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Apply Chassis');
  chassisApplyBtn.type = 'button';
  chassisApplyBtn.dataset.action = 'select-chassis';
  chassisRow.appendChild(chassisSelect);
  chassisRow.appendChild(chassisApplyBtn);
  chassisPane.appendChild(chassisRow);

  const chassisSummaryEl = makeEl(doc, 'div', 'parity-dmp-summary');
  chassisPane.appendChild(chassisSummaryEl);

  const installForm = makeEl(doc, 'div', 'parity-dmp-row');
  const installSlotSelect = makeEl(doc, 'select', 'parity-dmp-select');
  installSlotSelect.dataset.field = 'install-slot';
  const installTypeSelect = makeEl(doc, 'select', 'parity-dmp-select');
  installTypeSelect.dataset.field = 'install-type';
  const installNameInput = makeEl(doc, 'input', 'parity-dmp-input');
  installNameInput.type = 'text';
  installNameInput.dataset.field = 'install-name';
  installNameInput.value = '';
  const installRatingInput = makeEl(doc, 'input', 'parity-dmp-input');
  installRatingInput.type = 'number';
  installRatingInput.dataset.field = 'install-rating';
  installRatingInput.value = '50';
  const installBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Install Module');
  installBtn.type = 'button';
  installBtn.dataset.action = 'install-module';
  installForm.appendChild(installSlotSelect);
  installForm.appendChild(installTypeSelect);
  installForm.appendChild(installNameInput);
  installForm.appendChild(installRatingInput);
  installForm.appendChild(installBtn);
  chassisPane.appendChild(installForm);

  const moduleListEl = makeEl(doc, 'ul', 'parity-dmp-module-list');
  moduleListEl.dataset.role = 'module-list';
  chassisPane.appendChild(moduleListEl);
  root.appendChild(chassisPane);

  // Tab 2: Command Memory
  const commandPane = makeEl(doc, 'div', 'parity-dmp-pane');
  commandPane.dataset.tabPane = 'command-memory';
  const commandSummaryEl = makeEl(doc, 'div', 'parity-dmp-summary');
  commandPane.appendChild(commandSummaryEl);

  const cmdForm = makeEl(doc, 'div', 'parity-dmp-row');
  const cmdSlotInput = makeEl(doc, 'input', 'parity-dmp-input');
  cmdSlotInput.type = 'text';
  cmdSlotInput.dataset.field = 'command-slot';
  cmdSlotInput.value = '0';
  const cmdPhraseInput = makeEl(doc, 'input', 'parity-dmp-input');
  cmdPhraseInput.type = 'text';
  cmdPhraseInput.dataset.field = 'command-phrase';
  cmdPhraseInput.value = '';
  const cmdProgramBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Program Command');
  cmdProgramBtn.type = 'button';
  cmdProgramBtn.dataset.action = 'program-command';
  cmdForm.appendChild(cmdSlotInput);
  cmdForm.appendChild(cmdPhraseInput);
  cmdForm.appendChild(cmdProgramBtn);
  commandPane.appendChild(cmdForm);

  const commandListEl = makeEl(doc, 'ul', 'parity-dmp-command-list');
  commandListEl.dataset.role = 'command-list';
  commandPane.appendChild(commandListEl);
  root.appendChild(commandPane);

  // Tab 3: Battery & Power
  const batteryPane = makeEl(doc, 'div', 'parity-dmp-pane');
  batteryPane.dataset.tabPane = 'battery-power';
  const batterySummaryEl = makeEl(doc, 'div', 'parity-dmp-summary');
  const drainSummaryEl = makeEl(doc, 'div', 'parity-dmp-summary');
  batteryPane.appendChild(batterySummaryEl);
  batteryPane.appendChild(drainSummaryEl);

  const powerToggleBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Toggle Power');
  powerToggleBtn.type = 'button';
  powerToggleBtn.dataset.action = 'toggle-power';
  batteryPane.appendChild(powerToggleBtn);

  const rechargeRow = makeEl(doc, 'div', 'parity-dmp-row');
  const rechargeInput = makeEl(doc, 'input', 'parity-dmp-input');
  rechargeInput.type = 'number';
  rechargeInput.dataset.field = 'recharge-units';
  rechargeInput.value = '100';
  const rechargeBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Recharge Battery');
  rechargeBtn.type = 'button';
  rechargeBtn.dataset.action = 'recharge-battery';
  rechargeRow.appendChild(rechargeInput);
  rechargeRow.appendChild(rechargeBtn);
  batteryPane.appendChild(rechargeRow);

  const consumeRow = makeEl(doc, 'div', 'parity-dmp-row');
  const consumeInput = makeEl(doc, 'input', 'parity-dmp-input');
  consumeInput.type = 'number';
  consumeInput.dataset.field = 'consume-units';
  consumeInput.value = '25';
  const consumeBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Consume Power');
  consumeBtn.type = 'button';
  consumeBtn.dataset.action = 'consume-power';
  consumeRow.appendChild(consumeInput);
  consumeRow.appendChild(consumeBtn);
  batteryPane.appendChild(consumeRow);

  const tickRow = makeEl(doc, 'div', 'parity-dmp-row');
  const tickBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Advance Tick (+10s)');
  tickBtn.type = 'button';
  tickBtn.dataset.action = 'tick';
  tickRow.appendChild(tickBtn);
  batteryPane.appendChild(tickRow);
  root.appendChild(batteryPane);

  // Error banner
  const errorEl = makeEl(doc, 'div', 'parity-dmp-error');
  errorEl.dataset.section = 'error';
  root.appendChild(errorEl);

  container.appendChild(root);

  const panes = new Map([
    ['chassis-modules', chassisPane],
    ['command-memory', commandPane],
    ['battery-power', batteryPane],
  ]);

  function applyTabState() {
    for (const [id, btn] of tabButtons) {
      btn.dataset.active = id === activeTab ? 'true' : 'false';
    }
    for (const [id, pane] of panes) {
      const isCurrent = id === activeTab;
      pane.hidden = !isCurrent;
      pane.dataset.active = isCurrent ? 'true' : 'false';
    }
  }

  function renderSelectOptions(selectEl, items, selectedValue) {
    clearNode(selectEl);
    for (const item of items) {
      const opt = makeEl(doc, 'option', '', item.label);
      opt.value = String(item.value);
      if (String(item.value) === String(selectedValue)) {
        opt.selected = true;
      }
      selectEl.appendChild(opt);
    }
    if (selectedValue !== undefined && selectedValue !== null) {
      selectEl.value = String(selectedValue);
    }
  }

  bindStatic(chassisApplyBtn, 'click', () => {
    if (destroyed || typeof runtime.selectChassis !== 'function') return;
    runtime.selectChassis(chassisSelect.value);
  });

  bindStatic(installBtn, 'click', () => {
    if (destroyed || typeof runtime.installModule !== 'function') return;
    const slotNum = Number(installSlotSelect.value);
    const modType = installTypeSelect.value;
    const customName = installNameInput.value;
    const ratingVal = Number(installRatingInput.value);
    const spec = { type: modType };
    if (customName && customName.trim()) spec.name = customName;
    if (Number.isFinite(ratingVal)) spec.rating = ratingVal;
    runtime.installModule(slotNum, spec);
  });

  bindStatic(cmdProgramBtn, 'click', () => {
    if (destroyed || typeof runtime.programCommand !== 'function') return;
    runtime.programCommand(cmdSlotInput.value, cmdPhraseInput.value);
  });

  bindStatic(powerToggleBtn, 'click', () => {
    if (destroyed || typeof runtime.togglePower !== 'function') return;
    const next = lastSnapshot ? !lastSnapshot.poweredOn : true;
    runtime.togglePower(next);
  });

  bindStatic(rechargeBtn, 'click', () => {
    if (destroyed || typeof runtime.rechargeBattery !== 'function') return;
    runtime.rechargeBattery(Number(rechargeInput.value));
  });

  bindStatic(consumeBtn, 'click', () => {
    if (destroyed || typeof runtime.consumePower !== 'function') return;
    runtime.consumePower(Number(consumeInput.value));
  });

  bindStatic(tickBtn, 'click', () => {
    if (destroyed || typeof runtime.tick !== 'function') return;
    const baseMs = Number.isFinite(lastSnapshot?.nowMs) ? lastSnapshot.nowMs : 0;
    runtime.tick(baseMs + 10_000);
  });

  function update(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    lastSnapshot = snapshot;
    clearDynamicHandlers();

    const pct = Number.isFinite(snapshot.batteryPercent)
      ? Math.max(0, Math.min(100, snapshot.batteryPercent))
      : 0;
    const poweredLabel = snapshot.poweredOn ? 'ON' : 'OFF';
    statusEl.textContent = `${snapshot.chassis?.name ?? 'Unknown'} | Power: ${poweredLabel} | Slots: ${snapshot.installedCount ?? 0}/${snapshot.moduleSlots ?? 0}`;

    powerFill.dataset.percent = String(pct);
    powerFill.dataset.powered = snapshot.poweredOn ? 'true' : 'false';
    setStyleProp(powerFill, 'width', `${pct}%`);
    powerLabel.textContent = `${fmtNum(snapshot.battery, 1)} / ${fmtNum(snapshot.maxBattery, 1)} (${fmtNum(pct, 1)}%)`;

    // Tab 1: Chassis & Modules
    const catalog = Array.isArray(snapshot.chassisCatalog) ? snapshot.chassisCatalog.filter(isRecord) : [];
    renderSelectOptions(
      chassisSelect,
      catalog.map((c) => ({ value: c.id, label: `${c.name} (${c.moduleSlots} slots)` })),
      snapshot.chassis?.id,
    );

    const moduleSlots = Number.isInteger(snapshot.moduleSlots) ? snapshot.moduleSlots : 0;
    const slotItems = [];
    for (let i = 0; i < moduleSlots; i += 1) {
      slotItems.push({ value: i, label: `Slot ${i}` });
    }
    const prevSlot = installSlotSelect.value || '0';
    renderSelectOptions(installSlotSelect, slotItems, prevSlot);

    const types = Array.isArray(snapshot.moduleTypes) ? snapshot.moduleTypes.filter(isRecord) : [];
    const prevType = installTypeSelect.value || (types[0]?.type ?? '');
    renderSelectOptions(
      installTypeSelect,
      types.map((t) => ({ value: t.type, label: `${t.label} (-${t.powerDraw}/s)` })),
      prevType,
    );

    chassisSummaryEl.textContent = `Category: ${snapshot.chassis?.category ?? 'unknown'} | Command Slots: ${snapshot.commandSlots ?? 0} | Storage: ${snapshot.storageCapacity ?? 0}`;

    clearNode(moduleListEl);
    const slots = Array.isArray(snapshot.modules) ? snapshot.modules.filter(isRecord) : [];
    if (slots.length === 0) {
      moduleListEl.appendChild(makeEl(doc, 'li', 'parity-dmp-empty', 'No module slots available'));
    } else {
      for (const entry of slots) {
        const li = makeEl(doc, 'li', 'parity-dmp-module-item');
        li.dataset.slot = String(entry.slot);
        if (entry.installed && isRecord(entry.module)) {
          const m = entry.module;
          const desc = makeEl(
            doc,
            'span',
            'parity-dmp-module-desc',
            `Slot ${entry.slot}: ${m.name} [${m.type}] R${m.rating} | -${fmtNum(m.powerDraw, 2)}/s`,
          );
          const removeBtn = makeEl(doc, 'button', 'parity-dmp-btn', 'Remove');
          removeBtn.type = 'button';
          removeBtn.dataset.action = 'remove-module';
          removeBtn.dataset.slot = String(entry.slot);
          bindDynamic(removeBtn, 'click', () => {
            if (destroyed || typeof runtime.removeModule !== 'function') return;
            runtime.removeModule(entry.slot);
          });
          li.appendChild(desc);
          li.appendChild(removeBtn);
        } else {
          li.appendChild(makeEl(doc, 'span', 'parity-dmp-module-empty', `Slot ${entry.slot}: Empty`));
        }
        moduleListEl.appendChild(li);
      }
    }

    // Tab 2: Command Memory
    commandSummaryEl.textContent = `Command Memory: ${snapshot.commandCount ?? 0} / ${snapshot.commandSlots ?? 0} slots`;
    clearNode(commandListEl);
    const commands = Array.isArray(snapshot.commands) ? snapshot.commands.filter(isRecord) : [];
    if (commands.length === 0) {
      commandListEl.appendChild(makeEl(doc, 'li', 'parity-dmp-empty', 'No commands programmed'));
    } else {
      for (const cmd of commands) {
        const stateText = cmd.ready ? 'ready' : `${fmtNum((cmd.remainingMs ?? 0) / 1000, 1)}s`;
        const li = makeEl(
          doc,
          'li',
          'parity-dmp-command-item',
          `${cmd.slotKey}: ${cmd.phrase} (${stateText})`,
        );
        li.dataset.slotKey = String(cmd.slotKey);
        commandListEl.appendChild(li);
      }
    }

    // Tab 3: Battery & Power
    const shutdownNote = snapshot.shutdownReason ? ` | Reason: ${snapshot.shutdownReason}` : '';
    batterySummaryEl.textContent = `Power: ${poweredLabel} | Battery: ${fmtNum(snapshot.battery, 2)}/${fmtNum(snapshot.maxBattery, 2)} (${fmtNum(pct, 1)}%)${shutdownNote}`;
    const runtimeStr = snapshot.estimatedRuntimeSec !== null && snapshot.estimatedRuntimeSec !== undefined
      ? `${fmtNum(snapshot.estimatedRuntimeSec, 1)}s`
      : 'unlimited';
    drainSummaryEl.textContent = `Drain: ${fmtNum(snapshot.baseDrainPerSec, 2)}/s base + ${fmtNum(snapshot.moduleDrainPerSec, 2)}/s modules = ${fmtNum(snapshot.totalDrainPerSec, 2)}/s | Est. Runtime: ${runtimeStr}`;
    powerToggleBtn.textContent = snapshot.poweredOn ? 'Power Off' : 'Power On';
    powerToggleBtn.dataset.powered = snapshot.poweredOn ? 'true' : 'false';

    // Error banner
    if (isRecord(snapshot.lastError) && snapshot.lastError.error) {
      errorEl.textContent = `[${snapshot.lastError.code}] ${snapshot.lastError.error}`;
      errorEl.dataset.hasError = 'true';
    } else {
      errorEl.textContent = '';
      errorEl.dataset.hasError = 'false';
    }

    applyTabState();
  }

  let unsubscribe = null;
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  applyTabState();
  if (options.snapshot) {
    update(options.snapshot);
  } else {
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
