// Pure-DOM Classic SWG Source Galactic Bazaar Price Tracker panel.
// Strictly textContent rendering, zero unsafe markup sinks, zero imports,
// zero browser globals required at module import time.

const TABS = Object.freeze([
  Object.freeze({ id: 'history', label: 'Market History' }),
  Object.freeze({ id: 'alerts', label: 'Deal Alerts' }),
  Object.freeze({ id: 'record', label: 'Record Listing' }),
]);

const ALERT_RULE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'below', label: 'Below Price' }),
  Object.freeze({ value: 'above', label: 'Above Price' }),
  Object.freeze({ value: 'pct_drop', label: 'Percent Drop (%)' }),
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
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
  return `${Math.round(value).toLocaleString('en-US')} cr`;
}

function formatNumber(value, decimals = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
  return value.toFixed(decimals);
}

function formatPct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function parsePositiveNumber(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

export function mountBazaarPriceTrackerPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountBazaarPriceTrackerPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountBazaarPriceTrackerPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountBazaarPriceTrackerPanel requires a runtime instance');
  }

  const staticCleanups = [];
  let dynamicCleanups = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = 'history';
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

  const el = makeEl(doc, 'div', 'parity-bazaar-price-tracker-panel');
  setData(el, 'parityFeature', 'bazaar-price-tracker');

  // Header
  const header = makeEl(doc, 'header', 'bpt-header');
  const title = makeEl(doc, 'h2', 'bpt-title', options.title || 'Galactic Bazaar Price Tracker');
  const alertBadge = makeEl(doc, 'span', 'bpt-alert-badge', '0 alerts');
  setData(alertBadge, 'role', 'alert-badge');
  const statusLine = makeEl(doc, 'div', 'bpt-status-line', 'Ready');
  setData(statusLine, 'role', 'status-line');
  header.appendChild(title);
  header.appendChild(alertBadge);
  header.appendChild(statusLine);
  el.appendChild(header);

  // Filter toolbar
  const filterBar = makeEl(doc, 'div', 'bpt-filter-bar');
  const planetSelect = makeEl(doc, 'select', 'bpt-planet-select');
  setData(planetSelect, 'role', 'planet-filter');
  const commodityFilterInput = makeEl(doc, 'input', 'bpt-commodity-filter');
  commodityFilterInput.type = 'text';
  setData(commodityFilterInput, 'role', 'commodity-filter');
  if (typeof commodityFilterInput.setAttribute === 'function') {
    commodityFilterInput.setAttribute('placeholder', 'Filter commodity...');
  }
  listen(planetSelect, 'change', () => {
    if (destroyed || typeof runtime.setPlanetFilter !== 'function') return;
    runtime.setPlanetFilter(planetSelect.value || 'all');
  });
  listen(commodityFilterInput, 'input', () => {
    if (destroyed || typeof runtime.setCommodityFilter !== 'function') return;
    runtime.setCommodityFilter(commodityFilterInput.value || '');
  });
  filterBar.appendChild(planetSelect);
  filterBar.appendChild(commodityFilterInput);
  el.appendChild(filterBar);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'bpt-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const tabDef of TABS) {
    const btn = makeEl(doc, 'button', 'bpt-tab-btn', tabDef.label);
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

  // Tab 1: Market History
  const historyView = makeEl(doc, 'section', 'bpt-view bpt-view-history');
  setData(historyView, 'view', 'history');
  const statsContainer = makeEl(doc, 'div', 'bpt-stats-list');
  setData(statsContainer, 'role', 'stats-list');
  const listingsContainer = makeEl(doc, 'div', 'bpt-listings-list');
  setData(listingsContainer, 'role', 'listings-list');
  historyView.appendChild(statsContainer);
  historyView.appendChild(listingsContainer);
  el.appendChild(historyView);

  // Tab 2: Deal Alerts
  const alertsView = makeEl(doc, 'section', 'bpt-view bpt-view-alerts');
  setData(alertsView, 'view', 'alerts');
  const alertForm = makeEl(doc, 'div', 'bpt-alert-form');
  const alertCommodityInput = makeEl(doc, 'input', 'bpt-input');
  alertCommodityInput.type = 'text';
  setData(alertCommodityInput, 'role', 'alert-commodity');
  if (typeof alertCommodityInput.setAttribute === 'function') {
    alertCommodityInput.setAttribute('placeholder', 'commodity_key');
  }
  const alertPlanetInput = makeEl(doc, 'input', 'bpt-input');
  alertPlanetInput.type = 'text';
  alertPlanetInput.value = 'all';
  setData(alertPlanetInput, 'role', 'alert-planet');
  const alertRuleSelect = makeEl(doc, 'select', 'bpt-select');
  setData(alertRuleSelect, 'role', 'alert-rule');
  for (const ruleOpt of ALERT_RULE_OPTIONS) {
    const optNode = makeEl(doc, 'option', '', ruleOpt.label);
    optNode.value = ruleOpt.value;
    alertRuleSelect.appendChild(optNode);
  }
  const alertThresholdInput = makeEl(doc, 'input', 'bpt-input');
  alertThresholdInput.type = 'number';
  setData(alertThresholdInput, 'role', 'alert-threshold');
  const addAlertBtn = makeEl(doc, 'button', 'bpt-btn', 'Add Alert');
  addAlertBtn.type = 'button';
  setData(addAlertBtn, 'role', 'add-alert-btn');

  listen(addAlertBtn, 'click', () => {
    if (destroyed || typeof runtime.addPriceAlert !== 'function') return;
    const threshold = parsePositiveNumber(alertThresholdInput.value);
    if (threshold === null) {
      statusLine.textContent = 'Alert threshold must be a positive number.';
      return;
    }
    const res = runtime.addPriceAlert({
      commodity: alertCommodityInput.value || '',
      planet: alertPlanetInput.value || 'all',
      rule: alertRuleSelect.value || 'below',
      threshold,
    });
    if (res && res.ok) {
      statusLine.textContent = `Added alert ${res.alert.id} (${res.alert.rule} ${res.alert.threshold}).`;
      alertCommodityInput.value = '';
      alertThresholdInput.value = '';
    } else {
      statusLine.textContent = res?.error || 'Could not add alert.';
    }
  });

  alertForm.appendChild(alertCommodityInput);
  alertForm.appendChild(alertPlanetInput);
  alertForm.appendChild(alertRuleSelect);
  alertForm.appendChild(alertThresholdInput);
  alertForm.appendChild(addAlertBtn);

  const activeRulesList = makeEl(doc, 'div', 'bpt-rules-list');
  setData(activeRulesList, 'role', 'alert-rules-list');
  const triggeredList = makeEl(doc, 'div', 'bpt-triggered-list');
  setData(triggeredList, 'role', 'triggered-alerts-list');
  alertsView.appendChild(alertForm);
  alertsView.appendChild(activeRulesList);
  alertsView.appendChild(triggeredList);
  el.appendChild(alertsView);

  // Tab 3: Record Listing
  const recordView = makeEl(doc, 'section', 'bpt-view bpt-view-record');
  setData(recordView, 'view', 'record');
  const recordForm = makeEl(doc, 'div', 'bpt-record-form');
  const recCommodityInput = makeEl(doc, 'input', 'bpt-input');
  recCommodityInput.type = 'text';
  setData(recCommodityInput, 'role', 'record-commodity');
  const recLabelInput = makeEl(doc, 'input', 'bpt-input');
  recLabelInput.type = 'text';
  setData(recLabelInput, 'role', 'record-label');
  const recPlanetInput = makeEl(doc, 'input', 'bpt-input');
  recPlanetInput.type = 'text';
  recPlanetInput.value = 'tatooine';
  setData(recPlanetInput, 'role', 'record-planet');
  const recPriceInput = makeEl(doc, 'input', 'bpt-input');
  recPriceInput.type = 'number';
  setData(recPriceInput, 'role', 'record-price');
  const recQtyInput = makeEl(doc, 'input', 'bpt-input');
  recQtyInput.type = 'number';
  recQtyInput.value = '1';
  setData(recQtyInput, 'role', 'record-quantity');
  const recSellerInput = makeEl(doc, 'input', 'bpt-input');
  recSellerInput.type = 'text';
  setData(recSellerInput, 'role', 'record-seller');
  const recBtn = makeEl(doc, 'button', 'bpt-btn', 'Record Listing');
  recBtn.type = 'button';
  setData(recBtn, 'role', 'record-listing-btn');

  listen(recBtn, 'click', () => {
    if (destroyed || typeof runtime.recordListing !== 'function') return;
    const price = parsePositiveNumber(recPriceInput.value);
    if (price === null) {
      statusLine.textContent = 'Price must be a positive number.';
      return;
    }
    const qty = parsePositiveNumber(recQtyInput.value);
    const res = runtime.recordListing({
      commodity: recCommodityInput.value || '',
      label: recLabelInput.value || undefined,
      planet: recPlanetInput.value || 'tatooine',
      price,
      quantity: qty !== null ? Math.trunc(qty) : 1,
      seller: recSellerInput.value || '',
    });
    if (res && res.ok) {
      const trigNote =
        res.triggeredAlerts.length > 0
          ? ` (${res.triggeredAlerts.length} alert triggered)`
          : '';
      statusLine.textContent = `Recorded ${res.listing.label} @ ${formatCredits(res.listing.price)}${trigNote}.`;
      recPriceInput.value = '';
    } else {
      statusLine.textContent = res?.error || 'Could not record listing.';
    }
  });

  recordForm.appendChild(recCommodityInput);
  recordForm.appendChild(recLabelInput);
  recordForm.appendChild(recPlanetInput);
  recordForm.appendChild(recPriceInput);
  recordForm.appendChild(recQtyInput);
  recordForm.appendChild(recSellerInput);
  recordForm.appendChild(recBtn);
  recordView.appendChild(recordForm);
  el.appendChild(recordView);

  function renderPlanetOptions(planets, selected) {
    clearChildren(planetSelect);
    for (let i = 0; i < planets.length; i += 1) {
      const p = planets[i];
      const optEl = makeEl(doc, 'option', '', p);
      optEl.value = p;
      planetSelect.appendChild(optEl);
    }
    planetSelect.value = selected || 'all';
  }

  function renderHistory(snapshot) {
    clearChildren(statsContainer);
    clearChildren(listingsContainer);

    const commodities = Array.isArray(snapshot.commodities) ? snapshot.commodities : [];
    const listings = Array.isArray(snapshot.listings) ? snapshot.listings : [];

    if (commodities.length === 0) {
      statsContainer.appendChild(makeEl(doc, 'p', 'bpt-empty', 'No active market history.'));
      return;
    }

    for (let i = 0; i < commodities.length; i += 1) {
      const s = commodities[i];
      if (!s || typeof s !== 'object') continue;
      const card = makeEl(doc, 'article', 'bpt-stat-card');
      setData(card, 'commodity', s.commodity);
      card.appendChild(makeEl(doc, 'h3', 'bpt-stat-title', `${s.label} (${s.commodity})`));
      card.appendChild(
        makeEl(
          doc,
          'div',
          'bpt-stat-metrics',
          `n=${s.count} | min ${formatCredits(s.min)} | max ${formatCredits(s.max)} | mean ${formatCredits(s.mean)} | median ${formatCredits(s.median)} | EMA ${formatNumber(s.ema)} | Δ ${formatPct(s.pctChangeVsBaseline)} | spread ${formatCredits(s.spread)} | trend ${s.trendDirection}`,
        ),
      );
      statsContainer.appendChild(card);
    }

    for (let i = 0; i < listings.length; i += 1) {
      const item = listings[i];
      if (!item || typeof item !== 'object') continue;
      const row = makeEl(doc, 'div', 'bpt-listing-row');
      setData(row, 'listingId', item.id);
      row.appendChild(
        makeEl(
          doc,
          'span',
          'bpt-listing-text',
          `${item.label} | ${item.planet} | ${formatCredits(item.price)} x${item.quantity}${item.seller ? ` | ${item.seller}` : ''}`,
        ),
      );
      listingsContainer.appendChild(row);
    }
  }

  function renderAlerts(snapshot) {
    clearChildren(activeRulesList);
    clearChildren(triggeredList);

    const alerts = Array.isArray(snapshot.alerts) ? snapshot.alerts : [];
    const triggeredAlerts = Array.isArray(snapshot.triggeredAlerts) ? snapshot.triggeredAlerts : [];

    const rulesHeading = makeEl(doc, 'h3', 'bpt-subheading', `Alert Rules (${alerts.length})`);
    activeRulesList.appendChild(rulesHeading);

    if (alerts.length === 0) {
      activeRulesList.appendChild(makeEl(doc, 'p', 'bpt-empty', 'No alert rules configured.'));
    } else {
      for (let i = 0; i < alerts.length; i += 1) {
        const rule = alerts[i];
        if (!rule || typeof rule !== 'object') continue;
        const row = makeEl(doc, 'div', 'bpt-rule-row');
        setData(row, 'alertId', rule.id);
        row.appendChild(
          makeEl(
            doc,
            'span',
            'bpt-rule-text',
            `${rule.commodity} (${rule.planet}) ${rule.rule} ${rule.threshold}`,
          ),
        );
        const removeBtn = makeEl(doc, 'button', 'bpt-btn bpt-btn-sm', 'Remove');
        removeBtn.type = 'button';
        setData(removeBtn, 'role', 'remove-alert-btn');
        setData(removeBtn, 'alertId', rule.id);
        listen(
          removeBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.removePriceAlert !== 'function') return;
            runtime.removePriceAlert(rule.id);
          },
          dynamicCleanups,
        );
        row.appendChild(removeBtn);
        activeRulesList.appendChild(row);
      }
    }

    const trigHeading = makeEl(
      doc,
      'h3',
      'bpt-subheading',
      `Triggered Alerts (${triggeredAlerts.length})`,
    );
    triggeredList.appendChild(trigHeading);

    if (triggeredAlerts.length === 0) {
      triggeredList.appendChild(makeEl(doc, 'p', 'bpt-empty', 'No triggered alerts.'));
    } else {
      for (let i = 0; i < triggeredAlerts.length; i += 1) {
        const trig = triggeredAlerts[i];
        if (!trig || typeof trig !== 'object') continue;
        const row = makeEl(doc, 'div', 'bpt-triggered-row');
        setData(row, 'triggerId', trig.id);
        row.appendChild(
          makeEl(
            doc,
            'span',
            'bpt-triggered-text',
            `${trig.label} @ ${formatCredits(trig.price)} (${trig.planet}, ${trig.rule} ${trig.threshold})`,
          ),
        );
        const ackBtn = makeEl(
          doc,
          'button',
          'bpt-btn bpt-btn-sm',
          trig.acknowledged ? 'Acknowledged' : 'Acknowledge',
        );
        ackBtn.type = 'button';
        ackBtn.disabled = Boolean(trig.acknowledged);
        setData(ackBtn, 'role', 'ack-alert-btn');
        setData(ackBtn, 'triggerId', trig.id);
        listen(
          ackBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.acknowledgeAlert !== 'function') return;
            runtime.acknowledgeAlert(trig.id);
          },
          dynamicCleanups,
        );
        row.appendChild(ackBtn);
        triggeredList.appendChild(row);
      }
    }
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;
    clearDynamicListeners();

    const summary = snapshot.summary && typeof snapshot.summary === 'object' ? snapshot.summary : {};
    const planets = Array.isArray(snapshot.planets) ? snapshot.planets : ['all'];
    const filters = snapshot.filters && typeof snapshot.filters === 'object' ? snapshot.filters : {};
    alertBadge.textContent = `${summary.unacknowledgedAlertCount ?? 0} unread / ${summary.triggeredAlertCount ?? 0} alerts`;
    renderPlanetOptions(planets, filters.planet || 'all');
    commodityFilterInput.value = typeof filters.commodity === 'string' ? filters.commodity : '';

    for (const [id, btn] of tabButtons.entries()) {
      const isActive = id === activeTab;
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      }
      setData(btn, 'active', isActive ? 'true' : 'false');
    }

    historyView.hidden = activeTab !== 'history';
    alertsView.hidden = activeTab !== 'alerts';
    recordView.hidden = activeTab !== 'record';

    renderHistory(snapshot);
    renderAlerts(snapshot);
  }

  function update(snapshot) {
    if (destroyed) return;
    const next = snapshot === undefined
      ? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null)
      : snapshot;
    if (next && typeof next === 'object' && !Array.isArray(next)) render(next);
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
  update();

  return Object.freeze({ el, update, destroy });
}
