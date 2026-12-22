// Pure-DOM Jedi Lightsaber Crafting, Color/Power Crystals & Force Tuning panel.
// Zero external dependencies, zero unsafe HTML/script sinks, works in both real
// browsers and minimal mock DOM environments.

const TABS = [
  { id: 'hilt', label: 'Hilt & Slots' },
  { id: 'inventory', label: 'Crystal Inventory' },
  { id: 'stats', label: 'Stats & DPS' },
];

const HILT_OPTIONS = [
  { kind: '1h', label: '1H' },
  { kind: '2h', label: '2H' },
  { kind: 'polearm', label: 'Polearm' },
];

const GEN_OPTIONS = [1, 2, 3, 4, 5];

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

function formatMod(value, suffix = '') {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const sign = num > 0 ? '+' : '';
  return `${sign}${num}${suffix}`;
}

export function mountJediLightsaberCraftingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountJediLightsaberCraftingPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountJediLightsaberCraftingPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountJediLightsaberCraftingPanel requires a lightsaber crafting runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'hilt';
  let latestSnapshot = null;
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

  const root = makeEl(doc, 'section', 'parity-jedi-lightsaber-crafting-panel');
  ensureDataset(root).parityFeature = 'jedi-lightsaber-crafting';

  // Header
  const header = makeEl(doc, 'header', 'pjlc-header');
  header.appendChild(makeEl(doc, 'h2', 'pjlc-title', options.title ?? 'Jedi Lightsaber Crafting'));
  const badgeEl = makeEl(doc, 'span', 'pjlc-badge', 'unlit');
  const dpsEl = makeEl(doc, 'span', 'pjlc-header-dps', '0 DPS');
  header.appendChild(badgeEl);
  header.appendChild(dpsEl);
  root.appendChild(header);

  // Feedback bar
  const feedbackEl = makeEl(doc, 'div', 'pjlc-feedback', '');
  root.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    ensureDataset(feedbackEl).kind = isError ? 'error' : 'info';
  }

  // Tab bar
  const tablist = makeEl(doc, 'div', 'pjlc-tablist');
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
    const btn = makeEl(doc, 'button', 'pjlc-tab', tab.label);
    btn.type = 'button';
    ensureDataset(btn).tab = tab.id;
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackStatic(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tablist.appendChild(btn);

    const panel = makeEl(doc, 'div', `pjlc-tabpanel pjlc-panel-${tab.id}`);
    ensureDataset(panel).tabpanel = tab.id;
    ensureDataset(panel).active = tab.id === activeTab ? 'true' : 'false';
    setAttr(panel, 'role', 'tabpanel');
    panel.hidden = tab.id !== activeTab;
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tablist);
  for (let i = 0; i < TABS.length; i += 1) {
    root.appendChild(tabPanels.get(TABS[i].id));
  }

  // --- Tab 1: Hilt & Slots ---
  const hiltPanel = tabPanels.get('hilt');
  const hiltControlsEl = makeEl(doc, 'div', 'pjlc-hilt-controls');
  const kindGroup = makeEl(doc, 'div', 'pjlc-hilt-kinds');
  kindGroup.appendChild(makeEl(doc, 'span', 'pjlc-control-label', 'Hilt:'));
  const kindButtons = new Map();

  for (let i = 0; i < HILT_OPTIONS.length; i += 1) {
    const opt = HILT_OPTIONS[i];
    const btn = makeEl(doc, 'button', 'pjlc-btn-hilt', opt.label);
    btn.type = 'button';
    ensureDataset(btn).hiltKind = opt.kind;
    trackStatic(btn, 'click', () => {
      if (destroyed || typeof runtime.selectHilt !== 'function') return;
      const gen = latestSnapshot?.hilt?.gen ?? 1;
      const res = runtime.selectHilt(opt.kind, gen);
      if (!res?.ok) {
        setFeedback(res?.error ?? 'Failed to select hilt.', true);
      } else {
        setFeedback(`Selected ${opt.label} hilt (Gen ${gen}).`);
      }
    });
    kindButtons.set(opt.kind, btn);
    kindGroup.appendChild(btn);
  }

  const genGroup = makeEl(doc, 'div', 'pjlc-hilt-gens');
  genGroup.appendChild(makeEl(doc, 'span', 'pjlc-control-label', 'Generation:'));
  const genButtons = new Map();

  for (let i = 0; i < GEN_OPTIONS.length; i += 1) {
    const gen = GEN_OPTIONS[i];
    const btn = makeEl(doc, 'button', 'pjlc-btn-gen', `Gen ${gen}`);
    btn.type = 'button';
    ensureDataset(btn).hiltGen = String(gen);
    trackStatic(btn, 'click', () => {
      if (destroyed || typeof runtime.selectHilt !== 'function') return;
      const kind = latestSnapshot?.hilt?.kind ?? '1h';
      const res = runtime.selectHilt(kind, gen);
      if (!res?.ok) {
        setFeedback(res?.error ?? 'Failed to change hilt generation.', true);
      } else {
        const unslotted = res.unslottedIds?.length ?? 0;
        setFeedback(
          unslotted > 0
            ? `Switched to Gen ${gen} (${unslotted} crystal(s) unslotted).`
            : `Switched to Gen ${gen}.`,
        );
      }
    });
    genButtons.set(gen, btn);
    genGroup.appendChild(btn);
  }

  hiltControlsEl.appendChild(kindGroup);
  hiltControlsEl.appendChild(genGroup);

  const slotsContainer = makeEl(doc, 'div', 'pjlc-slots');
  hiltPanel.appendChild(hiltControlsEl);
  hiltPanel.appendChild(slotsContainer);

  // --- Tab 2: Crystal Inventory ---
  const invPanel = tabPanels.get('inventory');
  const invSummaryEl = makeEl(doc, 'div', 'pjlc-inv-summary', '0 crystals');
  const invListEl = makeEl(doc, 'div', 'pjlc-inv-list');
  invPanel.appendChild(invSummaryEl);
  invPanel.appendChild(invListEl);

  // --- Tab 3: Stats & DPS ---
  const statsPanel = tabPanels.get('stats');
  const statsGridEl = makeEl(doc, 'div', 'pjlc-stats-grid');
  const weaoInfoEl = makeEl(doc, 'div', 'pjlc-weao-info');
  statsPanel.appendChild(statsGridEl);
  statsPanel.appendChild(weaoInfoEl);

  function findFirstOpenPowerSlot(snapshot) {
    const power = snapshot?.slots?.power ?? [];
    for (let i = 0; i < power.length; i += 1) {
      if (power[i]?.unlocked && !power[i]?.crystalId) return i;
    }
    return 0;
  }

  function renderHiltAndSlots(snapshot) {
    clearDynamic('slots');
    clearNode(slotsContainer);

    const hilt = snapshot?.hilt && typeof snapshot.hilt === 'object' && !Array.isArray(snapshot.hilt) ? snapshot.hilt : {};
    for (const [kind, btn] of kindButtons.entries()) {
      const active = hilt.kind === kind;
      ensureDataset(btn).active = active ? 'true' : 'false';
      setAttr(btn, 'aria-pressed', active ? 'true' : 'false');
    }
    for (const [gen, btn] of genButtons.entries()) {
      const active = hilt.gen === gen;
      ensureDataset(btn).active = active ? 'true' : 'false';
      setAttr(btn, 'aria-pressed', active ? 'true' : 'false');
    }

    // Color slot row
    const colorCrystal = snapshot?.slots?.color?.crystal && typeof snapshot.slots.color.crystal === 'object'
      ? snapshot.slots.color.crystal
      : null;
    const colorRow = makeEl(doc, 'div', 'pjlc-slot-row pjlc-slot-color');
    ensureDataset(colorRow).slot = 'color';
    const colorTitle = makeEl(doc, 'span', 'pjlc-slot-label', 'Color Slot:');
    const colorValue = makeEl(
      doc,
      'span',
      'pjlc-slot-value',
      colorCrystal ? `${colorCrystal.name} (${colorCrystal.color})` : 'Empty',
    );
    colorRow.appendChild(colorTitle);
    colorRow.appendChild(colorValue);
    if (colorCrystal) {
      const unslotBtn = makeEl(doc, 'button', 'pjlc-btn-unslot', 'Unslot');
      unslotBtn.type = 'button';
      ensureDataset(unslotBtn).action = 'unslot';
      ensureDataset(unslotBtn).slot = 'color';
      trackDynamic('slots', unslotBtn, 'click', () => {
        if (destroyed || typeof runtime.unslotCrystal !== 'function') return;
        const res = runtime.unslotCrystal('color');
        if (!res?.ok) setFeedback(res?.error ?? 'Unslot failed.', true);
        else setFeedback('Unslotted color crystal.');
      });
      colorRow.appendChild(unslotBtn);
    }
    slotsContainer.appendChild(colorRow);

    // Power slots 0..4
    const powerSlots = Array.isArray(snapshot?.slots?.power) ? snapshot.slots.power : [];
    for (let i = 0; i < powerSlots.length; i += 1) {
      const slot = powerSlots[i];
      if (!slot || typeof slot !== 'object') continue;
      const slotIndex = typeof slot.index === 'number' && Number.isFinite(slot.index) ? slot.index : i;
      const row = makeEl(doc, 'div', 'pjlc-slot-row pjlc-slot-power');
      ensureDataset(row).slot = String(slotIndex);
      ensureDataset(row).unlocked = slot.unlocked ? 'true' : 'false';

      const label = makeEl(doc, 'span', 'pjlc-slot-label', `Power Slot ${slotIndex + 1}:`);
      let text = 'Locked';
      const powerCrystal = slot.crystal && typeof slot.crystal === 'object' ? slot.crystal : null;
      if (slot.unlocked) {
        text = powerCrystal
          ? `${powerCrystal.name} (${formatMod(powerCrystal.minDamage)}/${formatMod(powerCrystal.maxDamage)} dmg)`
          : 'Empty';
      }
      const val = makeEl(doc, 'span', 'pjlc-slot-value', text);
      row.appendChild(label);
      row.appendChild(val);

      if (slot.unlocked && powerCrystal) {
        const unslotBtn = makeEl(doc, 'button', 'pjlc-btn-unslot', 'Unslot');
        unslotBtn.type = 'button';
        ensureDataset(unslotBtn).action = 'unslot';
        ensureDataset(unslotBtn).slot = String(slotIndex);
        trackDynamic('slots', unslotBtn, 'click', () => {
          if (destroyed || typeof runtime.unslotCrystal !== 'function') return;
          const res = runtime.unslotCrystal(slotIndex);
          if (!res?.ok) setFeedback(res?.error ?? 'Unslot failed.', true);
          else setFeedback(`Unslotted power slot ${slotIndex + 1}.`);
        });
        row.appendChild(unslotBtn);
      }

      slotsContainer.appendChild(row);
    }
  }

  function renderInventory(snapshot) {
    clearDynamic('inventory');
    clearNode(invListEl);

    const list = (Array.isArray(snapshot?.inventory) ? snapshot.inventory : []).filter((c) => c && typeof c === 'object');
    const maxInv = snapshot?.maxInventory ?? 32;
    invSummaryEl.textContent = `${list.length} / ${maxInv} crystals`;

    if (list.length === 0) {
      invListEl.appendChild(makeEl(doc, 'div', 'pjlc-empty', 'No crystals in inventory.'));
      return;
    }

    for (let i = 0; i < list.length; i += 1) {
      const crystal = list[i];
      const row = makeEl(doc, 'div', 'pjlc-inv-row');
      ensureDataset(row).crystalId = crystal.id;
      ensureDataset(row).crystalType = crystal.type;
      ensureDataset(row).tuned = crystal.tuned ? 'true' : 'false';

      const nameEl = makeEl(doc, 'span', 'pjlc-crystal-name', crystal.name);
      const statusText = crystal.tuned ? 'Tuned' : 'Untuned';
      const detailParts = [crystal.type, statusText];
      if (crystal.type === 'color' && crystal.color) {
        detailParts.push(`color:${crystal.color}`);
      } else {
        detailParts.push(`dmg:${formatMod(crystal.minDamage)}/${formatMod(crystal.maxDamage)}`);
        if (crystal.speedMod) detailParts.push(`spd:${formatMod(crystal.speedMod, 's')}`);
        if (crystal.forceCostMod) detailParts.push(`frc:${formatMod(crystal.forceCostMod)}`);
      }
      if (crystal.slottedAt !== null && crystal.slottedAt !== undefined) {
        detailParts.push(
          crystal.slottedAt === 'color' ? 'slotted:color' : `slotted:slot ${Number(crystal.slottedAt) + 1}`,
        );
      }
      const metaEl = makeEl(doc, 'span', 'pjlc-crystal-meta', detailParts.join(' | '));
      const actions = makeEl(doc, 'div', 'pjlc-crystal-actions');

      if (!crystal.tuned) {
        const tuneBtn = makeEl(doc, 'button', 'pjlc-btn-tune', 'Tune');
        tuneBtn.type = 'button';
        ensureDataset(tuneBtn).action = 'tune';
        ensureDataset(tuneBtn).crystalId = crystal.id;
        trackDynamic('inventory', tuneBtn, 'click', () => {
          if (destroyed || typeof runtime.tuneCrystal !== 'function') return;
          const res = runtime.tuneCrystal(crystal.id);
          if (!res?.ok) setFeedback(res?.error ?? 'Tuning failed.', true);
          else setFeedback(`Force-tuned ${crystal.name}.`);
        });
        actions.appendChild(tuneBtn);
      }

      if (crystal.type === 'color') {
        const slotBtn = makeEl(doc, 'button', 'pjlc-btn-slot', 'Slot Color');
        slotBtn.type = 'button';
        slotBtn.disabled = crystal.slottedAt === 'color';
        ensureDataset(slotBtn).action = 'slot-color';
        ensureDataset(slotBtn).crystalId = crystal.id;
        trackDynamic('inventory', slotBtn, 'click', () => {
          if (destroyed || typeof runtime.slotColorCrystal !== 'function') return;
          const res = runtime.slotColorCrystal(crystal.id);
          if (!res?.ok) setFeedback(res?.error ?? 'Cannot slot color crystal.', true);
          else setFeedback(`Slotted ${crystal.name}.`);
        });
        actions.appendChild(slotBtn);
      } else {
        const targetSlot = findFirstOpenPowerSlot(snapshot);
        const slotBtn = makeEl(doc, 'button', 'pjlc-btn-slot', `Slot Power ${targetSlot + 1}`);
        slotBtn.type = 'button';
        slotBtn.disabled = crystal.slottedAt !== null && crystal.slottedAt !== undefined;
        ensureDataset(slotBtn).action = 'slot-power';
        ensureDataset(slotBtn).crystalId = crystal.id;
        ensureDataset(slotBtn).slotIdx = String(targetSlot);
        trackDynamic('inventory', slotBtn, 'click', () => {
          if (destroyed || typeof runtime.slotPowerCrystal !== 'function') return;
          const res = runtime.slotPowerCrystal(targetSlot, crystal.id);
          if (!res?.ok) setFeedback(res?.error ?? 'Cannot slot power crystal.', true);
          else setFeedback(`Slotted ${crystal.name} into slot ${targetSlot + 1}.`);
        });
        actions.appendChild(slotBtn);
      }

      row.appendChild(nameEl);
      row.appendChild(metaEl);
      row.appendChild(actions);
      invListEl.appendChild(row);
    }
  }

  function renderStats(snapshot) {
    clearNode(statsGridEl);
    const stats = snapshot?.stats && typeof snapshot.stats === 'object' && !Array.isArray(snapshot.stats) ? snapshot.stats : {};
    const rows = [
      ['minDamage', 'Min Damage', stats.minDamage ?? 0],
      ['maxDamage', 'Max Damage', stats.maxDamage ?? 0],
      ['averageDamage', 'Avg Damage', stats.averageDamage ?? 0],
      ['speed', 'Attack Speed', `${stats.speed ?? 0}s`],
      ['dps', 'DPS', stats.dps ?? 0],
      ['forceCost', 'Force Cost', stats.forceCost ?? 0],
      ['damagePerForce', 'Damage / Force', stats.damagePerForce ?? 0],
      ['durability', 'Durability', `${stats.durability?.current ?? 0} / ${stats.durability?.max ?? 0}`],
      ['bladeColor', 'Blade Color', stats.bladeColor ?? 'unlit'],
      ['slots', 'Power Slots', `${stats.slotCounts?.powerFilled ?? 0} / ${stats.slotCounts?.powerCap ?? 0}`],
    ];

    for (let i = 0; i < rows.length; i += 1) {
      const [key, label, value] = rows[i];
      const cell = makeEl(doc, 'div', 'pjlc-stat-row');
      ensureDataset(cell).stat = key;
      cell.appendChild(makeEl(doc, 'span', 'pjlc-stat-label', label));
      cell.appendChild(makeEl(doc, 'span', 'pjlc-stat-value', String(value)));
      statsGridEl.appendChild(cell);
    }

    const weao = stats.weao && typeof stats.weao === 'object' && !Array.isArray(stats.weao) ? stats.weao : {};
    weaoInfoEl.textContent = `WEAO (${weao.wireTag ?? 'OAEW'}) weaponType=${weao.package6?.weaponType ?? 0} damageType=${weao.package3?.damageType ?? 2}`;
  }

  function update(snapshot) {
    if (destroyed) return;
    const rawSnap = snapshot ?? runtime.getSnapshot();
    if (!rawSnap || typeof rawSnap !== 'object') return;
    const snap = rawSnap;
    latestSnapshot = snap;

    const stats = snap.stats && typeof snap.stats === 'object' && !Array.isArray(snap.stats) ? snap.stats : {};
    badgeEl.textContent = String(stats.bladeColor ?? 'unlit');
    dpsEl.textContent = `${stats.dps ?? 0} DPS`;

    renderHiltAndSlots(snap);
    renderInventory(snap);
    renderStats(snap);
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
