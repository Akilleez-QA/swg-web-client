// Pure-DOM tabbed Live World Clock, Weather, Regions & Buildout Area panel (R35).
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps,
// zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'clock', label: 'World Clock & Sky' }),
  Object.freeze({ id: 'weather', label: 'Weather' }),
  Object.freeze({ id: 'regions', label: 'Regions & Buildouts' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function removeAttr(node, name) {
  if (typeof node.removeAttribute === 'function') {
    node.removeAttribute(name);
  }
}

function setHidden(node, hidden) {
  const flag = Boolean(hidden);
  node.hidden = flag;
  if (flag) {
    setAttr(node, 'hidden', '');
    setAttr(node, 'aria-hidden', 'true');
  } else {
    removeAttr(node, 'hidden');
    removeAttr(node, 'aria-hidden');
  }
}

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function fmtNum(v, digits = 2) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '0.00';
}

function fmtPct(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '0%';
  const clamped = Math.max(0, Math.min(1, v));
  return `${Math.round(clamped * 100)}%`;
}

function makeLabeledRow(doc, labelText, rowClass = 'parity-wcr-row') {
  const row = makeEl(doc, 'div', rowClass);
  const label = makeEl(doc, 'span', 'parity-wcr-label', labelText);
  const value = makeEl(doc, 'span', 'parity-wcr-value', '');
  row.appendChild(label);
  row.appendChild(value);
  return { row, value };
}

function makeMeterRow(doc, labelText) {
  const row = makeEl(doc, 'div', 'parity-wcr-meter-row');
  const label = makeEl(doc, 'span', 'parity-wcr-label', labelText);
  const track = makeEl(doc, 'div', 'parity-wcr-meter-track');
  const fill = makeEl(doc, 'div', 'parity-wcr-meter-fill');
  if (fill.style) fill.style.width = '0%';
  track.appendChild(fill);
  const value = makeEl(doc, 'span', 'parity-wcr-value', '0%');
  row.appendChild(label);
  row.appendChild(track);
  row.appendChild(value);
  return { row, fill, value };
}

function formatRegionFlags(region) {
  if (!region || typeof region !== 'object') return '';
  const flags = [];
  if (region.pvp) flags.push('PvP');
  flags.push(region.buildable ? 'Buildable' : 'No-Build');
  if (region.spawnable) flags.push('Spawnable');
  if (region.mission) flags.push('Mission');
  if (region.municipal) flags.push('Municipal');
  if (region.geographical) flags.push('Geo');
  return flags.join(', ');
}

function formatRegionSummary(region) {
  if (!region || typeof region !== 'object') return '';
  const coords = region.shape === 'rect'
    ? `rect (${fmtNum(region.bounds?.minX, 1)}, ${fmtNum(region.bounds?.minZ, 1)}) -> (${fmtNum(region.bounds?.maxX, 1)}, ${fmtNum(region.bounds?.maxZ, 1)})`
    : `circle (${fmtNum(region.worldX, 1)}, ${fmtNum(region.worldZ, 1)}) r=${fmtNum(region.radius, 1)}`;
  const diff = `diff ${region.minDifficulty ?? 0}-${region.maxDifficulty ?? 0}`;
  return `${region.name} [${region.planet}] | ${coords} | ${formatRegionFlags(region)} | ${diff}`;
}

function formatBuildoutSummary(area) {
  if (!area || typeof area !== 'object') return '';
  const b = area.bounds && typeof area.bounds === 'object' ? area.bounds : {};
  const boundsStr = `(${fmtNum(b.minX, 1)}, ${fmtNum(b.minZ, 1)}) -> (${fmtNum(b.maxX, 1)}, ${fmtNum(b.maxZ, 1)})`;
  return `${area.scene}:${area.area} | ${boundsStr} | srv:${area.serverRowCount ?? 0} cli:${area.clientRowCount ?? 0}`;
}

export function mountWorldClockRegionsPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountWorldClockRegionsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountWorldClockRegionsPanel requires a runtime instance');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountWorldClockRegionsPanel requires a valid DOM document');
  }

  let destroyed = false;
  let activeTab = 'clock';
  let unsubscribe = null;
  const listeners = [];
  const tabButtons = new Map();
  const tabPanels = new Map();

  function listen(target, event, handler) {
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  const el = makeEl(doc, 'section', 'parity-world-clock-regions-panel');
  setData(el, 'parityFeature', 'world-clock-regions');
  setAttr(el, 'data-parity-feature', 'world-clock-regions');

  // Header
  const header = makeEl(doc, 'header', 'parity-wcr-header');
  const title = makeEl(doc, 'h2', 'parity-wcr-title', 'World Clock, Weather, Regions & Buildouts');
  const planetBadge = makeEl(doc, 'span', 'parity-wcr-planet-badge', '');
  header.appendChild(title);
  header.appendChild(planetBadge);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'parity-wcr-tabs');
  setAttr(tabBar, 'role', 'tablist');
  el.appendChild(tabBar);

  function selectTab(tabId) {
    if (destroyed) return;
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
      btn.className = selected ? 'parity-wcr-tab is-active' : 'parity-wcr-tab';
    }
    for (const [id, panel] of tabPanels.entries()) {
      setHidden(panel, id !== activeTab);
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-wcr-tab', def.label);
    btn.type = 'button';
    setData(btn, 'tab', def.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'data-tab', def.id);
    listen(btn, 'click', () => selectTab(def.id));
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', `parity-wcr-tabpanel parity-wcr-tabpanel-${def.id}`);
    setData(panel, 'tabPanel', def.id);
    setAttr(panel, 'role', 'tabpanel');
    setAttr(panel, 'data-tab-panel', def.id);
    tabPanels.set(def.id, panel);
    el.appendChild(panel);
  }

  // -------------------------------------------------------------------------
  // Tab 1: World Clock & Sky
  // -------------------------------------------------------------------------
  const clockPanel = tabPanels.get('clock');
  const clockTimeRow = makeLabeledRow(doc, 'Game Time:');
  const clockPhaseRow = makeLabeledRow(doc, 'Phase:');
  const clockEpochRow = makeLabeledRow(doc, 'Server Epoch:');
  const clockCycleRow = makeLabeledRow(doc, 'Cycle / Ratio:');
  const clockLockRow = makeLabeledRow(doc, 'Clock Lock:');
  const clockProfileRow = makeLabeledRow(doc, 'Render Profile:');

  clockPanel.appendChild(clockTimeRow.row);
  clockPanel.appendChild(clockPhaseRow.row);
  clockPanel.appendChild(clockEpochRow.row);
  clockPanel.appendChild(clockCycleRow.row);
  clockPanel.appendChild(clockLockRow.row);
  clockPanel.appendChild(clockProfileRow.row);

  // Sun phase gauge
  const gaugeWrap = makeEl(doc, 'div', 'parity-wcr-sun-gauge');
  setData(gaugeWrap, 'gauge', 'sun-phase');
  setAttr(gaugeWrap, 'data-gauge', 'sun-phase');
  const gaugeLabel = makeEl(doc, 'div', 'parity-wcr-sun-gauge-label', 'Sun Phase Gauge');
  const gaugeTrack = makeEl(doc, 'div', 'parity-wcr-sun-track');
  const gaugeFill = makeEl(doc, 'div', 'parity-wcr-sun-fill');
  const gaugeMarker = makeEl(doc, 'div', 'parity-wcr-sun-marker');
  setAttr(gaugeMarker, 'data-sun-marker', 'true');
  if (gaugeFill.style) gaugeFill.style.width = '0%';
  if (gaugeMarker.style) gaugeMarker.style.left = '0%';
  gaugeTrack.appendChild(gaugeFill);
  gaugeTrack.appendChild(gaugeMarker);
  const gaugeReadout = makeEl(doc, 'div', 'parity-wcr-sun-readout', '');
  gaugeWrap.appendChild(gaugeLabel);
  gaugeWrap.appendChild(gaugeTrack);
  gaugeWrap.appendChild(gaugeReadout);
  clockPanel.appendChild(gaugeWrap);

  const solarAzimuthRow = makeLabeledRow(doc, 'Solar Azimuth:');
  const solarIntensityRow = makeLabeledRow(doc, 'Solar Intensity:');
  clockPanel.appendChild(solarAzimuthRow.row);
  clockPanel.appendChild(solarIntensityRow.row);

  const moonsHeading = makeEl(doc, 'h3', 'parity-wcr-subheading', 'Moons');
  const moonsList = makeEl(doc, 'ul', 'parity-wcr-list parity-wcr-moons');
  clockPanel.appendChild(moonsHeading);
  clockPanel.appendChild(moonsList);

  // -------------------------------------------------------------------------
  // Tab 2: Weather
  // -------------------------------------------------------------------------
  const weatherPanel = tabPanels.get('weather');
  const weatherIndexRow = makeLabeledRow(doc, 'Weather:');
  const weatherTransitionRow = makeLabeledRow(doc, 'Transition:');
  const weatherWindRow = makeLabeledRow(doc, 'Wind Vector:');
  const weatherTargetWindRow = makeLabeledRow(doc, 'Target Wind:');
  const weatherSpeedRow = makeLabeledRow(doc, 'Wind Speed:');
  const weatherHeadingRow = makeLabeledRow(doc, 'Wind Heading:');

  const cloudMeter = makeMeterRow(doc, 'Cloud:');
  const rainMeter = makeMeterRow(doc, 'Rain:');
  const fogMeter = makeMeterRow(doc, 'Fog:');

  weatherPanel.appendChild(weatherIndexRow.row);
  weatherPanel.appendChild(weatherTransitionRow.row);
  weatherPanel.appendChild(cloudMeter.row);
  weatherPanel.appendChild(rainMeter.row);
  weatherPanel.appendChild(fogMeter.row);
  weatherPanel.appendChild(weatherWindRow.row);
  weatherPanel.appendChild(weatherTargetWindRow.row);
  weatherPanel.appendChild(weatherSpeedRow.row);
  weatherPanel.appendChild(weatherHeadingRow.row);

  // -------------------------------------------------------------------------
  // Tab 3: Regions & Buildouts
  // -------------------------------------------------------------------------
  const regionsPanel = tabPanels.get('regions');
  const querySection = makeEl(doc, 'div', 'parity-wcr-query');
  const queryHeading = makeEl(doc, 'h3', 'parity-wcr-subheading', 'Point Hit-Test');
  const queryForm = makeEl(doc, 'form', 'parity-wcr-query-form');

  const inputX = makeEl(doc, 'input', 'parity-wcr-input-x');
  inputX.type = 'number';
  inputX.name = 'queryX';
  inputX.step = 'any';
  inputX.value = '0';
  setAttr(inputX, 'aria-label', 'Query X');

  const inputZ = makeEl(doc, 'input', 'parity-wcr-input-z');
  inputZ.type = 'number';
  inputZ.name = 'queryZ';
  inputZ.step = 'any';
  inputZ.value = '0';
  setAttr(inputZ, 'aria-label', 'Query Z');

  const queryBtn = makeEl(doc, 'button', 'parity-wcr-query-btn', 'Query Point');
  queryBtn.type = 'submit';
  setAttr(queryBtn, 'data-action', 'query-point');

  const queryResult = makeEl(doc, 'div', 'parity-wcr-query-result', 'No query run yet.');
  setAttr(queryResult, 'data-query-result', 'true');

  queryForm.appendChild(makeEl(doc, 'span', 'parity-wcr-label', 'X'));
  queryForm.appendChild(inputX);
  queryForm.appendChild(makeEl(doc, 'span', 'parity-wcr-label', 'Z'));
  queryForm.appendChild(inputZ);
  queryForm.appendChild(queryBtn);
  querySection.appendChild(queryHeading);
  querySection.appendChild(queryForm);
  querySection.appendChild(queryResult);
  regionsPanel.appendChild(querySection);

  const regionsHeading = makeEl(doc, 'h3', 'parity-wcr-subheading', 'Regions (0)');
  const regionsList = makeEl(doc, 'ul', 'parity-wcr-list parity-wcr-regions');
  regionsPanel.appendChild(regionsHeading);
  regionsPanel.appendChild(regionsList);

  const buildoutsHeading = makeEl(doc, 'h3', 'parity-wcr-subheading', 'Buildout Areas (0)');
  const buildoutsList = makeEl(doc, 'ul', 'parity-wcr-list parity-wcr-buildouts');
  regionsPanel.appendChild(buildoutsHeading);
  regionsPanel.appendChild(buildoutsList);

  function renderQueryResult(query) {
    if (!query || typeof query !== 'object') {
      queryResult.textContent = 'No query run yet.';
      return;
    }
    if (query.valid === false) {
      queryResult.textContent = 'Invalid coordinates (finite numbers required).';
      return;
    }
    const regionNames = Array.isArray(query.regions)
      ? query.regions.filter((r) => r && typeof r === 'object').map((r) => r.name).join(', ')
      : '';
    const areaNames = Array.isArray(query.buildoutAreas)
      ? query.buildoutAreas.filter((a) => a && typeof a === 'object').map((a) => `${a.scene}:${a.area}`).join(', ')
      : '';
    const exc = query.exclusion && typeof query.exclusion === 'object' ? query.exclusion : {};
    const nodeCount = Array.isArray(query.nearbyBuildoutNodes)
      ? query.nearbyBuildoutNodes.length
      : 0;
    const parts = [
      `(${fmtNum(query.x, 1)}, ${fmtNum(query.z, 1)})`,
      `Regions: ${regionNames || 'none'}`,
      `Excluded: ${exc.excluded ? 'yes' : 'no'}`,
      `Blocked: ${exc.blocked ? 'yes' : 'no'}`,
      `Buildouts: ${areaNames || 'none'}`,
      `Nearby nodes: ${nodeCount}`,
    ];
    queryResult.textContent = parts.join(' | ');
  }

  function handleQuerySubmit(event) {
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    if (destroyed) return;
    const x = Number(inputX.value);
    const z = Number(inputZ.value);
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      queryResult.textContent = 'Invalid coordinates (finite numbers required).';
      return;
    }
    if (typeof runtime.queryPoint === 'function') {
      const result = runtime.queryPoint(x, z);
      renderQueryResult(result);
    }
  }

  listen(queryForm, 'submit', handleQuerySubmit);
  listen(queryBtn, 'click', (event) => {
    // Allow click-only mock DOM tests without form submit dispatch.
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    handleQuerySubmit(event);
  });

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;

    const planet = typeof snapshot.planet === 'string' ? snapshot.planet : 'unknown';
    planetBadge.textContent = planet;

    // Tab 1: Clock & Sky
    const clock = snapshot.clock && typeof snapshot.clock === 'object' ? snapshot.clock : {};
    const sky = snapshot.sky && typeof snapshot.sky === 'object' ? snapshot.sky : {};
    const solar = sky.solar && typeof sky.solar === 'object' ? sky.solar : {};
    const ratio = typeof clock.timeRatio === 'number' && Number.isFinite(clock.timeRatio)
      ? Math.max(0, Math.min(1, clock.timeRatio))
      : 0;
    const ratioPct = `${Math.round(ratio * 1000) / 10}%`;

    clockTimeRow.value.textContent = `${clock.formattedTime ?? '--:--'} (t=${clock.serverTimeSeconds ?? clock.timeSeconds ?? 0}s)`;
    clockPhaseRow.value.textContent = `${clock.phase ?? (clock.isDay ? 'day' : 'night')} (${clock.isDay ? 'Day' : 'Night'})`;
    clockEpochRow.value.textContent = clock.epochSeconds === null || clock.epochSeconds === undefined
      ? 'unset'
      : String(Math.round(clock.epochSeconds));
    clockCycleRow.value.textContent = `${fmtNum(clock.cycleSeconds ?? 0, 0)}s (${ratioPct})`;
    clockLockRow.value.textContent = clock.locked ? 'Locked' : 'Live';
    clockProfileRow.value.textContent = clock.renderSettings?.mode ?? 'historical';

    if (gaugeFill.style) gaugeFill.style.width = ratioPct;
    if (gaugeMarker.style) gaugeMarker.style.left = ratioPct;
    setAttr(gaugeWrap, 'aria-valuenow', ratioPct);
    setData(gaugeWrap, 'phase', clock.phase ?? 'night');
    gaugeReadout.textContent = `Phase: ${clock.phase ?? 'night'} | Ratio: ${ratioPct} | Elevation: ${fmtNum(solar.elevationDeg ?? 0, 1)}°`;

    solarAzimuthRow.value.textContent = `${fmtNum(solar.azimuthDeg ?? 0, 1)}°`;
    solarIntensityRow.value.textContent = fmtPct(solar.intensity ?? 0);

    clearChildren(moonsList);
    const moons = Array.isArray(sky.moons) ? sky.moons : [];
    if (moons.length === 0) {
      moonsList.appendChild(makeEl(doc, 'li', 'parity-wcr-empty', 'No moons configured.'));
    } else {
      for (const moon of moons) {
        if (!moon || typeof moon !== 'object') continue;
        const text = `${moon.name ?? moon.id}: ${moon.phaseLabel ?? 'Unknown'} (${fmtPct(moon.illumination ?? 0)}) | elev ${fmtNum(moon.elevationDeg ?? 0, 1)}° | ${moon.visible ? 'Above horizon' : 'Below horizon'}`;
        moonsList.appendChild(makeEl(doc, 'li', 'parity-wcr-moon-item', text));
      }
    }

    // Tab 2: Weather
    const weather = snapshot.weather && typeof snapshot.weather === 'object' ? snapshot.weather : {};
    weatherIndexRow.value.textContent = `${weather.label ?? 'Clear'} (#${weather.index ?? 0})`;
    weatherTransitionRow.value.textContent = fmtPct(weather.transitionProgress ?? 1);
    const cloudPct = fmtPct(weather.cloud ?? 0);
    const rainPct = fmtPct(weather.rain ?? 0);
    const fogPct = fmtPct(weather.fog ?? 0);
    if (cloudMeter.fill.style) cloudMeter.fill.style.width = cloudPct;
    cloudMeter.value.textContent = cloudPct;
    if (rainMeter.fill.style) rainMeter.fill.style.width = rainPct;
    rainMeter.value.textContent = rainPct;
    if (fogMeter.fill.style) fogMeter.fill.style.width = fogPct;
    fogMeter.value.textContent = fogPct;

    const wind = weather.wind && typeof weather.wind === 'object' ? weather.wind : {};
    const tWind = weather.targetWind && typeof weather.targetWind === 'object' ? weather.targetWind : {};
    weatherWindRow.value.textContent = `(${fmtNum(wind.x, 2)}, ${fmtNum(wind.y, 2)}, ${fmtNum(wind.z, 2)})`;
    weatherTargetWindRow.value.textContent = `(${fmtNum(tWind.x, 2)}, ${fmtNum(tWind.y, 2)}, ${fmtNum(tWind.z, 2)})`;
    weatherSpeedRow.value.textContent = `${fmtNum(weather.windSpeed ?? 0, 2)} m/s`;
    weatherHeadingRow.value.textContent = `${fmtNum(weather.windHeadingDeg ?? 0, 1)}°`;

    // Tab 3: Regions & Buildouts
    const regions = Array.isArray(snapshot.regions) ? snapshot.regions : [];
    regionsHeading.textContent = `Regions (${regions.length})`;
    clearChildren(regionsList);
    if (regions.length === 0) {
      regionsList.appendChild(makeEl(doc, 'li', 'parity-wcr-empty', 'No regions registered.'));
    } else {
      for (const region of regions) {
        if (!region || typeof region !== 'object') continue;
        const li = makeEl(doc, 'li', 'parity-wcr-region-item', formatRegionSummary(region));
        setData(li, 'regionKey', region.key ?? '');
        regionsList.appendChild(li);
      }
    }

    const areas = Array.isArray(snapshot.buildoutAreas) ? snapshot.buildoutAreas : [];
    buildoutsHeading.textContent = `Buildout Areas (${areas.length})`;
    clearChildren(buildoutsList);
    if (areas.length === 0) {
      buildoutsList.appendChild(makeEl(doc, 'li', 'parity-wcr-empty', 'No buildout areas registered.'));
    } else {
      for (const area of areas) {
        if (!area || typeof area !== 'object') continue;
        const li = makeEl(doc, 'li', 'parity-wcr-buildout-item', formatBuildoutSummary(area));
        setData(li, 'areaKey', area.key ?? '');
        buildoutsList.appendChild(li);
      }
    }

    if (snapshot.lastQuery && typeof snapshot.lastQuery === 'object') {
      renderQueryResult(snapshot.lastQuery);
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (let i = 0; i < listeners.length; i += 1) {
      const { target, event, handler } = listeners[i];
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  selectTab('clock');
  container.appendChild(el);

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  return Object.freeze({ el, update, destroy });
}
