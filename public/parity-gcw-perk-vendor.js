// Pure-DOM tabbed panel for Live GCW Factional Perk Vendor, Uniforms & Contraband.
// Zero unsafe sinks (textContent / createElement / setAttribute only); zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'catalog', label: 'Catalog' }),
  Object.freeze({ id: 'purchases', label: 'Purchases' }),
]);

const REASON_LABELS = Object.freeze({
  neutral_faction: 'Align with Imperial or Rebel',
  wrong_faction: 'Opposite faction',
  requires_special_forces: 'Special Forces required',
  on_leave_restricted: 'Active duty required',
  insufficient_rank: 'Rank too low',
  insufficient_standing: 'Insufficient standing',
  below_standing_reserve: 'Below standing reserve',
});

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function capitalize(str) {
  if (typeof str !== 'string' || !str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatDutyStatus(status) {
  if (status === 'special_forces') return 'Special Forces';
  if (status === 'combatant') return 'Combatant';
  return 'On Leave';
}

export function mountGcwPerkVendorPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountGcwPerkVendorPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountGcwPerkVendorPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountGcwPerkVendorPanel requires a GCW perk vendor runtime');
  }

  const staticBindings = [];
  const dynamicBindings = [];

  function bind(node, type, handler, isDynamic = false) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, handler);
    (isDynamic ? dynamicBindings : staticBindings).push({ node, type, handler });
  }

  function clearDynamicBindings() {
    for (let i = dynamicBindings.length - 1; i >= 0; i -= 1) {
      const b = dynamicBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.handler);
      }
    }
    dynamicBindings.length = 0;
  }

  function clearAllBindings() {
    clearDynamicBindings();
    for (let i = staticBindings.length - 1; i >= 0; i -= 1) {
      const b = staticBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.handler);
      }
    }
    staticBindings.length = 0;
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'catalog';

  const el = makeEl(doc, 'div', 'parity-gcw-perk-vendor-panel');
  setData(el, 'parityFeature', 'gcw-perk-vendor');
  setAttr(el, 'data-parity-feature', 'gcw-perk-vendor');

  // Header
  const header = makeEl(doc, 'header', 'pgpv-header');
  const titleEl = makeEl(doc, 'h2', 'pgpv-title', options.title ?? 'GCW Factional Perk Vendor');
  const metaRow = makeEl(doc, 'div', 'pgpv-meta');
  const charBadge = makeEl(doc, 'span', 'pgpv-char-badge', 'Operative');
  const factionBadge = makeEl(doc, 'span', 'pgpv-faction-badge', 'Neutral');
  const rankBadge = makeEl(doc, 'span', 'pgpv-rank-badge', 'Rank 0 Civilian');
  const dutyBadge = makeEl(doc, 'span', 'pgpv-duty-badge', 'On Leave');
  const standingBadge = makeEl(doc, 'span', 'pgpv-standing-badge', 'Standing: 0 (Reserve: 0)');
  metaRow.appendChild(charBadge);
  metaRow.appendChild(factionBadge);
  metaRow.appendChild(rankBadge);
  metaRow.appendChild(dutyBadge);
  metaRow.appendChild(standingBadge);
  header.appendChild(titleEl);
  header.appendChild(metaRow);
  el.appendChild(header);

  // Filter & Status bar
  const filterBar = makeEl(doc, 'div', 'pgpv-filters');
  const catLabel = makeEl(doc, 'label', 'pgpv-filter-label', 'Category: ');
  const catSelect = makeEl(doc, 'select', 'pgpv-category-select');
  setAttr(catSelect, 'aria-label', 'Filter perks by category');
  setData(catSelect, 'control', 'category-filter');
  setAttr(catSelect, 'data-control', 'category-filter');
  catLabel.appendChild(catSelect);
  filterBar.appendChild(catLabel);

  const statusMsg = makeEl(doc, 'div', 'pgpv-status', '');
  setAttr(statusMsg, 'role', 'status');
  setData(statusMsg, 'role', 'status-message');
  setAttr(statusMsg, 'data-role', 'status-message');
  filterBar.appendChild(statusMsg);
  el.appendChild(filterBar);

  bind(catSelect, 'change', () => {
    if (destroyed) return;
    if (typeof runtime.setCategoryFilter === 'function') {
      runtime.setCategoryFilter(catSelect.value || 'all');
    }
  });

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pgpv-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pgpv-tab-btn', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'data-tab', tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabVisibility();
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Panes
  const panes = new Map();
  const catalogPane = makeEl(doc, 'section', 'pgpv-pane pgpv-pane-catalog');
  setAttr(catalogPane, 'role', 'tabpanel');
  setData(catalogPane, 'pane', 'catalog');
  setAttr(catalogPane, 'data-pane', 'catalog');
  panes.set('catalog', catalogPane);
  el.appendChild(catalogPane);

  const purchasesPane = makeEl(doc, 'section', 'pgpv-pane pgpv-pane-purchases');
  setAttr(purchasesPane, 'role', 'tabpanel');
  setData(purchasesPane, 'pane', 'purchases');
  setAttr(purchasesPane, 'data-pane', 'purchases');
  panes.set('purchases', purchasesPane);
  el.appendChild(purchasesPane);

  function syncTabVisibility() {
    for (const tab of TABS) {
      const isSelected = tab.id === activeTab;
      const btn = tabButtons.get(tab.id);
      const pane = panes.get(tab.id);
      if (btn) setAttr(btn, 'aria-selected', isSelected ? 'true' : 'false');
      if (pane) pane.hidden = !isSelected;
    }
  }

  let renderedCategoriesKey = '';

  function renderCategoryOptions(snapshot) {
    const categories = (Array.isArray(snapshot.categories) ? snapshot.categories : ['all'])
      .filter((c) => typeof c === 'string' || typeof c === 'number');
    const labels = snapshot.categoryLabels && typeof snapshot.categoryLabels === 'object' && !Array.isArray(snapshot.categoryLabels)
      ? snapshot.categoryLabels
      : {};
    const key = categories.join('|');
    if (key !== renderedCategoriesKey) {
      clearChildren(catSelect);
      for (const cat of categories) {
        const label = Object.hasOwn(labels, cat) ? labels[cat] : capitalize(cat);
        const opt = makeEl(doc, 'option', '', label);
        opt.value = String(cat);
        catSelect.appendChild(opt);
      }
      renderedCategoriesKey = key;
    }
    catSelect.value = snapshot.categoryFilter ?? 'all';
  }

  function renderCatalog(snapshot) {
    clearChildren(catalogPane);
    const items = (Array.isArray(snapshot.filteredCatalog) ? snapshot.filteredCatalog : []).filter((item) => item && typeof item === 'object');
    const labels = snapshot.categoryLabels && typeof snapshot.categoryLabels === 'object' && !Array.isArray(snapshot.categoryLabels)
      ? snapshot.categoryLabels
      : {};

    const summary = makeEl(
      doc,
      'div',
      'pgpv-section-summary',
      `Showing ${items.length} perk${items.length === 1 ? '' : 's'} (${snapshot.stats?.eligibleCount ?? 0} eligible)`,
    );
    catalogPane.appendChild(summary);

    if (items.length === 0) {
      catalogPane.appendChild(makeEl(doc, 'p', 'pgpv-empty', 'No perks match the selected category.'));
      return;
    }

    const list = makeEl(doc, 'div', 'pgpv-perk-list');
    for (const item of items) {
      const card = makeEl(
        doc,
        'article',
        `pgpv-perk-card ${item.eligible ? 'is-eligible' : 'is-locked'}`,
      );
      setData(card, 'perkId', item.id);
      setAttr(card, 'data-perk-id', item.id);

      const top = makeEl(doc, 'div', 'pgpv-perk-top');
      top.appendChild(makeEl(doc, 'h3', 'pgpv-perk-name', item.name));
      top.appendChild(makeEl(doc, 'span', 'pgpv-perk-cost', `${item.standingCost} standing`));
      card.appendChild(top);

      const tags = makeEl(doc, 'div', 'pgpv-perk-tags');
      tags.appendChild(makeEl(doc, 'span', 'pgpv-tag', capitalize(item.faction)));
      const catLabel = typeof item.category === 'string' && Object.hasOwn(labels, item.category) ? labels[item.category] : item.category;
      tags.appendChild(makeEl(doc, 'span', 'pgpv-tag', catLabel));
      tags.appendChild(makeEl(doc, 'span', 'pgpv-tag', `Rank ${item.minRank}+`));
      if (item.requiresSpecialForces) {
        tags.appendChild(makeEl(doc, 'span', 'pgpv-tag pgpv-tag-sf', 'Special Forces'));
      } else if (!item.onLeaveAllowed) {
        tags.appendChild(makeEl(doc, 'span', 'pgpv-tag pgpv-tag-duty', 'Active Duty'));
      }
      if (item.contraband) {
        tags.appendChild(makeEl(doc, 'span', 'pgpv-tag pgpv-tag-contraband', 'Contraband'));
      }
      card.appendChild(tags);

      if (item.description) {
        card.appendChild(makeEl(doc, 'p', 'pgpv-perk-desc', item.description));
      }

      const actions = makeEl(doc, 'div', 'pgpv-perk-actions');
      if (!item.eligible && item.ineligibleReason) {
        const reasonText = typeof item.ineligibleReason === 'string' && Object.hasOwn(REASON_LABELS, item.ineligibleReason)
          ? REASON_LABELS[item.ineligibleReason]
          : item.ineligibleReason;
        actions.appendChild(makeEl(doc, 'span', 'pgpv-lock-reason', reasonText));
      }

      const buyBtn = makeEl(doc, 'button', 'pgpv-btn pgpv-btn-buy', 'Buy');
      setAttr(buyBtn, 'type', 'button');
      setData(buyBtn, 'buyPerk', item.id);
      setAttr(buyBtn, 'data-buy-perk', item.id);
      buyBtn.disabled = !item.eligible;
      if (!item.eligible) {
        setAttr(buyBtn, 'disabled', 'disabled');
      }
      bind(
        buyBtn,
        'click',
        () => {
          if (destroyed || buyBtn.disabled) return;
          if (typeof runtime.purchasePerk === 'function') {
            runtime.purchasePerk(item.id);
          }
        },
        true,
      );
      actions.appendChild(buyBtn);
      card.appendChild(actions);
      list.appendChild(card);
    }
    catalogPane.appendChild(list);
  }

  function renderPurchases(snapshot) {
    clearChildren(purchasesPane);
    const purchases = (Array.isArray(snapshot.purchases) ? snapshot.purchases : []).filter((tx) => tx && typeof tx === 'object');
    const labels = snapshot.categoryLabels && typeof snapshot.categoryLabels === 'object' && !Array.isArray(snapshot.categoryLabels)
      ? snapshot.categoryLabels
      : {};

    const summary = makeEl(
      doc,
      'div',
      'pgpv-section-summary',
      `${purchases.length} transaction${purchases.length === 1 ? '' : 's'} (Spent: ${snapshot.stats?.standingSpent ?? 0}, Refunded: ${snapshot.stats?.standingRefunded ?? 0})`,
    );
    purchasesPane.appendChild(summary);

    if (purchases.length === 0) {
      purchasesPane.appendChild(makeEl(doc, 'p', 'pgpv-empty', 'No perk purchases recorded yet.'));
      return;
    }

    const list = makeEl(doc, 'div', 'pgpv-purchase-list');
    for (const tx of purchases) {
      const row = makeEl(doc, 'article', `pgpv-purchase-row ${tx.refunded ? 'is-refunded' : 'is-active'}`);
      setData(row, 'purchaseId', tx.purchaseId);
      setAttr(row, 'data-purchase-id', tx.purchaseId);

      const top = makeEl(doc, 'div', 'pgpv-purchase-top');
      top.appendChild(makeEl(doc, 'h3', 'pgpv-purchase-name', tx.name));
      top.appendChild(makeEl(doc, 'span', 'pgpv-purchase-state', tx.refunded ? 'Refunded' : 'Active'));
      row.appendChild(top);

      const catLabel = typeof tx.category === 'string' && Object.hasOwn(labels, tx.category) ? labels[tx.category] : tx.category;
      const details = makeEl(
        doc,
        'div',
        'pgpv-purchase-details',
        `${tx.purchaseId} • ${capitalize(tx.faction)} • ${catLabel} • Cost: ${tx.standingCost} • ${tx.standingBefore} -> ${tx.standingAfter}`,
      );
      row.appendChild(details);

      if (tx.characterName) {
        row.appendChild(makeEl(doc, 'div', 'pgpv-purchase-char', `Buyer: ${tx.characterName}`));
      }

      const actions = makeEl(doc, 'div', 'pgpv-purchase-actions');
      const refundBtn = makeEl(
        doc,
        'button',
        'pgpv-btn pgpv-btn-refund',
        tx.refunded ? 'Refunded' : 'Refund',
      );
      setAttr(refundBtn, 'type', 'button');
      setData(refundBtn, 'refundPurchase', tx.purchaseId);
      setAttr(refundBtn, 'data-refund-purchase', tx.purchaseId);
      const canRefund = !tx.refunded && Boolean(tx.refundable);
      refundBtn.disabled = !canRefund;
      if (!canRefund) {
        setAttr(refundBtn, 'disabled', 'disabled');
      }
      bind(
        refundBtn,
        'click',
        () => {
          if (destroyed || refundBtn.disabled) return;
          if (typeof runtime.recordPurchaseRefund === 'function') {
            runtime.recordPurchaseRefund(tx.purchaseId);
          }
        },
        true,
      );
      actions.appendChild(refundBtn);
      row.appendChild(actions);
      list.appendChild(row);
    }
    purchasesPane.appendChild(list);
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    clearDynamicBindings();

    const p = snapshot.profile && typeof snapshot.profile === 'object' && !Array.isArray(snapshot.profile) ? snapshot.profile : {};
    charBadge.textContent = String(p.characterName ?? 'Operative');
    factionBadge.textContent = capitalize(p.faction ?? 'neutral');
    rankBadge.textContent = `Rank ${p.rank ?? 0} ${p.rankTitle ?? 'Civilian'}`;
    dutyBadge.textContent = formatDutyStatus(p.dutyStatus ?? 'on_leave');
    standingBadge.textContent = `Standing: ${p.standing ?? 0} (Reserve: ${p.minStandingReserve ?? 0})`;

    const action = snapshot.lastAction && typeof snapshot.lastAction === 'object' ? snapshot.lastAction : null;
    statusMsg.textContent = action && action.message ? String(action.message) : '';
    setData(statusMsg, 'state', action?.ok === false ? 'error' : 'ok');

    renderCategoryOptions(snapshot);
    renderCatalog(snapshot);
    renderPurchases(snapshot);
    syncTabVisibility();
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : () => {};

  container.appendChild(el);
  update(runtime.getSnapshot());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    clearAllBindings();
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof container.removeChild === 'function' && container.contains?.(el)) {
      container.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
