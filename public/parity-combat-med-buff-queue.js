// Pure-DOM tabbed SWG Source Combat Medic Dispenser & Rotation Queue panel.
// Safe DOM creation and textContent assignment only; zero unsafe sinks, zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'dispensers', label: 'Dispensers' }),
  Object.freeze({ id: 'queue', label: 'Rotation Queue' }),
  Object.freeze({ id: 'targets', label: 'Targets & Log' }),
]);

const DISPENSER_KIND_LIST = Object.freeze([
  'poison',
  'disease',
  'mind-disease',
  'area-heal',
  'area-buff',
]);

const ROLE_LIST = Object.freeze(['enemy', 'ally', 'neutral']);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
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

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attr, String(value));
  }
}

function fmtNum(value, decimals = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals);
}

function fmtDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0.0s';
  return `${(ms / 1000).toFixed(1)}s`;
}

function parseFiniteInput(node, fallback) {
  if (!node) return fallback;
  const raw = String(node.value ?? '').trim();
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : Number.NaN;
}

function populateSelectOptions(doc, selectEl, options, initialValue) {
  clearNode(selectEl);
  for (let i = 0; i < options.length; i += 1) {
    const opt = makeEl(doc, 'option', '', options[i].label);
    opt.value = options[i].value;
    selectEl.appendChild(opt);
  }
  if (initialValue !== undefined) {
    selectEl.value = initialValue;
  }
}

function formatLogEntry(entry) {
  const sec = fmtDuration(entry.atMs);
  if (entry.type === 'cast') {
    return `[${sec}] CAST ${entry.label ?? entry.dispenserId} (${entry.kind}) -> ${entry.hits} hit, ${entry.cappedOutCount} capped, pot ${fmtNum(entry.totalPotencyApplied)}, M:${fmtNum(entry.mindCost)} A:${fmtNum(entry.actionCost)}`;
  }
  if (entry.type === 'fail') {
    return `[${sec}] FAIL ${entry.dispenserId ?? ''}: ${entry.code ?? 'error'}`;
  }
  if (entry.type === 'queue') {
    return `[${sec}] QUEUE ${entry.castId} (${entry.dispenserId}, p=${entry.priority ?? 0})`;
  }
  if (entry.type === 'cancel') {
    return `[${sec}] CANCEL ${entry.castId} (${entry.dispenserId})`;
  }
  if (entry.type === 'load' || entry.type === 'reload') {
    return `[${sec}] ${entry.type.toUpperCase()} ${entry.dispenserId} (${entry.kind}, ${entry.charges} chg)`;
  }
  if (entry.type === 'remove') {
    return `[${sec}] REMOVE ${entry.dispenserId} (cancelled ${entry.cancelledQueued ?? 0})`;
  }
  if (entry.type === 'targets') {
    return `[${sec}] TARGETS updated (${entry.targetCount ?? 0})`;
  }
  if (entry.type === 'skill-mods') {
    const keys = Array.isArray(entry.updatedKeys) ? entry.updatedKeys.join(', ') : '';
    return `[${sec}] MODS updated (${keys})`;
  }
  return `[${sec}] ${entry.type ?? 'event'}`;
}

export function mountCombatMedBuffQueuePanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountCombatMedBuffQueuePanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCombatMedBuffQueuePanel requires a DOM document');
  }

  let destroyed = false;
  let unsubscribe = null;
  let latestSnap = null;
  const listeners = [];

  function bindListener(node, event, handler) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    listeners.push(() => {
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    });
  }

  const root = makeEl(doc, 'section', 'parity-cmbq-panel');
  setData(root, 'parityFeature', 'combat-med-buff-queue');
  root.setAttribute('aria-label', options.title || 'Combat Medic Dispenser & Queue');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-cmbq-header');
  const titleEl = makeEl(doc, 'h3', 'parity-cmbq-title', options.title || 'Combat Medic Dispenser & Queue');
  const summaryBadge = makeEl(doc, 'span', 'parity-cmbq-summary', 'Dispensers: 0 | Queue: 0');
  setData(summaryBadge, 'role', 'header-summary');
  const statusEl = makeEl(doc, 'span', 'parity-cmbq-status', 'Ready');
  setData(statusEl, 'role', 'status-line');
  header.appendChild(titleEl);
  header.appendChild(summaryBadge);
  header.appendChild(statusEl);
  root.appendChild(header);

  function setStatus(res, actionLabel) {
    if (!res || typeof res !== 'object') {
      statusEl.textContent = `${actionLabel}: done`;
      return;
    }
    if (!res.ok) {
      statusEl.textContent = `${actionLabel} rejected (${res.code ?? 'error'}): ${res.error ?? 'failed'}`;
      return;
    }
    statusEl.textContent = `${actionLabel}: ok`;
  }

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'parity-cmbq-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'dispensers';

  function setActiveTab(tabId) {
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    setData(root, 'activeTab', tabId);
    for (const [id, btn] of tabButtons) {
      const selected = id === tabId;
      setData(btn, 'active', selected ? 'true' : 'false');
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels) {
      const selected = id === tabId;
      setData(panel, 'active', selected ? 'true' : 'false');
      panel.hidden = !selected;
    }
  }

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'parity-cmbq-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'tab', tab.id);
    bindListener(btn, 'click', () => {
      if (destroyed) return;
      setActiveTab(tab.id);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', `parity-cmbq-tabpanel parity-cmbq-panel-${tab.id}`);
    panel.setAttribute('role', 'tabpanel');
    setData(panel, 'panel', tab.id);
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tabBar);
  for (const panel of tabPanels.values()) {
    root.appendChild(panel);
  }

  // --- Panel 1: Dispensers ---
  const dispensersPanel = tabPanels.get('dispensers');
  const loadForm = makeEl(doc, 'div', 'parity-cmbq-form');

  const inputDispId = makeEl(doc, 'input', 'parity-cmbq-input');
  inputDispId.type = 'text';
  inputDispId.value = 'disp-poison-1';
  setData(inputDispId, 'role', 'dispenser-id');

  const selectKind = makeEl(doc, 'select', 'parity-cmbq-select');
  setData(selectKind, 'role', 'dispenser-kind');
  populateSelectOptions(
    doc,
    selectKind,
    DISPENSER_KIND_LIST.map((k) => ({ value: k, label: k })),
    'poison',
  );

  const inputCharges = makeEl(doc, 'input', 'parity-cmbq-input');
  inputCharges.type = 'number';
  inputCharges.value = '10';
  setData(inputCharges, 'role', 'dispenser-charges');

  const inputCooldown = makeEl(doc, 'input', 'parity-cmbq-input');
  inputCooldown.type = 'number';
  inputCooldown.value = '6000';
  setData(inputCooldown, 'role', 'dispenser-cooldown');

  const inputPotency = makeEl(doc, 'input', 'parity-cmbq-input');
  inputPotency.type = 'number';
  inputPotency.value = '120';
  setData(inputPotency, 'role', 'dispenser-potency');

  const inputLabel = makeEl(doc, 'input', 'parity-cmbq-input');
  inputLabel.type = 'text';
  inputLabel.value = '';
  setData(inputLabel, 'role', 'dispenser-label');

  const btnLoad = makeEl(doc, 'button', 'parity-cmbq-btn', 'Load Dispenser');
  btnLoad.type = 'button';
  setData(btnLoad, 'action', 'load-dispenser');

  const btnRemove = makeEl(doc, 'button', 'parity-cmbq-btn', 'Remove Dispenser');
  btnRemove.type = 'button';
  setData(btnRemove, 'action', 'remove-dispenser');

  loadForm.appendChild(inputDispId);
  loadForm.appendChild(selectKind);
  loadForm.appendChild(inputCharges);
  loadForm.appendChild(inputCooldown);
  loadForm.appendChild(inputPotency);
  loadForm.appendChild(inputLabel);
  loadForm.appendChild(btnLoad);
  loadForm.appendChild(btnRemove);

  const dispensersList = makeEl(doc, 'ul', 'parity-cmbq-list');
  setData(dispensersList, 'role', 'dispensers-list');

  dispensersPanel.appendChild(loadForm);
  dispensersPanel.appendChild(dispensersList);

  // --- Panel 2: Rotation Queue ---
  const queuePanel = tabPanels.get('queue');
  const queueControls = makeEl(doc, 'div', 'parity-cmbq-controls');

  const inputQueueDispId = makeEl(doc, 'input', 'parity-cmbq-input');
  inputQueueDispId.type = 'text';
  inputQueueDispId.value = 'disp-poison-1';
  setData(inputQueueDispId, 'role', 'queue-dispenser-id');

  const inputQueuePriority = makeEl(doc, 'input', 'parity-cmbq-input');
  inputQueuePriority.type = 'number';
  inputQueuePriority.value = '0';
  setData(inputQueuePriority, 'role', 'queue-priority');

  const inputQueueLabel = makeEl(doc, 'input', 'parity-cmbq-input');
  inputQueueLabel.type = 'text';
  inputQueueLabel.value = '';
  setData(inputQueueLabel, 'role', 'queue-label');

  const btnQueue = makeEl(doc, 'button', 'parity-cmbq-btn', 'Queue Cast');
  btnQueue.type = 'button';
  setData(btnQueue, 'action', 'queue-cast');

  const btnTrigger = makeEl(doc, 'button', 'parity-cmbq-btn', 'Trigger Next');
  btnTrigger.type = 'button';
  setData(btnTrigger, 'action', 'trigger-next');

  const btnTick = makeEl(doc, 'button', 'parity-cmbq-btn', 'Tick +3s');
  btnTick.type = 'button';
  setData(btnTick, 'action', 'tick');

  const inputCancelId = makeEl(doc, 'input', 'parity-cmbq-input');
  inputCancelId.type = 'text';
  inputCancelId.value = '';
  setData(inputCancelId, 'role', 'cancel-cast-id');

  const btnCancel = makeEl(doc, 'button', 'parity-cmbq-btn', 'Cancel Cast');
  btnCancel.type = 'button';
  setData(btnCancel, 'action', 'cancel-cast');

  queueControls.appendChild(inputQueueDispId);
  queueControls.appendChild(inputQueuePriority);
  queueControls.appendChild(inputQueueLabel);
  queueControls.appendChild(btnQueue);
  queueControls.appendChild(btnTrigger);
  queueControls.appendChild(btnTick);
  queueControls.appendChild(inputCancelId);
  queueControls.appendChild(btnCancel);

  const skillForm = makeEl(doc, 'div', 'parity-cmbq-skill-form');
  const inputCmSkill = makeEl(doc, 'input', 'parity-cmbq-input');
  inputCmSkill.type = 'number';
  inputCmSkill.value = '0';
  setData(inputCmSkill, 'role', 'mod-cm-skill');

  const inputMedEff = makeEl(doc, 'input', 'parity-cmbq-input');
  inputMedEff.type = 'number';
  inputMedEff.value = '50';
  setData(inputMedEff, 'role', 'mod-med-eff');

  const inputMindRed = makeEl(doc, 'input', 'parity-cmbq-input');
  inputMindRed.type = 'number';
  inputMindRed.value = '0';
  setData(inputMindRed, 'role', 'mod-mind-red');

  const btnApplyMods = makeEl(doc, 'button', 'parity-cmbq-btn', 'Apply Skill Mods');
  btnApplyMods.type = 'button';
  setData(btnApplyMods, 'action', 'apply-mods');

  skillForm.appendChild(inputCmSkill);
  skillForm.appendChild(inputMedEff);
  skillForm.appendChild(inputMindRed);
  skillForm.appendChild(btnApplyMods);

  const poolsReadout = makeEl(doc, 'div', 'parity-cmbq-pools', 'Mind: 0/0 | Action: 0/0 | Health: 0/0');
  setData(poolsReadout, 'role', 'caster-pools');

  const queueList = makeEl(doc, 'ul', 'parity-cmbq-list');
  setData(queueList, 'role', 'queue-list');

  queuePanel.appendChild(queueControls);
  queuePanel.appendChild(skillForm);
  queuePanel.appendChild(poolsReadout);
  queuePanel.appendChild(queueList);

  // --- Panel 3: Targets & Log ---
  const targetsPanel = tabPanels.get('targets');
  const targetForm = makeEl(doc, 'div', 'parity-cmbq-target-form');

  const inputTargetId = makeEl(doc, 'input', 'parity-cmbq-input');
  inputTargetId.type = 'text';
  inputTargetId.value = 'mob-1';
  setData(inputTargetId, 'role', 'target-id');

  const selectRole = makeEl(doc, 'select', 'parity-cmbq-select');
  setData(selectRole, 'role', 'target-role');
  populateSelectOptions(
    doc,
    selectRole,
    ROLE_LIST.map((r) => ({ value: r, label: r })),
    'enemy',
  );

  const inputDistance = makeEl(doc, 'input', 'parity-cmbq-input');
  inputDistance.type = 'number';
  inputDistance.value = '12';
  setData(inputDistance, 'role', 'target-distance');

  const inputTargetLabel = makeEl(doc, 'input', 'parity-cmbq-input');
  inputTargetLabel.type = 'text';
  inputTargetLabel.value = '';
  setData(inputTargetLabel, 'role', 'target-label');

  const btnAddTarget = makeEl(doc, 'button', 'parity-cmbq-btn', 'Add Target');
  btnAddTarget.type = 'button';
  setData(btnAddTarget, 'action', 'add-target');

  targetForm.appendChild(inputTargetId);
  targetForm.appendChild(selectRole);
  targetForm.appendChild(inputDistance);
  targetForm.appendChild(inputTargetLabel);
  targetForm.appendChild(btnAddTarget);

  const totalsEl = makeEl(doc, 'div', 'parity-cmbq-totals', 'Casts: 0 | Hits: 0 | Capped: 0');
  setData(totalsEl, 'role', 'totals-summary');

  const targetsHeader = makeEl(doc, 'div', 'parity-cmbq-subhead', 'Targets');
  const targetsList = makeEl(doc, 'ul', 'parity-cmbq-list');
  setData(targetsList, 'role', 'targets-list');

  const logHeader = makeEl(doc, 'div', 'parity-cmbq-subhead', 'Combat Log');
  const logList = makeEl(doc, 'ul', 'parity-cmbq-list');
  setData(logList, 'role', 'log-list');

  targetsPanel.appendChild(targetForm);
  targetsPanel.appendChild(totalsEl);
  targetsPanel.appendChild(targetsHeader);
  targetsPanel.appendChild(targetsList);
  targetsPanel.appendChild(logHeader);
  targetsPanel.appendChild(logList);

  function renderDispensers(snapshot) {
    clearNode(dispensersList);
    const items = Array.isArray(snapshot.dispensers) ? snapshot.dispensers : [];
    for (let i = 0; i < items.length; i += 1) {
      const d = items[i];
      if (!d || typeof d !== 'object') continue;
      const cdText = d.cooldownReady ? 'ready' : `${fmtDuration(d.cooldownRemainingMs)} cd`;
      const text =
        `${d.label ?? d.id} [${d.kind}] (${d.id}) — ` +
        `chg ${d.charges}/${d.maxCharges}, pot ${fmtNum(d.scaledPotency)}, ` +
        `rng ${fmtNum(d.effectiveRangeMeters)}m, cap ${d.aoeTargetCap}, ` +
        `M:${fmtNum(d.mindCost)} A:${fmtNum(d.actionCost)}, ${cdText}`;
      const li = makeEl(doc, 'li', 'parity-cmbq-dispenser-item', text);
      setData(li, 'dispenserId', d.id ?? '');
      setData(li, 'kind', d.kind ?? '');
      dispensersList.appendChild(li);
    }
  }

  function renderQueue(snapshot) {
    clearNode(queueList);
    const items = Array.isArray(snapshot.queue) ? snapshot.queue : [];
    for (let i = 0; i < items.length; i += 1) {
      const q = items[i];
      if (!q || typeof q !== 'object') continue;
      const text =
        `#${i + 1} ${q.label ?? q.dispenserId} [${q.kind}] (${q.id}) ` +
        `disp=${q.dispenserId} p=${q.priority ?? 0}`;
      const li = makeEl(doc, 'li', 'parity-cmbq-queue-item', text);
      setData(li, 'castId', q.id ?? '');
      setData(li, 'dispenserId', q.dispenserId ?? '');
      queueList.appendChild(li);
    }

    const pools = snapshot.casterPools ?? {};
    const m = pools.mind ?? {};
    const a = pools.action ?? {};
    const h = pools.health ?? {};
    poolsReadout.textContent =
      `Mind: ${fmtNum(m.clampedCurrent)}/${fmtNum(m.max)} | ` +
      `Action: ${fmtNum(a.clampedCurrent)}/${fmtNum(a.max)} | ` +
      `Health: ${fmtNum(h.clampedCurrent)}/${fmtNum(h.max)}`;

    const mods = snapshot.skillMods ?? {};
    if (Number.isFinite(mods.combatMedicineSkill)) {
      inputCmSkill.value = String(mods.combatMedicineSkill);
    }
    if (Number.isFinite(mods.medEffectiveness)) {
      inputMedEff.value = String(mods.medEffectiveness);
    }
    if (Number.isFinite(mods.mindCostReduction)) {
      inputMindRed.value = String(mods.mindCostReduction);
    }
  }

  function renderTargetsAndLog(snapshot) {
    const totals = snapshot.totals ?? {};
    totalsEl.textContent =
      `Casts: ${totals.castsExecuted ?? 0} | Hits: ${totals.targetsHit ?? 0} | ` +
      `Capped: ${totals.targetsCappedOut ?? 0} | Mind: ${fmtNum(totals.mindSpent)} | ` +
      `Action: ${fmtNum(totals.actionSpent)}`;

    clearNode(targetsList);
    const tItems = Array.isArray(snapshot.targets) ? snapshot.targets : [];
    for (let i = 0; i < tItems.length; i += 1) {
      const t = tItems[i];
      if (!t || typeof t !== 'object') continue;
      const h = t.ham?.health ?? {};
      const states = Array.isArray(t.activeStates) && t.activeStates.length > 0
        ? ` states=[${t.activeStates.join(',')}]`
        : '';
      const text =
        `${t.label ?? t.id} [${t.role}] (${t.id}) ${fmtNum(t.distanceMeters)}m ` +
        `HP ${fmtNum(h.clampedCurrent)}/${fmtNum(h.max)}${states}`;
      const li = makeEl(doc, 'li', 'parity-cmbq-target-item', text);
      setData(li, 'targetId', t.id ?? '');
      setData(li, 'role', t.role ?? '');
      targetsList.appendChild(li);
    }

    clearNode(logList);
    const logItems = Array.isArray(snapshot.log) ? snapshot.log : [];
    for (let i = logItems.length - 1; i >= 0; i -= 1) {
      const entry = logItems[i];
      if (!entry || typeof entry !== 'object') continue;
      const li = makeEl(doc, 'li', 'parity-cmbq-log-item', formatLogEntry(entry));
      setData(li, 'logType', entry.type ?? '');
      logList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnap = snapshot;

    const dispCount = Array.isArray(snapshot.dispensers) ? snapshot.dispensers.length : 0;
    const queueCount = Array.isArray(snapshot.queue) ? snapshot.queue.length : 0;
    summaryBadge.textContent = `Dispensers: ${dispCount} | Queue: ${queueCount}`;

    renderDispensers(snapshot);
    renderQueue(snapshot);
    renderTargetsAndLog(snapshot);
  }

  // --- Bind Controls ---
  bindListener(btnLoad, 'click', () => {
    if (destroyed || !runtime || typeof runtime.loadDispenser !== 'function') return;
    const charges = parseFiniteInput(inputCharges, 10);
    const res = runtime.loadDispenser({
      id: String(inputDispId.value ?? '').trim(),
      kind: String(selectKind.value ?? 'poison'),
      charges,
      maxCharges: charges,
      cooldownMs: parseFiniteInput(inputCooldown, 6000),
      basePotency: parseFiniteInput(inputPotency, 120),
      label: String(inputLabel.value ?? ''),
    });
    setStatus(res, 'Load dispenser');
  });

  bindListener(btnRemove, 'click', () => {
    if (destroyed || !runtime || typeof runtime.removeDispenser !== 'function') return;
    const res = runtime.removeDispenser(String(inputDispId.value ?? '').trim());
    setStatus(res, 'Remove dispenser');
  });

  bindListener(btnQueue, 'click', () => {
    if (destroyed || !runtime || typeof runtime.queueCast !== 'function') return;
    const res = runtime.queueCast({
      dispenserId: String(inputQueueDispId.value ?? '').trim(),
      priority: parseFiniteInput(inputQueuePriority, 0),
      label: String(inputQueueLabel.value ?? ''),
    });
    setStatus(res, 'Queue cast');
  });

  bindListener(btnTrigger, 'click', () => {
    if (destroyed || !runtime || typeof runtime.triggerNextCast !== 'function') return;
    const res = runtime.triggerNextCast();
    setStatus(res, 'Trigger next');
  });

  bindListener(btnTick, 'click', () => {
    if (destroyed || !runtime || typeof runtime.tick !== 'function') return;
    const baseNow = latestSnap && Number.isFinite(latestSnap.nowMs) ? latestSnap.nowMs : 0;
    const res = runtime.tick(baseNow + 3_000);
    setStatus(res, 'Tick +3s');
  });

  bindListener(btnCancel, 'click', () => {
    if (destroyed || !runtime || typeof runtime.cancelCast !== 'function') return;
    const res = runtime.cancelCast(String(inputCancelId.value ?? '').trim());
    setStatus(res, 'Cancel cast');
  });

  bindListener(btnApplyMods, 'click', () => {
    if (destroyed || !runtime || typeof runtime.setSkillMods !== 'function') return;
    const res = runtime.setSkillMods({
      combatMedicineSkill: parseFiniteInput(inputCmSkill, 0),
      medEffectiveness: parseFiniteInput(inputMedEff, 50),
      mindCostReduction: parseFiniteInput(inputMindRed, 0),
    });
    setStatus(res, 'Apply mods');
  });

  bindListener(btnAddTarget, 'click', () => {
    if (destroyed || !runtime || typeof runtime.setTargets !== 'function') return;
    const existing = Array.isArray(latestSnap?.targets)
      ? latestSnap.targets.map((t) => ({
          id: t.id,
          label: t.label,
          role: t.role,
          distanceMeters: t.distanceMeters,
          health: t.ham?.health?.current,
          maxHealth: t.ham?.health?.max,
        }))
      : [];
    existing.push({
      id: String(inputTargetId.value ?? '').trim(),
      role: String(selectRole.value ?? 'enemy'),
      distanceMeters: parseFiniteInput(inputDistance, 12),
      label: String(inputTargetLabel.value ?? ''),
    });
    const res = runtime.setTargets(existing);
    setStatus(res, 'Add target');
  });

  setActiveTab(activeTab);
  container.appendChild(root);

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  const initial =
    options.initialSnapshot ??
    (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initial) {
    update(initial);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (let i = 0; i < listeners.length; i += 1) {
      listeners[i]();
    }
    listeners.length = 0;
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
