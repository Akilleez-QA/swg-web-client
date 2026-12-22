// Pure-DOM Space Group, Launch Queue & Flight Telemetry tabbed panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero Node built-ins,
// zero Node byte-buffer globals, zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'crew', label: 'Crew & Roles' }),
  Object.freeze({ id: 'zones', label: 'Launch Zones' }),
  Object.freeze({ id: 'telemetry', label: 'Flight Telemetry' }),
]);

const DEFAULT_ROLES = Object.freeze(['pilot', 'gunner', 'engineer', 'copilot']);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (el.dataset) el.dataset[key] = value;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, value);
}

function fmtNum(v, digits = 2) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '0.00';
}

function formatVec3(vec) {
  if (!vec || typeof vec !== 'object') return '(0.00, 0.00, 0.00)';
  return `(${fmtNum(vec.x)}, ${fmtNum(vec.y)}, ${fmtNum(vec.z)})`;
}

function formatQuat(q) {
  if (!q || typeof q !== 'object') return '(1.00, 0.00, 0.00, 0.00)';
  return `(w:${fmtNum(q.w)}, x:${fmtNum(q.x)}, y:${fmtNum(q.y)}, z:${fmtNum(q.z)})`;
}

function formatRoleLabel(role) {
  if (typeof role !== 'string' || !role) return 'Unknown';
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export function mountSpaceGroupLaunchPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceGroupLaunchPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountSpaceGroupLaunchPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountSpaceGroupLaunchPanel requires a runtime instance');
  }

  const persistentListeners = [];
  let dynamicListeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'crew';
  let lastSnapshot = null;
  let lastLaunchStatus = '';
  let unsubscribe = null;

  function listen(target, event, handler, bucket = persistentListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    bucket.push({ target, event, handler });
  }

  function clearDynamicListeners() {
    for (let i = 0; i < dynamicListeners.length; i += 1) {
      const entry = dynamicListeners[i];
      if (typeof entry.target?.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    dynamicListeners = [];
  }

  const el = doc.createElement('div');
  el.className = 'parity-space-group-launch-panel';
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'space-group-launch');

  // Header
  const header = doc.createElement('div');
  header.className = 'parity-sgl-header';

  const title = doc.createElement('h2');
  title.className = 'parity-sgl-title';
  title.textContent = 'Space Group & Launch Queue';

  const stateBadge = doc.createElement('span');
  stateBadge.className = 'parity-sgl-state';
  setDataAttr(stateBadge, 'role', 'data-role', 'launch-state');
  stateBadge.textContent = 'idle';

  const lockBadge = doc.createElement('span');
  lockBadge.className = 'parity-sgl-lock';
  setDataAttr(lockBadge, 'role', 'data-role', 'input-lock');
  lockBadge.textContent = 'Unlocked';

  const readyBadge = doc.createElement('span');
  readyBadge.className = 'parity-sgl-ready';
  setDataAttr(readyBadge, 'role', 'data-role', 'ready-summary');
  readyBadge.textContent = '0/0 Ready';

  const launchBtn = doc.createElement('button');
  launchBtn.type = 'button';
  launchBtn.className = 'parity-sgl-launch-btn';
  setDataAttr(launchBtn, 'role', 'data-role', 'launch-btn');
  launchBtn.textContent = 'Launch';

  listen(launchBtn, 'click', () => {
    if (destroyed || typeof runtime.buildLaunchRequest !== 'function') return;
    const zoneId = lastSnapshot?.selectedZoneId;
    const res = runtime.buildLaunchRequest(zoneId);
    if (res && res.ok) {
      lastLaunchStatus = `Queued launch #${res.request?.sequence ?? ''} to ${res.request?.zoneId ?? zoneId ?? ''}`;
    } else {
      lastLaunchStatus = `Blocked: ${res?.reason ?? 'unavailable'}`;
    }
    if (launchFeedback) {
      launchFeedback.textContent = lastLaunchStatus;
      setDataAttr(launchFeedback, 'ok', 'data-ok', res?.ok ? 'true' : 'false');
    }
  });

  header.appendChild(title);
  header.appendChild(stateBadge);
  header.appendChild(lockBadge);
  header.appendChild(readyBadge);
  header.appendChild(launchBtn);
  el.appendChild(header);

  const launchFeedback = doc.createElement('div');
  launchFeedback.className = 'parity-sgl-feedback';
  setDataAttr(launchFeedback, 'role', 'data-role', 'launch-feedback');
  launchFeedback.textContent = '';
  el.appendChild(launchFeedback);

  // Tabs
  const tabBar = doc.createElement('div');
  tabBar.className = 'parity-sgl-tabs';
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');

  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabState() {
    for (let i = 0; i < TAB_DEFS.length; i += 1) {
      const def = TAB_DEFS[i];
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      const selected = def.id === activeTab;
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', selected ? 'true' : 'false');
        }
        setDataAttr(btn, 'active', 'data-active', selected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !selected;
        setDataAttr(panel, 'active', 'data-active', selected ? 'true' : 'false');
      }
    }
  }

  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'parity-sgl-tab-btn';
    btn.textContent = def.label;
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      applyTabState();
    });
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);

    const panel = doc.createElement('section');
    panel.className = 'parity-sgl-tab-panel';
    setDataAttr(panel, 'panel', 'data-panel', def.id);
    if (typeof panel.setAttribute === 'function') panel.setAttribute('role', 'tabpanel');
    tabPanels.set(def.id, panel);
  }

  el.appendChild(tabBar);
  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    el.appendChild(tabPanels.get(TAB_DEFS[i].id));
  }

  const crewPanel = tabPanels.get('crew');
  const zonesPanel = tabPanels.get('zones');
  const telemetryPanel = tabPanels.get('telemetry');

  function makeInfoRow(parent, label, value, role) {
    const row = doc.createElement('div');
    row.className = 'parity-sgl-row';
    const keyEl = doc.createElement('span');
    keyEl.className = 'parity-sgl-row-label';
    keyEl.textContent = label;
    const valEl = doc.createElement('span');
    valEl.className = 'parity-sgl-row-value';
    if (role) setDataAttr(valEl, 'role', 'data-role', role);
    valEl.textContent = value;
    row.appendChild(keyEl);
    row.appendChild(valEl);
    parent.appendChild(row);
    return valEl;
  }

  function renderCrew(snapshot) {
    clearChildren(crewPanel);
    const crew = Array.isArray(snapshot?.crew) ? snapshot.crew : [];
    const roles = Array.isArray(snapshot?.roles) && snapshot.roles.length > 0
      ? snapshot.roles
      : DEFAULT_ROLES;

    if (crew.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'parity-sgl-empty';
      empty.textContent = 'No crew members in space launch group.';
      crewPanel.appendChild(empty);
      return;
    }

    const list = doc.createElement('div');
    list.className = 'parity-sgl-crew-list';

    for (let i = 0; i < crew.length; i += 1) {
      const member = crew[i];
      if (!member || typeof member !== 'object') continue;
      const memberId = String(member.memberId ?? '');

      const card = doc.createElement('div');
      card.className = 'parity-sgl-crew-row';
      setDataAttr(card, 'memberId', 'data-member-id', memberId);

      const nameEl = doc.createElement('span');
      nameEl.className = 'parity-sgl-crew-name';
      nameEl.textContent = String(member.name ?? memberId);

      const statusEl = doc.createElement('span');
      statusEl.className = 'parity-sgl-crew-status';
      statusEl.textContent = `${String(member.inviteStatus ?? 'accepted')} · ${member.ready ? 'Ready' : 'Not Ready'}`;

      const roleWrap = doc.createElement('div');
      roleWrap.className = 'parity-sgl-role-controls';

      for (let r = 0; r < roles.length; r += 1) {
        const roleId = String(roles[r]);
        const roleBtn = doc.createElement('button');
        roleBtn.type = 'button';
        roleBtn.className = 'parity-sgl-role-btn';
        roleBtn.textContent = formatRoleLabel(roleId);
        setDataAttr(roleBtn, 'role', 'data-role', `set-role-${roleId}`);
        setDataAttr(roleBtn, 'memberId', 'data-member-id', memberId);
        setDataAttr(roleBtn, 'active', 'data-active', member.role === roleId ? 'true' : 'false');
        listen(roleBtn, 'click', () => {
          if (destroyed || typeof runtime.setRole !== 'function') return;
          runtime.setRole(memberId, roleId);
        }, dynamicListeners);
        roleWrap.appendChild(roleBtn);
      }

      const readyBtn = doc.createElement('button');
      readyBtn.type = 'button';
      readyBtn.className = 'parity-sgl-ready-btn';
      readyBtn.textContent = member.ready ? 'Unready' : 'Ready';
      setDataAttr(readyBtn, 'role', 'data-role', 'toggle-ready');
      setDataAttr(readyBtn, 'memberId', 'data-member-id', memberId);
      setDataAttr(readyBtn, 'ready', 'data-ready', member.ready ? 'true' : 'false');
      listen(readyBtn, 'click', () => {
        if (destroyed || typeof runtime.toggleReady !== 'function') return;
        runtime.toggleReady(memberId, !member.ready);
      }, dynamicListeners);

      card.appendChild(nameEl);
      card.appendChild(statusEl);
      card.appendChild(roleWrap);
      card.appendChild(readyBtn);
      list.appendChild(card);
    }

    crewPanel.appendChild(list);
  }

  function renderZones(snapshot) {
    clearChildren(zonesPanel);
    const zones = Array.isArray(snapshot?.zones) ? snapshot.zones : [];
    const selectedZoneId = snapshot?.selectedZoneId ?? '';

    const gateRow = doc.createElement('div');
    gateRow.className = 'parity-sgl-gate';
    setDataAttr(gateRow, 'role', 'data-role', 'launch-gate');
    gateRow.textContent = snapshot?.canLaunch
      ? `Ready to launch to ${selectedZoneId}`
      : `Launch gated: ${String(snapshot?.launchBlockReason ?? 'not_ready')}`;
    zonesPanel.appendChild(gateRow);

    if (zones.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'parity-sgl-empty';
      empty.textContent = 'No launch zones available.';
      zonesPanel.appendChild(empty);
      return;
    }

    const list = doc.createElement('div');
    list.className = 'parity-sgl-zone-list';

    for (let i = 0; i < zones.length; i += 1) {
      const zone = zones[i];
      if (!zone || typeof zone !== 'object') continue;
      const zoneId = String(zone.id ?? '');
      const isSelected = zoneId === selectedZoneId;

      const card = doc.createElement('div');
      card.className = 'parity-sgl-zone-card';
      setDataAttr(card, 'zoneId', 'data-zone-id', zoneId);
      setDataAttr(card, 'selected', 'data-selected', isSelected ? 'true' : 'false');

      const labelEl = doc.createElement('span');
      labelEl.className = 'parity-sgl-zone-label';
      labelEl.textContent = String(zone.label ?? zoneId);

      const metaEl = doc.createElement('span');
      metaEl.className = 'parity-sgl-zone-meta';
      metaEl.textContent = `Entry ${formatVec3(zone.entryPoint)} · Hazard: ${String(zone.hazardLevel ?? 'unknown')} · Nebulas: ${String(zone.nebulaCount ?? 0)}`;

      const selectBtn = doc.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'parity-sgl-zone-select-btn';
      selectBtn.textContent = isSelected ? 'Selected' : 'Select';
      setDataAttr(selectBtn, 'role', 'data-role', 'select-zone');
      setDataAttr(selectBtn, 'zoneId', 'data-zone-id', zoneId);
      listen(selectBtn, 'click', () => {
        if (destroyed || typeof runtime.selectLaunchZone !== 'function') return;
        runtime.selectLaunchZone(zoneId);
      }, dynamicListeners);

      card.appendChild(labelEl);
      card.appendChild(metaEl);
      card.appendChild(selectBtn);
      list.appendChild(card);
    }

    zonesPanel.appendChild(list);
  }

  function renderTelemetry(snapshot) {
    clearChildren(telemetryPanel);
    const t = snapshot?.telemetry ?? {};

    makeInfoRow(telemetryPanel, 'Position', formatVec3(t.position), 'tel-position');
    makeInfoRow(telemetryPanel, 'Velocity', formatVec3(t.velocity), 'tel-velocity');
    makeInfoRow(telemetryPanel, 'Forward', formatVec3(t.forward), 'tel-forward');
    makeInfoRow(telemetryPanel, 'Orientation', formatQuat(t.orientation), 'tel-orientation');
    makeInfoRow(
      telemetryPanel,
      'Turn Rates',
      `yaw:${fmtNum(t.yawRate, 3)} pitch:${fmtNum(t.pitchRate, 3)} roll:${fmtNum(t.rollRate, 3)}`,
      'tel-turn-rates',
    );
    makeInfoRow(
      telemetryPanel,
      'Collisions',
      `${String(t.collisionCount ?? 0)} (last strength ${fmtNum(t.lastCollisionStrength, 2)})`,
      'tel-collisions',
    );
    makeInfoRow(
      telemetryPanel,
      'Interpolation',
      `${String(t.interpolationMode ?? 'idle')} (extrap ${fmtNum(t.extrapolatedTime, 3)}s)`,
      'tel-interpolation',
    );
    makeInfoRow(
      telemetryPanel,
      'Active Missiles / Lightning',
      `${String(t.activeMissileCount ?? 0)} / ${String(t.lightningEventCount ?? 0)}`,
      'tel-hazards',
    );

    const target = snapshot?.hyperspaceTarget;
    makeInfoRow(
      telemetryPanel,
      'Hyperspace Target',
      target ? `${String(target.sceneName)} @ ${formatVec3(target.position)}` : 'None',
      'tel-hyperspace',
    );

    const neb = t.lastNebulaIntersection;
    makeInfoRow(
      telemetryPanel,
      'Nebula Intersection',
      neb ? `${String(neb.nebulaId)} (t=${fmtNum(neb.tEnter, 2)}..${fmtNum(neb.tExit, 2)})` : 'Clear',
      'tel-nebula',
    );

    const lead = t.lastLeadIntercept;
    makeInfoRow(
      telemetryPanel,
      'Lead Intercept',
      lead && lead.ok
        ? `${formatVec3(lead.point)} in ${fmtNum(lead.time, 2)}s (${fmtNum(lead.distance, 1)}m) ${lead.nebulaClear ? 'clear' : 'blocked'}`
        : 'None',
      'tel-lead',
    );

    const events = Array.isArray(snapshot?.events) ? snapshot.events : [];
    const logHeading = doc.createElement('h3');
    logHeading.className = 'parity-sgl-log-heading';
    logHeading.textContent = 'Recent Events';
    telemetryPanel.appendChild(logHeading);

    const logList = doc.createElement('ul');
    logList.className = 'parity-sgl-log';
    const recent = events.slice(-8);
    for (let i = 0; i < recent.length; i += 1) {
      const ev = recent[i];
      if (!ev || typeof ev !== 'object') continue;
      const item = doc.createElement('li');
      item.className = 'parity-sgl-log-item';
      const codePart = ev.code !== null && ev.code !== undefined ? `[CM ${String(ev.code)}] ` : '';
      item.textContent = `${codePart}${String(ev.kind ?? 'event')}: ${String(ev.detail ?? '')}`;
      logList.appendChild(item);
    }
    telemetryPanel.appendChild(logList);
  }

  function update(snapshot) {
    if (destroyed) return;
    clearDynamicListeners();
    lastSnapshot = snapshot && typeof snapshot === 'object' ? snapshot : null;

    stateBadge.textContent = String(lastSnapshot?.launchState ?? 'idle');
    lockBadge.textContent = lastSnapshot?.inputLocked ? 'Locked' : 'Unlocked';
    readyBadge.textContent = `${String(lastSnapshot?.readyCount ?? 0)}/${String(lastSnapshot?.activeCrewCount ?? 0)} Ready`;
    launchBtn.disabled = !lastSnapshot?.canLaunch;

    if (lastLaunchStatus && !launchFeedback.textContent) {
      launchFeedback.textContent = lastLaunchStatus;
    }

    renderCrew(lastSnapshot);
    renderZones(lastSnapshot);
    renderTelemetry(lastSnapshot);
    applyTabState();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      try {
        unsubscribe();
      } catch {
        // Ignore errors from external unsubscribe hooks during teardown.
      }
      unsubscribe = null;
    }
    clearDynamicListeners();
    for (let i = 0; i < persistentListeners.length; i += 1) {
      const entry = persistentListeners[i];
      if (typeof entry.target?.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    persistentListeners.length = 0;
    clearChildren(el);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);
  applyTabState();

  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
