// Pure-DOM Combat Hit Damage & Armor Mitigation Pipeline panel.
// Zero external dependencies, zero Node APIs, strictly safe DOM construction
// using textContent only (no HTML string sinks or dynamic code evaluation).

const TABS = Object.freeze([
  Object.freeze({ id: 'pipeline-setup', label: 'Pipeline Setup' }),
  Object.freeze({ id: 'hit-breakdown', label: 'Hit Breakdown' }),
  Object.freeze({ id: 'scenarios', label: 'Scenarios' }),
]);

const TIER_OPTIONS = Object.freeze([
  Object.freeze({ value: '0', label: 'None (0)' }),
  Object.freeze({ value: '1', label: 'Light (1)' }),
  Object.freeze({ value: '2', label: 'Medium (2)' }),
  Object.freeze({ value: '3', label: 'Heavy (3)' }),
]);

const DAMAGE_TYPE_OPTIONS = Object.freeze([
  'kinetic',
  'energy',
  'blast',
  'heat',
  'cold',
  'electricity',
  'acid',
  'stun',
  'lightsaber',
]);

const POSTURE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'standing', label: 'Standing' }),
  Object.freeze({ value: 'kneeling', label: 'Kneeling' }),
  Object.freeze({ value: 'prone', label: 'Prone' }),
  Object.freeze({ value: 'knockedDown', label: 'Knocked Down' }),
]);

