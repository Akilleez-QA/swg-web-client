// Pure-DOM Bazaar, Vendor & Auction Browser UI panel.
// Zero HTML-string sinks, zero dynamic code execution, zero external deps.

const DEFAULT_TABS = Object.freeze([
  Object.freeze({ id: 'myAuctions', label: 'My Auctions' }),
  Object.freeze({ id: 'bids', label: 'Bids' }),
  Object.freeze({ id: 'available', label: 'Available' }),
  Object.freeze({ id: 'vendorStock', label: 'Vendor Stock' }),
  Object.freeze({ id: 'location', label: 'Location' }),
]);

const SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'price', label: 'Price' }),
  Object.freeze({ value: 'name', label: 'Name' }),
  Object.freeze({ value: 'timeLeft', label: 'Time Left' }),
  Object.freeze({ value: 'seller', label: 'Seller' }),
  Object.freeze({ value: 'type', label: 'Type' }),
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
  if (el.dataset) {
    el.dataset[key] = String(value);
  }
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function formatCredits(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return n.toLocaleString('en-US');
}

function formatTimer(seconds) {
  const s = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.trunc(seconds) : 0;
  if (s <= 0) return '—';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function parseOptionalInt(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;
  if (!/^-?\d+$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : undefined;
}

function formatError(err) {
  if (!err) return 'Action failed.';
  if (typeof err.detail === 'string' && err.detail) return err.detail;
  if (typeof err.reason === 'string' && err.reason) return err.reason;
  if (typeof err.message === 'string' && err.message) return err.message;
  return String(err);
}

export function mountBazaarVendorPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onSendPacket = typeof opts.onSendPacket === 'function' ? opts.onSendPacket : null;
  const onBid = typeof opts.onBid === 'function' ? opts.onBid : null;
  const onBuy = typeof opts.onBuy === 'function' ? opts.onBuy : null;
  const onRetrieve = typeof opts.onRetrieve === 'function' ? opts.onRetrieve : null;
  const onSetPrice = typeof opts.onSetPrice === 'function' ? opts.onSetPrice : null;

  const root = makeEl(doc, 'div', 'parity-bazaar-vendor-panel');
  setData(root, 'parityFeature', 'bazaar-vendor');

  const staticCleanups = [];
  let dynamicCleanups = [];
  let destroyed = false;
  let lastSnapshot = null;

  function listen(el, eventName, handler, bucket = staticCleanups) {
    if (!el || typeof el.addEventListener !== 'function') return;
    el.addEventListener(eventName, handler);
    if (typeof el.removeEventListener === 'function') {
      bucket.push(() => el.removeEventListener(eventName, handler));
    }
  }

  function clearDynamicListeners() {
    for (const cleanup of dynamicCleanups) {
      cleanup();
    }
    dynamicCleanups = [];
  }

  // --- Header & Vendor Status ---
  const header = makeEl(doc, 'header', 'bv-header');
  const title = makeEl(doc, 'h2', 'bv-title', 'Bazaar & Vendor Browser');
  const vendorStatus = makeEl(doc, 'div', 'bv-vendor-status', 'No vendor connected');
  setData(vendorStatus, 'role', 'vendor-status');
  header.appendChild(title);
  header.appendChild(vendorStatus);

  // --- Tabs ---
  const tabBar = makeEl(doc, 'nav', 'bv-tabs');
  setData(tabBar, 'role', 'tab-bar');
  const tabButtons = new Map();
  for (const tab of DEFAULT_TABS) {
    const btn = makeEl(doc, 'button', 'bv-tab-btn', tab.label);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
    setData(btn, 'role', 'tab-button');
    setData(btn, 'tab', tab.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      if (runtime && typeof runtime.setTab === 'function') {
        runtime.setTab(tab.id);
      }
      setFeedback(`Switched to ${tab.label}`);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }

  // --- Search & Filter Controls ---
  const filterBar = makeEl(doc, 'div', 'bv-filter-bar');
  setData(filterBar, 'role', 'filter-bar');

  const searchInput = makeEl(doc, 'input', 'bv-search-input');
  if (typeof searchInput.setAttribute === 'function') {
    searchInput.setAttribute('type', 'text');
    searchInput.setAttribute('placeholder', 'Search items or sellers');
  }
  setData(searchInput, 'role', 'search-input');

  const categoryInput = makeEl(doc, 'input', 'bv-category-input');
  if (typeof categoryInput.setAttribute === 'function') {
    categoryInput.setAttribute('type', 'text');
    categoryInput.setAttribute('placeholder', 'Category');
  }
  setData(categoryInput, 'role', 'category-input');

  const planetInput = makeEl(doc, 'input', 'bv-planet-input');
  if (typeof planetInput.setAttribute === 'function') {
    planetInput.setAttribute('type', 'text');
    planetInput.setAttribute('placeholder', 'Planet');
  }
  setData(planetInput, 'role', 'planet-input');

  const minPriceInput = makeEl(doc, 'input', 'bv-min-price-input');
  if (typeof minPriceInput.setAttribute === 'function') {
    minPriceInput.setAttribute('type', 'number');
    minPriceInput.setAttribute('min', '0');
    minPriceInput.setAttribute('placeholder', 'Min');
  }
  setData(minPriceInput, 'role', 'min-price-input');

  const maxPriceInput = makeEl(doc, 'input', 'bv-max-price-input');
  if (typeof maxPriceInput.setAttribute === 'function') {
    maxPriceInput.setAttribute('type', 'number');
    maxPriceInput.setAttribute('min', '0');
    maxPriceInput.setAttribute('placeholder', 'Max');
  }
  setData(maxPriceInput, 'role', 'max-price-input');

  const sortSelect = makeEl(doc, 'select', 'bv-sort-select');
  setData(sortSelect, 'role', 'sort-select');
  for (const opt of SORT_OPTIONS) {
    const optEl = makeEl(doc, 'option', 'bv-sort-option', opt.label);
    optEl.value = opt.value;
    sortSelect.appendChild(optEl);
  }

  const sortDirSelect = makeEl(doc, 'select', 'bv-sort-dir');
  setData(sortDirSelect, 'role', 'sort-dir');
  const ascOpt = makeEl(doc, 'option', '', 'Asc');
  ascOpt.value = 'asc';
  const descOpt = makeEl(doc, 'option', '', 'Desc');
  descOpt.value = 'desc';
  sortDirSelect.appendChild(ascOpt);
  sortDirSelect.appendChild(descOpt);

  const instantOnlyInput = makeEl(doc, 'input', 'bv-instant-only');
  if (typeof instantOnlyInput.setAttribute === 'function') {
    instantOnlyInput.setAttribute('type', 'checkbox');
  }
  setData(instantOnlyInput, 'role', 'instant-only-input');

  const searchBtn = makeEl(doc, 'button', 'bv-search-btn', 'Search');
  if (typeof searchBtn.setAttribute === 'function') searchBtn.setAttribute('type', 'button');
  setData(searchBtn, 'role', 'search-button');

  function applyFilterFromControls() {
    if (destroyed || !runtime || typeof runtime.setSearchFilter !== 'function') return;
    const minPrice = parseOptionalInt(minPriceInput.value);
    const maxPrice = parseOptionalInt(maxPriceInput.value);
    const nextFilter = {
      query: String(searchInput.value ?? ''),
      category: String(categoryInput.value ?? ''),
      planet: String(planetInput.value ?? ''),
      instantOnly: Boolean(instantOnlyInput.checked),
      sortKey: String(sortSelect.value || 'price'),
      sortDir: sortDirSelect.value === 'desc' ? 'desc' : 'asc',
    };
    if (minPrice !== undefined) nextFilter.minPrice = minPrice;
    if (maxPrice !== undefined) nextFilter.maxPrice = maxPrice;
    runtime.setSearchFilter(nextFilter);
    if (onSendPacket && typeof runtime.buildQueryHeaders === 'function') {
      try {
        onSendPacket(runtime.buildQueryHeaders());
      } catch (err) {
        setFeedback(formatError(err));
      }
    }
  }

  listen(searchBtn, 'click', applyFilterFromControls);
  listen(sortSelect, 'change', applyFilterFromControls);
  listen(sortDirSelect, 'change', applyFilterFromControls);

  filterBar.appendChild(searchInput);
  filterBar.appendChild(categoryInput);
  filterBar.appendChild(planetInput);
  filterBar.appendChild(minPriceInput);
  filterBar.appendChild(maxPriceInput);
  filterBar.appendChild(sortSelect);
  filterBar.appendChild(sortDirSelect);
  filterBar.appendChild(instantOnlyInput);
  filterBar.appendChild(searchBtn);

  // --- Listings & Pagination ---
  const mainGrid = makeEl(doc, 'div', 'bv-main');
  const listSection = makeEl(doc, 'section', 'bv-list-section');
  const listEl = makeEl(doc, 'div', 'bv-listings');
  setData(listEl, 'role', 'listing-list');

  const pager = makeEl(doc, 'div', 'bv-pager');
  const prevBtn = makeEl(doc, 'button', 'bv-prev-page', 'Prev');
  const pageLabel = makeEl(doc, 'span', 'bv-page-label', 'Page 1 / 1');
  const nextBtn = makeEl(doc, 'button', 'bv-next-page', 'Next');
  if (typeof prevBtn.setAttribute === 'function') prevBtn.setAttribute('type', 'button');
  if (typeof nextBtn.setAttribute === 'function') nextBtn.setAttribute('type', 'button');
  setData(prevBtn, 'role', 'prev-page');
  setData(pageLabel, 'role', 'page-label');
  setData(nextBtn, 'role', 'next-page');

  listen(prevBtn, 'click', () => {
    if (destroyed || !runtime || !lastSnapshot) return;
    const cur = lastSnapshot.pageView?.page ?? 1;
    if (cur > 1 && typeof runtime.setSearchFilter === 'function') {
      runtime.setSearchFilter({ page: cur - 1 });
    }
  });
  listen(nextBtn, 'click', () => {
    if (destroyed || !runtime || !lastSnapshot) return;
    const cur = lastSnapshot.pageView?.page ?? 1;
    const total = lastSnapshot.pageView?.totalPages ?? 1;
    if (cur < total && typeof runtime.setSearchFilter === 'function') {
      runtime.setSearchFilter({ page: cur + 1 });
    }
  });

  pager.appendChild(prevBtn);
  pager.appendChild(pageLabel);
  pager.appendChild(nextBtn);
  listSection.appendChild(listEl);
  listSection.appendChild(pager);

  // --- Details & Action Forms ---
  const detailSection = makeEl(doc, 'section', 'bv-details-section');
  setData(detailSection, 'role', 'details-pane');

  const detailTitle = makeEl(doc, 'h3', 'bv-detail-title', 'Select a listing');
  setData(detailTitle, 'role', 'detail-title');
  const detailMeta = makeEl(doc, 'div', 'bv-detail-meta', '');
  setData(detailMeta, 'role', 'detail-meta');
  const detailDesc = makeEl(doc, 'p', 'bv-detail-desc', '');
  setData(detailDesc, 'role', 'detail-desc');
  const detailProps = makeEl(doc, 'ul', 'bv-detail-props');
  setData(detailProps, 'role', 'detail-props');

  // Bid / Buy form
  const bidForm = makeEl(doc, 'form', 'bv-bid-form');
  setData(bidForm, 'role', 'bid-form');
  const bidInput = makeEl(doc, 'input', 'bv-bid-input');
  if (typeof bidInput.setAttribute === 'function') {
    bidInput.setAttribute('type', 'number');
    bidInput.setAttribute('min', '1');
    bidInput.setAttribute('placeholder', 'Bid amount');
  }
  setData(bidInput, 'role', 'bid-input');
  const bidBtn = makeEl(doc, 'button', 'bv-bid-btn', 'Place Bid');
  if (typeof bidBtn.setAttribute === 'function') bidBtn.setAttribute('type', 'button');
  setData(bidBtn, 'role', 'bid-button');
  const buyBtn = makeEl(doc, 'button', 'bv-buy-btn', 'Buy Now');
  if (typeof buyBtn.setAttribute === 'function') buyBtn.setAttribute('type', 'button');
  setData(buyBtn, 'role', 'buy-button');
  bidForm.appendChild(bidInput);
  bidForm.appendChild(bidBtn);
  bidForm.appendChild(buyBtn);

  // Vendor set-price form
  const priceForm = makeEl(doc, 'form', 'bv-vendor-price-form');
  setData(priceForm, 'role', 'vendor-price-form');
  const priceInput = makeEl(doc, 'input', 'bv-price-input');
  if (typeof priceInput.setAttribute === 'function') {
    priceInput.setAttribute('type', 'number');
    priceInput.setAttribute('min', '1');
    priceInput.setAttribute('placeholder', 'Vendor price');
  }
  setData(priceInput, 'role', 'vendor-price-input');
  const setPriceBtn = makeEl(doc, 'button', 'bv-set-price-btn', 'Set Price');
  if (typeof setPriceBtn.setAttribute === 'function') setPriceBtn.setAttribute('type', 'button');
  setData(setPriceBtn, 'role', 'set-price-button');
  priceForm.appendChild(priceInput);
  priceForm.appendChild(setPriceBtn);

  // Retrieve action
  const retrieveBtn = makeEl(doc, 'button', 'bv-retrieve-btn', 'Retrieve Item');
  if (typeof retrieveBtn.setAttribute === 'function') retrieveBtn.setAttribute('type', 'button');
  setData(retrieveBtn, 'role', 'retrieve-button');

  const feedback = makeEl(doc, 'div', 'bv-feedback', '');
  setData(feedback, 'role', 'feedback');

  function setFeedback(text) {
    feedback.textContent = String(text ?? '');
  }

  listen(bidForm, 'submit', (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
  });
  listen(priceForm, 'submit', (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
  });

  listen(bidBtn, 'click', () => {
    if (destroyed || !runtime) return;
    const selected = lastSnapshot?.selectedListing;
    if (!selected) {
      setFeedback('Select a listing first.');
      return;
    }
    const amount = parseOptionalInt(bidInput.value);
    if (amount === undefined || amount <= 0) {
      setFeedback('Enter a positive integer bid amount.');
      return;
    }
    try {
      const pkt = runtime.buildBid(selected.itemId, amount);
      if (onBid) onBid(selected.itemId, amount, pkt);
      if (onSendPacket) onSendPacket(pkt);
      setFeedback(`Bid submitted: ${formatCredits(amount)} cr`);
    } catch (err) {
      setFeedback(formatError(err));
    }
  });

  listen(buyBtn, 'click', () => {
    if (destroyed || !runtime) return;
    const selected = lastSnapshot?.selectedListing;
    if (!selected) {
      setFeedback('Select a listing first.');
      return;
    }
    const buyout = selected.buyoutPrice ?? selected.price;
    try {
      const pkt = runtime.buildBid(selected.itemId, buyout, { instantBuy: true });
      if (onBuy) onBuy(selected.itemId, buyout, pkt);
      if (onSendPacket) onSendPacket(pkt);
      setFeedback(`Instant buy submitted: ${formatCredits(buyout)} cr`);
    } catch (err) {
      setFeedback(formatError(err));
    }
  });

  listen(setPriceBtn, 'click', () => {
    if (destroyed || !runtime) return;
    const selected = lastSnapshot?.selectedListing;
    if (!selected) {
      setFeedback('Select a listing first.');
      return;
    }
    const nextPrice = parseOptionalInt(priceInput.value);
    if (nextPrice === undefined || nextPrice <= 0) {
      setFeedback('Enter a positive integer vendor price.');
      return;
    }
    try {
      const res = runtime.buildVendorSetPrice(selected.itemId, nextPrice);
      if (onSetPrice) onSetPrice(selected.itemId, nextPrice, res);
      setFeedback(`Vendor price updated: ${formatCredits(nextPrice)} cr`);
    } catch (err) {
      setFeedback(formatError(err));
    }
  });

  listen(retrieveBtn, 'click', () => {
    if (destroyed || !runtime) return;
    const selected = lastSnapshot?.selectedListing;
    if (!selected) {
      setFeedback('Select a listing first.');
      return;
    }
    try {
      const pkt = runtime.buildRetrieve(selected.itemId);
      if (onRetrieve) onRetrieve(selected.itemId, pkt);
      if (onSendPacket) onSendPacket(pkt);
      setFeedback(`Retrieve requested for ${selected.name}`);
    } catch (err) {
      setFeedback(formatError(err));
    }
  });

  detailSection.appendChild(detailTitle);
  detailSection.appendChild(detailMeta);
  detailSection.appendChild(detailDesc);
  detailSection.appendChild(detailProps);
  detailSection.appendChild(bidForm);
  detailSection.appendChild(priceForm);
  detailSection.appendChild(retrieveBtn);
  detailSection.appendChild(feedback);

  mainGrid.appendChild(listSection);
  mainGrid.appendChild(detailSection);

  root.appendChild(header);
  root.appendChild(tabBar);
  root.appendChild(filterBar);
  root.appendChild(mainGrid);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  function renderTabs(snap) {
    const activeTab = snap?.activeTab ?? 'myAuctions';
    for (const [id, btn] of tabButtons.entries()) {
      const isActive = id === activeTab;
      setData(btn, 'active', isActive ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      }
    }
  }

  function renderVendorStatus(snap) {
    const vendor = snap?.vendor && typeof snap.vendor === 'object' && !Array.isArray(snap.vendor) ? snap.vendor : {};
    const ownership = vendor.ownership && typeof vendor.ownership === 'object' && !Array.isArray(vendor.ownership)
      ? vendor.ownership
      : null;
    if (!ownership) {
      vendorStatus.textContent = `No vendor connected (Stock: ${vendor.stockCount ?? 0})`;
      return;
    }
    const role = vendor.isOwner ? 'Owner' : (ownership.ownerResultName || 'Not owner');
    const name = ownership.marketName || ownership.containerId || 'Vendor';
    vendorStatus.textContent = `${name} — ${role} | Stock: ${vendor.stockCount ?? 0} | Max page: ${ownership.maxPageSize ?? 0}`;
  }

  function renderListings(snap) {
    clearDynamicListeners();
    clearNode(listEl);

    const pv = snap?.pageView && typeof snap.pageView === 'object' && !Array.isArray(snap.pageView) ? snap.pageView : {};
    const items = (Array.isArray(pv.items) ? pv.items : []).filter((item) => item && typeof item === 'object');
    const selectedId = snap?.selectedListingId ?? null;

    pageLabel.textContent = `Page ${pv.page ?? 1} / ${pv.totalPages ?? 1} (${pv.totalItems ?? items.length} items)`;
    prevBtn.disabled = (pv.page ?? 1) <= 1;
    nextBtn.disabled = (pv.page ?? 1) >= (pv.totalPages ?? 1);

    if (items.length === 0) {
      const empty = makeEl(doc, 'div', 'bv-empty', 'No listings match current filters.');
      setData(empty, 'role', 'empty-state');
      listEl.appendChild(empty);
      return;
    }

    for (const item of items) {
      const row = makeEl(doc, 'div', 'bv-listing-row');
      setData(row, 'role', 'listing-row');
      setData(row, 'itemId', item.itemId);
      setData(row, 'selected', item.itemId === selectedId ? 'true' : 'false');

      const nameEl = makeEl(doc, 'span', 'bv-item-name', item.name);
      const sellerEl = makeEl(doc, 'span', 'bv-item-seller', item.seller);
      const priceText = item.instant
        ? `Buy: ${formatCredits(item.buyoutPrice ?? item.price)} cr`
        : `Bid: ${formatCredits(item.highBid)}${item.buyoutPrice ? ` / Buy: ${formatCredits(item.buyoutPrice)}` : ''} cr`;
      const priceEl = makeEl(doc, 'span', 'bv-item-price', priceText);
      const locEl = makeEl(doc, 'span', 'bv-item-location', item.location || item.planet || '—');
      const timeEl = makeEl(doc, 'span', 'bv-item-timer', formatTimer(item.timer));

      row.appendChild(nameEl);
      row.appendChild(sellerEl);
      row.appendChild(priceEl);
      row.appendChild(locEl);
      row.appendChild(timeEl);

      listen(row, 'click', () => {
        if (destroyed || !runtime || typeof runtime.selectListing !== 'function') return;
        runtime.selectListing(item.itemId);
      }, dynamicCleanups);

      listEl.appendChild(row);
    }
  }

  function renderDetails(snap) {
    clearNode(detailProps);
    const sel = snap?.selectedListing && typeof snap.selectedListing === 'object' && !Array.isArray(snap.selectedListing)
      ? snap.selectedListing
      : null;
    if (!sel) {
      detailTitle.textContent = 'Select a listing';
      detailMeta.textContent = '';
      detailDesc.textContent = '';
      bidBtn.disabled = true;
      buyBtn.disabled = true;
      setPriceBtn.disabled = true;
      retrieveBtn.disabled = true;
      return;
    }

    detailTitle.textContent = sel.name;
    detailMeta.textContent = `Seller: ${sel.seller} | Location: ${sel.location || sel.planet || '—'} | Status: ${sel.status} | Bid: ${formatCredits(sel.highBid)} cr${sel.buyoutPrice ? ` | Buy: ${formatCredits(sel.buyoutPrice)} cr` : ''}`;
    detailDesc.textContent = sel.details?.userDescription || 'No description available.';

    const props = (Array.isArray(sel.details?.propertyList) ? sel.details.propertyList : []).filter((p) => p && typeof p === 'object');
    for (const prop of props) {
      const li = makeEl(doc, 'li', 'bv-prop-item', `${prop.name}: ${prop.value}`);
      detailProps.appendChild(li);
    }

    bidBtn.disabled = Boolean(sel.instant);
    buyBtn.disabled = !(sel.instant || (sel.buyoutPrice && sel.buyoutPrice > 0));
    setPriceBtn.disabled = !snap?.vendor?.isOwner;
    retrieveBtn.disabled = !sel.canRetrieve;
    if (!bidInput.value) {
      bidInput.value = String(Math.max(sel.price || 0, (sel.highBid || 0) + 1, 1));
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const rawSnap = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    const snap = rawSnap && typeof rawSnap === 'object' ? rawSnap : {};
    lastSnapshot = snap;
    renderTabs(snap);
    renderVendorStatus(snap);
    renderListings(snap);
    renderDetails(snap);
  }

  let unsubscribe = null;
  if (opts.autoSubscribe !== false && runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    for (const cleanup of staticCleanups) {
      cleanup();
    }
    staticCleanups.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
