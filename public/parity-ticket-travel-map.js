// Pure-DOM Shuttleport, Starport Ticket Purchase & Hyperspace Travel Map panel.
// Zero external dependencies; zero unsafe HTML sinks; strictly uses safe DOM APIs and textContent.

const TABS = Object.freeze([
  Object.freeze({ id: 'shuttle-starport', label: 'Shuttle/Starport' }),
  Object.freeze({ id: 'route-summary', label: 'Route Summary' }),
  Object.freeze({ id: 'hyperspace-map', label: 'Hyperspace Map' }),
]);

const POINT_VALUE_SEP = '\u0000';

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

function setData(node, key, value) {
  if (!node) return;
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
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

function encodePointValue(planet, name) {
  return `${String(planet ?? '')}${POINT_VALUE_SEP}${String(name ?? '')}`;
}

function decodePointValue(value) {
  if (typeof value !== 'string') return null;
  const idx = value.indexOf(POINT_VALUE_SEP);
  if (idx <= 0) return null;
  const planet = value.slice(0, idx);
  const name = value.slice(idx + 1);
  if (!planet || !name) return null;
  return { planet, name };
}

function syncSelectOptions(doc, selectEl, items, selectedValue, placeholderLabel) {
  clearChildren(selectEl);
  const placeholder = makeEl(doc, 'option', '', placeholderLabel);
  placeholder.setAttribute('value', '');
  placeholder.value = '';
  selectEl.appendChild(placeholder);

  let found = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const opt = makeEl(doc, 'option', '', item.label);
    opt.setAttribute('value', item.value);
    opt.value = item.value;
    if (selectedValue && item.value === selectedValue) {
      opt.selected = true;
      found = true;
    }
    selectEl.appendChild(opt);
  }
  selectEl.value = found ? selectedValue : '';
}

