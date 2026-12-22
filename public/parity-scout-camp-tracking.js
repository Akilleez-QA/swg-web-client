// Pure-DOM Scout/Ranger Camp Deployment, Modules & Area Tracking tabbed UI panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero node:* imports,
// zero Buffer usage, zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'status', label: 'Camp Status' }),
  Object.freeze({ id: 'modules', label: 'Modules & Visitors' }),
  Object.freeze({ id: 'tracking', label: 'Area Tracking' }),
]);

const KIT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'basic', label: 'Basic Camp' }),
  Object.freeze({ value: 'multiperson', label: 'Multiperson Camp' }),
  Object.freeze({ value: 'high-tech', label: 'High-Tech Field Camp' }),
  Object.freeze({ value: 'field-base', label: 'Ranger Field Base' }),
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (el.dataset) el.dataset[key] = value;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, value);
}

function fmtNum(v, digits = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '0';
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m ${secs}s`;
  }
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatCoords(pos) {
  if (!pos || typeof pos !== 'object') return 'Not deployed';
  const planet = pos.planet ? `${pos.planet} ` : '';
  return `${planet}(${fmtNum(pos.x)}, ${fmtNum(pos.y)}, ${fmtNum(pos.z)})`;
}

export function mountScoutCampTrackingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountScoutCampTrackingPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountScoutCampTrackingPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountScoutCampTrackingPanel requires a runtime instance');
  }

  const listeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'status';
  let lastSnapshot = null;

  function listen(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  const el = doc.createElement('div');
  el.className = 'parity-scout-camp-tracking-panel';
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'scout-camp-tracking');

  // Header
  const header = doc.createElement('div');
  header.className = 'parity-sc-header';
  const title = doc.createElement('h2');
  title.className = 'parity-sc-title';
  title.textContent = 'Scout / Ranger Camp & Tracking';

  const summaryBadge = doc.createElement('span');
  summaryBadge.className = 'parity-sc-summary';
  setDataAttr(summaryBadge, 'role', 'data-role', 'summary-badge');
  summaryBadge.textContent = 'No camp | 0 visitors | 0 XP';

  header.appendChild(title);
  header.appendChild(summaryBadge);
  el.appendChild(header);

  // Status feedback bar
  const statusMsg = doc.createElement('div');
  statusMsg.className = 'parity-sc-status-message';
  setDataAttr(statusMsg, 'role', 'data-role', 'status-message');
  statusMsg.textContent = 'Ready to deploy camp or scan surrounding area.';
  el.appendChild(statusMsg);

  // Primary Controls (Deploy / Disband / Scan)
  const controls = doc.createElement('div');
  controls.className = 'parity-sc-controls';

  const kitSelect = doc.createElement('select');
  kitSelect.className = 'parity-sc-kit-select';
  setDataAttr(kitSelect, 'role', 'data-role', 'kit-select');
  for (const opt of KIT_OPTIONS) {
    const optionEl = doc.createElement('option');
    optionEl.value = opt.value;
    optionEl.textContent = opt.label;
    kitSelect.appendChild(optionEl);
  }

  const deployBtn = doc.createElement('button');
  deployBtn.type = 'button';
  deployBtn.className = 'parity-sc-btn parity-sc-btn-deploy';
  setDataAttr(deployBtn, 'role', 'data-role', 'deploy-camp');
  deployBtn.textContent = 'Deploy Camp';

  const disbandBtn = doc.createElement('button');
  disbandBtn.type = 'button';
  disbandBtn.className = 'parity-sc-btn parity-sc-btn-disband';
  setDataAttr(disbandBtn, 'role', 'data-role', 'disband-camp');
  disbandBtn.textContent = 'Disband Camp';

  const scanBtn = doc.createElement('button');
  scanBtn.type = 'button';
  scanBtn.className = 'parity-sc-btn parity-sc-btn-scan';
  setDataAttr(scanBtn, 'role', 'data-role', 'scan-area');
  scanBtn.textContent = 'Scan Area';

  controls.appendChild(kitSelect);
  controls.appendChild(deployBtn);
  controls.appendChild(disbandBtn);
  controls.appendChild(scanBtn);
  el.appendChild(controls);

  // Tab bar
  const tabBar = doc.createElement('div');
  tabBar.className = 'parity-sc-tabs';
  if (typeof tabBar.setAttribute === 'function') {
    tabBar.setAttribute('role', 'tablist');
  }
  const tabButtons = new Map();
  const tabPanels = new Map();

  function setActiveTab(tabId) {
    activeTab = tabId;
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
      if (btn.classList && typeof btn.classList.toggle === 'function') {
        btn.classList.toggle('is-active', selected);
      }
    }
    for (const [id, panelNode] of tabPanels.entries()) {
      panelNode.hidden = id !== activeTab;
    }
  }

  for (const def of TAB_DEFS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'parity-sc-tab-btn';
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('role', 'tab');
    }
    btn.textContent = def.label;
    listen(btn, 'click', () => setActiveTab(def.id));
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Tab 1: Camp Status
  const statusPanel = doc.createElement('div');
  statusPanel.className = 'parity-sc-tab-panel';
  setDataAttr(statusPanel, 'tabPanel', 'data-tab-panel', 'status');
  tabPanels.set('status', statusPanel);

  const campCard = doc.createElement('div');
  campCard.className = 'parity-sc-camp-card';
  setDataAttr(campCard, 'role', 'data-role', 'camp-card');

  const campTitle = doc.createElement('div');
  campTitle.className = 'parity-sc-camp-title';
  setDataAttr(campTitle, 'role', 'data-role', 'camp-title');

  const campCoords = doc.createElement('div');
  campCoords.className = 'parity-sc-camp-coords';
  setDataAttr(campCoords, 'role', 'data-role', 'camp-coords');

  const campTimerLabel = doc.createElement('div');
  campTimerLabel.className = 'parity-sc-camp-timer';
  setDataAttr(campTimerLabel, 'role', 'data-role', 'camp-timer');

  const progressTrack = doc.createElement('div');
  progressTrack.className = 'parity-sc-progress-track';
  if (typeof progressTrack.setAttribute === 'function') {
    progressTrack.setAttribute('role', 'progressbar');
    progressTrack.setAttribute('aria-valuemin', '0');
    progressTrack.setAttribute('aria-valuemax', '100');
    progressTrack.setAttribute('aria-valuenow', '0');
  }
  const progressFill = doc.createElement('div');
  progressFill.className = 'parity-sc-progress-fill';
  if (progressFill.style) progressFill.style.width = '0%';
  progressTrack.appendChild(progressFill);

  const campMasking = doc.createElement('div');
  campMasking.className = 'parity-sc-camp-masking';
  setDataAttr(campMasking, 'role', 'data-role', 'camp-masking');

  const campXp = doc.createElement('div');
  campXp.className = 'parity-sc-camp-xp';
  setDataAttr(campXp, 'role', 'data-role', 'camp-xp');

  const lastSummaryEl = doc.createElement('div');
  lastSummaryEl.className = 'parity-sc-last-summary';
  setDataAttr(lastSummaryEl, 'role', 'data-role', 'last-summary');

  campCard.appendChild(campTitle);
  campCard.appendChild(campCoords);
  campCard.appendChild(campTimerLabel);
  campCard.appendChild(progressTrack);
  campCard.appendChild(campMasking);
  campCard.appendChild(campXp);
  campCard.appendChild(lastSummaryEl);
  statusPanel.appendChild(campCard);
  el.appendChild(statusPanel);

  // Tab 2: Modules & Visitors
  const modulesPanel = doc.createElement('div');
  modulesPanel.className = 'parity-sc-tab-panel';
  setDataAttr(modulesPanel, 'tabPanel', 'data-tab-panel', 'modules');
  tabPanels.set('modules', modulesPanel);

  const modulesList = doc.createElement('div');
  modulesList.className = 'parity-sc-modules-list';
  setDataAttr(modulesList, 'role', 'data-role', 'modules-list');

  const bonusesSummary = doc.createElement('div');
  bonusesSummary.className = 'parity-sc-bonuses-summary';
  setDataAttr(bonusesSummary, 'role', 'data-role', 'bonuses-summary');

  const visitorControls = doc.createElement('div');
  visitorControls.className = 'parity-sc-visitor-controls';

  const visitorInput = doc.createElement('input');
  visitorInput.type = 'text';
  visitorInput.className = 'parity-sc-visitor-input';
  visitorInput.placeholder = 'Visitor ID (e.g. scout-42)';
  setDataAttr(visitorInput, 'role', 'data-role', 'visitor-input');

  const addVisitorBtn = doc.createElement('button');
  addVisitorBtn.type = 'button';
  addVisitorBtn.className = 'parity-sc-btn parity-sc-btn-add-visitor';
  setDataAttr(addVisitorBtn, 'role', 'data-role', 'add-visitor');
  addVisitorBtn.textContent = 'Add Visitor';

  visitorControls.appendChild(visitorInput);
  visitorControls.appendChild(addVisitorBtn);

  const visitorsList = doc.createElement('div');
  visitorsList.className = 'parity-sc-visitors-list';
  setDataAttr(visitorsList, 'role', 'data-role', 'visitors-list');

  modulesPanel.appendChild(modulesList);
  modulesPanel.appendChild(bonusesSummary);
  modulesPanel.appendChild(visitorControls);
  modulesPanel.appendChild(visitorsList);
  el.appendChild(modulesPanel);

  // Tab 3: Area Tracking
  const trackingPanel = doc.createElement('div');
  trackingPanel.className = 'parity-sc-tab-panel';
  setDataAttr(trackingPanel, 'tabPanel', 'data-tab-panel', 'tracking');
  tabPanels.set('tracking', trackingPanel);

  const trackingHeader = doc.createElement('div');
  trackingHeader.className = 'parity-sc-tracking-header';

  const skillLabel = doc.createElement('label');
  skillLabel.className = 'parity-sc-skill-label';
  skillLabel.textContent = 'Tracking Skill: ';

  const skillInput = doc.createElement('input');
  skillInput.type = 'number';
  skillInput.className = 'parity-sc-skill-input';
  skillInput.min = '0';
  skillInput.max = '100';
  skillInput.value = '50';
  setDataAttr(skillInput, 'role', 'data-role', 'skill-input');

  const trackingMeta = doc.createElement('div');
  trackingMeta.className = 'parity-sc-tracking-meta';
  setDataAttr(trackingMeta, 'role', 'data-role', 'tracking-meta');

  trackingHeader.appendChild(skillLabel);
  trackingHeader.appendChild(skillInput);
  trackingHeader.appendChild(trackingMeta);

  const contactsList = doc.createElement('div');
  contactsList.className = 'parity-sc-contacts-list';
  setDataAttr(contactsList, 'role', 'data-role', 'contacts-list');

  const historySummary = doc.createElement('div');
  historySummary.className = 'parity-sc-history-summary';
  setDataAttr(historySummary, 'role', 'data-role', 'history-summary');

  trackingPanel.appendChild(trackingHeader);
  trackingPanel.appendChild(contactsList);
  trackingPanel.appendChild(historySummary);
  el.appendChild(trackingPanel);

  function defaultPosition() {
    if (options.defaultPosition && typeof options.defaultPosition === 'object') {
      return options.defaultPosition;
    }
    return { planet: 'tatooine', x: 0, y: 0, z: 0 };
  }

  // Control event handlers
  listen(deployBtn, 'click', () => {
    if (destroyed || typeof runtime.deployCamp !== 'function') return;
    const kit = kitSelect.value || 'basic';
    const res = runtime.deployCamp(kit, defaultPosition());
    if (res?.ok) {
      statusMsg.textContent = `Deployed ${kit} camp (${res.campId}).`;
    } else {
      statusMsg.textContent = `Deploy failed: ${String(res?.reason ?? 'error')}`;
    }
  });

  listen(disbandBtn, 'click', () => {
    if (destroyed || typeof runtime.disbandCamp !== 'function') return;
    const res = runtime.disbandCamp();
    if (res?.ok) {
      statusMsg.textContent = `Disbanded camp (${res.summary?.totalXp ?? 0} XP awarded).`;
    } else {
      statusMsg.textContent = `Disband failed: ${String(res?.reason ?? 'error')}`;
    }
  });

  listen(scanBtn, 'click', () => {
    if (destroyed || typeof runtime.scanArea !== 'function') return;
    const rawSkill = Number(skillInput.value);
    const skillLevel = Number.isFinite(rawSkill) ? rawSkill : 50;
    const pos = lastSnapshot?.camp?.position ?? defaultPosition();
    const res = runtime.scanArea(pos, skillLevel);
    if (res?.ok) {
      statusMsg.textContent = `Scan complete: ${res.scan.contactCount} wildlife contact(s) within ${res.scan.range}m.`;
    } else {
      statusMsg.textContent = `Scan failed: ${String(res?.reason ?? 'error')}`;
    }
  });

  listen(addVisitorBtn, 'click', () => {
    if (destroyed || typeof runtime.addVisitor !== 'function') return;
    const id = String(visitorInput.value ?? '').trim();
    const res = runtime.addVisitor(id);
    if (res?.ok) {
      visitorInput.value = '';
      statusMsg.textContent = res.duplicate
        ? `Visitor ${id} already logged.`
        : `Visitor ${id} joined camp (${res.totalXp} XP).`;
    } else {
      statusMsg.textContent = `Add visitor failed: ${String(res?.reason ?? 'error')}`;
    }
  });

  function renderModules(snap) {
    clearChildren(modulesList);
    const modules = Array.isArray(snap?.modules) ? snap.modules : [];
    for (const mod of modules) {
      const row = doc.createElement('div');
      row.className = 'parity-sc-module-row';
      setDataAttr(row, 'module', 'data-module', mod.key);

      const label = doc.createElement('span');
      label.className = 'parity-sc-module-label';
      label.textContent = `${mod.label} (+${fmtNum(mod.xpBonus)} XP)`;

      const toggleBtn = doc.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'parity-sc-btn parity-sc-btn-module';
      setDataAttr(toggleBtn, 'role', 'data-role', 'toggle-module');
      setDataAttr(toggleBtn, 'module', 'data-module', mod.key);
      toggleBtn.disabled = !mod.supported || !snap?.camp || snap.camp.status !== 'active';
      toggleBtn.textContent = !mod.supported ? 'Unsupported' : mod.active ? 'Disable' : 'Enable';

      listen(toggleBtn, 'click', () => {
        if (destroyed || typeof runtime.toggleModule !== 'function') return;
        const res = runtime.toggleModule(mod.key, !mod.active);
        if (res?.ok) {
          statusMsg.textContent = `${mod.label} ${res.active ? 'enabled' : 'disabled'}.`;
        } else {
          statusMsg.textContent = `Module toggle failed: ${String(res?.reason ?? 'error')}`;
        }
      });

      row.appendChild(label);
      row.appendChild(toggleBtn);
      modulesList.appendChild(row);
    }

    const b = snap?.bonuses ?? {};
    bonusesSummary.textContent = `Bonuses: Wound +${fmtNum(b.woundHealBonus)} | Mind +${fmtNum(b.mindHealBonus)} | Craft +${fmtNum(b.craftingQualityBonus)} | Clone: ${b.bindAllowed ? 'Yes' : 'No'} | Shuttle -${fmtNum(b.travelCooldownReductionPct)}%`;
  }

  function renderVisitors(snap) {
    clearChildren(visitorsList);
    const visitors = Array.isArray(snap?.visitors) ? snap.visitors : [];
    if (visitors.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'parity-sc-empty';
      empty.textContent = 'No active visitors in camp.';
      visitorsList.appendChild(empty);
      return;
    }
    for (const v of visitors) {
      const row = doc.createElement('div');
      row.className = 'parity-sc-visitor-row';

      const idEl = doc.createElement('span');
      idEl.className = 'parity-sc-visitor-id';
      idEl.textContent = String(v.id ?? '');

      const xpEl = doc.createElement('span');
      xpEl.className = 'parity-sc-visitor-xp';
      xpEl.textContent = `+${fmtNum(v.xpContribution)} XP`;

      const removeBtn = doc.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'parity-sc-btn parity-sc-btn-remove-visitor';
      setDataAttr(removeBtn, 'role', 'data-role', 'remove-visitor');
      setDataAttr(removeBtn, 'visitorId', 'data-visitor-id', String(v.id ?? ''));
      removeBtn.textContent = 'Remove';

      listen(removeBtn, 'click', () => {
        if (destroyed || typeof runtime.removeVisitor !== 'function') return;
        const res = runtime.removeVisitor(v.id);
        if (res?.ok) {
          statusMsg.textContent = `Visitor ${v.id} left camp.`;
        } else {
          statusMsg.textContent = `Remove failed: ${String(res?.reason ?? 'error')}`;
        }
      });

      row.appendChild(idEl);
      row.appendChild(xpEl);
      row.appendChild(removeBtn);
      visitorsList.appendChild(row);
    }
  }

  function renderTracking(snap) {
    const scan = snap?.lastScan ?? null;
    const masking = snap?.masking ?? {};
    if (!scan) {
      trackingMeta.textContent = `Masking: ${String(masking.label ?? 'Unmasked')} (${fmtNum(masking.scentMaskPct)}%) | No scans yet.`;
    } else {
      trackingMeta.textContent = `Range: ${fmtNum(scan.range)}m | Masking: ${String(scan.masking?.label ?? 'Unmasked')} (${fmtNum(scan.masking?.scentMaskPct)}%) | Contacts: ${fmtNum(scan.contactCount)}`;
    }

    clearChildren(contactsList);
    const contacts = Array.isArray(scan?.contacts) ? scan.contacts : [];
    if (contacts.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'parity-sc-empty';
      empty.textContent = scan ? 'No wildlife detected within range.' : 'Press Scan Area to detect nearby wildlife.';
      contactsList.appendChild(empty);
    } else {
      for (const c of contacts) {
        const row = doc.createElement('div');
        row.className = 'parity-sc-contact-row';

        const nameEl = doc.createElement('span');
        nameEl.className = 'parity-sc-contact-name';
        nameEl.textContent = String(c.name ?? '');

        const metaEl = doc.createElement('span');
        metaEl.className = 'parity-sc-contact-meta';
        metaEl.textContent = `${fmtNum(c.distance2d, 1)}m ${String(c.cardinal ?? '')} (${fmtNum(c.bearingDeg, 0)}deg) | ${String(c.threat ?? 'low')} | ${String(c.harvestable ?? '')} | ${c.maskedFromTarget ? 'Masked' : 'Alert'}`;

        row.appendChild(nameEl);
        row.appendChild(metaEl);
        contactsList.appendChild(row);
      }
    }

    const histCount = Array.isArray(snap?.scanHistory) ? snap.scanHistory.length : 0;
    historySummary.textContent = `Scan history: ${fmtNum(histCount)} record(s)`;
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    const camp = snapshot.camp ?? null;
    const counts = snapshot.counts ?? {};
    const masking = snapshot.masking ?? {};

    summaryBadge.textContent = `${camp ? camp.label : 'No camp'} | ${fmtNum(counts.activeVisitors)} visitors | ${fmtNum(counts.totalXpEarned)} XP`;

    const hasActiveCamp = Boolean(camp && camp.status === 'active');
    deployBtn.disabled = hasActiveCamp;
    disbandBtn.disabled = !hasActiveCamp;
    addVisitorBtn.disabled = !hasActiveCamp;

    if (camp) {
      campTitle.textContent = `${camp.label} [${camp.status.toUpperCase()}] (${camp.id})`;
      campCoords.textContent = `${formatCoords(camp.position)} | Radius ${fmtNum(camp.radius)}m`;
      campTimerLabel.textContent = `Time remaining: ${formatDuration(camp.remainingMs)} (${fmtNum(camp.remainingPct, 1)}%)`;
      if (progressFill.style) progressFill.style.width = `${fmtNum(camp.remainingPct, 1)}%`;
      if (typeof progressTrack.setAttribute === 'function') {
        progressTrack.setAttribute('aria-valuenow', String(Math.round(camp.remainingPct ?? 0)));
      }
      campMasking.textContent = `Masking: ${String(masking.label ?? 'Unmasked')} (Scent ${fmtNum(masking.scentMaskPct)}% | Conceal ${fmtNum(masking.concealmentPct)}%)`;
      campXp.textContent = `Camp XP: ${fmtNum(camp.totalXp)} (${fmtNum(camp.visitorCount)}/${fmtNum(camp.maxVisitors)} active, ${fmtNum(camp.lifetimeVisitors)} lifetime)`;
    } else {
      campTitle.textContent = 'No Active Camp Deployed';
      campCoords.textContent = 'Select a camp kit and click Deploy Camp.';
      campTimerLabel.textContent = 'Time remaining: 0s';
      if (progressFill.style) progressFill.style.width = '0%';
      if (typeof progressTrack.setAttribute === 'function') {
        progressTrack.setAttribute('aria-valuenow', '0');
      }
      campMasking.textContent = `Masking: ${String(masking.label ?? 'Unmasked')} (Scent ${fmtNum(masking.scentMaskPct)}%)`;
      campXp.textContent = `Lifetime XP: ${fmtNum(counts.totalXpEarned)}`;
    }

    if (snapshot.lastCampSummary) {
      const ls = snapshot.lastCampSummary;
      lastSummaryEl.textContent = `Last camp: ${ls.label} (${ls.reason}) — ${fmtNum(ls.lifetimeVisitors)} visitor(s), ${fmtNum(ls.totalXp)} XP`;
    } else {
      lastSummaryEl.textContent = '';
    }

    renderModules(snapshot);
    renderVisitors(snapshot);
    renderTracking(snapshot);
  }

  setActiveTab(activeTab);

  let unsub = null;
  if (typeof runtime.subscribe === 'function') {
    unsub = runtime.subscribe((snap) => update(snap));
  }
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  container.appendChild(el);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsub === 'function') {
      unsub();
      unsub = null;
    }
    for (const { target, event, handler } of listeners) {
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
