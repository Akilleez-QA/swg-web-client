// Pure-DOM Vendor Marketplace, Maintenance Fees & Stock Analytics panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero imports,
// zero browser globals required at module import time.

const TABS = Object.freeze([
  Object.freeze({ id: 'vendors', label: 'Vendors' }),
  Object.freeze({ id: 'inventory', label: 'Inventory & Pricing' }),
  Object.freeze({ id: 'analytics', label: 'Sales Analytics' }),
]);

const SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'name', label: 'Name' }),
  Object.freeze({ value: 'price', label: 'Price' }),
  Object.freeze({ value: 'stock', label: 'Stock' }),
  Object.freeze({ value: 'revenue', label: 'Revenue' }),
  Object.freeze({ value: 'sold', label: 'Units Sold' }),
  Object.freeze({ value: 'updated', label: 'Updated' }),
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

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampPct(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 0;
  return Math.round(Math.max(0, Math.min(1, ratio)) * 100);
}

function formatCredits(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n.toLocaleString('en-US')} cr`;
}

function formatRunway(runwayHours) {
  if (runwayHours === null || runwayHours === undefined) return 'Unlimited';
  if (typeof runwayHours !== 'number' || !Number.isFinite(runwayHours) || runwayHours <= 0) {
    return '0h (Empty)';
  }
  if (runwayHours >= 48) {
    return `${(runwayHours / 24).toFixed(1)}d`;
  }
  return `${runwayHours.toFixed(1)}h`;
}

function parsePositiveInt(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

export function mountVendorMarketplaceMgmtPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountVendorMarketplaceMgmtPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountVendorMarketplaceMgmtPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountVendorMarketplaceMgmtPanel requires a runtime instance');
  }

  const staticCleanups = [];
  let dynamicCleanups = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = 'vendors';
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

  const el = makeEl(doc, 'div', 'parity-vendor-marketplace-mgmt-panel');
  setData(el, 'parityFeature', 'vendor-marketplace-mgmt');

  // Header
  const header = makeEl(doc, 'header', 'vmm-header');
  const title = makeEl(doc, 'h2', 'vmm-title', options.title || 'Vendor Marketplace');
  const warningBadge = makeEl(doc, 'span', 'vmm-warning-badge', 'Maintenance OK');
  setData(warningBadge, 'role', 'maintenance-summary');
  const statusLine = makeEl(doc, 'div', 'vmm-status-line', '');
  setData(statusLine, 'role', 'status-line');
  header.appendChild(title);
  header.appendChild(warningBadge);
  header.appendChild(statusLine);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'vmm-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const tabDef of TABS) {
    const btn = makeEl(doc, 'button', 'vmm-tab-btn', tabDef.label);
    btn.type = 'button';
    setData(btn, 'role', 'tab');
    setData(btn, 'tab', tabDef.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tabDef.id;
      if (typeof runtime.setFilter === 'function') {
        runtime.setFilter({ tab: tabDef.id });
      }
      if (lastSnapshot) render(lastSnapshot);
    });
    tabButtons.set(tabDef.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Views
  const vendorsView = makeEl(doc, 'section', 'vmm-view vmm-view-vendors');
  setData(vendorsView, 'view', 'vendors');

  const inventoryView = makeEl(doc, 'section', 'vmm-view vmm-view-inventory');
  setData(inventoryView, 'view', 'inventory');

  const analyticsView = makeEl(doc, 'section', 'vmm-view vmm-view-analytics');
  setData(analyticsView, 'view', 'analytics');

  // Inventory filter toolbar
  const filterBar = makeEl(doc, 'div', 'vmm-filter-bar');
  const searchInput = makeEl(doc, 'input', 'vmm-search-input');
  searchInput.type = 'text';
  if (typeof searchInput.setAttribute === 'function') {
    searchInput.setAttribute('placeholder', 'Filter items...');
  }
  setData(searchInput, 'role', 'search-input');

  const categorySelect = makeEl(doc, 'select', 'vmm-category-select');
  setData(categorySelect, 'role', 'category-select');

  const sortSelect = makeEl(doc, 'select', 'vmm-sort-select');
  setData(sortSelect, 'role', 'sort-select');
  for (const opt of SORT_OPTIONS) {
    const optEl = makeEl(doc, 'option', '', opt.label);
    optEl.value = opt.value;
    sortSelect.appendChild(optEl);
  }

  const capSummary = makeEl(doc, 'div', 'vmm-cap-summary', 'Listings: 0 / 0');
  setData(capSummary, 'role', 'listing-cap');

  const inventoryList = makeEl(doc, 'div', 'vmm-inventory-list');
  setData(inventoryList, 'role', 'inventory-list');

  listen(searchInput, 'input', () => {
    if (destroyed || typeof runtime.setFilter !== 'function') return;
    runtime.setFilter({ search: searchInput.value ?? '' });
  });
  listen(categorySelect, 'change', () => {
    if (destroyed || typeof runtime.setFilter !== 'function') return;
    runtime.setFilter({ category: categorySelect.value || 'all' });
  });
  listen(sortSelect, 'change', () => {
    if (destroyed || typeof runtime.setFilter !== 'function') return;
    runtime.setFilter({ sortBy: sortSelect.value || 'name' });
  });

  filterBar.appendChild(searchInput);
  filterBar.appendChild(categorySelect);
  filterBar.appendChild(sortSelect);
  inventoryView.appendChild(filterBar);
  inventoryView.appendChild(capSummary);
  inventoryView.appendChild(inventoryList);

  const vendorsList = makeEl(doc, 'div', 'vmm-vendors-list');
  setData(vendorsList, 'role', 'vendors-list');
  vendorsView.appendChild(vendorsList);

  const analyticsBody = makeEl(doc, 'div', 'vmm-analytics-body');
  setData(analyticsBody, 'role', 'analytics-body');
  analyticsView.appendChild(analyticsBody);

  el.appendChild(vendorsView);
  el.appendChild(inventoryView);
  el.appendChild(analyticsView);
  container.appendChild(el);

  function setStatus(text, isError = false) {
    statusLine.textContent = String(text ?? '');
    setData(statusLine, 'error', isError ? 'true' : 'false');
  }

  function renderVendors(snapshot) {
    clearChildren(vendorsList);
    const list = Array.isArray(snapshot.filteredVendors) ? snapshot.filteredVendors.filter(isRecord) : [];
    if (list.length === 0) {
      vendorsList.appendChild(makeEl(doc, 'p', 'vmm-empty', 'No vendors registered.'));
      return;
    }

    for (const v of list) {
      const card = makeEl(doc, 'article', 'vmm-vendor-card');
      setData(card, 'vendorId', v.id);
      setData(card, 'selected', v.id === snapshot.selectedVendorId ? 'true' : 'false');
      setData(card, 'status', v.maintenanceStatus);

      const cardHead = makeEl(doc, 'div', 'vmm-vendor-head');
      const nameEl = makeEl(doc, 'h3', 'vmm-vendor-name', v.name);
      const ownerBadge = makeEl(
        doc,
        'span',
        'vmm-owner-badge',
        v.isOwner ? 'Owner' : v.ownerResultName || 'Not Owner',
      );
      setData(ownerBadge, 'owner', v.isOwner ? 'true' : 'false');
      cardHead.appendChild(nameEl);
      cardHead.appendChild(ownerBadge);

      const meta = makeEl(
        doc,
        'div',
        'vmm-vendor-meta',
        `${v.planet} / ${v.location} · Listings: ${v.listingsCount}/${v.listingCap}`,
      );

      // Maintenance gauge
      const gaugeWrap = makeEl(doc, 'div', 'vmm-maint-gauge');
      setData(gaugeWrap, 'role', 'maintenance-gauge');
      const gaugeTrack = makeEl(doc, 'div', 'vmm-gauge-track');
      const gaugeFill = makeEl(doc, 'div', 'vmm-gauge-fill');
      const pct = clampPct(v.maintenanceRatio);
      if (gaugeFill.style) gaugeFill.style.width = `${pct}%`;
      setData(gaugeFill, 'status', v.maintenanceStatus);
      setData(gaugeFill, 'percent', pct);
      gaugeTrack.appendChild(gaugeFill);
      const gaugeLabel = makeEl(
        doc,
        'span',
        'vmm-gauge-label',
        `${formatCredits(v.maintenanceBalance)} · Runway: ${formatRunway(v.runwayHours)} (${v.maintenanceStatus})`,
      );
      gaugeWrap.appendChild(gaugeTrack);
      gaugeWrap.appendChild(gaugeLabel);

      // Actions: select + deposit maintenance
      const controls = makeEl(doc, 'div', 'vmm-vendor-controls');
      const selectBtn = makeEl(
        doc,
        'button',
        'vmm-btn-select',
        v.id === snapshot.selectedVendorId ? 'Selected' : 'Select',
      );
      selectBtn.type = 'button';
      setData(selectBtn, 'role', 'btn-select-vendor');
      setData(selectBtn, 'vendorId', v.id);
      listen(
        selectBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.selectVendor !== 'function') return;
          const res = runtime.selectVendor(v.id);
          if (res && !res.ok) setStatus(res.error, true);
          else setStatus(`Selected vendor ${v.name}`);
        },
        dynamicCleanups,
      );

      const depositInput = makeEl(doc, 'input', 'vmm-deposit-input');
      depositInput.type = 'number';
      depositInput.value = '1000';
      setData(depositInput, 'role', 'input-deposit');
      setData(depositInput, 'vendorId', v.id);

      const depositBtn = makeEl(doc, 'button', 'vmm-btn-deposit', 'Deposit');
      depositBtn.type = 'button';
      setData(depositBtn, 'role', 'btn-deposit');
      setData(depositBtn, 'vendorId', v.id);
      listen(
        depositBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.depositMaintenance !== 'function') return;
          const amount = parsePositiveInt(depositInput.value);
          if (amount === null) {
            setStatus('Deposit amount must be a positive integer.', true);
            return;
          }
          const res = runtime.depositMaintenance(v.id, amount);
          if (res && !res.ok) setStatus(res.error, true);
          else setStatus(`Deposited ${formatCredits(amount)} into ${v.name}`);
        },
        dynamicCleanups,
      );

      controls.appendChild(selectBtn);
      controls.appendChild(depositInput);
      controls.appendChild(depositBtn);

      card.appendChild(cardHead);
      card.appendChild(meta);
      card.appendChild(gaugeWrap);
      card.appendChild(controls);
      vendorsList.appendChild(card);
    }
  }

  function renderInventory(snapshot) {
    // Sync categories options
    clearChildren(categorySelect);
    const allOpt = makeEl(doc, 'option', '', 'All Categories');
    allOpt.value = 'all';
    categorySelect.appendChild(allOpt);
    const cats = Array.isArray(snapshot.categories) ? snapshot.categories : [];
    for (const c of cats) {
      if (c === null || c === undefined || typeof c === 'object') continue;
      const opt = makeEl(doc, 'option', '', c);
      opt.value = c;
      categorySelect.appendChild(opt);
    }
    categorySelect.value = snapshot.filter?.category || 'all';
    sortSelect.value = snapshot.filter?.sortBy || 'name';

    const sel = isRecord(snapshot.selectedVendor) ? snapshot.selectedVendor : null;
    if (sel) {
      capSummary.textContent = `${sel.name} · Listings: ${sel.listingsCount} / ${sel.listingCap} · Low Stock: ${sel.lowStockCount}`;
    } else {
      capSummary.textContent = `All Vendors · Listings: ${snapshot.analytics?.totalListings ?? 0}`;
    }

    clearChildren(inventoryList);
    const items = Array.isArray(snapshot.filteredListings) ? snapshot.filteredListings.filter(isRecord) : [];
    if (items.length === 0) {
      inventoryList.appendChild(makeEl(doc, 'p', 'vmm-empty', 'No matching inventory listings.'));
      return;
    }

    for (const item of items) {
      const row = makeEl(doc, 'div', 'vmm-item-row');
      setData(row, 'itemId', item.id);
      setData(row, 'vendorId', item.vendorId);

      const info = makeEl(doc, 'div', 'vmm-item-info');
      info.appendChild(makeEl(doc, 'strong', 'vmm-item-name', item.name));
      info.appendChild(
        makeEl(
          doc,
          'span',
          'vmm-item-meta',
          `${item.category} · Stock: ${item.stock} · Sold: ${item.unitsSold} · Rev: ${formatCredits(item.revenue)}`,
        ),
      );

      const controls = makeEl(doc, 'div', 'vmm-item-controls');
      const priceInput = makeEl(doc, 'input', 'vmm-price-input');
      priceInput.type = 'number';
      priceInput.value = String(item.price);
      setData(priceInput, 'role', 'input-price');
      setData(priceInput, 'itemId', item.id);

      const setPriceBtn = makeEl(doc, 'button', 'vmm-btn-set-price', 'Set Price');
      setPriceBtn.type = 'button';
      setData(setPriceBtn, 'role', 'btn-set-price');
      setData(setPriceBtn, 'itemId', item.id);
      listen(
        setPriceBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.setPrice !== 'function') return;
          const nextPrice = parsePositiveInt(priceInput.value);
          if (nextPrice === null) {
            setStatus('Price must be a positive integer.', true);
            return;
          }
          const res = runtime.setPrice(item.vendorId, item.id, nextPrice);
          if (res && !res.ok) setStatus(res.error, true);
          else setStatus(`Updated price for ${item.name} to ${formatCredits(nextPrice)}`);
        },
        dynamicCleanups,
      );

      const removeBtn = makeEl(doc, 'button', 'vmm-btn-remove', 'Remove');
      removeBtn.type = 'button';
      setData(removeBtn, 'role', 'btn-remove-item');
      setData(removeBtn, 'itemId', item.id);
      listen(
        removeBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.removeListing !== 'function') return;
          const res = runtime.removeListing(item.vendorId, item.id);
          if (res && !res.ok) setStatus(res.error, true);
          else setStatus(`Removed listing ${item.name}`);
        },
        dynamicCleanups,
      );

      controls.appendChild(priceInput);
      controls.appendChild(setPriceBtn);
      controls.appendChild(removeBtn);

      row.appendChild(info);
      row.appendChild(controls);
      inventoryList.appendChild(row);
    }
  }

  function renderAnalytics(snapshot) {
    clearChildren(analyticsBody);
    const a = isRecord(snapshot.analytics) ? snapshot.analytics : {};

    const kpiGrid = makeEl(doc, 'div', 'vmm-kpi-grid');
    const kpis = [
      ['Total Revenue', formatCredits(a.totalRevenue ?? 0), 'kpi-revenue'],
      ['Units Sold', String(a.totalUnitsSold ?? 0), 'kpi-units'],
      ['Sales Count', String(a.totalSalesCount ?? 0), 'kpi-sales'],
      ['Avg Order Value', formatCredits(a.averageOrderValue ?? 0), 'kpi-aov'],
    ];
    for (const [label, value, role] of kpis) {
      const card = makeEl(doc, 'div', 'vmm-kpi-card');
      setData(card, 'role', role);
      card.appendChild(makeEl(doc, 'span', 'vmm-kpi-label', label));
      card.appendChild(makeEl(doc, 'strong', 'vmm-kpi-value', value));
      kpiGrid.appendChild(card);
    }
    analyticsBody.appendChild(kpiGrid);

    const catSection = makeEl(doc, 'div', 'vmm-top-categories');
    catSection.appendChild(makeEl(doc, 'h3', 'vmm-subheading', 'Top Categories'));
    const topCats = Array.isArray(a.topCategories) ? a.topCategories.filter(isRecord) : [];
    if (topCats.length === 0) {
      catSection.appendChild(makeEl(doc, 'p', 'vmm-empty', 'No sales recorded yet.'));
    } else {
      for (const cat of topCats) {
        const row = makeEl(doc, 'div', 'vmm-cat-row');
        setData(row, 'category', cat.category);
        const pct = clampPct(cat.share);
        row.appendChild(
          makeEl(
            doc,
            'span',
            'vmm-cat-label',
            `${cat.category}: ${formatCredits(cat.revenue)} (${cat.unitsSold} units, ${pct}%)`,
          ),
        );
        const barTrack = makeEl(doc, 'div', 'vmm-cat-track');
        const barFill = makeEl(doc, 'div', 'vmm-cat-fill');
        if (barFill.style) barFill.style.width = `${pct}%`;
        barTrack.appendChild(barFill);
        row.appendChild(barTrack);
        catSection.appendChild(row);
      }
    }
    analyticsBody.appendChild(catSection);

    const salesSection = makeEl(doc, 'div', 'vmm-recent-sales');
    salesSection.appendChild(makeEl(doc, 'h3', 'vmm-subheading', 'Recent Sales'));
    const recent = Array.isArray(a.recentSales) ? a.recentSales.filter(isRecord).slice(0, 20) : [];
    if (recent.length === 0) {
      salesSection.appendChild(makeEl(doc, 'p', 'vmm-empty', 'No recent transactions.'));
    } else {
      for (const s of recent) {
        const line = makeEl(
          doc,
          'div',
          'vmm-sale-row',
          `${s.itemName} x${s.quantity} · ${formatCredits(s.totalPrice)} (${s.vendorName})`,
        );
        setData(line, 'saleId', s.id);
        salesSection.appendChild(line);
      }
    }
    analyticsBody.appendChild(salesSection);
  }

  function render(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    lastSnapshot = snapshot;
    clearDynamicListeners();

    if (snapshot.filter?.tab && tabButtons.has(snapshot.filter.tab)) {
      activeTab = snapshot.filter.tab;
    }

    const a = isRecord(snapshot.analytics) ? snapshot.analytics : {};
    const warnings = (a.warningVendorCount ?? 0) + (a.criticalVendorCount ?? 0) + (a.emptyVendorCount ?? 0);
    warningBadge.textContent =
      warnings > 0
        ? `${warnings} Vendor${warnings === 1 ? '' : 's'} Low Maintenance`
        : 'Maintenance OK';
    setData(warningBadge, 'warningCount', warnings);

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

    vendorsView.hidden = activeTab !== 'vendors';
    inventoryView.hidden = activeTab !== 'inventory';
    analyticsView.hidden = activeTab !== 'analytics';

    renderVendors(snapshot);
    renderInventory(snapshot);
    renderAnalytics(snapshot);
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
