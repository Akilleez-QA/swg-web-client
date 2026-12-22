// Pure-DOM Space Stations, Repair Docks & Hyperspace Toll Network panel.
// Zero external dependencies; zero unsafe HTML sinks; strictly uses safe DOM APIs and textContent.

const TABS = Object.freeze([
  Object.freeze({ id: 'stations', label: 'Stations' }),
  Object.freeze({ id: 'repair', label: 'Repair Dock' }),
  Object.freeze({ id: 'landing', label: 'Landing' }),
]);

const PORT_SEP = '\u0000';

function clearChildren(node) {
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
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatNum(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.round(value));
}

function pctString(ratio) {
  const clamped = typeof ratio === 'number' && Number.isFinite(ratio)
    ? Math.max(0, Math.min(1, ratio))
    : 0;
  return `${Math.round(clamped * 100)}%`;
}

function encodePortValue(planet, starport) {
  return `${String(planet ?? '')}${PORT_SEP}${String(starport ?? '')}`;
}

function decodePortValue(value) {
  if (typeof value !== 'string') return null;
  const idx = value.indexOf(PORT_SEP);
  if (idx <= 0) return null;
  const planet = value.slice(0, idx);
  const starport = value.slice(idx + 1);
  if (!planet || !starport) return null;
  return { planet, starport };
}

/**
 * Mounts a pure-DOM tabbed panel for space station docking, repairs, refuel, and planetary landing.
 *
 * Returns frozen: { el, update(snapshot), destroy() }
 */
