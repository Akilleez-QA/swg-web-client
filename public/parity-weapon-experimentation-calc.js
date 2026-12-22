// Pure-DOM Weaponsmith Experimentation Point & Weighted Resource Calculator panel.
// Zero external dependencies, zero unsafe HTML/script sinks, strictly textContent.
// Works in both real browsers and minimal mock DOM environments.

const WEAPON_RESOURCE_ATTRS = Object.freeze(["CR","CD","DR","FL","HR","MA","OQ","PE","SR","UT","ER"]);
const WEAPON_RESOURCE_ATTR_LABELS = Object.freeze({"CR":"Cold Resistance","CD":"Conductivity","DR":"Decay Resistance","FL":"Flavor","HR":"Heat Resistance","MA":"Malleability","OQ":"Overall Quality","PE":"Potential Energy","SR":"Shock Resistance","UT":"Unit Toughness","ER":"Entangle Resistance"});
const WEAPON_EXP_ATTRS = Object.freeze(["damage","speed","elemental_damage","action_cost","range"]);
const WEAPON_EXP_ATTR_LABELS = Object.freeze({"damage":"Damage","speed":"Attack Speed","elemental_damage":"Elemental Damage","action_cost":"Action Cost","range":"Optimal Range"});
const WEAPON_SCHEMATIC_IDS = Object.freeze(["rifle","carbine","pistol","sword_1h","sword_2h","polearm","knuckler","heavy_weapon"]);
const WEAPON_SCHEMATIC_CATALOG = Object.freeze({"rifle":{"label":"T-21 Rifle"},"carbine":{"label":"DXR-6 Carbine"},"pistol":{"label":"Scatter Pistol"},"sword_1h":{"label":"Curved 1H Sword"},"sword_2h":{"label":"Power Hammer 2H Sword"},"polearm":{"label":"Vibro Lance Polearm"},"knuckler":{"label":"Vibro Unarmed Knuckler"},"heavy_weapon":{"label":"Heavy Particle Cannon"}});
const WEAPON_EXP_PRESET_IDS = Object.freeze(["max_dps","balanced","action_efficient","elemental_focus","range_speed"]);
const WEAPON_OUTCOME_TIERS = Object.freeze(["amazing_success","great_success","good_success","moderate_success","marginal_success","failure","critical_failure"]);
const WEAPON_EXP_PRESETS = Object.freeze({"max_dps":{"label":"Max DPS"},"balanced":{"label":"Balanced"},"action_efficient":{"label":"Action Efficient"},"elemental_focus":{"label":"Elemental Focus"},"range_speed":{"label":"Range & Speed"}});

