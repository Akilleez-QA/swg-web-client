// Pure-DOM JTL Reverse Engineering, Part Comparison & Chassis Blueprints panel.
// Zero unsafe sinks; strictly uses DOM APIs (createElement / textContent / setAttribute).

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

function formatNum(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
}

function formatDeltaBadge(delta, decimals = 0) {
  if (typeof delta !== 'number' || !Number.isFinite(delta) || delta === 0) return '0';
  const sign = delta > 0 ? '+' : '';
  return `${sign}${formatNum(delta, decimals)}`;
}

function safeText(value, fallback = '') {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function filterObjs(list) {
  return Array.isArray(list) ? list.filter(isObj) : [];
}

const TABS = Object.freeze([
  Object.freeze({ id: 're', label: 'RE Workbench' }),
  Object.freeze({ id: 'compare', label: 'Part Compare' }),
  Object.freeze({ id: 'blueprints', label: 'Chassis Blueprints' }),
]);

export function mountSpaceChassisBlueprintsPanel(container, runtime, opts = {}) {
  const doc = container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceChassisBlueprintsPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const baseListeners = [];
  let reRowListeners = [];
  let bpBtnListeners = [];
  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 're';
  let feedbackText = '';
  let feedbackOk = true;
  let renderedCompareKey = '';
  let renderedBpKey = '';

  function on(target, eventName, handler, bucket = baseListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (const { target, eventName, handler } of bucket) {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    bucket.length = 0;
  }

  const el = makeEl(doc, 'section', 'parity-scb-panel');
  el.dataset.parityFeature = 'space-chassis-blueprints';
  el.setAttribute('data-parity-feature', 'space-chassis-blueprints');
  el.setAttribute('data-parity-panel', 'space-chassis-blueprints');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-scb-header');
  const titleEl = makeEl(doc, 'h2', 'parity-scb-title', options.title ?? 'Space RE, Compare & Chassis Blueprints');
  const statusEl = makeEl(doc, 'div', 'parity-scb-status', 'Ready');
  statusEl.setAttribute('data-scb-role', 'status');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  el.appendChild(header);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'parity-scb-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabState() {
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const pane = tabPanels.get(tab.id);
      const isActive = tab.id === activeTab;
      if (btn) {
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        btn.setAttribute('data-active', isActive ? 'true' : 'false');
      }
      if (pane) {
        pane.setAttribute('data-active', isActive ? 'true' : 'false');
        if (isActive) {
          if (typeof pane.removeAttribute === 'function') pane.removeAttribute('hidden');
          pane.hidden = false;
        } else {
          pane.setAttribute('hidden', 'hidden');
          pane.hidden = true;
        }
      }
    }
    el.setAttribute('data-active-tab', activeTab);
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'parity-scb-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-scb-tab', tab.id);
    on(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      applyTabState();
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // --- Tab 1: RE Workbench ---
  const rePane = makeEl(doc, 'div', 'parity-scb-pane parity-scb-pane-re');
  rePane.setAttribute('role', 'tabpanel');
  rePane.setAttribute('data-scb-panel', 're');
  tabPanels.set('re', rePane);

  const reControls = makeEl(doc, 'div', 'parity-scb-re-controls');
  const reLevelLabel = makeEl(doc, 'label', 'parity-scb-label', 'RE Level: ');
  const reLevelSelect = makeEl(doc, 'select', 'parity-scb-select');
  reLevelSelect.setAttribute('data-scb-control', 're-level');
  for (let lvl = 1; lvl <= 10; lvl += 1) {
    const opt = makeEl(doc, 'option', null, `Level ${lvl} (${lvl + 1} bits)`);
    opt.value = String(lvl);
    reLevelSelect.appendChild(opt);
  }
  on(reLevelSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setReLevel !== 'function') return;
    const nextLvl = Number.parseInt(reLevelSelect.value, 10);
    const res = runtime.setReLevel(nextLvl);
    if (!res?.ok) {
      feedbackOk = false;
      feedbackText = safeText(res?.error ?? res?.code, 'Invalid RE level');
      renderFeedback();
    } else {
      feedbackOk = true;
      feedbackText = `Target RE Level set to ${nextLvl}`;
      renderFeedback();
    }
  });
  reLevelLabel.appendChild(reLevelSelect);
  reControls.appendChild(reLevelLabel);

  const combineBtn = makeEl(doc, 'button', 'parity-scb-btn parity-scb-btn-primary', 'Combine RE Bits');
  combineBtn.type = 'button';
  combineBtn.setAttribute('data-scb-action', 'combine');
  on(combineBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.commitReCombine !== 'function') return;
    const res = runtime.commitReCombine();
    if (res?.ok) {
      feedbackOk = true;
      feedbackText = `Synthesized ${safeText(res.part?.name, 'RE part')}`;
      renderFeedback();
    } else {
      feedbackOk = false;
      feedbackText = safeText(res?.error ?? res?.code, 'RE combine blocked');
      renderFeedback();
    }
  });
  reControls.appendChild(combineBtn);

  const resetBtn = makeEl(doc, 'button', 'parity-scb-btn', 'Reset');
  resetBtn.type = 'button';
  resetBtn.setAttribute('data-scb-action', 'reset');
  on(resetBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.reset !== 'function') return;
    runtime.reset();
    feedbackOk = true;
    feedbackText = 'Workbench reset.';
    renderFeedback();
  });
  reControls.appendChild(resetBtn);
  rePane.appendChild(reControls);

  const reBadgeBar = makeEl(doc, 'div', 'parity-scb-re-meta');
  const bitBadge = makeEl(doc, 'span', 'parity-scb-badge', 'Bits: 0 / 2');
  bitBadge.setAttribute('data-scb-role', 'bit-badge');
  const bonusBadge = makeEl(doc, 'span', 'parity-scb-badge', 'Bonus: +3%');
  bonusBadge.setAttribute('data-scb-role', 'bonus-badge');
  const feedbackEl = makeEl(doc, 'div', 'parity-scb-feedback', '');
  feedbackEl.setAttribute('data-scb-role', 'feedback');
  reBadgeBar.appendChild(bitBadge);
  reBadgeBar.appendChild(bonusBadge);
  rePane.appendChild(reBadgeBar);
  rePane.appendChild(feedbackEl);

  const previewCard = makeEl(doc, 'div', 'parity-scb-card');
  previewCard.setAttribute('data-scb-section', 're-preview');
  const previewTitle = makeEl(doc, 'h3', 'parity-scb-subtitle', 'RE Output Preview');
  const previewBody = makeEl(doc, 'div', 'parity-scb-preview-body', 'Select matching parts to preview RE output.');
  previewBody.setAttribute('data-scb-role', 're-preview-body');
  previewCard.appendChild(previewTitle);
  previewCard.appendChild(previewBody);
  rePane.appendChild(previewCard);

  const partsHeading = makeEl(doc, 'h3', 'parity-scb-subtitle', 'Available Ship Parts');
  rePane.appendChild(partsHeading);
  const partsList = makeEl(doc, 'div', 'parity-scb-parts-list');
  partsList.setAttribute('data-scb-section', 'parts-list');
  rePane.appendChild(partsList);

  const historyHeading = makeEl(doc, 'h3', 'parity-scb-subtitle', 'RE Combine History');
  rePane.appendChild(historyHeading);
  const historyList = makeEl(doc, 'ul', 'parity-scb-history');
  historyList.setAttribute('data-scb-section', 're-history');
  rePane.appendChild(historyList);
  el.appendChild(rePane);

  // --- Tab 2: Part Compare ---
  const comparePane = makeEl(doc, 'div', 'parity-scb-pane parity-scb-pane-compare');
  comparePane.setAttribute('role', 'tabpanel');
  comparePane.setAttribute('data-scb-panel', 'compare');
  tabPanels.set('compare', comparePane);

  const compareControls = makeEl(doc, 'div', 'parity-scb-compare-controls');
  const labelA = makeEl(doc, 'label', 'parity-scb-label', 'Part A: ');
  const selectA = makeEl(doc, 'select', 'parity-scb-select');
  selectA.setAttribute('data-scb-control', 'compare-a');
  labelA.appendChild(selectA);

  const labelB = makeEl(doc, 'label', 'parity-scb-label', 'Part B: ');
  const selectB = makeEl(doc, 'select', 'parity-scb-select');
  selectB.setAttribute('data-scb-control', 'compare-b');
  labelB.appendChild(selectB);

  function triggerCompareChange() {
    if (destroyed || !runtime || typeof runtime.setComparePair !== 'function') return;
    if (!selectA.value || !selectB.value) return;
    runtime.setComparePair(selectA.value, selectB.value);
  }
  on(selectA, 'change', triggerCompareChange);
  on(selectB, 'change', triggerCompareChange);

  compareControls.appendChild(labelA);
  compareControls.appendChild(labelB);
  comparePane.appendChild(compareControls);

  const compareSummary = makeEl(doc, 'div', 'parity-scb-compare-summary', 'No parts selected');
  compareSummary.setAttribute('data-scb-role', 'compare-summary');
  comparePane.appendChild(compareSummary);

  const compareTable = makeEl(doc, 'table', 'parity-scb-table');
  const thead = makeEl(doc, 'thead');
  const headRow = makeEl(doc, 'tr');
  for (const col of ['Stat', 'Part A', 'Part B', 'Diff (B-A)']) {
    headRow.appendChild(makeEl(doc, 'th', null, col));
  }
  thead.appendChild(headRow);
  const compareTbody = makeEl(doc, 'tbody');
  compareTbody.setAttribute('data-scb-section', 'compare-rows');
  compareTable.appendChild(thead);
  compareTable.appendChild(compareTbody);
  comparePane.appendChild(compareTable);

  const fitSummary = makeEl(doc, 'div', 'parity-scb-fit-summary');
  fitSummary.setAttribute('data-scb-section', 'compare-fit');
  comparePane.appendChild(fitSummary);
  el.appendChild(comparePane);

  // --- Tab 3: Chassis Blueprints ---
  const bpPane = makeEl(doc, 'div', 'parity-scb-pane parity-scb-pane-blueprints');
  bpPane.setAttribute('role', 'tabpanel');
  bpPane.setAttribute('data-scb-panel', 'blueprints');
  tabPanels.set('blueprints', bpPane);

  const bpListWrap = makeEl(doc, 'div', 'parity-scb-bp-list');
  bpListWrap.setAttribute('data-scb-section', 'blueprint-list');
  bpPane.appendChild(bpListWrap);

  const bpDetail = makeEl(doc, 'div', 'parity-scb-card');
  bpDetail.setAttribute('data-scb-section', 'blueprint-detail');
  const bpTitle = makeEl(doc, 'h3', 'parity-scb-subtitle', 'Blueprint Details');
  const bpStats = makeEl(doc, 'div', 'parity-scb-bp-stats', '');
  bpStats.setAttribute('data-scb-role', 'bp-stats');
  const bpCertsHeading = makeEl(doc, 'h4', 'parity-scb-subheading', 'Required Certifications');
  const bpCertsList = makeEl(doc, 'ul', 'parity-scb-list');
  bpCertsList.setAttribute('data-scb-section', 'bp-certs');
  const bpMatsHeading = makeEl(doc, 'h4', 'parity-scb-subheading', 'Bill of Materials');
  const bpMatsList = makeEl(doc, 'ul', 'parity-scb-list');
  bpMatsList.setAttribute('data-scb-section', 'bp-materials');

  bpDetail.appendChild(bpTitle);
  bpDetail.appendChild(bpStats);
  bpDetail.appendChild(bpCertsHeading);
  bpDetail.appendChild(bpCertsList);
  bpDetail.appendChild(bpMatsHeading);
  bpDetail.appendChild(bpMatsList);
  bpPane.appendChild(bpDetail);
  el.appendChild(bpPane);

  applyTabState();

  function renderFeedback() {
    feedbackEl.textContent = feedbackText;
    feedbackEl.setAttribute('data-ok', feedbackOk ? 'true' : 'false');
  }

  function renderReTab(snap) {
    const re = isObj(snap.re) ? snap.re : {};
    const req = isObj(re.requirement) ? re.requirement : { level: 1, requiredBits: 2, bonusMultiplier: 1.03 };
    const preview = isObj(re.preview) ? re.preview : {};
    const inputIds = Array.isArray(re.inputIds) ? re.inputIds : [];
    const inputSet = new Set(inputIds);

    reLevelSelect.value = String(re.level ?? 1);
    const bitCount = preview.selectedCount ?? inputIds.length;
    const reqBits = preview.requiredBits ?? req.requiredBits;
    bitBadge.textContent = `Bits: ${bitCount} / ${reqBits} (${safeText(preview.bitMatch, 'empty')})`;
    bitBadge.setAttribute('data-bit-match', safeText(preview.bitMatch, 'empty'));

    const bonusPct = Math.round(((req.bonusMultiplier ?? 1) - 1) * 100);
    bonusBadge.textContent = `Bonus: +${bonusPct}%`;

    const canCommit = Boolean(preview.canCommit);
    combineBtn.disabled = !canCommit;
    combineBtn.setAttribute('aria-disabled', canCommit ? 'false' : 'true');

    clearChildren(previewBody);
    if (isObj(preview.output)) {
      const out = preview.output;
      const line1 = makeEl(
        doc,
        'div',
        'parity-scb-preview-name',
        `${safeText(out.name)} [${safeText(out.kind)}] RE L${out.reLevel}`,
      );
      previewBody.appendChild(line1);
      const statLine = makeEl(
        doc,
        'div',
        'parity-scb-preview-stats',
        `Mass: ${formatNum(out.mass, 1)} kg | Drain: ${formatNum(out.energyDrain, 1)} MW | Armor: ${formatNum(out.maxArmor, 1)} | HP: ${formatNum(out.maxHitpoints, 1)}`,
      );
      previewBody.appendChild(statLine);
    }
    if (Array.isArray(preview.errors) && preview.errors.length > 0) {
      for (const err of preview.errors) {
        const errEl = makeEl(doc, 'div', 'parity-scb-error', safeText(err?.message ?? err?.code));
        errEl.setAttribute('data-error-code', safeText(err?.code));
        previewBody.appendChild(errEl);
      }
    }

    // Parts inventory rows
    clearBucket(reRowListeners);
    clearChildren(partsList);
    const parts = filterObjs(snap.parts);
    for (const part of parts) {
      const selected = inputSet.has(part.id);
      const row = makeEl(doc, 'div', 'parity-scb-part-row');
      row.setAttribute('data-part-id', safeText(part.id));
      row.setAttribute('data-selected', selected ? 'true' : 'false');

      const info = makeEl(
        doc,
        'span',
        'parity-scb-part-info',
        `${safeText(part.name)} (${safeText(part.kind)}, L${part.reLevel}) — ${safeText(part.maker)}`,
      );
      row.appendChild(info);

      const toggleBtn = makeEl(
        doc,
        'button',
        'parity-scb-btn',
        selected ? 'Remove Bit' : 'Add Bit',
      );
      toggleBtn.type = 'button';
      toggleBtn.setAttribute('data-scb-action', 'toggle-re');
      toggleBtn.setAttribute('data-part-id', safeText(part.id));
      on(toggleBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.toggleReInput !== 'function') return;
        const res = runtime.toggleReInput(part.id);
        if (!res?.ok) {
          feedbackOk = false;
          feedbackText = safeText(res?.error ?? res?.code, 'Toggle failed');
          renderFeedback();
        }
      }, reRowListeners);
      row.appendChild(toggleBtn);

      const removeBtn = makeEl(doc, 'button', 'parity-scb-btn parity-scb-btn-danger', 'Delete');
      removeBtn.type = 'button';
      removeBtn.setAttribute('data-scb-action', 'remove-part');
      removeBtn.setAttribute('data-part-id', safeText(part.id));
      on(removeBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.removePart !== 'function') return;
        runtime.removePart(part.id);
      }, reRowListeners);
      row.appendChild(removeBtn);

      partsList.appendChild(row);
    }

    // History list
    clearChildren(historyList);
    const hist = filterObjs(re.history);
    if (hist.length === 0) {
      historyList.appendChild(makeEl(doc, 'li', 'parity-scb-history-empty', 'No combines completed yet.'));
    } else {
      for (const h of hist.slice(0, 10)) {
        const li = makeEl(
          doc,
          'li',
          'parity-scb-history-item',
          `#${h.seq}: ${safeText(h.outputName)} (L${h.level}, ${Array.isArray(h.consumedIds) ? h.consumedIds.length : 0} bits)`,
        );
        historyList.appendChild(li);
      }
    }
  }

  function renderCompareTab(snap) {
    const parts = filterObjs(snap.parts);
    const sel = isObj(snap.selectedCompareIds) ? snap.selectedCompareIds : {};
    const nextKey = parts.map((p) => `${p.id}:${p.name}`).join('|');

    if (nextKey !== renderedCompareKey) {
      clearChildren(selectA);
      clearChildren(selectB);
      for (const p of parts) {
        const optA = makeEl(doc, 'option', null, `${safeText(p.name)} (${safeText(p.kind)})`);
        optA.value = p.id;
        selectA.appendChild(optA);

        const optB = makeEl(doc, 'option', null, `${safeText(p.name)} (${safeText(p.kind)})`);
        optB.value = p.id;
        selectB.appendChild(optB);
      }
      renderedCompareKey = nextKey;
    }
    if (sel.a) selectA.value = sel.a;
    if (sel.b) selectB.value = sel.b;

    const cmp = isObj(snap.compare) ? snap.compare : {};
    if (!cmp.ok) {
      compareSummary.textContent = 'Select two parts to compare.';
      clearChildren(compareTbody);
      clearChildren(fitSummary);
      return;
    }

    const sum = isObj(cmp.summary) ? cmp.summary : { aWins: 0, bWins: 0, ties: 0 };
    compareSummary.textContent =
      `${safeText(cmp.nameA)} vs ${safeText(cmp.nameB)} — A wins: ${sum.aWins}, B wins: ${sum.bWins}, Ties: ${sum.ties}` +
      (cmp.sameKind ? '' : ' (cross-kind)');

    clearChildren(compareTbody);
    for (const diff of filterObjs(cmp.diffs)) {
      const tr = makeEl(doc, 'tr');
      tr.setAttribute('data-compare-stat', safeText(diff.key));
      tr.appendChild(makeEl(doc, 'td', null, `${safeText(diff.label)}${diff.unit ? ` (${safeText(diff.unit)})` : ''}`));
      tr.appendChild(makeEl(doc, 'td', null, formatNum(diff.a, diff.decimals)));
      tr.appendChild(makeEl(doc, 'td', null, formatNum(diff.b, diff.decimals)));

      const diffCell = makeEl(doc, 'td');
      const badge = makeEl(
        doc,
        'span',
        'parity-scb-diff-badge',
        formatDeltaBadge(diff.delta, diff.decimals),
      );
      const signKind = diff.delta > 0 ? 'pos' : diff.delta < 0 ? 'neg' : 'zero';
      badge.setAttribute('data-diff-sign', signKind);
      badge.setAttribute('data-diff-better', safeText(diff.better, 'tie'));
      diffCell.appendChild(badge);
      tr.appendChild(diffCell);
      compareTbody.appendChild(tr);
    }

    clearChildren(fitSummary);
    if (isObj(cmp.fitA) && isObj(cmp.fitB)) {
      const fitLineA = makeEl(
        doc,
        'div',
        'parity-scb-fit-row',
        `Part A Fit (${safeText(cmp.fitA.chassisKey)}): Mass ${Math.round((cmp.fitA.massRatio ?? 0) * 100)}%${cmp.fitA.massOverload ? ' [OVERLOAD]' : ''}, Reactor ${Math.round((cmp.fitA.reactorRatio ?? 0) * 100)}%${cmp.fitA.reactorOverload ? ' [OVERLOAD]' : ''}`,
      );
      const fitLineB = makeEl(
        doc,
        'div',
        'parity-scb-fit-row',
        `Part B Fit (${safeText(cmp.fitB.chassisKey)}): Mass ${Math.round((cmp.fitB.massRatio ?? 0) * 100)}%${cmp.fitB.massOverload ? ' [OVERLOAD]' : ''}, Reactor ${Math.round((cmp.fitB.reactorRatio ?? 0) * 100)}%${cmp.fitB.reactorOverload ? ' [OVERLOAD]' : ''}`,
      );
      fitSummary.appendChild(fitLineA);
      fitSummary.appendChild(fitLineB);
    }
  }

  function renderBlueprintsTab(snap) {
    const bpState = isObj(snap.blueprints) ? snap.blueprints : {};
    const list = filterObjs(bpState.list);
    const selected = isObj(bpState.selected) ? bpState.selected : null;
    const validation = isObj(bpState.validation) ? bpState.validation : {};

    const bpKey = `${list.map((b) => b.id).join(',')}|${bpState.selectedId ?? ''}`;
    if (bpKey !== renderedBpKey) {
      clearBucket(bpBtnListeners);
      clearChildren(bpListWrap);
      for (const bp of list) {
        const isSelected = bp.id === bpState.selectedId;
        const btn = makeEl(doc, 'button', 'parity-scb-btn', `${safeText(bp.name)} (T${bp.tier})`);
        btn.type = 'button';
        btn.setAttribute('data-scb-blueprint', safeText(bp.id));
        btn.setAttribute('data-selected', isSelected ? 'true' : 'false');
        on(btn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.selectChassisBlueprint !== 'function') return;
          runtime.selectChassisBlueprint(bp.id);
        }, bpBtnListeners);
        bpListWrap.appendChild(btn);
      }
      renderedBpKey = bpKey;
    }

    if (!selected) {
      bpTitle.textContent = 'No Blueprint Selected';
      bpStats.textContent = '';
      clearChildren(bpCertsList);
      clearChildren(bpMatsList);
      return;
    }

    bpTitle.textContent = `${safeText(selected.name)} — Tier ${selected.tier} ${safeText(selected.category)}`;
    bpStats.textContent =
      `Complexity: ${selected.complexity} | Max Mass: ${formatNum(selected.maxMass)} kg | Reactor: ${formatNum(selected.reactorOutput)} MW | ` +
      `Hull: ${formatNum(selected.baseHull)} | Armor: ${formatNum(selected.baseArmor)} | Speed: ${formatNum(selected.baseSpeed)} m/s | ` +
      `Slots: ${Array.isArray(selected.allowedSlots) ? selected.allowedSlots.length : 0}`;

    clearChildren(bpCertsList);
    const metIds = new Set(filterObjs(validation.metCerts).map((c) => c.id));
    for (const cert of filterObjs(selected.requiredCerts)) {
      const met = metIds.has(cert.id);
      const li = makeEl(doc, 'li', 'parity-scb-cert-item', `${met ? '[MET]' : '[MISSING]'} ${safeText(cert.label)}`);
      li.setAttribute('data-cert-id', safeText(cert.id));
      li.setAttribute('data-cert-met', met ? 'true' : 'false');
      bpCertsList.appendChild(li);
    }

    clearChildren(bpMatsList);
    for (const mat of filterObjs(selected.materials)) {
      const weights = isObj(mat.statWeights)
        ? Object.entries(mat.statWeights).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')
        : '';
      const li = makeEl(
        doc,
        'li',
        'parity-scb-mat-item',
        `${safeText(mat.name)} ×${formatNum(mat.quantity)} (${safeText(mat.category)}${weights ? `: ${weights}` : ''})`,
      );
      bpMatsList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !isObj(snapshot)) return;
    const bpObj = isObj(snapshot.blueprints) ? snapshot.blueprints : null;
    const bpSel = isObj(bpObj?.selected) ? bpObj.selected : null;
    const bpName = safeText(bpSel?.name, '—');
    const partCount = Number.isFinite(snapshot.partCount) ? snapshot.partCount : 0;
    const schemaObj = isObj(snapshot.schema) ? snapshot.schema : null;
    const shipTag = safeText(schemaObj?.shipWireTag, 'PIHS');
    statusEl.textContent = `Parts: ${partCount} | Blueprint: ${bpName} | Wire: ${shipTag}`;

    renderReTab(snapshot);
    renderCompareTab(snapshot);
    renderBlueprintsTab(snapshot);
  }

  container.appendChild(el);
  const unsub = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  const initial = options.snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initial) update(initial);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsub === 'function') unsub();
    clearBucket(reRowListeners);
    clearBucket(bpBtnListeners);
    clearBucket(baseListeners);
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
