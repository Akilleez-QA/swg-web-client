// Pure-DOM Fishing Minigame, Cast Tension & Trophy Records panel.
// Zero external dependencies, zero unsafe HTML/script sinks, works in both real
// browsers and minimal mock DOM environments.

const TABS = [
  { id: 'spot', label: 'Fishing Spot' },
  { id: 'trophies', label: 'Trophy Records' },
  { id: 'tackle', label: 'Tackle Box' },
];

const ACTION_BUTTONS = [
  { action: 'tug_up', label: 'Tug Up' },
  { action: 'tug_left', label: 'Tug Left' },
  { action: 'tug_right', label: 'Tug Right' },
  { action: 'small_reel', label: 'Small Reel' },
  { action: 'stop', label: 'Stop' },
];

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function num(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function mountFishingMinigamePanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountFishingMinigamePanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountFishingMinigamePanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountFishingMinigamePanel requires a fishing-minigame runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'spot';
  let latestSnapshot = null;
  const staticListeners = [];
  const dynamicListeners = new Map();

  function trackStatic(node, event, handler) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      staticListeners.push({ node, event, handler });
    }
  }

  function clearDynamic(scope) {
    const list = dynamicListeners.get(scope);
    if (!list) return;
    for (const item of list) {
      item.node.removeEventListener?.(item.event, item.handler);
    }
    list.length = 0;
  }

  function trackDynamic(scope, node, event, handler) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    let list = dynamicListeners.get(scope);
    if (!list) {
      list = [];
      dynamicListeners.set(scope, list);
    }
    list.push({ node, event, handler });
  }

  function runSafe(fn) {
    try {
      const result = fn();
      setFeedback('', false);
      if (result && typeof result === 'object' && 'state' in result) {
        update(result);
      }
    } catch (err) {
      setFeedback(err?.message ?? 'Action failed', true);
    }
  }

  const root = makeEl(doc, 'section', 'parity-fishing-minigame-panel');
  if (!root.dataset) root.dataset = {};
  root.dataset.parityFeature = 'fishing-minigame';

  // Header
  const header = makeEl(doc, 'header', 'pfm-header');
  header.appendChild(makeEl(doc, 'h2', 'pfm-title', options.title ?? 'Fishing Minigame'));
  const statusEl = makeEl(doc, 'span', 'pfm-status', 'idle');
  if (!statusEl.dataset) statusEl.dataset = {};
  statusEl.dataset.role = 'status';
  header.appendChild(statusEl);
  root.appendChild(header);

  // Feedback banner
  const feedbackEl = makeEl(doc, 'div', 'pfm-feedback', '');
  if (!feedbackEl.dataset) feedbackEl.dataset = {};
  feedbackEl.dataset.role = 'feedback';
  root.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    if (feedbackEl.dataset) feedbackEl.dataset.kind = isError ? 'error' : 'info';
  }

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pfm-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    activeTab = tabId;
    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      if (btn.dataset) btn.dataset.active = selected ? 'true' : 'false';
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels) {
      panel.hidden = id !== activeTab;
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pfm-tab-btn', tab.label);
    btn.type = 'button';
    if (!btn.dataset) btn.dataset = {};
    btn.dataset.tab = tab.id;
    setAttr(btn, 'role', 'tab');
    trackStatic(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Tab 1: Fishing Spot
  const spotPanel = makeEl(doc, 'div', 'pfm-panel pfm-panel-spot');
  if (!spotPanel.dataset) spotPanel.dataset = {};
  spotPanel.dataset.panel = 'spot';
  setAttr(spotPanel, 'role', 'tabpanel');

  const eventBanner = makeEl(doc, 'div', 'pfm-event', 'Ready to cast.');
  if (!eventBanner.dataset) eventBanner.dataset = {};
  eventBanner.dataset.role = 'event';
  spotPanel.appendChild(eventBanner);

  const hintEl = makeEl(doc, 'div', 'pfm-hint', 'Expected Action: none');
  if (!hintEl.dataset) hintEl.dataset = {};
  hintEl.dataset.role = 'hint';
  spotPanel.appendChild(hintEl);

  // Tension Gauge
  const tensionWrap = makeEl(doc, 'div', 'pfm-gauge-wrap');
  const tensionLabel = makeEl(doc, 'div', 'pfm-gauge-label', 'Line Tension: 0 / 100');
  if (!tensionLabel.dataset) tensionLabel.dataset = {};
  tensionLabel.dataset.role = 'tension-label';
  const tensionTrack = makeEl(doc, 'div', 'pfm-gauge-track');
  const tensionBar = makeEl(doc, 'div', 'pfm-gauge-fill pfm-tension-fill', '');
  if (!tensionBar.dataset) tensionBar.dataset = {};
  tensionBar.dataset.role = 'tension-bar';
  setAttr(tensionBar, 'role', 'progressbar');
  setAttr(tensionBar, 'aria-valuemin', 0);
  setAttr(tensionBar, 'aria-valuemax', 100);
  setAttr(tensionBar, 'aria-valuenow', 0);
  tensionTrack.appendChild(tensionBar);
  tensionWrap.appendChild(tensionLabel);
  tensionWrap.appendChild(tensionTrack);
  spotPanel.appendChild(tensionWrap);

  // Reel Progress Gauge
  const reelWrap = makeEl(doc, 'div', 'pfm-gauge-wrap');
  const reelLabel = makeEl(doc, 'div', 'pfm-gauge-label', 'Reel Progress: 0 / 100');
  if (!reelLabel.dataset) reelLabel.dataset = {};
  reelLabel.dataset.role = 'reel-label';
  const reelTrack = makeEl(doc, 'div', 'pfm-gauge-track');
  const reelBar = makeEl(doc, 'div', 'pfm-gauge-fill pfm-reel-fill', '');
  if (!reelBar.dataset) reelBar.dataset = {};
  reelBar.dataset.role = 'reel-bar';
  setAttr(reelBar, 'role', 'progressbar');
  setAttr(reelBar, 'aria-valuemin', 0);
  setAttr(reelBar, 'aria-valuemax', 100);
  setAttr(reelBar, 'aria-valuenow', 0);
  reelTrack.appendChild(reelBar);
  reelWrap.appendChild(reelLabel);
  reelWrap.appendChild(reelTrack);
  spotPanel.appendChild(reelWrap);

  // Cast controls
  const castRow = makeEl(doc, 'div', 'pfm-cast-row');
  const planetInput = makeEl(doc, 'input', 'pfm-input');
  planetInput.type = 'text';
  planetInput.value = 'naboo';
  planetInput.placeholder = 'planet (e.g. naboo)';
  if (!planetInput.dataset) planetInput.dataset = {};
  planetInput.dataset.field = 'planet';

  const qualityInput = makeEl(doc, 'input', 'pfm-input');
  qualityInput.type = 'number';
  qualityInput.value = '500';
  qualityInput.placeholder = 'water quality (1-1000)';
  if (!qualityInput.dataset) qualityInput.dataset = {};
  qualityInput.dataset.field = 'waterQuality';

  const castBtn = makeEl(doc, 'button', 'pfm-btn pfm-btn-primary', 'Cast Line');
  castBtn.type = 'button';
  if (!castBtn.dataset) castBtn.dataset = {};
  castBtn.dataset.action = 'cast';
  trackStatic(castBtn, 'click', () => {
    const planetVal = String(planetInput.value ?? '').trim() || 'naboo';
    const qualityVal = Number(qualityInput.value);
    runSafe(() => runtime.castLine(planetVal, qualityVal));
  });

  castRow.appendChild(planetInput);
  castRow.appendChild(qualityInput);
  castRow.appendChild(castBtn);
  spotPanel.appendChild(castRow);

  // Fishing action buttons
  const actionRow = makeEl(doc, 'div', 'pfm-actions');
  const actionBtnMap = new Map();
  for (const spec of ACTION_BUTTONS) {
    const btn = makeEl(doc, 'button', 'pfm-btn', spec.label);
    btn.type = 'button';
    if (!btn.dataset) btn.dataset = {};
    btn.dataset.action = spec.action;
    trackStatic(btn, 'click', () => {
      if (spec.action === 'stop') {
        runSafe(() => runtime.stopFishing());
      } else {
        runSafe(() => runtime.performAction(spec.action));
      }
    });
    actionBtnMap.set(spec.action, btn);
    actionRow.appendChild(btn);
  }
  spotPanel.appendChild(actionRow);

  const lastCatchEl = makeEl(doc, 'div', 'pfm-last-catch', 'No catch yet.');
  if (!lastCatchEl.dataset) lastCatchEl.dataset = {};
  lastCatchEl.dataset.role = 'last-catch';
  spotPanel.appendChild(lastCatchEl);

  const historyList = makeEl(doc, 'ul', 'pfm-history');
  if (!historyList.dataset) historyList.dataset = {};
  historyList.dataset.role = 'history';
  spotPanel.appendChild(historyList);

  tabPanels.set('spot', spotPanel);
  root.appendChild(spotPanel);

  // Tab 2: Trophy Records
  const trophiesPanel = makeEl(doc, 'div', 'pfm-panel pfm-panel-trophies');
  if (!trophiesPanel.dataset) trophiesPanel.dataset = {};
  trophiesPanel.dataset.panel = 'trophies';
  setAttr(trophiesPanel, 'role', 'tabpanel');

  const statsSummary = makeEl(doc, 'div', 'pfm-stats-summary', '');
  if (!statsSummary.dataset) statsSummary.dataset = {};
  statsSummary.dataset.role = 'stats-summary';
  trophiesPanel.appendChild(statsSummary);

  const highlightsEl = makeEl(doc, 'div', 'pfm-highlights', '');
  if (!highlightsEl.dataset) highlightsEl.dataset = {};
  highlightsEl.dataset.role = 'highlights';
  trophiesPanel.appendChild(highlightsEl);

  const trophyList = makeEl(doc, 'ul', 'pfm-trophy-list');
  if (!trophyList.dataset) trophyList.dataset = {};
  trophyList.dataset.role = 'trophy-list';
  trophiesPanel.appendChild(trophyList);

  tabPanels.set('trophies', trophiesPanel);
  root.appendChild(trophiesPanel);

  // Tab 3: Tackle Box
  const tacklePanel = makeEl(doc, 'div', 'pfm-panel pfm-panel-tackle');
  if (!tacklePanel.dataset) tacklePanel.dataset = {};
  tacklePanel.dataset.panel = 'tackle';
  setAttr(tacklePanel, 'role', 'tabpanel');

  const equippedRodEl = makeEl(doc, 'div', 'pfm-equipped-rod', '');
  if (!equippedRodEl.dataset) equippedRodEl.dataset = {};
  equippedRodEl.dataset.role = 'equipped-rod';
  tacklePanel.appendChild(equippedRodEl);

  const equippedBaitEl = makeEl(doc, 'div', 'pfm-equipped-bait', '');
  if (!equippedBaitEl.dataset) equippedBaitEl.dataset = {};
  equippedBaitEl.dataset.role = 'equipped-bait';
  tacklePanel.appendChild(equippedBaitEl);

  const rodPresetList = makeEl(doc, 'div', 'pfm-rod-presets');
  if (!rodPresetList.dataset) rodPresetList.dataset = {};
  rodPresetList.dataset.role = 'rod-presets';
  tacklePanel.appendChild(rodPresetList);

  const baitPresetList = makeEl(doc, 'div', 'pfm-bait-presets');
  if (!baitPresetList.dataset) baitPresetList.dataset = {};
  baitPresetList.dataset.role = 'bait-presets';
  tacklePanel.appendChild(baitPresetList);

  const resetBtn = makeEl(doc, 'button', 'pfm-btn pfm-btn-danger', 'Reset Records');
  resetBtn.type = 'button';
  if (!resetBtn.dataset) resetBtn.dataset = {};
  resetBtn.dataset.action = 'reset';
  trackStatic(resetBtn, 'click', () => runSafe(() => runtime.reset()));
  tacklePanel.appendChild(resetBtn);

  tabPanels.set('tackle', tacklePanel);
  root.appendChild(tacklePanel);

  function update(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    latestSnapshot = snapshot;

    const state = String(snapshot.state ?? 'idle');
    statusEl.textContent = state;
    if (statusEl.dataset) statusEl.dataset.state = state;

    eventBanner.textContent = String(snapshot.lastEvent ?? '');
    hintEl.textContent = snapshot.expectedAction
      ? `Expected Action: ${snapshot.expectedAction}`
      : 'Expected Action: none';

    const tension = Math.max(0, Math.min(100, num(snapshot.tension, 0)));
    tensionLabel.textContent = `Line Tension: ${Math.round(tension)} / 100`;
    setAttr(tensionBar, 'aria-valuenow', Math.round(tension));
    if (tensionBar.dataset) {
      tensionBar.dataset.tension = String(Math.round(tension));
      tensionBar.dataset.level = tension >= 80 ? 'critical' : tension >= 55 ? 'high' : 'safe';
    }
    if (tensionBar.style) tensionBar.style.width = `${Math.round(tension)}%`;

    const reelProgress = Math.max(0, Math.min(100, num(snapshot.reelProgress, 0)));
    reelLabel.textContent = `Reel Progress: ${Math.round(reelProgress)} / 100`;
    setAttr(reelBar, 'aria-valuenow', Math.round(reelProgress));
    if (reelBar.dataset) reelBar.dataset.progress = String(Math.round(reelProgress));
    if (reelBar.style) reelBar.style.width = `${Math.round(reelProgress)}%`;

    const active = state === 'waiting' || state === 'nibble' || state === 'bite' || state === 'snagged';
    castBtn.disabled = active;
    for (const [act, btn] of actionBtnMap) {
      if (act === 'stop') {
        btn.disabled = !active;
      } else {
        btn.disabled = !active;
      }
    }

    if (isRecord(snapshot.lastCatch)) {
      const c = snapshot.lastCatch;
      lastCatchEl.textContent = `Last Catch: ${c.name} (${num(c.lengthCm)} cm, ${num(c.weightKg)} kg, ${num(c.score)} pts)`;
    } else {
      lastCatchEl.textContent = 'No catch yet.';
    }

    // History list
    clearNode(historyList);
    const items = Array.isArray(snapshot.history) ? snapshot.history.filter(isRecord).slice(-8).reverse() : [];
    for (const entry of items) {
      const li = makeEl(doc, 'li', 'pfm-history-item', `[${entry.state}] ${entry.message}`);
      historyList.appendChild(li);
    }

    // Trophies panel
    const stats = isRecord(snapshot.stats) ? snapshot.stats : {};
    statsSummary.textContent =
      `Caught: ${num(stats.totalCaught)} | Lost: ${num(stats.totalLost)} | Line Breaks: ${num(stats.lineBreaks)} | ` +
      `Collection: ${num(stats.uniqueSpeciesCount)}/${num(stats.totalSpeciesCount)} (${num(stats.completionPct)}%)`;

    clearNode(highlightsEl);
    const records = isRecord(snapshot.trophyRecords) ? snapshot.trophyRecords : {};
    if (isRecord(records.longest)) {
      highlightsEl.appendChild(
        makeEl(doc, 'div', 'pfm-highlight', `Longest: ${records.longest.name} (${num(records.longest.lengthCm)} cm)`),
      );
    }
    if (isRecord(records.heaviest)) {
      highlightsEl.appendChild(
        makeEl(doc, 'div', 'pfm-highlight', `Heaviest: ${records.heaviest.name} (${num(records.heaviest.weightKg)} kg)`),
      );
    }
    if (isRecord(records.highestScore)) {
      highlightsEl.appendChild(
        makeEl(doc, 'div', 'pfm-highlight', `Best Score: ${records.highestScore.name} (${num(records.highestScore.score)} pts)`),
      );
    }

    clearNode(trophyList);
    const speciesList = Array.isArray(records.bySpecies) ? records.bySpecies.filter(isRecord) : [];
    if (speciesList.length === 0) {
      trophyList.appendChild(makeEl(doc, 'li', 'pfm-trophy-empty', 'No trophy records yet.'));
    } else {
      for (const sp of speciesList) {
        const li = makeEl(
          doc,
          'li',
          'pfm-trophy-item',
          `${sp.name} [${sp.planet}] (${sp.rarity}) — Best ${num(sp.bestLengthCm)} cm / ${num(sp.bestWeightKg)} kg | Caught: ${num(sp.catchCount)}`,
        );
        if (!li.dataset) li.dataset = {};
        li.dataset.speciesId = String(sp.speciesId ?? '');
        trophyList.appendChild(li);
      }
    }

    // Tackle panel
    const rod = isRecord(snapshot.rod) ? snapshot.rod : {};
    const bait = isRecord(snapshot.bait) ? snapshot.bait : {};
    equippedRodEl.textContent = `Equipped Rod: ${String(rod.label ?? 'none')} (Q${num(rod.quality)})`;
    equippedBaitEl.textContent = `Equipped Bait: ${String(bait.label ?? 'none')} (Q${num(bait.quality)})`;

    clearDynamic('rod-presets');
    clearNode(rodPresetList);
    const rods = Array.isArray(snapshot.availableRods) ? snapshot.availableRods.filter(isRecord) : [];
    for (const r of rods) {
      const btn = makeEl(doc, 'button', 'pfm-preset-btn', r.label);
      btn.type = 'button';
      if (!btn.dataset) btn.dataset = {};
      btn.dataset.rodId = String(r.id);
      if (r.id === rod.id) btn.dataset.selected = 'true';
      trackDynamic('rod-presets', btn, 'click', () => runSafe(() => runtime.equipRod(r.id)));
      rodPresetList.appendChild(btn);
    }

    clearDynamic('bait-presets');
    clearNode(baitPresetList);
    const baits = Array.isArray(snapshot.availableBaits) ? snapshot.availableBaits.filter(isRecord) : [];
    for (const b of baits) {
      const btn = makeEl(doc, 'button', 'pfm-preset-btn', b.label);
      btn.type = 'button';
      if (!btn.dataset) btn.dataset = {};
      btn.dataset.baitId = String(b.id);
      if (b.id === bait.id) btn.dataset.selected = 'true';
      trackDynamic('bait-presets', btn, 'click', () => runSafe(() => runtime.setBait(b.id)));
      baitPresetList.appendChild(btn);
    }
  }

  let unsubscribe = null;
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  selectTab(activeTab);
  container.appendChild(root);
  update(runtime.getSnapshot());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (const item of staticListeners) {
      item.node.removeEventListener?.(item.event, item.handler);
    }
    staticListeners.length = 0;
    for (const scope of dynamicListeners.keys()) {
      clearDynamic(scope);
    }
    dynamicListeners.clear();
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
    latestSnapshot = null;
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