export function mountSpaceStationDockPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceStationDockPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const bindings = [];
  let stationRowBindings = [];
  let repairRowBindings = [];
  let destroyed = false;
  let activeTab = TABS[0].id;
  let latestSnapshot = null;

  function on(target, eventName, handler, bucket = bindings) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { target, eventName, handler } = bucket[i];
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    bucket.length = 0;
  }

  const el = makeEl(doc, 'section', 'parity-space-station-dock-panel');
  el.dataset = el.dataset ?? {};
  el.dataset.parityFeature = 'space-station-dock';
  el.setAttribute('data-parity-panel', 'space-station-dock');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-ssd-header');
  const titleEl = makeEl(doc, 'h2', 'parity-ssd-title', options.title ?? 'Space Stations & Repair Dock');
  const statusEl = makeEl(doc, 'div', 'parity-ssd-status', 'Status: In Space');
  const creditsEl = makeEl(doc, 'div', 'parity-ssd-credits', 'Credits: 0 cr');
  const factionEl = makeEl(doc, 'div', 'parity-ssd-faction', 'Faction: neutral');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  header.appendChild(creditsEl);
  header.appendChild(factionEl);
  el.appendChild(header);

  // --- Feedback banner ---
  const feedbackEl = makeEl(doc, 'div', 'parity-ssd-feedback', '');
  feedbackEl.setAttribute('role', 'status');
  feedbackEl.setAttribute('data-tone', 'info');
  el.appendChild(feedbackEl);

  function setFeedback(text, tone = 'info') {
    feedbackEl.textContent = String(text ?? '');
    feedbackEl.setAttribute('data-tone', tone);
  }

  // --- Tabs ---
  const tabBar = makeEl(doc, 'nav', 'parity-ssd-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'parity-ssd-tab', tab.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab', tab.id);
    btn.setAttribute('aria-selected', tab.id === activeTab ? 'true' : 'false');
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);

    on(btn, 'click', () => {
      if (destroyed) return;
      setActiveTab(tab.id);
    });
  }
  el.appendChild(tabBar);

  function setActiveTab(tabId) {
    activeTab = tabId;
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === tabId;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      const panel = tabPanels.get(id);
      if (panel) {
        panel.hidden = !selected;
        panel.setAttribute('data-active', selected ? 'true' : 'false');
      }
    }
  }

  // --- Tab 1: Stations ---
  const stationsPanel = makeEl(doc, 'div', 'parity-ssd-tabpanel');
  stationsPanel.setAttribute('role', 'tabpanel');
  stationsPanel.setAttribute('data-tabpanel', 'stations');
  tabPanels.set('stations', stationsPanel);

  const dockControls = makeEl(doc, 'div', 'parity-ssd-dock-controls');
  const posEl = makeEl(doc, 'span', 'parity-ssd-pos', 'Ship Pos: (0, 0, 0)');
  const cooldownEl = makeEl(doc, 'span', 'parity-ssd-cooldown', 'Dock Cooldown: Ready');
  const dockBtn = makeEl(doc, 'button', 'parity-ssd-btn parity-ssd-btn-dock', 'Dock');
  dockBtn.setAttribute('type', 'button');
  dockBtn.setAttribute('data-action', 'dock');
  const undockBtn = makeEl(doc, 'button', 'parity-ssd-btn parity-ssd-btn-undock', 'Undock');
  undockBtn.setAttribute('type', 'button');
  undockBtn.setAttribute('data-action', 'undock');
  dockControls.appendChild(posEl);
  dockControls.appendChild(cooldownEl);
  dockControls.appendChild(dockBtn);
  dockControls.appendChild(undockBtn);
  stationsPanel.appendChild(dockControls);

  const stationListEl = makeEl(doc, 'div', 'parity-ssd-station-list');
  stationsPanel.appendChild(stationListEl);
  el.appendChild(stationsPanel);

  // --- Tab 2: Repair Dock ---
  const repairPanel = makeEl(doc, 'div', 'parity-ssd-tabpanel');
  repairPanel.setAttribute('role', 'tabpanel');
  repairPanel.setAttribute('data-tabpanel', 'repair');
  repairPanel.hidden = true;
  tabPanels.set('repair', repairPanel);

  const repairSummaryEl = makeEl(doc, 'div', 'parity-ssd-repair-summary', 'Dock at a station to quote repairs.');
  const repairActions = makeEl(doc, 'div', 'parity-ssd-repair-actions');
  const repairAllBtn = makeEl(doc, 'button', 'parity-ssd-btn parity-ssd-btn-repair-all', 'Repair All');
  repairAllBtn.setAttribute('type', 'button');
  repairAllBtn.setAttribute('data-action', 'repair-all');
  const refuelBtn = makeEl(doc, 'button', 'parity-ssd-btn parity-ssd-btn-refuel', 'Refuel Booster & Cap');
  refuelBtn.setAttribute('type', 'button');
  refuelBtn.setAttribute('data-action', 'refuel');
  repairActions.appendChild(repairAllBtn);
  repairActions.appendChild(refuelBtn);

  const fuelRow = makeEl(doc, 'div', 'parity-ssd-fuel-row');
  const boosterEl = makeEl(doc, 'span', 'parity-ssd-booster', 'Booster: 0 / 0');
  const capacitorEl = makeEl(doc, 'span', 'parity-ssd-capacitor', 'Capacitor: 0 / 0');
  fuelRow.appendChild(boosterEl);
  fuelRow.appendChild(capacitorEl);

  const componentListEl = makeEl(doc, 'div', 'parity-ssd-component-list');
  repairPanel.appendChild(repairSummaryEl);
  repairPanel.appendChild(repairActions);
  repairPanel.appendChild(fuelRow);
  repairPanel.appendChild(componentListEl);
  el.appendChild(repairPanel);

  // --- Tab 3: Landing ---
  const landingPanel = makeEl(doc, 'div', 'parity-ssd-tabpanel');
  landingPanel.setAttribute('role', 'tabpanel');
  landingPanel.setAttribute('data-tabpanel', 'landing');
  landingPanel.hidden = true;
  tabPanels.set('landing', landingPanel);

  const landControls = makeEl(doc, 'div', 'parity-ssd-land-controls');
  const portSelect = makeEl(doc, 'select', 'parity-ssd-port-select');
  portSelect.setAttribute('aria-label', 'Landing Starport');
  portSelect.setAttribute('data-control', 'landing-port');
  const landBtn = makeEl(doc, 'button', 'parity-ssd-btn parity-ssd-btn-land', 'Land');
  landBtn.setAttribute('type', 'button');
  landBtn.setAttribute('data-action', 'land');
  landControls.appendChild(portSelect);
  landControls.appendChild(landBtn);

  const landCooldownEl = makeEl(doc, 'div', 'parity-ssd-land-cooldown', 'Landing Clearance: Ready');
  const lastLandingEl = makeEl(doc, 'div', 'parity-ssd-last-landing', 'Last Landing: None');
  landingPanel.appendChild(landControls);
  landingPanel.appendChild(landCooldownEl);
  landingPanel.appendChild(lastLandingEl);
  el.appendChild(landingPanel);

  // --- Action Handlers ---
  function handleResult(res, okMessage) {
    if (!res || typeof res !== 'object') return;
    if (res.ok) {
      setFeedback(okMessage, 'ok');
    } else {
      setFeedback(res.error ?? res.code ?? 'Action rejected.', 'error');
    }
    if (runtime && typeof runtime.getSnapshot === 'function') {
      render(runtime.getSnapshot());
    }
  }

  on(dockBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.requestDocking !== 'function') return;
    const res = runtime.requestDocking();
    handleResult(res, `Docked at ${res?.stationId ?? 'station'} (toll: ${formatNum(res?.tollPaid)} cr).`);
  });

  on(undockBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.undock !== 'function') return;
    const res = runtime.undock();
    handleResult(res, `Undocked from ${res?.stationId ?? 'station'}.`);
  });

  on(repairAllBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.commitRepair !== 'function') return;
    const res = runtime.commitRepair('all');
    const msg = res?.alreadyFull
      ? 'Ship is already fully repaired and refueled.'
      : `Repaired & refueled all systems (${formatNum(res?.creditsCharged)} cr).`;
    handleResult(res, msg);
  });

  on(refuelBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.commitRepair !== 'function') return;
    const res = runtime.commitRepair('refuel');
    const msg = res?.alreadyFull
      ? 'Booster and capacitor are already full.'
      : `Refueled booster & capacitor (${formatNum(res?.creditsCharged)} cr).`;
    handleResult(res, msg);
  });

  on(landBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.requestLand !== 'function') return;
    const decoded = decodePortValue(portSelect.value);
    if (!decoded) {
      setFeedback('Select a valid planet and starport to land.', 'error');
      return;
    }
    const res = runtime.requestLand(decoded.planet, decoded.starport);
    handleResult(res, `Landed at ${res?.label ?? decoded.starport} (fee: ${formatNum(res?.feePaid)} cr).`);
  });

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnapshot = snapshot;

    const docked = Boolean(snapshot.docked);
    statusEl.textContent = docked
      ? `Status: Docked at ${snapshot.dockedStationId ?? 'station'}`
      : 'Status: In Space';
    creditsEl.textContent = `Credits: ${formatNum(snapshot.credits)} cr`;
    factionEl.textContent = `Faction: ${String(snapshot.playerFaction ?? 'neutral')}`;

    const pos = snapshot.shipPos ?? { x: 0, y: 0, z: 0 };
    posEl.textContent = `Ship Pos: (${formatNum(pos.x)}, ${formatNum(pos.y)}, ${formatNum(pos.z)})`;

    const dockCd = typeof snapshot.dockCooldownRemainingMs === 'number' ? snapshot.dockCooldownRemainingMs : 0;
    cooldownEl.textContent = dockCd > 0
      ? `Dock Cooldown: ${formatNum(dockCd)} ms`
      : 'Dock Cooldown: Ready';

    dockBtn.disabled = docked || dockCd > 0;
    undockBtn.disabled = !docked;

    // Render Stations list
    clearBucket(stationRowBindings);
    clearChildren(stationListEl);
    const stations = Array.isArray(snapshot.stations) ? snapshot.stations : [];
    for (let i = 0; i < stations.length; i += 1) {
      const st = stations[i];
      if (!st || typeof st !== 'object') continue;
      const row = makeEl(doc, 'div', 'parity-ssd-station-row');
      row.setAttribute('data-station-id', String(st.id ?? ''));
      row.setAttribute('data-selected', st.id === snapshot.selectedStationId ? 'true' : 'false');
      row.setAttribute('data-hostile', st.hostile ? 'true' : 'false');
      row.setAttribute('data-in-range', st.inRange ? 'true' : 'false');

      const nameEl = makeEl(doc, 'span', 'parity-ssd-station-name', st.name ?? st.id ?? 'Station');
      const metaEl = makeEl(
        doc,
        'span',
        'parity-ssd-station-meta',
        `${String(st.zone ?? '')} | ${String(st.faction ?? 'neutral')} | ${formatNum(st.distance)}/${formatNum(st.dockingRange)}m | Toll ${formatNum(st.tollCredits)} cr${st.hostile ? ' | HOSTILE' : ''}`,
      );
      const selectBtn = makeEl(
        doc,
        'button',
        'parity-ssd-btn parity-ssd-btn-select',
        st.id === snapshot.selectedStationId ? 'Selected' : 'Select',
      );
      selectBtn.setAttribute('type', 'button');
      selectBtn.setAttribute('data-select-station', String(st.id ?? ''));
      selectBtn.disabled = st.id === snapshot.selectedStationId;

      on(
        selectBtn,
        'click',
        () => {
          if (destroyed || !runtime || typeof runtime.selectStation !== 'function') return;
          const res = runtime.selectStation(st.id);
          handleResult(res, `Selected ${st.name ?? st.id}.`);
        },
        stationRowBindings,
      );

      row.appendChild(nameEl);
      row.appendChild(metaEl);
      row.appendChild(selectBtn);
      stationListEl.appendChild(row);
    }

    // Render Repair Dock
    const booster = snapshot.booster ?? { current: 0, max: 0 };
    const capacitor = snapshot.capacitor ?? { current: 0, max: 0 };
    boosterEl.textContent = `Booster: ${formatNum(booster.current)} / ${formatNum(booster.max)}`;
    capacitorEl.textContent = `Capacitor: ${formatNum(capacitor.current)} / ${formatNum(capacitor.max)}`;

    if (docked && runtime && typeof runtime.quoteRepair === 'function') {
      const q = runtime.quoteRepair('all');
      if (q && q.ok) {
        repairSummaryEl.textContent = `Repair All Quote: ${formatNum(q.totalCost)} cr (Repairs: ${formatNum(q.repairCost)} cr, Refuel: ${formatNum(q.refuelCost)} cr)`;
      } else {
        repairSummaryEl.textContent = q?.error ?? 'Repair quote unavailable.';
      }
    } else if (docked) {
      repairSummaryEl.textContent = 'Docked — ready for repair and refuel.';
    } else {
      repairSummaryEl.textContent = 'Dock at a station to quote repairs.';
    }

    repairAllBtn.disabled = !docked;
    refuelBtn.disabled = !docked;

    clearBucket(repairRowBindings);
    clearChildren(componentListEl);
    const components = Array.isArray(snapshot.components) ? snapshot.components : [];
    for (let i = 0; i < components.length; i += 1) {
      const comp = components[i];
      if (!comp || typeof comp !== 'object') continue;
      const row = makeEl(doc, 'div', 'parity-ssd-component-row');
      row.setAttribute('data-slot', String(comp.slot ?? ''));
      row.setAttribute('data-destroyed', comp.destroyed ? 'true' : 'false');

      const labelEl = makeEl(
        doc,
        'span',
        'parity-ssd-comp-label',
        `${String(comp.label ?? comp.slot)}${comp.destroyed ? ' [DESTROYED]' : ''}`,
      );
      const hpEl = makeEl(
        doc,
        'span',
        'parity-ssd-comp-hp',
        `${formatNum(comp.hp)} / ${formatNum(comp.maxHp)} (${pctString(comp.ratio)})`,
      );
      const repairBtn = makeEl(doc, 'button', 'parity-ssd-btn parity-ssd-btn-repair-slot', 'Repair');
      repairBtn.setAttribute('type', 'button');
      repairBtn.setAttribute('data-repair-slot', String(comp.slot ?? ''));
      repairBtn.disabled = !docked || (comp.missingHp ?? 0) <= 0;

      on(
        repairBtn,
        'click',
        () => {
          if (destroyed || !runtime || typeof runtime.commitRepair !== 'function') return;
          const res = runtime.commitRepair(comp.slot);
          handleResult(res, `Repaired ${comp.label ?? comp.slot} (${formatNum(res?.creditsCharged)} cr).`);
        },
        repairRowBindings,
      );

      row.appendChild(labelEl);
      row.appendChild(hpEl);
      row.appendChild(repairBtn);
      componentListEl.appendChild(row);
    }

    // Render Landing ports
    const landCd = typeof snapshot.landCooldownRemainingMs === 'number' ? snapshot.landCooldownRemainingMs : 0;
    landCooldownEl.textContent = landCd > 0
      ? `Landing Clearance: ${formatNum(landCd)} ms`
      : 'Landing Clearance: Ready';

    const prevValue = portSelect.value;
    clearChildren(portSelect);
    const ports = Array.isArray(snapshot.availablePorts) ? snapshot.availablePorts : [];
    let foundPrev = false;
    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      if (!p || typeof p !== 'object') continue;
      const val = encodePortValue(p.planet, p.starport);
      const opt = makeEl(
        doc,
        'option',
        '',
        `${String(p.label ?? p.starport)} (${String(p.planet)}) — ${formatNum(p.feeCredits)} cr`,
      );
      opt.setAttribute('value', val);
      opt.value = val;
      if (val === prevValue) {
        opt.selected = true;
        foundPrev = true;
      }
      portSelect.appendChild(opt);
    }
    if (foundPrev) {
      portSelect.value = prevValue;
    } else if (ports.length > 0 && ports[0]) {
      portSelect.value = encodePortValue(ports[0].planet, ports[0].starport);
    } else {
      portSelect.value = '';
    }
    landBtn.disabled = !docked || ports.length === 0 || landCd > 0;

    if (snapshot.lastLanding && typeof snapshot.lastLanding === 'object') {
      const ll = snapshot.lastLanding;
      lastLandingEl.textContent = `Last Landing: ${String(ll.label ?? ll.starport)} (${String(ll.planet)}) — Fee ${formatNum(ll.feePaid)} cr`;
    } else {
      lastLandingEl.textContent = 'Last Landing: None';
    }
  }

  let unsubscribe = null;
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => render(snap));
  }

  container.appendChild(el);
  if (runtime && typeof runtime.getSnapshot === 'function') {
    render(runtime.getSnapshot());
  }

  function update(snapshot) {
    if (destroyed) return;
    render(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearBucket(stationRowBindings);
    clearBucket(repairRowBindings);
    clearBucket(bindings);
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
    latestSnapshot = null;
  }

  // Keep reference clean via tab state
  setActiveTab(activeTab);
  void latestSnapshot;

  return Object.freeze({ el, update, destroy });
}
