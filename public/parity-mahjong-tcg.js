// Pure-DOM tabbed panel for Live Tabletop Mahjong, TCG Deck Builder & Booster Packs.
// Zero unsafe HTML/JS sinks, zero external dependencies, works in browsers and
// minimal mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'mahjong', label: 'Mahjong Board' }),
  Object.freeze({ id: 'tcg', label: 'TCG Deck Builder' }),
  Object.freeze({ id: 'packs', label: 'Booster Packs' }),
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

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatBreakdown(obj) {
  if (!isRecord(obj)) return 'none';
  const keys = Object.keys(obj);
  if (keys.length === 0) return 'none';
  return keys.map((k) => `${k}: ${obj[k]}`).join(', ');
}

export function mountMahjongTcgPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountMahjongTcgPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountMahjongTcgPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountMahjongTcgPanel requires a mahjong/tcg runtime');
  }

  const staticBindings = [];
  const scopedBindings = [];
  const bind = (node, type, fn, scope = null) => {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    if (scope) scopedBindings.push({ node, type, fn, scope });
    else staticBindings.push({ node, type, fn });
  };
  const clearScoped = (scope) => {
    for (let i = scopedBindings.length - 1; i >= 0; i -= 1) {
      const b = scopedBindings[i];
      if (b.scope === scope) {
        if (typeof b.node.removeEventListener === 'function') {
          b.node.removeEventListener(b.type, b.fn);
        }
        scopedBindings.splice(i, 1);
      }
    }
  };

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'mahjong';
  let lastSnapshot = runtime.getSnapshot();
  let statusMessage = '';
  let packFeedback = '';

  // Root element
  const el = makeEl(doc, 'div', 'parity-mahjong-tcg-panel');
  setData(el, 'parityFeature', 'mahjong-tcg');
  setAttr(el, 'data-parity-feature', 'mahjong-tcg');

  // Header
  const header = makeEl(doc, 'header', 'pmt-header');
  header.appendChild(makeEl(doc, 'h2', 'pmt-title', options.title ?? 'Tabletop Mahjong & SWG TCG'));
  const summaryBadge = makeEl(doc, 'span', 'pmt-summary-badge', '');
  header.appendChild(summaryBadge);
  el.appendChild(header);

  // Tabs
  const tabBar = makeEl(doc, 'div', 'pmt-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', `pmt-tab pmt-tab-${tab.id}`, tab.label);
    btn.type = 'button';
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tabId', tab.id);
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);

    const panel = makeEl(doc, 'section', `pmt-panel pmt-panel-${tab.id}`);
    setAttr(panel, 'role', 'tabpanel');
    setData(panel, 'tabPanel', tab.id);
    tabPanels.set(tab.id, panel);
  }
  el.appendChild(tabBar);

  // --- Tab 1: Mahjong Board ---
  const mahjongPanel = tabPanels.get('mahjong');
  const mjControls = makeEl(doc, 'div', 'pmt-mj-controls');
  const mjStats = makeEl(doc, 'span', 'pmt-mj-stats', '');
  const hintBtn = makeEl(doc, 'button', 'pmt-btn-hint', 'Hint');
  hintBtn.type = 'button';
  const undoBtn = makeEl(doc, 'button', 'pmt-btn-undo', 'Undo');
  undoBtn.type = 'button';
  const mjResetBtn = makeEl(doc, 'button', 'pmt-btn-reset', 'Reset');
  mjResetBtn.type = 'button';
  mjControls.appendChild(hintBtn);
  mjControls.appendChild(undoBtn);
  mjControls.appendChild(mjResetBtn);
  mjControls.appendChild(mjStats);
  const mjStatusLine = makeEl(doc, 'div', 'pmt-mj-status', '');
  const mjBoard = makeEl(doc, 'div', 'pmt-mj-board');
  mahjongPanel.appendChild(mjControls);
  mahjongPanel.appendChild(mjStatusLine);
  mahjongPanel.appendChild(mjBoard);
  el.appendChild(mahjongPanel);

  // --- Tab 2: TCG Deck Builder ---
  const tcgPanel = tabPanels.get('tcg');
  const tcgTop = makeEl(doc, 'div', 'pmt-tcg-top');
  const deckBadge = makeEl(doc, 'span', 'pmt-deck-badge', '');
  const startDraftBtn = makeEl(doc, 'button', 'pmt-btn-draft', 'Start Draft');
  startDraftBtn.type = 'button';
  const validateBtn = makeEl(doc, 'button', 'pmt-btn-validate', 'Validate Deck');
  validateBtn.type = 'button';
  tcgTop.appendChild(deckBadge);
  tcgTop.appendChild(startDraftBtn);
  tcgTop.appendChild(validateBtn);
  const tcgBreakdown = makeEl(doc, 'div', 'pmt-tcg-breakdown', '');
  const tcgErrors = makeEl(doc, 'div', 'pmt-tcg-errors', '');
  const tcgCatalog = makeEl(doc, 'div', 'pmt-tcg-catalog');
  tcgPanel.appendChild(tcgTop);
  tcgPanel.appendChild(tcgBreakdown);
  tcgPanel.appendChild(tcgErrors);
  tcgPanel.appendChild(tcgCatalog);
  el.appendChild(tcgPanel);

  // --- Tab 3: Booster Packs ---
  const packsPanel = tabPanels.get('packs');
  const packControls = makeEl(doc, 'div', 'pmt-pack-controls');
  const packInput = makeEl(doc, 'input', 'pmt-pack-input');
  packInput.type = 'text';
  packInput.placeholder = 'pack_id';
  setAttr(packInput, 'aria-label', 'Booster Pack ID');
  const openPackBtn = makeEl(doc, 'button', 'pmt-btn-open-pack', 'Open Pack');
  openPackBtn.type = 'button';
  packControls.appendChild(packInput);
  packControls.appendChild(openPackBtn);
  const packFeedbackEl = makeEl(doc, 'div', 'pmt-pack-feedback', '');
  const packSummaryEl = makeEl(doc, 'div', 'pmt-pack-summary', '');
  const packHistoryEl = makeEl(doc, 'div', 'pmt-pack-history');
  packsPanel.appendChild(packControls);
  packsPanel.appendChild(packFeedbackEl);
  packsPanel.appendChild(packSummaryEl);
  packsPanel.appendChild(packHistoryEl);
  el.appendChild(packsPanel);

  function syncTabs() {
    for (const tab of TABS) {
      const active = tab.id === activeTab;
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      if (btn) {
        setAttr(btn, 'aria-selected', active ? 'true' : 'false');
        setData(btn, 'active', active ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !active;
      }
    }
  }

  function renderMahjong(snap) {
    const mj = isRecord(snap?.mahjong) ? snap.mahjong : {};
    const remaining = mj.remainingTiles ?? 0;
    const total = mj.totalTiles ?? 0;
    const freeCount = Array.isArray(mj.freeTileIds) ? mj.freeTileIds.length : 0;
    const legalCount = Array.isArray(mj.legalPairs) ? mj.legalPairs.length : 0;
    const score = mj.score ?? 0;
    const status = mj.status ?? 'idle';

    mjStats.textContent = `${status} · ${remaining}/${total} left · ${freeCount} free · ${legalCount} pairs · score ${score}`;
    undoBtn.disabled = (mj.undoDepth ?? 0) === 0;
    hintBtn.disabled = legalCount === 0;

    if (isRecord(mj.activeHint)) {
      mjStatusLine.textContent = `Hint: ${mj.activeHint.idA} + ${mj.activeHint.idB}`;
    } else if (statusMessage) {
      mjStatusLine.textContent = statusMessage;
    } else {
      mjStatusLine.textContent = mj.boardName ? `${mj.boardName} (${status})` : 'No board loaded';
    }

    clearScoped('mahjong');
    clearNode(mjBoard);

    const tileList = Array.isArray(mj.tiles) ? mj.tiles.filter(isRecord) : [];
    const hintIds = isRecord(mj.activeHint) ? new Set([mj.activeHint.idA, mj.activeHint.idB]) : new Set();

    for (let i = 0; i < tileList.length; i += 1) {
      const tile = tileList[i];
      if (tile.removed) continue;
      const btn = makeEl(doc, 'button', 'pmt-tile-btn', `${tile.label} [z${tile.z}]`);
      btn.type = 'button';
      setData(btn, 'tileId', tile.id);
      setData(btn, 'free', tile.free ? 'true' : 'false');
      setData(btn, 'selected', tile.selected ? 'true' : 'false');
      setData(btn, 'hinted', hintIds.has(tile.id) ? 'true' : 'false');
      btn.disabled = !tile.free;
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime.selectTile !== 'function') return;
        const res = runtime.selectTile(tile.id);
        if (res && !res.ok) statusMessage = res.error ?? res.code ?? 'Invalid move';
        else statusMessage = res?.action === 'matched' ? `Matched pair (+${res.scoreDelta ?? 0})` : '';
        update(runtime.getSnapshot());
      }, 'mahjong');
      mjBoard.appendChild(btn);
    }
  }

  function renderTcg(snap) {
    const tcg = isRecord(snap?.tcg) ? snap.tcg : {};
    const v = isRecord(tcg.validation) ? tcg.validation : {
      valid: false,
      totalCards: 0,
      minDeckSize: 0,
      maxDeckSize: 0,
      averageCost: 0,
      factionBreakdown: {},
      archetypeBreakdown: {},
      errors: [],
    };

    deckBadge.textContent = v.valid
      ? `VALID (${v.totalCards}/${v.maxDeckSize})`
      : `INVALID (${v.totalCards}/${v.maxDeckSize}, ${v.errors?.length ?? 0} issues)`;
    setData(deckBadge, 'valid', v.valid ? 'true' : 'false');

    tcgBreakdown.textContent =
      `Avg cost: ${v.averageCost ?? 0} · Factions: ${formatBreakdown(v.factionBreakdown)} · Archetypes: ${formatBreakdown(v.archetypeBreakdown)}`;

    clearNode(tcgErrors);
    const errList = Array.isArray(v.errors) ? v.errors.filter(isRecord) : [];
    for (let i = 0; i < errList.length; i += 1) {
      tcgErrors.appendChild(makeEl(doc, 'div', 'pmt-tcg-error-item', errList[i].message ?? errList[i].code));
    }

    clearScoped('tcg');
    clearNode(tcgCatalog);
    const cards = Array.isArray(tcg.catalog) ? tcg.catalog.filter(isRecord) : [];
    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      const row = makeEl(doc, 'div', 'pmt-card-row');
      setData(row, 'cardId', card.id);
      row.appendChild(
        makeEl(
          doc,
          'span',
          'pmt-card-label',
          `${card.name} (${card.faction}/${card.archetype}, cost ${card.cost}, ${card.rarity}) [${card.inDeckCount ?? 0}/${card.ownedCount ?? 0}]`,
        ),
      );
      const toggleBtn = makeEl(doc, 'button', 'pmt-card-toggle-btn', 'Toggle');
      toggleBtn.type = 'button';
      setData(toggleBtn, 'cardId', card.id);
      bind(toggleBtn, 'click', () => {
        if (destroyed || typeof runtime.toggleDeckCard !== 'function') return;
        const res = runtime.toggleDeckCard(card.id);
        if (res && !res.ok) {
          packFeedback = '';
          statusMessage = res.error ?? res.code ?? 'Deck update failed';
        }
        update(runtime.getSnapshot());
      }, 'tcg');
      row.appendChild(toggleBtn);
      tcgCatalog.appendChild(row);
    }
  }

  function renderPacks(snap) {
    const packs = isRecord(snap?.packs) ? snap.packs : {};
    const opened = packs.totalOpened ?? 0;
    const maxPacks = packs.maxPacks ?? 0;
    packSummaryEl.textContent = `Opened ${opened}/${maxPacks} booster packs`;
    packFeedbackEl.textContent = packFeedback;

    clearNode(packHistoryEl);
    const history = Array.isArray(packs.history) ? packs.history.filter(isRecord) : [];
    for (let i = 0; i < history.length; i += 1) {
      const entry = history[i];
      const item = makeEl(doc, 'div', 'pmt-pack-entry');
      const cardNames = Array.isArray(entry.cards) ? entry.cards.filter(isRecord).map((c) => c.name).join(', ') : '';
      item.textContent = `${entry.packId}: ${cardNames}`;
      packHistoryEl.appendChild(item);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? runtime.getSnapshot();
    if (!isRecord(snap)) return;
    lastSnapshot = snap;
    const mjRem = lastSnapshot?.mahjong?.remainingTiles ?? 0;
    const deckCnt = lastSnapshot?.tcg?.validation?.totalCards ?? 0;
    const packCnt = lastSnapshot?.packs?.totalOpened ?? 0;
    summaryBadge.textContent = `${mjRem} tiles · ${deckCnt} deck cards · ${packCnt} packs`;

    syncTabs();
    renderMahjong(lastSnapshot);
    renderTcg(lastSnapshot);
    renderPacks(lastSnapshot);
  }

  // Static bindings
  for (const tab of TABS) {
    const btn = tabButtons.get(tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabs();
    });
  }

  bind(hintBtn, 'click', () => {
    if (destroyed || typeof runtime.requestHint !== 'function') return;
    const res = runtime.requestHint();
    if (res && !res.ok) statusMessage = res.error ?? res.code ?? 'No hints';
    else statusMessage = '';
    update(runtime.getSnapshot());
  });

  bind(undoBtn, 'click', () => {
    if (destroyed || typeof runtime.undoMove !== 'function') return;
    const res = runtime.undoMove();
    if (res && !res.ok) statusMessage = res.error ?? res.code ?? 'Nothing to undo';
    else statusMessage = 'Undid last match';
    update(runtime.getSnapshot());
  });

  bind(mjResetBtn, 'click', () => {
    if (destroyed || typeof runtime.reset !== 'function') return;
    runtime.reset();
    statusMessage = 'Reset complete';
    packFeedback = '';
    update(runtime.getSnapshot());
  });

  bind(startDraftBtn, 'click', () => {
    if (destroyed || typeof runtime.startTcgDraft !== 'function') return;
    runtime.startTcgDraft();
    update(runtime.getSnapshot());
  });

  bind(validateBtn, 'click', () => {
    if (destroyed) return;
    if (typeof runtime.validateDeck === 'function') runtime.validateDeck();
    update(runtime.getSnapshot());
  });

  bind(openPackBtn, 'click', () => {
    if (destroyed || typeof runtime.openBoosterPack !== 'function') return;
    const packId = String(packInput.value ?? '').trim();
    const res = runtime.openBoosterPack(packId);
    if (res && res.ok) {
      packFeedback = `Opened ${res.packId} (${res.cards.length} cards)`;
      packInput.value = '';
    } else {
      packFeedback = res?.error ?? res?.code ?? 'Pack open failed';
    }
    update(runtime.getSnapshot());
  });

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  container.appendChild(el);
  update(lastSnapshot);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearScoped('mahjong');
    clearScoped('tcg');
    for (let i = staticBindings.length - 1; i >= 0; i -= 1) {
      const b = staticBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.fn);
      }
    }
    staticBindings.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
