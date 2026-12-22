// Pure-DOM tabbed Live Squad Leader Tactics Aura Planner panel (SWG Source).
// Safe DOM creation and textContent assignment only; zero unsafe sinks, zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'tactics', label: 'Tactics & Auras' }),
  Object.freeze({ id: 'range', label: 'Group Range' }),
  Object.freeze({ id: 'log', label: 'Command Log' }),
]);

const RANK_OPTIONS = Object.freeze([
  Object.freeze({ value: '0', label: '0 - Novice' }),
  Object.freeze({ value: '1', label: '1 - Mobility' }),
  Object.freeze({ value: '2', label: '2 - Strategy' }),
  Object.freeze({ value: '3', label: '3 - Leadership' }),
  Object.freeze({ value: '4', label: '4 - Master' }),
]);

const FORMATION_OPTIONS = Object.freeze([
  Object.freeze({ value: 'wedge', label: 'Wedge' }),
  Object.freeze({ value: 'line', label: 'Line' }),
  Object.freeze({ value: 'circle', label: 'Defensive Circle' }),
  Object.freeze({ value: 'skirmish', label: 'Skirmish' }),
  Object.freeze({ value: 'column', label: 'Column' }),
]);

const TERRAIN_OPTIONS = Object.freeze([
  Object.freeze({ value: 'plains', label: 'Plains' }),
  Object.freeze({ value: 'desert', label: 'Desert' }),
  Object.freeze({ value: 'forest', label: 'Forest' }),
  Object.freeze({ value: 'mountain', label: 'Mountain' }),
  Object.freeze({ value: 'swamp', label: 'Swamp' }),
  Object.freeze({ value: 'urban', label: 'Urban' }),
  Object.freeze({ value: 'water', label: 'Water' }),
]);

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

function populateSelectOptions(doc, selectEl, options, initialValue) {
  clearNode(selectEl);
  for (let i = 0; i < options.length; i += 1) {
    const opt = makeEl(doc, 'option', '', options[i].label);
    opt.value = options[i].value;
    selectEl.appendChild(opt);
  }
  if (initialValue !== undefined) {
    selectEl.value = String(initialValue);
  }
}

function parseFiniteInput(node, fallback) {
  if (!node) return fallback;
  const raw = String(node.value ?? '').trim();
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : Number.NaN;
}

export function mountSquadLeaderTacticsPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountSquadLeaderTacticsPanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSquadLeaderTacticsPanel requires a DOM document');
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

  const root = makeEl(doc, 'section', 'parity-slt-panel');
  setData(root, 'parityFeature', 'squad-leader-tactics');
  root.setAttribute('aria-label', options.title || 'Squad Leader Tactics');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-slt-header');
  const titleEl = makeEl(doc, 'h3', 'parity-slt-title', options.title || 'Squad Leader Tactics');
  const summaryEl = makeEl(doc, 'span', 'parity-slt-summary', 'Rank: Novice | Group: 0/8');
  setData(summaryEl, 'role', 'header-summary');
  const statusEl = makeEl(doc, 'span', 'parity-slt-status', 'Ready');
  setData(statusEl, 'role', 'status-line');
  header.appendChild(titleEl);
  header.appendChild(summaryEl);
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
  const tabBar = makeEl(doc, 'nav', 'parity-slt-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'tactics';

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
    const btn = makeEl(doc, 'button', 'parity-slt-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'tab', tab.id);
    bindListener(btn, 'click', () => {
      if (destroyed) return;
      setActiveTab(tab.id);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', `parity-slt-tabpanel parity-slt-panel-${tab.id}`);
    panel.setAttribute('role', 'tabpanel');
    setData(panel, 'panel', tab.id);
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tabBar);
  for (const panel of tabPanels.values()) {
    root.appendChild(panel);
  }

  // --- Panel 1: Tactics & Auras ---
  const tacticsPanel = tabPanels.get('tactics');
  const controlsBar = makeEl(doc, 'div', 'parity-slt-controls');

  const selectRank = makeEl(doc, 'select', 'parity-slt-select');
  setData(selectRank, 'role', 'rank-select');
  populateSelectOptions(doc, selectRank, RANK_OPTIONS, '0');

  const selectFormation = makeEl(doc, 'select', 'parity-slt-select');
  setData(selectFormation, 'role', 'formation-select');
  populateSelectOptions(doc, selectFormation, FORMATION_OPTIONS, 'wedge');

  const selectTerrain = makeEl(doc, 'select', 'parity-slt-select');
  setData(selectTerrain, 'role', 'terrain-select');
  populateSelectOptions(doc, selectTerrain, TERRAIN_OPTIONS, 'plains');

  const btnTick = makeEl(doc, 'button', 'parity-slt-btn parity-slt-btn-tick', 'Tick +5s');
  btnTick.type = 'button';
  setData(btnTick, 'action', 'tick');

  const btnReset = makeEl(doc, 'button', 'parity-slt-btn parity-slt-btn-reset', 'Reset');
  btnReset.type = 'button';
  setData(btnReset, 'action', 'reset');

  controlsBar.appendChild(selectRank);
  controlsBar.appendChild(selectFormation);
  controlsBar.appendChild(selectTerrain);
  controlsBar.appendChild(btnTick);
  controlsBar.appendChild(btnReset);

  const metricsEl = makeEl(doc, 'div', 'parity-slt-metrics');
  setData(metricsEl, 'role', 'tactics-metrics');

  const hamEl = makeEl(doc, 'div', 'parity-slt-ham');
  setData(hamEl, 'role', 'ham-summary');

  const aurasHeader = makeEl(doc, 'div', 'parity-slt-subhead', 'Passive & Sustained Auras');
  const aurasList = makeEl(doc, 'ul', 'parity-slt-auras-list');
  setData(aurasList, 'role', 'auras-list');

  const commandsHeader = makeEl(doc, 'div', 'parity-slt-subhead', 'Squad Leader Commands');
  const commandsList = makeEl(doc, 'ul', 'parity-slt-commands-list');
  setData(commandsList, 'role', 'commands-list');

  tacticsPanel.appendChild(controlsBar);
  tacticsPanel.appendChild(metricsEl);
  tacticsPanel.appendChild(hamEl);
  tacticsPanel.appendChild(aurasHeader);
  tacticsPanel.appendChild(aurasList);
  tacticsPanel.appendChild(commandsHeader);
  tacticsPanel.appendChild(commandsList);

  // --- Panel 2: Group Range ---
  const rangePanel = tabPanels.get('range');
  const memberForm = makeEl(doc, 'div', 'parity-slt-member-form');

  const inputMemberKey = makeEl(doc, 'input', 'parity-slt-input');
  inputMemberKey.type = 'text';
  inputMemberKey.value = 'member-1';
  setData(inputMemberKey, 'role', 'member-key');

  const inputMemberName = makeEl(doc, 'input', 'parity-slt-input');
  inputMemberName.type = 'text';
  inputMemberName.value = 'Squadmate';
  setData(inputMemberName, 'role', 'member-name');

  const inputMemberDist = makeEl(doc, 'input', 'parity-slt-input');
  inputMemberDist.type = 'number';
  inputMemberDist.value = '15';
  setData(inputMemberDist, 'role', 'member-distance');

  const btnSyncMember = makeEl(doc, 'button', 'parity-slt-btn', 'Sync Member');
  btnSyncMember.type = 'button';
  setData(btnSyncMember, 'action', 'sync-member');

  const btnRemoveMember = makeEl(doc, 'button', 'parity-slt-btn', 'Remove Member');
  btnRemoveMember.type = 'button';
  setData(btnRemoveMember, 'action', 'remove-member');

  memberForm.appendChild(inputMemberKey);
  memberForm.appendChild(inputMemberName);
  memberForm.appendChild(inputMemberDist);
  memberForm.appendChild(btnSyncMember);
  memberForm.appendChild(btnRemoveMember);

  const rangeSummary = makeEl(doc, 'div', 'parity-slt-range-summary');
  setData(rangeSummary, 'role', 'range-summary');

  const membersList = makeEl(doc, 'ul', 'parity-slt-members-list');
  setData(membersList, 'role', 'members-list');

  rangePanel.appendChild(memberForm);
  rangePanel.appendChild(rangeSummary);
  rangePanel.appendChild(membersList);

  // --- Panel 3: Command Log ---
  const logPanel = tabPanels.get('log');
  const logSummary = makeEl(doc, 'div', 'parity-slt-log-summary', 'Events: 0');
  setData(logSummary, 'role', 'log-summary');
  const logList = makeEl(doc, 'ul', 'parity-slt-log-list');
  setData(logList, 'role', 'log-list');
  logPanel.appendChild(logSummary);
  logPanel.appendChild(logList);

  // --- Bind static controls ---
  bindListener(selectRank, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setSquadLeaderRank !== 'function') return;
    const res = runtime.setSquadLeaderRank(Number(selectRank.value));
    setStatus(res, 'Set rank');
  });

  bindListener(selectFormation, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setFormation !== 'function') return;
    const res = runtime.setFormation(String(selectFormation.value ?? 'wedge'));
    setStatus(res, 'Set formation');
  });

  bindListener(selectTerrain, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setTerrainType !== 'function') return;
    const res = runtime.setTerrainType(String(selectTerrain.value ?? 'plains'));
    setStatus(res, 'Set terrain');
  });

  bindListener(btnTick, 'click', () => {
    if (destroyed || !runtime || typeof runtime.tick !== 'function') return;
    const baseNow = latestSnap && Number.isFinite(latestSnap.nowMs) ? latestSnap.nowMs : 0;
    const res = runtime.tick(baseNow + 5_000);
    setStatus(res, 'Tick +5s');
  });

  bindListener(btnReset, 'click', () => {
    if (destroyed || !runtime || typeof runtime.reset !== 'function') return;
    const res = runtime.reset();
    setStatus(res, 'Reset');
  });

  bindListener(btnSyncMember, 'click', () => {
    if (destroyed || !runtime || typeof runtime.syncMember !== 'function') return;
    const res = runtime.syncMember({
      key: String(inputMemberKey.value ?? '').trim(),
      name: String(inputMemberName.value ?? ''),
      distanceM: parseFiniteInput(inputMemberDist, 0),
    });
    setStatus(res, 'Sync member');
  });

  bindListener(btnRemoveMember, 'click', () => {
    if (destroyed || !runtime || typeof runtime.removeMember !== 'function') return;
    const res = runtime.removeMember(String(inputMemberKey.value ?? '').trim());
    setStatus(res, 'Remove member');
  });

  function renderDynamicLists(snapshot) {
    // Auras list
    clearNode(aurasList);
    const auras = Array.isArray(snapshot.auras) ? snapshot.auras : [];
    for (let i = 0; i < auras.length; i += 1) {
      const aura = auras[i];
      if (!aura || typeof aura !== 'object') continue;
      const li = makeEl(doc, 'li', 'parity-slt-aura-item');
      setData(li, 'auraId', aura.id ?? '');
      setData(li, 'enabled', aura.enabled ? 'true' : 'false');
      const stateLabel = aura.unlocked ? (aura.enabled ? 'ON' : 'OFF') : `LOCKED (R${aura.minRank})`;
      const desc =
        `${aura.label ?? aura.id} [${stateLabel}] — ` +
        `Def +${fmtNum(aura.defenseBonus)}, Rng +${fmtNum(aura.rangedAccuracyBonus)}, ` +
        `Ter +${fmtNum(aura.terrainBonus)} | ` +
        `Drain: ${fmtNum(aura.actionDrainPerSec)} Act/s, ${fmtNum(aura.mindDrainPerSec)} Mind/s`;
      const span = makeEl(doc, 'span', 'parity-slt-aura-text', desc);
      li.appendChild(span);
      const toggleBtn = makeEl(
        doc,
        'button',
        'parity-slt-btn parity-slt-btn-aura',
        aura.enabled ? 'Disable' : 'Enable',
      );
      toggleBtn.type = 'button';
      setData(toggleBtn, 'action', 'toggle-aura');
      setData(toggleBtn, 'auraId', aura.id ?? '');
      bindListener(toggleBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.toggleAura !== 'function') return;
        const res = runtime.toggleAura(aura.id, !aura.enabled);
        setStatus(res, `Aura ${aura.label ?? aura.id}`);
      });
      li.appendChild(toggleBtn);
      aurasList.appendChild(li);
    }

    // Commands list
    clearNode(commandsList);
    const commands = Array.isArray(snapshot.commands) ? snapshot.commands : [];
    for (let i = 0; i < commands.length; i += 1) {
      const cmd = commands[i];
      if (!cmd || typeof cmd !== 'object') continue;
      const li = makeEl(doc, 'li', 'parity-slt-command-item');
      setData(li, 'commandId', cmd.id ?? '');
      setData(li, 'active', cmd.active ? 'true' : 'false');
      let stateTag = 'READY';
      if (!cmd.unlocked) stateTag = `LOCKED (R${cmd.minRank})`;
      else if (cmd.active) stateTag = `ACTIVE ${fmtDuration(cmd.remainingMs)}`;
      else if (!cmd.ready) stateTag = `CD ${fmtDuration(cmd.cooldownRemainingMs)}`;
      const text =
        `${cmd.label ?? cmd.id} [${stateTag}] — ` +
        `Cost ${fmtNum(cmd.actionCost)} Act / ${fmtNum(cmd.mindCost)} Mind | ` +
        `Def ${cmd.defenseBonus >= 0 ? '+' : ''}${fmtNum(cmd.defenseBonus)}, ` +
        `Rng ${cmd.rangedAccuracyBonus >= 0 ? '+' : ''}${fmtNum(cmd.rangedAccuracyBonus)}, ` +
        `Ter +${fmtNum(cmd.terrainBonus)}`;
      const span = makeEl(doc, 'span', 'parity-slt-command-text', text);
      li.appendChild(span);
      const runBtn = makeEl(doc, 'button', 'parity-slt-btn parity-slt-btn-cmd', 'Activate');
      runBtn.type = 'button';
      setData(runBtn, 'action', 'activate-command');
      setData(runBtn, 'commandId', cmd.id ?? '');
      bindListener(runBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.activateCommand !== 'function') return;
        const res = runtime.activateCommand(cmd.id);
        setStatus(res, `Command ${cmd.label ?? cmd.id}`);
      });
      li.appendChild(runBtn);
      commandsList.appendChild(li);
    }

    // Group members range list
    clearNode(membersList);
    const group = snapshot.group ?? {};
    const members = Array.isArray(group.members) ? group.members : [];
    for (let i = 0; i < members.length; i += 1) {
      const m = members[i];
      if (!m || typeof m !== 'object') continue;
      const pct = Number.isFinite(m.attenuation) ? Math.round(m.attenuation * 100) : 0;
      const tag = m.inRange ? `${pct}%` : 'OUT';
      const text =
        `${m.name ?? m.key} (${m.key}) — ${fmtNum(m.distanceM)}m [${tag}] | ` +
        `Def +${fmtNum(m.effectiveDefenseBonus)}, Rng +${fmtNum(m.effectiveRangedAccuracyBonus)}, ` +
        `Ter +${fmtNum(m.effectiveTerrainBonus)}`;
      const li = makeEl(doc, 'li', 'parity-slt-member-item', text);
      setData(li, 'memberKey', m.key ?? '');
      setData(li, 'inRange', m.inRange ? 'true' : 'false');
      membersList.appendChild(li);
    }

    // Command log list
    clearNode(logList);
    const log = Array.isArray(snapshot.commandLog) ? snapshot.commandLog : [];
    logSummary.textContent = `Events: ${log.length}`;
    for (let i = 0; i < log.length; i += 1) {
      const entry = log[i];
      if (!entry || typeof entry !== 'object') continue;
      const text = `[${fmtDuration(entry.atMs)}] (${entry.type ?? 'event'}) ${entry.detail ?? ''}`;
      const li = makeEl(doc, 'li', 'parity-slt-log-item', text);
      setData(li, 'seq', entry.seq ?? i);
      setData(li, 'eventType', entry.type ?? 'event');
      logList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnap = snapshot;

    const group = snapshot.group ?? {};
    const size = Number.isFinite(group.size) ? group.size : 0;
    const maxSize = Number.isFinite(group.maxSize) ? group.maxSize : 8;
    summaryEl.textContent = `Rank: ${snapshot.rankLabel ?? 'Novice'} (${snapshot.rank ?? 0}) | Group: ${size}/${maxSize}`;

    selectRank.value = String(snapshot.rank ?? 0);
    if (snapshot.formation) selectFormation.value = String(snapshot.formation);
    if (snapshot.terrainType) selectTerrain.value = String(snapshot.terrainType);

    const total = snapshot.totalBonuses ?? {};
    const drain = snapshot.drainPerSec ?? {};
    metricsEl.textContent =
      `Defense +${fmtNum(total.defense)} | Ranged Acc +${fmtNum(total.rangedAccuracy)} | ` +
      `Terrain Neg +${fmtNum(total.terrainNegotiation)} (Net Penalty: ${fmtNum(total.netTerrainPenalty)}) | ` +
      `Formation: ${snapshot.formationLabel ?? snapshot.formation ?? 'Wedge'} | ` +
      `Terrain: ${snapshot.terrainLabel ?? snapshot.terrainType ?? 'Plains'}`;

    const ham = snapshot.leaderHam ?? {};
    const act = ham.action ?? {};
    const mnd = ham.mind ?? {};
    hamEl.textContent =
      `Action: ${fmtNum(act.clampedCurrent)}/${fmtNum(act.effectiveMax)} (-${fmtNum(drain.action)}/s) | ` +
      `Mind: ${fmtNum(mnd.clampedCurrent)}/${fmtNum(mnd.effectiveMax)} (-${fmtNum(drain.mind)}/s) | ` +
      `Clock: ${fmtDuration(snapshot.nowMs)}`;

    rangeSummary.textContent =
      `Range: ${fmtNum(snapshot.effectiveAuraRangeM)}m (Full up to ${fmtNum(snapshot.falloffStartM)}m) | ` +
      `In Range: ${group.inRangeCount ?? 0} | Out: ${group.outOfRangeCount ?? 0}`;

    renderDynamicLists(snapshot);
  }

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
