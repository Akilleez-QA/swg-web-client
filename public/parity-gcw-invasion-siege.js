// Pure-DOM tabbed panel for Live Battlefield GCW Invasion, Phase Objectives & Siege Turrets.
// Zero unsafe markup sinks, zero dynamic code execution, zero external dependencies.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'status', label: 'Invasion Status' }),
  Object.freeze({ id: 'defenses', label: 'Defenses' }),
  Object.freeze({ id: 'scoreboard', label: 'Scoreboard' }),
]);

const DEFENSE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'turret', label: 'Siege Turret' }),
  Object.freeze({ value: 'barricade', label: 'Barricade' }),
  Object.freeze({ value: 'pylon', label: 'Power Pylon' }),
]);

const FACTION_OPTIONS = Object.freeze([
  Object.freeze({ value: 'imperial', label: 'Imperial' }),
  Object.freeze({ value: 'rebel', label: 'Rebel' }),
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(node, key, attrName, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(attrName, String(value));
  }
}

function formatDuration(ms) {
  const safeMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const totalSec = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n) => (n < 10 ? `0${n}` : String(n));
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function clampPercent(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio >= 1) return 100;
  return Math.round(ratio * 100);
}

function capitalize(str) {
  if (typeof str !== 'string' || !str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountGcwInvasionSiegePanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountGcwInvasionSiegePanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountGcwInvasionSiegePanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountGcwInvasionSiegePanel requires a runtime instance');
  }

  const staticListeners = [];
  const dynamicListeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'status';
  let lastSnapshot = null;

  function listen(target, event, handler, isDynamic = false) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    (isDynamic ? dynamicListeners : staticListeners).push({ target, event, handler });
  }

  function clearDynamicListeners() {
    for (const { target, event, handler } of dynamicListeners) {
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
    }
    dynamicListeners.length = 0;
  }

  function makeEl(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeMeter(className, labelText, valueText, ratio) {
    const pct = clampPercent(ratio);
    const wrap = makeEl('div', `pgis-meter ${className}`.trim());
    const meta = makeEl('div', 'pgis-meter-meta');
    meta.appendChild(makeEl('span', 'pgis-meter-label', labelText));
    meta.appendChild(makeEl('span', 'pgis-meter-value', valueText));
    const track = makeEl('div', 'pgis-meter-track');
    if (typeof track.setAttribute === 'function') {
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(pct));
    }
    const fill = makeEl('div', 'pgis-meter-fill');
    if (fill.style) fill.style.width = `${pct}%`;
    setDataAttr(fill, 'percent', 'data-percent', String(pct));
    track.appendChild(fill);
    wrap.appendChild(meta);
    wrap.appendChild(track);
    return wrap;
  }

  const el = makeEl('div', 'parity-gcw-invasion-siege-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'gcw-invasion-siege');

  // Header
  const header = makeEl('div', 'pgis-header');
  header.appendChild(makeEl('h2', 'pgis-title', 'GCW City Invasion & Siege'));
  const phaseBadge = makeEl('span', 'pgis-phase-badge', 'IDLE');
  setDataAttr(phaseBadge, 'role', 'data-role', 'phase-badge');
  const cityBadge = makeEl('span', 'pgis-city-badge', 'Bestine');
  setDataAttr(cityBadge, 'role', 'data-role', 'city-badge');
  header.appendChild(cityBadge);
  header.appendChild(phaseBadge);
  el.appendChild(header);

  const feedbackEl = makeEl('p', 'pgis-feedback', 'Ready');
  setDataAttr(feedbackEl, 'role', 'data-role', 'feedback');
  el.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    setDataAttr(feedbackEl, 'kind', 'data-kind', isError ? 'error' : 'ok');
  }

  function reportResult(res, okMessage) {
    if (!res || typeof res !== 'object') {
      setFeedback(okMessage, false);
      return;
    }
    if (res.ok === false) {
      setFeedback(res.error || res.code || 'Action rejected', true);
    } else {
      setFeedback(okMessage, false);
    }
  }

  // Tab bar
  const tabBar = makeEl('div', 'pgis-tabs');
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
        setDataAttr(btn, 'active', 'data-active', isSelected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !isSelected;
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl('button', 'pgis-tab-btn', def.label);
    btn.type = 'button';
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      applyTabState();
    });
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabBar);

  // ---- Tab 1: Invasion Status ----
  const statusPanel = makeEl('section', 'pgis-tab-panel');
  setDataAttr(statusPanel, 'tabPanel', 'data-tab-panel', 'status');

  const statusControls = makeEl('div', 'pgis-controls');
  const cityLabel = makeEl('label', 'pgis-field', 'City');
  const citySelect = makeEl('select', 'pgis-select');
  setDataAttr(citySelect, 'role', 'data-role', 'city-select');
  listen(citySelect, 'change', () => {
    if (destroyed || typeof runtime.selectCity !== 'function') return;
    const res = runtime.selectCity(citySelect.value);
    reportResult(res, `Selected city ${citySelect.value}`);
  });
  cityLabel.appendChild(citySelect);
  statusControls.appendChild(cityLabel);

  const attackerLabel = makeEl('label', 'pgis-field', 'Attacker');
  const attackerSelect = makeEl('select', 'pgis-select');
  setDataAttr(attackerSelect, 'role', 'data-role', 'attacker-select');
  for (const opt of FACTION_OPTIONS) {
    const optEl = makeEl('option', '', opt.label);
    optEl.value = opt.value;
    attackerSelect.appendChild(optEl);
  }
  attackerSelect.value = 'rebel';
  attackerLabel.appendChild(attackerSelect);
  statusControls.appendChild(attackerLabel);

  const startBtn = makeEl('button', 'pgis-btn', 'Start Invasion');
  startBtn.type = 'button';
  setDataAttr(startBtn, 'role', 'data-role', 'start-invasion');
  listen(startBtn, 'click', () => {
    if (destroyed || typeof runtime.startInvasion !== 'function') return;
    const city = citySelect.value || lastSnapshot?.selectedCity || 'bestine';
    const attacker = attackerSelect.value || 'rebel';
    const res = runtime.startInvasion(city, attacker);
    reportResult(res, `Started ${attacker} invasion of ${city}`);
  });
  statusControls.appendChild(startBtn);

  const advanceBtn = makeEl('button', 'pgis-btn', 'Advance Phase');
  advanceBtn.type = 'button';
  setDataAttr(advanceBtn, 'role', 'data-role', 'advance-phase');
  listen(advanceBtn, 'click', () => {
    if (destroyed || typeof runtime.advancePhase !== 'function') return;
    const res = runtime.advancePhase();
    reportResult(res, res?.phase ? `Advanced to ${res.phase}` : 'Phase advanced');
  });
  statusControls.appendChild(advanceBtn);

  const resetBtn = makeEl('button', 'pgis-btn', 'Reset');
  resetBtn.type = 'button';
  setDataAttr(resetBtn, 'role', 'data-role', 'reset-invasion');
  listen(resetBtn, 'click', () => {
    if (destroyed || typeof runtime.reset !== 'function') return;
    const res = runtime.reset();
    reportResult(res, 'Invasion state reset');
  });
  statusControls.appendChild(resetBtn);

  statusPanel.appendChild(statusControls);

  const statusSummary = makeEl('p', 'pgis-summary', 'No active invasion');
  setDataAttr(statusSummary, 'role', 'data-role', 'status-summary');
  statusPanel.appendChild(statusSummary);

  const timerEl = makeEl('p', 'pgis-timer', 'Phase Remaining: 00:00:00');
  setDataAttr(timerEl, 'role', 'data-role', 'phase-timer');
  statusPanel.appendChild(timerEl);

  const winnerEl = makeEl('p', 'pgis-winner', 'Winner: None');
  setDataAttr(winnerEl, 'role', 'data-role', 'winner-badge');
  statusPanel.appendChild(winnerEl);

  const phaseMeterHost = makeEl('div', 'pgis-meter-host');
  setDataAttr(phaseMeterHost, 'role', 'data-role', 'phase-meter');
  statusPanel.appendChild(phaseMeterHost);

  const eventList = makeEl('ul', 'pgis-event-list');
  setDataAttr(eventList, 'role', 'data-role', 'event-list');
  statusPanel.appendChild(eventList);

  el.appendChild(statusPanel);
  tabPanels.set('status', statusPanel);

  // ---- Tab 2: Defenses ----
  const defensesPanel = makeEl('section', 'pgis-tab-panel');
  setDataAttr(defensesPanel, 'tabPanel', 'data-tab-panel', 'defenses');

  const defenseForm = makeEl('div', 'pgis-controls');
  const kindLabel = makeEl('label', 'pgis-field', 'Defense Kind');
  const kindSelect = makeEl('select', 'pgis-select');
  setDataAttr(kindSelect, 'role', 'data-role', 'defense-kind-select');
  for (const opt of DEFENSE_OPTIONS) {
    const optEl = makeEl('option', '', opt.label);
    optEl.value = opt.value;
    kindSelect.appendChild(optEl);
  }
  kindSelect.value = 'turret';
  kindLabel.appendChild(kindSelect);
  defenseForm.appendChild(kindLabel);

  const xLabel = makeEl('label', 'pgis-field', 'X');
  const xInput = makeEl('input', 'pgis-input');
  xInput.type = 'number';
  xInput.value = '0';
  setDataAttr(xInput, 'role', 'data-role', 'defense-x');
  xLabel.appendChild(xInput);
  defenseForm.appendChild(xLabel);

  const yLabel = makeEl('label', 'pgis-field', 'Y');
  const yInput = makeEl('input', 'pgis-input');
  yInput.type = 'number';
  yInput.value = '0';
  setDataAttr(yInput, 'role', 'data-role', 'defense-y');
  yLabel.appendChild(yInput);
  defenseForm.appendChild(yLabel);

  const dmgLabel = makeEl('label', 'pgis-field', 'Hit Damage');
  const dmgInput = makeEl('input', 'pgis-input');
  dmgInput.type = 'number';
  dmgInput.value = '500';
  setDataAttr(dmgInput, 'role', 'data-role', 'damage-amount');
  dmgLabel.appendChild(dmgInput);
  defenseForm.appendChild(dmgLabel);

  const deployBtn = makeEl('button', 'pgis-btn', 'Deploy Defense');
  deployBtn.type = 'button';
  setDataAttr(deployBtn, 'role', 'data-role', 'deploy-defense');
  listen(deployBtn, 'click', () => {
    if (destroyed || typeof runtime.deployDefense !== 'function') return;
    const x = Number(xInput.value);
    const y = Number(yInput.value);
    const res = runtime.deployDefense(kindSelect.value || 'turret', { x, y });
    reportResult(res, `Deployed ${kindSelect.value || 'turret'}`);
  });
  defenseForm.appendChild(deployBtn);
  defensesPanel.appendChild(defenseForm);

  const defenseSummary = makeEl('p', 'pgis-summary', '0 defenses deployed');
  setDataAttr(defenseSummary, 'role', 'data-role', 'defense-summary');
  defensesPanel.appendChild(defenseSummary);

  const defenseList = makeEl('div', 'pgis-defense-list');
  setDataAttr(defenseList, 'role', 'data-role', 'defense-list');
  defensesPanel.appendChild(defenseList);

  el.appendChild(defensesPanel);
  tabPanels.set('defenses', defensesPanel);

  // ---- Tab 3: Scoreboard ----
  const scoreboardPanel = makeEl('section', 'pgis-tab-panel');
  setDataAttr(scoreboardPanel, 'tabPanel', 'data-tab-panel', 'scoreboard');

  const captureForm = makeEl('div', 'pgis-controls');
  const capFactionLabel = makeEl('label', 'pgis-field', 'Faction');
  const capFactionSelect = makeEl('select', 'pgis-select');
  setDataAttr(capFactionSelect, 'role', 'data-role', 'capture-faction-select');
  for (const opt of FACTION_OPTIONS) {
    const optEl = makeEl('option', '', opt.label);
    optEl.value = opt.value;
    capFactionSelect.appendChild(optEl);
  }
  capFactionSelect.value = 'rebel';
  capFactionLabel.appendChild(capFactionSelect);
  captureForm.appendChild(capFactionLabel);

  const capPtsLabel = makeEl('label', 'pgis-field', 'Points');
  const capPtsInput = makeEl('input', 'pgis-input');
  capPtsInput.type = 'number';
  capPtsInput.value = '250';
  setDataAttr(capPtsInput, 'role', 'data-role', 'capture-points-input');
  capPtsLabel.appendChild(capPtsInput);
  captureForm.appendChild(capPtsLabel);

  const captureBtn = makeEl('button', 'pgis-btn', 'Record Capture');
  captureBtn.type = 'button';
  setDataAttr(captureBtn, 'role', 'data-role', 'record-capture');
  listen(captureBtn, 'click', () => {
    if (destroyed || typeof runtime.recordCapturePoints !== 'function') return;
    const pts = Number(capPtsInput.value);
    const faction = capFactionSelect.value || 'rebel';
    const res = runtime.recordCapturePoints(faction, pts);
    reportResult(res, `Recorded ${pts} capture points for ${faction}`);
  });
  captureForm.appendChild(captureBtn);
  scoreboardPanel.appendChild(captureForm);

  const scoreSummary = makeEl('p', 'pgis-summary', 'Imperial 0 | Rebel 0');
  setDataAttr(scoreSummary, 'role', 'data-role', 'scoreboard-summary');
  scoreboardPanel.appendChild(scoreSummary);

  const leaderEl = makeEl('p', 'pgis-leader', 'Leader: Tied');
  setDataAttr(leaderEl, 'role', 'data-role', 'leader-summary');
  scoreboardPanel.appendChild(leaderEl);

  const scoreMetersHost = makeEl('div', 'pgis-score-meters');
  setDataAttr(scoreMetersHost, 'role', 'data-role', 'score-meters');
  scoreboardPanel.appendChild(scoreMetersHost);

  const balanceHost = makeEl('div', 'pgis-balance-host');
  setDataAttr(balanceHost, 'role', 'data-role', 'balance-bar');
  scoreboardPanel.appendChild(balanceHost);

  el.appendChild(scoreboardPanel);
  tabPanels.set('scoreboard', scoreboardPanel);

  function syncCityOptions(cities, selectedCity) {
    clearChildren(citySelect);
    const list = safeObjList(cities);
    for (const c of list) {
      const optEl = makeEl('option', '', `${c.name ?? ''} (${capitalize(c.planet)})`);
      optEl.value = c.id ?? '';
      citySelect.appendChild(optEl);
    }
    if (selectedCity) {
      citySelect.value = selectedCity;
    }
  }

  function renderEvents(events) {
    clearChildren(eventList);
    const list = safeObjList(events);
    if (list.length === 0) {
      eventList.appendChild(makeEl('li', 'pgis-empty', 'No invasion events recorded.'));
      return;
    }
    const recent = list.slice(-8).reverse();
    for (const evt of recent) {
      eventList.appendChild(makeEl('li', 'pgis-event-item', `[${evt.phase ?? ''}] ${evt.message ?? ''}`));
    }
  }

  function renderDefenses(defenses, summary) {
    clearDynamicListeners();
    clearChildren(defenseList);
    const sum = safeObj(summary);
    const total = sum.total ?? 0;
    const cap = sum.cap ?? 32;
    const online = sum.online ?? 0;
    const damaged = sum.damaged ?? 0;
    const destroyedCount = sum.destroyed ?? 0;
    defenseSummary.textContent =
      `${total}/${cap} defenses | ${online} online | ${damaged} damaged | ${destroyedCount} destroyed`;

    const list = safeObjList(defenses);
    if (list.length === 0) {
      defenseList.appendChild(makeEl('p', 'pgis-empty', 'No siege defenses deployed.'));
      return;
    }

    for (const def of list) {
      const pos = safeObj(def.pos);
      const row = makeEl('div', `pgis-defense-row pgis-status-${def.status ?? ''}`);
      setDataAttr(row, 'defenseId', 'data-defense-id', def.id ?? '');

      const title = makeEl(
        'div',
        'pgis-defense-title',
        `${def.label ?? ''} (${def.id ?? ''}) — ${capitalize(def.faction)} [${String(def.status ?? '').toUpperCase()}] @ (${pos.x ?? 0}, ${pos.y ?? 0})`,
      );
      row.appendChild(title);

      row.appendChild(
        makeMeter(
          'pgis-hp-meter',
          'HP',
          `${def.hp ?? 0}/${def.maxHp ?? 0}`,
          def.hpRatio,
        ),
      );

      const hitBtn = makeEl('button', 'pgis-btn pgis-btn-damage', 'Damage');
      hitBtn.type = 'button';
      hitBtn.disabled = def.status === 'destroyed';
      setDataAttr(hitBtn, 'role', 'data-role', 'damage-defense');
      setDataAttr(hitBtn, 'defenseId', 'data-defense-id', def.id ?? '');
      listen(
        hitBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.damageDefense !== 'function') return;
          const amount = Number(dmgInput.value);
          const res = runtime.damageDefense(def.id, amount);
          reportResult(res, `Damaged ${def.id ?? ''} for ${amount}`);
        },
        true,
      );
      row.appendChild(hitBtn);
      defenseList.appendChild(row);
    }
  }

  function renderScoreboard(scoreboard) {
    const sb = safeObj(scoreboard);
    const imp = Number.isFinite(sb.imperialPoints) ? sb.imperialPoints : 0;
    const reb = Number.isFinite(sb.rebelPoints) ? sb.rebelPoints : 0;
    const threshold = Number.isFinite(sb.victoryThreshold) ? sb.victoryThreshold : 1000;
    const leader = sb.leader ?? 'tied';

    scoreSummary.textContent = `Imperial ${imp}/${threshold} | Rebel ${reb}/${threshold}`;
    leaderEl.textContent = `Leader: ${capitalize(leader)}`;

    clearChildren(scoreMetersHost);
    scoreMetersHost.appendChild(
      makeMeter('pgis-imperial-meter', 'Imperial', `${imp}/${threshold}`, sb.imperialRatio ?? 0),
    );
    scoreMetersHost.appendChild(
      makeMeter('pgis-rebel-meter', 'Rebel', `${reb}/${threshold}`, sb.rebelRatio ?? 0),
    );

    clearChildren(balanceHost);
    const total = imp + reb;
    const impPct = total > 0 ? Math.round((imp / total) * 100) : 50;
    const rebPct = total > 0 ? 100 - impPct : 50;
    const bar = makeEl('div', 'pgis-balance-track');
    setDataAttr(bar, 'imperialPercent', 'data-imperial-percent', String(impPct));
    setDataAttr(bar, 'rebelPercent', 'data-rebel-percent', String(rebPct));
    const impFill = makeEl('div', 'pgis-balance-imperial');
    const rebFill = makeEl('div', 'pgis-balance-rebel');
    if (impFill.style) impFill.style.width = `${impPct}%`;
    if (rebFill.style) rebFill.style.width = `${rebPct}%`;
    bar.appendChild(impFill);
    bar.appendChild(rebFill);
    balanceHost.appendChild(bar);
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;

    const invasion = safeObj(snapshot.invasion);
    const phase = typeof invasion.phase === 'string' && invasion.phase ? invasion.phase : 'idle';
    const cityName = invasion.name ?? snapshot.selectedCity ?? 'Bestine';
    const planet = invasion.planet ?? '';

    cityBadge.textContent = planet ? `${cityName} (${capitalize(planet)})` : String(cityName);
    phaseBadge.textContent = String(phase).toUpperCase();
    setDataAttr(phaseBadge, 'phase', 'data-phase', phase);

    syncCityOptions(snapshot.cities, snapshot.selectedCity);

    if (phase === 'idle') {
      statusSummary.textContent = `${cityName} is at peace. Ready to start an invasion.`;
    } else {
      statusSummary.textContent =
        `${capitalize(invasion.attacker ?? 'unknown')} attacking ${capitalize(invasion.defender ?? 'unknown')} in ${cityName} (#${invasion.id ?? 0})`;
    }

    timerEl.textContent = `Phase Remaining: ${formatDuration(invasion.phaseRemainingMs)}`;
    const winnerText = invasion.winner
      ? capitalize(invasion.winner)
      : invasion.lastWinner
        ? `None (Last: ${capitalize(invasion.lastWinner)})`
        : 'None';
    winnerEl.textContent = `Winner: ${winnerText}`;

    clearChildren(phaseMeterHost);
    phaseMeterHost.appendChild(
      makeMeter(
        'pgis-phase-progress',
        `Phase: ${phase}`,
        `${clampPercent(invasion.phaseProgressRatio)}%`,
        invasion.phaseProgressRatio ?? 0,
      ),
    );

    renderEvents(snapshot.events);
    renderDefenses(snapshot.defenses, snapshot.defenseSummary);
    renderScoreboard(snapshot.scoreboard);
  }

  const unsubscribe =
    typeof runtime.subscribe === 'function' ? runtime.subscribe((snap) => update(snap)) : null;

  applyTabState();
  container.appendChild(el);
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    clearDynamicListeners();
    for (const { target, event, handler } of staticListeners) {
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
    }
    staticListeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
