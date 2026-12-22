// Pure-DOM tabbed panel for Live Heroic Instances, Group Lockout Timers & Boss Encounters.
// Constructed exclusively with createElement / textContent / appendChild;
// zero HTML string parsing, zero dynamic code execution, zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'instances', label: 'Instances & Lockouts' }),
  Object.freeze({ id: 'active-run', label: 'Active Run' }),
  Object.freeze({ id: 'token-ledger', label: 'Token Ledger' }),
]);

const DEFAULT_TOKEN_OPTIONS = Object.freeze([
  Object.freeze({ value: 'axkva_min', label: 'Axkva Min Token' }),
  Object.freeze({ value: 'ig88', label: 'IG-88 Token' }),
  Object.freeze({ value: 'tusken_army', label: 'Tusken Army Token' }),
  Object.freeze({ value: 'exar_kun', label: 'Exar Kun Token' }),
  Object.freeze({ value: 'star_destroyer', label: 'Star Destroyer Token' }),
  Object.freeze({ value: 'echo_base', label: 'Echo Base Token' }),
  Object.freeze({ value: 'heroic_commendation', label: 'Heroic Commendation' }),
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

function setAttr(el, name, value) {
  if (typeof el.setAttribute === 'function') {
    el.setAttribute(name, String(value));
  }
}

function clampPercent(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio >= 1) return 100;
  return Math.round(ratio * 100);
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'Ready';
  const totalSec = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hours > 0) return `${hours}h ${pad(mins)}m ${pad(secs)}s`;
  if (mins > 0) return `${mins}m ${pad(secs)}s`;
  return `${secs}s`;
}

function makeCountdownBar(doc, remainingMs, progress) {
  const pct = clampPercent(progress);
  const wrap = makeEl(doc, 'div', 'hil-countdown');
  const track = makeEl(doc, 'div', 'hil-countdown-track');
  setAttr(track, 'role', 'progressbar');
  setAttr(track, 'aria-valuemin', '0');
  setAttr(track, 'aria-valuemax', '100');
  setAttr(track, 'aria-valuenow', String(pct));
  const fill = makeEl(doc, 'div', 'hil-countdown-fill');
  if (fill.style) fill.style.width = `${pct}%`;
  setData(fill, 'percent', pct);
  setData(fill, 'remainingMs', Math.max(0, Number.isFinite(remainingMs) ? Math.ceil(remainingMs) : 0));
  track.appendChild(fill);
  wrap.appendChild(track);
  return wrap;
}

export function mountHeroicInstanceLockoutsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountHeroicInstanceLockoutsPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountHeroicInstanceLockoutsPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountHeroicInstanceLockoutsPanel requires a heroic instance lockouts runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'instances';
  let lastSnapshot = null;

  const staticBindings = [];
  const scopedBindings = [];

  function bind(node, type, fn, scope = null) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    if (scope) scopedBindings.push({ node, type, fn, scope });
    else staticBindings.push({ node, type, fn });
  }

  function clearScoped(scope) {
    for (let i = scopedBindings.length - 1; i >= 0; i -= 1) {
      const b = scopedBindings[i];
      if (b.scope === scope) {
        if (typeof b.node.removeEventListener === 'function') {
          b.node.removeEventListener(b.type, b.fn);
        }
        scopedBindings.splice(i, 1);
      }
    }
  }

  const root = makeEl(doc, 'div', 'parity-heroic-instance-lockouts-panel');
  setData(root, 'parityFeature', 'heroic-instance-lockouts');

  const header = makeEl(doc, 'header', 'hil-header');
  const title = makeEl(doc, 'h2', 'hil-title', 'Heroic Instances & Lockouts');
  const summaryMeta = makeEl(doc, 'div', 'hil-summary-meta', 'Loading...');
  setData(summaryMeta, 'role', 'summary-meta');
  header.appendChild(title);
  header.appendChild(summaryMeta);
  root.appendChild(header);

  const tabBar = makeEl(doc, 'nav', 'hil-tab-bar');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'hil-tab-btn', tab.label);
    btn.type = 'button';
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      if (lastSnapshot) update(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  const statusLine = makeEl(doc, 'div', 'hil-status-line', '');
  setData(statusLine, 'role', 'status-line');
  root.appendChild(statusLine);

  const instancesPane = makeEl(doc, 'section', 'hil-pane hil-pane-instances');
  setData(instancesPane, 'pane', 'instances');
  const activeRunPane = makeEl(doc, 'section', 'hil-pane hil-pane-active-run');
  setData(activeRunPane, 'pane', 'active-run');
  const tokenPane = makeEl(doc, 'section', 'hil-pane hil-pane-token-ledger');
  setData(tokenPane, 'pane', 'token-ledger');

  root.appendChild(instancesPane);
  root.appendChild(activeRunPane);
  root.appendChild(tokenPane);

  // Token reward controls built once inside token pane wrapper
  const tokenForm = makeEl(doc, 'div', 'hil-token-form');
  const tokenSelect = makeEl(doc, 'select', 'hil-token-select');
  setData(tokenSelect, 'role', 'token-select');
  setAttr(tokenSelect, 'aria-label', 'Heroic token type');
  for (const optDef of DEFAULT_TOKEN_OPTIONS) {
    const opt = makeEl(doc, 'option', 'hil-token-option', optDef.label);
    opt.value = optDef.value;
    setAttr(opt, 'value', optDef.value);
    tokenSelect.appendChild(opt);
  }
  const tokenQtyInput = makeEl(doc, 'input', 'hil-token-qty');
  tokenQtyInput.type = 'number';
  tokenQtyInput.value = '1';
  setAttr(tokenQtyInput, 'type', 'number');
  setAttr(tokenQtyInput, 'min', '1');
  setAttr(tokenQtyInput, 'value', '1');
  setData(tokenQtyInput, 'role', 'token-qty');
  const recordBtn = makeEl(doc, 'button', 'hil-btn hil-btn-record', 'Record Reward');
  recordBtn.type = 'button';
  setAttr(recordBtn, 'type', 'button');
  setData(recordBtn, 'action', 'record-token');

  bind(recordBtn, 'click', () => {
    if (destroyed || typeof runtime.recordTokenReward !== 'function') return;
    const rawQty = Number(tokenQtyInput.value);
    const res = runtime.recordTokenReward(tokenSelect.value || 'heroic_commendation', rawQty);
    if (res && res.ok) {
      statusLine.textContent = `Recorded ${res.qty} ${res.tokenType} (balance: ${res.balance}).`;
    } else if (res) {
      statusLine.textContent = `Reward rejected: ${res.error}.`;
    }
  });

  tokenForm.appendChild(tokenSelect);
  tokenForm.appendChild(tokenQtyInput);
  tokenForm.appendChild(recordBtn);

  const tokenContent = makeEl(doc, 'div', 'hil-token-content');
  tokenPane.appendChild(tokenForm);
  tokenPane.appendChild(tokenContent);

  function setStatus(message) {
    statusLine.textContent = String(message ?? '');
  }

  function renderInstances(snap) {
    clearScoped('instances');
    clearNode(instancesPane);

    const list = makeEl(doc, 'div', 'hil-instance-list');
    setData(list, 'role', 'instance-list');

    const instances = Array.isArray(snap.instances) ? snap.instances : [];
    for (const inst of instances) {
      if (!inst || typeof inst !== 'object') continue;
      const card = makeEl(doc, 'article', 'hil-instance-card');
      setData(card, 'instanceId', inst.id);
      const isSelected = inst.id === snap.selectedInstanceId;
      setData(card, 'selected', isSelected ? 'true' : 'false');
      const locked = Boolean(inst.lockout?.locked);
      setData(card, 'locked', locked ? 'true' : 'false');

      const top = makeEl(doc, 'div', 'hil-instance-top');
      top.appendChild(makeEl(doc, 'h3', 'hil-instance-name', inst.name));
      const badge = makeEl(doc, 'span', 'hil-lockout-badge', locked ? 'Locked' : 'Ready');
      setData(badge, 'role', 'lockout-badge');
      top.appendChild(badge);
      card.appendChild(top);

      const meta = makeEl(
        doc,
        'div',
        'hil-instance-meta',
        `${inst.planet} (${inst.zone}) · Lv ${inst.minLevel}+ · ${inst.minGroupSize}-${inst.maxGroupSize} players · Clears: ${inst.clears}`,
      );
      card.appendChild(meta);

      const timerText = makeEl(
        doc,
        'div',
        'hil-lockout-timer',
        locked ? `Lockout: ${formatDuration(inst.lockout.remainingMs)}` : 'Lockout: Ready',
      );
      setData(timerText, 'role', 'lockout-timer');
      card.appendChild(timerText);

      card.appendChild(makeCountdownBar(doc, inst.lockout?.remainingMs ?? 0, inst.lockout?.progress ?? 0));

      const actions = makeEl(doc, 'div', 'hil-instance-actions');

      const selectBtn = makeEl(doc, 'button', 'hil-btn hil-btn-select', isSelected ? 'Selected' : 'Select');
      selectBtn.type = 'button';
      setAttr(selectBtn, 'type', 'button');
      setData(selectBtn, 'action', 'select');
      setData(selectBtn, 'instanceId', inst.id);
      bind(selectBtn, 'click', () => {
        if (destroyed || typeof runtime.selectInstance !== 'function') return;
        const res = runtime.selectInstance(inst.id);
        if (res && res.ok) setStatus(`Selected ${inst.name}.`);
      }, 'instances');

      const startBtn = makeEl(doc, 'button', 'hil-btn hil-btn-start', 'Start Run');
      startBtn.type = 'button';
      startBtn.disabled = locked;
      setAttr(startBtn, 'type', 'button');
      if (locked) setAttr(startBtn, 'disabled', 'disabled');
      setData(startBtn, 'action', 'start');
      setData(startBtn, 'instanceId', inst.id);
      bind(startBtn, 'click', () => {
        if (destroyed || typeof runtime.startRun !== 'function') return;
        const res = runtime.startRun(inst.id);
        if (res && res.ok) {
          activeTab = 'active-run';
          setStatus(`Started ${inst.name}.`);
          update(runtime.getSnapshot());
        } else if (res) {
          setStatus(`Cannot start ${inst.name}: ${res.error}.`);
        }
      }, 'instances');

      const resetBtn = makeEl(doc, 'button', 'hil-btn hil-btn-reset', 'Reset Lockout');
      resetBtn.type = 'button';
      setAttr(resetBtn, 'type', 'button');
      setData(resetBtn, 'action', 'reset-lockout');
      setData(resetBtn, 'instanceId', inst.id);
      bind(resetBtn, 'click', () => {
        if (destroyed || typeof runtime.resetLockout !== 'function') return;
        const res = runtime.resetLockout(inst.id);
        if (res && res.ok) setStatus(`Lockout reset for ${inst.name}.`);
      }, 'instances');

      actions.appendChild(selectBtn);
      actions.appendChild(startBtn);
      actions.appendChild(resetBtn);
      card.appendChild(actions);
      list.appendChild(card);
    }

    instancesPane.appendChild(list);
  }

  function renderActiveRun(snap) {
    clearScoped('active-run');
    clearNode(activeRunPane);

    const run = snap.activeRun && typeof snap.activeRun === 'object' && !Array.isArray(snap.activeRun) ? snap.activeRun : null;
    if (!run) {
      activeRunPane.appendChild(makeEl(doc, 'div', 'hil-empty', 'No active heroic run. Start an instance from Instances & Lockouts.'));
      return;
    }

    const head = makeEl(doc, 'div', 'hil-run-header');
    head.appendChild(makeEl(doc, 'h3', 'hil-run-name', `${run.name} (${run.status})`));
    const phaseIdx = typeof run.phaseIndex === 'number' && Number.isFinite(run.phaseIndex) ? run.phaseIndex : 0;
    head.appendChild(makeEl(
      doc,
      'div',
      'hil-run-phase',
      `Phase ${phaseIdx + 1} / ${run.totalPhases}: ${run.phaseName}`,
    ));
    activeRunPane.appendChild(head);

    const readiness = run.readiness && typeof run.readiness === 'object' ? run.readiness : null;
    if (readiness) {
      const issueText = Array.isArray(readiness.issues) && readiness.issues.length > 0
        ? ` — Issues: ${readiness.issues.join(', ')}`
        : '';
      const readinessEl = makeEl(
        doc,
        'div',
        'hil-readiness',
        `Group Readiness: ${readiness.ready ? 'Ready' : 'Not Ready'} (${readiness.memberCount}/${readiness.minGroupSize} min, Lv ${readiness.minLevel}+)${issueText}`,
      );
      setData(readinessEl, 'role', 'readiness');
      activeRunPane.appendChild(readinessEl);
    }

    // Objectives
    const objSection = makeEl(doc, 'div', 'hil-section hil-objectives');
    objSection.appendChild(makeEl(doc, 'h4', 'hil-section-title', 'Phase Objectives'));
    for (const obj of (Array.isArray(run.objectives) ? run.objectives : [])) {
      if (!obj || typeof obj !== 'object') continue;
      const objPhase = typeof obj.phase === 'number' && Number.isFinite(obj.phase) ? obj.phase : 0;
      const row = makeEl(doc, 'div', 'hil-objective-row');
      setData(row, 'objectiveId', obj.id);
      setData(row, 'completed', obj.completed ? 'true' : 'false');
      row.appendChild(makeEl(
        doc,
        'span',
        'hil-objective-label',
        `[P${objPhase + 1}] ${obj.label} — ${obj.completed ? 'Complete' : 'Pending'}`,
      ));
      const completeBtn = makeEl(doc, 'button', 'hil-btn hil-btn-complete', obj.completed ? 'Done' : 'Complete');
      completeBtn.type = 'button';
      completeBtn.disabled = Boolean(obj.completed || run.status !== 'active');
      setAttr(completeBtn, 'type', 'button');
      if (completeBtn.disabled) setAttr(completeBtn, 'disabled', 'disabled');
      setData(completeBtn, 'action', 'complete-objective');
      setData(completeBtn, 'objectiveId', obj.id);
      bind(completeBtn, 'click', () => {
        if (destroyed || typeof runtime.completeObjective !== 'function') return;
        const res = runtime.completeObjective(obj.id);
        if (res && res.ok) setStatus(`Completed objective: ${obj.label}.`);
      }, 'active-run');
      row.appendChild(completeBtn);
      objSection.appendChild(row);
    }
    activeRunPane.appendChild(objSection);

    // Bosses
    const bossSection = makeEl(doc, 'div', 'hil-section hil-bosses');
    bossSection.appendChild(makeEl(doc, 'h4', 'hil-section-title', 'Boss Encounters'));
    for (const boss of (Array.isArray(run.bosses) ? run.bosses : [])) {
      if (!boss || typeof boss !== 'object') continue;
      const bossPhase = typeof boss.phase === 'number' && Number.isFinite(boss.phase) ? boss.phase : 0;
      const row = makeEl(doc, 'div', 'hil-boss-row');
      setData(row, 'bossId', boss.id);
      setData(row, 'state', boss.state);
      const info = makeEl(doc, 'div', 'hil-boss-info');
      info.appendChild(makeEl(doc, 'div', 'hil-boss-name', `[P${bossPhase + 1}] ${boss.name} — ${boss.state}`));
      info.appendChild(makeEl(doc, 'div', 'hil-boss-mechanics', `Mechanics: ${(Array.isArray(boss.mechanics) ? boss.mechanics : []).join(', ')}`));
      row.appendChild(info);

      const defeatBtn = makeEl(doc, 'button', 'hil-btn hil-btn-defeat', boss.state === 'defeated' ? 'Defeated' : 'Record Defeat');
      defeatBtn.type = 'button';
      defeatBtn.disabled = Boolean(boss.state === 'defeated' || run.status !== 'active');
      setAttr(defeatBtn, 'type', 'button');
      if (defeatBtn.disabled) setAttr(defeatBtn, 'disabled', 'disabled');
      setData(defeatBtn, 'action', 'defeat-boss');
      setData(defeatBtn, 'bossId', boss.id);
      bind(defeatBtn, 'click', () => {
        if (destroyed || typeof runtime.recordBossDefeat !== 'function') return;
        const res = runtime.recordBossDefeat(boss.id);
        if (res && res.ok) setStatus(`Recorded defeat: ${boss.name}.`);
      }, 'active-run');
      row.appendChild(defeatBtn);
      bossSection.appendChild(row);
    }
    activeRunPane.appendChild(bossSection);

    // Alerts
    const alertSection = makeEl(doc, 'div', 'hil-section hil-alerts');
    alertSection.appendChild(makeEl(doc, 'h4', 'hil-section-title', 'Mechanic Alerts'));
    const alerts = (Array.isArray(run.alerts) ? run.alerts : []).filter((a) => a && typeof a === 'object');
    if (alerts.length === 0) {
      alertSection.appendChild(makeEl(doc, 'div', 'hil-empty', 'No alerts yet.'));
    } else {
      for (const alert of alerts) {
        const item = makeEl(doc, 'div', 'hil-alert-item', `[${alert.kind}] ${alert.message}`);
        setData(item, 'alertKind', alert.kind);
        alertSection.appendChild(item);
      }
    }
    activeRunPane.appendChild(alertSection);
  }

  function renderTokenLedger(snap) {
    clearNode(tokenContent);

    const rawLedger = snap.tokenLedger && typeof snap.tokenLedger === 'object' && !Array.isArray(snap.tokenLedger)
      ? snap.tokenLedger
      : {};
    const ledger = {
      totals: (Array.isArray(rawLedger.totals) ? rawLedger.totals : []).filter((t) => t && typeof t === 'object'),
      totalTokens: Number.isFinite(rawLedger.totalTokens) ? rawLedger.totalTokens : 0,
      entries: (Array.isArray(rawLedger.entries) ? rawLedger.entries : []).filter((e) => e && typeof e === 'object'),
    };
    tokenContent.appendChild(makeEl(doc, 'div', 'hil-token-summary', `Total Heroic Tokens: ${ledger.totalTokens}`));

    const totalsWrap = makeEl(doc, 'div', 'hil-token-totals');
    setData(totalsWrap, 'role', 'token-totals');
    if (ledger.totals.length === 0) {
      totalsWrap.appendChild(makeEl(doc, 'div', 'hil-empty', 'No heroic tokens recorded yet.'));
    } else {
      for (const t of ledger.totals) {
        const row = makeEl(doc, 'div', 'hil-token-total-row', `${t.label}: ${t.balance}`);
        setData(row, 'tokenType', t.tokenType);
        totalsWrap.appendChild(row);
      }
    }
    tokenContent.appendChild(totalsWrap);

    const entriesWrap = makeEl(doc, 'div', 'hil-token-entries');
    setData(entriesWrap, 'role', 'token-entries');
    entriesWrap.appendChild(makeEl(doc, 'h4', 'hil-section-title', 'Recent Rewards'));
    if (ledger.entries.length === 0) {
      entriesWrap.appendChild(makeEl(doc, 'div', 'hil-empty', 'No reward entries recorded.'));
    } else {
      for (const entry of ledger.entries) {
        const row = makeEl(
          doc,
          'div',
          'hil-token-entry-row',
          `+${entry.qty} ${entry.label} (${entry.instanceId}) — bal: ${entry.balanceAfter}`,
        );
        setData(row, 'tokenType', entry.tokenType);
        entriesWrap.appendChild(row);
      }
    }
    tokenContent.appendChild(entriesWrap);
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const instances = Array.isArray(snapshot.instances) ? snapshot.instances : [];
    const lockedCount = instances.filter((i) => i && typeof i === 'object' && i.lockout?.locked).length;
    const rawLedger = snapshot.tokenLedger && typeof snapshot.tokenLedger === 'object' && !Array.isArray(snapshot.tokenLedger)
      ? snapshot.tokenLedger
      : {};
    const totalTokens = Number.isFinite(rawLedger.totalTokens) ? rawLedger.totalTokens : 0;
    summaryMeta.textContent = `Locked: ${lockedCount}/${instances.length} · Tokens: ${totalTokens}`;

    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }

    instancesPane.hidden = activeTab !== 'instances';
    activeRunPane.hidden = activeTab !== 'active-run';
    tokenPane.hidden = activeTab !== 'token-ledger';

    renderInstances(snapshot);
    renderActiveRun(snapshot);
    renderTokenLedger(snapshot);
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  container.appendChild(root);
  update(runtime.getSnapshot());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearScoped('instances');
    clearScoped('active-run');
    for (let i = staticBindings.length - 1; i >= 0; i -= 1) {
      const b = staticBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.fn);
      }
    }
    staticBindings.length = 0;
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
