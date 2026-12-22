// Pure-DOM POB Ship Interior, Turrets & Engineering Stations panel.
// Zero unsafe sinks, zero external dependencies, pure browser-safe ESM.
// Strictly uses createElement / textContent / setAttribute / addEventListener.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'stations', label: 'Stations' }),
  Object.freeze({ id: 'engineering', label: 'Engineering & Shields' }),
  Object.freeze({ id: 'droid', label: 'Droid Commands' }),
]);

const QUICK_SHUNTS = Object.freeze([
  Object.freeze({ id: 'eng_to_wpn', from: 'engines', to: 'weapons', amount: 10, label: 'Eng → Wpn +10' }),
  Object.freeze({ id: 'eng_to_shd', from: 'engines', to: 'shields', amount: 10, label: 'Eng → Shd +10' }),
  Object.freeze({ id: 'wpn_to_shd', from: 'weapons', to: 'shields', amount: 10, label: 'Wpn → Shd +10' }),
  Object.freeze({ id: 'shd_to_eng', from: 'shields', to: 'engines', amount: 10, label: 'Shd → Eng +10' }),
  Object.freeze({ id: 'wpn_to_cap', from: 'weapons', to: 'capacitor', amount: 10, label: 'Wpn → Cap +10' }),
  Object.freeze({ id: 'eng_to_bst', from: 'engines', to: 'booster', amount: 10, label: 'Eng → Bst +10' }),
]);

