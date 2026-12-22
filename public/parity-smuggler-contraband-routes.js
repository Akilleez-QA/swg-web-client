// Pure-DOM Smuggler Contraband Cargo, Inspection Risk & Heat Decay Planner panel.
// Zero imports, zero unsafe sinks, XSS-safe textContent only.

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

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

const TAB_SPECS = Object.freeze([
  Object.freeze({ id: 'cargo-routes', label: 'Cargo & Routes' }),
  Object.freeze({ id: 'checkpoints-heat', label: 'Checkpoints & Heat' }),
  Object.freeze({ id: 'delivery-ledger', label: 'Delivery Ledger' }),
]);

const SLICER_RANK_CHOICES = Object.freeze([0, 1, 2, 3, 4]);

export function mountSmugglerContrabandRoutesPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  let activeTab = 'cargo-routes';
  let lastSnapshot = null;
  let destroyed = false;
  let unsubscribe = null;

  const persistentBindings = [];
  const dynamicBindings = [];

  function bind(node, event, handler, bucket = persistentBindings) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { node, event, handler } = bucket[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  const root = makeEl(doc, 'div', 'parity-smuggler-contraband-routes');
  setData(root, 'parityFeature', 'smuggler-contraband-routes');
  root.setAttribute('data-parity-feature', 'smuggler-contraband-routes');

  // Header
  const header = makeEl(doc, 'header', 'pscr-header');
  const titleEl = makeEl(doc, 'h2', 'pscr-title', opts.title || 'Smuggler Contraband Routes');
  const routeBadge = makeEl(doc, 'span', 'pscr-route-badge', '');
  setData(routeBadge, 'role', 'route-badge');
  routeBadge.setAttribute('data-role', 'route-badge');
  const heatBadge = makeEl(doc, 'span', 'pscr-heat-badge', 'Heat 0/100');
  setData(heatBadge, 'role', 'heat-badge');
  heatBadge.setAttribute('data-role', 'heat-badge');
  header.appendChild(titleEl);
  header.appendChild(routeBadge);
  header.appendChild(heatBadge);
  root.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pscr-tabs');
  setData(tabBar, 'role', 'tab-bar');
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', 'Smuggler Contraband Routes Views');
  const tabButtons = new Map();

  for (let i = 0; i < TAB_SPECS.length; i += 1) {
    const spec = TAB_SPECS[i];
    const btn = makeEl(doc, 'button', 'pscr-tab', spec.label);
    btn.type = 'button';
    setData(btn, 'action', 'switch-tab');
    setData(btn, 'tabId', spec.id);
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab-id', spec.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = spec.id;
      if (lastSnapshot) render(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(spec.id, btn);
  }
  root.appendChild(tabBar);

  // Body viewport
  const body = makeEl(doc, 'section', 'pscr-body');
  setData(body, 'role', 'tab-body');
  root.appendChild(body);

  function renderCargoRoutesTab(snap) {
    const bay = snap.bay && typeof snap.bay === 'object'
      ? snap.bay
      : { usedWeight: 0, maxWeight: 50, usedSlots: 0, maxSlots: 6, totalUnits: 0 };
    const econ = snap.economics && typeof snap.economics === 'object'
      ? snap.economics
      : {
      grossPayout: 0,
      cargoCost: 0,
      fuelCost: 0,
      bribeCost: 0,
      finesPaid: 0,
      seizureLoss: 0,
      netProfit: 0,
      riskAdjustedEv: 0,
      effectiveRiskPct: 0,
    };

    const summaryBox = makeEl(doc, 'div', 'pscr-summary');
    const baySummary = makeEl(
      doc,
      'p',
      'pscr-bay-summary',
      `Cargo Bay: ${bay.usedWeight}/${bay.maxWeight} wt | Slots: ${bay.usedSlots}/${bay.maxSlots} | Units: ${bay.totalUnits}`,
    );
    setData(baySummary, 'role', 'bay-summary');
    const econSummary = makeEl(
      doc,
      'p',
      'pscr-econ-summary',
      `Gross: ${econ.grossPayout} cr | Cost: ${econ.cargoCost + econ.fuelCost + econ.bribeCost} cr | Net: ${econ.netProfit} cr | EV: ${econ.riskAdjustedEv} cr | Risk: ${econ.effectiveRiskPct}%`,
    );
    setData(econSummary, 'role', 'econ-summary');
    summaryBox.appendChild(baySummary);
    summaryBox.appendChild(econSummary);

    const deliverBtn = makeEl(doc, 'button', 'pscr-deliver-btn', 'Complete Delivery');
    deliverBtn.type = 'button';
    deliverBtn.disabled = bay.totalUnits === 0;
    setData(deliverBtn, 'action', 'complete-delivery');
    bind(deliverBtn, 'click', () => {
      if (destroyed || typeof runtime?.completeDelivery !== 'function') return;
      runtime.completeDelivery();
    }, dynamicBindings);
    summaryBox.appendChild(deliverBtn);
    body.appendChild(summaryBox);

    // Loaded cargo list
    body.appendChild(makeEl(doc, 'h4', 'pscr-section-heading', 'Loaded Cargo'));
    const cargoList = makeEl(doc, 'ul', 'pscr-cargo-list');
    setData(cargoList, 'role', 'cargo-list');
    const cargoItems = Array.isArray(snap.cargo) ? snap.cargo : [];
    if (cargoItems.length === 0) {
      cargoList.appendChild(makeEl(doc, 'li', 'pscr-empty', 'Cargo bay is empty.'));
    } else {
      for (let i = 0; i < cargoItems.length; i += 1) {
        const item = cargoItems[i];
        if (!item || typeof item !== 'object') continue;
        const li = makeEl(doc, 'li', 'pscr-cargo-item');
        setData(li, 'role', 'cargo-item');
        setData(li, 'cargoId', item.cargoId);
        const text = makeEl(
          doc,
          'span',
          'pscr-cargo-label',
          `${item.label} [${item.category}] x${item.quantity} (${item.totalWeight} wt, risk ${item.riskRating})`,
        );
        const unloadBtn = makeEl(doc, 'button', 'pscr-unload-btn', 'Unload 1');
        unloadBtn.type = 'button';
        setData(unloadBtn, 'action', 'unload-cargo');
        setData(unloadBtn, 'cargoId', item.cargoId);
        bind(unloadBtn, 'click', () => {
          if (destroyed || typeof runtime?.unloadCargo !== 'function') return;
          runtime.unloadCargo(item.cargoId, 1);
        }, dynamicBindings);
        li.appendChild(text);
        li.appendChild(unloadBtn);
        cargoList.appendChild(li);
      }
    }
    body.appendChild(cargoList);

    // Catalog quick-load buttons
    body.appendChild(makeEl(doc, 'h4', 'pscr-section-heading', 'Contraband Catalog'));
    const catalogList = makeEl(doc, 'div', 'pscr-catalog-list');
    setData(catalogList, 'role', 'catalog-list');
    const catalog = Array.isArray(snap.catalog) ? snap.catalog : [];
    for (let i = 0; i < catalog.length; i += 1) {
      const entry = catalog[i];
      if (!entry || typeof entry !== 'object') continue;
      const btn = makeEl(
        doc,
        'button',
        'pscr-load-btn',
        `Load ${entry.label} (${entry.weight} wt, ${entry.baseCost} -> ${entry.basePayout} cr)`,
      );
      btn.type = 'button';
      setData(btn, 'action', 'load-cargo');
      setData(btn, 'cargoId', entry.id);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime?.loadCargo !== 'function') return;
        runtime.loadCargo(entry.id, 1);
      }, dynamicBindings);
      catalogList.appendChild(btn);
    }
    body.appendChild(catalogList);

    // Route selector
    body.appendChild(makeEl(doc, 'h4', 'pscr-section-heading', 'SWG Source Trade Routes'));
    const routeList = makeEl(doc, 'div', 'pscr-route-list');
    setData(routeList, 'role', 'route-list');
    const routes = Array.isArray(snap.routes) ? snap.routes : [];
    for (let i = 0; i < routes.length; i += 1) {
      const route = routes[i];
      if (!route || typeof route !== 'object') continue;
      const selected = route.id === snap.selectedRouteId;
      const btn = makeEl(
        doc,
        'button',
        selected ? 'pscr-route-btn pscr-route-selected' : 'pscr-route-btn',
        `${route.label} (${route.faction}, ${route.inspectionRiskPct}% risk, x${route.payoutMultiplier}, ${route.fuelCost} cr fuel)`,
      );
      btn.type = 'button';
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      setData(btn, 'action', 'select-route');
      setData(btn, 'routeId', route.id);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime?.selectRoute !== 'function') return;
        runtime.selectRoute(route.id);
      }, dynamicBindings);
      routeList.appendChild(btn);
    }
    body.appendChild(routeList);
  }

  function renderCheckpointsHeatTab(snap) {
    const fHeat = snap.factionHeat && typeof snap.factionHeat === 'object'
      ? snap.factionHeat
      : { imperial: 0, rebel: 0, neutral: 0 };
    const bribe = snap.bribe && typeof snap.bribe === 'object'
      ? snap.bribe
      : {
      active: false,
      activeRemainingMs: 0,
      cooldownRemainingMs: 0,
      ready: true,
      costCredits: 600,
    };
    const slicer = snap.slicer && typeof snap.slicer === 'object'
      ? snap.slicer
      : {
      rank: 0,
      label: 'Novice',
      riskReductionPct: 0,
      cooldownRemainingMs: 0,
      ready: true,
    };

    const heatBox = makeEl(doc, 'div', 'pscr-heat-box');
    const heatEl = makeEl(
      doc,
      'p',
      'pscr-heat-summary',
      `Global Heat: ${snap.heat}/${snap.maxHeat} (${snap.heatLevel}) | Effective Risk: ${snap.effectiveRiskPct}%`,
    );
    setData(heatEl, 'role', 'heat-summary');
    const factionEl = makeEl(
      doc,
      'p',
      'pscr-faction-heat',
      `Faction Heat — Imperial: ${fHeat.imperial} | Rebel: ${fHeat.rebel} | Neutral: ${fHeat.neutral}`,
    );
    setData(factionEl, 'role', 'faction-heat');
    const bribeEl = makeEl(
      doc,
      'p',
      'pscr-bribe-status',
      `Bribe: ${bribe.active ? `ACTIVE (${bribe.activeRemainingMs}ms)` : 'Inactive'} | Cooldown: ${bribe.cooldownRemainingMs}ms`,
    );
    setData(bribeEl, 'role', 'bribe-status');
    const slicerEl = makeEl(
      doc,
      'p',
      'pscr-slicer-status',
      `Slicer Rank: ${slicer.rank} (${slicer.label}, -${slicer.riskReductionPct}% risk) | Cooldown: ${slicer.cooldownRemainingMs}ms`,
    );
    setData(slicerEl, 'role', 'slicer-status');

    heatBox.appendChild(heatEl);
    heatBox.appendChild(factionEl);
    heatBox.appendChild(bribeEl);
    heatBox.appendChild(slicerEl);
    body.appendChild(heatBox);

    // Checkpoint & Bribe actions
    const actions = makeEl(doc, 'div', 'pscr-checkpoint-actions');
    const scanBtn = makeEl(doc, 'button', 'pscr-scan-btn', 'Trigger Scan Check');
    scanBtn.type = 'button';
    setData(scanBtn, 'action', 'trigger-scan');
    bind(scanBtn, 'click', () => {
      if (destroyed || typeof runtime?.triggerScanCheck !== 'function') return;
      runtime.triggerScanCheck();
    }, dynamicBindings);

    const bribeBtn = makeEl(doc, 'button', 'pscr-bribe-btn', `Activate Bribe (${bribe.costCredits} cr)`);
    bribeBtn.type = 'button';
    bribeBtn.disabled = !bribe.ready;
    setData(bribeBtn, 'action', 'activate-bribe');
    bind(bribeBtn, 'click', () => {
      if (destroyed || typeof runtime?.activateBribe !== 'function') return;
      runtime.activateBribe();
    }, dynamicBindings);

    actions.appendChild(scanBtn);
    actions.appendChild(bribeBtn);
    body.appendChild(actions);

    // Slicer rank selector
    body.appendChild(makeEl(doc, 'h4', 'pscr-section-heading', 'Slicer Rank Mitigation'));
    const slicerRow = makeEl(doc, 'div', 'pscr-slicer-row');
    setData(slicerRow, 'role', 'slicer-rank-row');
    for (let i = 0; i < SLICER_RANK_CHOICES.length; i += 1) {
      const rank = SLICER_RANK_CHOICES[i];
      const btn = makeEl(doc, 'button', 'pscr-slicer-btn', `Rank ${rank}`);
      btn.type = 'button';
      btn.disabled = !slicer.ready;
      btn.setAttribute('aria-pressed', slicer.rank === rank ? 'true' : 'false');
      setData(btn, 'action', 'set-slicer-rank');
      setData(btn, 'slicerRank', rank);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime?.setSlicerRank !== 'function') return;
        runtime.setSlicerRank(rank);
      }, dynamicBindings);
      slicerRow.appendChild(btn);
    }
    body.appendChild(slicerRow);

    // Latest scan outcome
    body.appendChild(makeEl(doc, 'h4', 'pscr-section-heading', 'Latest Checkpoint Scan'));
    if (!snap.lastScan || typeof snap.lastScan !== 'object') {
      body.appendChild(makeEl(doc, 'p', 'pscr-empty', 'No checkpoint scans recorded yet.'));
    } else {
      const s = snap.lastScan;
      const card = makeEl(
        doc,
        'p',
        'pscr-last-scan',
        `${s.checkpointLabel} — ${String(s.outcome ?? '').toUpperCase()} (roll ${s.roll} vs ${s.effectiveRiskPct}% risk, +${s.heatDelta} heat, ${s.fineApplied} cr fine)`,
      );
      setData(card, 'role', 'last-scan');
      body.appendChild(card);
    }
  }

  function renderLedgerTab(snap) {
    const st = snap.stats && typeof snap.stats === 'object'
      ? snap.stats
      : {
      deliveriesCompleted: 0,
      totalGrossPayout: 0,
      totalNetProfit: 0,
      totalFinesPaid: 0,
      totalBribesPaid: 0,
      totalScans: 0,
    };
    const statsEl = makeEl(
      doc,
      'p',
      'pscr-stats-summary',
      `Deliveries: ${st.deliveriesCompleted} | Gross: ${st.totalGrossPayout} cr | Net: ${st.totalNetProfit} cr | Fines: ${st.totalFinesPaid} cr | Bribes: ${st.totalBribesPaid} cr | Scans: ${st.totalScans}`,
    );
    setData(statsEl, 'role', 'stats-summary');
    body.appendChild(statsEl);

    const entries = Array.isArray(snap.ledger) ? snap.ledger : [];
    body.appendChild(makeEl(doc, 'h4', 'pscr-section-heading', `Delivery Ledger (${entries.length})`));
    const list = makeEl(doc, 'ul', 'pscr-ledger-list');
    setData(list, 'role', 'ledger-list');
    if (entries.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'pscr-empty', 'No completed deliveries yet.'));
    } else {
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const entry = entries[i];
        if (!entry || typeof entry !== 'object') continue;
        const noteSuffix = entry.note ? ` — ${entry.note}` : '';
        const li = makeEl(
          doc,
          'li',
          'pscr-ledger-item',
          `${entry.routeLabel} | ${entry.outcome} | ${entry.cargoUnits}u | Net: ${entry.netProfit} cr (EV ${entry.riskAdjustedEv} cr) | +${entry.heatDelta} heat${noteSuffix}`,
        );
        setData(li, 'role', 'ledger-item');
        setData(li, 'deliveryId', entry.deliveryId);
        list.appendChild(li);
      }
    }
    body.appendChild(list);
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    routeBadge.textContent = String(snapshot.route?.label ?? snapshot.selectedRouteId ?? '');
    heatBadge.textContent = `Heat ${snapshot.heat ?? 0}/${snapshot.maxHeat ?? 100}`;

    for (const [tabId, btn] of tabButtons.entries()) {
      const isActive = tabId === activeTab;
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.className = isActive ? 'pscr-tab pscr-tab-active' : 'pscr-tab';
    }

    clearBucket(dynamicBindings);
    clearChildren(body);

    if (activeTab === 'checkpoints-heat') {
      renderCheckpointsHeatTab(snapshot);
    } else if (activeTab === 'delivery-ledger') {
      renderLedgerTab(snapshot);
    } else {
      renderCargoRoutesTab(snapshot);
    }
  }

  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      render(snap);
    });
  }

  container.appendChild(root);

  if (typeof runtime?.getSnapshot === 'function') {
    render(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearBucket(dynamicBindings);
    clearBucket(persistentBindings);
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update: render,
    destroy,
  });
}
