// Pure-DOM Housing, Structures & Factory Crates UI panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.

const LIST_NAMES = Object.freeze(['ADMIN', 'ENTRY', 'BAN', 'HOPPER']);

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
  if (runway.ratePerHour === 0) return '∞ (no drain)';
  if (runway.depleted) return '0.0h (DEPLETED)';
  if (Number.isFinite(runway.hours) && runway.hours >= 48) {
    return `${safeFixed(runway.days, 1)}d (${safeFixed(runway.hours, 0)}h)${runway.low ? ' LOW' : ''}`;
  }
  return `${safeFixed(runway.hours, 1)}h${runway.low ? ' LOW' : ''}`;
}

function makeSection(doc, name, headingText) {
  const section = makeEl(doc, 'section', `parity-housing-section parity-housing-${name}`);
  setData(section, 'section', name);
  const heading = makeEl(doc, 'h3', 'parity-housing-heading', headingText);
  const body = makeEl(doc, 'div', 'parity-housing-body');
  section.appendChild(heading);
  section.appendChild(body);
  return { section, body };
}

export function mountHousingPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onSplitResult = typeof opts.onSplitResult === 'function' ? opts.onSplitResult : null;
  const onPermissionResult = typeof opts.onPermissionResult === 'function' ? opts.onPermissionResult : null;

  const root = makeEl(doc, 'div', 'parity-housing-panel');
  setData(root, 'parityFeature', 'housing-structures');

  // --- Lot Usage Meter ---
  const lotSec = makeSection(doc, 'lots', 'Lot Usage');
  const lotLabel = makeEl(doc, 'div', 'parity-lot-label', '0 / 0 lots');
  const lotTrack = makeEl(doc, 'div', 'parity-lot-track');
  const lotFill = makeEl(doc, 'div', 'parity-lot-fill');
  setData(lotLabel, 'role', 'lot-label');
  setData(lotFill, 'role', 'lot-bar');
  if (typeof lotTrack.setAttribute === 'function') {
    lotTrack.setAttribute('role', 'progressbar');
    lotTrack.setAttribute('aria-valuemin', '0');
  }
  lotTrack.appendChild(lotFill);
  lotSec.body.appendChild(lotLabel);
  lotSec.body.appendChild(lotTrack);

  // --- Structures List ---
  const structuresSec = makeSection(doc, 'structures', 'Structures');
  const structuresList = makeEl(doc, 'div', 'parity-structures-list');
  setData(structuresList, 'role', 'structures-list');
  structuresSec.body.appendChild(structuresList);

  // --- Permission Editor ---
  const permSec = makeSection(doc, 'permissions', 'Permissions');
  const permTarget = makeEl(doc, 'div', 'parity-perm-target', 'No structure selected');
  const permTabs = makeEl(doc, 'div', 'parity-perm-tabs');
  const permMembers = makeEl(doc, 'div', 'parity-perm-members');
  const permControls = makeEl(doc, 'div', 'parity-perm-controls');
  const permInput = makeEl(doc, 'input', 'parity-perm-input');
  if (typeof permInput.setAttribute === 'function') {
    permInput.setAttribute('type', 'text');
    permInput.setAttribute('placeholder', 'Player name');
    permInput.setAttribute('aria-label', 'Permission member name');
  }
  const permAddBtn = makeEl(doc, 'button', 'parity-perm-add-btn', 'Add');
  if (typeof permAddBtn.setAttribute === 'function') {
    permAddBtn.setAttribute('type', 'button');
  }
  const permNearby = makeEl(doc, 'div', 'parity-perm-nearby');
  const permStatus = makeEl(doc, 'div', 'parity-perm-status', '');
  setData(permTarget, 'role', 'perm-target');
  setData(permTabs, 'role', 'perm-tabs');
  setData(permMembers, 'role', 'perm-members');
  setData(permInput, 'role', 'perm-input');
  setData(permAddBtn, 'role', 'perm-add');
  setData(permNearby, 'role', 'perm-nearby');
  setData(permStatus, 'role', 'perm-status');
  permControls.appendChild(permInput);
  permControls.appendChild(permAddBtn);
  permSec.body.appendChild(permTarget);
  permSec.body.appendChild(permTabs);
  permSec.body.appendChild(permMembers);
  permSec.body.appendChild(permControls);
  permSec.body.appendChild(permNearby);
  permSec.body.appendChild(permStatus);

  // --- Factory Crate Inspector & Split ---
  const crateSec = makeSection(doc, 'crates', 'Factory Crates');
  const crateList = makeEl(doc, 'div', 'parity-crate-list');
  const crateDetail = makeEl(doc, 'div', 'parity-crate-detail', 'No crate selected');
  const crateSplitRow = makeEl(doc, 'div', 'parity-crate-split-row');
  const crateSplitInput = makeEl(doc, 'input', 'parity-crate-split-input');
  crateSplitInput.value = '1';
  if (typeof crateSplitInput.setAttribute === 'function') {
    crateSplitInput.setAttribute('type', 'number');
    crateSplitInput.setAttribute('min', '1');
    crateSplitInput.setAttribute('aria-label', 'Split crate quantity');
  }
  const crateSplitBtn = makeEl(doc, 'button', 'parity-crate-split-btn', 'Split Crate');
  if (typeof crateSplitBtn.setAttribute === 'function') {
    crateSplitBtn.setAttribute('type', 'button');
  }
  const crateStatus = makeEl(doc, 'div', 'parity-crate-status', '');
  setData(crateList, 'role', 'crate-list');
  setData(crateDetail, 'role', 'crate-detail');
  setData(crateSplitInput, 'role', 'crate-split-input');
  setData(crateSplitBtn, 'role', 'crate-split-button');
  setData(crateStatus, 'role', 'crate-status');
  crateSplitRow.appendChild(crateSplitInput);
  crateSplitRow.appendChild(crateSplitBtn);
  crateSec.body.appendChild(crateList);
  crateSec.body.appendChild(crateDetail);
  crateSec.body.appendChild(crateSplitRow);
  crateSec.body.appendChild(crateStatus);

  root.appendChild(lotSec.section);
  root.appendChild(structuresSec.section);
  root.appendChild(permSec.section);
  root.appendChild(crateSec.section);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  let selectedStructureId = null;
  let selectedListName = 'ADMIN';
  let selectedCrateId = null;
  let lastSnapshot = null;
  let dynamicCleanups = [];
  let destroyed = false;

  function listen(el, type, fn) {
    if (!el || typeof el.addEventListener !== 'function') return;
    el.addEventListener(type, fn);
    if (typeof el.removeEventListener === 'function') {
      dynamicCleanups.push(() => el.removeEventListener(type, fn));
    }
  }

  function clearDynamicListeners() {
    for (const fn of dynamicCleanups) fn();
    dynamicCleanups = [];
  }

  function findStructure(snap, id) {
    const list = safeObjList(snap?.structures);
    return list.find((s) => s.id === id) ?? null;
  }

  function findCrate(snap, id) {
    const list = safeObjList(snap?.crates);
    return list.find((c) => c.id === id) ?? null;
  }

  function applyPermissionMutation(structureId, listName, nextMembers) {
    if (!runtime || typeof runtime.setPermissionList !== 'function') return;
    const res = runtime.setPermissionList(structureId, listName, nextMembers);
    if (onPermissionResult) onPermissionResult(res);
    if (res?.ok) {
      permStatus.textContent = `Updated ${listName} (${res.members.length})`;
    } else {
      permStatus.textContent = `Error: ${res?.error ?? 'failed'}`;
    }
  }

  const staticCleanups = [];
  function listenStatic(el, type, fn) {
    if (!el || typeof el.addEventListener !== 'function') return;
    el.addEventListener(type, fn);
    if (typeof el.removeEventListener === 'function') {
      staticCleanups.push(() => el.removeEventListener(type, fn));
    }
  }

  listenStatic(permAddBtn, 'click', () => {
    if (destroyed || !selectedStructureId) return;
    const rawName = String(permInput.value ?? '').trim();
    if (!rawName) return;
    const s = findStructure(lastSnapshot, selectedStructureId);
    const current = Array.isArray(s?.permissions?.[selectedListName])
      ? s.permissions[selectedListName]
      : [];
    permInput.value = '';
    applyPermissionMutation(selectedStructureId, selectedListName, [...current, rawName]);
  });

  listenStatic(crateSplitBtn, 'click', () => {
    if (destroyed || !selectedCrateId || !runtime || typeof runtime.splitFactoryCrate !== 'function') {
      return;
    }
    const raw = Number.parseInt(String(crateSplitInput.value ?? ''), 10);
    const count = Number.isInteger(raw) ? raw : 0;
    const res = runtime.splitFactoryCrate(selectedCrateId, count);
    if (onSplitResult) onSplitResult(res);
    if (res?.ok) {
      crateStatus.textContent = `Split ${res.created.count} into ${res.created.id} (${res.source.count} left)`;
    } else {
      crateStatus.textContent = `Split failed: ${res?.error ?? 'invalid'}`;
    }
  });

  function renderLots(snap) {
    const lots = safeObj(snap?.lotUsage);
    const status = lots.overLimit ? ' OVER LIMIT' : ` (${lots.remaining ?? 0} free)`;
    lotLabel.textContent = `${lots.used ?? 0} / ${lots.max ?? 0} lots${status}`;
    const ratio = Number.isFinite(lots.ratio) ? lots.ratio : 0;
    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    if (lotFill.style) {
      lotFill.style.width = `${pct}%`;
    }
    setData(lotFill, 'overLimit', lots.overLimit ? 'true' : 'false');
    if (typeof lotTrack.setAttribute === 'function') {
      lotTrack.setAttribute('aria-valuemax', String(lots.max ?? 0));
      lotTrack.setAttribute('aria-valuenow', String(lots.used ?? 0));
    }
  }

  function renderStructures(snap) {
    clearNode(structuresList);
    const list = safeObjList(snap?.structures);
    if (list.length === 0) {
      structuresList.appendChild(makeEl(doc, 'div', 'parity-empty', 'No structures'));
      return;
    }
    for (const s of list) {
      const row = makeEl(doc, 'div', 'parity-structure-row');
      setData(row, 'structureId', s.id ?? '');
      setData(row, 'role', 'structure-row');
      setData(row, 'selected', s.id === selectedStructureId ? 'true' : 'false');

      const title = makeEl(
        doc,
        'div',
        'parity-structure-title',
        `${s.name ?? ''} [${s.tagName || s.kind || ''}] — ${s.lots ?? 0} lots`,
      );
      const maint = makeEl(
        doc,
        'div',
        'parity-structure-maint',
        `Maint: ${formatRunway(s.maintenanceRunway)} (${s.maintenanceCredits} cr @ ${s.maintenanceRatePerHour}/h)`,
      );
      const power = makeEl(
        doc,
        'div',
        'parity-structure-power',
        `Power: ${formatRunway(s.powerRunway)} (${s.power} @ ${s.powerRate}/h)`,
      );
      const selectBtn = makeEl(
        doc,
        'button',
        'parity-structure-select-btn',
        s.id === selectedStructureId ? 'Selected' : 'Manage',
      );
      if (typeof selectBtn.setAttribute === 'function') {
        selectBtn.setAttribute('type', 'button');
      }
      setData(selectBtn, 'role', 'structure-select');
      setData(selectBtn, 'structureId', s.id);
      listen(selectBtn, 'click', () => {
        selectedStructureId = s.id;
        update(lastSnapshot);
      });

      row.appendChild(title);
      row.appendChild(maint);
      row.appendChild(power);
      row.appendChild(selectBtn);
      structuresList.appendChild(row);
    }
  }

  function renderPermissions(snap) {
    clearNode(permTabs);
    clearNode(permMembers);
    clearNode(permNearby);

    const s = findStructure(snap, selectedStructureId);
    permTarget.textContent = s
      ? `Target: ${s.name} (${s.id}) — ${selectedListName}`
      : 'No structure selected';

    const listNames = Array.isArray(snap?.permissionLists)
      ? snap.permissionLists.filter((x) => typeof x === 'string')
      : LIST_NAMES;
    for (const listName of listNames) {
      const tab = makeEl(doc, 'button', 'parity-perm-tab', listName);
      if (typeof tab.setAttribute === 'function') {
        tab.setAttribute('type', 'button');
      }
      setData(tab, 'role', 'perm-tab');
      setData(tab, 'listName', listName);
      setData(tab, 'active', listName === selectedListName ? 'true' : 'false');
      listen(tab, 'click', () => {
        selectedListName = listName;
        update(lastSnapshot);
      });
      permTabs.appendChild(tab);
    }

    if (!s) return;
    const members = Array.isArray(s.permissions?.[selectedListName])
      ? s.permissions[selectedListName]
      : [];
    if (members.length === 0) {
      permMembers.appendChild(makeEl(doc, 'div', 'parity-empty', `No ${selectedListName} members`));
    } else {
      for (const member of members) {
        const row = makeEl(doc, 'div', 'parity-perm-member-row');
        setData(row, 'role', 'perm-member');
        row.appendChild(makeEl(doc, 'span', 'parity-perm-member-name', member));
        const removeBtn = makeEl(doc, 'button', 'parity-perm-remove-btn', 'Remove');
        if (typeof removeBtn.setAttribute === 'function') {
          removeBtn.setAttribute('type', 'button');
        }
        setData(removeBtn, 'role', 'perm-remove');
        setData(removeBtn, 'member', member);
        listen(removeBtn, 'click', () => {
          const next = members.filter((m) => m !== member);
          applyPermissionMutation(s.id, selectedListName, next);
        });
        row.appendChild(removeBtn);
        permMembers.appendChild(row);
      }
    }

    const prompt = snap?.lastPermissionPrompt;
    if (prompt && prompt.structureId === s.id && Array.isArray(prompt.nearbyPeople) && prompt.nearbyPeople.length > 0) {
      permNearby.appendChild(makeEl(doc, 'span', 'parity-label', 'Nearby: '));
      for (const person of prompt.nearbyPeople) {
        const quickBtn = makeEl(doc, 'button', 'parity-perm-nearby-btn', `+ ${person}`);
        if (typeof quickBtn.setAttribute === 'function') {
          quickBtn.setAttribute('type', 'button');
        }
        setData(quickBtn, 'role', 'perm-nearby-add');
        listen(quickBtn, 'click', () => {
          applyPermissionMutation(s.id, selectedListName, [...members, person]);
        });
        permNearby.appendChild(quickBtn);
      }
    }
  }

  function renderCrates(snap) {
    clearNode(crateList);
    const list = safeObjList(snap?.crates);
    if (list.length === 0) {
      crateDetail.textContent = 'No factory crates';
      return;
    }

    for (const c of list) {
      const btn = makeEl(doc, 'button', 'parity-crate-item', `${c.name ?? ''} (${c.count ?? 0}/${c.maxCount ?? 0})`);
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('type', 'button');
      }
      setData(btn, 'role', 'crate-item');
      setData(btn, 'crateId', c.id ?? '');
      setData(btn, 'selected', c.id === selectedCrateId ? 'true' : 'false');
      listen(btn, 'click', () => {
        selectedCrateId = c.id;
        update(lastSnapshot);
      });
      crateList.appendChild(btn);
    }

    const active = findCrate(snap, selectedCrateId);
    if (!active) {
      crateDetail.textContent = 'No crate selected';
      return;
    }
    const activeAttrs = safeObjList(active.attributes);
    const attrText = activeAttrs.length > 0
      ? ` | ${activeAttrs.map((a) => `${a.name ?? ''}: ${a.value ?? ''}`).join(', ')}`
      : '';
    const schem = active.schematicName ? ` | Schematic: ${active.schematicName}` : '';
    crateDetail.textContent = `${active.name ?? ''} [${active.id ?? ''}] — Count: ${active.count ?? 0}/${active.maxCount ?? 0} | Vol: ${active.volume ?? 0}${schem}${attrText}`;
    if (typeof crateSplitInput.setAttribute === 'function') {
      crateSplitInput.setAttribute('max', String(Math.max(1, (Number(active.count) || 0) - 1)));
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = safeObj(snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {}));
    lastSnapshot = snap;

    const structs = safeObjList(snap.structures);
    if (!selectedStructureId || !structs.some((s) => s.id === selectedStructureId)) {
      selectedStructureId = snap.activeStructureId && structs.some((s) => s.id === snap.activeStructureId)
        ? snap.activeStructureId
        : (structs[0]?.id ?? null);
    }
    const cratesList = safeObjList(snap.crates);
    if (!selectedCrateId || !cratesList.some((c) => c.id === selectedCrateId)) {
      selectedCrateId = cratesList[0]?.id ?? null;
    }

    clearDynamicListeners();
    renderLots(snap);
    renderStructures(snap);
    renderPermissions(snap);
    renderCrates(snap);
  }

  let unsubscribe = null;
  if (opts.autoSubscribe !== false && runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    for (const fn of staticCleanups) fn();
    staticCleanups.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return { el: root, update, destroy };
}
