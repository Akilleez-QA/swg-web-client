// Pure-DOM SWG Source JTL Space Nebula Hazards & Mitigation panel.
// Strictly uses createElement / textContent / setAttribute / addEventListener.
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'zones', label: 'Hazard Zones' }),
  Object.freeze({ id: 'systems', label: 'Ship Systems' }),
  Object.freeze({ id: 'log', label: 'Exposure Log' }),
]);

const COUNTERMEASURE_DEFS = Object.freeze([
  Object.freeze({ key: 'shield_polarity', label: 'Shield Polarity' }),
  Object.freeze({ key: 'booster_diversion', label: 'Booster Diversion' }),
  Object.freeze({ key: 'hull_plating', label: 'Hull Plating' }),
  Object.freeze({ key: 'ecm_filter', label: 'ECM Filter' }),
]);

const HAZARD_TYPE_OPTIONS = Object.freeze([
  'ion_nebula',
  'radiation_cloud',
  'corrosive_gas',
  'micro_asteroid_belt',
  'gravity_well',
  'emp_squall',
]);

const SEVERITY_OPTIONS = Object.freeze(['low', 'moderate', 'high', 'severe', 'critical']);

function clearChildren(node) {
  if (!node) return;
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

function setDataAttr(el, key, attrName, value) {
  const str = String(value);
  if (el.dataset) el.dataset[key] = str;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, str);
}

function formatNum(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
}

function formatEta(etaSec) {
  if (etaSec === null || etaSec === undefined) return 'STALLED';
  if (typeof etaSec !== 'number' || !Number.isFinite(etaSec) || etaSec <= 0) return '0.0s';
  return `${etaSec.toFixed(1)}s`;
}

function parseFiniteInput(raw, fallback) {
  const text = String(raw ?? '').trim();
  if (!text) return fallback;
  const n = Number(text);
  return Number.isFinite(n) ? n : fallback;
}

export function mountSpaceNebulaHazardsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceNebulaHazardsPanel requires a valid DOM document.');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountSpaceNebulaHazardsPanel requires a valid container element.');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountSpaceNebulaHazardsPanel requires a runtime instance.');
  }

  const staticListeners = [];
  const dynamicListeners = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'zones';
  let lastSnapshot = null;

  function on(target, eventName, handler, bucket = staticListeners) {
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

  function setFeedback(text, tone = 'info') {
    feedbackEl.textContent = String(text ?? '');
    feedbackEl.setAttribute('data-tone', tone);
  }

  // --- Root ---
  const el = makeEl(doc, 'section', 'parity-space-hazards-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'space-nebula-hazards');
  el.setAttribute('data-parity-panel', 'space-nebula-hazards');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-space-hazards-header');
  const titleEl = makeEl(doc, 'h2', 'parity-space-hazards-title', options.title ?? 'Space Nebula Hazards');
  const warningBadge = makeEl(doc, 'span', 'parity-space-hazards-warning', 'CLEAR');
  warningBadge.setAttribute('data-hazard-field', 'warning-badge');
  warningBadge.setAttribute('data-warning-level', 'clear');
  header.appendChild(titleEl);
  header.appendChild(warningBadge);
  el.appendChild(header);

  // --- Feedback bar ---
  const feedbackEl = makeEl(doc, 'div', 'parity-space-hazards-feedback', 'Ready');
  feedbackEl.setAttribute('role', 'status');
  feedbackEl.setAttribute('data-hazard-feedback', 'true');
  feedbackEl.setAttribute('data-tone', 'info');
  el.appendChild(feedbackEl);

  // --- Tabs ---
  const tabBar = makeEl(doc, 'nav', 'parity-space-hazards-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    activeTab = tabId;
    for (const def of TAB_DEFS) {
      const selected = def.id === tabId;
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      if (btn) {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
        btn.setAttribute('data-active', selected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !selected;
        panel.setAttribute('data-visible', selected ? 'true' : 'false');
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-space-hazards-tab', def.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-hazard-tab', def.id);
    on(btn, 'click', () => selectTab(def.id));
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Hazard Zones ---
  const zonesPanel = makeEl(doc, 'div', 'parity-space-hazards-view');
  zonesPanel.setAttribute('role', 'tabpanel');
  zonesPanel.setAttribute('data-hazard-panel', 'zones');
  tabPanels.set('zones', zonesPanel);

  const activeZoneBox = makeEl(doc, 'div', 'parity-space-hazards-active');
  const activeZoneSummary = makeEl(doc, 'p', 'parity-space-hazards-summary', 'Clear space — no active hazard.');
  activeZoneSummary.setAttribute('data-hazard-field', 'active-zone-summary');
  const exitEtaEl = makeEl(doc, 'div', 'parity-space-hazards-eta', 'Exit ETA: 0.0s');
  exitEtaEl.setAttribute('data-hazard-field', 'exit-eta');
  const warningDetailEl = makeEl(doc, 'div', 'parity-space-hazards-warn-detail', 'Warning Score: 0.00');
  warningDetailEl.setAttribute('data-hazard-field', 'warning-detail');
  activeZoneBox.appendChild(activeZoneSummary);
  activeZoneBox.appendChild(exitEtaEl);
  activeZoneBox.appendChild(warningDetailEl);

  const zoneActions = makeEl(doc, 'div', 'parity-space-hazards-actions');
  const leaveBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', 'Leave Zone');
  leaveBtn.type = 'button';
  leaveBtn.setAttribute('data-hazard-action', 'leave');
  const pulseBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', 'Trigger Pulse');
  pulseBtn.type = 'button';
  pulseBtn.setAttribute('data-hazard-action', 'pulse');
  const tickBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', 'Tick +1s');
  tickBtn.type = 'button';
  tickBtn.setAttribute('data-hazard-action', 'tick');
  const resetBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', 'Reset');
  resetBtn.type = 'button';
  resetBtn.setAttribute('data-hazard-action', 'reset');
  zoneActions.appendChild(leaveBtn);
  zoneActions.appendChild(pulseBtn);
  zoneActions.appendChild(tickBtn);
  zoneActions.appendChild(resetBtn);
  activeZoneBox.appendChild(zoneActions);
  zonesPanel.appendChild(activeZoneBox);

  const zoneListEl = makeEl(doc, 'div', 'parity-space-hazards-zone-list');
  zoneListEl.setAttribute('data-hazard-field', 'zone-list');
  zonesPanel.appendChild(zoneListEl);

  const registerBox = makeEl(doc, 'div', 'parity-space-hazards-register');
  registerBox.appendChild(makeEl(doc, 'h3', 'parity-space-hazards-subhead', 'Register Zone'));
  const regIdInput = makeEl(doc, 'input', 'parity-space-hazards-input');
  regIdInput.type = 'text';
  regIdInput.setAttribute('data-hazard-control', 'reg-id');
  regIdInput.setAttribute('placeholder', 'zone_id');
  const regLabelInput = makeEl(doc, 'input', 'parity-space-hazards-input');
  regLabelInput.type = 'text';
  regLabelInput.setAttribute('data-hazard-control', 'reg-label');
  regLabelInput.setAttribute('placeholder', 'Zone Name');
  const regTypeSelect = makeEl(doc, 'select', 'parity-space-hazards-select');
  regTypeSelect.setAttribute('data-hazard-control', 'reg-type');
  for (const typeKey of HAZARD_TYPE_OPTIONS) {
    const opt = makeEl(doc, 'option', '', typeKey);
    opt.value = typeKey;
    regTypeSelect.appendChild(opt);
  }
  const regSeveritySelect = makeEl(doc, 'select', 'parity-space-hazards-select');
  regSeveritySelect.setAttribute('data-hazard-control', 'reg-severity');
  for (const sevKey of SEVERITY_OPTIONS) {
    const opt = makeEl(doc, 'option', '', sevKey);
    opt.value = sevKey;
    regSeveritySelect.appendChild(opt);
  }
  const regBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', 'Add Zone');
  regBtn.type = 'button';
  regBtn.setAttribute('data-hazard-action', 'register');
  registerBox.appendChild(regIdInput);
  registerBox.appendChild(regLabelInput);
  registerBox.appendChild(regTypeSelect);
  registerBox.appendChild(regSeveritySelect);
  registerBox.appendChild(regBtn);
  zonesPanel.appendChild(registerBox);

  // --- Tab 2: Ship Systems ---
  const systemsPanel = makeEl(doc, 'div', 'parity-space-hazards-view');
  systemsPanel.setAttribute('role', 'tabpanel');
  systemsPanel.setAttribute('data-hazard-panel', 'systems');
  tabPanels.set('systems', systemsPanel);

  const hullStat = makeEl(doc, 'div', 'parity-space-hazards-stat', 'Hull: 0 / 0');
  hullStat.setAttribute('data-hazard-field', 'hull-stat');
  const shieldStat = makeEl(doc, 'div', 'parity-space-hazards-stat', 'Shields: Fore 0 / 0 | Aft 0 / 0');
  shieldStat.setAttribute('data-hazard-field', 'shield-stat');
  const capStat = makeEl(doc, 'div', 'parity-space-hazards-stat', 'Capacitor: 0 / 0');
  capStat.setAttribute('data-hazard-field', 'cap-stat');
  const sensorStat = makeEl(doc, 'div', 'parity-space-hazards-stat', 'Sensors: 0 / 0');
  sensorStat.setAttribute('data-hazard-field', 'sensor-stat');
  const speedStat = makeEl(doc, 'div', 'parity-space-hazards-stat', 'Speed: 0 (eff 0)');
  speedStat.setAttribute('data-hazard-field', 'speed-stat');
  systemsPanel.appendChild(hullStat);
  systemsPanel.appendChild(shieldStat);
  systemsPanel.appendChild(capStat);
  systemsPanel.appendChild(sensorStat);
  systemsPanel.appendChild(speedStat);

  const speedRow = makeEl(doc, 'div', 'parity-space-hazards-row');
  const speedInput = makeEl(doc, 'input', 'parity-space-hazards-input');
  speedInput.type = 'text';
  speedInput.setAttribute('data-hazard-control', 'speed-input');
  speedInput.value = '80';
  const speedBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', 'Set Speed');
  speedBtn.type = 'button';
  speedBtn.setAttribute('data-hazard-action', 'set-speed');
  speedRow.appendChild(speedInput);
  speedRow.appendChild(speedBtn);
  systemsPanel.appendChild(speedRow);

  const shieldRow = makeEl(doc, 'div', 'parity-space-hazards-row');
  const shieldAllocInput = makeEl(doc, 'input', 'parity-space-hazards-input');
  shieldAllocInput.type = 'text';
  shieldAllocInput.setAttribute('data-hazard-control', 'shield-alloc-input');
  shieldAllocInput.value = '50';
  const shieldAllocBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', 'Set Fore %');
  shieldAllocBtn.type = 'button';
  shieldAllocBtn.setAttribute('data-hazard-action', 'set-shield-alloc');
  shieldRow.appendChild(shieldAllocInput);
  shieldRow.appendChild(shieldAllocBtn);
  systemsPanel.appendChild(shieldRow);

  const cmContainer = makeEl(doc, 'div', 'parity-space-hazards-cm');
  const cmButtons = new Map();
  for (const def of COUNTERMEASURE_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-space-hazards-btn', `${def.label}: OFF`);
    btn.type = 'button';
    btn.setAttribute('data-hazard-cm', def.key);
    btn.setAttribute('aria-pressed', 'false');
    on(btn, 'click', () => {
      if (destroyed || typeof runtime.setCountermeasure !== 'function') return;
      const current = Boolean(lastSnapshot?.ship?.countermeasures?.[def.key]);
      const res = runtime.setCountermeasure(def.key, !current);
      if (res?.ok) {
        setFeedback(`${def.label} ${!current ? 'enabled' : 'disabled'}.`, 'ok');
      } else {
        setFeedback(`Failed to toggle ${def.label}.`, 'error');
      }
      render(res?.snapshot ?? runtime.getSnapshot());
    });
    cmContainer.appendChild(btn);
    cmButtons.set(def.key, btn);
  }
  systemsPanel.appendChild(cmContainer);

  // --- Tab 3: Exposure Log ---
  const logPanel = makeEl(doc, 'div', 'parity-space-hazards-view');
  logPanel.setAttribute('role', 'tabpanel');
  logPanel.setAttribute('data-hazard-panel', 'log');
  tabPanels.set('log', logPanel);

  const totalsEl = makeEl(doc, 'div', 'parity-space-hazards-totals', 'Totals: SHD 0 | HULL 0 | CAP 0 | SNS 0');
  totalsEl.setAttribute('data-hazard-field', 'totals');
  const logListEl = makeEl(doc, 'ul', 'parity-space-hazards-log');
  logListEl.setAttribute('data-hazard-field', 'log-list');
  logPanel.appendChild(totalsEl);
  logPanel.appendChild(logListEl);

  el.appendChild(zonesPanel);
  el.appendChild(systemsPanel);
  el.appendChild(logPanel);

  // --- Wire static button actions ---
  on(leaveBtn, 'click', () => {
    if (destroyed || typeof runtime.leaveZone !== 'function') return;
    const res = runtime.leaveZone();
    setFeedback(res?.ok ? 'Exited hazard zone.' : 'Not inside a hazard zone.', res?.ok ? 'ok' : 'info');
    render(res?.snapshot ?? runtime.getSnapshot());
  });

  on(pulseBtn, 'click', () => {
    if (destroyed || typeof runtime.triggerHazardPulse !== 'function') return;
    const res = runtime.triggerHazardPulse(1);
    setFeedback(
      res?.ok ? `Hazard pulse triggered (HULL -${formatNum(res.hullLoss, 1)}).` : 'Enter a zone before pulsing.',
      res?.ok ? 'warn' : 'info',
    );
    render(res?.snapshot ?? runtime.getSnapshot());
  });

  on(tickBtn, 'click', () => {
    if (destroyed || typeof runtime.tick !== 'function') return;
    const baseMs = typeof lastSnapshot?.nowMs === 'number' && Number.isFinite(lastSnapshot.nowMs)
      ? lastSnapshot.nowMs
      : 0;
    const nextSnap = runtime.tick(baseMs + 1000);
    setFeedback(`Advanced +1.0s (t=${formatNum(nextSnap?.nowMs, 0)}ms).`, 'info');
    render(nextSnap);
  });

  on(resetBtn, 'click', () => {
    if (destroyed || typeof runtime.reset !== 'function') return;
    const nextSnap = runtime.reset();
    setFeedback('Hazard simulation reset.', 'ok');
    render(nextSnap);
  });

  on(regBtn, 'click', () => {
    if (destroyed || typeof runtime.registerZone !== 'function') return;
    const id = String(regIdInput.value ?? '').trim();
    const label = String(regLabelInput.value ?? '').trim();
    const type = String(regTypeSelect.value || 'ion_nebula');
    const severity = String(regSeveritySelect.value || 'moderate');
    const res = runtime.registerZone({ id, label, type, severity, radius: 1200 });
    setFeedback(
      res?.ok ? `Registered zone ${id}.` : `Zone rejected (${res?.reason ?? 'invalid'}).`,
      res?.ok ? 'ok' : 'error',
    );
    render(res?.snapshot ?? runtime.getSnapshot());
  });

  on(speedBtn, 'click', () => {
    if (destroyed || typeof runtime.setShipSpeed !== 'function') return;
    const speed = parseFiniteInput(speedInput.value, NaN);
    const res = runtime.setShipSpeed(speed);
    setFeedback(
      res?.ok ? `Ship speed set to ${formatNum(res.speed, 1)}.` : `Invalid speed (${res?.reason ?? 'error'}).`,
      res?.ok ? 'ok' : 'error',
    );
    render(res?.snapshot ?? runtime.getSnapshot());
  });

  on(shieldAllocBtn, 'click', () => {
    if (destroyed || typeof runtime.setShields !== 'function') return;
    const alloc = parseFiniteInput(shieldAllocInput.value, NaN);
    const res = runtime.setShields({ allocationFrontPct: alloc });
    setFeedback(
      res?.ok ? `Shield fore allocation updated.` : `Invalid shield allocation.`,
      res?.ok ? 'ok' : 'error',
    );
    render(res?.snapshot ?? runtime.getSnapshot());
  });

  function renderZones(zones) {
    clearBucket(dynamicListeners);
    clearChildren(zoneListEl);
    const list = (Array.isArray(zones) ? zones : []).filter((z) => z && typeof z === 'object');
    for (const z of list) {
      const row = makeEl(doc, 'div', 'parity-space-hazards-zone-row');
      row.setAttribute('data-zone-id', String(z.id ?? ''));
      row.setAttribute('data-zone-active', z.active ? 'true' : 'false');
      const info = makeEl(
        doc,
        'span',
        'parity-space-hazards-zone-info',
        `${z.label ?? z.id} [${z.type ?? 'unknown'} | ${z.severity ?? 'moderate'}] — ${z.sector ?? 'space'}`,
      );
      const enterBtn = makeEl(doc, 'button', 'parity-space-hazards-btn', z.active ? 'Active' : 'Enter');
      enterBtn.type = 'button';
      enterBtn.disabled = Boolean(z.active);
      enterBtn.setAttribute('data-hazard-enter', String(z.id ?? ''));
      on(
        enterBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.enterZone !== 'function') return;
          const res = runtime.enterZone(z.id);
          setFeedback(
            res?.ok ? `Entered ${z.label ?? z.id}.` : `Cannot enter zone (${res?.reason ?? 'error'}).`,
            res?.ok ? 'warn' : 'error',
          );
          render(res?.snapshot ?? runtime.getSnapshot());
        },
        dynamicListeners,
      );
      row.appendChild(info);
      row.appendChild(enterBtn);
      zoneListEl.appendChild(row);
    }
  }

  function renderLog(entries) {
    clearChildren(logListEl);
    const list = (Array.isArray(entries) ? entries : []).filter((e) => e && typeof e === 'object');
    if (list.length === 0) {
      logListEl.appendChild(makeEl(doc, 'li', 'parity-space-hazards-log-empty', 'No exposure events recorded.'));
      return;
    }
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const entry = list[i];
      const item = makeEl(
        doc,
        'li',
        'parity-space-hazards-log-item',
        `[${formatNum(entry.atMs, 0)}ms] ${entry.kind ?? 'info'}${entry.zoneId ? ` (${entry.zoneId})` : ''}: ${entry.message ?? ''}`,
      );
      logListEl.appendChild(item);
    }
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const warn = snapshot.warning && typeof snapshot.warning === 'object' && !Array.isArray(snapshot.warning) ? snapshot.warning : {};
    const level = String(warn.level ?? 'clear');
    warningBadge.textContent = level.toUpperCase();
    warningBadge.setAttribute('data-warning-level', level);

    const active = snapshot.activeZone && typeof snapshot.activeZone === 'object' && !Array.isArray(snapshot.activeZone)
      ? snapshot.activeZone
      : null;
    if (active) {
      activeZoneSummary.textContent = `Active: ${active.label ?? active.id} (${active.type ?? 'hazard'}, ${active.severity ?? 'moderate'}) in ${active.sector ?? 'space'}`;
      exitEtaEl.textContent = `Exit ETA: ${formatEta(active.safeExitEtaSec)} (${formatNum(active.distanceToExit, 1)}m remaining)`;
    } else {
      activeZoneSummary.textContent = 'Clear space — no active hazard.';
      exitEtaEl.textContent = 'Exit ETA: 0.0s';
    }
    warningDetailEl.textContent = `Warning Score: ${formatNum(warn.score, 2)} (${warn.active ? 'ACTIVE' : 'CLEAR'})`;

    const ship = snapshot.ship && typeof snapshot.ship === 'object' && !Array.isArray(snapshot.ship) ? snapshot.ship : {};
    hullStat.textContent = `Hull: ${formatNum(ship.hull, 1)} / ${formatNum(ship.hullMax, 1)}`;
    shieldStat.textContent = `Shields: Fore ${formatNum(ship.shieldFront, 1)} / ${formatNum(ship.shieldFrontMax, 1)} | Aft ${formatNum(ship.shieldBack, 1)} / ${formatNum(ship.shieldBackMax, 1)}`;
    capStat.textContent = `Capacitor: ${formatNum(ship.capacitor, 1)} / ${formatNum(ship.capacitorMax, 1)}`;
    sensorStat.textContent = `Sensors: ${formatNum(ship.sensors, 1)} / ${formatNum(ship.sensorsMax, 1)}`;
    speedStat.textContent = `Speed: ${formatNum(ship.speed, 1)} (eff ${formatNum(ship.effectiveSpeed, 1)})`;

    for (const def of COUNTERMEASURE_DEFS) {
      const btn = cmButtons.get(def.key);
      if (!btn) continue;
      const onState = Boolean(ship.countermeasures?.[def.key]);
      btn.textContent = `${def.label}: ${onState ? 'ON' : 'OFF'}`;
      btn.setAttribute('aria-pressed', onState ? 'true' : 'false');
    }

    const totals = snapshot.totals && typeof snapshot.totals === 'object' && !Array.isArray(snapshot.totals) ? snapshot.totals : {};
    totalsEl.textContent = `Totals: SHD ${formatNum(totals.shieldDamage, 1)} | HULL ${formatNum(totals.hullDamage, 1)} | CAP ${formatNum(totals.capacitorDrain, 1)} | SNS ${formatNum(totals.sensorDrain, 1)}`;

    renderZones(snapshot.zones);
    renderLog(snapshot.log);
  }

  selectTab(activeTab);
  container.appendChild(el);
  if (typeof runtime.getSnapshot === 'function') {
    render(runtime.getSnapshot());
  }
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => render(snap));
  }

  function update(snapshot) {
    if (destroyed) return;
    render(snapshot ?? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null));
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearBucket(dynamicListeners);
    clearBucket(staticListeners);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
