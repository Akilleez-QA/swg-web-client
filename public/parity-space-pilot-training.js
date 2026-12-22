// Pure-DOM JTL Pilot Certification XP Tree & Squadron Planner panel.
// Zero external dependencies; strictly uses safe DOM APIs and textContent.

const TABS = Object.freeze([
  Object.freeze({ id: 'tree', label: 'Pilot Tree' }),
  Object.freeze({ id: 'ships', label: 'Ship Unlocks' }),
  Object.freeze({ id: 'xp', label: 'XP Summary' }),
]);

const SHIP_FILTERS = Object.freeze([
  Object.freeze({ id: 'all', label: 'All Ships' }),
  Object.freeze({ id: 'unlocked', label: 'Unlocked' }),
  Object.freeze({ id: 'pob', label: 'POB Only' }),
]);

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

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function fmtInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.round(value));
}

function fmtPct(ratio) {
  const clamped = typeof ratio === 'number' && Number.isFinite(ratio)
    ? Math.max(0, Math.min(1, ratio))
    : 0;
  return `${Math.round(clamped * 100)}%`;
}

/**
 * Mounts a pure-DOM tabbed panel for the SWG Source JTL Pilot Certification XP Tree & Squadron Planner.
 *
 * Returns frozen: { el, update(snapshot), destroy() }
 */
export function mountSpacePilotTrainingPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpacePilotTrainingPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const bindings = [];
  let dynamicBindings = [];
  let destroyed = false;
  let activeTab = TABS[0].id;
  let shipFilter = SHIP_FILTERS[0].id;
  let latestSnapshot = null;

  function on(target, eventName, handler, bucket = bindings) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { target, eventName, handler } = bucket[i];
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    bucket.length = 0;
  }

  const el = makeEl(doc, 'section', 'parity-space-pilot-training-panel');
  el.dataset = el.dataset ?? {};
  el.dataset.parityFeature = 'space-pilot-training';
  el.setAttribute('data-parity-panel', 'space-pilot-training');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-spt-header');
  const titleEl = makeEl(doc, 'h2', 'parity-spt-title', options.title ?? 'JTL Pilot Training & Squadron Planner');
  const trackEl = makeEl(doc, 'div', 'parity-spt-track', 'Track: -');
  const masterBadgeEl = makeEl(doc, 'span', 'parity-spt-master-badge', 'In Training');
  const xpBadgeEl = makeEl(doc, 'div', 'parity-spt-xp-badge', 'XP Remaining: 0');
  header.appendChild(titleEl);
  header.appendChild(trackEl);
  header.appendChild(masterBadgeEl);
  header.appendChild(xpBadgeEl);
  el.appendChild(header);

  // --- Feedback banner ---
  const feedbackEl = makeEl(doc, 'div', 'parity-spt-feedback', '');
  feedbackEl.setAttribute('role', 'status');
  feedbackEl.setAttribute('data-tone', 'info');
  el.appendChild(feedbackEl);

  function setFeedback(text, tone = 'info') {
    feedbackEl.textContent = String(text ?? '');
    feedbackEl.setAttribute('data-tone', tone);
  }

  // --- Global Controls Bar ---
  const controlsBar = makeEl(doc, 'div', 'parity-spt-controls');
  const factionLabel = makeEl(doc, 'label', 'parity-spt-label', 'Faction');
  const factionSelect = makeEl(doc, 'select', 'parity-spt-faction-select');
  factionSelect.setAttribute('data-control', 'faction');
  factionLabel.appendChild(factionSelect);

  const squadronLabel = makeEl(doc, 'label', 'parity-spt-label', 'Squadron');
  const squadronSelect = makeEl(doc, 'select', 'parity-spt-squadron-select');
  squadronSelect.setAttribute('data-control', 'squadron');
  squadronLabel.appendChild(squadronSelect);

  const xpInput = makeEl(doc, 'input', 'parity-spt-xp-input');
  xpInput.setAttribute('type', 'number');
  xpInput.setAttribute('data-control', 'xp-amount');
  xpInput.value = '10000';

  const grantXpBtn = makeEl(doc, 'button', 'parity-spt-btn', 'Add XP');
  grantXpBtn.setAttribute('type', 'button');
  grantXpBtn.setAttribute('data-action', 'add-xp');

  const resetAllBtn = makeEl(doc, 'button', 'parity-spt-btn', 'Reset Planner');
  resetAllBtn.setAttribute('type', 'button');
  resetAllBtn.setAttribute('data-action', 'reset-all');

  controlsBar.appendChild(factionLabel);
  controlsBar.appendChild(squadronLabel);
  controlsBar.appendChild(xpInput);
  controlsBar.appendChild(grantXpBtn);
  controlsBar.appendChild(resetAllBtn);
  el.appendChild(controlsBar);

  on(factionSelect, 'change', () => {
    if (destroyed || !runtime?.selectFaction) return;
    const res = runtime.selectFaction(factionSelect.value);
    if (res && res.ok) {
      setFeedback(
        res.removedNodeIds?.length
          ? `Switched faction to ${res.factionId} (respecced ${res.removedNodeIds.length} node(s), refunded ${fmtInt(res.refunded)} XP).`
          : `Active faction set to ${res.factionId}.`,
        'ok',
      );
    } else {
      setFeedback(res?.message ?? 'Unable to switch faction.', 'error');
    }
  });

  on(squadronSelect, 'change', () => {
    if (destroyed || !runtime?.selectSquadron) return;
    const res = runtime.selectSquadron(squadronSelect.value);
    if (res && res.ok) {
      setFeedback(`Assigned to squadron ${res.squadronId}.`, 'ok');
    } else {
      setFeedback(res?.message ?? 'Unable to switch squadron.', 'error');
    }
  });

  on(grantXpBtn, 'click', () => {
    if (destroyed || !runtime?.addSpaceXp) return;
    const amount = Number(xpInput.value);
    const res = runtime.addSpaceXp(amount, 'planner_grant');
    if (res && res.ok) {
      setFeedback(
        res.capped
          ? `Granted ${fmtInt(res.added)} Space XP (pool cap reached).`
          : `Granted ${fmtInt(res.added)} Space XP.`,
        'ok',
      );
    } else {
      setFeedback(res?.message ?? 'Invalid XP grant amount.', 'error');
    }
  });

  on(resetAllBtn, 'click', () => {
    if (destroyed || !runtime?.reset) return;
    runtime.reset();
    setFeedback('Pilot training planner reset.', 'info');
  });

  // --- Tabs ---
  const tabBar = makeEl(doc, 'nav', 'parity-spt-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'parity-spt-tab', tab.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab', tab.id);
    btn.setAttribute('aria-selected', tab.id === activeTab ? 'true' : 'false');
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);

    on(btn, 'click', () => {
      if (destroyed) return;
      setActiveTab(tab.id);
    });
  }
  el.appendChild(tabBar);

  function setActiveTab(tabId) {
    activeTab = tabId;
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === tabId;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      const panel = tabPanels.get(id);
      if (panel) {
        panel.hidden = !selected;
        panel.setAttribute('data-active', selected ? 'true' : 'false');
      }
    }
  }

  // --- Tab 1: Pilot Tree ---
  const treePanel = makeEl(doc, 'div', 'parity-spt-tabpanel');
  treePanel.setAttribute('role', 'tabpanel');
  treePanel.setAttribute('data-tabpanel', 'tree');
  const treeBranchesEl = makeEl(doc, 'div', 'parity-spt-branches');
  const masterSlotEl = makeEl(doc, 'div', 'parity-spt-master-slot');
  treePanel.appendChild(treeBranchesEl);
  treePanel.appendChild(masterSlotEl);
  tabPanels.set('tree', treePanel);
  el.appendChild(treePanel);

  // --- Tab 2: Ship Unlocks ---
  const shipsPanel = makeEl(doc, 'div', 'parity-spt-tabpanel');
  shipsPanel.setAttribute('role', 'tabpanel');
  shipsPanel.setAttribute('data-tabpanel', 'ships');
  const shipSummaryEl = makeEl(doc, 'div', 'parity-spt-ship-summary', '');
  const shipFilterBar = makeEl(doc, 'div', 'parity-spt-ship-filters');
  const shipFilterBtns = new Map();
  for (let i = 0; i < SHIP_FILTERS.length; i += 1) {
    const f = SHIP_FILTERS[i];
    const btn = makeEl(doc, 'button', 'parity-spt-filter-btn', f.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('data-ship-filter', f.id);
    btn.setAttribute('aria-pressed', f.id === shipFilter ? 'true' : 'false');
    shipFilterBtns.set(f.id, btn);
    shipFilterBar.appendChild(btn);
    on(btn, 'click', () => {
      if (destroyed) return;
      shipFilter = f.id;
      for (const [id, b] of shipFilterBtns.entries()) {
        b.setAttribute('aria-pressed', id === shipFilter ? 'true' : 'false');
      }
      if (latestSnapshot) renderShips(latestSnapshot);
    });
  }
  const shipListEl = makeEl(doc, 'div', 'parity-spt-ship-list');
  shipsPanel.appendChild(shipSummaryEl);
  shipsPanel.appendChild(shipFilterBar);
  shipsPanel.appendChild(shipListEl);
  tabPanels.set('ships', shipsPanel);
  el.appendChild(shipsPanel);

  // --- Tab 3: XP Summary ---
  const xpPanel = makeEl(doc, 'div', 'parity-spt-tabpanel');
  xpPanel.setAttribute('role', 'tabpanel');
  xpPanel.setAttribute('data-tabpanel', 'xp');
  const xpStatsEl = makeEl(doc, 'div', 'parity-spt-xp-stats');
  const certListEl = makeEl(doc, 'div', 'parity-spt-cert-list');
  const ledgerListEl = makeEl(doc, 'div', 'parity-spt-ledger-list');
  xpPanel.appendChild(xpStatsEl);
  xpPanel.appendChild(certListEl);
  xpPanel.appendChild(ledgerListEl);
  tabPanels.set('xp', xpPanel);
  el.appendChild(xpPanel);

  function renderSelects(snapshot) {
    const factions = Array.isArray(snapshot.factions) ? snapshot.factions.filter(isRecord) : [];
    const activeFactionId = snapshot.faction?.id ?? '';
    const activeSquadronId = snapshot.squadron?.id ?? '';

    clearChildren(factionSelect);
    for (let i = 0; i < factions.length; i += 1) {
      const f = factions[i];
      const opt = makeEl(doc, 'option', '', f.label);
      opt.setAttribute('value', f.id);
      opt.value = f.id;
      if (f.id === activeFactionId) opt.selected = true;
      factionSelect.appendChild(opt);
    }
    factionSelect.value = activeFactionId;

    const currentTrack = factions.find((f) => f.id === activeFactionId);
    const squadrons = Array.isArray(currentTrack?.squadrons) ? currentTrack.squadrons.filter(isRecord) : [];
    clearChildren(squadronSelect);
    for (let i = 0; i < squadrons.length; i += 1) {
      const sq = squadrons[i];
      const opt = makeEl(doc, 'option', '', sq.name);
      opt.setAttribute('value', sq.id);
      opt.value = sq.id;
      if (sq.id === activeSquadronId) opt.selected = true;
      squadronSelect.appendChild(opt);
    }
    squadronSelect.value = activeSquadronId;
  }

  function renderNodeCard(node, isMaster = false) {
    if (!isRecord(node)) return null;
    const card = makeEl(
      doc,
      'article',
      isMaster ? 'parity-spt-node parity-spt-node-master' : 'parity-spt-node',
    );
    card.setAttribute('data-node-id', node.id);
    card.setAttribute('data-status', node.status);

    const head = makeEl(doc, 'div', 'parity-spt-node-head');
    head.appendChild(makeEl(doc, 'span', 'parity-spt-node-label', node.label));
    head.appendChild(makeEl(doc, 'span', 'parity-spt-node-tier', `T${fmtInt(node.tier)}`));
    card.appendChild(head);

    card.appendChild(makeEl(doc, 'div', 'parity-spt-node-desc', node.description));
    card.appendChild(makeEl(doc, 'div', 'parity-spt-node-cost', `Cost: ${fmtInt(node.xpCost)} XP | Status: ${node.status}`));

    if (Array.isArray(node.grantsCerts) && node.grantsCerts.length > 0) {
      card.appendChild(makeEl(doc, 'div', 'parity-spt-node-certs', `Certs: ${node.grantsCerts.join(', ')}`));
    }

    const actions = makeEl(doc, 'div', 'parity-spt-node-actions');
    const trainBtn = makeEl(doc, 'button', 'parity-spt-btn', 'Train');
    trainBtn.setAttribute('type', 'button');
    trainBtn.setAttribute('data-action', 'train');
    trainBtn.setAttribute('data-node-id', node.id);
    trainBtn.disabled = !node.canTrain;
    on(
      trainBtn,
      'click',
      () => {
        if (destroyed || !runtime?.trainNode) return;
        const res = runtime.trainNode(node.id);
        if (res && res.ok) {
          setFeedback(`Trained ${node.label} (-${fmtInt(res.xpCost)} XP).`, 'ok');
        } else {
          setFeedback(res?.message ?? `Unable to train ${node.label}.`, 'error');
        }
      },
      dynamicBindings,
    );

    const untrainBtn = makeEl(doc, 'button', 'parity-spt-btn', 'Untrain');
    untrainBtn.setAttribute('type', 'button');
    untrainBtn.setAttribute('data-action', 'untrain');
    untrainBtn.setAttribute('data-node-id', node.id);
    untrainBtn.disabled = !node.canUntrain;
    on(
      untrainBtn,
      'click',
      () => {
        if (destroyed || !runtime?.untrainNode) return;
        const res = runtime.untrainNode(node.id);
        if (res && res.ok) {
          setFeedback(`Untrained ${node.label} (+${fmtInt(res.refunded)} XP refunded).`, 'ok');
        } else {
          setFeedback(res?.message ?? `Unable to untrain ${node.label}.`, 'error');
        }
      },
      dynamicBindings,
    );

    actions.appendChild(trainBtn);
    actions.appendChild(untrainBtn);
    card.appendChild(actions);
    return card;
  }

  function renderTree(snapshot) {
    clearChildren(treeBranchesEl);
    clearChildren(masterSlotEl);

    const branches = Array.isArray(snapshot.branches) ? snapshot.branches.filter(isRecord) : [];
    for (let i = 0; i < branches.length; i += 1) {
      const branch = branches[i];
      const col = makeEl(doc, 'section', 'parity-spt-branch');
      col.setAttribute('data-branch', branch.id);

      const bHead = makeEl(doc, 'div', 'parity-spt-branch-head');
      bHead.appendChild(makeEl(doc, 'h3', 'parity-spt-branch-title', `${branch.label} (${fmtInt(branch.trainedTier)}/${fmtInt(branch.maxTier)})`));
      const resetBtn = makeEl(doc, 'button', 'parity-spt-btn', 'Reset Branch');
      resetBtn.setAttribute('type', 'button');
      resetBtn.setAttribute('data-action', 'reset-branch');
      resetBtn.setAttribute('data-branch-id', branch.id);
      resetBtn.disabled = branch.trainedTier === 0;
      on(
        resetBtn,
        'click',
        () => {
          if (destroyed || !runtime?.resetBranch) return;
          const res = runtime.resetBranch(branch.id);
          if (res && res.ok) {
            setFeedback(`Reset ${branch.label}: removed ${res.removedNodeIds.length} node(s), refunded ${fmtInt(res.refunded)} XP.`, 'ok');
          } else {
            setFeedback(res?.message ?? `Unable to reset ${branch.label}.`, 'error');
          }
        },
        dynamicBindings,
      );
      bHead.appendChild(resetBtn);
      col.appendChild(bHead);

      const nodes = Array.isArray(branch.nodes) ? branch.nodes.filter(isRecord) : [];
      for (let j = 0; j < nodes.length; j += 1) {
        const card = renderNodeCard(nodes[j], false);
        if (card) col.appendChild(card);
      }
      treeBranchesEl.appendChild(col);
    }

    if (isRecord(snapshot.masterNode)) {
      const masterCard = renderNodeCard(snapshot.masterNode, true);
      if (masterCard) masterSlotEl.appendChild(masterCard);
    }
  }

  function renderShips(snapshot) {
    const access = isRecord(snapshot.chassisAccess) ? snapshot.chassisAccess : {};
    const wire = isRecord(snapshot.wire) ? snapshot.wire : {};
    shipSummaryEl.textContent =
      `Unlocked: ${fmtInt(access.unlockedCount)}/${fmtInt(access.totalCount)}`
      + ` | Highest Fighter: T${fmtInt(access.highestFighterTier)}`
      + ` | Highest POB: T${fmtInt(access.highestPobTier)}`
      + ` | Wire: ${wire.objectType ?? 'SHIP'}/${wire.wireTag ?? 'PIHS'}`;

    clearChildren(shipListEl);
    const entries = Array.isArray(access.entries) ? access.entries.filter(isRecord) : [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (shipFilter === 'unlocked' && !entry.accessible) continue;
      if (shipFilter === 'pob' && !entry.isPob) continue;

      const c = isRecord(entry.chassis) ? entry.chassis : {};
      const row = makeEl(doc, 'article', 'parity-spt-ship-card');
      row.setAttribute('data-chassis-id', c.id ?? '');
      row.setAttribute('data-accessible', entry.accessible ? 'true' : 'false');
      row.setAttribute('data-pob', entry.isPob ? 'true' : 'false');

      row.appendChild(makeEl(doc, 'div', 'parity-spt-ship-name', c.name ?? c.id ?? 'Unknown'));
      row.appendChild(makeEl(
        doc,
        'div',
        'parity-spt-ship-meta',
        `Tier ${fmtInt(c.tier)} | ${c.role ?? 'Starfighter'} | Crew ${fmtInt(c.crewCapacity)} | Max Mass ${fmtInt(c.maxMass)} | ${entry.objectType ?? 'SHIP'}/${entry.wireTag ?? 'PIHS'}`,
      ));

      const reqs = [];
      if (!entry.factionAllowed) reqs.push('Wrong faction');
      if (Array.isArray(entry.missingBranches)) {
        for (let j = 0; j < entry.missingBranches.length; j += 1) {
          const mb = entry.missingBranches[j];
          if (!isRecord(mb)) continue;
          reqs.push(`${mb.branch} T${fmtInt(mb.required)}`);
        }
      }
      if (entry.missingMaster) reqs.push('Master Pilot');

      row.appendChild(makeEl(
        doc,
        'div',
        'parity-spt-ship-status',
        entry.accessible ? 'Status: Unlocked' : `Status: Locked (Needs: ${reqs.join(', ')})`,
      ));
      shipListEl.appendChild(row);
    }
  }

  function renderXpSummary(snapshot) {
    const xp = isRecord(snapshot.xp) ? snapshot.xp : {};
    clearChildren(xpStatsEl);
    const statItems = [
      ['Earned XP', fmtInt(xp.earned)],
      ['Spent XP', fmtInt(xp.spent)],
      ['Forfeited XP', fmtInt(xp.forfeited)],
      ['Remaining XP', fmtInt(xp.remaining)],
      ['Tree Cost', fmtInt(xp.totalTreeCost)],
      ['Completion', fmtPct(xp.completionRatio)],
      ['Refund Rate', fmtPct(xp.refundRate)],
      ['Respecs', fmtInt(snapshot.respecCount)],
    ];
    for (let i = 0; i < statItems.length; i += 1) {
      const box = makeEl(doc, 'div', 'parity-spt-stat');
      box.appendChild(makeEl(doc, 'span', 'parity-spt-stat-label', statItems[i][0]));
      box.appendChild(makeEl(doc, 'span', 'parity-spt-stat-value', statItems[i][1]));
      xpStatsEl.appendChild(box);
    }

    clearChildren(certListEl);
    certListEl.appendChild(makeEl(doc, 'h3', 'parity-spt-subhead', 'Active Certifications'));
    const certs = Array.isArray(snapshot.certifications) ? snapshot.certifications : [];
    if (certs.length === 0) {
      certListEl.appendChild(makeEl(doc, 'div', 'parity-spt-empty', 'No certifications trained yet.'));
    } else {
      for (let i = 0; i < certs.length; i += 1) {
        certListEl.appendChild(makeEl(doc, 'div', 'parity-spt-cert-item', certs[i]));
      }
    }

    clearChildren(ledgerListEl);
    ledgerListEl.appendChild(makeEl(doc, 'h3', 'parity-spt-subhead', 'XP Ledger'));
    const ledger = Array.isArray(snapshot.xpLedger) ? snapshot.xpLedger.filter(isRecord) : [];
    if (ledger.length === 0) {
      ledgerListEl.appendChild(makeEl(doc, 'div', 'parity-spt-empty', 'No XP transactions recorded.'));
    } else {
      for (let i = ledger.length - 1; i >= 0; i -= 1) {
        const entry = ledger[i];
        const sign = entry.amount >= 0 ? '+' : '';
        const text =
          `#${fmtInt(entry.seq)} [${entry.type}] ${entry.source ?? entry.nodeId ?? entry.branchId ?? ''}`
          + ` | ${sign}${fmtInt(entry.amount)} XP`
          + (entry.forfeited ? ` (forfeited ${fmtInt(entry.forfeited)})` : '')
          + ` | Bal: ${fmtInt(entry.balanceAfter)} XP`;
        ledgerListEl.appendChild(makeEl(doc, 'div', 'parity-spt-ledger-row', text));
      }
    }
  }

  function update(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    latestSnapshot = snapshot;
    clearBucket(dynamicBindings);

    trackEl.textContent = `Track: ${snapshot.faction?.label ?? '-'} / ${snapshot.squadron?.name ?? '-'}`;
    masterBadgeEl.textContent = snapshot.isMasterPilot ? 'Master Pilot' : `Trained ${fmtInt(snapshot.trainedCount)}/${fmtInt(snapshot.totalNodes)}`;
    xpBadgeEl.textContent = `XP Remaining: ${fmtInt(snapshot.xp?.remaining)}`;

    renderSelects(snapshot);
    renderTree(snapshot);
    renderShips(snapshot);
    renderXpSummary(snapshot);
  }

  const unsubscribe = typeof runtime?.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  setActiveTab(activeTab);
  container.appendChild(el);
  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearBucket(dynamicBindings);
    clearBucket(bindings);
    if (typeof unsubscribe === 'function') unsubscribe();
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
