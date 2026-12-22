// Pure-DOM Guild Hall, Structure Lots, Maintenance & Permissions UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'structures', label: 'Structures & Lots' }),
  Object.freeze({ id: 'maintenance', label: 'Maintenance' }),
  Object.freeze({ id: 'permissions', label: 'Permissions' }),
]);

const PERMISSION_LISTS = Object.freeze(['admin', 'entry', 'vendor', 'hopper', 'ban']);

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function setData(el, key, value) {
  if (el.dataset) {
    el.dataset[key] = String(value);
  }
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

function safeFixed(v, d = 1) {
  const fallback = d > 0 ? `0.${'0'.repeat(d)}` : '0';
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : fallback;
}

function formatRunway(runway) {
  if (!runway || typeof runway !== 'object' || Array.isArray(runway)) return '—';
  if (runway.hourlyRate === 0) return 'No burn';
  if (runway.depleted) return 'DEPLETED (0.0h)';
  if (Number.isFinite(runway.daysRemaining) && runway.daysRemaining >= 2) {
    return `${safeFixed(runway.daysRemaining, 1)}d (${safeFixed(runway.hoursRemaining, 0)}h)${runway.low ? ' LOW' : ''}`;
  }
  return `${safeFixed(runway.hoursRemaining, 1)}h${runway.low ? ' LOW' : ''}`;
}

export function mountGuildHallMaintenancePanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = getDoc(container, opts);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  let destroyed = false;
  let activeTab = 'structures';
  let activeList = 'admin';
  let selectedStructId = null;
  let lastSnapshot = null;

  const staticBindings = [];
  let dynamicBindings = [];

  function bindStatic(node, event, handler) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      staticBindings.push({ node, event, handler });
    }
  }

  function bindDynamic(node, event, handler) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      dynamicBindings.push({ node, event, handler });
    }
  }

  function clearDynamicBindings() {
    for (const { node, event, handler } of dynamicBindings) {
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    dynamicBindings = [];
  }

  const root = makeEl(doc, 'div', 'parity-guild-hall-maintenance-panel');
  setData(root, 'parityFeature', 'guild-hall-maintenance');

  // --- Header & Lot Meter ---
  const header = makeEl(doc, 'header', 'pghm-header');
  const titleEl = makeEl(doc, 'h2', 'pghm-title', opts.title || 'Guild Hall & Maintenance');
  const statusEl = makeEl(doc, 'span', 'pghm-status', 'Ready');
  setData(statusEl, 'role', 'status-text');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  root.appendChild(header);

  const lotMeter = makeEl(doc, 'div', 'pghm-lot-meter');
  setData(lotMeter, 'section', 'lot-meter');
  const lotLabel = makeEl(doc, 'div', 'pghm-lot-label', '0 / 0 lots');
  setData(lotLabel, 'role', 'lot-label');
  const lotTrack = makeEl(doc, 'div', 'pghm-lot-track');
  if (typeof lotTrack.setAttribute === 'function') {
    lotTrack.setAttribute('role', 'progressbar');
    lotTrack.setAttribute('aria-valuemin', '0');
  }
  const lotFill = makeEl(doc, 'div', 'pghm-lot-fill');
  setData(lotFill, 'role', 'lot-fill');
  lotTrack.appendChild(lotFill);
  lotMeter.appendChild(lotLabel);
  lotMeter.appendChild(lotTrack);
  root.appendChild(lotMeter);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'pghm-tabs');
  if (typeof tabBar.setAttribute === 'function') {
    tabBar.setAttribute('role', 'tablist');
  }
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pghm-tab-btn', tab.label);
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('type', 'button');
      btn.setAttribute('role', 'tab');
    }
    setData(btn, 'role', 'tab-button');
    setData(btn, 'tabId', tab.id);
    bindStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      render(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // --- Body & Views ---
  const body = makeEl(doc, 'div', 'pghm-body');
  setData(body, 'role', 'tab-body');
  root.appendChild(body);

  function ensureSelection(snapshot) {
    const list = safeObjList(snapshot?.structures);
    if (list.length === 0) {
      selectedStructId = null;
      return null;
    }
    const found = list.find((s) => s.id === selectedStructId);
    if (found) return found;
    selectedStructId = list[0].id;
    return list[0];
  }

  function renderStructuresTab(snapshot) {
    const list = safeObjList(snapshot?.structures);
    const wrap = makeEl(doc, 'section', 'pghm-view pghm-view-structures');
    setData(wrap, 'view', 'structures');

    if (list.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'pghm-empty', 'No structures registered.'));
      return wrap;
    }

    for (const s of list) {
      const row = makeEl(doc, 'article', 'pghm-structure-row');
      setData(row, 'role', 'structure-row');
      setData(row, 'structId', s.id ?? '');
      setData(row, 'status', s.status ?? '');

      const nameEl = makeEl(doc, 'div', 'pghm-structure-name', s.name ?? '');
      setData(nameEl, 'role', 'structure-name');
      const metaEl = makeEl(
        doc,
        'div',
        'pghm-structure-meta',
        `${s.kind ?? ''} • ${s.planet ?? ''} • ${s.lotsUsed ?? 0}/${s.lots ?? 0} lots • ${String(s.status ?? '').toUpperCase()} • ${safeFixed(s.condition, 0)}% cond • ${s.itemCount ?? 0}/${s.itemCap ?? 0} items`,
      );
      setData(metaEl, 'role', 'structure-meta');

      const actions = makeEl(doc, 'div', 'pghm-structure-actions');
      const selectBtn = makeEl(doc, 'button', 'pghm-select-btn', selectedStructId === s.id ? 'Selected' : 'Select');
      if (typeof selectBtn.setAttribute === 'function') selectBtn.setAttribute('type', 'button');
      setData(selectBtn, 'role', 'select-btn');
      setData(selectBtn, 'structId', s.id);
      bindDynamic(selectBtn, 'click', () => {
        if (destroyed) return;
        selectedStructId = s.id;
        render(lastSnapshot);
      });
      actions.appendChild(selectBtn);

      const packBtn = makeEl(doc, 'button', 'pghm-pack-btn', s.packed ? 'Packed' : 'Pack Up');
      if (typeof packBtn.setAttribute === 'function') {
        packBtn.setAttribute('type', 'button');
        if (s.packed) packBtn.disabled = true;
      }
      setData(packBtn, 'role', 'pack-btn');
      setData(packBtn, 'structId', s.id);
      bindDynamic(packBtn, 'click', () => {
        if (destroyed || s.packed || typeof runtime?.packStructure !== 'function') return;
        const res = runtime.packStructure(s.id);
        statusEl.textContent = res?.ok ? `Packed ${s.id} (released ${res.lotsReleased} lots)` : `Pack failed: ${res?.reason ?? 'error'}`;
        render(runtime.getSnapshot());
      });
      actions.appendChild(packBtn);

      row.appendChild(nameEl);
      row.appendChild(metaEl);
      row.appendChild(actions);
      wrap.appendChild(row);
    }

    return wrap;
  }

  function renderMaintenanceTab(snapshot) {
    const list = safeObjList(snapshot?.structures);
    const wrap = makeEl(doc, 'section', 'pghm-view pghm-view-maintenance');
    setData(wrap, 'view', 'maintenance');

    const totalBalance = Number(snapshot?.totalBalance ?? 0);
    const totalHourlyBurn = Number(snapshot?.totalHourlyBurn ?? 0);
    const totalDailyBurn = Number(snapshot?.totalDailyBurn ?? 0);
    const summary = makeEl(
      doc,
      'div',
      'pghm-maint-summary',
      `Total Balance: ${safeFixed(totalBalance, 0)} cr • Burn: ${safeFixed(totalHourlyBurn, 1)} cr/hr (${safeFixed(totalDailyBurn, 0)} cr/day)`,
    );
    setData(summary, 'role', 'maint-summary');
    wrap.appendChild(summary);

    const decayBtn = makeEl(doc, 'button', 'pghm-decay-btn', 'Apply Decay Check');
    if (typeof decayBtn.setAttribute === 'function') decayBtn.setAttribute('type', 'button');
    setData(decayBtn, 'role', 'decay-btn');
    bindDynamic(decayBtn, 'click', () => {
      if (destroyed || typeof runtime?.recordDecayTick !== 'function') return;
      const res = runtime.recordDecayTick();
      statusEl.textContent = res?.ok ? `Decay tick: ${res.decayedCount} decayed` : `Decay error: ${res?.reason ?? 'error'}`;
      render(runtime.getSnapshot());
    });
    wrap.appendChild(decayBtn);

    if (list.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'pghm-empty', 'No structures to maintain.'));
      return wrap;
    }

    for (const s of list) {
      const card = makeEl(doc, 'article', 'pghm-maint-card');
      setData(card, 'role', 'maint-card');
      setData(card, 'structId', s.id ?? '');

      card.appendChild(makeEl(doc, 'div', 'pghm-maint-name', s.name ?? ''));
      const info = makeEl(
        doc,
        'div',
        'pghm-maint-info',
        `Balance: ${safeFixed(s.maintenanceBalance, 0)} cr • ${safeFixed(s.hourlyRate, 1)}/hr (${safeFixed(s.dailyRate, 0)}/day) • Runway: ${formatRunway(s.runway)} • Condition: ${safeFixed(s.condition, 1)}%`,
      );
      setData(info, 'role', 'maint-info');
      card.appendChild(info);

      const controls = makeEl(doc, 'div', 'pghm-maint-controls');
      const amountInput = makeEl(doc, 'input', 'pghm-deposit-input');
      if (typeof amountInput.setAttribute === 'function') {
        amountInput.setAttribute('type', 'number');
        amountInput.setAttribute('min', '1');
        amountInput.setAttribute('placeholder', 'Credits');
        amountInput.setAttribute('aria-label', `Deposit credits for ${s.name}`);
      }
      setData(amountInput, 'role', 'deposit-input');
      setData(amountInput, 'structId', s.id);

      const depositBtn = makeEl(doc, 'button', 'pghm-deposit-btn', 'Deposit');
      if (typeof depositBtn.setAttribute === 'function') {
        depositBtn.setAttribute('type', 'button');
        if (s.packed) depositBtn.disabled = true;
      }
      setData(depositBtn, 'role', 'deposit-btn');
      setData(depositBtn, 'structId', s.id);
      bindDynamic(depositBtn, 'click', () => {
        if (destroyed || s.packed || typeof runtime?.depositMaintenance !== 'function') return;
        const amount = Number(amountInput.value);
        const res = runtime.depositMaintenance(s.id, amount);
        statusEl.textContent = res?.ok
          ? `Deposited ${res.deposited} cr into ${s.id}`
          : `Deposit rejected: ${res?.reason ?? 'invalid'}`;
        render(runtime.getSnapshot());
      });

      controls.appendChild(amountInput);
      controls.appendChild(depositBtn);
      card.appendChild(controls);
      wrap.appendChild(card);
    }

    return wrap;
  }

  function renderPermissionsTab(snapshot) {
    const selected = ensureSelection(snapshot);
    const wrap = makeEl(doc, 'section', 'pghm-view pghm-view-permissions');
    setData(wrap, 'view', 'permissions');

    if (!selected) {
      wrap.appendChild(makeEl(doc, 'p', 'pghm-empty', 'No structure selected.'));
      return wrap;
    }

    const target = makeEl(doc, 'div', 'pghm-perm-target', `${selected.name} — ${activeList.toUpperCase()}`);
    setData(target, 'role', 'perm-target');
    wrap.appendChild(target);

    const listTabs = makeEl(doc, 'div', 'pghm-perm-tabs');
    for (const listName of PERMISSION_LISTS) {
      const btn = makeEl(doc, 'button', 'pghm-perm-tab', listName.toUpperCase());
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('type', 'button');
        btn.setAttribute('aria-pressed', activeList === listName ? 'true' : 'false');
      }
      setData(btn, 'role', 'perm-tab');
      setData(btn, 'listName', listName);
      bindDynamic(btn, 'click', () => {
        if (destroyed) return;
        activeList = listName;
        render(lastSnapshot);
      });
      listTabs.appendChild(btn);
    }
    wrap.appendChild(listTabs);

    const addRow = makeEl(doc, 'div', 'pghm-perm-controls');
    const playerInput = makeEl(doc, 'input', 'pghm-perm-input');
    if (typeof playerInput.setAttribute === 'function') {
      playerInput.setAttribute('type', 'text');
      playerInput.setAttribute('placeholder', 'Player name');
      playerInput.setAttribute('aria-label', 'Player name');
    }
    setData(playerInput, 'role', 'perm-input');

    const addBtn = makeEl(doc, 'button', 'pghm-perm-add-btn', 'Add Player');
    if (typeof addBtn.setAttribute === 'function') addBtn.setAttribute('type', 'button');
    setData(addBtn, 'role', 'perm-add-btn');
    bindDynamic(addBtn, 'click', () => {
      if (destroyed || typeof runtime?.setPermission !== 'function') return;
      const res = runtime.setPermission(selected.id, activeList, playerInput.value, true);
      statusEl.textContent = res?.ok
        ? `Added ${res.player} to ${activeList}`
        : `Permission error: ${res?.reason ?? 'invalid'}`;
      render(runtime.getSnapshot());
    });
    addRow.appendChild(playerInput);
    addRow.appendChild(addBtn);
    wrap.appendChild(addRow);

    const membersWrap = makeEl(doc, 'ul', 'pghm-perm-members');
    setData(membersWrap, 'role', 'perm-members');
    const members = Array.isArray(selected.permissions?.[activeList]) ? selected.permissions[activeList] : [];
    if (members.length === 0) {
      membersWrap.appendChild(makeEl(doc, 'li', 'pghm-perm-empty', 'No entries'));
    } else {
      for (const member of members) {
        const li = makeEl(doc, 'li', 'pghm-perm-member');
        setData(li, 'role', 'perm-member');
        const nameSpan = makeEl(doc, 'span', 'pghm-perm-member-name', member);
        const removeBtn = makeEl(doc, 'button', 'pghm-perm-remove-btn', 'Remove');
        if (typeof removeBtn.setAttribute === 'function') removeBtn.setAttribute('type', 'button');
        setData(removeBtn, 'role', 'perm-remove-btn');
        setData(removeBtn, 'member', member);
        bindDynamic(removeBtn, 'click', () => {
          if (destroyed || typeof runtime?.setPermission !== 'function') return;
          const res = runtime.setPermission(selected.id, activeList, member, false);
          statusEl.textContent = res?.ok
            ? `Removed ${res.player} from ${activeList}`
            : `Permission error: ${res?.reason ?? 'invalid'}`;
          render(runtime.getSnapshot());
        });
        li.appendChild(nameSpan);
        li.appendChild(removeBtn);
        membersWrap.appendChild(li);
      }
    }
    wrap.appendChild(membersWrap);

    const capRow = makeEl(doc, 'div', 'pghm-cap-controls');
    const capLabel = makeEl(doc, 'span', 'pghm-cap-label', `Storage Cap: ${selected.itemCount} / ${selected.itemCap}`);
    setData(capLabel, 'role', 'cap-label');
    const capInput = makeEl(doc, 'input', 'pghm-cap-input');
    if (typeof capInput.setAttribute === 'function') {
      capInput.setAttribute('type', 'number');
      capInput.setAttribute('min', '0');
      capInput.setAttribute('aria-label', 'Storage item cap');
    }
    setData(capInput, 'role', 'cap-input');
    const capBtn = makeEl(doc, 'button', 'pghm-cap-btn', 'Set Cap');
    if (typeof capBtn.setAttribute === 'function') capBtn.setAttribute('type', 'button');
    setData(capBtn, 'role', 'cap-btn');
    bindDynamic(capBtn, 'click', () => {
      if (destroyed || typeof runtime?.setItemCap !== 'function') return;
      const res = runtime.setItemCap(selected.id, Number(capInput.value));
      statusEl.textContent = res?.ok
        ? `Set item cap for ${selected.id} to ${res.itemCap}`
        : `Cap error: ${res?.reason ?? 'invalid'}`;
      render(runtime.getSnapshot());
    });
    capRow.appendChild(capLabel);
    capRow.appendChild(capInput);
    capRow.appendChild(capBtn);
    wrap.appendChild(capRow);

    return wrap;
  }

  function render(snapshot) {
    if (destroyed) return;
    lastSnapshot = snapshot ?? (typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    const snap = safeObj(lastSnapshot);

    const rawUsedLots = Number(snap.usedLots ?? 0);
    const rawMaxLots = Number(snap.maxLots ?? 0);
    const usedLots = Number.isFinite(rawUsedLots) ? rawUsedLots : 0;
    const maxLots = Number.isFinite(rawMaxLots) ? rawMaxLots : 0;
    const rawUtil = Number(snap.lotUtilization ?? 0);
    const pct = Number.isFinite(rawUtil) ? Math.max(0, Math.min(100, rawUtil * 100)) : 0;
    lotLabel.textContent = `${usedLots} / ${maxLots} lots${snap.overLimit ? ' (OVER LIMIT)' : ''}`;
    if (lotFill.style) {
      lotFill.style.width = `${safeFixed(pct, 1)}%`;
    }
    if (typeof lotTrack.setAttribute === 'function') {
      lotTrack.setAttribute('aria-valuemax', String(maxLots));
      lotTrack.setAttribute('aria-valuenow', String(usedLots));
    }

    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
      setData(btn, 'active', selected ? 'true' : 'false');
    }

    clearDynamicBindings();
    clearNode(body);
    if (activeTab === 'maintenance') {
      body.appendChild(renderMaintenanceTab(snap));
    } else if (activeTab === 'permissions') {
      body.appendChild(renderPermissionsTab(snap));
    } else {
      body.appendChild(renderStructuresTab(snap));
    }
  }

  container.appendChild(root);

  const unsubscribe =
    typeof runtime?.subscribe === 'function'
      ? runtime.subscribe((snap) => render(snap))
      : () => {};

  render(typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : null);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    clearDynamicBindings();
    for (const { node, event, handler } of staticBindings) {
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    staticBindings.length = 0;
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    } else if (typeof root.remove === 'function') {
      root.remove();
    }
  }

  return Object.freeze({
    el: root,
    update(snapshot) {
      render(snapshot);
    },
    destroy,
  });
}
