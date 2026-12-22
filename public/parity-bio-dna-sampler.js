// Pure-DOM Bio-Engineer DNA Sampling, Tissue Crafting & Creature Template panel.
// Zero external dependencies, zero unsafe HTML/script sinks, works in both real
// browsers and minimal mock DOM environments.

const TABS = [
  { id: 'sampling', label: 'Field Sampling' },
  { id: 'library', label: 'DNA Library' },
  { id: 'combiner', label: '5-Slot Combiner' },
];

const DNA_STATS = [
  { key: 'hardiness', label: 'Hardiness' },
  { key: 'fortitude', label: 'Fortitude' },
  { key: 'dexterity', label: 'Dexterity' },
  { key: 'endurance', label: 'Endurance' },
  { key: 'intellect', label: 'Intellect' },
  { key: 'cleverness', label: 'Cleverness' },
  { key: 'dependability', label: 'Dependability' },
  { key: 'courage', label: 'Courage' },
  { key: 'fierceness', label: 'Fierceness' },
  { key: 'power', label: 'Power' },
];

const DEFAULT_SLOTS = [
  { index: 0, key: 'physique', label: 'Physique', primaryStats: ['hardiness', 'fortitude'] },
  { index: 1, key: 'prowess', label: 'Prowess', primaryStats: ['dexterity', 'courage'] },
  { index: 2, key: 'mental', label: 'Mental', primaryStats: ['intellect', 'cleverness'] },
  { index: 3, key: 'psychological', label: 'Psychological', primaryStats: ['dependability', 'endurance'] },
  { index: 4, key: 'aggression', label: 'Aggression', primaryStats: ['fierceness', 'power'] },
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

function buildStatBars(doc, statsObj, classNamePrefix = 'pbds') {
  const wrap = makeEl(doc, 'div', `${classNamePrefix}-stat-grid`);
  for (const meta of DNA_STATS) {
    const val = Math.max(0, Math.min(1000, Math.round(num(statsObj?.[meta.key], 0))));
    const pct = Math.round(val / 10);
    const row = makeEl(doc, 'div', `${classNamePrefix}-stat-row`);
    if (!row.dataset) row.dataset = {};
    row.dataset.stat = meta.key;

    const label = makeEl(doc, 'span', `${classNamePrefix}-stat-label`, meta.label);
    const track = makeEl(doc, 'div', `${classNamePrefix}-stat-track`);
    const fill = makeEl(doc, 'div', `${classNamePrefix}-stat-fill`);
    if (!fill.dataset) fill.dataset = {};
    fill.dataset.pct = String(pct);
    if (fill.style) fill.style.width = `${pct}%`;
    track.appendChild(fill);
    const readout = makeEl(doc, 'span', `${classNamePrefix}-stat-val`, String(val));

    row.appendChild(label);
    row.appendChild(track);
    row.appendChild(readout);
    wrap.appendChild(row);
  }
  return wrap;
}

export function mountBioDnaSamplerPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountBioDnaSamplerPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountBioDnaSamplerPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountBioDnaSamplerPanel requires a bio-dna-sampler runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'sampling';
  let latestSnapshot = null;
  const assignedSlots = [null, null, null, null, null];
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

  const root = makeEl(doc, 'section', 'parity-bio-dna-sampler-panel');
  if (!root.dataset) root.dataset = {};
  root.dataset.parityFeature = 'bio-dna-sampler';

  // Header
  const header = makeEl(doc, 'header', 'pbds-header');
  header.appendChild(makeEl(doc, 'h2', 'pbds-title', options.title ?? 'Bio-Engineer DNA Sampler'));
  const statusEl = makeEl(doc, 'span', 'pbds-status', 'Ready');
  const resetBtn = makeEl(doc, 'button', 'pbds-btn-reset', 'Reset');
  resetBtn.type = 'button';
  if (!resetBtn.dataset) resetBtn.dataset = {};
  resetBtn.dataset.action = 'reset';
  header.appendChild(statusEl);
  header.appendChild(resetBtn);
  root.appendChild(header);

  // Feedback line
  const feedbackEl = makeEl(doc, 'div', 'pbds-feedback', '');
  root.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    if (!feedbackEl.dataset) feedbackEl.dataset = {};
    feedbackEl.dataset.kind = isError ? 'error' : 'info';
  }

  trackStatic(resetBtn, 'click', () => {
    if (destroyed || typeof runtime.reset !== 'function') return;
    for (let i = 0; i < 5; i += 1) assignedSlots[i] = null;
    runtime.reset();
    setFeedback('Bio-Engineer sampler reset.');
  });

  // Tab bar
  const tablist = makeEl(doc, 'div', 'pbds-tablist');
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
    const btn = makeEl(doc, 'button', 'pbds-tab', tab.label);
    btn.type = 'button';
    if (!btn.dataset) btn.dataset = {};
    btn.dataset.tab = tab.id;
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackStatic(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tablist.appendChild(btn);

    const panel = makeEl(doc, 'div', `pbds-tabpanel pbds-panel-${tab.id}`);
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

  // --- Tab 1: Field Sampling ---
  const samplingPanel = tabPanels.get('sampling');
  const creatureListEl = makeEl(doc, 'div', 'pbds-creature-list');
  const targetSummaryEl = makeEl(doc, 'div', 'pbds-target-summary', 'No creature targeted.');
  const oddsEl = makeEl(doc, 'div', 'pbds-odds', '');
  const samplingControls = makeEl(doc, 'div', 'pbds-sampling-controls');
  const skillInput = makeEl(doc, 'input', 'pbds-skill-input');
  skillInput.type = 'number';
  skillInput.value = '0';
  skillInput.placeholder = 'Skill bonus (0-200)';
  if (!skillInput.dataset) skillInput.dataset = {};
  skillInput.dataset.field = 'skillBonus';
  const sampleBtn = makeEl(doc, 'button', 'pbds-btn-sample', 'Sample DNA');
  sampleBtn.type = 'button';
  if (!sampleBtn.dataset) sampleBtn.dataset = {};
  sampleBtn.dataset.action = 'sample';
  samplingControls.appendChild(skillInput);
  samplingControls.appendChild(sampleBtn);
  const targetStatsEl = makeEl(doc, 'div', 'pbds-target-stats');
  const logListEl = makeEl(doc, 'ul', 'pbds-log-list');

  samplingPanel.appendChild(creatureListEl);
  samplingPanel.appendChild(targetSummaryEl);
  samplingPanel.appendChild(oddsEl);
  samplingPanel.appendChild(samplingControls);
  samplingPanel.appendChild(targetStatsEl);
  samplingPanel.appendChild(logListEl);

  trackStatic(sampleBtn, 'click', () => {
    if (destroyed || typeof runtime.sampleDna !== 'function') return;
    const targetId = latestSnapshot?.selectedCreature?.id;
    if (!targetId) {
      setFeedback('Select a creature target before sampling.', true);
      return;
    }
    const rawBonus = Number(skillInput.value);
    const skillBonus = Number.isFinite(rawBonus) ? rawBonus : 0;
    const res = runtime.sampleDna(targetId, skillBonus);
    if (!res?.ok) {
      setFeedback(res?.error ?? 'Sampling failed.', true);
    } else {
      setFeedback(`Harvested ${res.sample?.creatureName ?? targetId} (${res.sample?.qualityGrade ?? 'OK'}).`);
    }
  });

  // --- Tab 2: DNA Library ---
  const libraryPanel = tabPanels.get('library');
  const libraryCountEl = makeEl(doc, 'div', 'pbds-library-count', '0 / 40 samples');
  const filterBar = makeEl(doc, 'div', 'pbds-filter-bar');
  const filterQueryInput = makeEl(doc, 'input', 'pbds-filter-query');
  filterQueryInput.type = 'text';
  filterQueryInput.placeholder = 'Search species or name';
  if (!filterQueryInput.dataset) filterQueryInput.dataset = {};
  filterQueryInput.dataset.field = 'filterQuery';

  const filterMinQualityInput = makeEl(doc, 'input', 'pbds-filter-quality');
  filterMinQualityInput.type = 'number';
  filterMinQualityInput.value = '0';
  filterMinQualityInput.placeholder = 'Min quality';
  if (!filterMinQualityInput.dataset) filterMinQualityInput.dataset = {};
  filterMinQualityInput.dataset.field = 'filterMinQuality';

  const applyFilterBtn = makeEl(doc, 'button', 'pbds-btn-filter', 'Apply Filter');
  applyFilterBtn.type = 'button';
  if (!applyFilterBtn.dataset) applyFilterBtn.dataset = {};
  applyFilterBtn.dataset.action = 'applyFilter';

  const clearFilterBtn = makeEl(doc, 'button', 'pbds-btn-clear-filter', 'Clear');
  clearFilterBtn.type = 'button';
  if (!clearFilterBtn.dataset) clearFilterBtn.dataset = {};
  clearFilterBtn.dataset.action = 'clearFilter';

  filterBar.appendChild(filterQueryInput);
  filterBar.appendChild(filterMinQualityInput);
  filterBar.appendChild(applyFilterBtn);
  filterBar.appendChild(clearFilterBtn);
  const sampleListEl = makeEl(doc, 'div', 'pbds-sample-list');

  libraryPanel.appendChild(libraryCountEl);
  libraryPanel.appendChild(filterBar);
  libraryPanel.appendChild(sampleListEl);

  trackStatic(applyFilterBtn, 'click', () => {
    if (destroyed || typeof runtime.setFilter !== 'function') return;
    const rawMin = Number(filterMinQualityInput.value);
    const minQuality = Number.isFinite(rawMin) ? rawMin : 0;
    const res = runtime.setFilter({
      query: filterQueryInput.value ?? '',
      minQuality,
    });
    if (!res?.ok) setFeedback(res?.error ?? 'Invalid filter.', true);
    else setFeedback(`Showing ${res.filteredSamples?.length ?? 0} matching sample(s).`);
  });

  trackStatic(clearFilterBtn, 'click', () => {
    if (destroyed || typeof runtime.setFilter !== 'function') return;
    filterQueryInput.value = '';
    filterMinQualityInput.value = '0';
    runtime.setFilter({ query: '', species: '', biome: '', minQuality: 0, minGradeRank: 0 });
    setFeedback('Library filter cleared.');
  });

  // --- Tab 3: 5-Slot Combiner ---
  const combinerPanel = tabPanels.get('combiner');
  const slotsContainerEl = makeEl(doc, 'div', 'pbds-combiner-slots');
  const combinerActions = makeEl(doc, 'div', 'pbds-combiner-actions');
  const combineBtn = makeEl(doc, 'button', 'pbds-btn-combine', 'Combine 5 Samples');
  combineBtn.type = 'button';
  if (!combineBtn.dataset) combineBtn.dataset = {};
  combineBtn.dataset.action = 'combine';
  const clearSlotsBtn = makeEl(doc, 'button', 'pbds-btn-clear-slots', 'Clear Slots');
  clearSlotsBtn.type = 'button';
  if (!clearSlotsBtn.dataset) clearSlotsBtn.dataset = {};
  clearSlotsBtn.dataset.action = 'clearSlots';
  combinerActions.appendChild(combineBtn);
  combinerActions.appendChild(clearSlotsBtn);
  const templatesCountEl = makeEl(doc, 'div', 'pbds-templates-count', '0 templates');
  const templatesListEl = makeEl(doc, 'div', 'pbds-templates-list');

  combinerPanel.appendChild(slotsContainerEl);
  combinerPanel.appendChild(combinerActions);
  combinerPanel.appendChild(templatesCountEl);
  combinerPanel.appendChild(templatesListEl);

  trackStatic(clearSlotsBtn, 'click', () => {
    if (destroyed) return;
    for (let i = 0; i < 5; i += 1) assignedSlots[i] = null;
    if (latestSnapshot) renderCombiner(latestSnapshot);
    setFeedback('Combiner slots cleared.');
  });

  trackStatic(combineBtn, 'click', () => {
    if (destroyed || typeof runtime.combineSamples !== 'function') return;
    if (assignedSlots.some((id) => !id)) {
      setFeedback('Fill all 5 combiner slots before combining.', true);
      return;
    }
    const res = runtime.combineSamples([...assignedSlots]);
    if (!res?.ok) {
      setFeedback(res?.error ?? 'Combine failed.', true);
    } else {
      for (let i = 0; i < 5; i += 1) assignedSlots[i] = null;
      setFeedback(`Crafted ${res.template?.name ?? 'template'} (${res.template?.qualityGrade ?? 'OK'}).`);
      if (latestSnapshot) renderCombiner(latestSnapshot);
    }
  });

  function assignSampleToNextSlot(sampleId) {
    const existingIdx = assignedSlots.indexOf(sampleId);
    if (existingIdx >= 0) {
      setFeedback(`Sample ${sampleId} is already in slot ${existingIdx + 1}.`, true);
      return;
    }
    const openIdx = assignedSlots.indexOf(null);
    if (openIdx < 0) {
      setFeedback('All 5 combiner slots are already filled.', true);
      return;
    }
    assignedSlots[openIdx] = sampleId;
    setFeedback(`Assigned ${sampleId} to slot ${openIdx + 1}.`);
    if (latestSnapshot) renderCombiner(latestSnapshot);
  }

  function renderSampling(snapshot) {
    clearDynamic('sampling');
    clearNode(creatureListEl);
    const creatures = Array.isArray(snapshot.creatures) ? snapshot.creatures : [];
    const selected = snapshot.selectedCreature ?? null;

    for (const c of creatures) {
      const btn = makeEl(doc, 'button', 'pbds-creature-btn', `${c.name} (Lv ${num(c.level, 1)})`);
      btn.type = 'button';
      if (!btn.dataset) btn.dataset = {};
      btn.dataset.creatureId = c.id;
      btn.dataset.selected = selected?.id === c.id ? 'true' : 'false';
      trackDynamic('sampling', btn, 'click', () => {
        if (destroyed || typeof runtime.selectTarget !== 'function') return;
        runtime.selectTarget(c.id);
      });
      creatureListEl.appendChild(btn);
    }

    clearNode(targetStatsEl);
    if (!selected) {
      targetSummaryEl.textContent = 'No creature targeted.';
      oddsEl.textContent = '';
      sampleBtn.disabled = true;
    } else {
      targetSummaryEl.textContent = `${selected.name} | Species: ${selected.species} | Biome: ${selected.biome} | Lv ${num(selected.level, 1)} | Aggr ${num(selected.aggression)} | Fero ${num(selected.ferocity)}`;
      const r = snapshot.previewRates;
      oddsEl.textContent = r
        ? `Base Odds -> Success: ${num(r.successChancePct)}% | Fail: ${num(r.failChancePct)}% | Aggro: ${num(r.aggroChancePct)}%`
        : '';
      const full = num(snapshot.sampleCount) >= num(snapshot.maxSamples, 40);
      sampleBtn.disabled = !snapshot.cooldownReady || full;
      targetStatsEl.appendChild(buildStatBars(doc, selected.stats));
    }

    clearNode(logListEl);
    const log = Array.isArray(snapshot.log) ? snapshot.log : [];
    if (log.length === 0) {
      logListEl.appendChild(makeEl(doc, 'li', 'pbds-empty', 'No field events yet.'));
    } else {
      for (const entry of log) {
        logListEl.appendChild(
          makeEl(doc, 'li', `pbds-log-item pbds-log-${entry.kind ?? 'info'}`, `[${num(entry.atMs)}ms] ${entry.message ?? ''}`),
        );
      }
    }
  }

  function renderLibrary(snapshot) {
    clearDynamic('library');
    clearNode(sampleListEl);
    const allCount = num(snapshot.sampleCount);
    const maxSamples = num(snapshot.maxSamples, 40);
    const filtered = Array.isArray(snapshot.filteredSamples) ? snapshot.filteredSamples : [];
    libraryCountEl.textContent = `${allCount} / ${maxSamples} samples (${filtered.length} shown)`;

    if (filtered.length === 0) {
      sampleListEl.appendChild(makeEl(doc, 'div', 'pbds-empty', 'No DNA samples match the current filter.'));
      return;
    }

    for (const s of filtered) {
      const card = makeEl(doc, 'div', 'pbds-sample-card');
      if (!card.dataset) card.dataset = {};
      card.dataset.sampleId = s.id;
      card.dataset.grade = s.qualityCode ?? 'very_low';

      const head = makeEl(doc, 'div', 'pbds-sample-head');
      head.appendChild(
        makeEl(doc, 'span', 'pbds-sample-title', `${s.creatureName} (${s.qualityGrade}, ${num(s.qualityScore)})`),
      );
      const assignBtn = makeEl(doc, 'button', 'pbds-btn-assign', 'Assign Slot');
      assignBtn.type = 'button';
      if (!assignBtn.dataset) assignBtn.dataset = {};
      assignBtn.dataset.action = 'assignSlot';
      assignBtn.dataset.sampleId = s.id;
      trackDynamic('library', assignBtn, 'click', () => assignSampleToNextSlot(s.id));
      head.appendChild(assignBtn);

      card.appendChild(head);
      card.appendChild(
        makeEl(doc, 'div', 'pbds-sample-meta', `${s.id} | Species: ${s.species} | Biome: ${s.biome} | Lv ${num(s.level, 1)}`),
      );
      card.appendChild(buildStatBars(doc, s.stats));
      sampleListEl.appendChild(card);
    }
  }

  function renderCombiner(snapshot) {
    clearDynamic('combiner');
    clearNode(slotsContainerEl);

    const allSamples = Array.isArray(snapshot.samples) ? snapshot.samples : [];
    const byId = new Map(allSamples.map((s) => [s.id, s]));
    // Clear stale slot assignments if a sample was consumed or reset.
    for (let i = 0; i < 5; i += 1) {
      if (assignedSlots[i] && !byId.has(assignedSlots[i])) {
        assignedSlots[i] = null;
      }
    }

    const slotDefs = Array.isArray(snapshot.slotMatrix) && snapshot.slotMatrix.length === 5
      ? snapshot.slotMatrix
      : DEFAULT_SLOTS;

    for (let i = 0; i < 5; i += 1) {
      const def = slotDefs[i];
      const assignedId = assignedSlots[i];
      const sample = assignedId ? byId.get(assignedId) : null;
      const row = makeEl(doc, 'div', 'pbds-slot-row');
      if (!row.dataset) row.dataset = {};
      row.dataset.slot = String(i);
      row.dataset.filled = sample ? 'true' : 'false';

      const text = sample
        ? `Slot ${i + 1} (${def.label}): ${sample.creatureName} [${sample.qualityGrade} ${num(sample.qualityScore)}]`
        : `Slot ${i + 1} (${def.label}): Empty`;
      row.appendChild(makeEl(doc, 'span', 'pbds-slot-label', text));

      if (sample) {
        const clearBtn = makeEl(doc, 'button', 'pbds-btn-slot-clear', 'Remove');
        clearBtn.type = 'button';
        if (!clearBtn.dataset) clearBtn.dataset = {};
        clearBtn.dataset.action = 'clearSlot';
        clearBtn.dataset.slot = String(i);
        trackDynamic('combiner', clearBtn, 'click', () => {
          if (destroyed) return;
          assignedSlots[i] = null;
          if (latestSnapshot) renderCombiner(latestSnapshot);
        });
        row.appendChild(clearBtn);
      }

      slotsContainerEl.appendChild(row);
    }

    combineBtn.disabled = assignedSlots.some((id) => !id);

    clearNode(templatesListEl);
    const templates = Array.isArray(snapshot.templates) ? snapshot.templates : [];
    templatesCountEl.textContent = `${templates.length} / ${num(snapshot.maxTemplates, 24)} templates`;

    if (templates.length === 0) {
      templatesListEl.appendChild(makeEl(doc, 'div', 'pbds-empty', 'No creature templates crafted yet.'));
    } else {
      for (const tpl of templates) {
        const card = makeEl(doc, 'div', 'pbds-template-card');
        if (!card.dataset) card.dataset = {};
        card.dataset.templateId = tpl.id;
        card.dataset.grade = tpl.qualityCode ?? 'very_low';
        card.appendChild(
          makeEl(doc, 'div', 'pbds-template-title', `${tpl.name} (${tpl.qualityGrade}, ${num(tpl.qualityScore)})`),
        );
        const ham = tpl.ham ?? {};
        card.appendChild(
          makeEl(
            doc,
            'div',
            'pbds-template-meta',
            `Lv ${num(tpl.estimatedLevel, 1)} | Synergy +${num(tpl.synergyBonus)} | HAM ${num(ham.health)}/${num(ham.action)}/${num(ham.mind)} | Armor ${num(tpl.armorRating)} (K:${num(tpl.kineticResist)}% E:${num(tpl.energyResist)}%)`,
          ),
        );
        card.appendChild(buildStatBars(doc, tpl.stats));
        templatesListEl.appendChild(card);
      }
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnapshot = snapshot;
    const rem = num(snapshot.cooldownRemainingMs);
    const readyText = rem > 0 ? `Cooldown ${rem}ms` : 'Ready';
    statusEl.textContent = `${readyText} | ${num(snapshot.sampleCount)}/${num(snapshot.maxSamples, 40)} samples`;
    renderSampling(snapshot);
    renderLibrary(snapshot);
    renderCombiner(snapshot);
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
