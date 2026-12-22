// Pure-DOM JTL Space Duty Missions, Escalation Tiers & Patrol Hitter panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'terminal', label: 'Duty Terminal' }),
  Object.freeze({ id: 'active', label: 'Active Wave' }),
  Object.freeze({ id: 'history', label: 'Payout History' }),
]);

function clearChildren(node) {
  if (!node) return;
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

function setDataAttr(el, key, attrName, value) {
  const str = String(value);
  if (el.dataset) el.dataset[key] = str;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, str);
}

function formatNum(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0;
  return String(n);
}

function formatElapsed(ms) {
  const safeMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function safeZoneLabel(zoneId) {
  return typeof zoneId === 'string' && zoneId ? zoneId : 'space_tatooine';
}

function parsePositiveInt(raw, fallback) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) return fallback;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
}

export function mountSpaceDutyMissionsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceDutyMissionsPanel requires a valid DOM document.');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountSpaceDutyMissionsPanel requires a valid container element.');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountSpaceDutyMissionsPanel requires a runtime instance.');
  }

  const listeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab) ? options.initialTab : 'terminal';
  let lastSnapshot = null;
  let feedbackText = '';
  let feedbackTone = 'info';

  function on(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    listeners.push({ target, eventName, handler });
  }

  function setFeedback(text, tone = 'info') {
    feedbackText = String(text ?? '');
    feedbackTone = tone;
    feedbackEl.textContent = feedbackText;
    feedbackEl.setAttribute('data-tone', feedbackTone);
  }

  const el = makeEl(doc, 'section', 'parity-space-duty-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'space-duty-missions');
  el.setAttribute('data-parity-panel', 'space-duty-missions');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-space-duty-header');
  const titleEl = makeEl(doc, 'h2', 'parity-space-duty-title', options.title ?? 'Space Duty Missions');
  const statusBadge = makeEl(doc, 'span', 'parity-space-duty-status', 'IDLE');
  statusBadge.setAttribute('data-duty-status', 'idle');
  header.appendChild(titleEl);
  header.appendChild(statusBadge);
  el.appendChild(header);

  // --- Feedback banner ---
  const feedbackEl = makeEl(doc, 'div', 'parity-space-duty-feedback', '');
  feedbackEl.setAttribute('role', 'status');
  feedbackEl.setAttribute('data-duty-feedback', 'true');
  feedbackEl.setAttribute('data-tone', 'info');
  el.appendChild(feedbackEl);

  // --- Tabs ---
  const tabBar = makeEl(doc, 'nav', 'parity-space-duty-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    activeTab = tabId;
    for (const def of TAB_DEFS) {
      const isSelected = def.id === tabId;
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      if (btn) {
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        btn.setAttribute('data-active', isSelected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !isSelected;
        panel.setAttribute('data-visible', isSelected ? 'true' : 'false');
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-space-duty-tab', def.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-duty-tab', def.id);
    on(btn, 'click', () => selectTab(def.id));
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Duty Terminal ---
  const terminalPanel = makeEl(doc, 'div', 'parity-space-duty-view');
  terminalPanel.setAttribute('role', 'tabpanel');
  terminalPanel.setAttribute('data-duty-panel', 'terminal');
  tabPanels.set('terminal', terminalPanel);

  const missionLabel = makeEl(doc, 'label', 'parity-space-duty-label', 'Mission Type');
  const missionSelect = makeEl(doc, 'select', 'parity-space-duty-select');
  missionSelect.setAttribute('data-duty-control', 'mission-select');
  terminalPanel.appendChild(missionLabel);
  terminalPanel.appendChild(missionSelect);

  const missionDescEl = makeEl(doc, 'p', 'parity-space-duty-desc', '');
  missionDescEl.setAttribute('data-duty-field', 'mission-desc');
  terminalPanel.appendChild(missionDescEl);

  const zoneLabel = makeEl(doc, 'label', 'parity-space-duty-label', 'Hyperspace Zone');
  const zoneSelect = makeEl(doc, 'select', 'parity-space-duty-select');
  zoneSelect.setAttribute('data-duty-control', 'zone-select');
  terminalPanel.appendChild(zoneLabel);
  terminalPanel.appendChild(zoneSelect);

  const tierLabel = makeEl(doc, 'label', 'parity-space-duty-label', 'Starting Tier (1-5)');
  const tierSelect = makeEl(doc, 'select', 'parity-space-duty-select');
  tierSelect.setAttribute('data-duty-control', 'tier-select');
  for (let t = 1; t <= 5; t += 1) {
    const opt = makeEl(doc, 'option', '', `Tier ${t}`);
    opt.value = String(t);
    tierSelect.appendChild(opt);
  }
  terminalPanel.appendChild(tierLabel);
  terminalPanel.appendChild(tierSelect);

  const acceptBtn = makeEl(doc, 'button', 'parity-space-duty-btn parity-space-duty-btn-primary', 'Accept Duty');
  acceptBtn.type = 'button';
  acceptBtn.setAttribute('data-duty-control', 'accept');
  terminalPanel.appendChild(acceptBtn);

  const totalsSummaryEl = makeEl(doc, 'div', 'parity-space-duty-totals', '');
  totalsSummaryEl.setAttribute('data-duty-field', 'totals-summary');
  terminalPanel.appendChild(totalsSummaryEl);

  el.appendChild(terminalPanel);

  // --- Tab 2: Active Wave ---
  const activePanel = makeEl(doc, 'div', 'parity-space-duty-view');
  activePanel.setAttribute('role', 'tabpanel');
  activePanel.setAttribute('data-duty-panel', 'active');
  tabPanels.set('active', activePanel);

  const activeSummaryEl = makeEl(doc, 'div', 'parity-space-duty-active-summary', 'No active duty mission.');
  activeSummaryEl.setAttribute('data-duty-field', 'active-summary');
  activePanel.appendChild(activeSummaryEl);

  // Tier Escalation Gauge
  const tierGaugeWrap = makeEl(doc, 'div', 'parity-space-duty-gauge');
  tierGaugeWrap.setAttribute('data-duty-gauge', 'tier');
  const tierGaugeHead = makeEl(doc, 'div', 'parity-space-duty-gauge-head');
  const tierGaugeLabel = makeEl(doc, 'span', 'parity-space-duty-gauge-label', 'Escalation Tier');
  const tierGaugeValue = makeEl(doc, 'span', 'parity-space-duty-gauge-value', 'Tier 0 / 5');
  tierGaugeHead.appendChild(tierGaugeLabel);
  tierGaugeHead.appendChild(tierGaugeValue);
  const tierGaugeTrack = makeEl(doc, 'div', 'parity-space-duty-gauge-track');
  const tierGaugeFill = makeEl(doc, 'div', 'parity-space-duty-gauge-fill');
  if (tierGaugeFill.style) tierGaugeFill.style.width = '0%';
  tierGaugeTrack.appendChild(tierGaugeFill);
  tierGaugeWrap.appendChild(tierGaugeHead);
  tierGaugeWrap.appendChild(tierGaugeTrack);
  activePanel.appendChild(tierGaugeWrap);

  // Hull Gauge
  const hullGaugeWrap = makeEl(doc, 'div', 'parity-space-duty-gauge');
  hullGaugeWrap.setAttribute('data-duty-gauge', 'hull');
  const hullGaugeHead = makeEl(doc, 'div', 'parity-space-duty-gauge-head');
  const hullGaugeLabel = makeEl(doc, 'span', 'parity-space-duty-gauge-label', 'Hull Integrity');
  const hullGaugeValue = makeEl(doc, 'span', 'parity-space-duty-gauge-value', '100%');
  hullGaugeHead.appendChild(hullGaugeLabel);
  hullGaugeHead.appendChild(hullGaugeValue);
  const hullGaugeTrack = makeEl(doc, 'div', 'parity-space-duty-gauge-track');
  const hullGaugeFill = makeEl(doc, 'div', 'parity-space-duty-gauge-fill');
  if (hullGaugeFill.style) hullGaugeFill.style.width = '100%';
  hullGaugeTrack.appendChild(hullGaugeFill);
  hullGaugeWrap.appendChild(hullGaugeHead);
  hullGaugeWrap.appendChild(hullGaugeTrack);
  activePanel.appendChild(hullGaugeWrap);

  // Active metrics readout
  const activeMetricsEl = makeEl(doc, 'div', 'parity-space-duty-metrics', '');
  activeMetricsEl.setAttribute('data-duty-field', 'active-metrics');
  activePanel.appendChild(activeMetricsEl);

  // Wave Clear controls
  const controlsRow = makeEl(doc, 'div', 'parity-space-duty-controls');
  const killsInput = makeEl(doc, 'input', 'parity-space-duty-input');
  killsInput.type = 'number';
  killsInput.value = '4';
  killsInput.setAttribute('data-duty-control', 'kills-input');
  killsInput.setAttribute('aria-label', 'Kills in wave');
  const creditsInput = makeEl(doc, 'input', 'parity-space-duty-input');
  creditsInput.type = 'number';
  creditsInput.value = '1000';
  creditsInput.setAttribute('data-duty-control', 'credits-input');
  creditsInput.setAttribute('aria-label', 'Wave base credits');
  const clearWaveBtn = makeEl(doc, 'button', 'parity-space-duty-btn parity-space-duty-btn-primary', 'Clear Wave');
  clearWaveBtn.type = 'button';
  clearWaveBtn.setAttribute('data-duty-control', 'clear-wave');
  const abortBtn = makeEl(doc, 'button', 'parity-space-duty-btn parity-space-duty-btn-danger', 'Abort Duty');
  abortBtn.type = 'button';
  abortBtn.setAttribute('data-duty-control', 'abort');

  controlsRow.appendChild(killsInput);
  controlsRow.appendChild(creditsInput);
  controlsRow.appendChild(clearWaveBtn);
  controlsRow.appendChild(abortBtn);
  activePanel.appendChild(controlsRow);

  const waveLogList = makeEl(doc, 'ul', 'parity-space-duty-wave-log');
  waveLogList.setAttribute('data-duty-list', 'waves');
  activePanel.appendChild(waveLogList);

  el.appendChild(activePanel);

  // --- Tab 3: Payout History ---
  const historyPanel = makeEl(doc, 'div', 'parity-space-duty-view');
  historyPanel.setAttribute('role', 'tabpanel');
  historyPanel.setAttribute('data-duty-panel', 'history');
  tabPanels.set('history', historyPanel);

  const historySummaryEl = makeEl(doc, 'div', 'parity-space-duty-history-summary', 'No completed or aborted duties.');
  historySummaryEl.setAttribute('data-duty-field', 'history-summary');
  historyPanel.appendChild(historySummaryEl);

  const historyList = makeEl(doc, 'ul', 'parity-space-duty-history-list');
  historyList.setAttribute('data-duty-list', 'history');
  historyPanel.appendChild(historyList);

  el.appendChild(historyPanel);

  // --- Populate selectors once when catalog/zones change ---
  let renderedMissionKeys = '';
  let renderedZoneKeys = '';

  function syncSelectors(snap) {
    const catalog = (Array.isArray(snap.missionCatalog) ? snap.missionCatalog : []).filter((m) => m && typeof m === 'object');
    const missionKeySig = catalog.map((m) => m.key).join('|');
    if (missionKeySig !== renderedMissionKeys) {
      renderedMissionKeys = missionKeySig;
      clearChildren(missionSelect);
      for (const m of catalog) {
        const opt = makeEl(doc, 'option', '', m.label ?? m.key);
        opt.value = m.key;
        missionSelect.appendChild(opt);
      }
    }
    if (snap.selectedMissionType) {
      missionSelect.value = snap.selectedMissionType;
    }
    const selectedMission = catalog.find((m) => m.key === snap.selectedMissionType);
    missionDescEl.textContent = selectedMission
      ? `${selectedMission.description} (Base: ${formatNum(selectedMission.baseCredits)} cr / ${formatNum(selectedMission.baseXp)} XP)`
      : '';

    const zones = (Array.isArray(snap.zones) ? snap.zones : []).filter((z) => typeof z === 'string');
    const zoneKeySig = zones.join('|');
    if (zoneKeySig !== renderedZoneKeys) {
      renderedZoneKeys = zoneKeySig;
      clearChildren(zoneSelect);
      for (const z of zones) {
        const opt = makeEl(doc, 'option', '', z);
        opt.value = z;
        zoneSelect.appendChild(opt);
      }
    }
    if (snap.selectedZoneId) {
      zoneSelect.value = snap.selectedZoneId;
    }
  }

  function renderActiveDuty(snap) {
    const active = snap.activeDuty && typeof snap.activeDuty === 'object' && !Array.isArray(snap.activeDuty) ? snap.activeDuty : null;
    const isRunning = snap.status === 'active' && Boolean(active);

    acceptBtn.disabled = isRunning;
    clearWaveBtn.disabled = !isRunning;
    abortBtn.disabled = !isRunning;

    if (!active) {
      activeSummaryEl.textContent = 'No active duty mission. Accept a duty from the Duty Terminal.';
      tierGaugeValue.textContent = 'Tier 0 / 5';
      tierGaugeWrap.setAttribute('data-tier', '0');
      tierGaugeWrap.setAttribute('data-gauge-pct', '0%');
      if (tierGaugeFill.style) tierGaugeFill.style.width = '0%';

      hullGaugeValue.textContent = '100%';
      hullGaugeWrap.setAttribute('data-critical', 'false');
      hullGaugeWrap.setAttribute('data-gauge-pct', '100%');
      if (hullGaugeFill.style) hullGaugeFill.style.width = '100%';

      activeMetricsEl.textContent = 'Wave: 0 | Kills: 0 | Streak: 0 (+0%) | Credits: 0 | XP: 0 | Elapsed: 00:00';
      clearChildren(waveLogList);
      return;
    }

    const tierVal = Number.isFinite(active.currentTier) ? active.currentTier : 0;
    const tierPct = `${Math.round(Math.max(0, Math.min(5, tierVal)) * 20)}%`;
    const tierInfo = active.tierInfo && typeof active.tierInfo === 'object' ? active.tierInfo : null;
    const activeStatusLabel = (typeof snap.status === 'string' && snap.status ? snap.status : 'active').toUpperCase();
    activeSummaryEl.textContent =
      `${active.missionLabel} — ${safeZoneLabel(active.zoneId)} (${activeStatusLabel})`;

    tierGaugeValue.textContent = tierInfo
      ? `Tier ${tierVal} / 5 (${tierInfo.hazardRating}, x${tierInfo.creditMultiplier})`
      : `Tier ${tierVal} / 5`;
    tierGaugeWrap.setAttribute('data-tier', String(tierVal));
    tierGaugeWrap.setAttribute('data-gauge-pct', tierPct);
    if (tierGaugeFill.style) tierGaugeFill.style.width = tierPct;

    const hullClamped = Math.max(0, Math.min(100, Number.isFinite(active.hullPct) ? active.hullPct : 0));
    const hullPctStr = `${Math.round(hullClamped)}%`;
    hullGaugeValue.textContent = hullPctStr;
    hullGaugeWrap.setAttribute('data-critical', active.hullCritical ? 'true' : 'false');
    hullGaugeWrap.setAttribute('data-gauge-pct', hullPctStr);
    if (hullGaugeFill.style) hullGaugeFill.style.width = hullPctStr;

    activeMetricsEl.textContent =
      `Wave: ${formatNum(active.wavesCleared)} | Kills: ${formatNum(active.totalKills)} | ` +
      `Streak: ${formatNum(active.streak)} (+${formatNum(active.streakBonusPct)}%) | ` +
      `Credits: ${formatNum(active.cumulativeCredits)} | XP: ${formatNum(active.cumulativeXp)} | ` +
      `Elapsed: ${formatElapsed(active.elapsedMs)}`;

    clearChildren(waveLogList);
    const waveHistory = (Array.isArray(active.waveHistory) ? active.waveHistory : []).filter((w) => w && typeof w === 'object');
    for (let i = waveHistory.length - 1; i >= 0; i -= 1) {
      const w = waveHistory[i];
      const item = makeEl(
        doc,
        'li',
        'parity-space-duty-wave-item',
        `Wave ${formatNum(w.waveNo)} (T${formatNum(w.tier)}): ${formatNum(w.kills)} kills, ` +
        `+${formatNum(w.waveCredits)} cr, +${formatNum(w.waveXp)} XP (streak x${w.streakMultiplier})`,
      );
      waveLogList.appendChild(item);
    }
  }

  function renderHistory(snap) {
    const list = (Array.isArray(snap.payoutHistory) ? snap.payoutHistory : []).filter((e) => e && typeof e === 'object');
    const totals = snap.totals && typeof snap.totals === 'object' && !Array.isArray(snap.totals) ? snap.totals : {};
    totalsSummaryEl.textContent =
      `Banked: ${formatNum(totals.bankedCredits)} cr / ${formatNum(totals.bankedXp)} XP | ` +
      `Aborts: ${formatNum(totals.abortCount)} | Failures: ${formatNum(totals.failureCount)} | ` +
      `Best Streak: ${formatNum(totals.bestStreak)}`;

    if (list.length === 0) {
      historySummaryEl.textContent = 'No completed or aborted duties.';
      clearChildren(historyList);
      return;
    }

    historySummaryEl.textContent =
      `${formatNum(list.length)} recorded ${list.length === 1 ? 'duty' : 'duties'} | ` +
      `Total Banked: ${formatNum(totals.bankedCredits)} cr | Forfeited: ${formatNum(totals.forfeitedCredits)} cr`;

    clearChildren(historyList);
    for (const entry of list) {
      const outcomeLabel = String(entry.outcome ?? 'unknown').toUpperCase();
      const li = makeEl(
        doc,
        'li',
        'parity-space-duty-history-item',
        `[${outcomeLabel}] ${entry.missionLabel ?? entry.missionType} @ ${safeZoneLabel(entry.zoneId)} ` +
        `(T${formatNum(entry.startingTier)}->T${formatNum(entry.peakTier)}, ${formatNum(entry.wavesCleared)} waves, ` +
        `${formatNum(entry.creditsEarned)} cr earned, ${formatNum(entry.forfeitedCredits)} cr forfeited, ` +
        `${formatNum(entry.xpEarned)} XP, ${formatElapsed(entry.durationMs)})`,
      );
      li.setAttribute('data-outcome', String(entry.outcome ?? 'unknown'));
      historyList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!snap || typeof snap !== 'object') return;
    lastSnapshot = snap;

    const statusStr = typeof snap.status === 'string' ? snap.status : 'idle';
    statusBadge.textContent = statusStr.toUpperCase();
    statusBadge.setAttribute('data-duty-status', statusStr);

    syncSelectors(snap);
    renderActiveDuty(snap);
    renderHistory(snap);
  }

  // --- Wire UI controls ---
  on(missionSelect, 'change', () => {
    if (destroyed || typeof runtime.selectMissionType !== 'function') return;
    const res = runtime.selectMissionType(missionSelect.value);
    if (res && !res.ok) {
      setFeedback(res.error ?? 'Failed to select mission type.', 'error');
    } else {
      setFeedback(`Selected mission: ${missionSelect.value}`, 'info');
    }
  });

  on(acceptBtn, 'click', () => {
    if (destroyed || typeof runtime.acceptDuty !== 'function') return;
    const tier = parsePositiveInt(tierSelect.value, 1);
    const res = runtime.acceptDuty(zoneSelect.value, tier);
    if (res && !res.ok) {
      setFeedback(res.error ?? 'Unable to accept duty.', 'error');
    } else {
      setFeedback(`Accepted ${res.missionType} duty in ${res.zoneId} (Tier ${res.tier}).`, 'success');
      selectTab('active');
    }
  });

  on(clearWaveBtn, 'click', () => {
    if (destroyed || typeof runtime.recordWaveCleared !== 'function') return;
    const snap = lastSnapshot ?? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    const nextWave = (snap?.activeDuty?.waveNo ?? 0) + 1;
    const kills = parsePositiveInt(killsInput.value, 4);
    const credits = parsePositiveInt(creditsInput.value, 1000);
    const res = runtime.recordWaveCleared(nextWave, kills, credits);
    if (res && !res.ok) {
      setFeedback(res.error ?? 'Unable to record wave clear.', 'error');
    } else {
      setFeedback(`Wave ${res.waveNo} cleared: +${formatNum(res.waveCredits)} cr, +${formatNum(res.waveXp)} XP.`, 'success');
    }
  });

  on(abortBtn, 'click', () => {
    if (destroyed || typeof runtime.abortDuty !== 'function') return;
    const res = runtime.abortDuty();
    if (res && !res.ok) {
      setFeedback(res.error ?? 'No active duty to abort.', 'error');
    } else {
      setFeedback(`Duty aborted. Banked ${formatNum(res.creditsEarned)} cr / ${formatNum(res.xpEarned)} XP.`, 'warning');
      selectTab('history');
    }
  });

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  selectTab(activeTab);
  container.appendChild(el);
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const { target, eventName, handler } of listeners) {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    listeners.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    } else if (typeof container.removeChild === 'function') {
      try {
        container.removeChild(el);
      } catch {
        // Already detached.
      }
    }
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
