// Pure-DOM JTL POB Multi-Crew Turret Stations, Firing Arcs & Reload Queue panel.
// Strictly uses createElement / textContent / setAttribute / addEventListener.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'stations', label: 'Turret Stations' }),
  Object.freeze({ id: 'coverage', label: 'Arc Coverage' }),
  Object.freeze({ id: 'log', label: 'Reload & Fire Log' }),
]);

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
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (node && node.dataset) node.dataset[key] = String(value);
  if (node && typeof node.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attr, String(value));
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function fmtNum(val, decimals = 0) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '0';
  return decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
}

function fmtSec(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'READY';
  return `${(ms / 1000).toFixed(1)}s`;
}

function fmtArc(station) {
  const azText = station.halfAzimuthDeg >= 180
    ? '360°'
    : `${station.arcCenterAzimuthDeg}° ±${station.halfAzimuthDeg}°`;
  return `Az ${azText} · El ${station.minElevationDeg}°..${station.maxElevationDeg}°`;
}

export function mountSpaceGunnerTurretsPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceGunnerTurretsPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'stations';
  let lastSnapshot = null;
  let destroyed = false;
  let unsubscribe = null;

  const staticListeners = [];
  const dynamicListeners = [];

  function on(target, eventName, handler, bucket = staticListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i];
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.eventName, entry.handler);
      }
    }
    bucket.length = 0;
  }

  function setFeedback(text, okFlag = true) {
    feedbackEl.textContent = String(text ?? '');
    setData(feedbackEl, 'ok', okFlag ? 'true' : 'false');
  }

  function refreshFromRuntime() {
    if (destroyed) return;
    if (typeof runtime?.getSnapshot === 'function') {
      update(runtime.getSnapshot());
    }
  }

  // --- Root element ---
  const el = makeEl(doc, 'section', 'parity-space-gunner-turrets-panel');
  setData(el, 'parityFeature', 'space-gunner-turrets');
  el.setAttribute('data-parity-panel', 'space-gunner-turrets');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-turrets-header');
  const titleEl = makeEl(doc, 'h2', 'parity-turrets-title', options.title ?? 'POB Turret Gunner Stations');
  const hullMetaEl = makeEl(doc, 'div', 'parity-turrets-meta', 'Hull: —');
  const capSummaryEl = makeEl(doc, 'div', 'parity-turrets-capacitor', 'Capacitor: 0 / 0');
  const ammoSummaryEl = makeEl(doc, 'div', 'parity-turrets-ammo', 'Ordnance: 0 loaded · 0 reserve');
  header.appendChild(titleEl);
  header.appendChild(hullMetaEl);
  header.appendChild(capSummaryEl);
  header.appendChild(ammoSummaryEl);
  el.appendChild(header);

  // --- Controls bar ---
  const controlsBar = makeEl(doc, 'div', 'parity-turrets-controls');

  const hullSelectLabel = makeEl(doc, 'label', 'parity-turrets-label', 'POB Hull');
  const hullSelect = makeEl(doc, 'select', 'parity-turrets-select');
  setData(hullSelect, 'control', 'hull-select');
  on(hullSelect, 'change', () => {
    if (destroyed || typeof runtime?.selectPobShip !== 'function') return;
    const res = runtime.selectPobShip(hullSelect.value);
    setFeedback(res?.ok ? `Selected ${res.hullName} (${res.stationCount} stations).` : (res?.error ?? 'Failed to select hull.'), Boolean(res?.ok));
    refreshFromRuntime();
  });
  hullSelectLabel.appendChild(hullSelect);
  controlsBar.appendChild(hullSelectLabel);

  const azInput = makeEl(doc, 'input', 'parity-turrets-input');
  azInput.type = 'number';
  azInput.value = '0';
  setData(azInput, 'control', 'target-azimuth');
  const elInput = makeEl(doc, 'input', 'parity-turrets-input');
  elInput.type = 'number';
  elInput.value = '10';
  setData(elInput, 'control', 'target-elevation');
  const distInput = makeEl(doc, 'input', 'parity-turrets-input');
  distInput.type = 'number';
  distInput.value = '400';
  setData(distInput, 'control', 'target-distance');

  const applyBearingBtn = makeEl(doc, 'button', 'parity-turrets-btn', 'Set Bearing');
  applyBearingBtn.type = 'button';
  setData(applyBearingBtn, 'control', 'apply-bearing');
  on(applyBearingBtn, 'click', () => {
    if (destroyed || typeof runtime?.setTargetBearing !== 'function') return;
    const az = Number(azInput.value);
    const elev = Number(elInput.value);
    const dist = Number(distInput.value);
    const res = runtime.setTargetBearing(az, elev, dist);
    if (res?.ok) {
      const warn = res.isBlindSpot ? ' (BLIND SPOT)' : res.isUnmannedGap ? ' (UNMANNED GAP)' : '';
      setFeedback(`Target set to ${fmtNum(res.target.azimuthDeg, 1)}° / ${fmtNum(res.target.elevationDeg, 1)}° at ${fmtNum(res.target.distanceM)}m${warn}.`, !res.isBlindSpot);
    } else {
      setFeedback(res?.error ?? 'Invalid bearing.', false);
    }
    refreshFromRuntime();
  });

  const tickBtn = makeEl(doc, 'button', 'parity-turrets-btn', 'Advance +1s');
  tickBtn.type = 'button';
  setData(tickBtn, 'control', 'tick-advance');
  on(tickBtn, 'click', () => {
    if (destroyed || typeof runtime?.tick !== 'function') return;
    const cur = lastSnapshot?.nowMs ?? 0;
    const res = runtime.tick(cur + 1000);
    setFeedback(res?.ok ? `Clock advanced to ${fmtNum(res.nowMs)} ms (${res.completedReloads?.length ?? 0} reload(s) finished).` : (res?.error ?? 'Tick failed.'), Boolean(res?.ok));
    refreshFromRuntime();
  });

  const gunnerNameInput = makeEl(doc, 'input', 'parity-turrets-input');
  gunnerNameInput.type = 'text';
  gunnerNameInput.value = 'Gunner_1';
  setData(gunnerNameInput, 'control', 'gunner-name');

  const bearingWrap = makeEl(doc, 'div', 'parity-turrets-bearing-wrap');
  bearingWrap.appendChild(makeEl(doc, 'span', 'parity-turrets-label', 'Az°'));
  bearingWrap.appendChild(azInput);
  bearingWrap.appendChild(makeEl(doc, 'span', 'parity-turrets-label', 'El°'));
  bearingWrap.appendChild(elInput);
  bearingWrap.appendChild(makeEl(doc, 'span', 'parity-turrets-label', 'Dist'));
  bearingWrap.appendChild(distInput);
  bearingWrap.appendChild(applyBearingBtn);
  bearingWrap.appendChild(tickBtn);
  controlsBar.appendChild(bearingWrap);

  const gunnerWrap = makeEl(doc, 'div', 'parity-turrets-gunner-wrap');
  gunnerWrap.appendChild(makeEl(doc, 'span', 'parity-turrets-label', 'Gunner'));
  gunnerWrap.appendChild(gunnerNameInput);
  controlsBar.appendChild(gunnerWrap);

  el.appendChild(controlsBar);

  // --- Feedback banner ---
  const feedbackEl = makeEl(doc, 'div', 'parity-turrets-feedback', 'Ready');
  feedbackEl.setAttribute('role', 'status');
  setData(feedbackEl, 'ok', 'true');
  el.appendChild(feedbackEl);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'parity-turrets-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function syncTabVisibility() {
    for (const def of TAB_DEFS) {
      const isActive = def.id === activeTab;
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      if (btn) btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      if (panel) {
        panel.hidden = !isActive;
        setData(panel, 'active', isActive ? 'true' : 'false');
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-turrets-tab', def.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'tab', def.id);
    on(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      syncTabVisibility();
    });
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Turret Stations ---
  const stationsPanel = makeEl(doc, 'div', 'parity-turrets-tabpanel');
  stationsPanel.setAttribute('role', 'tabpanel');
  setData(stationsPanel, 'tabpanel', 'stations');
  const stationsListEl = makeEl(doc, 'div', 'parity-turrets-station-list');
  stationsPanel.appendChild(stationsListEl);
  el.appendChild(stationsPanel);
  tabPanels.set('stations', stationsPanel);

  // --- Tab 2: Arc Coverage ---
  const coveragePanel = makeEl(doc, 'div', 'parity-turrets-tabpanel');
  coveragePanel.setAttribute('role', 'tabpanel');
  setData(coveragePanel, 'tabpanel', 'coverage');
  const coverageSummaryEl = makeEl(doc, 'div', 'parity-turrets-coverage-summary', 'Coverage: 0%');
  const blindSpotBannerEl = makeEl(doc, 'div', 'parity-turrets-blindspot', 'No blind spot on current bearing.');
  const sectorListEl = makeEl(doc, 'div', 'parity-turrets-sector-list');
  coveragePanel.appendChild(coverageSummaryEl);
  coveragePanel.appendChild(blindSpotBannerEl);
  coveragePanel.appendChild(sectorListEl);
  el.appendChild(coveragePanel);
  tabPanels.set('coverage', coveragePanel);

  // --- Tab 3: Reload & Fire Log ---
  const logPanel = makeEl(doc, 'div', 'parity-turrets-tabpanel');
  logPanel.setAttribute('role', 'tabpanel');
  setData(logPanel, 'tabpanel', 'log');
  const reloadQueueHeading = makeEl(doc, 'h3', 'parity-turrets-subtitle', 'Reload Queue');
  const reloadQueueEl = makeEl(doc, 'div', 'parity-turrets-reload-queue');
  const fireLogHeading = makeEl(doc, 'h3', 'parity-turrets-subtitle', 'Fire & Event Log');
  const fireLogEl = makeEl(doc, 'div', 'parity-turrets-fire-log');
  logPanel.appendChild(reloadQueueHeading);
  logPanel.appendChild(reloadQueueEl);
  logPanel.appendChild(fireLogHeading);
  logPanel.appendChild(fireLogEl);
  el.appendChild(logPanel);
  tabPanels.set('log', logPanel);

  function renderHullOptions(snapshot) {
    const hulls = Array.isArray(snapshot.availableHulls) ? snapshot.availableHulls.filter(isRecord) : [];
    const existingCount = hullSelect.children ? hullSelect.children.length : 0;
    if (existingCount !== hulls.length) {
      clearNode(hullSelect);
      for (let i = 0; i < hulls.length; i += 1) {
        const h = hulls[i];
        const opt = makeEl(doc, 'option', '', `${h.name} (${h.stationCount})`);
        opt.value = h.id;
        hullSelect.appendChild(opt);
      }
    }
    if (isRecord(snapshot.hull) && snapshot.hull.id) hullSelect.value = snapshot.hull.id;
  }

  function renderStations(snapshot) {
    clearNode(stationsListEl);
    const list = Array.isArray(snapshot.stations) ? snapshot.stations.filter(isRecord) : [];
    if (list.length === 0) {
      stationsListEl.appendChild(makeEl(doc, 'div', 'parity-turrets-empty', 'No turret stations mounted.'));
      return;
    }

    for (let i = 0; i < list.length; i += 1) {
      const st = list[i];
      const card = makeEl(doc, 'article', 'parity-turrets-station-card');
      setData(card, 'stationId', st.id);
      setData(card, 'inArc', st.inArc ? 'true' : 'false');

      const title = makeEl(doc, 'div', 'parity-turrets-station-title', `${st.label} — ${st.weaponName}`);
      const arcText = makeEl(doc, 'div', 'parity-turrets-station-arc', `${fmtArc(st)} · ${st.inArc ? 'IN ARC' : 'OUT OF ARC'}`);
      const gunnerText = isRecord(st.gunner)
        ? `Gunner: ${st.gunner.name} (${Math.round((Number.isFinite(st.gunner.skill) ? st.gunner.skill : 0) * 100)}%)`
        : 'Gunner: VACANT';
      const statusText = makeEl(
        doc,
        'div',
        'parity-turrets-station-status',
        `${gunnerText} · Ammo ${st.ammoCurrent}/${st.ammoMax} (Res ${st.reserveAmmo}) · Hit Est ${fmtNum(st.estimatedHitRatePct, 1)}% · ${st.reloading ? `Reload (${st.reloadStatus}: ${fmtSec(st.reloadRemainingMs)})` : `Refire ${fmtSec(st.refireRemainingMs)}`}`,
      );

      const btnRow = makeEl(doc, 'div', 'parity-turrets-station-actions');

      const assignBtn = makeEl(doc, 'button', 'parity-turrets-btn', 'Assign Gunner');
      assignBtn.type = 'button';
      setData(assignBtn, 'action', 'assign');
      setData(assignBtn, 'stationId', st.id);
      on(assignBtn, 'click', () => {
        if (destroyed || typeof runtime?.assignGunner !== 'function') return;
        const name = gunnerNameInput.value || 'Gunner_1';
        const res = runtime.assignGunner(st.id, { gunnerName: name, skill: 0.8 });
        setFeedback(res?.ok ? `Assigned ${res.gunner.name} to ${st.label}.` : (res?.error ?? 'Assign failed.'), Boolean(res?.ok));
        refreshFromRuntime();
      }, dynamicListeners);

      const vacateBtn = makeEl(doc, 'button', 'parity-turrets-btn', 'Vacate');
      vacateBtn.type = 'button';
      setData(vacateBtn, 'action', 'vacate');
      setData(vacateBtn, 'stationId', st.id);
      vacateBtn.disabled = !st.manned;
      on(vacateBtn, 'click', () => {
        if (destroyed || typeof runtime?.vacateStation !== 'function') return;
        const res = runtime.vacateStation(st.id);
        setFeedback(res?.ok ? `Vacated ${st.label}.` : (res?.error ?? 'Vacate failed.'), Boolean(res?.ok));
        refreshFromRuntime();
      }, dynamicListeners);

      const fireBtn = makeEl(doc, 'button', 'parity-turrets-btn', 'Fire');
      fireBtn.type = 'button';
      setData(fireBtn, 'action', 'fire');
      setData(fireBtn, 'stationId', st.id);
      on(fireBtn, 'click', () => {
        if (destroyed || typeof runtime?.fireTurret !== 'function') return;
        const res = runtime.fireTurret(st.id);
        setFeedback(res?.ok ? `Fired ${st.label} (${fmtNum(res.estimatedHitRatePct, 1)}% est. hit).` : (res?.error ?? 'Fire rejected.'), Boolean(res?.ok));
        refreshFromRuntime();
      }, dynamicListeners);

      const reloadBtn = makeEl(doc, 'button', 'parity-turrets-btn', 'Reload');
      reloadBtn.type = 'button';
      setData(reloadBtn, 'action', 'reload');
      setData(reloadBtn, 'stationId', st.id);
      on(reloadBtn, 'click', () => {
        if (destroyed || typeof runtime?.startReload !== 'function') return;
        const res = runtime.startReload(st.id);
        setFeedback(res?.ok ? `Queued reload of ${res.job.amount} ordnance for ${st.label}.` : (res?.error ?? 'Reload rejected.'), Boolean(res?.ok));
        refreshFromRuntime();
      }, dynamicListeners);

      btnRow.appendChild(assignBtn);
      btnRow.appendChild(vacateBtn);
      btnRow.appendChild(fireBtn);
      btnRow.appendChild(reloadBtn);

      card.appendChild(title);
      card.appendChild(arcText);
      card.appendChild(statusText);
      card.appendChild(btnRow);
      stationsListEl.appendChild(card);
    }
  }

  function renderCoverage(snapshot) {
    const cov = isRecord(snapshot.arcCoverage) ? snapshot.arcCoverage : null;
    if (cov) {
      coverageSummaryEl.textContent = `Total Arc Coverage: ${fmtNum(cov.totalCoveragePct, 1)}% · Manned Coverage: ${fmtNum(cov.mannedCoveragePct, 1)}% · Blind-Spot Samples: ${cov.blindSpotSamples}/${cov.totalSamples}`;
    }

    const tgt = isRecord(snapshot.target) ? snapshot.target : null;
    if (tgt?.isBlindSpot) {
      blindSpotBannerEl.textContent = `BLIND SPOT: ${tgt.blindSpotReason ?? 'No turret covers current bearing.'}`;
      setData(blindSpotBannerEl, 'blindSpot', 'true');
    } else if (tgt?.isUnmannedGap) {
      blindSpotBannerEl.textContent = `UNMANNED GAP: ${tgt.blindSpotReason ?? 'Covering turret is unmanned.'}`;
      setData(blindSpotBannerEl, 'blindSpot', 'false');
    } else if (tgt) {
      const covering = Array.isArray(tgt.mannedCoveringStations) ? tgt.mannedCoveringStations : [];
      blindSpotBannerEl.textContent = `Target Covered by: ${covering.join(', ')}`;
      setData(blindSpotBannerEl, 'blindSpot', 'false');
    }

    clearNode(sectorListEl);
    const sectors = Array.isArray(cov?.sectors) ? cov.sectors.filter(isRecord) : [];
    for (let i = 0; i < sectors.length; i += 1) {
      const s = sectors[i];
      const coveringStations = Array.isArray(s.coveringStations) ? s.coveringStations : [];
      const mannedCoveringStations = Array.isArray(s.mannedCoveringStations) ? s.mannedCoveringStations : [];
      const stateLabel = s.isBlindSpot
        ? 'BLIND SPOT'
        : s.isUnmannedGap
          ? `UNMANNED (${coveringStations.join(', ')})`
          : `COVERED (${mannedCoveringStations.join(', ')})`;
      const row = makeEl(doc, 'div', 'parity-turrets-sector-row', `${s.label} [${s.azimuthDeg}°/${s.elevationDeg}°]: ${stateLabel}`);
      setData(row, 'sectorId', s.id);
      setData(row, 'blindSpot', s.isBlindSpot ? 'true' : 'false');
      sectorListEl.appendChild(row);
    }
  }

  function renderLogAndQueue(snapshot) {
    clearNode(reloadQueueEl);
    const queue = Array.isArray(snapshot.reloadQueue) ? snapshot.reloadQueue.filter(isRecord) : [];
    if (queue.length === 0) {
      reloadQueueEl.appendChild(makeEl(doc, 'div', 'parity-turrets-empty', 'Reload queue is empty.'));
    } else {
      for (let i = 0; i < queue.length; i += 1) {
        const job = queue[i];
        const row = makeEl(
          doc,
          'div',
          'parity-turrets-reload-row',
          `#${i + 1} ${job.stationLabel} · +${job.amount} ordnance · ${String(job.status ?? '').toUpperCase()} · ${fmtSec(job.remainingMs)}`,
        );
        setData(row, 'jobId', job.jobId);
        reloadQueueEl.appendChild(row);
      }
    }

    clearNode(fireLogEl);
    const entries = Array.isArray(snapshot.fireLog) ? snapshot.fireLog.filter(isRecord) : [];
    if (entries.length === 0) {
      fireLogEl.appendChild(makeEl(doc, 'div', 'parity-turrets-empty', 'No fire or reload events recorded yet.'));
    } else {
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const row = makeEl(
          doc,
          'div',
          'parity-turrets-log-row',
          `[${fmtNum(entry.atMs)}ms] ${entry.summary}`,
        );
        setData(row, 'logKind', entry.kind);
        fireLogEl.appendChild(row);
      }
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? (typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!isRecord(snap)) return;
    lastSnapshot = snap;

    clearBucket(dynamicListeners);
    renderHullOptions(snap);

    hullMetaEl.textContent = `Hull: ${snap.hull?.chassisLabel ?? '—'} · Tag: ${snap.parity?.shipWireTag ?? 'PIHS'} · Stations: ${snap.hull?.stationCount ?? 0}`;
    capSummaryEl.textContent = `Capacitor: ${fmtNum(snap.capacitor?.current)} / ${fmtNum(snap.capacitor?.max)} (${fmtNum(snap.capacitor?.percent, 1)}%)`;
    ammoSummaryEl.textContent = `Ordnance: ${snap.ammoSummary?.current ?? 0} loaded · ${snap.ammoSummary?.reserve ?? 0} reserve · ${snap.ammoSummary?.inReload ?? 0} reloading · Δ=${snap.ammoSummary?.conservationDelta ?? 0}`;

    renderStations(snap);
    renderCoverage(snap);
    renderLogAndQueue(snap);
    syncTabVisibility();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearBucket(dynamicListeners);
    clearBucket(staticListeners);
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);
  syncTabVisibility();

  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  refreshFromRuntime();

  return Object.freeze({ el, update, destroy });
}
