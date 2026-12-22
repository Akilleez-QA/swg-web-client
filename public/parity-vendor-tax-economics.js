// Pure-DOM Player Vendor Maintenance, City Tax & Profit Margin Estimator panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero imports,
// zero browser globals required at module import time.

const TABS = Object.freeze([
  Object.freeze({ id: 'fleet', label: 'Vendor Fleet' }),
  Object.freeze({ id: 'margins', label: 'SKU Margins' }),
  Object.freeze({ id: 'compare', label: 'Tax Compare' }),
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
  const prefix = n < 0 ? '-' : '';
  return `${prefix}${Math.abs(n).toLocaleString('en-US')} cr`;
}

function formatPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0.0%';
  return `${value.toFixed(1)}%`;
}

function parseNonNegInt(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return n;
}

function parsePosInt(raw) {
  const n = parseNonNegInt(raw);
  return n !== null && n > 0 ? n : null;
}

export function mountVendorTaxEconomicsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountVendorTaxEconomicsPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountVendorTaxEconomicsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountVendorTaxEconomicsPanel requires a runtime instance');
  }

  const staticCleanups = [];
  let dynamicCleanups = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = 'fleet';
  let lastSnapshot = null;
  let lastComparison = null;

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

  const el = makeEl(doc, 'div', 'parity-vendor-tax-economics-panel');
  setData(el, 'parityFeature', 'vendor-tax-economics');

  // Header
  const header = makeEl(doc, 'header', 'vte-header');
  const title = makeEl(doc, 'h2', 'vte-title', options.title || 'Vendor Tax & Margin Estimator');
  const alertBadge = makeEl(doc, 'span', 'vte-alert-badge', 'All Vendors Healthy');
  setData(alertBadge, 'role', 'alert-summary');
  const statusLine = makeEl(doc, 'div', 'vte-status-line', '');
  setData(statusLine, 'role', 'status-line');
  header.appendChild(title);
  header.appendChild(alertBadge);
  header.appendChild(statusLine);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'vte-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const tabDef of TABS) {
    const btn = makeEl(doc, 'button', 'vte-tab-btn', tabDef.label);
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
  const fleetView = makeEl(doc, 'section', 'vte-view vte-view-fleet');
  setData(fleetView, 'view', 'fleet');
  const fleetKpis = makeEl(doc, 'div', 'vte-kpi-grid');
  setData(fleetKpis, 'role', 'fleet-kpis');
  const fleetList = makeEl(doc, 'div', 'vte-fleet-list');
  setData(fleetList, 'role', 'fleet-list');
  fleetView.appendChild(fleetKpis);
  fleetView.appendChild(fleetList);

  const marginsView = makeEl(doc, 'section', 'vte-view vte-view-margins');
  setData(marginsView, 'view', 'margins');
  const skuList = makeEl(doc, 'div', 'vte-sku-list');
  setData(skuList, 'role', 'sku-list');
  const ledgerWrap = makeEl(doc, 'div', 'vte-ledger-wrap');
  setData(ledgerWrap, 'role', 'sales-ledger');
  marginsView.appendChild(skuList);
  marginsView.appendChild(ledgerWrap);

  const compareView = makeEl(doc, 'section', 'vte-view vte-view-compare');
  setData(compareView, 'view', 'compare');
  const compareForm = makeEl(doc, 'div', 'vte-compare-form');
  const cmpPriceInput = makeEl(doc, 'input', 'vte-cmp-price');
  cmpPriceInput.type = 'number';
  cmpPriceInput.value = '10000';
  setData(cmpPriceInput, 'role', 'compare-price-input');
  const cmpCostInput = makeEl(doc, 'input', 'vte-cmp-cost');
  cmpCostInput.type = 'number';
  cmpCostInput.value = '5000';
  setData(cmpCostInput, 'role', 'compare-cost-input');
  const cmpDailyInput = makeEl(doc, 'input', 'vte-cmp-daily');
  cmpDailyInput.type = 'number';
  cmpDailyInput.value = '5';
  setData(cmpDailyInput, 'role', 'compare-daily-input');
  const cmpModeSelect = makeEl(doc, 'select', 'vte-cmp-mode');
  setData(cmpModeSelect, 'role', 'compare-mode-select');
  for (const [val, label] of [
    ['seller_absorbs', 'Seller Absorbs Tax'],
    ['buyer_pays', 'Buyer Pays Tax'],
  ]) {
    const optEl = makeEl(doc, 'option', '', label);
    optEl.value = val;
    cmpModeSelect.appendChild(optEl);
  }
  const cmpRunBtn = makeEl(doc, 'button', 'vte-cmp-run-btn', 'Compare Cities & Vendors');
  cmpRunBtn.type = 'button';
  setData(cmpRunBtn, 'role', 'btn-run-compare');

  compareForm.appendChild(makeEl(doc, 'label', 'vte-cmp-label', 'Price'));
  compareForm.appendChild(cmpPriceInput);
  compareForm.appendChild(makeEl(doc, 'label', 'vte-cmp-label', 'Unit Cost'));
  compareForm.appendChild(cmpCostInput);
  compareForm.appendChild(makeEl(doc, 'label', 'vte-cmp-label', 'Daily Units'));
  compareForm.appendChild(cmpDailyInput);
  compareForm.appendChild(cmpModeSelect);
  compareForm.appendChild(cmpRunBtn);

  const compareResults = makeEl(doc, 'div', 'vte-compare-results');
  setData(compareResults, 'role', 'compare-results');

  listen(cmpRunBtn, 'click', () => {
    if (destroyed || typeof runtime.compareVendors !== 'function') return;
    const unitPrice = parsePosInt(cmpPriceInput.value);
    const unitCost = parseNonNegInt(cmpCostInput.value);
    const expectedDailySales = parseNonNegInt(cmpDailyInput.value);
    if (unitPrice === null || unitCost === null || expectedDailySales === null) {
      setStatus('Comparison inputs must be valid integers (price > 0).', true);
      return;
    }
    const res = runtime.compareVendors({
      unitPrice,
      unitCost,
      expectedDailySales,
      taxMode: cmpModeSelect.value || 'seller_absorbs',
    });
    if (res && res.ok) {
      lastComparison = res;
      setStatus(`Compared ${res.vendors.length} vendors across ${res.cities.length} cities.`);
      renderCompare(lastSnapshot);
    } else if (res) {
      setStatus(res.error || 'Comparison failed.', true);
    }
  });

  compareView.appendChild(compareForm);
  compareView.appendChild(compareResults);

  el.appendChild(fleetView);
  el.appendChild(marginsView);
  el.appendChild(compareView);
  container.appendChild(el);

  function setStatus(text, isError = false) {
    statusLine.textContent = String(text ?? '');
    setData(statusLine, 'error', isError ? 'true' : 'false');
  }

  function renderFleet(snapshot) {
    clearChildren(fleetKpis);
    const t = snapshot.totals && typeof snapshot.totals === 'object' ? snapshot.totals : {};
    for (const [label, value, role] of [
      ['Vendors', String(t.vendorCount ?? 0), 'kpi-vendors'],
      ['Daily Maint', formatCredits(t.totalDailyMaintenance ?? 0), 'kpi-daily-maint'],
      ['Net Profit', formatCredits(t.lifetimeNetProfit ?? 0), 'kpi-net-profit'],
      ['Slot Alerts', String(t.slotAlertCount ?? 0), 'kpi-slot-alerts'],
    ]) {
      const card = makeEl(doc, 'div', 'vte-kpi-card');
      setData(card, 'role', role);
      card.appendChild(makeEl(doc, 'span', 'vte-kpi-label', label));
      card.appendChild(makeEl(doc, 'strong', 'vte-kpi-value', value));
      fleetKpis.appendChild(card);
    }

    clearChildren(fleetList);
    const list = Array.isArray(snapshot.vendors) ? snapshot.vendors : [];
    if (list.length === 0) {
      fleetList.appendChild(makeEl(doc, 'p', 'vte-empty', 'No vendors configured.'));
      return;
    }

    for (const v of list) {
      if (!v || typeof v !== 'object') continue;
      const card = makeEl(doc, 'article', 'vte-vendor-card');
      setData(card, 'vendorId', v.id);
      setData(card, 'tier', v.tier);
      setData(card, 'slotAlert', v.slotAlertLevel);

      const head = makeEl(doc, 'div', 'vte-vendor-head');
      head.appendChild(makeEl(doc, 'h3', 'vte-vendor-name', v.name));
      const tierBadge = makeEl(doc, 'span', 'vte-tier-badge', v.tierLabel || v.tier);
      head.appendChild(tierBadge);
      card.appendChild(head);

      const meta = makeEl(
        doc,
        'div',
        'vte-vendor-meta',
        `${v.cityLabel || v.city} (${formatPercent(v.taxPercent)} tax) · ${formatCredits(v.maintenancePerHour)}/h · ${formatCredits(v.maintenancePerDay)}/d · Fee: ${formatCredits(v.listingFee)}`,
      );
      card.appendChild(meta);

      const slotWrap = makeEl(doc, 'div', 'vte-slot-wrap');
      const slotTrack = makeEl(doc, 'div', 'vte-slot-track');
      const slotFill = makeEl(doc, 'div', 'vte-slot-fill');
      const pct = Math.max(0, Math.min(100, Math.round(v.slotUtilizationPercent ?? 0)));
      if (slotFill.style) slotFill.style.width = `${pct}%`;
      setData(slotFill, 'level', v.slotAlertLevel);
      slotTrack.appendChild(slotFill);
      const slotLabel = makeEl(
        doc,
        'span',
        'vte-slot-label',
        `Slots: ${v.usedSlots}/${v.maxSlots} (${formatPercent(v.slotUtilizationPercent)}) [${v.slotAlertLevel}]`,
      );
      slotWrap.appendChild(slotTrack);
      slotWrap.appendChild(slotLabel);
      card.appendChild(slotWrap);

      const financials = makeEl(
        doc,
        'div',
        'vte-vendor-financials',
        `Balance: ${formatCredits(v.maintenanceBalance)} · Sales: ${v.totalUnitsSold} units · Net: ${formatCredits(v.totalNetProfit)}`,
      );
      card.appendChild(financials);

      const removeBtn = makeEl(doc, 'button', 'vte-btn-remove', 'Remove Vendor');
      removeBtn.type = 'button';
      setData(removeBtn, 'role', 'btn-remove-vendor');
      setData(removeBtn, 'vendorId', v.id);
      listen(
        removeBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.removeVendorProfile !== 'function') return;
          const res = runtime.removeVendorProfile(v.id);
          if (res && !res.ok) setStatus(res.error, true);
          else setStatus(`Removed vendor ${v.name}`);
        },
        dynamicCleanups,
      );
      card.appendChild(removeBtn);

      fleetList.appendChild(card);
    }
  }

  function renderMargins(snapshot) {
    clearChildren(skuList);
    const list = Array.isArray(snapshot.skus) ? snapshot.skus : [];
    if (list.length === 0) {
      skuList.appendChild(makeEl(doc, 'p', 'vte-empty', 'No SKU margin profiles configured.'));
    } else {
      for (const s of list) {
        if (!s || typeof s !== 'object') continue;
        const row = makeEl(doc, 'article', 'vte-sku-card');
        setData(row, 'skuId', s.id);
        setData(row, 'stockStatus', s.stockStatus);
        setData(row, 'profitable', s.profitable ? 'true' : 'false');

        const head = makeEl(doc, 'div', 'vte-sku-head');
        head.appendChild(makeEl(doc, 'strong', 'vte-sku-name', s.name));
        const stockBadge = makeEl(
          doc,
          'span',
          'vte-stock-badge',
          `Stock: ${s.stock} (${s.stockStatus})`,
        );
        head.appendChild(stockBadge);
        row.appendChild(head);

        const breakEvenText = s.breakEvenUnitsPerDay === null ? 'Unprofitable' : `${s.breakEvenUnitsPerDay} units/day`;
        const mathLine = makeEl(
          doc,
          'div',
          'vte-sku-math',
          `${s.vendorName} · Price: ${formatCredits(s.unitPrice)} · Cost: ${formatCredits(s.unitCost)} · Tax: ${formatCredits(s.taxCredits)} · Fee: ${formatCredits(s.listingFee)} · Net/Unit: ${formatCredits(s.unitNetProfit)} (${formatPercent(s.marginPercent)}) · Break-even: ${breakEvenText}`,
        );
        row.appendChild(mathLine);

        const removeBtn = makeEl(doc, 'button', 'vte-btn-remove-sku', 'Remove SKU');
        removeBtn.type = 'button';
        setData(removeBtn, 'role', 'btn-remove-sku');
        setData(removeBtn, 'skuId', s.id);
        listen(
          removeBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.removeSkuMargin !== 'function') return;
            const res = runtime.removeSkuMargin(s.id);
            if (res && !res.ok) setStatus(res.error, true);
            else setStatus(`Removed SKU ${s.name}`);
          },
          dynamicCleanups,
        );
        row.appendChild(removeBtn);
        skuList.appendChild(row);
      }
    }

    clearChildren(ledgerWrap);
    ledgerWrap.appendChild(makeEl(doc, 'h3', 'vte-subheading', 'Sales Ledger'));
    const entries = Array.isArray(snapshot.ledger) ? snapshot.ledger.slice(0, 20) : [];
    if (entries.length === 0) {
      ledgerWrap.appendChild(makeEl(doc, 'p', 'vte-empty', 'No sales recorded yet.'));
    } else {
      for (const e of entries) {
        if (!e || typeof e !== 'object') continue;
        const line = makeEl(
          doc,
          'div',
          'vte-ledger-row',
          `${e.skuName} x${e.quantity} · ${e.buyerName} @ ${e.vendorName} · Tax: ${formatCredits(e.taxCredits)} · Net: ${formatCredits(e.netProfit)}`,
        );
        setData(line, 'saleId', e.id);
        ledgerWrap.appendChild(line);
      }
    }
  }

  function renderCompare(snapshot) {
    clearChildren(compareResults);
    const cmp = lastComparison ?? (snapshot?.comparison && typeof snapshot.comparison === 'object' ? snapshot.comparison : null);
    if (!cmp) {
      compareResults.appendChild(makeEl(doc, 'p', 'vte-empty', 'Enter price and cost to compare cities and vendors.'));
      return;
    }

    const summary = makeEl(
      doc,
      'div',
      'vte-cmp-summary',
      `Best Vendor: ${cmp.bestVendorId ?? 'none'} · Best City: ${cmp.bestCityId ?? 'none'} · Mode: ${cmp.taxMode}`,
    );
    setData(summary, 'role', 'compare-summary');
    compareResults.appendChild(summary);

    const cityHeading = makeEl(doc, 'h3', 'vte-subheading', 'City Tax Matrix');
    compareResults.appendChild(cityHeading);
    const cityRows = Array.isArray(cmp.cities) ? cmp.cities : [];
    if (cityRows.length === 0) {
      compareResults.appendChild(makeEl(doc, 'p', 'vte-empty', 'No cities registered.'));
    } else {
      for (const c of cityRows) {
        if (!c || typeof c !== 'object') continue;
        const be = c.breakEvenUnitsPerDay === null ? 'N/A' : `${c.breakEvenUnitsPerDay}/d`;
        const row = makeEl(
          doc,
          'div',
          'vte-cmp-row',
          `#${c.rank} ${c.label} (${formatPercent(c.taxPercent)}) · Tax: ${formatCredits(c.taxCredits)} · Net/Unit: ${formatCredits(c.unitNetProfit)} · BE: ${be} · Daily Net: ${formatCredits(c.dailyProfitAtExpectedSales)}`,
        );
        setData(row, 'role', 'compare-city-row');
        setData(row, 'cityId', c.cityId);
        compareResults.appendChild(row);
      }
    }

    const vendorHeading = makeEl(doc, 'h3', 'vte-subheading', 'Vendor Matrix');
    compareResults.appendChild(vendorHeading);
    const vendorRows = Array.isArray(cmp.vendors) ? cmp.vendors : [];
    if (vendorRows.length === 0) {
      compareResults.appendChild(makeEl(doc, 'p', 'vte-empty', 'No vendors registered.'));
    } else {
      for (const v of vendorRows) {
        if (!v || typeof v !== 'object') continue;
        const be = v.breakEvenUnitsPerDay === null ? 'N/A' : `${v.breakEvenUnitsPerDay}/d`;
        const row = makeEl(
          doc,
          'div',
          'vte-cmp-row',
          `#${v.rank} ${v.vendorName} [${v.tierLabel}] @ ${v.cityLabel} (${formatPercent(v.taxPercent)}) · Net/Unit: ${formatCredits(v.unitNetProfit)} · BE: ${be}`,
        );
        setData(row, 'role', 'compare-vendor-row');
        setData(row, 'vendorId', v.vendorId);
        compareResults.appendChild(row);
      }
    }
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    clearDynamicListeners();

    const t = snapshot.totals && typeof snapshot.totals === 'object' ? snapshot.totals : {};
    const totalAlerts = (t.slotAlertCount ?? 0) + (t.restockAlertCount ?? 0);
    alertBadge.textContent =
      totalAlerts > 0
        ? `${totalAlerts} Alert${totalAlerts === 1 ? '' : 's'} (Slots: ${t.slotAlertCount ?? 0}, Restock: ${t.restockAlertCount ?? 0})`
        : 'All Vendors Healthy';
    setData(alertBadge, 'alertCount', totalAlerts);

    if (snapshot.lastError?.error) {
      setStatus(snapshot.lastError.error, true);
    }

    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      setData(btn, 'active', selected ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
    }

    fleetView.hidden = activeTab !== 'fleet';
    marginsView.hidden = activeTab !== 'margins';
    compareView.hidden = activeTab !== 'compare';

    renderFleet(snapshot);
    renderMargins(snapshot);
    renderCompare(snapshot);
  }

  function update(snapshot) {
    if (destroyed) return;
    render(snapshot ?? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null));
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

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  return Object.freeze({ el, update, destroy });
}
