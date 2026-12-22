// Pure-DOM JTL Shipyard, Loadout & Component Tuner panel.
// Zero external dependencies; strictly uses DOM APIs (createElement / textContent / setAttribute).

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

function formatSigned(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) return '0';
  const sign = value > 0 ? '+' : '';
  return `${sign}${formatNum(value, decimals)}`;
}

function pctString(ratio) {
  const clamped = typeof ratio === 'number' && Number.isFinite(ratio)
    ? Math.max(0, Math.min(1, ratio))
    : 0;
  return `${Math.round(clamped * 100)}%`;
}

function createHeadroomBar(doc, metricKey, label) {
  const row = makeEl(doc, 'div', 'parity-shipyard-bar');
  row.setAttribute('data-shipyard-metric', metricKey);

  const head = makeEl(doc, 'div', 'parity-shipyard-bar-head');
  const labelEl = makeEl(doc, 'span', 'parity-shipyard-bar-label', label);
  const valueEl = makeEl(doc, 'span', 'parity-shipyard-bar-value', '0 / 0');
  const headroomEl = makeEl(doc, 'span', 'parity-shipyard-bar-headroom', 'Headroom: 0');
  head.appendChild(labelEl);
  head.appendChild(valueEl);
  head.appendChild(headroomEl);

  const track = makeEl(doc, 'div', 'parity-shipyard-bar-track');
  const fill = makeEl(doc, 'div', 'parity-shipyard-bar-fill');
  if (fill.style) fill.style.width = '0%';
  track.appendChild(fill);

  row.appendChild(head);
  row.appendChild(track);
  return { row, valueEl, headroomEl, fill };
}

function updateHeadroomBar(bar, used, max, headroom, ratio, overload, unit = '') {
  const u = unit ? ` ${unit}` : '';
  bar.valueEl.textContent = `${formatNum(used)} / ${formatNum(max)}${u}`;
  bar.headroomEl.textContent = overload
    ? `OVERLOAD: ${formatNum(headroom)}${u}`
    : `Headroom: ${formatNum(headroom)}${u}`;
  const pct = pctString(ratio);
  if (bar.fill.style) bar.fill.style.width = pct;
  bar.row.setAttribute('data-bar-pct', pct);
  bar.row.setAttribute('data-overload', overload ? 'true' : 'false');
}

function findMatchingPreset(catalog, slotKind) {
  if (!Array.isArray(catalog) || catalog.length === 0) return null;
  const exact = catalog.find((c) => c && typeof c === 'object' && c.kind === slotKind);
  if (exact) return exact;
  return catalog.find((c) => c && typeof c === 'object') ?? null;
}

