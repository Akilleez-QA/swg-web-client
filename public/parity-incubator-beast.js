// Pure-DOM Beast Master Incubator & Mutations panel.
// Zero external dependencies, zero unsafe HTML/script sinks, works in both real
// browsers and minimal mock DOM environments.

const TABS = [
  { id: 'incubator', label: 'Incubator' },
  { id: 'attributes', label: 'Attributes' },
  { id: 'mutations', label: 'Mutation Preview' },
  { id: 'roster', label: 'Beast Roster' },
];

const SKILL_META = [
  { key: 'survival', label: 'Survival' },
  { key: 'beastialResilience', label: 'Beastial Resilience' },
  { key: 'cunning', label: 'Cunning' },
  { key: 'intelligence', label: 'Intelligence' },
  { key: 'aggression', label: 'Aggression' },
  { key: 'huntersInstinct', label: "Hunter's Instinct" },
];

const ENZYME_META = [
  { key: 'hydrolase', label: 'Hydrolase' },
  { key: 'isomerase', label: 'Isomerase' },
  { key: 'lyase', label: 'Lyase' },
];

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function num(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function mountIncubatorBeastPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountIncubatorBeastPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountIncubatorBeastPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountIncubatorBeastPanel requires an incubator-beast runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'incubator';
  let latestSnapshot = null;
  const staticListeners = [];
  const dynamicListeners = new Map();

  function trackStatic(node, event, handler) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      staticListeners.push({ node, event, handler });
    }
  }

  function clearDynamic(scope) {
    const list = dynamicListeners.get(scope);
    if (!list) return;
    for (const item of list) {
      item.node.removeEventListener?.(item.event, item.handler);
    }
    list.length = 0;
  }

  function trackDynamic(scope, node, event, handler) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    let list = dynamicListeners.get(scope);
    if (!list) {
      list = [];
      dynamicListeners.set(scope, list);
    }
    list.push({ node, event, handler });
  }

  const root = makeEl(doc, 'section', 'parity-incubator-beast-panel');
  if (!root.dataset) root.dataset = {};
  root.dataset.parityFeature = 'incubator-beast';

  // Header
  const header = makeEl(doc, 'header', 'pib-header');
  header.appendChild(makeEl(doc, 'h2', 'pib-title', options.title ?? 'Beast Master Incubator'));
  const statusEl = makeEl(doc, 'span', 'pib-status', 'idle');
  header.appendChild(statusEl);
  root.appendChild(header);

  // Feedback bar
  const feedbackEl = makeEl(doc, 'div', 'pib-feedback', '');
  root.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    if (feedbackEl.dataset) feedbackEl.dataset.kind = isError ? 'error' : 'info';
  }

  // Tab bar
  const tablist = makeEl(doc, 'div', 'pib-tablist');
  setAttr(tablist, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    if (destroyed || !tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      const selected = tab.id === activeTab;
      if (btn) {
        setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
        if (!btn.dataset) btn.dataset = {};
        btn.dataset.active = selected ? 'true' : 'false';
      }
      if (panel) {
        panel.hidden = !selected;
        if (!panel.dataset) panel.dataset = {};
        panel.dataset.active = selected ? 'true' : 'false';
      }
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pib-tab', tab.label);
    btn.type = 'button';
    if (!btn.dataset) btn.dataset = {};
    btn.dataset.tab = tab.id;
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackStatic(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tablist.appendChild(btn);

    const panel = makeEl(doc, 'div', `pib-tabpanel pib-panel-${tab.id}`);
    if (!panel.dataset) panel.dataset = {};
    panel.dataset.tabpanel = tab.id;
    setAttr(panel, 'role', 'tabpanel');
    panel.hidden = tab.id !== activeTab;
    panel.dataset.active = tab.id === activeTab ? 'true' : 'false';
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tablist);
  for (const tab of TABS) {
    root.appendChild(tabPanels.get(tab.id));
  }

  // --- Tab 1: Incubator ---
  const incPanel = tabPanels.get('incubator');
  const stageEl = makeEl(doc, 'div', 'pib-stage', 'Session 1 / 3');
  const gaugesEl = makeEl(doc, 'div', 'pib-gauges', '');
  const slotsEl = makeEl(doc, 'div', 'pib-slots', '');
  const metricsEl = makeEl(doc, 'div', 'pib-metrics', '');
  const actionsEl = makeEl(doc, 'div', 'pib-actions');
  const commitBtn = makeEl(doc, 'button', 'pib-btn-commit', 'Commit Session');
  commitBtn.type = 'button';
  if (!commitBtn.dataset) commitBtn.dataset = {};
  commitBtn.dataset.action = 'commit';
  const resetBtn = makeEl(doc, 'button', 'pib-btn-reset', 'Reset');
  resetBtn.type = 'button';
  if (!resetBtn.dataset) resetBtn.dataset = {};
  resetBtn.dataset.action = 'reset';
  actionsEl.appendChild(commitBtn);
  actionsEl.appendChild(resetBtn);
  incPanel.appendChild(stageEl);
  incPanel.appendChild(gaugesEl);
  incPanel.appendChild(slotsEl);
  incPanel.appendChild(metricsEl);
  incPanel.appendChild(actionsEl);

  trackStatic(commitBtn, 'click', () => {
    if (destroyed || typeof runtime.commitSession !== 'function') return;
    const res = runtime.commitSession();
    if (!res?.ok) {
      setFeedback(res?.error ?? 'Commit failed.', true);
    } else if (res.hatched) {
      setFeedback(`Hatched ${res.beast?.name ?? 'beast'}!`);
    } else {
      setFeedback(`Advanced to Session ${res.sessionNumber}.`);
    }
  });

  trackStatic(resetBtn, 'click', () => {
    if (destroyed || typeof runtime.reset !== 'function') return;
    runtime.reset();
    setFeedback('Incubator reset.');
  });

  // --- Tab 2: Attributes ---
  const attrPanel = tabPanels.get('attributes');
  const budgetEl = makeEl(doc, 'div', 'pib-budget', 'Budget: 0 / 0');
  const attrListEl = makeEl(doc, 'div', 'pib-attr-list');
  attrPanel.appendChild(budgetEl);
  attrPanel.appendChild(attrListEl);

  // --- Tab 3: Mutation Preview ---
  const mutPanel = tabPanels.get('mutations');
  const mutTierEl = makeEl(doc, 'div', 'pib-mutation-tier', 'Tier 0: None');
  const mutScoreEl = makeEl(doc, 'div', 'pib-mutation-score', '');
  const mutStatsEl = makeEl(doc, 'div', 'pib-mutation-stats', '');
  const mutTraitsEl = makeEl(doc, 'ul', 'pib-mutation-traits');
  const mutHistoryEl = makeEl(doc, 'ul', 'pib-mutation-history');
  mutPanel.appendChild(mutTierEl);
  mutPanel.appendChild(mutScoreEl);
  mutPanel.appendChild(mutStatsEl);
  mutPanel.appendChild(mutTraitsEl);
  mutPanel.appendChild(mutHistoryEl);

  // --- Tab 4: Beast Roster ---
  const rosterPanel = tabPanels.get('roster');
  const rosterCountEl = makeEl(doc, 'div', 'pib-roster-count', '0 beasts');
  const rosterListEl = makeEl(doc, 'ul', 'pib-roster-list');
  const selectedEl = makeEl(doc, 'div', 'pib-selected-beast', 'No beast selected.');
  const renameForm = makeEl(doc, 'div', 'pib-rename-controls');
  const renameInput = makeEl(doc, 'input', 'pib-rename-input');
  renameInput.type = 'text';
  renameInput.placeholder = 'New beast name';
  if (!renameInput.dataset) renameInput.dataset = {};
  renameInput.dataset.field = 'rename';
  const renameBtn = makeEl(doc, 'button', 'pib-btn-rename', 'Rename');
  renameBtn.type = 'button';
  if (!renameBtn.dataset) renameBtn.dataset = {};
  renameBtn.dataset.action = 'rename';
  renameForm.appendChild(renameInput);
  renameForm.appendChild(renameBtn);
  rosterPanel.appendChild(rosterCountEl);
  rosterPanel.appendChild(rosterListEl);
  rosterPanel.appendChild(selectedEl);
  rosterPanel.appendChild(renameForm);

  trackStatic(renameBtn, 'click', () => {
    if (destroyed || typeof runtime.renameBeast !== 'function') return;
    const targetId = latestSnapshot?.selectedBeastId;
    if (!targetId) {
      setFeedback('Select a beast to rename.', true);
      return;
    }
    const res = runtime.renameBeast(targetId, renameInput.value ?? '');
    if (!res?.ok) {
      setFeedback(res?.error ?? 'Rename failed.', true);
    } else {
      setFeedback(`Renamed beast to ${res.beast?.name ?? renameInput.value}.`);
      renameInput.value = '';
    }
  });

  function renderIncubator(snapshot) {
    const s = snapshot.session && typeof snapshot.session === 'object' && !Array.isArray(snapshot.session) ? snapshot.session : {};
    statusEl.textContent = `${s.status ?? 'idle'} (Session ${num(s.sessionNumber, 1)}/${num(s.maxSessions, 3)})`;
    stageEl.textContent = `Session ${num(s.sessionNumber, 1)} of ${num(s.maxSessions, 3)} | Status: ${s.status ?? 'idle'}`;
    gaugesEl.textContent = `Power: ${num(s.powerGauge)}% | Temp: ${num(s.temperatureGauge)} | Nutrient: ${num(s.nutrientGauge)}`;

    clearNode(slotsEl);
    const slots = snapshot.slots && typeof snapshot.slots === 'object' && !Array.isArray(snapshot.slots) ? snapshot.slots : {};
    const dna = slots.dna && typeof slots.dna === 'object' ? slots.dna : null;
    const dnaRow = makeEl(
      doc,
      'div',
      'pib-slot-row pib-slot-dna',
      dna
        ? `DNA: ${dna.name} (Q:${num(dna.quality)} P:${num(dna.purity)} M:${num(dna.mutagen)})`
        : 'DNA: empty',
    );
    if (!dnaRow.dataset) dnaRow.dataset = {};
    dnaRow.dataset.slot = 'dna';
    slotsEl.appendChild(dnaRow);

    for (const meta of ENZYME_META) {
      const entry = slots[meta.key] && typeof slots[meta.key] === 'object' ? slots[meta.key] : null;
      const row = makeEl(
        doc,
        'div',
        `pib-slot-row pib-slot-${meta.key}`,
        entry
          ? `${meta.label}: ${entry.name} (Q:${num(entry.quality)} P:${num(entry.purity)} M:${num(entry.mutagen)})`
          : `${meta.label}: empty`,
      );
      if (!row.dataset) row.dataset = {};
      row.dataset.slot = meta.key;
      slotsEl.appendChild(row);
    }

    const m = snapshot.metrics && typeof snapshot.metrics === 'object' && !Array.isArray(snapshot.metrics) ? snapshot.metrics : {};
    metricsEl.textContent = `Purity: ${num(m.purity)} | Mutagen: ${num(m.mutagen)} | Quality: ${num(m.quality)} | Stability: ${num(m.stability)}`;
    commitBtn.disabled = !s.active;
  }

  function renderAttributes(snapshot) {
    clearDynamic('attributes');
    clearNode(attrListEl);
    const a = snapshot.attributes && typeof snapshot.attributes === 'object' && !Array.isArray(snapshot.attributes) ? snapshot.attributes : {};
    const initial = a.initial && typeof a.initial === 'object' && !Array.isArray(a.initial) ? a.initial : {};
    const allocated = a.allocated && typeof a.allocated === 'object' && !Array.isArray(a.allocated) ? a.allocated : {};
    const bonus = a.enzymeBonus && typeof a.enzymeBonus === 'object' && !Array.isArray(a.enzymeBonus) ? a.enzymeBonus : {};
    const total = a.total && typeof a.total === 'object' && !Array.isArray(a.total) ? a.total : {};
    const budget = num(a.budget);
    const used = num(a.usedBudget);
    const remaining = num(a.remainingBudget);
    const active = Boolean(snapshot.session?.active);

    budgetEl.textContent = `Budget: ${used} / ${budget} used (${remaining} remaining)`;

    for (const meta of SKILL_META) {
      const row = makeEl(doc, 'div', 'pib-attr-row');
      if (!row.dataset) row.dataset = {};
      row.dataset.attr = meta.key;
      const curAlloc = num(allocated[meta.key]);
      const curInit = num(initial[meta.key]);
      const curBonus = num(bonus[meta.key]);
      const curTotal = num(total[meta.key]);

      const label = makeEl(
        doc,
        'span',
        'pib-attr-label',
        `${meta.label}: ${curTotal} (init ${curInit} + alloc ${curAlloc}${curBonus ? ` + enz ${curBonus}` : ''})`,
      );
      const minusBtn = makeEl(doc, 'button', 'pib-attr-dec', '-');
      minusBtn.type = 'button';
      if (!minusBtn.dataset) minusBtn.dataset = {};
      minusBtn.dataset.attr = meta.key;
      minusBtn.dataset.op = 'dec';
      minusBtn.disabled = !active || curAlloc <= 0;

      const plusBtn = makeEl(doc, 'button', 'pib-attr-inc', '+');
      plusBtn.type = 'button';
      if (!plusBtn.dataset) plusBtn.dataset = {};
      plusBtn.dataset.attr = meta.key;
      plusBtn.dataset.op = 'inc';
      plusBtn.disabled = !active || remaining <= 0;

      trackDynamic('attributes', minusBtn, 'click', () => {
        if (destroyed || typeof runtime.allocateSkillPoints !== 'function') return;
        const nextVal = Math.max(0, curAlloc - 1);
        const res = runtime.allocateSkillPoints({ [meta.key]: nextVal });
        if (!res?.ok) setFeedback(res?.error ?? 'Could not adjust points.', true);
      });

      trackDynamic('attributes', plusBtn, 'click', () => {
        if (destroyed || typeof runtime.allocateSkillPoints !== 'function') return;
        const res = runtime.allocateSkillPoints({ [meta.key]: curAlloc + 1 });
        if (!res?.ok) setFeedback(res?.error ?? 'Budget exceeded.', true);
      });

      row.appendChild(label);
      row.appendChild(minusBtn);
      row.appendChild(plusBtn);
      attrListEl.appendChild(row);
    }
  }

  function renderMutations(snapshot) {
    const mut = snapshot.mutation && typeof snapshot.mutation === 'object' && !Array.isArray(snapshot.mutation) ? snapshot.mutation : {};
    const stats = mut.predictedStats && typeof mut.predictedStats === 'object' && !Array.isArray(mut.predictedStats) ? mut.predictedStats : {};
    mutTierEl.textContent = `Tier ${num(mut.tier)}: ${mut.label ?? 'None'}`;
    if (!mutTierEl.dataset) mutTierEl.dataset = {};
    mutTierEl.dataset.tier = String(num(mut.tier));
    mutScoreEl.textContent = `Mutation Score: ${num(mut.score)} | Chance: ${num(mut.chancePct)}%`;
    mutStatsEl.textContent = `Level ${num(stats.level, 1)} | HP ${num(stats.health)} | Action ${num(stats.action)} | Armor ${num(stats.armor)} | DPS ${num(stats.dps)} | Color #${num(stats.colorIndex)}`;

    clearNode(mutTraitsEl);
    const traits = (Array.isArray(mut.predictedTraits) ? mut.predictedTraits : []).filter((t) => t !== null && t !== undefined);
    if (traits.length === 0) {
      mutTraitsEl.appendChild(makeEl(doc, 'li', 'pib-empty', 'No predicted mutation traits.'));
    } else {
      for (const trait of traits) {
        mutTraitsEl.appendChild(makeEl(doc, 'li', 'pib-trait', trait));
      }
    }

    clearNode(mutHistoryEl);
    const history = (Array.isArray(snapshot.history) ? snapshot.history : []).filter((e) => e && typeof e === 'object');
    if (history.length === 0) {
      mutHistoryEl.appendChild(makeEl(doc, 'li', 'pib-empty', 'No committed sessions yet.'));
    } else {
      for (const entry of history) {
        mutHistoryEl.appendChild(
          makeEl(
            doc,
            'li',
            'pib-history-item',
            `Session ${num(entry.sessionNumber)}: Q${num(entry.quality)} P${num(entry.purity)} M${num(entry.mutagen)} -> ${entry.mutationLabel ?? 'Standard'}`,
          ),
        );
      }
    }
  }

  function renderRoster(snapshot) {
    clearDynamic('roster');
    clearNode(rosterListEl);
    const roster = (Array.isArray(snapshot.roster) ? snapshot.roster : []).filter((b) => b && typeof b === 'object');
    rosterCountEl.textContent = `${roster.length} / ${num(snapshot.maxRosterSize, 20)} beasts`;

    if (roster.length === 0) {
      rosterListEl.appendChild(makeEl(doc, 'li', 'pib-empty', 'No hatched beasts yet.'));
    } else {
      for (const beast of roster) {
        const li = makeEl(doc, 'li', 'pib-roster-item');
        if (!li.dataset) li.dataset = {};
        li.dataset.beastId = beast.id;
        li.dataset.selected = beast.id === snapshot.selectedBeastId ? 'true' : 'false';

        const btn = makeEl(
          doc,
          'button',
          'pib-roster-select',
          `${beast.name} (Lv ${num(beast.level, 1)}, ${beast.mutationLabel ?? 'Standard'})`,
        );
        btn.type = 'button';
        if (!btn.dataset) btn.dataset = {};
        btn.dataset.beastId = beast.id;
        trackDynamic('roster', btn, 'click', () => {
          if (destroyed || typeof runtime.selectBeast !== 'function') return;
          runtime.selectBeast(beast.id);
        });
        li.appendChild(btn);
        rosterListEl.appendChild(li);
      }
    }

    const sel = snapshot.selectedBeast && typeof snapshot.selectedBeast === 'object' && !Array.isArray(snapshot.selectedBeast)
      ? snapshot.selectedBeast
      : null;
    if (!sel) {
      selectedEl.textContent = 'No beast selected.';
      renameBtn.disabled = true;
    } else {
      const g = sel.gauges && typeof sel.gauges === 'object' && !Array.isArray(sel.gauges) ? sel.gauges : {};
      selectedEl.textContent = `${sel.name} | Lv ${num(sel.level, 1)} | HP ${num(sel.health)} | DPS ${num(sel.dps)} | Happiness ${num(g.happiness)}% | Hunger ${num(g.hunger)}% | Loyalty ${num(g.loyalty)}%`;
      renameBtn.disabled = false;
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnapshot = snapshot;
    renderIncubator(snapshot);
    renderAttributes(snapshot);
    renderMutations(snapshot);
    renderRoster(snapshot);
  }

  container.appendChild(root);
  const unsubscribe = typeof runtime.subscribe === 'function' ? runtime.subscribe(update) : null;
  update(runtime.getSnapshot());
  selectTab(activeTab);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    for (const item of staticListeners) {
      item.node.removeEventListener?.(item.event, item.handler);
    }
    staticListeners.length = 0;
    for (const scope of dynamicListeners.keys()) {
      clearDynamic(scope);
    }
    dynamicListeners.clear();
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
