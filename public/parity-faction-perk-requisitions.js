// Pure-DOM Faction Perk Requisitions, FP Ledger & Rank Decay panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero imports,
// zero browser globals required at module import time.

const TABS = Object.freeze([
  Object.freeze({ id: 'catalog', label: 'Requisition Catalog' }),
  Object.freeze({ id: 'quotas', label: 'Active Quotas' }),
  Object.freeze({ id: 'ledger', label: 'FP Ledger' }),
]);

const FACTIONS = Object.freeze([
  Object.freeze({ id: 'neutral', label: 'Neutral' }),
  Object.freeze({ id: 'rebel', label: 'Rebel' }),
  Object.freeze({ id: 'imperial', label: 'Imperial' }),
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

function formatPoints(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n.toLocaleString('en-US')} FP`;
}

function formatPercentFromBps(bps) {
  const n = typeof bps === 'number' && Number.isFinite(bps) ? Math.trunc(bps) : 0;
  return `${(n / 100).toFixed(n % 100 === 0 ? 0 : 1)}%`;
}

function parseSignedInt(raw) {
  const s = String(raw ?? '').trim();
  if (!/^-?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n)) return null;
  return n;
}

export function mountFactionPerkRequisitionsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountFactionPerkRequisitionsPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountFactionPerkRequisitionsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountFactionPerkRequisitionsPanel requires a runtime instance');
  }

  const staticCleanups = [];
  let dynamicCleanups = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = 'catalog';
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

  function setStatus(message, isError = false) {
    statusLine.textContent = String(message ?? '');
    setData(statusLine, 'state', isError ? 'error' : 'ok');
  }

  const el = makeEl(doc, 'div', 'parity-faction-perk-requisitions-panel');
  setData(el, 'parityFeature', 'faction-perk-requisitions');

  // Header
  const header = makeEl(doc, 'header', 'fpr-header');
  const titleEl = makeEl(doc, 'h2', 'fpr-title', options.title || 'Faction Perk Requisitions');
  const factionBadge = makeEl(doc, 'span', 'fpr-faction-badge', 'Neutral');
  setData(factionBadge, 'role', 'faction-badge');
  const rankBadge = makeEl(doc, 'span', 'fpr-rank-badge', 'Rank 0: Freelancer');
  setData(rankBadge, 'role', 'rank-badge');
  const statusLine = makeEl(doc, 'div', 'fpr-status-line', '');
  setData(statusLine, 'role', 'status-line');
  header.appendChild(titleEl);
  header.appendChild(factionBadge);
  header.appendChild(rankBadge);
  header.appendChild(statusLine);
  el.appendChild(header);

  // KPI summary row
  const kpiRow = makeEl(doc, 'div', 'fpr-kpi-row');
  const kpiPoints = makeEl(doc, 'div', 'fpr-kpi', '0 / 25,000 FP');
  setData(kpiPoints, 'role', 'kpi-points');
  const kpiDiscount = makeEl(doc, 'div', 'fpr-kpi', 'Discount: 0%');
  setData(kpiDiscount, 'role', 'kpi-discount');
  const kpiPets = makeEl(doc, 'div', 'fpr-kpi', 'Pets: 0/3');
  setData(kpiPets, 'role', 'kpi-pets');
  const kpiBases = makeEl(doc, 'div', 'fpr-kpi', 'Bases: 0/2');
  setData(kpiBases, 'role', 'kpi-bases');
  kpiRow.appendChild(kpiPoints);
  kpiRow.appendChild(kpiDiscount);
  kpiRow.appendChild(kpiPets);
  kpiRow.appendChild(kpiBases);
  el.appendChild(kpiRow);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'fpr-tabs');
  setData(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'fpr-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabState();
      if (lastSnapshot) renderBody(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Body
  const body = makeEl(doc, 'section', 'fpr-body');
  setData(body, 'role', 'panel-body');
  el.appendChild(body);

  function syncTabState() {
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      setData(btn, 'active', selected ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
    }
  }

  function renderHeaderAndKpis(snapshot) {
    const factionLabel = typeof snapshot.faction === 'string' && snapshot.faction.length > 0
      ? `${snapshot.faction.charAt(0).toUpperCase()}${snapshot.faction.slice(1)}`
      : 'Neutral';
    factionBadge.textContent = factionLabel;
    rankBadge.textContent = `Rank ${snapshot.rank ?? 0}: ${snapshot.rankTitle ?? 'Freelancer'}`;
    kpiPoints.textContent = `${formatPoints(snapshot.points)} / ${formatPoints(snapshot.maxPoints)}`;
    kpiDiscount.textContent = `Discount: ${formatPercentFromBps(snapshot.discountBps)} (${snapshot.standingTierLabel ?? 'Unproven'})`;
    const quota = snapshot.quota && typeof snapshot.quota === 'object' && !Array.isArray(snapshot.quota) ? snapshot.quota : {};
    kpiPets.textContent = `Pets: ${quota.petUsed ?? 0}/${quota.petMax ?? 0}`;
    kpiBases.textContent = `Bases: ${quota.baseUsed ?? 0}/${quota.baseMax ?? 0}`;
  }

  function renderCatalogTab(snapshot) {
    const wrap = makeEl(doc, 'div', 'fpr-catalog-tab');

    // Faction selector bar
    const factionBar = makeEl(doc, 'div', 'fpr-faction-controls');
    for (let i = 0; i < FACTIONS.length; i += 1) {
      const f = FACTIONS[i];
      const btn = makeEl(doc, 'button', 'fpr-faction-btn', f.label);
      btn.type = 'button';
      setData(btn, 'role', 'btn-faction');
      setData(btn, 'faction', f.id);
      setData(btn, 'active', snapshot.faction === f.id ? 'true' : 'false');
      listen(btn, 'click', () => {
        if (destroyed || typeof runtime.setFaction !== 'function') return;
        const res = runtime.setFaction(f.id);
        setStatus(res?.ok ? `Faction set to ${f.label}` : res?.error || 'Unable to set faction', !res?.ok);
      }, dynamicCleanups);
      factionBar.appendChild(btn);
    }
    wrap.appendChild(factionBar);

    const list = makeEl(doc, 'div', 'fpr-catalog-list');
    const items = (Array.isArray(snapshot.catalog) ? snapshot.catalog : []).filter((item) => item && typeof item === 'object');
    const filtered = snapshot.aligned
      ? items.filter((item) => item.faction === snapshot.faction)
      : items;

    if (filtered.length === 0) {
      list.appendChild(makeEl(doc, 'div', 'fpr-empty', 'No perks available.'));
    } else {
      for (let i = 0; i < filtered.length; i += 1) {
        const item = filtered[i];
        const row = makeEl(doc, 'div', 'fpr-catalog-row');
        setData(row, 'role', 'catalog-row');
        setData(row, 'itemId', item.id);

        const title = makeEl(doc, 'div', 'fpr-item-name', item.name);
        const meta = makeEl(
          doc,
          'div',
          'fpr-item-meta',
          `${item.faction} | ${item.category} | Rank ${item.minRank}+ | ${formatPoints(item.unitFinalCost)}${item.unitDiscountSaved > 0 ? ` (saved ${formatPoints(item.unitDiscountSaved)})` : ''}`,
        );
        row.appendChild(title);
        row.appendChild(meta);

        if (item.quotaKind) {
          const qInfo = makeEl(
            doc,
            'div',
            'fpr-item-quota',
            `Uses ${item.quotaSlots} ${item.quotaKind} slot${item.quotaSlots === 1 ? '' : 's'}`,
          );
          row.appendChild(qInfo);
        }

        const reqBtn = makeEl(doc, 'button', 'fpr-req-btn', item.eligible ? 'Requisition' : 'Locked');
        reqBtn.type = 'button';
        reqBtn.disabled = !item.eligible;
        setData(reqBtn, 'role', 'btn-requisition');
        setData(reqBtn, 'itemId', item.id);
        listen(reqBtn, 'click', () => {
          if (destroyed || typeof runtime.requisitionItem !== 'function') return;
          const res = runtime.requisitionItem(item.id);
          setStatus(res?.ok ? `Requisitioned ${item.name}` : res?.error || 'Requisition failed', !res?.ok);
        }, dynamicCleanups);
        row.appendChild(reqBtn);

        list.appendChild(row);
      }
    }

    wrap.appendChild(list);
    body.appendChild(wrap);
  }

  function renderQuotasTab(snapshot) {
    const wrap = makeEl(doc, 'div', 'fpr-quotas-tab');
    const quota = snapshot.quota && typeof snapshot.quota === 'object' && !Array.isArray(snapshot.quota) ? snapshot.quota : {};

    const summary = makeEl(
      doc,
      'div',
      'fpr-quota-summary',
      `Pet Quota: ${quota.petUsed ?? 0}/${quota.petMax ?? 0} (${quota.petDeployed ?? 0} deployed) | Base Quota: ${quota.baseUsed ?? 0}/${quota.baseMax ?? 0} (${quota.baseDeployed ?? 0} deployed)`,
    );
    setData(summary, 'role', 'quota-summary');
    wrap.appendChild(summary);

    const actions = makeEl(doc, 'div', 'fpr-quota-actions');
    const labelInput = makeEl(doc, 'input', 'fpr-quota-label-input');
    labelInput.type = 'text';
    labelInput.placeholder = 'Pet / squad label';
    setData(labelInput, 'role', 'input-quota-label');
    actions.appendChild(labelInput);

    const deployBtn = makeEl(doc, 'button', 'fpr-deploy-btn', 'Deploy Pet Slot');
    deployBtn.type = 'button';
    setData(deployBtn, 'role', 'btn-deploy-pet');
    listen(deployBtn, 'click', () => {
      if (destroyed || typeof runtime.deployPetQuota !== 'function') return;
      const res = runtime.deployPetQuota({
        kind: 'pet',
        slots: 1,
        label: labelInput.value || 'Faction Escort',
      });
      setStatus(res?.ok ? `Deployed ${res.entry?.name ?? 'pet slot'}` : res?.error || 'Deploy failed', !res?.ok);
    }, dynamicCleanups);
    actions.appendChild(deployBtn);
    wrap.appendChild(actions);

    const list = makeEl(doc, 'div', 'fpr-quota-list');
    const entries = (Array.isArray(quota.entries) ? quota.entries : []).filter((e) => e && typeof e === 'object');
    if (entries.length === 0) {
      list.appendChild(makeEl(doc, 'div', 'fpr-empty', 'No active pet or base quotas.'));
    } else {
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const row = makeEl(doc, 'div', 'fpr-quota-row');
        setData(row, 'role', 'quota-row');
        setData(row, 'quotaId', entry.id);

        const text = makeEl(
          doc,
          'span',
          'fpr-quota-text',
          `${entry.name} [${entry.kind} x${entry.slots}] - ${entry.deployed ? 'Deployed' : 'In Storage'}`,
        );
        row.appendChild(text);

        if (!entry.deployed) {
          const depRowBtn = makeEl(doc, 'button', 'fpr-row-deploy-btn', 'Deploy');
          depRowBtn.type = 'button';
          setData(depRowBtn, 'role', 'btn-deploy-entry');
          setData(depRowBtn, 'quotaId', entry.id);
          listen(depRowBtn, 'click', () => {
            if (destroyed || typeof runtime.deployPetQuota !== 'function') return;
            const res = runtime.deployPetQuota(entry.id);
            setStatus(res?.ok ? `Deployed ${entry.name}` : res?.error || 'Deploy failed', !res?.ok);
          }, dynamicCleanups);
          row.appendChild(depRowBtn);
        }

        const relBtn = makeEl(doc, 'button', 'fpr-row-release-btn', 'Release');
        relBtn.type = 'button';
        setData(relBtn, 'role', 'btn-release-quota');
        setData(relBtn, 'quotaId', entry.id);
        listen(relBtn, 'click', () => {
          if (destroyed || typeof runtime.releasePetQuota !== 'function') return;
          const res = runtime.releasePetQuota(entry.id);
          setStatus(res?.ok ? `Released ${entry.name}` : res?.error || 'Release failed', !res?.ok);
        }, dynamicCleanups);
        row.appendChild(relBtn);

        list.appendChild(row);
      }
    }

    wrap.appendChild(list);
    body.appendChild(wrap);
  }

  function renderLedgerTab(snapshot) {
    const wrap = makeEl(doc, 'div', 'fpr-ledger-tab');
    const totals = snapshot.ledgerTotals && typeof snapshot.ledgerTotals === 'object' && !Array.isArray(snapshot.ledgerTotals)
      ? snapshot.ledgerTotals
      : {};

    const balanceRow = makeEl(doc, 'div', 'fpr-ledger-summary');
    const badge = makeEl(doc, 'span', 'fpr-conservation-badge', totals.balanced ? 'Balanced' : 'Imbalanced');
    setData(badge, 'role', 'conservation-badge');
    const stats = makeEl(
      doc,
      'span',
      'fpr-ledger-totals',
      `Earned: ${formatPoints(totals.earned)} | Spent: ${formatPoints(totals.spent)} | Decayed: ${formatPoints(totals.decayed)} | Clamped: ${formatPoints(totals.clamped)}`,
    );
    balanceRow.appendChild(badge);
    balanceRow.appendChild(stats);
    wrap.appendChild(balanceRow);

    const controls = makeEl(doc, 'div', 'fpr-ledger-controls');
    const deltaInput = makeEl(doc, 'input', 'fpr-delta-input');
    deltaInput.type = 'text';
    deltaInput.placeholder = 'FP delta (e.g. 500)';
    setData(deltaInput, 'role', 'input-fp-delta');
    controls.appendChild(deltaInput);

    const reasonInput = makeEl(doc, 'input', 'fpr-reason-input');
    reasonInput.type = 'text';
    reasonInput.placeholder = 'Ledger reason';
    setData(reasonInput, 'role', 'input-fp-reason');
    controls.appendChild(reasonInput);

    const adjBtn = makeEl(doc, 'button', 'fpr-adjust-btn', 'Adjust FP');
    adjBtn.type = 'button';
    setData(adjBtn, 'role', 'btn-adjust-fp');
    listen(adjBtn, 'click', () => {
      if (destroyed || typeof runtime.adjustPoints !== 'function') return;
      const parsed = parseSignedInt(deltaInput.value);
      if (parsed === null) {
        setStatus('Enter a valid integer FP delta', true);
        return;
      }
      const res = runtime.adjustPoints(parsed, reasonInput.value || 'Panel adjustment');
      setStatus(res?.ok ? `Adjusted FP by ${res.appliedDelta}` : res?.error || 'Adjust failed', !res?.ok);
    }, dynamicCleanups);
    controls.appendChild(adjBtn);

    const decayBtn = makeEl(doc, 'button', 'fpr-decay-btn', 'Apply Decay Tick');
    decayBtn.type = 'button';
    setData(decayBtn, 'role', 'btn-decay-tick');
    listen(decayBtn, 'click', () => {
      if (destroyed || typeof runtime.applyDecayTick !== 'function') return;
      const res = runtime.applyDecayTick();
      setStatus(res?.ok ? `Decay applied: -${res.decayed} FP` : res?.error || 'Decay failed', !res?.ok);
    }, dynamicCleanups);
    controls.appendChild(decayBtn);

    wrap.appendChild(controls);

    const list = makeEl(doc, 'div', 'fpr-ledger-list');
    const entries = (Array.isArray(snapshot.ledger) ? snapshot.ledger : []).filter((e) => e && typeof e === 'object');
    if (entries.length === 0) {
      list.appendChild(makeEl(doc, 'div', 'fpr-empty', 'No FP ledger entries yet.'));
    } else {
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const row = makeEl(
          doc,
          'div',
          'fpr-ledger-row',
          `#${entry.seq} [${entry.type}] ${entry.delta >= 0 ? '+' : ''}${entry.delta} FP | Bal: ${entry.balanceAfter} | ${entry.reason}`,
        );
        setData(row, 'role', 'ledger-row');
        list.appendChild(row);
      }
    }

    wrap.appendChild(list);
    body.appendChild(wrap);
  }

  function renderBody(snapshot) {
    clearDynamicListeners();
    clearChildren(body);
    if (activeTab === 'catalog') renderCatalogTab(snapshot);
    else if (activeTab === 'quotas') renderQuotasTab(snapshot);
    else renderLedgerTab(snapshot);
  }

  function update(snapshot) {
    if (destroyed) return;
    if (!snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    syncTabState();
    renderHeaderAndKpis(snapshot);
    renderBody(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    for (let i = 0; i < staticCleanups.length; i += 1) {
      staticCleanups[i]();
    }
    staticCleanups.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  } else {
    syncTabState();
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