export function mountShipyardPanel(container, runtime, opts = {}) {
  const doc = container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountShipyardPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const listeners = [];
  let rowListeners = [];
  let weaponBtnListeners = [];
  let destroyed = false;
  let lastActionFeedback = null;
  let lastSnapshot = null;

  function on(target, eventName, handler, bucket = listeners) {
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

  const el = makeEl(doc, 'section', 'parity-shipyard-panel');
  el.dataset.parityFeature = 'jtl-shipyard';
  el.setAttribute('data-parity-panel', 'jtl-shipyard');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-shipyard-header');
  const titleEl = makeEl(doc, 'h2', 'parity-shipyard-title', options.title ?? 'JTL Shipyard & Loadout Tuner');
  const statusEl = makeEl(doc, 'div', 'parity-shipyard-status', 'Chassis: —');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  el.appendChild(header);

  // --- Validation Banner ---
  const banner = makeEl(doc, 'div', 'parity-shipyard-banner');
  banner.setAttribute('data-shipyard-section', 'validation');
  banner.setAttribute('role', 'status');
  banner.setAttribute('data-valid', 'true');
  const bannerTextEl = makeEl(doc, 'span', 'parity-shipyard-banner-text', 'Loadout valid');
  banner.appendChild(bannerTextEl);
  el.appendChild(banner);

  // --- Chassis Selector ---
  const chassisSection = makeEl(doc, 'div', 'parity-shipyard-section');
  chassisSection.setAttribute('data-shipyard-section', 'chassis');
  const chassisLabel = makeEl(doc, 'label', 'parity-shipyard-label', 'Active Chassis');
  const chassisSelect = makeEl(doc, 'select', 'parity-shipyard-select');
  chassisSelect.setAttribute('data-shipyard-control', 'chassis-select');
  const chassisMetaEl = makeEl(doc, 'div', 'parity-shipyard-meta', '');
  chassisSection.appendChild(chassisLabel);
  chassisSection.appendChild(chassisSelect);
  chassisSection.appendChild(chassisMetaEl);
  el.appendChild(chassisSection);

  // --- Mass & Reactor Headroom Bars ---
  const headroomSection = makeEl(doc, 'div', 'parity-shipyard-section');
  headroomSection.setAttribute('data-shipyard-section', 'headroom');
  const massBar = createHeadroomBar(doc, 'mass', 'Mass');
  const reactorBar = createHeadroomBar(doc, 'reactor', 'Reactor Energy');
  headroomSection.appendChild(massBar.row);
  headroomSection.appendChild(reactorBar.row);
  el.appendChild(headroomSection);

  // --- Stat Deltas ---
  const deltaSection = makeEl(doc, 'div', 'parity-shipyard-section');
  deltaSection.setAttribute('data-shipyard-section', 'deltas');
  const deltaTitle = makeEl(doc, 'h3', 'parity-shipyard-subtitle', 'Performance & Deltas');
  const deltaGrid = makeEl(doc, 'div', 'parity-shipyard-deltas');
  const deltaCells = {
    shields: makeEl(doc, 'div', 'parity-shipyard-delta', 'Shields F/B: 0 / 0'),
    armor: makeEl(doc, 'div', 'parity-shipyard-delta', 'Armor: 0'),
    speed: makeEl(doc, 'div', 'parity-shipyard-delta', 'Speed: 0'),
    turn: makeEl(doc, 'div', 'parity-shipyard-delta', 'Turn: 0'),
  };
  deltaCells.shields.setAttribute('data-shipyard-delta', 'shields');
  deltaCells.armor.setAttribute('data-shipyard-delta', 'armor');
  deltaCells.speed.setAttribute('data-shipyard-delta', 'speed');
  deltaCells.turn.setAttribute('data-shipyard-delta', 'turn');
  for (const cell of Object.values(deltaCells)) {
    deltaGrid.appendChild(cell);
  }
  deltaSection.appendChild(deltaTitle);
  deltaSection.appendChild(deltaGrid);
  el.appendChild(deltaSection);

  // --- Slot Loadout Table ---
  const slotSection = makeEl(doc, 'div', 'parity-shipyard-section');
  slotSection.setAttribute('data-shipyard-section', 'slots');
  const slotTitle = makeEl(doc, 'h3', 'parity-shipyard-subtitle', 'Chassis Slots');
  const table = makeEl(doc, 'table', 'parity-shipyard-table');
  const thead = makeEl(doc, 'thead', '');
  const headRow = makeEl(doc, 'tr', '');
  for (const col of ['Slot', 'Kind', 'Component', 'Mass', 'Drain', 'Action']) {
    headRow.appendChild(makeEl(doc, 'th', '', col));
  }
  thead.appendChild(headRow);
  const tbody = makeEl(doc, 'tbody', '');
  tbody.setAttribute('data-shipyard-list', 'slots');
  table.appendChild(thead);
  table.appendChild(tbody);
  slotSection.appendChild(slotTitle);
  slotSection.appendChild(table);
  el.appendChild(slotSection);

  // --- Weapon Groups ---
  const weaponSection = makeEl(doc, 'div', 'parity-shipyard-section');
  weaponSection.setAttribute('data-shipyard-section', 'weapon-groups');
  const weaponTitle = makeEl(doc, 'h3', 'parity-shipyard-subtitle', 'Weapon Groups');
  const weaponSlotSelect = makeEl(doc, 'select', 'parity-shipyard-select');
  weaponSlotSelect.setAttribute('data-shipyard-control', 'weapon-slot');
  const weaponButtonsWrap = makeEl(doc, 'div', 'parity-shipyard-buttons');
  weaponButtonsWrap.setAttribute('data-shipyard-list', 'weapon-groups');
  const weaponStatusEl = makeEl(doc, 'div', 'parity-shipyard-note', '');
  weaponSection.appendChild(weaponTitle);
  weaponSection.appendChild(weaponSlotSelect);
  weaponSection.appendChild(weaponButtonsWrap);
  weaponSection.appendChild(weaponStatusEl);
  el.appendChild(weaponSection);

  let renderedChassisKey = '';
  let renderedWeaponSlotsKey = '';
  let weaponButtons = [];

  on(chassisSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.selectChassis !== 'function') return;
    const id = chassisSelect.value;
    const res = runtime.selectChassis(id);
    if (!res?.ok) {
      lastActionFeedback = { ok: false, message: res?.error ?? res?.code ?? 'Chassis switch failed' };
      update(lastSnapshot);
    } else {
      lastActionFeedback = { ok: true, message: `Selected chassis ${id}` };
      if (!res.snapshot) update(lastSnapshot);
    }
  });

  function renderValidation(loadout) {
    const valid = Boolean(loadout?.valid);
    const errors = Array.isArray(loadout?.errors) ? loadout.errors : [];
    const warnings = Array.isArray(loadout?.warnings) ? loadout.warnings : [];

    if (lastActionFeedback && !lastActionFeedback.ok) {
      banner.setAttribute('data-valid', 'false');
      bannerTextEl.textContent = `Rejected: ${lastActionFeedback.message}`;
      return;
    }

    if (!valid) {
      banner.setAttribute('data-valid', 'false');
      const summary = errors.map((e) => e?.message ?? e?.code ?? 'invalid').join(' | ');
      bannerTextEl.textContent = `Invalid loadout: ${summary}`;
      return;
    }

    banner.setAttribute('data-valid', 'true');
    if (warnings.length > 0) {
      const warnText = warnings.map((w) => w?.message ?? w?.code).join(' | ');
      bannerTextEl.textContent = `Loadout valid (warning: ${warnText})`;
    } else if (lastActionFeedback?.message) {
      bannerTextEl.textContent = `Loadout valid — ${lastActionFeedback.message}`;
    } else {
      bannerTextEl.textContent = 'Loadout valid';
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
    lastSnapshot = snap;

    const chassis = snap.chassis && typeof snap.chassis === 'object' ? snap.chassis : null;
    const chassisList = Array.isArray(snap.chassisList)
      ? snap.chassisList.filter((c) => c && typeof c === 'object')
      : [];
    const slots = Array.isArray(snap.slots)
      ? snap.slots.filter((s) => s && typeof s === 'object')
      : [];
    const catalog = Array.isArray(snap.catalog) ? snap.catalog : [];
    const loadout = snap.loadout && typeof snap.loadout === 'object'
      ? snap.loadout
      : (snap.validation && typeof snap.validation === 'object' ? snap.validation : {});
    const weapons = snap.weapons && typeof snap.weapons === 'object'
      ? snap.weapons
      : { maxGroups: 4, groups: [] };

    // Header
    if (chassis) {
      const destroyedTag = snap.shipDestroyed ? ' [DESTROYED]' : '';
      const srcTag = chassis.source === 'wire' ? ' (Live SHIP)' : '';
      statusEl.textContent = `Chassis: ${chassis.name}${srcTag}${destroyedTag}`;
      chassisMetaEl.textContent = `Max Mass: ${formatNum(chassis.maxMass)} · Base Reactor: ${formatNum(chassis.reactorOutput)}`;
    } else {
      statusEl.textContent = 'Chassis: —';
      chassisMetaEl.textContent = '';
    }

    // Chassis selector
    const chassisKey = chassisList.map((c) => `${c.id}:${c.name}`).join('|');
    if (chassisKey !== renderedChassisKey) {
      clearChildren(chassisSelect);
      for (const item of chassisList) {
        const opt = makeEl(doc, 'option', null, item.name ?? item.id);
        opt.value = item.id;
        chassisSelect.appendChild(opt);
      }
      renderedChassisKey = chassisKey;
    }
    if (chassis?.id) {
      chassisSelect.value = chassis.id;
    }

    // Headroom bars
    const mass = loadout.mass && typeof loadout.mass === 'object' ? loadout.mass : {};
    updateHeadroomBar(
      massBar,
      mass.total ?? 0,
      mass.max ?? 0,
      mass.headroom ?? 0,
      mass.ratio ?? 0,
      Boolean(mass.overload),
      'kg',
    );
    const reactor = loadout.reactor && typeof loadout.reactor === 'object' ? loadout.reactor : {};
    updateHeadroomBar(
      reactorBar,
      reactor.drain ?? 0,
      reactor.totalOutput ?? 0,
      reactor.headroom ?? 0,
      reactor.ratio ?? 0,
      Boolean(reactor.overload),
      'EU',
    );

    // Performance deltas
    const totals = loadout.totals && typeof loadout.totals === 'object' ? loadout.totals : {};
    const deltas = loadout.deltas && typeof loadout.deltas === 'object' ? loadout.deltas : {};
    deltaCells.shields.textContent =
      `Shields F/B: ${formatNum(totals.shieldFront ?? 0)} (${formatSigned(deltas.shieldFront ?? 0)}) / ` +
      `${formatNum(totals.shieldBack ?? 0)} (${formatSigned(deltas.shieldBack ?? 0)})`;
    deltaCells.armor.textContent = `Armor: ${formatNum(totals.armor ?? 0)} (${formatSigned(deltas.armor ?? 0)})`;
    deltaCells.speed.textContent = `Speed: ${formatNum(totals.speed ?? 0, 1)} (${formatSigned(deltas.speed ?? 0, 1)})`;
    deltaCells.turn.textContent = `Turn: ${formatNum(totals.turnRate ?? 0, 1)} (${formatSigned(deltas.turnRate ?? 0, 1)})`;

    // Validation banner
    renderValidation(loadout);

    // Slot loadout table
    clearBucket(rowListeners);
    clearChildren(tbody);
    for (const slot of slots) {
      if (slot.allowed === false) continue;
      const tr = makeEl(doc, 'tr', 'parity-shipyard-row');
      tr.setAttribute('data-slot-row', slot.slotKey);

      const comp = slot.component ?? null;
      tr.appendChild(makeEl(doc, 'td', '', slot.label ?? slot.slotKey));
      tr.appendChild(makeEl(doc, 'td', '', slot.kind ?? 'generic'));
      tr.appendChild(makeEl(doc, 'td', '', comp ? `${comp.name}${comp.destroyed ? ' [DESTROYED]' : ''}` : '— empty —'));
      tr.appendChild(makeEl(doc, 'td', '', comp ? formatNum(comp.mass) : '0'));
      tr.appendChild(makeEl(doc, 'td', '', comp ? formatNum(comp.energyDrain) : '0'));

      const actionCell = makeEl(doc, 'td', 'parity-shipyard-actions');
      const installBtn = makeEl(doc, 'button', 'parity-shipyard-btn', comp ? 'Swap' : 'Install');
      installBtn.type = 'button';
      installBtn.setAttribute('data-shipyard-action', 'install');
      installBtn.setAttribute('data-slot', slot.slotKey);
      on(installBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.installComponent !== 'function') return;
        const preset = findMatchingPreset(catalog, slot.kind);
        if (!preset) {
          lastActionFeedback = { ok: false, message: `No preset available for ${slot.kind}` };
          update(lastSnapshot);
          return;
        }
        const res = runtime.installComponent(slot.slotKey, { ...preset });
        if (!res?.ok) {
          lastActionFeedback = { ok: false, message: res?.error ?? res?.code ?? 'Install rejected' };
          update(lastSnapshot);
        } else {
          lastActionFeedback = { ok: true, message: `Installed ${preset.name} in ${slot.slotKey}` };
          if (!res.snapshot) update(lastSnapshot);
        }
      }, rowListeners);
      actionCell.appendChild(installBtn);

      if (comp) {
        const removeBtn = makeEl(doc, 'button', 'parity-shipyard-btn', 'Remove');
        removeBtn.type = 'button';
        removeBtn.setAttribute('data-shipyard-action', 'remove');
        removeBtn.setAttribute('data-slot', slot.slotKey);
        on(removeBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.removeComponent !== 'function') return;
          const res = runtime.removeComponent(slot.slotKey);
          if (!res?.ok) {
            lastActionFeedback = { ok: false, message: res?.error ?? res?.code ?? 'Remove failed' };
            update(lastSnapshot);
          } else {
            lastActionFeedback = { ok: true, message: `Removed ${slot.slotKey}` };
            if (!res.snapshot) update(lastSnapshot);
          }
        }, rowListeners);
        actionCell.appendChild(removeBtn);
      }

      tr.appendChild(actionCell);
      tbody.appendChild(tr);
    }

    // Weapon group slot selector
    const weaponSlots = slots.filter((s) => s.allowed !== false && (s.isWeapon || s.component?.kind === 'weapon'));
    const weaponSlotsKey = weaponSlots.map((s) => `${s.slotKey}:${s.component ? '1' : '0'}`).join(',');
    if (weaponSlotsKey !== renderedWeaponSlotsKey) {
      const prev = weaponSlotSelect.value;
      clearChildren(weaponSlotSelect);
      for (const ws of weaponSlots) {
        const label = ws.component ? `${ws.label} (${ws.component.name})` : `${ws.label} (empty)`;
        const opt = makeEl(doc, 'option', null, label);
        opt.value = ws.slotKey;
        weaponSlotSelect.appendChild(opt);
      }
      if (prev && weaponSlots.some((s) => s.slotKey === prev)) {
        weaponSlotSelect.value = prev;
      } else if (weaponSlots.length > 0) {
        weaponSlotSelect.value = weaponSlots[0].slotKey;
      }
      renderedWeaponSlotsKey = weaponSlotsKey;
    }

    // Weapon group buttons
    const groups = Array.isArray(weapons.groups)
      ? weapons.groups.filter((g) => g && typeof g === 'object')
      : [];
    if (weaponButtons.length !== groups.length) {
      clearBucket(weaponBtnListeners);
      clearChildren(weaponButtonsWrap);
      weaponButtons = [];
      for (let i = 0; i < groups.length; i += 1) {
        const groupId = groups[i].groupId ?? i;
        const btn = makeEl(doc, 'button', 'parity-shipyard-btn', `G${groupId + 1}: empty`);
        btn.type = 'button';
        btn.setAttribute('data-weapon-group', String(groupId));
        on(btn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.assignWeaponGroup !== 'function') return;
          const slot = weaponSlotSelect.value;
          const res = runtime.assignWeaponGroup(groupId, slot);
          if (res?.ok) {
            weaponStatusEl.textContent = `Assigned ${res.slot} to G${groupId + 1}`;
          } else {
            weaponStatusEl.textContent = `Assign failed: ${res?.error ?? res?.code ?? 'invalid'}`;
          }
        }, weaponBtnListeners);
        weaponButtons.push({ groupId, btn });
        weaponButtonsWrap.appendChild(btn);
      }
    }
    for (let i = 0; i < groups.length; i += 1) {
      const grp = groups[i];
      const members = Array.isArray(grp.weapons) && grp.weapons.length > 0
        ? grp.weapons.join(', ')
        : 'empty';
      weaponButtons[i].btn.textContent = `G${grp.groupId + 1}: ${members}`;
    }
  }

  container.appendChild(el);
  const unsub = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  const initialSnap = options.snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  update(initialSnap);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsub === 'function') unsub();
    clearBucket(rowListeners);
    clearBucket(weaponBtnListeners);
    clearBucket(listeners);
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    }
  }

  return { el, update, destroy };
}
