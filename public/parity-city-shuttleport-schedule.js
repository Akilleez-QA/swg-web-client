// Pure-DOM Classic SWG Source Starport / Shuttleport Departure Schedule & Route Planner panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero node imports,
// zero browser globals required at module import time.

const TABS = Object.freeze([
  Object.freeze({ id: 'departures', label: 'Departures' }),
  Object.freeze({ id: 'planner', label: 'Route Planner' }),
  Object.freeze({ id: 'tickets', label: 'My Tickets' }),
]);

const MODE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'cheapest', label: 'Cheapest' }),
  Object.freeze({ value: 'fewest-hops', label: 'Fewest Hops' }),
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attrName = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attrName, String(value));
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatCredits(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n.toLocaleString('en-US')} cr`;
}

function formatCountdown(ms) {
  if (ms === null || ms === undefined) return '--:--';
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatClock(nowMs) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs < 0) return '00:00:00';
  const totalSec = Math.floor(nowMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatTax(port) {
  const flat = typeof port?.cityTaxCredits === 'number' && Number.isFinite(port.cityTaxCredits) ? port.cityTaxCredits : 0;
  const pct = typeof port?.cityTaxPercent === 'number' && Number.isFinite(port.cityTaxPercent) ? port.cityTaxPercent : 0;
  if (flat === 0 && pct === 0) return 'None';
  const parts = [];
  if (flat > 0) parts.push(`${flat} cr`);
  if (pct > 0) parts.push(`${pct}%`);
  return parts.join(' + ');
}

function fillSelectOptions(doc, selectNode, items, selectedValue) {
  clearChildren(selectNode);
  for (let i = 0; i < items.length; i += 1) {
    const opt = makeEl(doc, 'option', '', items[i].label);
    opt.value = items[i].value;
    if (items[i].value === selectedValue) opt.selected = true;
    selectNode.appendChild(opt);
  }
  if (selectedValue !== undefined) {
    selectNode.value = selectedValue;
  }
}

export function mountCityShuttleportSchedulePanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCityShuttleportSchedulePanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCityShuttleportSchedulePanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object' || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountCityShuttleportSchedulePanel requires a valid runtime instance');
  }

  const staticCleanups = [];
  let dynamicCleanups = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'departures';
  let planetFilter = 'all';
  let searchQuery = '';
  let fromPortId = options.defaultFromPortId || '';
  let toPortId = options.defaultToPortId || '';
  let routeMode = 'cheapest';
  let roundTrip = false;
  let passengerName = 'Traveler';
  let lastPlan = null;
  let lastStatusMessage = 'Ready';
  let lastSnapshot = null;

  function listen(node, event, handler, bucket = staticCleanups) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    if (typeof node.removeEventListener === 'function') {
      bucket.push(() => node.removeEventListener(event, handler));
    }
  }

  function clearDynamicListeners() {
    for (let i = 0; i < dynamicCleanups.length; i += 1) {
      dynamicCleanups[i]();
    }
    dynamicCleanups = [];
  }

  const el = makeEl(doc, 'div', 'parity-city-shuttleport-schedule-panel');
  setData(el, 'parityFeature', 'city-shuttleport-schedule');

  // Header
  const header = makeEl(doc, 'header', 'css-header');
  const title = makeEl(doc, 'h2', 'css-title', options.title || 'Starport & Shuttleport Schedule');
  const summaryBadge = makeEl(doc, 'span', 'css-summary-badge', '');
  setData(summaryBadge, 'role', 'network-summary');
  const clockLabel = makeEl(doc, 'span', 'css-clock', '00:00:00');
  setData(clockLabel, 'role', 'clock');
  const statusLine = makeEl(doc, 'div', 'css-status-line', lastStatusMessage);
  setData(statusLine, 'role', 'status-line');
  header.appendChild(title);
  header.appendChild(summaryBadge);
  header.appendChild(clockLabel);
  header.appendChild(statusLine);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'css-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const tabDef of TABS) {
    const btn = makeEl(doc, 'button', 'css-tab-btn', tabDef.label);
    btn.type = 'button';
    setData(btn, 'role', 'tab');
    setData(btn, 'tab', tabDef.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tabDef.id;
      if (lastSnapshot) render(lastSnapshot);
    });
    tabButtons.set(tabDef.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Views
  const departuresView = makeEl(doc, 'section', 'css-view css-view-departures');
  setData(departuresView, 'view', 'departures');
  const depFilterBar = makeEl(doc, 'div', 'css-filter-bar');
  const planetSelect = makeEl(doc, 'select', 'css-planet-select');
  setData(planetSelect, 'role', 'planet-filter');
  const searchInput = makeEl(doc, 'input', 'css-search-input');
  searchInput.type = 'text';
  if (typeof searchInput.setAttribute === 'function') {
    searchInput.setAttribute('placeholder', 'Filter ports...');
  }
  setData(searchInput, 'role', 'search-input');
  depFilterBar.appendChild(planetSelect);
  depFilterBar.appendChild(searchInput);
  const depList = makeEl(doc, 'div', 'css-departures-list');
  setData(depList, 'role', 'departures-list');
  departuresView.appendChild(depFilterBar);
  departuresView.appendChild(depList);

  const plannerView = makeEl(doc, 'section', 'css-view css-view-planner');
  setData(plannerView, 'view', 'planner');
  const plannerForm = makeEl(doc, 'div', 'css-planner-form');
  const fromSelect = makeEl(doc, 'select', 'css-from-select');
  setData(fromSelect, 'role', 'from-select');
  const toSelect = makeEl(doc, 'select', 'css-to-select');
  setData(toSelect, 'role', 'to-select');
  const modeSelect = makeEl(doc, 'select', 'css-mode-select');
  setData(modeSelect, 'role', 'mode-select');
  fillSelectOptions(doc, modeSelect, MODE_OPTIONS, routeMode);
  const roundTripCheckbox = makeEl(doc, 'input', 'css-round-trip');
  roundTripCheckbox.type = 'checkbox';
  roundTripCheckbox.checked = roundTrip;
  setData(roundTripCheckbox, 'role', 'round-trip-toggle');
  const roundTripLabel = makeEl(doc, 'label', 'css-round-trip-label');
  roundTripLabel.appendChild(roundTripCheckbox);
  roundTripLabel.appendChild(makeEl(doc, 'span', '', ' Round-Trip'));
  const passengerInput = makeEl(doc, 'input', 'css-passenger-input');
  passengerInput.type = 'text';
  passengerInput.value = passengerName;
  if (typeof passengerInput.setAttribute === 'function') {
    passengerInput.setAttribute('placeholder', 'Passenger name');
  }
  setData(passengerInput, 'role', 'passenger-input');
  const planBtn = makeEl(doc, 'button', 'css-btn css-btn-plan', 'Plan Route');
  planBtn.type = 'button';
  setData(planBtn, 'role', 'btn-plan-route');
  const buyBtn = makeEl(doc, 'button', 'css-btn css-btn-buy', 'Purchase Ticket');
  buyBtn.type = 'button';
  setData(buyBtn, 'role', 'btn-purchase-ticket');
  plannerForm.appendChild(fromSelect);
  plannerForm.appendChild(toSelect);
  plannerForm.appendChild(modeSelect);
  plannerForm.appendChild(roundTripLabel);
  plannerForm.appendChild(passengerInput);
  plannerForm.appendChild(planBtn);
  plannerForm.appendChild(buyBtn);
  const routeResult = makeEl(doc, 'div', 'css-route-result');
  setData(routeResult, 'role', 'route-result');
  plannerView.appendChild(plannerForm);
  plannerView.appendChild(routeResult);

  const ticketsView = makeEl(doc, 'section', 'css-view css-view-tickets');
  setData(ticketsView, 'view', 'tickets');
  const ticketsKpi = makeEl(doc, 'div', 'css-tickets-kpi');
  setData(ticketsKpi, 'role', 'tickets-kpi');
  const ticketsList = makeEl(doc, 'div', 'css-tickets-list');
  setData(ticketsList, 'role', 'tickets-list');
  ticketsView.appendChild(ticketsKpi);
  ticketsView.appendChild(ticketsList);

  el.appendChild(departuresView);
  el.appendChild(plannerView);
  el.appendChild(ticketsView);

  function setStatus(message) {
    lastStatusMessage = String(message ?? '');
    statusLine.textContent = lastStatusMessage;
  }

  function ensureSelectedPorts(snapshot) {
    const ports = (Array.isArray(snapshot.ports) ? snapshot.ports : []).filter((p) => p && typeof p === 'object');
    if (ports.length === 0) return;
    if (!fromPortId || !ports.some((p) => p.id === fromPortId)) {
      fromPortId = ports[0].id;
    }
    if (!toPortId || !ports.some((p) => p.id === toPortId) || toPortId === fromPortId) {
      const alt = ports.find((p) => p.id !== fromPortId);
      toPortId = alt ? alt.id : fromPortId;
    }
  }

  function runPlanRoute() {
    if (typeof runtime.planRoute !== 'function') return null;
    const res = runtime.planRoute({
      fromPortId,
      toPortId,
      mode: routeMode,
      roundTrip,
    });
    lastPlan = res;
    if (res.ok) {
      setStatus(`Route planned: ${res.hops} hop(s), ${formatCredits(res.totalCost)}`);
    } else {
      setStatus(res.error || 'Unable to plan route');
    }
    return res;
  }

  listen(planetSelect, 'change', () => {
    if (destroyed) return;
    planetFilter = planetSelect.value || 'all';
    if (lastSnapshot) render(lastSnapshot);
  });

  listen(searchInput, 'input', () => {
    if (destroyed) return;
    searchQuery = String(searchInput.value || '').trim().toLowerCase();
    if (lastSnapshot) render(lastSnapshot);
  });

  listen(fromSelect, 'change', () => {
    if (destroyed) return;
    fromPortId = fromSelect.value || fromPortId;
  });

  listen(toSelect, 'change', () => {
    if (destroyed) return;
    toPortId = toSelect.value || toPortId;
  });

  listen(modeSelect, 'change', () => {
    if (destroyed) return;
    routeMode = modeSelect.value || 'cheapest';
  });

  listen(roundTripCheckbox, 'change', () => {
    if (destroyed) return;
    roundTrip = Boolean(roundTripCheckbox.checked);
  });

  listen(passengerInput, 'input', () => {
    if (destroyed) return;
    passengerName = String(passengerInput.value || '');
  });

  listen(planBtn, 'click', () => {
    if (destroyed) return;
    runPlanRoute();
    if (lastSnapshot) render(lastSnapshot);
  });

  listen(buyBtn, 'click', () => {
    if (destroyed || typeof runtime.purchaseTicket !== 'function') return;
    const res = runtime.purchaseTicket({
      fromPortId,
      toPortId,
      mode: routeMode,
      roundTrip,
      passengerName,
    });
    if (res.ok) {
      setStatus(`Purchased ${res.ticket.id} (${formatCredits(res.ticket.totalCost)})`);
      activeTab = 'tickets';
      render(runtime.getSnapshot());
    } else {
      setStatus(res.error || 'Purchase failed');
      lastPlan = res;
      if (lastSnapshot) render(lastSnapshot);
    }
  });

  function renderDepartures(snapshot) {
    const planetItems = [{ value: 'all', label: 'All Planets' }];
    const planets = Array.isArray(snapshot.planets) ? snapshot.planets : [];
    for (let i = 0; i < planets.length; i += 1) {
      if (typeof planets[i] !== 'string' || !planets[i]) continue;
      planetItems.push({ value: planets[i], label: planets[i] });
    }
    fillSelectOptions(doc, planetSelect, planetItems, planetFilter);

    clearChildren(depList);
    const ports = (Array.isArray(snapshot.ports) ? snapshot.ports : []).filter((p) => {
      if (!p || typeof p !== 'object') return false;
      if (planetFilter !== 'all' && p.planet !== planetFilter) return false;
      if (searchQuery) {
        const hay = `${p.name} ${p.planet} ${p.id} ${p.type}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      return true;
    });

    if (ports.length === 0) {
      depList.appendChild(makeEl(doc, 'div', 'css-empty', 'No matching starports or shuttleports.'));
      return;
    }

    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      const row = makeEl(doc, 'article', `css-port-row css-status-${p.status}`);
      setData(row, 'role', 'port-row');
      setData(row, 'portId', p.id);

      const nameEl = makeEl(doc, 'strong', 'css-port-name', p.name);
      const metaEl = makeEl(doc, 'span', 'css-port-meta', `${p.planet} · ${p.type} · ${p.waypointTag}`);
      const taxEl = makeEl(doc, 'span', 'css-port-tax', `Tax: ${formatTax(p)}`);
      const sched = p.schedule && typeof p.schedule === 'object' ? p.schedule : {};
      const schedState = typeof sched.state === 'string' && sched.state ? sched.state : 'unknown';
      const schedEl = makeEl(
        doc,
        'span',
        `css-port-schedule css-sched-${schedState}`,
        `${schedState.toUpperCase()} (${formatCountdown(sched.nextDepartureInMs)})`,
      );
      setData(schedEl, 'role', 'port-countdown');

      const fromBtn = makeEl(doc, 'button', 'css-mini-btn', 'From');
      fromBtn.type = 'button';
      setData(fromBtn, 'role', 'btn-set-from');
      listen(fromBtn, 'click', () => {
        if (destroyed) return;
        fromPortId = p.id;
        activeTab = 'planner';
        render(runtime.getSnapshot());
      }, dynamicCleanups);

      const toBtn = makeEl(doc, 'button', 'css-mini-btn', 'To');
      toBtn.type = 'button';
      setData(toBtn, 'role', 'btn-set-to');
      listen(toBtn, 'click', () => {
        if (destroyed) return;
        toPortId = p.id;
        activeTab = 'planner';
        render(runtime.getSnapshot());
      }, dynamicCleanups);

      row.appendChild(nameEl);
      row.appendChild(metaEl);
      row.appendChild(taxEl);
      row.appendChild(schedEl);
      row.appendChild(fromBtn);
      row.appendChild(toBtn);
      depList.appendChild(row);
    }
  }

  function renderLegList(titleText, routePart) {
    const wrap = makeEl(doc, 'div', 'css-route-leg-group');
    wrap.appendChild(makeEl(doc, 'h4', 'css-route-subtitle', titleText));
    const legs = Array.isArray(routePart?.legs) ? routePart.legs : [];
    for (let i = 0; i < legs.length; i += 1) {
      const leg = legs[i];
      if (!leg || typeof leg !== 'object') continue;
      const item = makeEl(
        doc,
        'div',
        'css-route-leg',
        `${i + 1}. ${leg.fromPortName} -> ${leg.toPortName} [${leg.mode}] | Base ${formatCredits(leg.baseFare)} + Tax ${formatCredits(leg.taxCredits)} = ${formatCredits(leg.totalFare)}`,
      );
      setData(item, 'role', 'route-leg');
      wrap.appendChild(item);
    }
    return wrap;
  }

  function renderPlanner(snapshot) {
    ensureSelectedPorts(snapshot);
    const portItems = (Array.isArray(snapshot.ports) ? snapshot.ports : []).filter((p) => p && typeof p === 'object').map((p) => ({
      value: p.id,
      label: `${p.name} (${p.planet})${p.status === 'closed' ? ' [CLOSED]' : ''}`,
    }));
    fillSelectOptions(doc, fromSelect, portItems, fromPortId);
    fillSelectOptions(doc, toSelect, portItems, toPortId);
    modeSelect.value = routeMode;
    roundTripCheckbox.checked = roundTrip;
    passengerInput.value = passengerName;

    clearChildren(routeResult);
    if (!lastPlan) {
      routeResult.appendChild(makeEl(doc, 'div', 'css-empty', 'Select ports and click Plan Route.'));
      return;
    }
    if (!lastPlan.ok) {
      const errEl = makeEl(doc, 'div', 'css-error', lastPlan.error || 'Route unavailable');
      setData(errEl, 'role', 'route-error');
      routeResult.appendChild(errEl);
      return;
    }

    const summary = makeEl(
      doc,
      'div',
      'css-route-summary',
      `Mode: ${lastPlan.mode} | Hops: ${lastPlan.hops} | Base: ${formatCredits(lastPlan.baseFare)} | Tax: ${formatCredits(lastPlan.taxCredits)} | Total: ${formatCredits(lastPlan.totalCost)}`,
    );
    setData(summary, 'role', 'route-summary');
    routeResult.appendChild(summary);
    routeResult.appendChild(renderLegList('Outbound', lastPlan.outbound));
    if (lastPlan.returnRoute) {
      routeResult.appendChild(renderLegList('Return', lastPlan.returnRoute));
    }
  }

  function renderTickets(snapshot) {
    clearChildren(ticketsKpi);
    const c = snapshot.counts && typeof snapshot.counts === 'object' ? snapshot.counts : {};
    const t = snapshot.totals && typeof snapshot.totals === 'object' ? snapshot.totals : {};
    const kpiText = [
      ['Active', String(c.validTickets ?? 0)],
      ['Boarded', String(c.boardedTickets ?? 0)],
      ['Cancelled', String(c.cancelledTickets ?? 0)],
      ['Spent', formatCredits(t.spentCredits ?? 0)],
      ['Taxes', formatCredits(t.taxPaidCredits ?? 0)],
      ['Refunded', formatCredits(t.refundedCredits ?? 0)],
    ];
    for (let i = 0; i < kpiText.length; i += 1) {
      const card = makeEl(doc, 'div', 'css-kpi-card');
      card.appendChild(makeEl(doc, 'span', 'css-kpi-label', kpiText[i][0]));
      card.appendChild(makeEl(doc, 'strong', 'css-kpi-value', kpiText[i][1]));
      ticketsKpi.appendChild(card);
    }

    clearChildren(ticketsList);
    const list = (Array.isArray(snapshot.tickets) ? snapshot.tickets : []).filter((tk) => tk && typeof tk === 'object');
    if (list.length === 0) {
      ticketsList.appendChild(makeEl(doc, 'div', 'css-empty', 'No tickets purchased yet.'));
      return;
    }

    for (let i = 0; i < list.length; i += 1) {
      const ticket = list[i];
      const ticketStatus = typeof ticket.status === 'string' && ticket.status ? ticket.status : 'unknown';
      const row = makeEl(doc, 'article', `css-ticket-row css-ticket-${ticketStatus}`);
      setData(row, 'role', 'ticket-row');
      setData(row, 'ticketId', ticket.id);

      const headerLine = makeEl(
        doc,
        'div',
        'css-ticket-head',
        `${ticket.id} · ${ticket.passengerName} · ${ticketStatus.toUpperCase()}`,
      );
      setData(headerLine, 'role', 'ticket-header');
      const pathLine = makeEl(
        doc,
        'div',
        'css-ticket-path',
        `${ticket.fromPortName} -> ${ticket.toPortName}${ticket.roundTrip ? ' (Round-Trip)' : ''} · ${ticket.waypointTag}`,
      );
      const fareLine = makeEl(
        doc,
        'div',
        'css-ticket-fare',
        `Fare ${formatCredits(ticket.baseFare)} + Tax ${formatCredits(ticket.taxCredits)} = ${formatCredits(ticket.totalCost)}`,
      );
      row.appendChild(headerLine);
      row.appendChild(pathLine);
      row.appendChild(fareLine);

      if (ticket.status === 'valid') {
        const boardBtn = makeEl(doc, 'button', 'css-btn css-btn-board', 'Board');
        boardBtn.type = 'button';
        setData(boardBtn, 'role', 'btn-board-ticket');
        listen(boardBtn, 'click', () => {
          if (destroyed || typeof runtime.boardShuttle !== 'function') return;
          const res = runtime.boardShuttle(ticket.id);
          setStatus(res.ok ? `Boarded ${ticket.id}` : (res.error || 'Cannot board'));
          render(runtime.getSnapshot());
        }, dynamicCleanups);

        const cancelBtn = makeEl(doc, 'button', 'css-btn css-btn-cancel', 'Cancel');
        cancelBtn.type = 'button';
        setData(cancelBtn, 'role', 'btn-cancel-ticket');
        listen(cancelBtn, 'click', () => {
          if (destroyed || typeof runtime.cancelTicket !== 'function') return;
          const res = runtime.cancelTicket(ticket.id);
          setStatus(res.ok ? `Cancelled ${ticket.id} (Refund ${formatCredits(res.refundCredits)})` : (res.error || 'Cannot cancel'));
          render(runtime.getSnapshot());
        }, dynamicCleanups);

        row.appendChild(boardBtn);
        row.appendChild(cancelBtn);
      }

      ticketsList.appendChild(row);
    }
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    clearDynamicListeners();

    const c = snapshot.counts && typeof snapshot.counts === 'object' ? snapshot.counts : {};
    summaryBadge.textContent = `${c.open ?? 0} Open · ${c.delayed ?? 0} Delayed · ${c.closed ?? 0} Closed · ${c.boardingNow ?? 0} Boarding`;
    clockLabel.textContent = formatClock(snapshot.nowMs);
    statusLine.textContent = lastStatusMessage;

    for (const [tabId, btn] of tabButtons.entries()) {
      const isActive = tabId === activeTab;
      setData(btn, 'active', isActive ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      }
    }

    departuresView.hidden = activeTab !== 'departures';
    plannerView.hidden = activeTab !== 'planner';
    ticketsView.hidden = activeTab !== 'tickets';

    if (activeTab === 'departures') renderDepartures(snapshot);
    else if (activeTab === 'planner') renderPlanner(snapshot);
    else renderTickets(snapshot);
  }

  function update(nextSnapshot) {
    if (destroyed) return;
    render(nextSnapshot ?? runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    for (let i = 0; i < staticCleanups.length; i += 1) {
      staticCleanups[i]();
    }
    staticCleanups.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      if (!destroyed) render(snap);
    });
  }
  render(runtime.getSnapshot());

  return Object.freeze({ el, update, destroy });
}
