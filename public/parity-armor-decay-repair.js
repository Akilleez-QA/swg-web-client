// Pure-DOM Armor Segment Decay, Resist Curve & Repair Kit Planner panel.
// Strictly textContent rendering, zero unsafe markup sinks, zero dynamic code execution.

const TABS = Object.freeze([
  Object.freeze({ id: 'loadout', label: 'Armor Loadout' }),
  Object.freeze({ id: 'damage', label: 'Damage & Decay' }),
  Object.freeze({ id: 'repair', label: 'Repair Planner' }),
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

const REPAIR_KIT_OPTIONS = Object.freeze([
  Object.freeze({ tier: 1, id: 'kit_basic', label: 'Field Repair Kit (T1, 500 cr, Skill 0)' }),
  Object.freeze({ tier: 2, id: 'kit_standard', label: 'Standard Armor Kit (T2, 1500 cr, Skill 25)' }),
  Object.freeze({ tier: 3, id: 'kit_advanced', label: 'Advanced Armor Kit (T3, 4000 cr, Skill 50)' }),
  Object.freeze({ tier: 4, id: 'kit_master', label: 'Master Armorsmith Kit (T4, 9500 cr, Skill 75)' }),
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

function formatPct(ratio) {
  if (!Number.isFinite(ratio)) return '0%';
  const clamped = Math.max(0, Math.min(1, ratio));
  return `${Math.round(clamped * 100)}%`;
}

function formatInt(value) {
  return Number.isFinite(value) ? String(Math.round(value)) : '0';
}

export function mountArmorDecayRepairPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountArmorDecayRepairPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountArmorDecayRepairPanel requires an armor-decay-repair runtime');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountArmorDecayRepairPanel requires a DOM document');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'loadout';
  let lastSnapshot = runtime.getSnapshot();
  let lastSimulation = null;
  let feedbackText = '';
  let selectedSlot = 'chest';
  let selectedDamageType = 'kinetic';
  let selectedDamageAmount = '500';
  let selectedSimHits = '25';
  let selectedKitTier = 1;
  let unsubscribe = null;

  const staticListeners = [];
  const dynamicListeners = [];

  function listen(target, type, fn, isDynamic = false) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn);
    const list = isDynamic ? dynamicListeners : staticListeners;
    list.push({ target, type, fn });
  }

  function clearDynamicListeners() {
    while (dynamicListeners.length > 0) {
      const entry = dynamicListeners.pop();
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.type, entry.fn);
      }
    }
  }

  const el = makeEl(doc, 'section', 'parity-armor-decay-repair');
  setData(el, 'parityFeature', 'armor-decay-repair');
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Armor Decay & Repair Planner');

  // Header
  const header = makeEl(doc, 'header', 'padr-header');
  const titleEl = makeEl(doc, 'h2', 'padr-title', options.title ?? 'Armor Decay & Repair Planner');
  const coverageBadge = makeEl(doc, 'span', 'padr-coverage-badge', '0 / 9 slots');
  const effBadge = makeEl(doc, 'span', 'padr-eff-badge', 'Eff 0%');
  const feedbackEl = makeEl(doc, 'span', 'padr-feedback', '');
  setAttr(feedbackEl, 'role', 'status');
  header.appendChild(titleEl);
  header.appendChild(coverageBadge);
  header.appendChild(effBadge);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'padr-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'padr-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      render();
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  const body = makeEl(doc, 'div', 'padr-body');
  setAttr(body, 'role', 'tabpanel');
  el.appendChild(body);

  function setFeedback(text) {
    feedbackText = String(text ?? '');
    feedbackEl.textContent = feedbackText;
  }

  function renderLoadoutTab(snap) {
    const wrap = makeEl(doc, 'div', 'padr-loadout');
    const summaryRow = makeEl(
      doc,
      'div',
      'padr-summary-row',
      `TANO Tag: ${snap.parity.tanoTag} (${snap.parity.tanoName}) | Alerts: ${snap.alerts.length} | Skill: ${snap.repairSkill}`,
    );
    wrap.appendChild(summaryRow);

    const list = makeEl(doc, 'ul', 'padr-slot-list');
    for (const entry of snap.slots) {
      const row = makeEl(doc, 'li', `padr-slot-row padr-alert-${entry.alertLevel}`);
      setData(row, 'slot', entry.slot);
      setData(row, 'alert', entry.alertLevel);

      const labelText = entry.equipped
        ? `${entry.label}: ${entry.piece.name}`
        : `${entry.label}: (Empty)`;
      row.appendChild(makeEl(doc, 'span', 'padr-slot-name', labelText));

      const statsText = entry.equipped
        ? `Cond ${formatInt(entry.piece.condition)}/${formatInt(entry.piece.maxCondition)} (Base ${formatInt(entry.piece.originalMaxCondition)}) | Eff ${formatPct(entry.effectiveness)} | ${entry.alertLevel.toUpperCase()}`
        : 'Unarmored (0% mitigation)';
      row.appendChild(makeEl(doc, 'span', 'padr-slot-stats', statsText));

      const barTrack = makeEl(doc, 'div', 'padr-cond-track');
      const barFill = makeEl(doc, 'div', 'padr-cond-fill');
      barFill.style.width = formatPct(entry.conditionRatio);
      barTrack.appendChild(barFill);
      row.appendChild(barTrack);

      const actions = makeEl(doc, 'div', 'padr-slot-actions');
      if (entry.equipped) {
        const unequipBtn = makeEl(doc, 'button', 'padr-btn-unequip', 'Unequip');
        unequipBtn.type = 'button';
        setData(unequipBtn, 'slot', entry.slot);
        listen(
          unequipBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.unequipPiece !== 'function') return;
            const res = runtime.unequipPiece(entry.slot);
            setFeedback(res.ok ? `Unequipped ${entry.label}` : `Error: ${res.reason}`);
            render();
          },
          true,
        );
        actions.appendChild(unequipBtn);
      } else {
        const equipBtn = makeEl(doc, 'button', 'padr-btn-equip-preset', 'Equip Composite');
        equipBtn.type = 'button';
        setData(equipBtn, 'slot', entry.slot);
        listen(
          equipBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.equipPiece !== 'function') return;
            const res = runtime.equipPiece(entry.slot, { preset: 'composite' });
            setFeedback(res.ok ? `Equipped Composite on ${entry.label}` : `Error: ${res.reason}`);
            render();
          },
          true,
        );
        actions.appendChild(equipBtn);
      }
      row.appendChild(actions);
      list.appendChild(row);
    }
    wrap.appendChild(list);
    return wrap;
  }

  function renderDamageTab(snap) {
    const wrap = makeEl(doc, 'div', 'padr-damage');

    // Average effective resists grid
    const resistList = makeEl(doc, 'ul', 'padr-resist-list');
    for (const type of DAMAGE_TYPE_OPTIONS) {
      const avg = snap.coverage.averageResists[type] ?? 0;
      const item = makeEl(doc, 'li', 'padr-resist-item', `${type}: ${avg}%`);
      setData(item, 'damageType', type);
      resistList.appendChild(item);
    }
    wrap.appendChild(resistList);

    // Hit & simulation controls
    const controls = makeEl(doc, 'div', 'padr-damage-controls');

    const slotSelect = makeEl(doc, 'select', 'padr-hit-slot');
    for (const entry of snap.slots) {
      const opt = makeEl(doc, 'option', '', entry.label);
      opt.value = entry.slot;
      if (entry.slot === selectedSlot) opt.selected = true;
      slotSelect.appendChild(opt);
    }
    slotSelect.value = selectedSlot;
    listen(
      slotSelect,
      'change',
      () => {
        selectedSlot = slotSelect.value || 'chest';
      },
      true,
    );
    controls.appendChild(slotSelect);

    const typeSelect = makeEl(doc, 'select', 'padr-hit-type');
    for (const type of DAMAGE_TYPE_OPTIONS) {
      const opt = makeEl(doc, 'option', '', type);
      opt.value = type;
      if (type === selectedDamageType) opt.selected = true;
      typeSelect.appendChild(opt);
    }
    typeSelect.value = selectedDamageType;
    listen(
      typeSelect,
      'change',
      () => {
        selectedDamageType = typeSelect.value || 'kinetic';
      },
      true,
    );
    controls.appendChild(typeSelect);

    const dmgInput = makeEl(doc, 'input', 'padr-hit-amount');
    dmgInput.type = 'number';
    dmgInput.min = '1';
    dmgInput.value = selectedDamageAmount;
    listen(
      dmgInput,
      'input',
      () => {
        selectedDamageAmount = dmgInput.value;
      },
      true,
    );
    controls.appendChild(dmgInput);

    const hitBtn = makeEl(doc, 'button', 'padr-btn-apply-hit', 'Apply Hit');
    hitBtn.type = 'button';
    listen(
      hitBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.applyDamageHit !== 'function') return;
        const amount = Number(dmgInput.value);
        const res = runtime.applyDamageHit(slotSelect.value || selectedSlot, typeSelect.value || selectedDamageType, amount);
        setFeedback(
          res.ok
            ? `Hit ${res.slot} (${res.damageType}): mitigated ${formatInt(res.mitigatedDamage)}, net ${formatInt(res.netDamage)}`
            : `Error: ${res.reason}`,
        );
        render();
      },
      true,
    );
    controls.appendChild(hitBtn);

    const simInput = makeEl(doc, 'input', 'padr-sim-count');
    simInput.type = 'number';
    simInput.min = '1';
    simInput.max = '500';
    simInput.value = selectedSimHits;
    listen(
      simInput,
      'input',
      () => {
        selectedSimHits = simInput.value;
      },
      true,
    );
    controls.appendChild(simInput);

    const simBtn = makeEl(doc, 'button', 'padr-btn-simulate', 'Simulate Hits');
    simBtn.type = 'button';
    listen(
      simBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.simulateHits !== 'function') return;
        const res = runtime.simulateHits({
          slot: slotSelect.value || selectedSlot,
          damageType: typeSelect.value || selectedDamageType,
          hitDamage: Number(dmgInput.value),
          hitCount: Number(simInput.value),
        });
        lastSimulation = res;
        setFeedback(
          res.ok
            ? `Simulated ${res.hitCount} hits on ${res.slot}: end Eff ${formatPct(res.endEffectiveness)}`
            : `Error: ${res.reason}`,
        );
        render();
      },
      true,
    );
    controls.appendChild(simBtn);
    wrap.appendChild(controls);

    if (lastSimulation && lastSimulation.ok) {
      const simBox = makeEl(
        doc,
        'div',
        'padr-sim-summary',
        `Sim ${lastSimulation.slot} (${lastSimulation.damageType} x${lastSimulation.hitCount}): Cond ${formatInt(lastSimulation.startCondition)} -> ${formatInt(lastSimulation.endCondition)} | <50% Hit: ${lastSimulation.hitsUntilThreshold ?? 'none'} | Break Hit: ${lastSimulation.hitsUntilBreak ?? 'none'}`,
      );
      wrap.appendChild(simBox);
    }

    // Recent hit log
    const logList = makeEl(doc, 'ul', 'padr-hit-log');
    const recentHits = snap.history.filter((h) => h.kind === 'hit').slice(-8).reverse();
    if (recentHits.length === 0) {
      logList.appendChild(makeEl(doc, 'li', 'padr-empty', 'No combat hits recorded yet.'));
    } else {
      for (const hit of recentHits) {
        logList.appendChild(
          makeEl(
            doc,
            'li',
            'padr-hit-row',
            `${hit.slot} [${hit.damageType}] raw ${formatInt(hit.rawDamage)} -> mit ${formatInt(hit.mitigatedDamage)} / net ${formatInt(hit.netDamage)} (loss ${formatInt(hit.conditionLoss)})`,
          ),
        );
      }
    }
    wrap.appendChild(logList);
    return wrap;
  }

  function renderRepairTab(snap) {
    const wrap = makeEl(doc, 'div', 'padr-repair');

    // Skill & Kit Tier controls
    const skillBar = makeEl(doc, 'div', 'padr-skill-bar');
    skillBar.appendChild(makeEl(doc, 'label', 'padr-skill-label', 'Armorsmith Skill (0-100):'));
    const skillInput = makeEl(doc, 'input', 'padr-skill-input');
    skillInput.type = 'number';
    skillInput.min = '0';
    skillInput.max = '100';
    skillInput.value = String(snap.repairSkill);
    skillBar.appendChild(skillInput);

    const skillBtn = makeEl(doc, 'button', 'padr-btn-set-skill', 'Set Skill');
    skillBtn.type = 'button';
    listen(
      skillBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.setRepairSkill !== 'function') return;
        const res = runtime.setRepairSkill(Number(skillInput.value));
        setFeedback(res.ok ? `Armorsmith skill set to ${res.repairSkill}` : `Error: ${res.reason}`);
        render();
      },
      true,
    );
    skillBar.appendChild(skillBtn);

    const kitSelect = makeEl(doc, 'select', 'padr-kit-select');
    for (const kit of REPAIR_KIT_OPTIONS) {
      const opt = makeEl(doc, 'option', '', kit.label);
      opt.value = String(kit.tier);
      if (kit.tier === selectedKitTier) opt.selected = true;
      kitSelect.appendChild(opt);
    }
    kitSelect.value = String(selectedKitTier);
    listen(
      kitSelect,
      'change',
      () => {
        const parsed = Number(kitSelect.value);
        selectedKitTier = Number.isInteger(parsed) && parsed >= 1 && parsed <= 4 ? parsed : 1;
      },
      true,
    );
    skillBar.appendChild(kitSelect);
    wrap.appendChild(skillBar);

    const totalsRow = makeEl(
      doc,
      'div',
      'padr-repair-totals',
      `Repairs: ${snap.totals.totalRepairs} | Total Credits: ${formatInt(snap.totals.totalRepairCredits)} cr | Replacement Alerts: ${snap.alerts.filter((a) => a.level === 'replace').length}`,
    );
    wrap.appendChild(totalsRow);

    const planList = makeEl(doc, 'ul', 'padr-repair-list');
    if (snap.repairPlan.length === 0) {
      planList.appendChild(makeEl(doc, 'li', 'padr-empty', 'All equipped armor pieces are at max condition.'));
    } else {
      for (const item of snap.repairPlan) {
        const row = makeEl(doc, 'li', 'padr-repair-row');
        setData(row, 'slot', item.slot);
        const text = item.atWearFloor
          ? `${item.label} (${item.pieceName}): AT WEAR FLOOR (${formatInt(item.maxCondition)}/${formatInt(item.wearFloor)}) — Replace piece`
          : `${item.label} (${item.pieceName}): ${formatInt(item.condition)}/${formatInt(item.maxCondition)} (Floor ${formatInt(item.wearFloor)}) | Rec: ${item.recommendedKitLabel ?? 'N/A'} (${item.estimatedCost} cr)`;
        row.appendChild(makeEl(doc, 'span', 'padr-repair-text', text));

        const repairBtn = makeEl(doc, 'button', 'padr-btn-repair', item.atWearFloor ? 'Replace Needed' : 'Repair');
        repairBtn.type = 'button';
        repairBtn.disabled = item.atWearFloor;
        setData(repairBtn, 'slot', item.slot);
        listen(
          repairBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.repairPiece !== 'function') return;
            const res = runtime.repairPiece(item.slot, selectedKitTier);
            setFeedback(
              res.ok
                ? `Repaired ${item.label}: +${formatInt(res.restored)} cond, -${formatInt(res.maxConditionLoss)} max`
                : `Error: ${res.reason}`,
            );
            render();
          },
          true,
        );
        row.appendChild(repairBtn);
        planList.appendChild(row);
      }
    }
    wrap.appendChild(planList);
    return wrap;
  }

  function render() {
    if (destroyed) return;
    clearDynamicListeners();
    clearNode(body);

    const snap = lastSnapshot;
    coverageBadge.textContent = `${snap.coverage.equippedCount} / ${snap.coverage.totalSlots} slots`;
    effBadge.textContent = `Eff ${formatPct(snap.coverage.averageEffectiveness)}`;

    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      btn.className = selected ? 'padr-tab-btn padr-tab-active' : 'padr-tab-btn';
    }

    if (activeTab === 'loadout') {
      body.appendChild(renderLoadoutTab(snap));
    } else if (activeTab === 'damage') {
      body.appendChild(renderDamageTab(snap));
    } else {
      body.appendChild(renderRepairTab(snap));
    }
  }

  function update(nextSnapshot) {
    if (destroyed) return;
    lastSnapshot = nextSnapshot ?? runtime.getSnapshot();
    render();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    while (staticListeners.length > 0) {
      const entry = staticListeners.pop();
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.type, entry.fn);
      }
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      if (destroyed) return;
      lastSnapshot = snap;
      render();
    });
  }

  container.appendChild(el);
  render();

  return Object.freeze({ el, update, destroy });
}