const STATE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'dizzy', label: 'Dizzy' }),
  Object.freeze({ value: 'stunned', label: 'Stunned' }),
  Object.freeze({ value: 'blinded', label: 'Blinded' }),
  Object.freeze({ value: 'intimidated', label: 'Intimidated' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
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

function formatNum(value, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  return digits > 0 ? value.toFixed(digits) : String(Math.round(value));
}

function formatPct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0%';
  return `${value.toFixed(1)}%`;
}

function formatTriple(triple) {
  if (!triple || typeof triple !== 'object') return '0 / 0 / 0';
  return `${formatNum(triple.min)} / ${formatNum(triple.avg)} / ${formatNum(triple.max)}`;
}

export function mountCombatArmorMitigationPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCombatArmorMitigationPanel requires a container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCombatArmorMitigationPanel requires a DOM document');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'pipeline-setup';
  let lastSnapshot = runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null;
  let feedbackText = '';
  let compareSelection = [];
  let unsubscribe = null;

  const listeners = [];
  function trackListener(node, type, fn, scope = 'static') {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    listeners.push({ node, type, fn, scope });
  }

  function clearScopedListeners(scope) {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      if (listeners[i].scope === scope) {
        const { node, type, fn } = listeners[i];
        if (typeof node.removeEventListener === 'function') {
          node.removeEventListener(type, fn);
        }
        listeners.splice(i, 1);
      }
    }
  }

  function setFeedback(result, label) {
    if (!result || typeof result !== 'object') {
      feedbackText = '';
      return;
    }
    feedbackText = result.ok
      ? `${label}: saved`
      : `${label}: ${typeof result.reason === 'string' ? result.reason : 'rejected'}`;
  }

  // Root element
  const el = makeEl(doc, 'section', 'parity-combat-armor-mitigation');
  setData(el, 'parityFeature', 'combat-armor-mitigation');
  setAttr(el, 'data-parity-feature', 'combat-armor-mitigation');
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Combat Armor Mitigation Pipeline');

  // Header
  const header = makeEl(doc, 'header', 'pcam-header');
  header.appendChild(makeEl(doc, 'h3', 'pcam-title', options.title ?? 'Combat Armor Mitigation Pipeline'));
  const dpsBadge = makeEl(doc, 'span', 'pcam-dps-badge', 'DPS: 0.0');
  setData(dpsBadge, 'role', 'dps-badge');
  const ttkBadge = makeEl(doc, 'span', 'pcam-ttk-badge', 'TTK: N/A');
  setData(ttkBadge, 'role', 'ttk-badge');
  const feedbackEl = makeEl(doc, 'span', 'pcam-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  header.appendChild(dpsBadge);
  header.appendChild(ttkBadge);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pcam-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pcam-tab-btn', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tabId', tab.id);
    setAttr(btn, 'data-tab-id', tab.id);
    trackListener(btn, 'click', () => {
      if (destroyed || activeTab === tab.id) return;
      activeTab = tab.id;
      render(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Panel body
  const body = makeEl(doc, 'div', 'pcam-body');
  setData(body, 'role', 'tab-body');
  el.appendChild(body);

  function addLabeledRow(parent, label, valueText, className = 'pcam-row') {
    const row = makeEl(doc, 'div', className);
    row.appendChild(makeEl(doc, 'span', 'pcam-row-label', label));
    row.appendChild(makeEl(doc, 'span', 'pcam-row-value', valueText));
    parent.appendChild(row);
    return row;
  }

  function renderPipelineSetup(snap) {
    const pane = makeEl(doc, 'div', 'pcam-pane');
    setData(pane, 'tabPane', 'pipeline-setup');

    const w = snap.attackerWeapon;
    const a = snap.defenderArmor;
    const m = snap.combatModifiers;
    const p = snap.targetPool;

    // Weapon card
    const weaponCard = makeEl(doc, 'div', 'pcam-card');
    weaponCard.appendChild(makeEl(doc, 'h4', 'pcam-card-title', 'Attacker Weapon'));
    addLabeledRow(weaponCard, 'Name', w.name);
    addLabeledRow(weaponCard, 'Damage (Min / Max)', `${formatNum(w.minDamage, 0)} / ${formatNum(w.maxDamage, 0)}`);
    addLabeledRow(weaponCard, 'Speed (s)', formatNum(w.speedSeconds, 2));
    addLabeledRow(weaponCard, 'Damage Type', w.damageType);
    addLabeledRow(weaponCard, 'Armor Piercing', `${w.armorPiercing} (${snap.breakdown.apVsArmor.armorPiercingLabel})`);
    addLabeledRow(weaponCard, 'Wound Chance', formatPct(w.woundChancePct));

    const apControl = makeEl(doc, 'div', 'pcam-control-row');
    apControl.appendChild(makeEl(doc, 'span', 'pcam-control-label', 'Set AP Tier:'));
    for (const opt of TIER_OPTIONS) {
      const btn = makeEl(doc, 'button', w.armorPiercing === Number(opt.value) ? 'pcam-chip pcam-chip-active' : 'pcam-chip', opt.label);
      setAttr(btn, 'type', 'button');
      setData(btn, 'action', 'set-ap');
      setData(btn, 'value', opt.value);
      trackListener(btn, 'click', () => {
        if (destroyed || !runtime?.setAttackerWeapon) return;
        setFeedback(runtime.setAttackerWeapon({ armorPiercing: Number(opt.value) }), 'AP');
        render(runtime.getSnapshot());
      }, 'body');
      apControl.appendChild(btn);
    }
    weaponCard.appendChild(apControl);

    const typeControl = makeEl(doc, 'div', 'pcam-control-row');
    typeControl.appendChild(makeEl(doc, 'span', 'pcam-control-label', 'Damage Type:'));
    for (const dmgType of DAMAGE_TYPE_OPTIONS) {
      const btn = makeEl(doc, 'button', w.damageType === dmgType ? 'pcam-chip pcam-chip-active' : 'pcam-chip', dmgType);
      setAttr(btn, 'type', 'button');
      setData(btn, 'action', 'set-damage-type');
      setData(btn, 'value', dmgType);
      trackListener(btn, 'click', () => {
        if (destroyed || !runtime?.setAttackerWeapon) return;
        setFeedback(runtime.setAttackerWeapon({ damageType: dmgType }), 'Type');
        render(runtime.getSnapshot());
      }, 'body');
      typeControl.appendChild(btn);
    }
    weaponCard.appendChild(typeControl);
    pane.appendChild(weaponCard);

    // Armor card
    const armorCard = makeEl(doc, 'div', 'pcam-card');
    armorCard.appendChild(makeEl(doc, 'h4', 'pcam-card-title', 'Defender Armor'));
    addLabeledRow(armorCard, 'Set Name', a.name);
    addLabeledRow(armorCard, 'Armor Rating', `${a.rating} (${snap.breakdown.apVsArmor.armorRatingLabel})`);
    addLabeledRow(armorCard, 'Base Resist', formatPct(a.resistPct));
    addLabeledRow(armorCard, 'Effective Resist', formatPct(snap.breakdown.resist.effectiveResistPct));

    const arControl = makeEl(doc, 'div', 'pcam-control-row');
    arControl.appendChild(makeEl(doc, 'span', 'pcam-control-label', 'Set AR Tier:'));
    for (const opt of TIER_OPTIONS) {
      const btn = makeEl(doc, 'button', a.rating === Number(opt.value) ? 'pcam-chip pcam-chip-active' : 'pcam-chip', opt.label);
      setAttr(btn, 'type', 'button');
      setData(btn, 'action', 'set-ar');
      setData(btn, 'value', opt.value);
      trackListener(btn, 'click', () => {
        if (destroyed || !runtime?.setDefenderArmor) return;
        setFeedback(runtime.setDefenderArmor({ rating: Number(opt.value) }), 'Armor');
        render(runtime.getSnapshot());
      }, 'body');
      arControl.appendChild(btn);
    }
    armorCard.appendChild(arControl);
    pane.appendChild(armorCard);

    // Modifiers card
    const modCard = makeEl(doc, 'div', 'pcam-card');
    modCard.appendChild(makeEl(doc, 'h4', 'pcam-card-title', 'Posture & Defender States'));
    addLabeledRow(modCard, 'Attacker Posture', m.attackerPosture);
    addLabeledRow(modCard, 'Defender Posture', m.defenderPosture);
    addLabeledRow(modCard, 'Defender States', m.defenderStates.length ? m.defenderStates.join(', ') : 'None');
    addLabeledRow(modCard, 'Target Pool', `${p.name}: ${formatNum(p.current, 0)} / ${formatNum(p.max, 0)} (Wounds: ${formatNum(p.wounds, 0)}, BF: ${formatPct(p.battleFatiguePct)})`);

    const postureControl = makeEl(doc, 'div', 'pcam-control-row');
    postureControl.appendChild(makeEl(doc, 'span', 'pcam-control-label', 'Defender Posture:'));
    for (const opt of POSTURE_OPTIONS) {
      const btn = makeEl(doc, 'button', m.defenderPosture === opt.value ? 'pcam-chip pcam-chip-active' : 'pcam-chip', opt.label);
      setAttr(btn, 'type', 'button');
      setData(btn, 'action', 'set-def-posture');
      setData(btn, 'value', opt.value);
      trackListener(btn, 'click', () => {
        if (destroyed || !runtime?.setCombatModifiers) return;
        setFeedback(runtime.setCombatModifiers({ defenderPosture: opt.value }), 'Posture');
        render(runtime.getSnapshot());
      }, 'body');
      postureControl.appendChild(btn);
    }
    modCard.appendChild(postureControl);

    const stateControl = makeEl(doc, 'div', 'pcam-control-row');
    stateControl.appendChild(makeEl(doc, 'span', 'pcam-control-label', 'Toggle State:'));
    for (const opt of STATE_OPTIONS) {
      const active = m.defenderStates.includes(opt.value);
      const btn = makeEl(doc, 'button', active ? 'pcam-chip pcam-chip-active' : 'pcam-chip', opt.label);
      setAttr(btn, 'type', 'button');
      setData(btn, 'action', 'toggle-state');
      setData(btn, 'value', opt.value);
      trackListener(btn, 'click', () => {
        if (destroyed || !runtime?.setCombatModifiers) return;
        const current = runtime.getSnapshot().combatModifiers.defenderStates;
        const nextStates = current.includes(opt.value)
          ? current.filter((s) => s !== opt.value)
          : [...current, opt.value];
        setFeedback(runtime.setCombatModifiers({ defenderStates: nextStates }), 'States');
        render(runtime.getSnapshot());
      }, 'body');
      stateControl.appendChild(btn);
    }
    modCard.appendChild(stateControl);
    pane.appendChild(modCard);

    return pane;
  }

  function renderHitBreakdown(snap) {
    const pane = makeEl(doc, 'div', 'pcam-pane');
    setData(pane, 'tabPane', 'hit-breakdown');

    const bd = snap.breakdown;
    const stageCard = makeEl(doc, 'div', 'pcam-card');
    stageCard.appendChild(makeEl(doc, 'h4', 'pcam-card-title', 'Damage Pipeline Stages (Min / Avg / Max)'));
    addLabeledRow(stageCard, '1. Raw Weapon Damage', formatTriple(bd.stages.raw));
    addLabeledRow(stageCard, `2. After AP vs AR (${bd.apVsArmor.multiplier}x)`, formatTriple(bd.stages.postAp));
    addLabeledRow(stageCard, `3. After Resist (${formatPct(bd.resist.effectiveResistPct)})`, formatTriple(bd.stages.postResist));
    addLabeledRow(stageCard, `4. After Posture/States (${bd.modifiers.combinedMultiplier}x)`, formatTriple(bd.stages.finalBase));
    addLabeledRow(stageCard, '5. Weighted Hit-Location Final', formatTriple(bd.stages.weightedFinal));
    addLabeledRow(stageCard, 'Total Mitigation', formatPct(bd.summary.totalMitigationPct));
    pane.appendChild(stageCard);

    const locCard = makeEl(doc, 'div', 'pcam-card');
    locCard.appendChild(makeEl(doc, 'h4', 'pcam-card-title', 'Hit Location Distribution'));
    for (const key of ['body', 'head', 'legs']) {
      const loc = bd.hitLocations[key];
      const text = `${formatTriple(loc.final)} | Resist ${formatPct(loc.effectiveResistPct)} | Pool: ${loc.pool} | Wound/Hit: ${formatNum(loc.estimatedWoundPerHit)}`;
      addLabeledRow(locCard, `${loc.label} (${loc.weightPct}%)`, text);
    }
    pane.appendChild(locCard);

    const ttkCard = makeEl(doc, 'div', 'pcam-card');
    ttkCard.appendChild(makeEl(doc, 'h4', 'pcam-card-title', 'Wounds, Fatigue & Time-To-Kill'));
    addLabeledRow(ttkCard, 'Effective HP / Max', `${formatNum(bd.woundsAndFatigue.effectiveCurrent, 0)} / ${formatNum(bd.woundsAndFatigue.effectiveMax, 0)}`);
    addLabeledRow(ttkCard, 'Battle Fatigue', `${formatPct(bd.woundsAndFatigue.battleFatiguePct)} (${bd.woundsAndFatigue.battleFatigueMultiplier}x wound pressure)`);
    addLabeledRow(ttkCard, 'Expected Wound / Hit', formatNum(bd.woundsAndFatigue.estimatedWoundPerHit, 2));
    addLabeledRow(ttkCard, 'Effective Speed', `${formatNum(bd.summary.effectiveSpeedSeconds, 2)}s`);
    addLabeledRow(ttkCard, 'DPS (Min / Avg / Max)', `${formatNum(bd.summary.minDps)} / ${formatNum(bd.summary.dps)} / ${formatNum(bd.summary.maxDps)}`);
    addLabeledRow(ttkCard, 'Hits To Kill', bd.summary.hitsToKill === null ? 'N/A' : String(bd.summary.hitsToKill));
    addLabeledRow(ttkCard, 'Time To Kill', bd.summary.ttkSeconds === null ? 'N/A' : `${formatNum(bd.summary.ttkSeconds)}s`);
    pane.appendChild(ttkCard);

    return pane;
  }

  function renderScenarios(snap) {
    const pane = makeEl(doc, 'div', 'pcam-pane');
    setData(pane, 'tabPane', 'scenarios');

    const controls = makeEl(doc, 'div', 'pcam-card');
    controls.appendChild(makeEl(doc, 'h4', 'pcam-card-title', `Saved Scenarios (${snap.scenarioCount} / ${snap.maxScenarios})`));
    const saveBtn = makeEl(doc, 'button', 'pcam-btn', 'Record Current Scenario');
    setAttr(saveBtn, 'type', 'button');
    setData(saveBtn, 'action', 'record-scenario');
    trackListener(saveBtn, 'click', () => {
      if (destroyed || !runtime?.recordScenario) return;
      const idx = runtime.getSnapshot().scenarioCount + 1;
      setFeedback(runtime.recordScenario(`Scenario ${idx}`), 'Record');
      render(runtime.getSnapshot());
    }, 'body');
    controls.appendChild(saveBtn);
    pane.appendChild(controls);

    const listCard = makeEl(doc, 'div', 'pcam-card');
    if (snap.scenarios.length === 0) {
      listCard.appendChild(makeEl(doc, 'p', 'pcam-empty', 'No saved scenarios yet.'));
    } else {
      for (const sc of snap.scenarios) {
        const row = makeEl(doc, 'div', 'pcam-scenario-row');
        setData(row, 'scenarioId', sc.id);
        const summary = `${sc.label} — ${sc.weaponName} vs ${sc.armorName} | Final Avg: ${formatNum(sc.finalAvg)} | DPS: ${formatNum(sc.dps)} | TTK: ${sc.ttkSeconds === null ? 'N/A' : `${formatNum(sc.ttkSeconds)}s`}`;
        row.appendChild(makeEl(doc, 'span', 'pcam-scenario-text', summary));

        const cmpBtn = makeEl(
          doc,
          'button',
          compareSelection.includes(sc.id) ? 'pcam-chip pcam-chip-active' : 'pcam-chip',
          compareSelection.includes(sc.id) ? 'Selected' : 'Compare',
        );
        setAttr(cmpBtn, 'type', 'button');
        setData(cmpBtn, 'action', 'select-compare');
        setData(cmpBtn, 'scenarioId', sc.id);
        trackListener(cmpBtn, 'click', () => {
          if (destroyed) return;
          if (compareSelection.includes(sc.id)) {
            compareSelection = compareSelection.filter((id) => id !== sc.id);
          } else {
            compareSelection = [...compareSelection, sc.id].slice(-2);
          }
          render(lastSnapshot);
        }, 'body');
        row.appendChild(cmpBtn);

        const rmBtn = makeEl(doc, 'button', 'pcam-chip', 'Remove');
        setAttr(rmBtn, 'type', 'button');
        setData(rmBtn, 'action', 'remove-scenario');
        setData(rmBtn, 'scenarioId', sc.id);
        trackListener(rmBtn, 'click', () => {
          if (destroyed || !runtime?.removeScenario) return;
          compareSelection = compareSelection.filter((id) => id !== sc.id);
          setFeedback(runtime.removeScenario(sc.id), 'Remove');
          render(runtime.getSnapshot());
        }, 'body');
        row.appendChild(rmBtn);
        listCard.appendChild(row);
      }
    }
    pane.appendChild(listCard);

    if (compareSelection.length === 2 && runtime?.compareScenarios) {
      const cmp = runtime.compareScenarios(compareSelection[0], compareSelection[1]);
      if (cmp.ok) {
        const cmpCard = makeEl(doc, 'div', 'pcam-card');
        setData(cmpCard, 'role', 'scenario-comparison');
        cmpCard.appendChild(makeEl(doc, 'h4', 'pcam-card-title', `Comparison: ${cmp.a.label} vs ${cmp.b.label}`));
        addLabeledRow(cmpCard, 'Final Avg Delta (B - A)', formatNum(cmp.deltas.finalAvg));
        addLabeledRow(cmpCard, 'DPS Delta (B - A)', formatNum(cmp.deltas.dps));
        addLabeledRow(cmpCard, 'Mitigation Delta (B - A)', formatPct(cmp.deltas.totalMitigationPct));
        addLabeledRow(cmpCard, 'TTK Delta (B - A)', cmp.deltas.ttkSeconds === null ? 'N/A' : `${formatNum(cmp.deltas.ttkSeconds)}s`);
        addLabeledRow(cmpCard, 'Higher DPS Winner', cmp.winnerByDps);
        pane.appendChild(cmpCard);
      }
    }

    return pane;
  }

  function render(snapshot) {
    if (destroyed) return;
    lastSnapshot = snapshot ?? (runtime?.getSnapshot ? runtime.getSnapshot() : lastSnapshot);
    if (!lastSnapshot) return;

    const summary = lastSnapshot.breakdown.summary;
    dpsBadge.textContent = `DPS: ${formatNum(summary.dps)}`;
    ttkBadge.textContent = summary.ttkSeconds === null ? 'TTK: N/A' : `TTK: ${formatNum(summary.ttkSeconds)}s`;
    feedbackEl.textContent = feedbackText;

    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      if (!btn) continue;
      const isSelected = tab.id === activeTab;
      btn.className = isSelected ? 'pcam-tab-btn pcam-tab-active' : 'pcam-tab-btn';
      setAttr(btn, 'aria-selected', isSelected ? 'true' : 'false');
    }

    clearScopedListeners('body');
    clearNode(body);

    if (activeTab === 'pipeline-setup') {
      body.appendChild(renderPipelineSetup(lastSnapshot));
    } else if (activeTab === 'hit-breakdown') {
      body.appendChild(renderHitBreakdown(lastSnapshot));
    } else {
      body.appendChild(renderScenarios(lastSnapshot));
    }
  }

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      if (!destroyed) render(snap);
    });
  }

  container.appendChild(el);
  render(lastSnapshot);

  function update(nextSnapshot) {
    if (destroyed) return;
    render(nextSnapshot ?? (runtime?.getSnapshot ? runtime.getSnapshot() : lastSnapshot));
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      const { node, type, fn } = listeners[i];
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(type, fn);
      }
    }
    listeners.length = 0;
    clearNode(body);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
