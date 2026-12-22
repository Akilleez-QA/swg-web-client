// Pure-DOM Tailor Wearables, Dye Palette & SEA Skill Tape Slot Planner panel.
// Zero external dependencies; zero imports; zero unsafe HTML sinks.
// Strictly uses safe DOM APIs and textContent.

const TABS = Object.freeze([
  Object.freeze({ id: 'wardrobe', label: 'Wardrobe Slots' }),
  Object.freeze({ id: 'sea', label: 'SEA Tapes & Caps' }),
  Object.freeze({ id: 'outfits', label: 'Saved Outfits' }),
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

function setData(node, key, value) {
  if (!node) return;
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  const attrName = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(attrName, String(value));
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function titleCaseSlot(slot) {
  if (typeof slot !== 'string' || !slot) return '';
  return slot.charAt(0).toUpperCase() + slot.slice(1);
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

function formatPct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function mountTailorWearablesDyesPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountTailorWearablesDyesPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const staticBindings = [];
  let dynamicBindings = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'wardrobe';
  let lastSnapshot = null;

  function onStatic(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    staticBindings.push({ target, eventName, handler });
  }

  function onDynamic(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    dynamicBindings.push({ target, eventName, handler });
  }

  function clearDynamicBindings() {
    for (let i = 0; i < dynamicBindings.length; i += 1) {
      const b = dynamicBindings[i];
      if (b.target && typeof b.target.removeEventListener === 'function') {
        b.target.removeEventListener(b.eventName, b.handler);
      }
    }
    dynamicBindings = [];
  }

  const el = makeEl(doc, 'section', 'parity-tailor-wearables-dyes');
  setData(el, 'parityFeature', 'tailor-wearables-dyes');

  // Header & live summary metrics
  const header = makeEl(doc, 'header', 'ptwd-header');
  const titleEl = makeEl(doc, 'h2', 'ptwd-title', options.title ?? 'Tailor Wearables & Dyes');
  const socketsBadge = makeEl(doc, 'span', 'ptwd-badge', 'Sockets: 0/0');
  setData(socketsBadge, 'role', 'sockets-summary');
  const durabilityBadge = makeEl(doc, 'span', 'ptwd-badge', 'Durability: 0%');
  setData(durabilityBadge, 'role', 'durability-summary');
  header.appendChild(titleEl);
  header.appendChild(socketsBadge);
  header.appendChild(durabilityBadge);
  el.appendChild(header);

  const feedbackEl = makeEl(doc, 'p', 'ptwd-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  el.appendChild(feedbackEl);

  function setFeedback(message, isError = false) {
    feedbackEl.textContent = message;
    setData(feedbackEl, 'state', isError ? 'error' : 'ok');
  }

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'ptwd-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'ptwd-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'role', `tab-${tab.id}`);
    setData(btn, 'tabId', tab.id);
    onStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      if (lastSnapshot) render(lastSnapshot);
      else syncTabs();
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  const panelBody = makeEl(doc, 'div', 'ptwd-body');
  panelBody.setAttribute('role', 'tabpanel');
  setData(panelBody, 'role', 'panel-body');
  el.appendChild(panelBody);

  function syncTabs() {
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
  }

  function renderDyeSelector(slot, channel, currentDye, palette) {
    const dye = safeObj(currentDye);
    const pal = safeObjList(palette);
    const wrap = makeEl(doc, 'div', 'ptwd-dye-control');
    const label = makeEl(doc, 'span', 'ptwd-dye-label', `${channel === 'primary' ? 'Primary' : 'Secondary'}: ${dye.label ?? ''}`);
    const swatch = makeEl(doc, 'span', 'ptwd-dye-swatch');
    setData(swatch, 'role', `swatch-${channel}`);
    setData(swatch, 'hex', dye.hex ?? '');
    if (swatch.style) swatch.style.backgroundColor = dye.hex ?? '';

    const select = makeEl(doc, 'select', 'ptwd-dye-select');
    setData(select, 'role', `select-dye-${channel}`);
    setData(select, 'slot', slot);
    setData(select, 'channel', channel);
    for (let i = 0; i < pal.length; i += 1) {
      const entry = pal[i];
      const opt = makeEl(doc, 'option', '', `${entry.label ?? ''} (${entry.hex ?? ''})`);
      opt.value = entry.id ?? '';
      if (entry.id === dye.id) opt.selected = true;
      select.appendChild(opt);
    }

    const applyBtn = makeEl(doc, 'button', 'ptwd-btn ptwd-btn-dye', 'Apply Dye');
    applyBtn.type = 'button';
    setData(applyBtn, 'role', `btn-dye-${channel}`);
    setData(applyBtn, 'slot', slot);
    setData(applyBtn, 'channel', channel);
    onDynamic(applyBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.setDyeColor !== 'function') return;
      const res = runtime.setDyeColor(slot, channel, select.value);
      if (!res.ok) setFeedback(res.error ?? 'Dye update failed.', true);
      else setFeedback(`Applied ${res.dye.label} (${channel}) to ${titleCaseSlot(slot)}.`);
    });

    wrap.appendChild(swatch);
    wrap.appendChild(label);
    wrap.appendChild(select);
    wrap.appendChild(applyBtn);
    return wrap;
  }

  function renderWardrobeTab(snap) {
    const list = makeEl(doc, 'div', 'ptwd-slot-list');
    setData(list, 'role', 'wardrobe-list');
    const slotOrder = Array.isArray(snap.slotOrder) ? snap.slotOrder.filter((s) => typeof s === 'string') : [];
    const palette = safeObjList(snap.palette);
    const slots = safeObj(snap.slots);

    for (let i = 0; i < slotOrder.length; i += 1) {
      const slot = slotOrder[i];
      const rawGarment = slots[slot];
      const garment = rawGarment && typeof rawGarment === 'object' && !Array.isArray(rawGarment) ? rawGarment : null;
      const card = makeEl(doc, 'article', 'ptwd-slot-card');
      setData(card, 'role', 'slot-card');
      setData(card, 'slot', slot);

      const cardHead = makeEl(doc, 'div', 'ptwd-slot-head');
      const slotTitle = makeEl(doc, 'h3', 'ptwd-slot-title', titleCaseSlot(slot));
      cardHead.appendChild(slotTitle);

      if (!garment) {
        const emptyBadge = makeEl(doc, 'span', 'ptwd-empty', 'Empty');
        cardHead.appendChild(emptyBadge);
        card.appendChild(cardHead);
        list.appendChild(card);
        continue;
      }

      const nameEl = makeEl(doc, 'span', 'ptwd-garment-name', garment.name ?? '');
      setData(nameEl, 'role', 'garment-name');
      cardHead.appendChild(nameEl);
      card.appendChild(cardHead);

      const tapes = Array.isArray(garment.tapes) ? garment.tapes : [];
      const meta = makeEl(
        doc,
        'div',
        'ptwd-garment-meta',
        `Sockets: ${tapes.filter(Boolean).length}/${garment.sockets ?? 0} | Condition: ${garment.condition ?? 0}/${garment.maxCondition ?? 0} (${garment.durabilityPct ?? 0}%)`,
      );
      card.appendChild(meta);

      const durBar = makeEl(doc, 'div', 'ptwd-bar');
      durBar.setAttribute('role', 'progressbar');
      durBar.setAttribute('aria-valuemin', '0');
      durBar.setAttribute('aria-valuemax', '100');
      durBar.setAttribute('aria-valuenow', String(formatPct(garment.durabilityPct)));
      const durFill = makeEl(doc, 'div', 'ptwd-bar-fill');
      if (durFill.style) durFill.style.width = `${formatPct(garment.durabilityPct)}%`;
      durBar.appendChild(durFill);
      card.appendChild(durBar);

      const dyesRow = makeEl(doc, 'div', 'ptwd-dyes-row');
      dyesRow.appendChild(renderDyeSelector(slot, 'primary', garment.primaryDye, palette));
      dyesRow.appendChild(renderDyeSelector(slot, 'secondary', garment.secondaryDye, palette));
      card.appendChild(dyesRow);

      const actionsRow = makeEl(doc, 'div', 'ptwd-slot-actions');
      const unequipBtn = makeEl(doc, 'button', 'ptwd-btn ptwd-btn-unequip', 'Unequip');
      unequipBtn.type = 'button';
      setData(unequipBtn, 'role', 'btn-unequip');
      setData(unequipBtn, 'slot', slot);
      onDynamic(unequipBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.unequipGarment !== 'function') return;
        const res = runtime.unequipGarment(slot);
        if (!res.ok) setFeedback(res.error ?? 'Failed to unequip garment.', true);
        else setFeedback(`Unequipped ${res.removed.name} from ${titleCaseSlot(slot)}.`);
      });
      actionsRow.appendChild(unequipBtn);
      card.appendChild(actionsRow);

      list.appendChild(card);
    }

    panelBody.appendChild(list);
  }

  function renderSeaTab(snap) {
    const sea = safeObj(snap.sea);
    const perStatCap = Number.isFinite(sea.perStatCap) && sea.perStatCap > 0 ? sea.perStatCap : 25;
    const rawStats = safeObj(sea.rawStats);
    const effectiveStats = safeObj(sea.effectiveStats);

    const statsSection = makeEl(doc, 'section', 'ptwd-sea-stats');
    setData(statsSection, 'role', 'sea-stats-section');
    const heading = makeEl(doc, 'h3', 'ptwd-subheading', `Aggregated SEA Stats (+${perStatCap} Cap)`);
    statsSection.appendChild(heading);

    const statKeys = Object.keys(rawStats).sort();
    if (statKeys.length === 0) {
      statsSection.appendChild(makeEl(doc, 'p', 'ptwd-empty', 'No skill tapes socketed yet.'));
    } else {
      const cappedMap = new Map();
      const cappedArr = safeObjList(sea.cappedStats);
      for (let i = 0; i < cappedArr.length; i += 1) {
        cappedMap.set(cappedArr[i].stat, cappedArr[i]);
      }

      for (let i = 0; i < statKeys.length; i += 1) {
        const key = statKeys[i];
        const raw = rawStats[key];
        const eff = effectiveStats[key];
        const capped = cappedMap.get(key);

        const row = makeEl(doc, 'div', 'ptwd-stat-row');
        setData(row, 'role', 'sea-stat-row');
        setData(row, 'stat', key);
        const label = makeEl(
          doc,
          'span',
          'ptwd-stat-label',
          capped
            ? `${key}: +${eff} / +${perStatCap} (raw +${raw}, CAPPED +${capped.cappedBy} over)`
            : `${key}: +${eff} / +${perStatCap}`,
        );
        row.appendChild(label);

        const pct = formatPct((eff / perStatCap) * 100);
        const bar = makeEl(doc, 'div', 'ptwd-bar');
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', String(perStatCap));
        bar.setAttribute('aria-valuenow', String(eff));
        const fill = makeEl(doc, 'div', 'ptwd-bar-fill');
        if (fill.style) fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        row.appendChild(bar);
        statsSection.appendChild(row);
      }
    }
    panelBody.appendChild(statsSection);

    const socketsSection = makeEl(doc, 'section', 'ptwd-sockets-section');
    setData(socketsSection, 'role', 'sockets-section');
    socketsSection.appendChild(makeEl(doc, 'h3', 'ptwd-subheading', 'Garment Sockets'));

    const slotOrder = Array.isArray(snap.slotOrder) ? snap.slotOrder.filter((s) => typeof s === 'string') : [];
    const slots = safeObj(snap.slots);
    let anySocketedGarment = false;
    for (let i = 0; i < slotOrder.length; i += 1) {
      const slot = slotOrder[i];
      const rawGarment = slots[slot];
      const garment = rawGarment && typeof rawGarment === 'object' && !Array.isArray(rawGarment) ? rawGarment : null;
      if (!garment || !(garment.sockets > 0)) continue;
      anySocketedGarment = true;

      const card = makeEl(doc, 'div', 'ptwd-socket-card');
      card.appendChild(makeEl(doc, 'h4', 'ptwd-socket-title', `${titleCaseSlot(slot)} — ${garment.name ?? ''} (${garment.sockets} sockets)`));

      const tapes = Array.isArray(garment.tapes) ? garment.tapes : [];
      for (let idx = 0; idx < tapes.length; idx += 1) {
        const rawTape = tapes[idx];
        const tape = rawTape && typeof rawTape === 'object' && !Array.isArray(rawTape) ? rawTape : null;
        const row = makeEl(doc, 'div', 'ptwd-tape-row');
        setData(row, 'role', 'tape-row');
        setData(row, 'slot', slot);
        setData(row, 'socketIndex', idx);

        if (!tape) {
          row.appendChild(makeEl(doc, 'span', 'ptwd-empty', `Socket #${idx + 1}: Open`));
        } else {
          const mods = safeObj(tape.mods);
          const modSummary = Object.keys(mods)
            .sort()
            .map((k) => `${k} +${mods[k]}`)
            .join(', ');
          row.appendChild(makeEl(doc, 'span', 'ptwd-tape-label', `Socket #${idx + 1}: ${tape.name ?? ''} (${modSummary})`));

          const removeBtn = makeEl(doc, 'button', 'ptwd-btn ptwd-btn-remove-tape', 'Remove');
          removeBtn.type = 'button';
          setData(removeBtn, 'role', 'btn-remove-tape');
          setData(removeBtn, 'slot', slot);
          setData(removeBtn, 'socketIndex', idx);
          setData(removeBtn, 'tapeId', tape.id ?? '');
          onDynamic(removeBtn, 'click', () => {
            if (destroyed || !runtime || typeof runtime.removeSkillTape !== 'function') return;
            const res = runtime.removeSkillTape(slot, idx);
            if (!res.ok) setFeedback(res.error ?? 'Failed to remove skill tape.', true);
            else setFeedback(`Removed ${res.removedTape.name} from ${titleCaseSlot(slot)} socket #${idx + 1}.`);
          });
          row.appendChild(removeBtn);
        }
        card.appendChild(row);
      }

      socketsSection.appendChild(card);
    }

    if (!anySocketedGarment) {
      socketsSection.appendChild(makeEl(doc, 'p', 'ptwd-empty', 'No equipped garments have open sockets.'));
    }
    panelBody.appendChild(socketsSection);
  }

  function renderOutfitsTab(snap) {
    const form = makeEl(doc, 'div', 'ptwd-outfit-form');
    const idInput = makeEl(doc, 'input', 'ptwd-input');
    idInput.type = 'text';
    idInput.placeholder = 'Outfit ID (e.g. trader_suit)';
    setData(idInput, 'role', 'input-outfit-id');

    const nameInput = makeEl(doc, 'input', 'ptwd-input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Outfit Display Name';
    setData(nameInput, 'role', 'input-outfit-name');

    const saveBtn = makeEl(doc, 'button', 'ptwd-btn ptwd-btn-save-outfit', 'Save Outfit');
    saveBtn.type = 'button';
    setData(saveBtn, 'role', 'btn-save-outfit');
    onDynamic(saveBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.saveOutfit !== 'function') return;
      const res = runtime.saveOutfit(idInput.value, nameInput.value);
      if (!res.ok) setFeedback(res.error ?? 'Failed to save outfit.', true);
      else setFeedback(`Saved outfit "${res.outfit.name}".`);
    });

    const capLabel = makeEl(
      doc,
      'span',
      'ptwd-outfit-cap',
      `Saved: ${snap.outfitCount ?? 0} / ${snap.maxOutfits ?? 0}`,
    );
    setData(capLabel, 'role', 'outfit-cap');

    form.appendChild(idInput);
    form.appendChild(nameInput);
    form.appendChild(saveBtn);
    form.appendChild(capLabel);
    panelBody.appendChild(form);

    const list = makeEl(doc, 'div', 'ptwd-outfit-list');
    setData(list, 'role', 'outfit-list');
    const outfits = safeObjList(snap.outfits);
    if (outfits.length === 0) {
      list.appendChild(makeEl(doc, 'p', 'ptwd-empty', 'No saved outfits yet.'));
    } else {
      for (let i = 0; i < outfits.length; i += 1) {
        const outfit = outfits[i];
        const card = makeEl(doc, 'article', 'ptwd-outfit-card');
        setData(card, 'role', 'outfit-card');
        setData(card, 'outfitId', outfit.id ?? '');

        const title = makeEl(doc, 'h4', 'ptwd-outfit-title', outfit.name ?? '');
        const meta = makeEl(
          doc,
          'p',
          'ptwd-outfit-meta',
          `ID: ${outfit.id ?? ''} | Pieces: ${outfit.equippedCount ?? 0} | Sockets: ${outfit.usedSockets ?? 0}/${outfit.totalSockets ?? 0} | Saved: ${formatMs(outfit.savedAtMs)}`,
        );

        const delBtn = makeEl(doc, 'button', 'ptwd-btn ptwd-btn-delete-outfit', 'Delete');
        delBtn.type = 'button';
        setData(delBtn, 'role', 'btn-delete-outfit');
        setData(delBtn, 'outfitId', outfit.id);
        onDynamic(delBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.deleteOutfit !== 'function') return;
          const res = runtime.deleteOutfit(outfit.id);
          if (!res.ok) setFeedback(res.error ?? 'Failed to delete outfit.', true);
          else setFeedback(`Deleted outfit "${res.deletedId}".`);
        });

        card.appendChild(title);
        card.appendChild(meta);
        card.appendChild(delBtn);
        list.appendChild(card);
      }
    }
    panelBody.appendChild(list);
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;
    syncTabs();

    const sea = safeObj(snapshot.sea);
    const dur = safeObj(snapshot.durability);
    socketsBadge.textContent = `Sockets: ${sea.usedSockets ?? 0}/${sea.totalSockets ?? 0}`;
    durabilityBadge.textContent = `Durability: ${dur.averagePct ?? 0}%`;

    clearDynamicBindings();
    clearChildren(panelBody);

    if (activeTab === 'wardrobe') {
      renderWardrobeTab(snapshot);
    } else if (activeTab === 'sea') {
      renderSeaTab(snapshot);
    } else {
      renderOutfitsTab(snapshot);
    }
  }

  function update(nextSnapshot) {
    if (destroyed) return;
    const snap = nextSnapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (snap) render(snap);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicBindings();
    for (let i = 0; i < staticBindings.length; i += 1) {
      const b = staticBindings[i];
      if (b.target && typeof b.target.removeEventListener === 'function') {
        b.target.removeEventListener(b.eventName, b.handler);
      }
    }
    staticBindings.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      if (!destroyed) render(snap);
    });
  }

  update();

  return Object.freeze({ el, update, destroy });
}
