// Pure-DOM JTL Space Mining, Asteroids, Tractor Beam & Cargo Sale panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_KEYS = Object.freeze(['asteroids', 'chunks', 'cargo']);
const TAB_LABELS = Object.freeze({
  asteroids: 'Asteroids',
  chunks: 'Tractor & Chunks',
  cargo: 'Cargo & Sale',
});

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
  if (el && el.dataset) {
    el.dataset[key] = String(value);
  }
  if (el && typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function clampRatio(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function formatNum(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
}

function formatPct(ratio) {
  return `${Math.round(clampRatio(ratio) * 100)}%`;
}

export function mountSpaceMiningSalvagePanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSpaceMiningSalvagePanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const mineDamage = typeof options.mineDamage === 'number' && Number.isFinite(options.mineDamage) && options.mineDamage > 0
    ? options.mineDamage
    : 35;

  let activeTab = TAB_KEYS.includes(options.initialTab) ? options.initialTab : 'asteroids';
  let selectedStationId = typeof options.stationId === 'string' ? options.stationId : '';
  let lastSnapshot = null;
  let lastFeedback = '';
  let lastFeedbackOk = true;
  let destroyed = false;

  const staticListeners = [];
  let dynamicListeners = [];

  function bind(target, eventName, handler, bucket = staticListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (const { target, eventName, handler } of bucket) {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    bucket.length = 0;
  }

  function setFeedback(message, ok = true) {
    lastFeedback = String(message ?? '');
    lastFeedbackOk = Boolean(ok);
    feedbackEl.textContent = lastFeedback;
    feedbackEl.setAttribute('data-ok', lastFeedbackOk ? 'true' : 'false');
  }

  const el = makeEl(doc, 'section', 'parity-mining-panel');
  el.dataset.parityFeature = 'space-mining-salvage';
  el.setAttribute('data-parity-panel', 'space-mining-salvage');

  // --- Header ---
  const header = makeEl(doc, 'header', 'parity-mining-header');
  const titleEl = makeEl(doc, 'h2', 'parity-mining-title', options.title ?? 'Space Mining & Salvage');
  const creditsEl = makeEl(doc, 'div', 'parity-mining-credits', 'Credits: 0');
  creditsEl.setAttribute('data-mining-metric', 'credits');
  header.appendChild(titleEl);
  header.appendChild(creditsEl);
  el.appendChild(header);

  // --- Cargo Gauge Bar (always visible) ---
  const gaugeWrap = makeEl(doc, 'div', 'parity-mining-cargo-gauge');
  gaugeWrap.setAttribute('data-mining-gauge', 'cargo');
  const gaugeHead = makeEl(doc, 'div', 'parity-mining-gauge-head');
  const gaugeLabel = makeEl(doc, 'span', 'parity-mining-gauge-label', 'Cargo Hold');
  const gaugeValue = makeEl(doc, 'span', 'parity-mining-gauge-value', '0 / 0 (0%)');
  gaugeHead.appendChild(gaugeLabel);
  gaugeHead.appendChild(gaugeValue);
  const gaugeTrack = makeEl(doc, 'div', 'parity-mining-gauge-track');
  const gaugeFill = makeEl(doc, 'div', 'parity-mining-gauge-fill');
  gaugeFill.setAttribute('data-mining-gauge-fill', 'cargo');
  if (gaugeFill.style) gaugeFill.style.width = '0%';
  gaugeTrack.appendChild(gaugeFill);
  gaugeWrap.appendChild(gaugeHead);
  gaugeWrap.appendChild(gaugeTrack);
  el.appendChild(gaugeWrap);

  // --- Feedback banner ---
  const feedbackEl = makeEl(doc, 'div', 'parity-mining-feedback', 'Ready');
  feedbackEl.setAttribute('data-mining-feedback', 'status');
  feedbackEl.setAttribute('data-ok', 'true');
  feedbackEl.setAttribute('role', 'status');
  el.appendChild(feedbackEl);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'div', 'parity-mining-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const key of TAB_KEYS) {
    const btn = makeEl(doc, 'button', 'parity-mining-tab', TAB_LABELS[key]);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab', key);
    btn.setAttribute('aria-selected', key === activeTab ? 'true' : 'false');
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      for (const [tKey, tBtn] of tabButtons.entries()) {
        tBtn.setAttribute('aria-selected', tKey === activeTab ? 'true' : 'false');
      }
      renderBody(lastSnapshot);
    });
    tabButtons.set(key, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // --- Tab Content Container ---
  const bodyEl = makeEl(doc, 'div', 'parity-mining-body');
  bodyEl.setAttribute('data-mining-body', 'true');
  el.appendChild(bodyEl);

  function renderAsteroidsTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-mining-tab-content');
    setData(wrap, 'tabPanel', 'asteroids');
    const asteroids = (Array.isArray(snap?.asteroids) ? snap.asteroids : []).filter(
      (a) => a && typeof a === 'object' && !Array.isArray(a),
    );

    if (asteroids.length === 0) {
      wrap.appendChild(makeEl(doc, 'div', 'parity-mining-empty', 'No asteroids in sector.'));
      bodyEl.appendChild(wrap);
      return;
    }

    const table = makeEl(doc, 'table', 'parity-mining-table');
    const thead = makeEl(doc, 'thead', '');
    const headRow = makeEl(doc, 'tr', '');
    for (const col of ['Asteroid', 'Resource', 'HP', 'Ore', 'Dist', 'Action']) {
      headRow.appendChild(makeEl(doc, 'th', '', col));
    }
    thead.appendChild(headRow);
    const tbody = makeEl(doc, 'tbody', '');
    tbody.setAttribute('data-mining-list', 'asteroids');

    for (const ast of asteroids) {
      const tr = makeEl(doc, 'tr', 'parity-mining-row');
      tr.setAttribute('data-asteroid-row', ast.id);
      tr.appendChild(makeEl(doc, 'td', '', ast.name ?? ast.id));
      tr.appendChild(makeEl(doc, 'td', '', ast.resourceType ?? 'unknown'));
      tr.appendChild(makeEl(doc, 'td', '', `${formatNum(ast.hp)} / ${formatNum(ast.maxHp)}`));
      tr.appendChild(makeEl(doc, 'td', '', formatNum(ast.remainingOre ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', `${formatNum(ast.distance ?? 0, 1)}m`));

      const actionCell = makeEl(doc, 'td', 'parity-mining-actions');
      const mineBtn = makeEl(doc, 'button', 'parity-mining-btn', ast.fractured ? 'Fractured' : 'Mine');
      mineBtn.type = 'button';
      mineBtn.disabled = Boolean(ast.fractured);
      mineBtn.setAttribute('data-action', 'mine');
      mineBtn.setAttribute('data-asteroid-id', ast.id);
      bind(mineBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.mineAsteroid !== 'function') return;
        const res = runtime.mineAsteroid(ast.id, mineDamage);
        if (res?.ok) {
          const msg = res.fractured
            ? `Fractured ${ast.id} (+${(res.spawnedChunks ?? []).length} chunk)`
            : `Mined ${ast.id}: ${formatNum(res.damageApplied)} dmg, ${formatNum(res.remainingHp)} HP left`;
          setFeedback(msg, true);
        } else {
          setFeedback(res?.error ?? res?.code ?? 'Mine failed', false);
        }
      }, dynamicListeners);
      actionCell.appendChild(mineBtn);
      tr.appendChild(actionCell);
      tbody.appendChild(tr);
    }

    table.appendChild(thead);
    table.appendChild(tbody);
    wrap.appendChild(table);
    bodyEl.appendChild(wrap);
  }

  function renderChunksTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-mining-tab-content');
    setData(wrap, 'tabPanel', 'chunks');

    const tractor = snap?.tractor && typeof snap.tractor === 'object' && !Array.isArray(snap.tractor)
      ? snap.tractor
      : {};
    const statusLine = tractor.activeChunkId
      ? `Tractor active on ${tractor.activeChunkId} (${formatPct(tractor.activeProgress)}, ${formatNum(tractor.activeRemainingMs)}ms left)`
      : `Tractor range: ${formatNum(tractor.range ?? 0)}m · Duration: ${formatNum(tractor.durationMs ?? 0)}ms`;
    const statusEl = makeEl(doc, 'div', 'parity-mining-note', statusLine);
    statusEl.setAttribute('data-mining-tractor', 'status');
    wrap.appendChild(statusEl);

    const chunks = (Array.isArray(snap?.chunks) ? snap.chunks : []).filter(
      (c) => c && typeof c === 'object' && !Array.isArray(c),
    );
    if (chunks.length === 0) {
      wrap.appendChild(makeEl(doc, 'div', 'parity-mining-empty', 'No salvage chunks detected.'));
      bodyEl.appendChild(wrap);
      return;
    }

    const table = makeEl(doc, 'table', 'parity-mining-table');
    const thead = makeEl(doc, 'thead', '');
    const headRow = makeEl(doc, 'tr', '');
    for (const col of ['Chunk', 'Resource', 'Units', 'Dist', 'Status', 'Action']) {
      headRow.appendChild(makeEl(doc, 'th', '', col));
    }
    thead.appendChild(headRow);
    const tbody = makeEl(doc, 'tbody', '');
    tbody.setAttribute('data-mining-list', 'chunks');

    const shipPos = snap.ship?.position;
    for (const chunk of chunks) {
      const tr = makeEl(doc, 'tr', 'parity-mining-row');
      tr.setAttribute('data-chunk-row', chunk.id);
      tr.appendChild(makeEl(doc, 'td', '', chunk.id));
      tr.appendChild(makeEl(doc, 'td', '', chunk.resourceType ?? 'unknown'));
      tr.appendChild(makeEl(doc, 'td', '', formatNum(chunk.units ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', `${formatNum(chunk.distance ?? 0, 1)}m`));

      let statusLabel = chunk.status ?? 'floating';
      if (chunk.status === 'floating') {
        statusLabel = chunk.inRange ? 'In range' : 'Out of range';
      } else if (chunk.status === 'tractoring') {
        statusLabel = `Tractoring ${formatPct(chunk.tractorProgress)}`;
      }
      tr.appendChild(makeEl(doc, 'td', '', statusLabel));

      const actionCell = makeEl(doc, 'td', 'parity-mining-actions');
      const tractorBtn = makeEl(doc, 'button', 'parity-mining-btn', chunk.status === 'floating' ? 'Tractor' : chunk.status);
      tractorBtn.type = 'button';
      tractorBtn.disabled = chunk.status !== 'floating';
      tractorBtn.setAttribute('data-action', 'tractor');
      tractorBtn.setAttribute('data-chunk-id', chunk.id);
      bind(tractorBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.tractorChunk !== 'function') return;
        const res = runtime.tractorChunk(chunk.id, shipPos);
        if (res?.ok) {
          setFeedback(
            res.status === 'collected'
              ? `Collected ${chunk.id}`
              : `Tractoring ${chunk.id} (${formatNum(res.durationMs ?? 0)}ms)`,
            true,
          );
        } else {
          setFeedback(res?.error ?? res?.code ?? 'Tractor failed', false);
        }
      }, dynamicListeners);
      actionCell.appendChild(tractorBtn);
      tr.appendChild(actionCell);
      tbody.appendChild(tr);
    }

    table.appendChild(thead);
    table.appendChild(tbody);
    wrap.appendChild(table);
    bodyEl.appendChild(wrap);
  }

  function renderCargoTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-mining-tab-content');
    setData(wrap, 'tabPanel', 'cargo');

    const stations = (Array.isArray(snap?.stations) ? snap.stations : []).filter(
      (s) => s && typeof s === 'object' && !Array.isArray(s),
    );
    if (!selectedStationId || !stations.some((s) => s.id === selectedStationId)) {
      selectedStationId = snap.miningSale?.stationId && stations.some((s) => s.id === snap.miningSale.stationId)
        ? snap.miningSale.stationId
        : (stations[0]?.id ?? '');
    }
    const activeStation = stations.find((s) => s.id === selectedStationId) ?? null;

    // Station selector
    const stationRow = makeEl(doc, 'div', 'parity-mining-station-row');
    const stLabel = makeEl(doc, 'label', 'parity-mining-label', 'Mining Station');
    const stationSelect = makeEl(doc, 'select', 'parity-mining-select');
    stationSelect.setAttribute('data-control', 'station-select');
    for (const st of stations) {
      const openTag = st.open ? ' [OPEN]' : '';
      const opt = makeEl(doc, 'option', null, `${st.name}${openTag}`);
      opt.value = st.id;
      stationSelect.appendChild(opt);
    }
    if (selectedStationId) stationSelect.value = selectedStationId;
    bind(stationSelect, 'change', () => {
      if (destroyed) return;
      selectedStationId = stationSelect.value;
      renderBody(lastSnapshot);
    }, dynamicListeners);
    stationRow.appendChild(stLabel);
    stationRow.appendChild(stationSelect);
    wrap.appendChild(stationRow);

    // Cargo table
    const items = (Array.isArray(snap?.cargo?.items) ? snap.cargo.items : []).filter(
      (it) => it && typeof it === 'object' && !Array.isArray(it),
    );
    if (items.length === 0) {
      wrap.appendChild(makeEl(doc, 'div', 'parity-mining-empty', 'Cargo hold is empty.'));
    } else {
      const table = makeEl(doc, 'table', 'parity-mining-table');
      const thead = makeEl(doc, 'thead', '');
      const headRow = makeEl(doc, 'tr', '');
      for (const col of ['Resource', 'Units', 'Quote', 'Total', 'Action']) {
        headRow.appendChild(makeEl(doc, 'th', '', col));
      }
      thead.appendChild(headRow);
      const tbody = makeEl(doc, 'tbody', '');
      tbody.setAttribute('data-mining-list', 'cargo');

      for (const item of items) {
        const unitPrice = activeStation?.quotes?.[item.resourceType] ?? item.basePrice ?? 0;
        const total = unitPrice * item.units;
        const tr = makeEl(doc, 'tr', 'parity-mining-row');
        tr.setAttribute('data-cargo-row', item.resourceType);
        tr.appendChild(makeEl(doc, 'td', '', item.label ?? item.resourceType));
        tr.appendChild(makeEl(doc, 'td', '', formatNum(item.units)));
        tr.appendChild(makeEl(doc, 'td', '', `${formatNum(unitPrice)} cr`));
        tr.appendChild(makeEl(doc, 'td', '', `${formatNum(total)} cr`));

        const actionCell = makeEl(doc, 'td', 'parity-mining-actions');
        const sellBtn = makeEl(doc, 'button', 'parity-mining-btn', 'Sell');
        sellBtn.type = 'button';
        sellBtn.disabled = !activeStation;
        sellBtn.setAttribute('data-action', 'sell');
        sellBtn.setAttribute('data-resource-type', item.resourceType);
        bind(sellBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.sellCargo !== 'function' || !activeStation) return;
          const res = runtime.sellCargo(activeStation.id, item.resourceType, item.units);
          if (res?.ok) {
            setFeedback(
              `Sold ${item.units} ${item.resourceType} at ${activeStation.name} for ${formatNum(res.sale?.totalCredits ?? 0)} cr`,
              true,
            );
          } else {
            setFeedback(res?.error ?? res?.code ?? 'Sale failed', false);
          }
        }, dynamicListeners);
        actionCell.appendChild(sellBtn);
        tr.appendChild(actionCell);
        tbody.appendChild(tr);
      }

      table.appendChild(thead);
      table.appendChild(tbody);
      wrap.appendChild(table);
    }

    // Credit ledger summary
    const miningSale = snap?.miningSale && typeof snap.miningSale === 'object' && !Array.isArray(snap.miningSale)
      ? snap.miningSale
      : {};
    const ledgerSummary = makeEl(
      doc,
      'div',
      'parity-mining-ledger-summary',
      `Earned: ${formatNum(miningSale.totalCreditsEarned ?? 0)} cr · Sold: ${formatNum(miningSale.totalUnitsSold ?? 0)} units`,
    );
    ledgerSummary.setAttribute('data-mining-ledger', 'summary');
    wrap.appendChild(ledgerSummary);

    const sales = (Array.isArray(miningSale.sales) ? miningSale.sales : []).filter(
      (s) => s && typeof s === 'object' && !Array.isArray(s),
    );
    const salesList = makeEl(doc, 'ul', 'parity-mining-sales');
    salesList.setAttribute('data-mining-list', 'sales');
    for (let i = sales.length - 1; i >= 0 && i >= sales.length - 10; i -= 1) {
      const s = sales[i];
      const li = makeEl(
        doc,
        'li',
        'parity-mining-sale-item',
        `${s.stationName}: ${formatNum(s.units)} ${s.resourceType} @ ${formatNum(s.unitPrice)} cr = ${formatNum(s.totalCredits)} cr`,
      );
      salesList.appendChild(li);
    }
    wrap.appendChild(salesList);

    bodyEl.appendChild(wrap);
  }

  function renderBody(snapshot) {
    clearBucket(dynamicListeners);
    clearNode(bodyEl);
    const snap = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
    if (activeTab === 'asteroids') {
      renderAsteroidsTab(snap);
    } else if (activeTab === 'chunks') {
      renderChunksTab(snap);
    } else {
      renderCargoTab(snap);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
    lastSnapshot = snap;

    const cargo = snap.cargo && typeof snap.cargo === 'object' && !Array.isArray(snap.cargo) ? snap.cargo : {};
    const used = cargo.used ?? 0;
    const cap = cargo.capacity ?? 0;
    const ratio = clampRatio(cargo.ratio ?? (cap > 0 ? used / cap : 0));
    const pct = formatPct(ratio);
    gaugeValue.textContent = `${formatNum(used)} / ${formatNum(cap)} (${pct})`;
    gaugeWrap.setAttribute('data-cargo-pct', pct);
    if (gaugeFill.style) gaugeFill.style.width = pct;

    const credits = snap.miningSale?.credits ?? 0;
    creditsEl.textContent = `Credits: ${formatNum(credits)}`;

    renderBody(snap);
  }

  container.appendChild(el);
  const unsub = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  const initialSnap = options.snapshot
    ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  update(initialSnap);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsub === 'function') unsub();
    clearBucket(dynamicListeners);
    clearBucket(staticListeners);
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
