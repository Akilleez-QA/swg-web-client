// Pure-DOM Live Smuggler Slicing, Contraband & Lockpick Minigame panel.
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
  Object.freeze({ id: 'slice', label: 'Slice Panel' }),
  Object.freeze({ id: 'contraband', label: 'Contraband & Heat' }),
  Object.freeze({ id: 'history', label: 'History' }),
]);

const QUICK_TARGETS = Object.freeze([
  Object.freeze({ kind: 'weapon', label: 'Weapon' }),
  Object.freeze({ kind: 'armor', label: 'Armor' }),
  Object.freeze({ kind: 'container', label: 'Container' }),
  Object.freeze({ kind: 'terminal', label: 'Terminal' }),
]);

export function mountSmugglerSlicingPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  let activeTab = 'slice';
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

  const root = makeEl(doc, 'div', 'parity-smuggler-slicing');
  setData(root, 'parityFeature', 'smuggler-slicing');
  root.setAttribute('data-parity-feature', 'smuggler-slicing');

  // Header
  const header = makeEl(doc, 'header', 'pss-header');
  const titleEl = makeEl(doc, 'h2', 'pss-title', opts.title || 'Smuggler Slicing');
  const phaseBadge = makeEl(doc, 'span', 'pss-phase-badge', 'idle');
  setData(phaseBadge, 'role', 'phase-badge');
  phaseBadge.setAttribute('data-role', 'phase-badge');
  const heatBadge = makeEl(doc, 'span', 'pss-heat-badge', 'Heat 0/100');
  setData(heatBadge, 'role', 'heat-badge');
  heatBadge.setAttribute('data-role', 'heat-badge');
  header.appendChild(titleEl);
  header.appendChild(phaseBadge);
  header.appendChild(heatBadge);
  root.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pss-tabs');
  setData(tabBar, 'role', 'tab-bar');
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', 'Smuggler Slicing Views');
  const tabButtons = new Map();

  for (let i = 0; i < TAB_SPECS.length; i += 1) {
    const spec = TAB_SPECS[i];
    const btn = makeEl(doc, 'button', 'pss-tab', spec.label);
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
  const body = makeEl(doc, 'section', 'pss-body');
  setData(body, 'role', 'tab-body');
  root.appendChild(body);

  function renderSliceTab(snap) {
    // Lockout banner
    if (snap.lockedOut) {
      const banner = makeEl(
        doc,
        'div',
        'pss-lockout-banner',
        `Locked out (${snap.lockoutRemainingMs}ms remaining) — ${snap.lockoutReason || 'trap_triggered'}`,
      );
      setData(banner, 'role', 'lockout-banner');
      banner.setAttribute('role', 'alert');
      body.appendChild(banner);
    }

    const active = snap.activeSlice && typeof snap.activeSlice === 'object' && !Array.isArray(snap.activeSlice)
      ? snap.activeSlice
      : null;
    if (!active || !active.target || typeof active.target !== 'object') {
      const idleBox = makeEl(doc, 'div', 'pss-idle-box');
      const statusText = snap.lastOutcome
        ? `Last slice: ${snap.lastOutcome.label} (${snap.lastOutcome.outcome}, tier: ${snap.lastOutcome.bonusTier})`
        : 'No active slice target. Select a target to begin.';
      const statusEl = makeEl(doc, 'p', 'pss-status-text', statusText);
      setData(statusEl, 'role', 'idle-status');
      idleBox.appendChild(statusEl);

      const startRow = makeEl(doc, 'div', 'pss-start-row');
      for (let i = 0; i < QUICK_TARGETS.length; i += 1) {
        const spec = QUICK_TARGETS[i];
        const btn = makeEl(doc, 'button', 'pss-start-btn', `Slice ${spec.label}`);
        btn.type = 'button';
        btn.disabled = Boolean(snap.lockedOut);
        setData(btn, 'action', 'start-slice');
        setData(btn, 'targetKind', spec.kind);
        bind(btn, 'click', () => {
          if (destroyed || typeof runtime?.startSlice !== 'function') return;
          runtime.startSlice({ kind: spec.kind, label: `${spec.label} Target` });
        }, dynamicBindings);
        startRow.appendChild(btn);
      }
      idleBox.appendChild(startRow);
      body.appendChild(idleBox);
      return;
    }

    // Active slice summary
    const infoBox = makeEl(doc, 'div', 'pss-active-info');
    const targetTitle = makeEl(doc, 'h3', 'pss-target-title', active.target.label);
    setData(targetTitle, 'role', 'target-label');
    const targetMeta = makeEl(
      doc,
      'p',
      'pss-target-meta',
      `Kind: ${active.target.kind} | Diff: ${active.target.difficulty} | Cleared: ${active.decoyCleared}/${active.decoyTotal} | Projected Tier: ${active.projectedTier}`,
    );
    setData(targetMeta, 'role', 'target-meta');
    infoBox.appendChild(targetTitle);
    infoBox.appendChild(targetMeta);

    if (active.suiPage) {
      const suiMeta = makeEl(
        doc,
        'p',
        'pss-sui-meta',
        `SUI Page #${active.suiPage.pageId} (${active.suiPage.pageName})`,
      );
      setData(suiMeta, 'role', 'sui-meta');
      infoBox.appendChild(suiMeta);
    }
    body.appendChild(infoBox);

    // Wire buttons
    const wireHeading = makeEl(doc, 'h4', 'pss-section-heading', 'Circuit Wires');
    body.appendChild(wireHeading);
    const wireList = makeEl(doc, 'div', 'pss-wire-list');
    setData(wireList, 'role', 'wire-list');
    const wires = Array.isArray(active.wires) ? active.wires : [];
    for (let i = 0; i < wires.length; i += 1) {
      const wire = wires[i];
      const btn = makeEl(
        doc,
        'button',
        `pss-wire-btn pss-wire-${wire.state} pss-hint-${wire.hint}`,
        `${wire.label} [${wire.state} | ${wire.hint}]`,
      );
      btn.type = 'button';
      btn.disabled = wire.state !== 'intact' || snap.phase !== 'active';
      setData(btn, 'action', 'cut-wire');
      setData(btn, 'wireId', wire.id);
      setData(btn, 'wireState', wire.state);
      setData(btn, 'wireHint', wire.hint);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime?.cutWire !== 'function') return;
        runtime.cutWire(wire.id);
      }, dynamicBindings);
      wireList.appendChild(btn);
    }
    body.appendChild(wireList);

    // Precision clamps
    const clampHeading = makeEl(
      doc,
      'h4',
      'pss-section-heading',
      `Precision Clamps (${active.totalClampsUsed}/${active.maxClampsPerSlice})`,
    );
    body.appendChild(clampHeading);
    const clampList = makeEl(doc, 'div', 'pss-clamp-list');
    setData(clampList, 'role', 'clamp-list');
    const clamps = Array.isArray(snap.clamps) ? snap.clamps : [];
    for (let i = 0; i < clamps.length; i += 1) {
      const clamp = clamps[i];
      const btn = makeEl(
        doc,
        'button',
        'pss-clamp-btn',
        `${clamp.label} (${clamp.remainingUses}/${clamp.maxUses}) — ${clamp.summary}`,
      );
      btn.type = 'button';
      btn.disabled = !clamp.canApply;
      setData(btn, 'action', 'apply-clamp');
      setData(btn, 'clampId', clamp.id);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime?.applyPrecisionClamp !== 'function') return;
        runtime.applyPrecisionClamp(clamp.id);
      }, dynamicBindings);
      clampList.appendChild(btn);
    }
    body.appendChild(clampList);

    // Action controls
    const actions = makeEl(doc, 'div', 'pss-actions');
    const resolveBtn = makeEl(doc, 'button', 'pss-resolve-btn', 'Resolve Slice');
    resolveBtn.type = 'button';
    resolveBtn.disabled = !active.readyToResolve;
    setData(resolveBtn, 'action', 'resolve-slice');
    bind(resolveBtn, 'click', () => {
      if (destroyed || typeof runtime?.resolveSlice !== 'function') return;
      runtime.resolveSlice();
    }, dynamicBindings);

    const abortBtn = makeEl(doc, 'button', 'pss-abort-btn', 'Abort Slice');
    abortBtn.type = 'button';
    setData(abortBtn, 'action', 'abort-slice');
    bind(abortBtn, 'click', () => {
      if (destroyed || typeof runtime?.abortSlice !== 'function') return;
      runtime.abortSlice();
    }, dynamicBindings);

    actions.appendChild(resolveBtn);
    actions.appendChild(abortBtn);
    body.appendChild(actions);
  }

  function renderContrabandTab(snap) {
    const stats = makeEl(doc, 'div', 'pss-contraband-stats');
    const heatEl = makeEl(
      doc,
      'p',
      'pss-heat-summary',
      `Heat: ${snap.heat}/${snap.maxHeat} (${snap.heatLevel}) | Evasion Rating: ${snap.evasionRating}`,
    );
    setData(heatEl, 'role', 'heat-summary');
    const checkEl = makeEl(
      doc,
      'p',
      'pss-inspection-summary',
      `Inspections: ${snap.inspectionCount} | Evaded: ${snap.evadedCount} | Flagged: ${snap.flaggedCount}`,
    );
    setData(checkEl, 'role', 'inspection-summary');

    const toggleBtn = makeEl(
      doc,
      'button',
      'pss-faction-toggle',
      snap.factionCheck ? 'Faction Check: ON' : 'Faction Check: OFF',
    );
    toggleBtn.type = 'button';
    setData(toggleBtn, 'action', 'toggle-faction-check');
    bind(toggleBtn, 'click', () => {
      if (destroyed || typeof runtime?.setFactionCheck !== 'function') return;
      runtime.setFactionCheck(!snap.factionCheck);
    }, dynamicBindings);

    stats.appendChild(heatEl);
    stats.appendChild(checkEl);
    stats.appendChild(toggleBtn);
    body.appendChild(stats);

    const listHeading = makeEl(doc, 'h4', 'pss-section-heading', `Contraband Manifest (${snap.contrabandCount})`);
    body.appendChild(listHeading);
    const list = makeEl(doc, 'ul', 'pss-contraband-list');
    setData(list, 'role', 'contraband-list');
    const items = Array.isArray(snap.contraband) ? snap.contraband : [];
    if (items.length === 0) {
      const empty = makeEl(doc, 'li', 'pss-empty', 'No contraband recorded.');
      list.appendChild(empty);
    } else {
      for (let i = items.length - 1; i >= 0; i -= 1) {
        const item = items[i];
        const li = makeEl(
          doc,
          'li',
          'pss-contraband-item',
          `${item.label} [${item.category}] x${item.quantity} | risk ${item.riskLevel} | +${item.heatDelta} heat | ${item.outcome}`,
        );
        setData(li, 'role', 'contraband-item');
        setData(li, 'itemId', item.id);
        list.appendChild(li);
      }
    }
    body.appendChild(list);
  }

  function renderHistoryTab(snap) {
    const entries = Array.isArray(snap.history) ? snap.history : [];
    const heading = makeEl(doc, 'h4', 'pss-section-heading', `Slice History (${entries.length})`);
    body.appendChild(heading);
    const list = makeEl(doc, 'ul', 'pss-history-list');
    setData(list, 'role', 'history-list');
    if (entries.length === 0) {
      const empty = makeEl(doc, 'li', 'pss-empty', 'No completed slices yet.');
      list.appendChild(empty);
    } else {
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const h = entries[i];
        const summary = h.bonus?.summary ? ` — ${h.bonus.summary}` : '';
        const li = makeEl(
          doc,
          'li',
          'pss-history-item',
          `${h.label} (${h.kind}) | ${h.outcome} | tier: ${h.bonusTier} | cuts: ${h.wiresCut} | clamps: ${h.clampsUsed}${summary}`,
        );
        setData(li, 'role', 'history-item');
        setData(li, 'sliceId', h.sliceId);
        list.appendChild(li);
      }
    }
    body.appendChild(list);
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    phaseBadge.textContent = String(snapshot.phase ?? 'idle');
    heatBadge.textContent = `Heat ${snapshot.heat ?? 0}/${snapshot.maxHeat ?? 100}`;

    for (const [tabId, btn] of tabButtons.entries()) {
      const isActive = tabId === activeTab;
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.className = isActive ? 'pss-tab pss-tab-active' : 'pss-tab';
    }

    clearBucket(dynamicBindings);
    clearChildren(body);

    if (activeTab === 'contraband') {
      renderContrabandTab(snapshot);
    } else if (activeTab === 'history') {
      renderHistoryTab(snapshot);
    } else {
      renderSliceTab(snapshot);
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
