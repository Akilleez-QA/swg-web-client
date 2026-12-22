// Pure-DOM Bounty Hunter Tracking, Probe Droids & Mission Terminal tabbed UI panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero node:* imports,
// zero Buffer usage, zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'bounties', label: 'Active Bounties' }),
  Object.freeze({ id: 'probes', label: 'Probe Droids' }),
  Object.freeze({ id: 'pings', label: 'Ping History' }),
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

function fmtNum(v, digits = 1) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '0.0';
}

function formatSeconds(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'Ready';
  return `${Math.ceil(ms / 1000)}s`;
}

function formatCoords(wp) {
  if (!wp || typeof wp !== 'object') return 'Untracked';
  const planet = wp.planet ? `${wp.planet} ` : '';
  return `${planet}(${fmtNum(wp.x, 0)}, ${fmtNum(wp.y, 0)}, ${fmtNum(wp.z, 0)})`;
}

function formatBearing(bearing) {
  if (!bearing || typeof bearing !== 'object') return 'N/A';
  if (!bearing.samePlanet) return 'Off-planet';
  return `${fmtNum(bearing.distance2d, 0)}m ${fmtNum(bearing.bearingDeg, 0)}deg ${bearing.cardinal ?? ''}`.trim();
}

export function mountBountyHunterTrackingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountBountyHunterTrackingPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountBountyHunterTrackingPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountBountyHunterTrackingPanel requires a runtime instance');
  }

  const listeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'bounties';
  let lastSnapshot = null;

  function listen(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  const el = doc.createElement('div');
  el.className = 'parity-bounty-hunter-tracking-panel';
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'bounty-hunter-tracking');

  // Header
  const header = doc.createElement('div');
  header.className = 'parity-bh-header';
  const title = doc.createElement('h2');
  title.className = 'parity-bh-title';
  title.textContent = 'Bounty Hunter Tracking';

  const summaryBadge = doc.createElement('span');
  summaryBadge.className = 'parity-bh-summary';
  setDataAttr(summaryBadge, 'role', 'data-role', 'summary-count');
  summaryBadge.textContent = '0 bounties | 0 pings';

  header.appendChild(title);
  header.appendChild(summaryBadge);
  el.appendChild(header);

  // Dispatch controls & cooldown gauges
  const controls = doc.createElement('div');
  controls.className = 'parity-bh-controls';

  const statusMsg = doc.createElement('div');
  statusMsg.className = 'parity-bh-status';
  setDataAttr(statusMsg, 'role', 'data-role', 'status-message');
  statusMsg.textContent = 'Select a bounty mark to dispatch a probe droid.';

  function makeGauge(probeType, labelText) {
    const wrap = doc.createElement('div');
    wrap.className = `parity-bh-gauge parity-bh-gauge-${probeType}`;
    setDataAttr(wrap, 'role', 'data-role', `gauge-${probeType}`);

    const label = doc.createElement('span');
    label.className = 'parity-bh-gauge-label';
    setDataAttr(label, 'role', 'data-role', `gauge-label-${probeType}`);
    label.textContent = `${labelText}: Ready`;

    const track = doc.createElement('div');
    track.className = 'parity-bh-gauge-track';
    if (typeof track.setAttribute === 'function') {
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', '100');
    }

    const fill = doc.createElement('div');
    fill.className = 'parity-bh-gauge-fill';
    if (fill.style) fill.style.width = '100%';
    track.appendChild(fill);

    wrap.appendChild(label);
    wrap.appendChild(track);
    return { wrap, label, track, fill };
  }

  const arakydGauge = makeGauge('arakyd', 'Arakyd');
  const seekerGauge = makeGauge('seeker', 'Seeker');

  const dispatchArakydBtn = doc.createElement('button');
  dispatchArakydBtn.type = 'button';
  dispatchArakydBtn.className = 'parity-bh-btn parity-bh-btn-arakyd';
  setDataAttr(dispatchArakydBtn, 'role', 'data-role', 'dispatch-arakyd');
  dispatchArakydBtn.textContent = 'Dispatch Arakyd';

  const dispatchSeekerBtn = doc.createElement('button');
  dispatchSeekerBtn.type = 'button';
  dispatchSeekerBtn.className = 'parity-bh-btn parity-bh-btn-seeker';
  setDataAttr(dispatchSeekerBtn, 'role', 'data-role', 'dispatch-seeker');
  dispatchSeekerBtn.textContent = 'Dispatch Seeker';

  function handleDispatch(probeType) {
    if (destroyed || typeof runtime.dispatchProbeDroid !== 'function') return;
    const snap = lastSnapshot ?? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    const bountyId = snap?.selectedBountyId;
    if (!bountyId) {
      statusMsg.textContent = 'No bounty mark selected.';
      return;
    }
    const res = runtime.dispatchProbeDroid(bountyId, probeType);
    if (res?.ok) {
      const label = probeType === 'arakyd' ? 'Arakyd' : 'Seeker';
      statusMsg.textContent = `${label} probe dispatched for bounty ${bountyId}.`;
    } else if (res?.reason === 'cooldown') {
      const label = probeType === 'arakyd' ? 'Arakyd' : 'Seeker';
      statusMsg.textContent = `${label} cooling down (${formatSeconds(res.remainingMs)}).`;
    } else {
      statusMsg.textContent = `Dispatch failed: ${String(res?.reason ?? 'error')}`;
    }
  }

  listen(dispatchArakydBtn, 'click', () => handleDispatch('arakyd'));
  listen(dispatchSeekerBtn, 'click', () => handleDispatch('seeker'));

  controls.appendChild(dispatchArakydBtn);
  controls.appendChild(arakydGauge.wrap);
  controls.appendChild(dispatchSeekerBtn);
  controls.appendChild(seekerGauge.wrap);
  controls.appendChild(statusMsg);
  el.appendChild(controls);

  // Tab bar
  const tabBar = doc.createElement('div');
  tabBar.className = 'parity-bh-tabs';
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');

  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabState() {
    for (const def of TAB_DEFS) {
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      const isSelected = def.id === activeTab;
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        }
        if (btn.dataset) btn.dataset.active = isSelected ? 'true' : 'false';
      }
      if (panel) {
        panel.hidden = !isSelected;
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'parity-bh-tab-btn';
    btn.textContent = def.label;
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      applyTabState();
    });
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);

    const panel = doc.createElement('div');
    panel.className = `parity-bh-tab-panel parity-bh-tab-${def.id}`;
    setDataAttr(panel, 'tabPanel', 'data-tab-panel', def.id);
    if (typeof panel.setAttribute === 'function') panel.setAttribute('role', 'tabpanel');
    tabPanels.set(def.id, panel);
  }

  el.appendChild(tabBar);
  for (const def of TAB_DEFS) {
    el.appendChild(tabPanels.get(def.id));
  }

  // Tab containers
  const bountiesList = doc.createElement('ul');
  bountiesList.className = 'parity-bh-bounties-list';
  setDataAttr(bountiesList, 'role', 'data-role', 'bounties-list');
  tabPanels.get('bounties').appendChild(bountiesList);

  const probesContainer = doc.createElement('div');
  probesContainer.className = 'parity-bh-probes-view';
  setDataAttr(probesContainer, 'role', 'data-role', 'probes-view');
  tabPanels.get('probes').appendChild(probesContainer);

  const pingsList = doc.createElement('ul');
  pingsList.className = 'parity-bh-pings-list';
  setDataAttr(pingsList, 'role', 'data-role', 'pings-list');
  tabPanels.get('pings').appendChild(pingsList);

  function updateGauge(gauge, probeSnap, labelText) {
    const pct = Math.round(((probeSnap?.progress ?? 1) * 100));
    const clampedPct = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 100));
    const remainingText = formatSeconds(probeSnap?.remainingMs ?? 0);
    gauge.label.textContent = `${labelText}: ${remainingText}`;
    if (typeof gauge.track.setAttribute === 'function') {
      gauge.track.setAttribute('aria-valuenow', String(clampedPct));
    }
    if (gauge.fill.style) {
      gauge.fill.style.width = `${clampedPct}%`;
    }
  }

  function renderBounties(snapshot) {
    clearChildren(bountiesList);
    const list = Array.isArray(snapshot?.bounties) ? snapshot.bounties : [];
    if (list.length === 0) {
      const empty = doc.createElement('li');
      empty.className = 'parity-bh-empty';
      empty.textContent = 'No active bounties.';
      bountiesList.appendChild(empty);
      return;
    }

    for (const bounty of list) {
      if (!bounty || typeof bounty !== 'object') continue;
      const li = doc.createElement('li');
      li.className = 'parity-bh-bounty-row';
      setDataAttr(li, 'bountyId', 'data-bounty-id', String(bounty.id));
      const isSelected = snapshot.selectedBountyId === bounty.id;
      if (li.dataset) li.dataset.selected = isSelected ? 'true' : 'false';

      const nameEl = doc.createElement('span');
      nameEl.className = 'parity-bh-bounty-name';
      nameEl.textContent = String(bounty.targetName ?? 'Unknown Target');

      const metaEl = doc.createElement('span');
      metaEl.className = 'parity-bh-bounty-meta';
      const planetLabel = bounty.lastKnownPlanet ?? bounty.planet ?? 'unknown';
      const regionLabel = bounty.lastKnownRegion ?? bounty.region ?? '';
      const locationText = regionLabel ? `${planetLabel} (${regionLabel})` : planetLabel;
      metaEl.textContent = `${String(bounty.title ?? 'Bounty')} | Reward: ${String(bounty.reward ?? 0)}cr | Diff: ${String(bounty.difficulty ?? 0)} | ${locationText}`;

      const coordsEl = doc.createElement('span');
      coordsEl.className = 'parity-bh-bounty-coords';
      coordsEl.textContent = `${formatCoords(bounty.waypoint)} | Bearing: ${formatBearing(bounty.bearing)}`;

      const selectBtn = doc.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'parity-bh-row-btn';
      setDataAttr(selectBtn, 'role', 'data-role', 'select-bounty');
      setDataAttr(selectBtn, 'bountyId', 'data-bounty-id', String(bounty.id));
      selectBtn.textContent = isSelected ? 'Selected' : 'Select';
      listen(selectBtn, 'click', () => {
        if (destroyed || typeof runtime.selectBounty !== 'function') return;
        runtime.selectBounty(bounty.id);
      });

      const clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'parity-bh-row-btn parity-bh-row-clear';
      setDataAttr(clearBtn, 'role', 'data-role', 'clear-bounty');
      setDataAttr(clearBtn, 'bountyId', 'data-bounty-id', String(bounty.id));
      clearBtn.textContent = 'Clear';
      listen(clearBtn, 'click', () => {
        if (destroyed || typeof runtime.clearBounty !== 'function') return;
        runtime.clearBounty(bounty.id);
      });

      li.appendChild(nameEl);
      li.appendChild(metaEl);
      li.appendChild(coordsEl);
      li.appendChild(selectBtn);
      li.appendChild(clearBtn);
      bountiesList.appendChild(li);
    }
  }

  function renderProbes(snapshot) {
    clearChildren(probesContainer);
    const probes = snapshot?.probes;
    for (const key of ['arakyd', 'seeker']) {
      const p = probes?.[key];
      if (!p || typeof p !== 'object') continue;
      const card = doc.createElement('div');
      card.className = 'parity-bh-probe-card';
      setDataAttr(card, 'probeType', 'data-probe-type', key);

      const heading = doc.createElement('h3');
      heading.className = 'parity-bh-probe-title';
      heading.textContent = `${String(p.label)} (${String(p.scope)})`;

      const desc = doc.createElement('p');
      desc.className = 'parity-bh-probe-desc';
      desc.textContent = String(p.description ?? '');

      const stats = doc.createElement('div');
      stats.className = 'parity-bh-probe-stats';
      stats.textContent = `Status: ${formatSeconds(p.remainingMs)} | Dispatched: ${String(p.dispatchCount ?? 0)} | Active jobs: ${String(p.activeJobs ?? 0)} | Cooldown: ${Math.round((p.cooldownMs ?? 0) / 1000)}s`;

      card.appendChild(heading);
      card.appendChild(desc);
      card.appendChild(stats);
      probesContainer.appendChild(card);
    }

    const inFlight = Array.isArray(snapshot?.inFlightProbes) ? snapshot.inFlightProbes : [];
    const jobsList = doc.createElement('ul');
    jobsList.className = 'parity-bh-inflight-list';
    setDataAttr(jobsList, 'role', 'data-role', 'inflight-list');
    if (inFlight.length === 0) {
      const empty = doc.createElement('li');
      empty.className = 'parity-bh-empty';
      empty.textContent = 'No probes currently in flight.';
      jobsList.appendChild(empty);
    } else {
      for (const job of inFlight) {
        if (!job || typeof job !== 'object') continue;
        const li = doc.createElement('li');
        li.className = 'parity-bh-inflight-row';
        li.textContent = `${String(job.probeType)} -> ${String(job.targetName ?? job.bountyId)} [${String(job.status)}]`;
        jobsList.appendChild(li);
      }
    }
    probesContainer.appendChild(jobsList);
  }

  function renderPings(snapshot) {
    clearChildren(pingsList);
    const list = Array.isArray(snapshot?.pingHistory) ? snapshot.pingHistory : [];
    if (list.length === 0) {
      const empty = doc.createElement('li');
      empty.className = 'parity-bh-empty';
      empty.textContent = 'No probe pings recorded.';
      pingsList.appendChild(empty);
      return;
    }

    for (const ping of list) {
      if (!ping || typeof ping !== 'object') continue;
      const li = doc.createElement('li');
      li.className = 'parity-bh-ping-row';
      setDataAttr(li, 'pingSeq', 'data-ping-seq', String(ping.seq ?? ''));

      const head = doc.createElement('span');
      head.className = 'parity-bh-ping-head';
      head.textContent = `[#${String(ping.seq ?? 0)}] ${String(ping.probeType)} (${String(ping.scope)}) -> ${String(ping.targetName ?? ping.bountyId)}: ${String(ping.status)}`;

      const detail = doc.createElement('span');
      detail.className = 'parity-bh-ping-detail';
      const loc = ping.planet ? `${ping.planet}${ping.region ? ` / ${ping.region}` : ''}` : 'unknown';
      const coordText = ping.coordinates && typeof ping.coordinates === 'object'
        ? `(${fmtNum(ping.coordinates.x, 0)}, ${fmtNum(ping.coordinates.y, 0)}, ${fmtNum(ping.coordinates.z, 0)})`
        : 'no coordinates';
      detail.textContent = `${loc} | ${coordText} | Bearing: ${formatBearing(ping.bearing)} | Confidence: ${fmtNum(ping.confidence, 0)}%`;

      li.appendChild(head);
      li.appendChild(detail);

      if (ping.notes) {
        const notesEl = doc.createElement('span');
        notesEl.className = 'parity-bh-ping-notes';
        notesEl.textContent = String(ping.notes);
        li.appendChild(notesEl);
      }

      pingsList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const bCount = snapshot.counts?.bounties ?? (Array.isArray(snapshot.bounties) ? snapshot.bounties.length : 0);
    const pCount = snapshot.counts?.pingHistory ?? (Array.isArray(snapshot.pingHistory) ? snapshot.pingHistory.length : 0);
    summaryBadge.textContent = `${bCount} bounties | ${pCount} pings`;

    const hasSelection = Boolean(snapshot.selectedBountyId);
    const arakydSnap = snapshot.probes?.arakyd;
    const seekerSnap = snapshot.probes?.seeker;
    updateGauge(arakydGauge, arakydSnap, 'Arakyd');
    updateGauge(seekerGauge, seekerSnap, 'Seeker');

    dispatchArakydBtn.disabled = !hasSelection || !(arakydSnap?.ready ?? true);
    dispatchSeekerBtn.disabled = !hasSelection || !(seekerSnap?.ready ?? true);

    renderBounties(snapshot);
    renderProbes(snapshot);
    renderPings(snapshot);
    applyTabState();
  }

  applyTabState();
  container.appendChild(el);

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : () => {};

  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      if (typeof unsubscribe === 'function') unsubscribe();
    } finally {
      for (const entry of listeners) {
        if (entry.target && typeof entry.target.removeEventListener === 'function') {
          entry.target.removeEventListener(entry.event, entry.handler);
        }
      }
      listeners.length = 0;
      if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
        el.parentNode.removeChild(el);
      }
    }
  }

  return Object.freeze({ el, update, destroy });
}