function clearChildren(node) {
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

function fmt(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
}

function fmtPct(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '0%';
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

function fmtCooldown(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'READY';
  return `${(ms / 1000).toFixed(1)}s`;
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountSpacePobInteriorPanel(container, runtime, opts = {}) {
  const doc = container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpacePobInteriorPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const staticListeners = [];
  const dynamicListeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'stations';
  let lastSnapshot = null;
  let unsubscribe = null;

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

  function setFeedback(text, okFlag = true) {
    feedbackEl.textContent = String(text ?? '');
    feedbackEl.setAttribute('data-ok', okFlag ? 'true' : 'false');
  }

  // --- Root element ---
  const el = makeEl(doc, 'section', 'parity-pob-interior-panel');
  if (el.dataset) el.dataset.parityFeature = 'space-pob-interior';
  el.setAttribute('data-parity-panel', 'space-pob-interior');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-pob-header');
  const titleEl = makeEl(doc, 'h2', 'parity-pob-title', options.title ?? 'POB Ship Interior & Stations');
  const shipMetaEl = makeEl(doc, 'div', 'parity-pob-meta', 'Ship: —');
  const statusEl = makeEl(doc, 'div', 'parity-pob-status', 'Crew: 0 / 0');
  header.appendChild(titleEl);
  header.appendChild(shipMetaEl);
  header.appendChild(statusEl);
  el.appendChild(header);

  // --- Feedback banner ---
  const feedbackEl = makeEl(doc, 'div', 'parity-pob-feedback', 'Ready');
  feedbackEl.setAttribute('role', 'status');
  feedbackEl.setAttribute('data-ok', 'true');
  el.appendChild(feedbackEl);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'parity-pob-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-pob-tab', def.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab', def.id);
    btn.setAttribute('aria-selected', def.id === activeTab ? 'true' : 'false');
    on(btn, 'click', () => {
      activeTab = def.id;
      syncTabVisibility();
    });
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Stations ---
  const stationsPanel = makeEl(doc, 'div', 'parity-pob-tabpanel');
  stationsPanel.setAttribute('role', 'tabpanel');
  stationsPanel.setAttribute('data-tabpanel', 'stations');
  const stationsSummaryEl = makeEl(doc, 'div', 'parity-pob-summary', 'Stations: 0 / 0 occupied');
  const crewControls = makeEl(doc, 'div', 'parity-pob-crew-controls');
  const crewLabel = makeEl(doc, 'label', 'parity-pob-label', 'Crew ID');
  const crewInput = makeEl(doc, 'input', 'parity-pob-input');
  crewInput.type = 'text';
  crewInput.value = 'pilot_1';
  crewInput.setAttribute('data-control', 'crew-member-input');
  crewControls.appendChild(crewLabel);
  crewControls.appendChild(crewInput);
  const stationsListEl = makeEl(doc, 'div', 'parity-pob-stations-list');
  stationsPanel.appendChild(stationsSummaryEl);
  stationsPanel.appendChild(crewControls);
  stationsPanel.appendChild(stationsListEl);
  el.appendChild(stationsPanel);
  tabPanels.set('stations', stationsPanel);

  // --- Tab 2: Engineering & Shields ---
  const engPanel = makeEl(doc, 'div', 'parity-pob-tabpanel');
  engPanel.setAttribute('role', 'tabpanel');
  engPanel.setAttribute('data-tabpanel', 'engineering');

  const shieldCard = makeEl(doc, 'div', 'parity-pob-card');
  shieldCard.setAttribute('data-section', 'shields');
  const shieldHeading = makeEl(doc, 'h3', 'parity-pob-subtitle', 'Shield Balancing');
  const shieldReadout = makeEl(doc, 'div', 'parity-pob-shield-readout', 'Fore: 0 / 0 · Aft: 0 / 0');
  const shieldSliderLabel = makeEl(doc, 'label', 'parity-pob-label', 'Fore Balance (%)');
  const shieldSlider = makeEl(doc, 'input', 'parity-pob-slider');
  shieldSlider.type = 'range';
  shieldSlider.min = '0';
  shieldSlider.max = '100';
  shieldSlider.step = '1';
  shieldSlider.value = '50';
  shieldSlider.setAttribute('data-control', 'shield-balance');
  const shieldDeltaEl = makeEl(doc, 'div', 'parity-pob-conservation', 'Conservation Δ: 0');
  on(shieldSlider, 'input', () => {
    const pct = Number(shieldSlider.value);
    if (!Number.isFinite(pct) || typeof runtime?.setShieldBalance !== 'function') return;
    const res = runtime.setShieldBalance(pct);
    setFeedback(res?.ok ? `Shield balance set to ${Math.round(res.balanceFrontPct)}% fore.` : (res?.error ?? 'Invalid shield balance.'), Boolean(res?.ok));
    if (typeof runtime?.getSnapshot === 'function') update(runtime.getSnapshot());
  });
  on(shieldSlider, 'change', () => {
    const pct = Number(shieldSlider.value);
    if (!Number.isFinite(pct) || typeof runtime?.setShieldBalance !== 'function') return;
    const res = runtime.setShieldBalance(pct);
    setFeedback(res?.ok ? `Shield balance set to ${Math.round(res.balanceFrontPct)}% fore.` : (res?.error ?? 'Invalid shield balance.'), Boolean(res?.ok));
    if (typeof runtime?.getSnapshot === 'function') update(runtime.getSnapshot());
  });
  shieldCard.appendChild(shieldHeading);
  shieldCard.appendChild(shieldReadout);
  shieldCard.appendChild(shieldSliderLabel);
  shieldCard.appendChild(shieldSlider);
  shieldCard.appendChild(shieldDeltaEl);

  const powerCard = makeEl(doc, 'div', 'parity-pob-card');
  powerCard.setAttribute('data-section', 'power');
  const powerHeading = makeEl(doc, 'h3', 'parity-pob-subtitle', 'Power Routing');
  const powerMetaEl = makeEl(doc, 'div', 'parity-pob-conservation', 'Allocated: 0 / 0 · Δ: 0');
  const powerBarsEl = makeEl(doc, 'div', 'parity-pob-power-bars');
  const shuntRowEl = makeEl(doc, 'div', 'parity-pob-shunt-buttons');
  for (const shunt of QUICK_SHUNTS) {
    const btn = makeEl(doc, 'button', 'parity-pob-shunt-btn', shunt.label);
    btn.type = 'button';
    btn.setAttribute('data-control', `shunt-${shunt.id}`);
    btn.setAttribute('data-from', shunt.from);
    btn.setAttribute('data-to', shunt.to);
    on(btn, 'click', () => {
      if (typeof runtime?.routePower !== 'function') return;
      const res = runtime.routePower(shunt.from, shunt.to, shunt.amount);
      if (res?.ok) {
        setFeedback(`Shunted ${fmt(res.transferred)} from ${shunt.from} to ${shunt.to}.`, true);
      } else {
        setFeedback(res?.error ?? 'Unable to shunt power.', false);
      }
      if (typeof runtime?.getSnapshot === 'function') update(runtime.getSnapshot());
    });
    shuntRowEl.appendChild(btn);
  }
  powerCard.appendChild(powerHeading);
  powerCard.appendChild(powerMetaEl);
  powerCard.appendChild(powerBarsEl);
  powerCard.appendChild(shuntRowEl);

  const compCard = makeEl(doc, 'div', 'parity-pob-card');
  compCard.setAttribute('data-section', 'components');
  const compHeading = makeEl(doc, 'h3', 'parity-pob-subtitle', 'Component Health');
  const compListEl = makeEl(doc, 'div', 'parity-pob-components-list');
  compCard.appendChild(compHeading);
  compCard.appendChild(compListEl);

  engPanel.appendChild(shieldCard);
  engPanel.appendChild(powerCard);
  engPanel.appendChild(compCard);
  el.appendChild(engPanel);
  tabPanels.set('engineering', engPanel);

  // --- Tab 3: Droid Commands ---
  const droidPanel = makeEl(doc, 'div', 'parity-pob-tabpanel');
  droidPanel.setAttribute('role', 'tabpanel');
  droidPanel.setAttribute('data-tabpanel', 'droid');
  const droidBoostsEl = makeEl(doc, 'div', 'parity-pob-boosts', 'Active boosts: none');
  const droidListEl = makeEl(doc, 'div', 'parity-pob-droid-list');
  droidPanel.appendChild(droidBoostsEl);
  droidPanel.appendChild(droidListEl);
  el.appendChild(droidPanel);
  tabPanels.set('droid', droidPanel);

  function syncTabVisibility() {
    for (const def of TAB_DEFS) {
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      const selected = def.id === activeTab;
      if (btn) btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (panel) panel.hidden = !selected;
    }
  }

  function renderStations(snap) {
    const counts = safeObj(snap.stationCounts);
    stationsSummaryEl.textContent = `Stations: ${fmt(counts.occupied)} / ${fmt(counts.total)} occupied · ${fmt(counts.vacant)} vacant · ${fmt(counts.destroyed)} destroyed`;
    clearChildren(stationsListEl);

    const list = safeObjList(snap.stations);
    for (const st of list) {
      const row = makeEl(doc, 'div', 'parity-pob-station-row');
      row.setAttribute('data-station-id', String(st.id ?? ''));
      row.setAttribute('data-station-type', String(st.type ?? ''));
      row.setAttribute('data-station-status', String(st.status ?? ''));

      const info = makeEl(doc, 'div', 'parity-pob-station-info');
      const nameEl = makeEl(doc, 'span', 'parity-pob-station-label', st.label ?? '');
      const deckEl = makeEl(doc, 'span', 'parity-pob-station-deck', `Deck: ${st.deck ?? ''}`);
      const badgeEl = makeEl(doc, 'span', 'parity-pob-station-status', String(st.status ?? '').toUpperCase());
      const occEl = makeEl(doc, 'span', 'parity-pob-station-occupant', st.occupantId ? `Crew: ${st.occupantId}` : 'Crew: Unoccupied');
      info.appendChild(nameEl);
      info.appendChild(deckEl);
      info.appendChild(badgeEl);
      info.appendChild(occEl);

      const actions = makeEl(doc, 'div', 'parity-pob-station-actions');
      const assignBtn = makeEl(doc, 'button', 'parity-pob-btn-assign', 'Assign');
      assignBtn.type = 'button';
      assignBtn.setAttribute('data-control', `assign-${st.id ?? ''}`);
      assignBtn.disabled = st.status === 'destroyed' || st.status === 'offline';
      on(assignBtn, 'click', () => {
        if (typeof runtime?.assignCrew !== 'function') return;
        const memberId = String(crewInput.value ?? '').trim() || 'pilot_1';
        const res = runtime.assignCrew(st.id, memberId);
        setFeedback(
          res?.ok ? `${memberId} assigned to ${st.label ?? ''}.` : (res?.error ?? 'Unable to assign crew.'),
          Boolean(res?.ok),
        );
        if (typeof runtime?.getSnapshot === 'function') update(runtime.getSnapshot());
      }, dynamicListeners);

      const vacateBtn = makeEl(doc, 'button', 'parity-pob-btn-vacate', 'Vacate');
      vacateBtn.type = 'button';
      vacateBtn.setAttribute('data-control', `vacate-${st.id ?? ''}`);
      vacateBtn.disabled = !st.occupantId;
      on(vacateBtn, 'click', () => {
        if (typeof runtime?.vacateStation !== 'function') return;
        const res = runtime.vacateStation(st.id);
        setFeedback(
          res?.ok ? `${st.label ?? ''} vacated.` : (res?.error ?? 'Unable to vacate station.'),
          Boolean(res?.ok),
        );
        if (typeof runtime?.getSnapshot === 'function') update(runtime.getSnapshot());
      }, dynamicListeners);

      actions.appendChild(assignBtn);
      actions.appendChild(vacateBtn);
      row.appendChild(info);
      row.appendChild(actions);
      stationsListEl.appendChild(row);
    }
  }

  function renderEngineering(snap) {
    const sh = safeObj(snap.shields);
    shieldReadout.textContent = `Fore: ${fmt(sh.front)} / ${fmt(sh.frontMax)} (${fmt(sh.actualFrontPct)}%) · Aft: ${fmt(sh.back)} / ${fmt(sh.backMax)}`;
    shieldSlider.value = String(Math.round(Number.isFinite(sh.balanceFrontPct) ? sh.balanceFrontPct : 50));
    shieldDeltaEl.textContent = `Total: ${fmt(sh.total)} / ${fmt(sh.totalMax)} · Conservation Δ: ${fmt(sh.conservationDelta, 3)}`;

    const pw = safeObj(snap.power);
    const total = Number.isFinite(pw.total) && pw.total > 0 ? pw.total : 100;
    powerMetaEl.textContent = `Allocated: ${fmt(pw.allocated, 1)} / ${fmt(pw.total, 1)} · Δ: ${fmt(pw.conservationDelta, 3)}`;
    clearChildren(powerBarsEl);
    const systems = safeObj(pw.systems);
    for (const sysName of Object.keys(systems)) {
      const val = systems[sysName];
      const barRow = makeEl(doc, 'div', 'parity-pob-power-row');
      barRow.setAttribute('data-power-system', sysName);
      const lbl = makeEl(doc, 'span', 'parity-pob-power-label', sysName);
      const num = makeEl(doc, 'span', 'parity-pob-power-value', fmt(val, 1));
      const track = makeEl(doc, 'div', 'parity-pob-bar-track');
      const fill = makeEl(doc, 'div', 'parity-pob-bar-fill');
      const pct = fmtPct(val / total);
      if (fill.style) fill.style.width = pct;
      barRow.setAttribute('data-bar-pct', pct);
      track.appendChild(fill);
      barRow.appendChild(lbl);
      barRow.appendChild(num);
      barRow.appendChild(track);
      powerBarsEl.appendChild(barRow);
    }

    clearChildren(compListEl);
    const comps = safeObjList(snap.components);
    for (const comp of comps) {
      const row = makeEl(doc, 'div', 'parity-pob-comp-row');
      row.setAttribute('data-component-slot', String(comp.slotKey ?? ''));
      row.setAttribute('data-health-state', String(comp.healthState ?? ''));
      const label = makeEl(doc, 'span', 'parity-pob-comp-label', comp.label ?? '');
      const state = makeEl(doc, 'span', 'parity-pob-comp-state', String(comp.healthState ?? '').toUpperCase());
      const hp = makeEl(doc, 'span', 'parity-pob-comp-hp', `HP ${fmt(comp.hpCurrent)} / ${fmt(comp.hpMax)}`);
      row.appendChild(label);
      row.appendChild(state);
      row.appendChild(hp);
      compListEl.appendChild(row);
    }
  }

  function renderDroid(snap) {
    const droid = safeObj(snap.droid);
    const boosts = safeObjList(droid.activeBoosts);
    if (boosts.length === 0) {
      droidBoostsEl.textContent = 'Active boosts: none';
    } else {
      const summary = boosts.map((b) => `${b.label ?? ''} (${fmtCooldown(b.remainingMs)})`).join(', ');
      droidBoostsEl.textContent = `Active boosts: ${summary}`;
    }

    clearChildren(droidListEl);
    const commands = safeObjList(droid.commands);
    for (const cmd of commands) {
      const row = makeEl(doc, 'div', 'parity-pob-droid-row');
      row.setAttribute('data-droid-cmd', String(cmd.id ?? ''));
      row.setAttribute('data-ready', cmd.ready ? 'true' : 'false');

      const info = makeEl(doc, 'div', 'parity-pob-droid-info');
      const name = makeEl(doc, 'span', 'parity-pob-droid-label', cmd.label ?? '');
      const cd = makeEl(doc, 'span', 'parity-pob-droid-cooldown', cmd.ready ? 'READY' : fmtCooldown(cmd.remainingMs));
      const runs = makeEl(doc, 'span', 'parity-pob-droid-runs', `Runs: ${fmt(cmd.runCount)}`);
      const desc = makeEl(doc, 'div', 'parity-pob-droid-desc', cmd.description ?? '');
      info.appendChild(name);
      info.appendChild(cd);
      info.appendChild(runs);
      info.appendChild(desc);

      const btn = makeEl(doc, 'button', 'parity-pob-droid-btn', cmd.ready ? 'Execute' : 'Cooling');
      btn.type = 'button';
      btn.setAttribute('data-control', `droid-${cmd.id ?? ''}`);
      btn.disabled = !cmd.ready;
      on(btn, 'click', () => {
        if (typeof runtime?.runDroidCommand !== 'function') return;
        const res = runtime.runDroidCommand(cmd.id);
        setFeedback(
          res?.ok ? `${cmd.label ?? ''} executed.` : (res?.error ?? 'Command unavailable.'),
          Boolean(res?.ok),
        );
        if (typeof runtime?.getSnapshot === 'function') update(runtime.getSnapshot());
      }, dynamicListeners);

      row.appendChild(info);
      row.appendChild(btn);
      droidListEl.appendChild(row);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;
    clearBucket(dynamicListeners);

    const ship = safeObj(snapshot.ship);
    const flags = [];
    if (ship.destroyed) flags.push('DESTROYED');
    if (ship.inHyperspace) flags.push('HYPERSPACE');
    const flagText = flags.length > 0 ? ` [${flags.join(' · ')}]` : '';
    shipMetaEl.textContent = `${ship.name ?? 'Ship'} (${ship.id ?? '—'}) · Hull ${fmt(ship.chassisHpCurrent)} / ${fmt(ship.chassisHpMax)}${flagText}`;

    const counts = safeObj(snapshot.stationCounts);
    statusEl.textContent = `Crew: ${fmt(counts.occupied)} / ${fmt(counts.total)}`;

    renderStations(snapshot);
    renderEngineering(snapshot);
    renderDroid(snapshot);
    syncTabVisibility();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearBucket(dynamicListeners);
    clearBucket(staticListeners);
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
    lastSnapshot = null;
  }

  syncTabVisibility();
  container.appendChild(el);

  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