const TABS = [
  { id: 'resources', label: 'Resource Mix' },
  { id: 'experimentation', label: 'Experimentation' },
  { id: 'dps', label: 'DPS Output' },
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

function ensureDataset(node) {
  if (!node.dataset) node.dataset = {};
  return node.dataset;
}

export function mountWeaponExperimentationCalcPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountWeaponExperimentationCalcPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountWeaponExperimentationCalcPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountWeaponExperimentationCalcPanel requires a weapon experimentation calc runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'resources';
  let unsubscribe = null;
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
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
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

  const root = makeEl(doc, 'section', 'parity-weapon-experimentation-calc-panel');
  ensureDataset(root).parityFeature = 'weapon-experimentation-calc';

  // Header
  const header = makeEl(doc, 'header', 'pwec-header');
  header.appendChild(makeEl(doc, 'h2', 'pwec-title', options.title ?? 'Weaponsmith Experimentation Calculator'));
  const badgeEl = makeEl(doc, 'span', 'pwec-badge', '0%');
  const dpsBadgeEl = makeEl(doc, 'span', 'pwec-header-dps', '0 DPS');
  header.appendChild(badgeEl);
  header.appendChild(dpsBadgeEl);
  root.appendChild(header);

  // Feedback bar
  const feedbackEl = makeEl(doc, 'div', 'pwec-feedback', '');
  root.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    ensureDataset(feedbackEl).kind = isError ? 'error' : 'info';
  }

  // Tab bar
  const tablist = makeEl(doc, 'div', 'pwec-tablist');
  setAttr(tablist, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    if (destroyed || !tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (let i = 0; i < TABS.length; i += 1) {
      const tab = TABS[i];
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      const selected = tab.id === activeTab;
      if (btn) {
        setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
        ensureDataset(btn).active = selected ? 'true' : 'false';
      }
      if (panel) {
        panel.hidden = !selected;
        ensureDataset(panel).active = selected ? 'true' : 'false';
      }
    }
  }

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'pwec-tab', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    ensureDataset(btn).tab = tab.id;
    trackStatic(btn, 'click', () => selectTab(tab.id));
    tablist.appendChild(btn);
    tabButtons.set(tab.id, btn);

    const panel = makeEl(doc, 'div', 'pwec-tabpanel');
    setAttr(panel, 'role', 'tabpanel');
    ensureDataset(panel).panel = tab.id;
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tablist);
  for (let i = 0; i < TABS.length; i += 1) {
    root.appendChild(tabPanels.get(TABS[i].id));
  }

  // --- Tab 1: Resource Mix ---
  const resPanel = tabPanels.get('resources');
  const schematicBar = makeEl(doc, 'div', 'pwec-schematic-bar');
  const qualitySummaryEl = makeEl(doc, 'div', 'pwec-quality-summary', '');
  const resourceGridEl = makeEl(doc, 'div', 'pwec-resource-grid');
  resPanel.appendChild(schematicBar);
  resPanel.appendChild(qualitySummaryEl);
  resPanel.appendChild(resourceGridEl);

  // --- Tab 2: Experimentation ---
  const expPanel = tabPanels.get('experimentation');
  const poolBarEl = makeEl(doc, 'div', 'pwec-pool-bar', '');
  const bonusRowEl = makeEl(doc, 'div', 'pwec-bonus-row');
  const presetBarEl = makeEl(doc, 'div', 'pwec-preset-bar');
  const allocListEl = makeEl(doc, 'div', 'pwec-alloc-list');
  const simBarEl = makeEl(doc, 'div', 'pwec-sim-bar');
  const simResultEl = makeEl(doc, 'div', 'pwec-sim-result', '');
  const draftControlsEl = makeEl(doc, 'div', 'pwec-draft-controls');
  const draftListEl = makeEl(doc, 'div', 'pwec-draft-list');
  expPanel.appendChild(poolBarEl);
  expPanel.appendChild(bonusRowEl);
  expPanel.appendChild(presetBarEl);
  expPanel.appendChild(allocListEl);
  expPanel.appendChild(simBarEl);
  expPanel.appendChild(simResultEl);
  expPanel.appendChild(draftControlsEl);
  expPanel.appendChild(draftListEl);

  // Static action controls in Experimentation tab
  const bonusKeys = [
    { key: 'skillBonus', label: 'Skill Bonus', max: 4 },
    { key: 'foodBonus', label: 'Food Bonus', max: 3 },
    { key: 'tapeBonus', label: 'Tape Bonus', max: 3 },
  ];
  for (let i = 0; i < bonusKeys.length; i += 1) {
    const info = bonusKeys[i];
    const btn = makeEl(doc, 'button', 'pwec-bonus-btn', `${info.label} +1`);
    setAttr(btn, 'type', 'button');
    ensureDataset(btn).action = 'bonus-inc';
    ensureDataset(btn).bonusKey = info.key;
    trackStatic(btn, 'click', () => {
      if (destroyed) return;
      const snap = runtime.getSnapshot();
      const next = Math.min(info.max, (snap.bonuses?.[info.key] ?? 0) + 1);
      const res = runtime.setSkillBonus({ [info.key]: next });
      setFeedback(res?.ok ? `${info.label}: +${next}` : (res?.message ?? 'bonus failed'), !res?.ok);
    });
    bonusRowEl.appendChild(btn);
  }

  for (let i = 0; i < WEAPON_EXP_PRESET_IDS.length; i += 1) {
    const presetId = WEAPON_EXP_PRESET_IDS[i];
    const preset = WEAPON_EXP_PRESETS[presetId];
    const btn = makeEl(doc, 'button', 'pwec-preset-btn', preset.label);
    setAttr(btn, 'type', 'button');
    ensureDataset(btn).action = 'preset';
    ensureDataset(btn).presetId = presetId;
    trackStatic(btn, 'click', () => {
      if (destroyed) return;
      const res = runtime.applyPresetAllocation(presetId);
      setFeedback(res?.ok ? `Applied ${preset.label}` : (res?.message ?? 'preset failed'), !res?.ok);
    });
    presetBarEl.appendChild(btn);
  }

  const resetBtn = makeEl(doc, 'button', 'pwec-reset-btn', 'Reset Points');
  setAttr(resetBtn, 'type', 'button');
  ensureDataset(resetBtn).action = 'reset-points';
  trackStatic(resetBtn, 'click', () => {
    if (destroyed) return;
    runtime.resetPoints();
    setFeedback('Experimentation points reset');
  });
  presetBarEl.appendChild(resetBtn);

  const simLevels = [
    { label: 'Simulate Critical (5)', rollIndex: 5 },
    { label: 'Simulate Average (50)', rollIndex: 50 },
    { label: 'Simulate Failure (98)', rollIndex: 98 },
  ];
  for (let i = 0; i < simLevels.length; i += 1) {
    const cfg = simLevels[i];
    const btn = makeEl(doc, 'button', 'pwec-sim-btn', cfg.label);
    setAttr(btn, 'type', 'button');
    ensureDataset(btn).action = 'simulate';
    ensureDataset(btn).rollIndex = String(cfg.rollIndex);
    trackStatic(btn, 'click', () => {
      if (destroyed) return;
      const res = runtime.simulateRollOutcome({ rollIndex: cfg.rollIndex });
      setFeedback(res?.ok ? `Outcome: ${res.simulation.selectedTier}` : (res?.message ?? 'sim failed'), !res?.ok);
    });
    simBarEl.appendChild(btn);
  }

  const saveDraftBtn = makeEl(doc, 'button', 'pwec-save-draft-btn', 'Save Draft');
  setAttr(saveDraftBtn, 'type', 'button');
  ensureDataset(saveDraftBtn).action = 'save-draft';
  trackStatic(saveDraftBtn, 'click', () => {
    if (destroyed) return;
    const snap = runtime.getSnapshot();
    const id = `draft_${snap.revision + 1}`;
    const res = runtime.saveDraft(id, `${snap.schematic.label} ${snap.weighted.qualityPct}%`);
    setFeedback(res?.ok ? `Saved ${res.draft.label}` : (res?.message ?? 'save failed'), !res?.ok);
  });
  draftControlsEl.appendChild(saveDraftBtn);

  // --- Tab 3: DPS Output ---
  const dpsPanel = tabPanels.get('dps');
  const statsGridEl = makeEl(doc, 'div', 'pwec-stats-grid');
  const outcomeBandsEl = makeEl(doc, 'div', 'pwec-outcome-bands');
  const parityInfoEl = makeEl(doc, 'div', 'pwec-parity-info', '');
  dpsPanel.appendChild(statsGridEl);
  dpsPanel.appendChild(outcomeBandsEl);
  dpsPanel.appendChild(parityInfoEl);

  function renderResources(snap) {
    clearDynamic('resources');
    clearNode(schematicBar);
    for (let i = 0; i < WEAPON_SCHEMATIC_IDS.length; i += 1) {
      const id = WEAPON_SCHEMATIC_IDS[i];
      const sch = WEAPON_SCHEMATIC_CATALOG[id];
      const btn = makeEl(doc, 'button', 'pwec-schematic-btn', sch.label);
      setAttr(btn, 'type', 'button');
      ensureDataset(btn).action = 'select-schematic';
      ensureDataset(btn).schematicId = id;
      ensureDataset(btn).active = snap?.schematic?.id === id ? 'true' : 'false';
      trackDynamic('resources', btn, 'click', () => {
        if (destroyed) return;
        const res = runtime.selectSchematic(id);
        setFeedback(res?.ok ? `Selected ${sch.label}` : (res?.message ?? 'schematic failed'), !res?.ok);
      });
      schematicBar.appendChild(btn);
    }

    const weighted = snap?.weighted && typeof snap.weighted === 'object' && !Array.isArray(snap.weighted)
      ? snap.weighted
      : {};
    qualitySummaryEl.textContent = `Weighted Quality: ${weighted.qualityPct ?? 0}% | Max Exp Cap: ${weighted.maxExpCap ?? 0}% | Cap/Bar: ${weighted.maxExpPointsPerBar ?? 0}`;

    const contributions = weighted.contributions && typeof weighted.contributions === 'object' && !Array.isArray(weighted.contributions)
      ? weighted.contributions
      : {};
    clearNode(resourceGridEl);
    for (let i = 0; i < WEAPON_RESOURCE_ATTRS.length; i += 1) {
      const attr = WEAPON_RESOURCE_ATTRS[i];
      const rawContrib = contributions[attr];
      const contrib = rawContrib && typeof rawContrib === 'object' && !Array.isArray(rawContrib)
        ? rawContrib
        : { weight: 0, value: 0, weightedPct: 0 };
      const row = makeEl(doc, 'div', 'pwec-res-row');
      ensureDataset(row).attr = attr;
      row.appendChild(makeEl(doc, 'span', 'pwec-res-code', `${attr} (${WEAPON_RESOURCE_ATTR_LABELS[attr]})`));
      row.appendChild(makeEl(doc, 'span', 'pwec-res-meta', `w=${contrib.weight} val=${contrib.value} (+${contrib.weightedPct}%)`));

      const bumpBtn = makeEl(doc, 'button', 'pwec-res-btn', '+50');
      setAttr(bumpBtn, 'type', 'button');
      ensureDataset(bumpBtn).action = 'res-bump';
      ensureDataset(bumpBtn).attr = attr;
      trackDynamic('resources', bumpBtn, 'click', () => {
        if (destroyed) return;
        const nextVal = Math.min(1000, (snap?.resources?.[attr] ?? 0) + 50);
        const res = runtime.setResourceStats({ [attr]: nextVal });
        setFeedback(res?.ok ? `${attr} set to ${nextVal}` : (res?.message ?? 'update failed'), !res?.ok);
      });
      row.appendChild(bumpBtn);
      resourceGridEl.appendChild(row);
    }
  }

  function renderExperimentation(snap) {
    clearDynamic('experimentation');
    const pool = snap?.pool && typeof snap.pool === 'object' && !Array.isArray(snap.pool)
      ? snap.pool
      : { spent: 0, total: 0, remaining: 0, base: 10, skillBonus: 0, foodBonus: 0, tapeBonus: 0 };
    poolBarEl.textContent = `Points: ${pool.spent} / ${pool.total} (Rem: ${pool.remaining}) | Base ${pool.base} + Skill ${pool.skillBonus} + Food ${pool.foodBonus} + Tape ${pool.tapeBonus}`;

    clearNode(allocListEl);
    for (let i = 0; i < WEAPON_EXP_ATTRS.length; i += 1) {
      const attr = WEAPON_EXP_ATTRS[i];
      const pts = snap?.allocation?.[attr] ?? 0;
      const cap = snap?.weighted?.maxExpPointsPerBar ?? 10;
      const row = makeEl(doc, 'div', 'pwec-alloc-row');
      ensureDataset(row).attr = attr;
      row.appendChild(makeEl(doc, 'span', 'pwec-alloc-label', WEAPON_EXP_ATTR_LABELS[attr]));
      row.appendChild(makeEl(doc, 'span', 'pwec-alloc-val', `${pts} / ${cap}`));

      const addBtn = makeEl(doc, 'button', 'pwec-alloc-btn', '+1');
      setAttr(addBtn, 'type', 'button');
      ensureDataset(addBtn).action = 'alloc-add';
      ensureDataset(addBtn).attr = attr;
      trackDynamic('experimentation', addBtn, 'click', () => {
        if (destroyed) return;
        const res = runtime.allocatePoint(attr, 1);
        setFeedback(res?.ok ? `${attr}: ${res.points}` : (res?.message ?? 'alloc failed'), !res?.ok);
      });

      const subBtn = makeEl(doc, 'button', 'pwec-alloc-btn', '-1');
      setAttr(subBtn, 'type', 'button');
      ensureDataset(subBtn).action = 'alloc-sub';
      ensureDataset(subBtn).attr = attr;
      trackDynamic('experimentation', subBtn, 'click', () => {
        if (destroyed) return;
        const res = runtime.allocatePoint(attr, -1);
        setFeedback(res?.ok ? `${attr}: ${res.points}` : (res?.message ?? 'alloc failed'), !res?.ok);
      });

      row.appendChild(subBtn);
      row.appendChild(addBtn);
      allocListEl.appendChild(row);
    }

    const sim = snap?.lastSimulation && typeof snap.lastSimulation === 'object' && !Array.isArray(snap.lastSimulation)
      ? snap.lastSimulation
      : null;
    if (sim) {
      simResultEl.textContent = `Simulated: ${sim.selectedTier} (x${sim.selectedMultiplier}) | Success ${sim.successPct}% / Failure ${sim.failurePct}%`;
    } else {
      simResultEl.textContent = 'No roll simulated yet (baseline x1.0).';
    }

    clearNode(draftListEl);
    const drafts = (Array.isArray(snap?.drafts) ? snap.drafts : []).filter(
      (d) => d && typeof d === 'object' && !Array.isArray(d),
    );
    for (let i = 0; i < drafts.length; i += 1) {
      const draft = drafts[i];
      const row = makeEl(doc, 'div', 'pwec-draft-row');
      ensureDataset(row).draftId = draft.id;
      row.appendChild(makeEl(doc, 'span', 'pwec-draft-label', `${draft.label} (${draft.output?.dps ?? 0} DPS)`));
      const delBtn = makeEl(doc, 'button', 'pwec-draft-del', 'Delete');
      setAttr(delBtn, 'type', 'button');
      ensureDataset(delBtn).action = 'delete-draft';
      ensureDataset(delBtn).draftId = draft.id;
      trackDynamic('experimentation', delBtn, 'click', () => {
        if (destroyed) return;
        const res = runtime.deleteDraft(draft.id);
        setFeedback(res?.ok ? `Deleted ${draft.id}` : (res?.message ?? 'delete failed'), !res?.ok);
      });
      row.appendChild(delBtn);
      draftListEl.appendChild(row);
    }
  }

  function renderDpsOutput(snap) {
    clearNode(statsGridEl);
    const out = snap?.output && typeof snap.output === 'object' && !Array.isArray(snap.output) ? snap.output : {};
    const rows = [
      ['schematic', 'Schematic', snap?.schematic?.label ?? 'Unknown'],
      ['minDamage', 'Min Damage', out.minDamage ?? 0],
      ['maxDamage', 'Max Damage', out.maxDamage ?? 0],
      ['avgDamage', 'Avg Damage', out.avgDamage ?? 0],
      ['speed', 'Attack Speed', `${out.speed ?? 0}s`],
      ['dps', 'DPS', out.dps ?? 0],
      ['actionCost', 'Action Cost', out.actionCost ?? 0],
      ['dpsPerAction', 'Effective DPS / Action', out.dpsPerAction ?? 0],
      ['elementalDamage', 'Elemental Damage', out.elementalDamage ?? 0],
      ['range', 'Optimal Range', `${out.range ?? 0}m`],
      ['qualityPct', 'Weighted Quality', `${snap?.weighted?.qualityPct ?? 0}%`],
      ['maxExpCap', 'Max Exp Cap', `${snap?.weighted?.maxExpCap ?? 0}%`],
    ];

    for (let i = 0; i < rows.length; i += 1) {
      const [key, label, value] = rows[i];
      const cell = makeEl(doc, 'div', 'pwec-stat-row');
      ensureDataset(cell).stat = key;
      cell.appendChild(makeEl(doc, 'span', 'pwec-stat-label', label));
      cell.appendChild(makeEl(doc, 'span', 'pwec-stat-value', String(value)));
      statsGridEl.appendChild(cell);
    }

    clearNode(outcomeBandsEl);
    const chances = snap?.lastSimulation?.chances && typeof snap.lastSimulation.chances === 'object' && !Array.isArray(snap.lastSimulation.chances)
      ? snap.lastSimulation.chances
      : null;
    if (chances) {
      for (let i = 0; i < WEAPON_OUTCOME_TIERS.length; i += 1) {
        const tier = WEAPON_OUTCOME_TIERS[i];
        const band = makeEl(doc, 'div', 'pwec-band-row', `${tier}: ${chances[tier] ?? 0}%`);
        ensureDataset(band).tier = tier;
        outcomeBandsEl.appendChild(band);
      }
    }

    const parity = snap?.parity && typeof snap.parity === 'object' && !Array.isArray(snap.parity)
      ? snap.parity
      : {};
    parityInfoEl.textContent = `Parity: ${parity.resourceListMessage ?? 'none'} (${parity.resourceListOwner ?? 'unknown'}) indexed=${Boolean(parity.resourceListIndexed)}`;
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot ?? runtime.getSnapshot();
    const snap = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    badgeEl.textContent = `${snap?.weighted?.qualityPct ?? 0}%`;
    dpsBadgeEl.textContent = `${snap?.output?.dps ?? 0} DPS`;
    renderResources(snap);
    renderExperimentation(snap);
    renderDpsOutput(snap);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (let i = 0; i < staticListeners.length; i += 1) {
      const item = staticListeners[i];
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

  selectTab(activeTab);
  container.appendChild(root);
  update(runtime.getSnapshot());

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
