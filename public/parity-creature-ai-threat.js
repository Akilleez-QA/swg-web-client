// Pure-DOM R108 Creature AI Threat Table, Aggro Leash & Taunt Hitter UI panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.
// All dynamic values are rendered strictly via textContent.

const UI_TABS = Object.freeze([
  Object.freeze({ id: 'threat', label: 'Threat Table' }),
  Object.freeze({ id: 'state', label: 'Mob State' }),
  Object.freeze({ id: 'log', label: 'Aggro Log' }),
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

function bindListener(node, event, handler, bucket) {
  if (!node || typeof node.addEventListener !== 'function') return;
  node.addEventListener(event, handler);
  if (bucket) bucket.push({ node, event, handler });
}

function clearBucket(bucket) {
  for (let i = 0; i < bucket.length; i += 1) {
    const { node, event, handler } = bucket[i];
    if (typeof node.removeEventListener === 'function') {
      node.removeEventListener(event, handler);
    }
  }
  bucket.length = 0;
}

function makeButton(doc, className, label, attrs, handler, bucket) {
  const btn = makeEl(doc, 'button', className, label);
  if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
  if (attrs && typeof attrs === 'object') {
    for (const [k, v] of Object.entries(attrs)) {
      setData(btn, k, v);
    }
  }
  bindListener(btn, 'click', handler, bucket);
  return btn;
}

function parseFinite(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return Number.NaN;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : Number.NaN;
}

function formatNum(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatPct(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '0%';
  const clamped = Math.min(1, Math.max(0, ratio));
  return `${Math.round(clamped * 100)}%`;
}

function formatResult(label, res) {
  if (!res || typeof res !== 'object') return `${label}: ignored`;
  if (!res.ok) return `${label} rejected (${res.code ?? 'error'}): ${res.error ?? 'failed'}`;
  return `${label}: ok`;
}

export function mountCreatureAiThreatPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCreatureAiThreatPanel requires a valid container element and document');
  }

  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
  const persistentListeners = [];
  const dynamicListeners = [];
  let activeTab = 'threat';
  let latestSnap = null;
  let destroyed = false;
  let unsubscribe = null;

  const root = makeEl(doc, 'section', 'parity-creature-ai-threat-panel');
  setData(root, 'parityFeature', 'creature-ai-threat');

  // Header
  const header = makeEl(doc, 'header', 'pcat-header');
  const titleEl = makeEl(doc, 'h3', 'pcat-title', opts.title || 'Creature AI Threat');
  const stateBadge = makeEl(doc, 'span', 'pcat-state-badge', 'idle');
  setData(stateBadge, 'role', 'ai-state-badge');
  const distBadge = makeEl(doc, 'span', 'pcat-dist-badge', '0m / 64m');
  setData(distBadge, 'role', 'leash-badge');
  const statusLine = makeEl(doc, 'div', 'pcat-status', 'Ready');
  setData(statusLine, 'role', 'status-line');
  header.appendChild(titleEl);
  header.appendChild(stateBadge);
  header.appendChild(distBadge);
  header.appendChild(statusLine);
  root.appendChild(header);

  function report(label, res) {
    statusLine.textContent = formatResult(label, res);
    if (onAction) onAction(res);
  }

  // Mob selector
  const selectorRow = makeEl(doc, 'div', 'pcat-mob-selector');
  setData(selectorRow, 'section', 'mob-selector');
  root.appendChild(selectorRow);

  // Controls
  const controls = makeEl(doc, 'div', 'pcat-controls');
  setData(controls, 'section', 'controls');

  const actorInput = makeEl(doc, 'input', 'pcat-input-actor');
  actorInput.type = 'text';
  actorInput.value = '';
  setData(actorInput, 'role', 'actor-id-input');

  const amountInput = makeEl(doc, 'input', 'pcat-input-amount');
  amountInput.type = 'number';
  amountInput.value = '100';
  setData(amountInput, 'role', 'threat-amount-input');

  const addThreatBtn = makeButton(
    doc,
    'pcat-btn pcat-btn-threat',
    'Add Threat',
    { action: 'add-threat', role: 'add-threat-button' },
    () => {
      if (destroyed || !runtime || typeof runtime.recordThreat !== 'function') return;
      const mobId = latestSnap?.selectedMobId;
      if (!mobId) return;
      const actorId = String(actorInput.value ?? '').trim();
      const amount = parseFinite(amountInput.value);
      const res = runtime.recordThreat(mobId, actorId, amount, 'damage');
      report('Add Threat', res);
    },
    persistentListeners,
  );

  const tauntBtn = makeButton(
    doc,
    'pcat-btn pcat-btn-taunt',
    'Taunt',
    { action: 'taunt', role: 'taunt-button' },
    () => {
      if (destroyed || !runtime || typeof runtime.applyTaunt !== 'function') return;
      const mobId = latestSnap?.selectedMobId;
      if (!mobId) return;
      const actorId = String(actorInput.value ?? '').trim();
      const res = runtime.applyTaunt(mobId, actorId);
      report('Taunt', res);
    },
    persistentListeners,
  );

  const dropPctInput = makeEl(doc, 'input', 'pcat-input-drop');
  dropPctInput.type = 'number';
  dropPctInput.value = '50';
  setData(dropPctInput, 'role', 'drop-pct-input');

  const dropBtn = makeButton(
    doc,
    'pcat-btn pcat-btn-drop',
    'Drop Aggro',
    { action: 'drop-aggro', role: 'drop-aggro-button' },
    () => {
      if (destroyed || !runtime || typeof runtime.applyAggroDrop !== 'function') return;
      const mobId = latestSnap?.selectedMobId;
      if (!mobId) return;
      const actorId = String(actorInput.value ?? '').trim();
      const pct = parseFinite(dropPctInput.value);
      const res = runtime.applyAggroDrop(mobId, actorId, pct);
      report('Drop Aggro', res);
    },
    persistentListeners,
  );

  const distInput = makeEl(doc, 'input', 'pcat-input-distance');
  distInput.type = 'number';
  distInput.value = '0';
  setData(distInput, 'role', 'distance-input');

  const setDistBtn = makeButton(
    doc,
    'pcat-btn pcat-btn-distance',
    'Set Distance',
    { action: 'update-distance', role: 'distance-button' },
    () => {
      if (destroyed || !runtime || typeof runtime.updateMobDistance !== 'function') return;
      const mobId = latestSnap?.selectedMobId;
      if (!mobId) return;
      const dist = parseFinite(distInput.value);
      const res = runtime.updateMobDistance(mobId, dist);
      report('Distance', res);
    },
    persistentListeners,
  );

  const leashBtn = makeButton(
    doc,
    'pcat-btn pcat-btn-leash',
    'Leash Reset',
    { action: 'trigger-leash', role: 'leash-button' },
    () => {
      if (destroyed || !runtime || typeof runtime.updateMobDistance !== 'function') return;
      const mob = latestSnap?.selectedMob;
      if (!mob) return;
      const res = runtime.updateMobDistance(mob.id, mob.leashDistance + 1);
      report('Leash', res);
    },
    persistentListeners,
  );

  controls.appendChild(actorInput);
  controls.appendChild(amountInput);
  controls.appendChild(addThreatBtn);
  controls.appendChild(tauntBtn);
  controls.appendChild(dropPctInput);
  controls.appendChild(dropBtn);
  controls.appendChild(distInput);
  controls.appendChild(setDistBtn);
  controls.appendChild(leashBtn);
  root.appendChild(controls);

  // Tabs
  const tabBar = makeEl(doc, 'div', 'pcat-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();

  for (let i = 0; i < UI_TABS.length; i += 1) {
    const def = UI_TABS[i];
    const btn = makeButton(
      doc,
      def.id === activeTab ? 'pcat-tab is-active' : 'pcat-tab',
      def.label,
      { tab: def.id, role: `tab-${def.id}` },
      () => {
        if (destroyed || activeTab === def.id) return;
        activeTab = def.id;
        syncTabState();
        if (latestSnap) renderActiveTab(latestSnap);
      },
      persistentListeners,
    );
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Tab body panels
  const threatPanel = makeEl(doc, 'div', 'pcat-panel pcat-panel-threat');
  setData(threatPanel, 'panel', 'threat');
  const statePanel = makeEl(doc, 'div', 'pcat-panel pcat-panel-state');
  setData(statePanel, 'panel', 'state');
  const logPanel = makeEl(doc, 'div', 'pcat-panel pcat-panel-log');
  setData(logPanel, 'panel', 'log');

  const panels = new Map([
    ['threat', threatPanel],
    ['state', statePanel],
    ['log', logPanel],
  ]);

  root.appendChild(threatPanel);
  root.appendChild(statePanel);
  root.appendChild(logPanel);

  function syncTabState() {
    for (const [id, btn] of tabButtons.entries()) {
      const active = id === activeTab;
      btn.className = active ? 'pcat-tab is-active' : 'pcat-tab';
      setData(btn, 'active', active ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    }
    for (const [id, panel] of panels.entries()) {
      const active = id === activeTab;
      if (panel.style && typeof panel.style === 'object') {
        panel.style.display = active ? '' : 'none';
      }
      setData(panel, 'hidden', active ? 'false' : 'true');
    }
  }

  function renderMobSelector(snap) {
    clearNode(selectorRow);
    const list = Array.isArray(snap?.mobs) ? snap.mobs : [];
    if (list.length === 0) {
      selectorRow.appendChild(makeEl(doc, 'span', 'pcat-empty', 'No mobs registered'));
      return;
    }
    for (let i = 0; i < list.length; i += 1) {
      const m = list[i];
      const selected = m.id === snap.selectedMobId;
      const btn = makeButton(
        doc,
        selected ? 'pcat-mob-btn is-selected' : 'pcat-mob-btn',
        `${m.name} [${m.aiState}]`,
        { action: 'select-mob', mobId: m.id, selected: selected ? 'true' : 'false' },
        () => {
          if (destroyed || !runtime || typeof runtime.selectMob !== 'function') return;
          runtime.selectMob(m.id);
        },
        dynamicListeners,
      );
      selectorRow.appendChild(btn);
    }
  }

  function renderThreatTable(snap) {
    clearNode(threatPanel);
    const mob = snap?.selectedMob;
    const rows = Array.isArray(mob?.threatTable)
      ? mob.threatTable
      : (Array.isArray(snap?.threatTable) ? snap.threatTable : []);

    if (!mob) {
      threatPanel.appendChild(makeEl(doc, 'div', 'pcat-empty', 'Select a mob to inspect threat'));
      return;
    }
    if (rows.length === 0) {
      threatPanel.appendChild(makeEl(doc, 'div', 'pcat-empty', 'Threat table empty'));
      return;
    }

    const listEl = makeEl(doc, 'div', 'pcat-threat-list');
    setData(listEl, 'role', 'threat-list');

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const item = makeEl(doc, 'div', 'pcat-threat-row');
      setData(item, 'role', 'threat-row');
      setData(item, 'actorId', row.actorId);
      setData(item, 'rank', row.rank);
      if (row.isTarget) setData(item, 'target', 'true');
      if (row.isTaunted) setData(item, 'taunted', 'true');

      const meta = makeEl(doc, 'div', 'pcat-threat-meta');
      const rankEl = makeEl(doc, 'span', 'pcat-rank', `#${row.rank}`);
      const nameEl = makeEl(doc, 'span', 'pcat-actor-label', row.label);
      setData(nameEl, 'role', 'actor-label');
      const valueEl = makeEl(
        doc,
        'span',
        'pcat-threat-value',
        `${formatNum(row.threat)} (${Math.round(row.percentOfTop)}%)`,
      );
      setData(valueEl, 'role', 'threat-value');
      const modeEl = makeEl(
        doc,
        'span',
        'pcat-threat-mode',
        `${row.isRanged ? 'ranged 130%' : 'melee 110%'} · ${row.lastKind}`,
      );
      meta.appendChild(rankEl);
      meta.appendChild(nameEl);
      meta.appendChild(valueEl);
      meta.appendChild(modeEl);

      if (row.isTarget) {
        const tBadge = makeEl(doc, 'span', 'pcat-badge pcat-badge-target', 'TARGET');
        setData(tBadge, 'role', 'target-badge');
        meta.appendChild(tBadge);
      }
      if (row.isTaunted) {
        const tauntBadge = makeEl(
          doc,
          'span',
          'pcat-badge pcat-badge-taunt',
          `TAUNT ${Math.ceil(row.tauntRemainingMs / 1000)}s`,
        );
        setData(tauntBadge, 'role', 'taunt-badge');
        meta.appendChild(tauntBadge);
      }

      const track = makeEl(doc, 'div', 'pcat-bar-track');
      const fill = makeEl(doc, 'div', 'pcat-bar-fill');
      setData(fill, 'role', 'hate-bar');
      const pctText = formatPct(row.barRatio);
      if (fill.style && typeof fill.style === 'object') {
        fill.style.width = pctText;
      }
      setData(fill, 'percent', String(Math.round(Math.min(1, Math.max(0, row.barRatio || 0)) * 100)));
      track.appendChild(fill);

      item.appendChild(meta);
      item.appendChild(track);
      listEl.appendChild(item);
    }

    threatPanel.appendChild(listEl);
  }

  function appendStatRow(parent, label, value, role) {
    const row = makeEl(doc, 'div', 'pcat-stat-row');
    const k = makeEl(doc, 'span', 'pcat-stat-label', label);
    const v = makeEl(doc, 'span', 'pcat-stat-value', value);
    if (role) setData(v, 'role', role);
    row.appendChild(k);
    row.appendChild(v);
    parent.appendChild(row);
  }

  function renderMobState(snap) {
    clearNode(statePanel);
    const mob = snap?.selectedMob;
    if (!mob) {
      statePanel.appendChild(makeEl(doc, 'div', 'pcat-empty', 'No mob selected'));
      return;
    }

    appendStatRow(statePanel, 'Mob', `${mob.name} (${mob.id})`, 'state-mob-name');
    appendStatRow(statePanel, 'AI State', mob.aiState, 'state-ai-state');
    appendStatRow(statePanel, 'Target', mob.targetActorId ?? 'none', 'state-target');
    appendStatRow(
      statePanel,
      'Taunt',
      mob.tauntActive ? `${mob.tauntActorId} (${mob.tauntRemainingMs}ms)` : 'none',
      'state-taunt',
    );
    appendStatRow(
      statePanel,
      'Leash Distance',
      `${formatNum(mob.distance)}m / ${formatNum(mob.leashDistance)}m`,
      'state-leash',
    );
    appendStatRow(
      statePanel,
      'Pull Hysteresis',
      `melee ${Math.round(mob.meleePullRatio * 100)}% / ranged ${Math.round(mob.rangedPullRatio * 100)}%`,
      'state-hysteresis',
    );
    appendStatRow(
      statePanel,
      'Con / Level',
      `Lv ${mob.level} (${mob.con?.tier ?? 'unknown'})`,
      'state-con',
    );
    appendStatRow(statePanel, 'Posture', mob.postureName ?? 'unknown', 'state-posture');
    appendStatRow(
      statePanel,
      'HAM',
      `${formatNum(mob.ham?.current)}/${formatNum(mob.ham?.effectiveMax)}`,
      'state-ham',
    );
    appendStatRow(
      statePanel,
      'Counters',
      `taunts=${mob.tauntCount} drops=${mob.aggroDropCount} leashes=${mob.leashTrips} resets=${mob.resetCount}`,
      'state-counters',
    );
    if (Array.isArray(mob.stateNames) && mob.stateNames.length > 0) {
      appendStatRow(statePanel, 'States', mob.stateNames.join(', '), 'state-flags');
    }
  }

  function renderAggroLog(snap) {
    clearNode(logPanel);
    const entries = Array.isArray(snap?.log) ? snap.log : [];
    if (entries.length === 0) {
      logPanel.appendChild(makeEl(doc, 'div', 'pcat-empty', 'Aggro log is empty'));
      return;
    }
    const listEl = makeEl(doc, 'ul', 'pcat-log-list');
    setData(listEl, 'role', 'aggro-log-list');
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const e = entries[i];
      const text = `#${e.seq} [${e.nowMs}ms] ${e.type} mob=${e.mobId ?? '-'}${e.actorId ? ` actor=${e.actorId}` : ''}: ${e.detail}`;
      const li = makeEl(doc, 'li', 'pcat-log-item', text);
      setData(li, 'logType', e.type);
      listEl.appendChild(li);
    }
    logPanel.appendChild(listEl);
  }

  function renderActiveTab(snap) {
    if (activeTab === 'threat') renderThreatTable(snap);
    else if (activeTab === 'state') renderMobState(snap);
    else renderAggroLog(snap);
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnap = snapshot;
    clearBucket(dynamicListeners);

    const mob = snapshot.selectedMob;
    stateBadge.textContent = mob ? mob.aiState : 'idle';
    setData(stateBadge, 'aiState', mob ? mob.aiState : 'idle');
    distBadge.textContent = mob
      ? `${formatNum(mob.distance)}m / ${formatNum(mob.leashDistance)}m`
      : '0m / 0m';

    renderMobSelector(snapshot);
    renderActiveTab(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearBucket(dynamicListeners);
    clearBucket(persistentListeners);
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  syncTabState();
  container.appendChild(root);

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  return Object.freeze({ el: root, update, destroy });
}
