// Pure-DOM Live Mounts & Vehicles control panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero node:* imports,
// zero Node byte buffers, works identically in browsers and mock DOM tests.

const DEFAULT_REPAIR_AMOUNT = 250;

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (el.dataset) el.dataset[key] = value;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, value);
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function fmtSpeed(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '0.0';
}

function fmtPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatKindLabel(kind) {
  if (kind === 'pet_mount') return 'Pet Mount';
  if (kind === 'mount') return 'Mount';
  return 'Vehicle';
}

function setBarWidth(fillEl, percent) {
  const clamped = fmtPercent(percent);
  if (fillEl.style) {
    fillEl.style.width = `${clamped}%`;
  }
  setDataAttr(fillEl, 'percent', 'data-percent', String(clamped));
}

export function mountMountsVehiclesPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountMountsVehiclesPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountMountsVehiclesPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountMountsVehiclesPanel requires a valid runtime instance');
  }

  const repairAmount = typeof options.repairAmount === 'number' && Number.isFinite(options.repairAmount) && options.repairAmount > 0
    ? Math.floor(options.repairAmount)
    : DEFAULT_REPAIR_AMOUNT;

  const root = makeEl(doc, 'section', 'parity-mounts-vehicles-panel');
  setDataAttr(root, 'parityFeature', 'data-parity-feature', 'mounts-vehicles');

  // Header
  const header = makeEl(doc, 'header', 'parity-mounts-vehicles-header');
  const titleEl = makeEl(doc, 'h3', 'parity-mounts-vehicles-title', options.title ?? 'Mounts & Vehicles');
  const statusEl = makeEl(doc, 'div', 'parity-mounts-vehicles-status', '0 vehicles | on_foot');
  setDataAttr(statusEl, 'role', 'data-role', 'status-summary');
  const tagBadgeEl = makeEl(doc, 'span', 'parity-mounts-vehicles-tag-badge', 'OHEV 17/17');
  setDataAttr(tagBadgeEl, 'role', 'data-role', 'tag-coverage');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  header.appendChild(tagBadgeEl);
  root.appendChild(header);

  // Active Vehicle Status & Condition/Speed Bars
  const activeSection = makeEl(doc, 'div', 'parity-mounts-vehicles-active');
  setDataAttr(activeSection, 'section', 'data-section', 'active');
  const activeNameEl = makeEl(doc, 'div', 'parity-mounts-vehicles-active-name', 'No vehicle selected');
  setDataAttr(activeNameEl, 'role', 'data-role', 'active-name');
  const activeMetaEl = makeEl(doc, 'div', 'parity-mounts-vehicles-active-meta', '');
  setDataAttr(activeMetaEl, 'role', 'data-role', 'active-meta');

  // Condition bar
  const condWrap = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-wrap');
  const condLabelEl = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-label', 'Condition: --');
  setDataAttr(condLabelEl, 'role', 'data-role', 'condition-label');
  const condTrackEl = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-track');
  const condFillEl = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-fill parity-mounts-vehicles-hp-fill');
  setDataAttr(condFillEl, 'role', 'data-role', 'condition-bar');
  setBarWidth(condFillEl, 0);
  condTrackEl.appendChild(condFillEl);
  condWrap.appendChild(condLabelEl);
  condWrap.appendChild(condTrackEl);

  // Speed bar
  const speedWrap = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-wrap');
  const speedLabelEl = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-label', 'Speed: 0.0 / 0.0 m/s');
  setDataAttr(speedLabelEl, 'role', 'data-role', 'speed-label');
  const speedTrackEl = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-track');
  const speedFillEl = makeEl(doc, 'div', 'parity-mounts-vehicles-bar-fill parity-mounts-vehicles-speed-fill');
  setDataAttr(speedFillEl, 'role', 'data-role', 'speed-bar');
  setBarWidth(speedFillEl, 0);
  speedTrackEl.appendChild(speedFillEl);
  speedWrap.appendChild(speedLabelEl);
  speedWrap.appendChild(speedTrackEl);

  // Cooldown status
  const cooldownEl = makeEl(doc, 'div', 'parity-mounts-vehicles-cooldowns', '');
  setDataAttr(cooldownEl, 'role', 'data-role', 'cooldowns');

  // Action buttons
  const actionsEl = makeEl(doc, 'div', 'parity-mounts-vehicles-actions');
  const mountBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-btn', 'Mount');
  mountBtn.type = 'button';
  setDataAttr(mountBtn, 'action', 'data-action', 'mount');
  const dismountBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-btn', 'Dismount');
  dismountBtn.type = 'button';
  setDataAttr(dismountBtn, 'action', 'data-action', 'dismount');
  const repairBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-btn', `Repair (+${repairAmount})`);
  repairBtn.type = 'button';
  setDataAttr(repairBtn, 'action', 'data-action', 'repair');
  const boostBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-btn', 'Boost');
  boostBtn.type = 'button';
  setDataAttr(boostBtn, 'action', 'data-action', 'boost');
  actionsEl.appendChild(mountBtn);
  actionsEl.appendChild(dismountBtn);
  actionsEl.appendChild(repairBtn);
  actionsEl.appendChild(boostBtn);

  activeSection.appendChild(activeNameEl);
  activeSection.appendChild(activeMetaEl);
  activeSection.appendChild(condWrap);
  activeSection.appendChild(speedWrap);
  activeSection.appendChild(cooldownEl);
  activeSection.appendChild(actionsEl);
  root.appendChild(activeSection);

  // Garage List
  const garageSection = makeEl(doc, 'div', 'parity-mounts-vehicles-garage');
  setDataAttr(garageSection, 'section', 'data-section', 'garage');
  garageSection.appendChild(makeEl(doc, 'h4', 'parity-mounts-vehicles-subtitle', 'Garage'));
  const garageListEl = makeEl(doc, 'ul', 'parity-mounts-vehicles-list');
  setDataAttr(garageListEl, 'role', 'data-role', 'garage-list');
  garageSection.appendChild(garageListEl);
  root.appendChild(garageSection);

  // Passenger Seats
  const passengersSection = makeEl(doc, 'div', 'parity-mounts-vehicles-passengers');
  setDataAttr(passengersSection, 'section', 'data-section', 'passengers');
  passengersSection.appendChild(makeEl(doc, 'h4', 'parity-mounts-vehicles-subtitle', 'Passenger Seats'));
  const passengersListEl = makeEl(doc, 'ul', 'parity-mounts-vehicles-passenger-list');
  setDataAttr(passengersListEl, 'role', 'data-role', 'passengers-list');
  passengersSection.appendChild(passengersListEl);
  root.appendChild(passengersSection);

  // Error banner
  const errorEl = makeEl(doc, 'div', 'parity-mounts-vehicles-error', '');
  setDataAttr(errorEl, 'section', 'data-section', 'error');
  root.appendChild(errorEl);

  container.appendChild(root);

  let destroyed = false;
  let lastSnapshot = null;
  let dynamicHandlers = [];
  const staticHandlers = [];

  function bindStatic(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    staticHandlers.push({ target, event, handler });
  }

  function clearDynamicHandlers() {
    for (const { target, event, handler } of dynamicHandlers) {
      target.removeEventListener?.(event, handler);
    }
    dynamicHandlers = [];
  }

  function bindDynamic(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    dynamicHandlers.push({ target, event, handler });
  }

  function getActiveVehicleId() {
    return lastSnapshot?.selectedId ?? lastSnapshot?.mountedId ?? null;
  }

  bindStatic(mountBtn, 'click', () => {
    if (destroyed || typeof runtime.mountVehicle !== 'function') return;
    const id = getActiveVehicleId();
    if (id) runtime.mountVehicle(id);
  });

  bindStatic(dismountBtn, 'click', () => {
    if (destroyed || typeof runtime.dismountVehicle !== 'function') return;
    runtime.dismountVehicle('ui_button');
  });

  bindStatic(repairBtn, 'click', () => {
    if (destroyed || typeof runtime.repairVehicle !== 'function') return;
    const id = getActiveVehicleId();
    if (id) runtime.repairVehicle(id, repairAmount);
  });

  bindStatic(boostBtn, 'click', () => {
    if (destroyed || typeof runtime.applyMessage !== 'function') return;
    const id = lastSnapshot?.mountedId ?? getActiveVehicleId();
    if (id) runtime.applyMessage({ type: 'vehicle_boost', vehicleId: id });
  });

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;
    clearDynamicHandlers();

    const vehicles = (Array.isArray(snapshot.vehicles) ? snapshot.vehicles : []).filter(
      (v) => v && typeof v === 'object' && !Array.isArray(v),
    );
    const rawActive = snapshot.mounted ?? snapshot.selected ?? vehicles[0] ?? null;
    const active = rawActive && typeof rawActive === 'object' && !Array.isArray(rawActive) ? rawActive : null;
    const total = Number.isFinite(snapshot.totalVehicles) ? snapshot.totalVehicles : vehicles.length;
    const disabledCount = Number.isFinite(snapshot.disabledCount)
      ? snapshot.disabledCount
      : vehicles.filter((v) => v.disabled).length;
    const tagCount = Number.isFinite(snapshot.objectTagCount) ? snapshot.objectTagCount : 17;
    const vehoTag = typeof snapshot.vehoTag === 'string' ? snapshot.vehoTag : 'OHEV';

    statusEl.textContent = `${total} vehicles | ${disabledCount} disabled | ${snapshot.activeMode ?? 'on_foot'}`;
    tagBadgeEl.textContent = `${vehoTag} ${tagCount}/17`;

    if (!active) {
      activeNameEl.textContent = 'No vehicle selected';
      activeMetaEl.textContent = '';
      condLabelEl.textContent = 'Condition: --';
      setBarWidth(condFillEl, 0);
      speedLabelEl.textContent = 'Speed: 0.0 / 0.0 m/s';
      setBarWidth(speedFillEl, 0);
      cooldownEl.textContent = '';
      mountBtn.disabled = true;
      dismountBtn.disabled = true;
      repairBtn.disabled = true;
      boostBtn.disabled = true;
    } else {
      const stateParts = [formatKindLabel(active.kind)];
      if (active.mounted) stateParts.push('Mounted');
      if (active.disabled) stateParts.push('Disabled');
      if (active.stored) stateParts.push('Stored');
      if (active.boostActive) stateParts.push('Boosting');
      activeNameEl.textContent = `${active.name} (#${active.id})`;
      activeMetaEl.textContent = stateParts.join(' | ');

      const hpPct = fmtPercent(active.hpPercent);
      condLabelEl.textContent = active.maxHitPoints > 0
        ? `Condition: ${active.currentHitPoints}/${active.maxHitPoints} (${hpPct}%)`
        : `Condition: ${active.disabled ? 'Disabled' : 'Nominal'}`;
      setBarWidth(condFillEl, hpPct);

      const maxSpd = Number.isFinite(active.effectiveMaxSpeed) && active.effectiveMaxSpeed > 0
        ? active.effectiveMaxSpeed
        : (Number.isFinite(active.maxSpeed) ? active.maxSpeed : 0);
      const curSpd = active.mounted && Number.isFinite(snapshot.cruiseSpeed)
        ? snapshot.cruiseSpeed
        : (Number.isFinite(active.speed) ? active.speed : 0);
      const speedPct = maxSpd > 0 ? (curSpd / maxSpd) * 100 : 0;
      speedLabelEl.textContent = `Speed: ${fmtSpeed(curSpd)} / ${fmtSpeed(maxSpd)} m/s`;
      setBarWidth(speedFillEl, speedPct);

      const cdParts = [];
      if (active.boostActive) cdParts.push(`Boost active: ${active.boostRemainingMs}ms`);
      if (active.boostCooldownRemainingMs > 0) cdParts.push(`Boost CD: ${active.boostCooldownRemainingMs}ms`);
      if (active.callCooldownRemainingMs > 0) cdParts.push(`Call CD: ${active.callCooldownRemainingMs}ms`);
      if (active.repairCooldownRemainingMs > 0) cdParts.push(`Repair CD: ${active.repairCooldownRemainingMs}ms`);
      cooldownEl.textContent = cdParts.join(' | ');

      mountBtn.disabled = Boolean(active.disabled || active.stored || active.mounted);
      dismountBtn.disabled = !snapshot.isMounted;
      repairBtn.disabled = Boolean(active.damageTaken <= 0 && !active.disabled);
      boostBtn.disabled = Boolean(active.disabled || active.stored || active.boostCooldownRemainingMs > 0);
    }

    // Garage list
    clearNode(garageListEl);
    if (vehicles.length === 0) {
      garageListEl.appendChild(makeEl(doc, 'li', 'parity-mounts-vehicles-empty', 'Garage is empty'));
    } else {
      for (const v of vehicles) {
        const li = makeEl(doc, 'li', 'parity-mounts-vehicles-item');
        setDataAttr(li, 'vehicleId', 'data-vehicle-id', String(v.id));
        setDataAttr(li, 'kind', 'data-kind', String(v.kind ?? 'vehicle'));
        setDataAttr(li, 'disabled', 'data-disabled', v.disabled ? 'true' : 'false');
        setDataAttr(li, 'mounted', 'data-mounted', v.mounted ? 'true' : 'false');
        setDataAttr(li, 'selected', 'data-selected', v.selected ? 'true' : 'false');

        const flags = [];
        if (v.mounted) flags.push('mounted');
        if (v.disabled) flags.push('disabled');
        if (v.stored) flags.push('stored');
        const rowLabel = makeEl(
          doc,
          'span',
          'parity-mounts-vehicles-item-label',
          `${v.name} [${formatKindLabel(v.kind)}] HP ${v.currentHitPoints}/${v.maxHitPoints} (${fmtSpeed(v.maxSpeed)} m/s)${flags.length ? ` — ${flags.join(', ')}` : ''}`,
        );
        li.appendChild(rowLabel);

        const itemActions = makeEl(doc, 'span', 'parity-mounts-vehicles-item-actions');
        const selectItemBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-item-btn', 'Select');
        selectItemBtn.type = 'button';
        setDataAttr(selectItemBtn, 'action', 'data-action', 'select-vehicle');
        setDataAttr(selectItemBtn, 'vehicleId', 'data-vehicle-id', String(v.id));
        bindDynamic(selectItemBtn, 'click', () => {
          if (destroyed || typeof runtime.selectVehicle !== 'function') return;
          runtime.selectVehicle(v.id);
        });
        itemActions.appendChild(selectItemBtn);

        if (v.mounted) {
          const itemDismountBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-item-btn', 'Dismount');
          itemDismountBtn.type = 'button';
          setDataAttr(itemDismountBtn, 'action', 'data-action', 'dismount-vehicle');
          setDataAttr(itemDismountBtn, 'vehicleId', 'data-vehicle-id', String(v.id));
          bindDynamic(itemDismountBtn, 'click', () => {
            if (destroyed || typeof runtime.dismountVehicle !== 'function') return;
            runtime.dismountVehicle('ui_row');
          });
          itemActions.appendChild(itemDismountBtn);
        } else {
          const itemMountBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-item-btn', 'Mount');
          itemMountBtn.type = 'button';
          itemMountBtn.disabled = Boolean(v.disabled || v.stored);
          setDataAttr(itemMountBtn, 'action', 'data-action', 'mount-vehicle');
          setDataAttr(itemMountBtn, 'vehicleId', 'data-vehicle-id', String(v.id));
          bindDynamic(itemMountBtn, 'click', () => {
            if (destroyed || typeof runtime.mountVehicle !== 'function') return;
            runtime.mountVehicle(v.id);
          });
          itemActions.appendChild(itemMountBtn);
        }

        const itemRepairBtn = makeEl(doc, 'button', 'parity-mounts-vehicles-item-btn', 'Repair');
        itemRepairBtn.type = 'button';
        itemRepairBtn.disabled = Boolean(v.damageTaken <= 0 && !v.disabled);
        setDataAttr(itemRepairBtn, 'action', 'data-action', 'repair-vehicle');
        setDataAttr(itemRepairBtn, 'vehicleId', 'data-vehicle-id', String(v.id));
        bindDynamic(itemRepairBtn, 'click', () => {
          if (destroyed || typeof runtime.repairVehicle !== 'function') return;
          runtime.repairVehicle(v.id, repairAmount);
        });
        itemActions.appendChild(itemRepairBtn);

        li.appendChild(itemActions);
        garageListEl.appendChild(li);
      }
    }

    // Passenger seats
    clearNode(passengersListEl);
    if (!active) {
      passengersListEl.appendChild(makeEl(doc, 'li', 'parity-mounts-vehicles-empty', 'No seats available'));
    } else {
      const driverText = active.mounted
        ? `Seat 0 (Driver): ${snapshot.ownerId ?? 'player'}`
        : 'Seat 0 (Driver): empty';
      passengersListEl.appendChild(makeEl(doc, 'li', 'parity-mounts-vehicles-seat', driverText));
      const passengers = Array.isArray(active.passengers) ? active.passengers : [];
      const maxSeats = Number.isFinite(active.maxPassengers) ? active.maxPassengers : 0;
      for (let s = 1; s <= maxSeats; s += 1) {
        const rider = passengers.find((p) => p && typeof p === 'object' && !Array.isArray(p) && p.seatIndex === s);
        const text = rider
          ? `Seat ${s}: ${rider.name} (#${rider.id})`
          : `Seat ${s}: open`;
        passengersListEl.appendChild(makeEl(doc, 'li', 'parity-mounts-vehicles-seat', text));
      }
    }

    // Error banner
    if (snapshot.lastError && typeof snapshot.lastError === 'object' && typeof snapshot.lastError.error === 'string') {
      errorEl.textContent = snapshot.lastError.error;
      setDataAttr(errorEl, 'code', 'data-code', String(snapshot.lastError.code ?? 'error'));
    } else {
      errorEl.textContent = '';
      setDataAttr(errorEl, 'code', 'data-code', '');
    }
  }

  let unsubscribe = null;
  if (options.subscribe !== false && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  if (options.initialSnapshot !== false && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicHandlers();
    for (const { target, event, handler } of staticHandlers) {
      target.removeEventListener?.(event, handler);
    }
    staticHandlers.length = 0;
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