export function mountTicketTravelMapPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountTicketTravelMapPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const bindings = [];
  let destroyed = false;
  let activeTab = TABS[0].id;
  let lastFeedback = '';
  let lastFeedbackTone = 'info';

  function on(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bindings.push({ target, eventName, handler });
  }

  function setFeedback(text, tone = 'info') {
    lastFeedback = String(text ?? '');
    lastFeedbackTone = tone;
    feedbackEl.textContent = lastFeedback;
    feedbackEl.setAttribute('data-tone', tone);
  }

  const el = makeEl(doc, 'section', 'parity-ticket-travel-map');
  setData(el, 'parityFeature', 'ticket-travel-map');
  el.setAttribute('data-parity-feature', 'ticket-travel-map');

  // --- Header ---
  const header = makeEl(doc, 'header', 'pttm-header');
  const titleEl = makeEl(doc, 'h2', 'pttm-title', options.title ?? 'Ticket Purchase & Hyperspace Map');
  const modeBadge = makeEl(doc, 'span', 'pttm-mode-badge', 'Mode: starport');
  setData(modeBadge, 'role', 'mode-badge');
  modeBadge.setAttribute('data-role', 'mode-badge');
  header.appendChild(titleEl);
  header.appendChild(modeBadge);
  el.appendChild(header);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'pttm-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    if (destroyed) return;
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const [id, btn] of tabButtons.entries()) {
      const active = id === tabId;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      setData(btn, 'active', active ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels.entries()) {
      const active = id === tabId;
      panel.hidden = !active;
      setData(panel, 'active', active ? 'true' : 'false');
      panel.setAttribute('data-active', active ? 'true' : 'false');
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pttm-tab-btn', tab.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab', tab.id);
    setData(btn, 'tab', tab.id);
    on(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Shuttle/Starport ---
  const shuttlePanel = makeEl(doc, 'div', 'pttm-panel pttm-panel-shuttle');
  shuttlePanel.setAttribute('role', 'tabpanel');
  shuttlePanel.setAttribute('data-panel', 'shuttle-starport');
  setData(shuttlePanel, 'panel', 'shuttle-starport');

  const terminalBanner = makeEl(doc, 'div', 'pttm-terminal-banner', 'Terminal: Offline');
  setData(terminalBanner, 'role', 'terminal-banner');
  shuttlePanel.appendChild(terminalBanner);

  const modeRow = makeEl(doc, 'div', 'pttm-row pttm-mode-row');
  const modeLabel = makeEl(doc, 'label', 'pttm-label', 'Travel Mode');
  const modeSelect = makeEl(doc, 'select', 'pttm-select pttm-mode-select');
  modeSelect.setAttribute('data-role', 'mode-select');
  setData(modeSelect, 'role', 'mode-select');
  for (const m of ['shuttleport', 'starport', 'hyperspace']) {
    const opt = makeEl(doc, 'option', '', m);
    opt.setAttribute('value', m);
    opt.value = m;
    modeSelect.appendChild(opt);
  }
  modeRow.appendChild(modeLabel);
  modeRow.appendChild(modeSelect);
  shuttlePanel.appendChild(modeRow);

  const originRow = makeEl(doc, 'div', 'pttm-row');
  const originLabel = makeEl(doc, 'label', 'pttm-label', 'Origin');
  const originSelect = makeEl(doc, 'select', 'pttm-select pttm-origin-select');
  originSelect.setAttribute('data-role', 'origin-select');
  setData(originSelect, 'role', 'origin-select');
  originRow.appendChild(originLabel);
  originRow.appendChild(originSelect);
  shuttlePanel.appendChild(originRow);

  const destRow = makeEl(doc, 'div', 'pttm-row');
  const destLabel = makeEl(doc, 'label', 'pttm-label', 'Destination');
  const destSelect = makeEl(doc, 'select', 'pttm-select pttm-destination-select');
  destSelect.setAttribute('data-role', 'destination-select');
  setData(destSelect, 'role', 'destination-select');
  destRow.appendChild(destLabel);
  destRow.appendChild(destSelect);
  shuttlePanel.appendChild(destRow);

  const roundTripRow = makeEl(doc, 'div', 'pttm-row pttm-roundtrip-row');
  const roundTripToggle = makeEl(doc, 'input', 'pttm-checkbox');
  roundTripToggle.setAttribute('type', 'checkbox');
  roundTripToggle.setAttribute('data-role', 'round-trip-toggle');
  roundTripToggle.type = 'checkbox';
  setData(roundTripToggle, 'role', 'round-trip-toggle');
  const roundTripLabel = makeEl(doc, 'label', 'pttm-label', 'Round-trip ticket');
  roundTripRow.appendChild(roundTripToggle);
  roundTripRow.appendChild(roundTripLabel);
  shuttlePanel.appendChild(roundTripRow);

  const creditsRow = makeEl(doc, 'div', 'pttm-row');
  const creditsLabel = makeEl(doc, 'label', 'pttm-label', 'Credits Available');
  const creditsInput = makeEl(doc, 'input', 'pttm-input pttm-credits-input');
  creditsInput.setAttribute('type', 'number');
  creditsInput.setAttribute('min', '0');
  creditsInput.setAttribute('data-role', 'credits-input');
  creditsInput.type = 'number';
  creditsInput.value = String(
    typeof options.credits === 'number' && Number.isFinite(options.credits) && options.credits >= 0
      ? Math.trunc(options.credits)
      : 0,
  );
  setData(creditsInput, 'role', 'credits-input');
  creditsRow.appendChild(creditsLabel);
  creditsRow.appendChild(creditsInput);
  shuttlePanel.appendChild(creditsRow);

  const fareReadout = makeEl(doc, 'div', 'pttm-fare-readout', 'Fare: —');
  fareReadout.setAttribute('data-role', 'fare-readout');
  setData(fareReadout, 'role', 'fare-readout');
  shuttlePanel.appendChild(fareReadout);

  const purchaseBtn = makeEl(doc, 'button', 'pttm-btn pttm-purchase-btn', 'Purchase Ticket');
  purchaseBtn.setAttribute('type', 'button');
  purchaseBtn.setAttribute('data-action', 'purchase-ticket');
  setData(purchaseBtn, 'action', 'purchase-ticket');
  shuttlePanel.appendChild(purchaseBtn);

  tabPanels.set('shuttle-starport', shuttlePanel);
  el.appendChild(shuttlePanel);

  // --- Tab 2: Route Summary ---
  const summaryPanel = makeEl(doc, 'div', 'pttm-panel pttm-panel-summary');
  summaryPanel.setAttribute('role', 'tabpanel');
  summaryPanel.setAttribute('data-panel', 'route-summary');
  setData(summaryPanel, 'panel', 'route-summary');

  const routeOverviewEl = makeEl(doc, 'div', 'pttm-route-overview', 'No route selected.');
  routeOverviewEl.setAttribute('data-role', 'route-overview');
  setData(routeOverviewEl, 'role', 'route-overview');
  const routeCostEl = makeEl(doc, 'div', 'pttm-route-cost', 'Total: —');
  routeCostEl.setAttribute('data-role', 'route-cost');
  setData(routeCostEl, 'role', 'route-cost');
  const lastTicketEl = makeEl(doc, 'div', 'pttm-last-ticket', 'Last Ticket: None');
  lastTicketEl.setAttribute('data-role', 'last-ticket');
  setData(lastTicketEl, 'role', 'last-ticket');
  const historyHeading = makeEl(doc, 'h3', 'pttm-subheading', 'Purchase History');
  const historyList = makeEl(doc, 'ul', 'pttm-history-list');
  historyList.setAttribute('data-role', 'purchase-history');
  setData(historyList, 'role', 'purchase-history');

  summaryPanel.appendChild(routeOverviewEl);
  summaryPanel.appendChild(routeCostEl);
  summaryPanel.appendChild(lastTicketEl);
  summaryPanel.appendChild(historyHeading);
  summaryPanel.appendChild(historyList);
  tabPanels.set('route-summary', summaryPanel);
  el.appendChild(summaryPanel);

  // --- Tab 3: Hyperspace Map ---
  const hyperPanel = makeEl(doc, 'div', 'pttm-panel pttm-panel-hyperspace');
  hyperPanel.setAttribute('role', 'tabpanel');
  hyperPanel.setAttribute('data-panel', 'hyperspace-map');
  setData(hyperPanel, 'panel', 'hyperspace-map');

  const currentSectorEl = makeEl(doc, 'div', 'pttm-current-sector', 'Current Sector: —');
  currentSectorEl.setAttribute('data-role', 'current-sector');
  setData(currentSectorEl, 'role', 'current-sector');
  const fuelCooldownEl = makeEl(doc, 'div', 'pttm-fuel-cooldown', 'Fuel: 0 / 0 | Cooldown: Ready');
  fuelCooldownEl.setAttribute('data-role', 'fuel-cooldown');
  setData(fuelCooldownEl, 'role', 'fuel-cooldown');

  const sectorRow = makeEl(doc, 'div', 'pttm-row');
  const sectorLabel = makeEl(doc, 'label', 'pttm-label', 'Target Sector');
  const sectorSelect = makeEl(doc, 'select', 'pttm-select pttm-sector-select');
  sectorSelect.setAttribute('data-role', 'sector-select');
  setData(sectorSelect, 'role', 'sector-select');
  sectorRow.appendChild(sectorLabel);
  sectorRow.appendChild(sectorSelect);

  const sectorCoordsEl = makeEl(doc, 'div', 'pttm-sector-coords', 'Coords: —');
  sectorCoordsEl.setAttribute('data-role', 'sector-coords');
  setData(sectorCoordsEl, 'role', 'sector-coords');

  const jumpBtn = makeEl(doc, 'button', 'pttm-btn pttm-jump-btn', 'Initiate Jump');
  jumpBtn.setAttribute('type', 'button');
  jumpBtn.setAttribute('data-action', 'hyperspace-jump');
  setData(jumpBtn, 'action', 'hyperspace-jump');

  const lastJumpEl = makeEl(doc, 'div', 'pttm-last-jump', 'Last Jump: None');
  lastJumpEl.setAttribute('data-role', 'last-jump');
  setData(lastJumpEl, 'role', 'last-jump');

  hyperPanel.appendChild(currentSectorEl);
  hyperPanel.appendChild(fuelCooldownEl);
  hyperPanel.appendChild(sectorRow);
  hyperPanel.appendChild(sectorCoordsEl);
  hyperPanel.appendChild(jumpBtn);
  hyperPanel.appendChild(lastJumpEl);
  tabPanels.set('hyperspace-map', hyperPanel);
  el.appendChild(hyperPanel);

  // --- Feedback Footer ---
  const feedbackEl = makeEl(doc, 'div', 'pttm-feedback', '');
  feedbackEl.setAttribute('data-role', 'feedback');
  feedbackEl.setAttribute('role', 'status');
  setData(feedbackEl, 'role', 'feedback');
  el.appendChild(feedbackEl);

  // --- Control Listeners ---
  on(modeSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setMode !== 'function') return;
    const res = runtime.setMode(modeSelect.value);
    if (res?.ok) setFeedback(`Mode set to ${res.mode}.`, 'ok');
    else setFeedback(res?.error ?? 'Failed to change mode.', 'error');
  });

  on(originSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.selectOrigin !== 'function') return;
    const parsed = decodePointValue(originSelect.value);
    if (!parsed) return;
    const res = runtime.selectOrigin(parsed.planet, parsed.name);
    if (res?.ok) setFeedback(`Origin: ${parsed.planet} / ${parsed.name}.`, 'ok');
    else setFeedback(res?.error ?? 'Failed to select origin.', 'error');
  });

  on(destSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.selectDestination !== 'function') return;
    const parsed = decodePointValue(destSelect.value);
    if (!parsed) return;
    const res = runtime.selectDestination(parsed.planet, parsed.name);
    if (res?.ok) setFeedback(`Destination: ${parsed.planet} / ${parsed.name}.`, 'ok');
    else setFeedback(res?.error ?? 'Failed to select destination.', 'error');
  });

  on(roundTripToggle, 'change', () => {
    if (destroyed || !runtime || typeof runtime.toggleRoundTrip !== 'function') return;
    const res = runtime.toggleRoundTrip(Boolean(roundTripToggle.checked));
    if (res?.ok) setFeedback(res.roundTrip ? 'Round-trip enabled.' : 'One-way selected.', 'ok');
    else setFeedback(res?.error ?? 'Failed to toggle round-trip.', 'error');
  });

  on(purchaseBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.commitTicketPurchase !== 'function') return;
    const credits = Number(creditsInput.value);
    const res = runtime.commitTicketPurchase(credits);
    if (res?.ok) {
      creditsInput.value = String(res.remainingCredits);
      setFeedback(`Ticket purchased (${res.ticket.ticketId}) for ${formatNum(res.ticket.totalFare)} cr.`, 'ok');
    } else {
      setFeedback(res?.error ?? 'Ticket purchase failed.', 'error');
    }
  });

  on(sectorSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.selectHyperspaceSector !== 'function') return;
    const res = runtime.selectHyperspaceSector(sectorSelect.value);
    if (res?.ok) setFeedback(`Target sector: ${res.sector.label}.`, 'ok');
    else setFeedback(res?.error ?? 'Failed to select sector.', 'error');
  });

  on(jumpBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.buildHyperspaceJump !== 'function') return;
    const chosen = sectorSelect.value || undefined;
    const res = runtime.buildHyperspaceJump(chosen);
    if (res?.ok) {
      setFeedback(`Jump initiated to ${res.jump.toSectorId} (fuel -${formatNum(res.jump.fuelCost)}).`, 'ok');
    } else {
      setFeedback(res?.error ?? 'Hyperspace jump failed.', 'error');
    }
  });

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;

    const currentMode = typeof snapshot.mode === 'string' ? snapshot.mode : 'starport';
    modeBadge.textContent = `Mode: ${currentMode}`;
    modeSelect.value = currentMode;

    if (snapshot.terminal && typeof snapshot.terminal === 'object' && snapshot.terminal.active) {
      const kind = snapshot.terminal.instantTravel ? 'Instant' : 'Standard';
      terminalBanner.textContent = `Terminal (${kind}): ${snapshot.terminal.planet ?? '—'} — ${snapshot.terminal.pointName ?? '—'}`;
    } else {
      terminalBanner.textContent = 'Terminal: Offline';
    }

    const points = Array.isArray(snapshot.travelPoints)
      ? snapshot.travelPoints.filter((p) => p && typeof p === 'object')
      : [];
    const pointOptions = points.map((p) => ({
      value: encodePointValue(p.planet, p.name),
      label: `${p.planet} — ${p.name} (${p.interplanetary ? 'Starport' : 'Shuttle'}, ${formatNum(p.cost)} cr)`,
    }));
    const originVal = snapshot.origin && typeof snapshot.origin === 'object'
      ? encodePointValue(snapshot.origin.planet, snapshot.origin.name)
      : '';
    const destVal = snapshot.destination && typeof snapshot.destination === 'object'
      ? encodePointValue(snapshot.destination.planet, snapshot.destination.name)
      : '';
    syncSelectOptions(doc, originSelect, pointOptions, originVal, 'Select origin…');
    syncSelectOptions(doc, destSelect, pointOptions, destVal, 'Select destination…');

    roundTripToggle.checked = Boolean(snapshot.roundTrip);

    const q = snapshot.quote && typeof snapshot.quote === 'object' && !Array.isArray(snapshot.quote)
      ? snapshot.quote
      : null;
    if (q && q.origin && typeof q.origin === 'object' && q.destination && typeof q.destination === 'object') {
      const tripLabel = q.roundTrip ? 'Round-trip' : 'One-way';
      fareReadout.textContent = `Fare: ${formatNum(q.totalFare)} cr (${tripLabel}, ${q.routeType})`;
      routeOverviewEl.textContent = `${q.origin.planet} / ${q.origin.name} → ${q.destination.planet} / ${q.destination.name} (${q.routeType})`;
      routeCostEl.textContent = `Total: ${formatNum(q.totalFare)} cr (One-way: ${formatNum(q.oneWayFare)} cr)`;
      purchaseBtn.disabled = false;
    } else {
      const reason = snapshot.quoteError ? ` (${snapshot.quoteError})` : '';
      fareReadout.textContent = `Fare: Unavailable${reason}`;
      routeOverviewEl.textContent = `No valid route selected${reason}.`;
      routeCostEl.textContent = 'Total: —';
      purchaseBtn.disabled = true;
    }

    const lp = snapshot.lastPurchase && typeof snapshot.lastPurchase === 'object' && !Array.isArray(snapshot.lastPurchase)
      ? snapshot.lastPurchase
      : null;
    if (lp && lp.origin && typeof lp.origin === 'object' && lp.destination && typeof lp.destination === 'object') {
      lastTicketEl.textContent = `Last Ticket: ${lp.ticketId} — ${lp.origin.planet}/${lp.origin.name} → ${lp.destination.planet}/${lp.destination.name} (${formatNum(lp.totalFare)} cr)`;
    } else {
      lastTicketEl.textContent = 'Last Ticket: None';
    }

    clearChildren(historyList);
    const hist = Array.isArray(snapshot.purchaseHistory) ? snapshot.purchaseHistory : [];
    for (let i = hist.length - 1; i >= 0; i -= 1) {
      const entry = hist[i];
      if (!entry || typeof entry !== 'object' || !entry.origin || typeof entry.origin !== 'object' || !entry.destination || typeof entry.destination !== 'object') continue;
      const li = makeEl(
        doc,
        'li',
        'pttm-history-item',
        `${entry.ticketId}: ${entry.origin.planet}/${entry.origin.name} → ${entry.destination.planet}/${entry.destination.name} (${formatNum(entry.totalFare)} cr${entry.roundTrip ? ', RT' : ''})`,
      );
      historyList.appendChild(li);
    }

    const sectors = Array.isArray(snapshot.sectors)
      ? snapshot.sectors.filter((s) => s && typeof s === 'object')
      : [];
    const sectorOptions = sectors.map((s) => ({
      value: s.id,
      label: `${s.label} (${formatNum(s.fuelCost)} fuel, ${s.factionControl})`,
    }));
    const selectedSectorId = typeof snapshot.selectedSectorId === 'string' ? snapshot.selectedSectorId : '';
    syncSelectOptions(doc, sectorSelect, sectorOptions, selectedSectorId, 'Select sector…');

    currentSectorEl.textContent = `Current Sector: ${snapshot.currentSectorId ?? '—'}`;
    const cdText = snapshot.cooldownReady ? 'Ready' : `${formatNum(snapshot.cooldownRemainingMs)} ms`;
    fuelCooldownEl.textContent = `Fuel: ${formatNum(snapshot.fuel)} / ${formatNum(snapshot.maxFuel)} | Cooldown: ${cdText}`;

    if (snapshot.selectedSector && typeof snapshot.selectedSector === 'object') {
      const s = snapshot.selectedSector;
      sectorCoordsEl.textContent = `Coords: (${formatNum(s.x)}, ${formatNum(s.y)}, ${formatNum(s.z)}) | Fuel Cost: ${formatNum(s.fuelCost)} | Control: ${s.factionControl}`;
    } else {
      sectorCoordsEl.textContent = 'Coords: —';
    }

    jumpBtn.disabled = !snapshot.selectedSectorId || !snapshot.cooldownReady || snapshot.selectedSectorId === snapshot.currentSectorId;

    if (snapshot.lastJump && typeof snapshot.lastJump === 'object') {
      const lj = snapshot.lastJump;
      lastJumpEl.textContent = `Last Jump: ${lj.jumpId} (${lj.fromSectorId} → ${lj.toSectorId}, fuel -${formatNum(lj.fuelCost)})`;
    } else {
      lastJumpEl.textContent = 'Last Jump: None';
    }

    if (lastFeedback) {
      feedbackEl.textContent = lastFeedback;
      feedbackEl.setAttribute('data-tone', lastFeedbackTone);
    }
  }

  selectTab(activeTab);
  container.appendChild(el);

  const unsubscribe = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    for (let i = 0; i < bindings.length; i += 1) {
      const { target, eventName, handler } = bindings[i];
      if (typeof target?.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    bindings.length = 0;
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
