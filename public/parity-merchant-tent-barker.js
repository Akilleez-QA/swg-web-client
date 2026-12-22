// Pure-DOM Merchant Tent Barker Droid Ad Rotation & Foot-Traffic Conversion panel.
// Strictly textContent only: zero unsafe HTML sinks, zero dynamic evaluation,
// zero Node dependencies, idempotent destroy().

const TAB_KEYS = Object.freeze(['rotation', 'funnel', 'log']);
const TAB_LABELS = Object.freeze({
  rotation: 'Ad Rotation',
  funnel: 'Traffic & Funnel',
  log: 'Broadcast Log',
});

const PLANET_OPTIONS = Object.freeze([
  'corellia',
  'dantooine',
  'dathomir',
  'endor',
  'kashyyyk',
  'lok',
  'mustafar',
  'naboo',
  'rori',
  'talus',
  'tatooine',
  'yavin4',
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

function formatPct(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '0.0%';
  return `${(ratio * 100).toFixed(1)}%`;
}

function formatCredits(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '0 cr';
  return `${amount} cr`;
}

function formatInterval(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  return `${(ms / 1000).toFixed(0)}s`;
}

export function mountMerchantTentBarkerPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  let activeTab = TAB_KEYS.includes(opts.initialTab) ? opts.initialTab : 'rotation';
  let lastSnapshot = null;
  let statusText = '';
  let destroyed = false;

  const staticCleanups = [];
  let dynamicCleanups = [];

  function bindListener(el, type, fn) {
    if (!el || typeof el.addEventListener !== 'function') return null;
    el.addEventListener(type, fn);
    return () => {
      if (typeof el.removeEventListener === 'function') {
        el.removeEventListener(type, fn);
      }
    };
  }

  function addStatic(el, type, fn) {
    const off = bindListener(el, type, fn);
    if (off) staticCleanups.push(off);
  }

  function addDynamic(el, type, fn) {
    const off = bindListener(el, type, fn);
    if (off) dynamicCleanups.push(off);
  }

  function clearDynamicListeners() {
    for (let i = 0; i < dynamicCleanups.length; i += 1) {
      dynamicCleanups[i]();
    }
    dynamicCleanups = [];
  }

  function setStatus(message) {
    statusText = String(message ?? '');
    statusEl.textContent = statusText;
  }

  const root = makeEl(doc, 'div', 'parity-mtb-panel');
  setData(root, 'parityFeature', 'merchant-tent-barker');

  // Header
  const header = makeEl(doc, 'div', 'parity-mtb-header');
  const title = makeEl(doc, 'h3', 'parity-mtb-title', 'Merchant Tent Barker');
  const badge = makeEl(doc, 'span', 'parity-mtb-badge', 'ON | 0 ads | 0 bcast | 0 cr');
  setData(badge, 'role', 'summary-badge');

  const toggleBtn = makeEl(doc, 'button', 'parity-mtb-toggle', 'Pause Barker');
  toggleBtn.type = 'button';
  setData(toggleBtn, 'action', 'toggle-barker');
  addStatic(toggleBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.toggleBarker !== 'function') return;
    const res = runtime.toggleBarker();
    if (res && res.ok) {
      setStatus(res.enabled ? 'Barker droid resumed.' : 'Barker droid paused.');
    } else {
      setStatus(`Toggle failed: ${res?.error ?? 'error'}`);
    }
  });

  header.appendChild(title);
  header.appendChild(badge);
  header.appendChild(toggleBtn);
  root.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'div', 'parity-mtb-tabs');
  setData(tabBar, 'role', 'tab-bar');
  const tabButtons = {};
  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const key = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'parity-mtb-tab', TAB_LABELS[key]);
    btn.type = 'button';
    setData(btn, 'tab', key);
    addStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      renderBody();
    });
    tabButtons[key] = btn;
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Status line
  const statusEl = makeEl(doc, 'div', 'parity-mtb-status', '');
  setData(statusEl, 'role', 'status');
  root.appendChild(statusEl);

  // Body container
  const body = makeEl(doc, 'div', 'parity-mtb-body');
  setData(body, 'role', 'tab-body');
  root.appendChild(body);

  function renderRotationTab(snapshot) {
    // Interval & Waypoint bar
    const configRow = makeEl(doc, 'div', 'parity-mtb-config');

    const intervalLabel = makeEl(doc, 'span', 'parity-mtb-label', `Interval: ${formatInterval(snapshot.broadcastIntervalMs)}`);
    const intervalInput = makeEl(doc, 'input', 'parity-mtb-input');
    intervalInput.type = 'number';
    intervalInput.placeholder = 'ms (e.g. 30000)';
    intervalInput.value = String(snapshot.broadcastIntervalMs ?? 30000);
    setData(intervalInput, 'role', 'interval-input');

    const intervalBtn = makeEl(doc, 'button', 'parity-mtb-btn', 'Set Interval');
    intervalBtn.type = 'button';
    setData(intervalBtn, 'action', 'set-interval');
    addDynamic(intervalBtn, 'click', () => {
      if (!runtime || typeof runtime.setBroadcastInterval !== 'function') return;
      const ms = Number(intervalInput.value);
      const res = runtime.setBroadcastInterval(ms);
      if (res && res.ok) {
        setStatus(`Broadcast interval set to ${formatInterval(res.broadcastIntervalMs)}.`);
      } else {
        setStatus(`Invalid interval: ${res?.error ?? 'error'}`);
      }
    });

    configRow.appendChild(intervalLabel);
    configRow.appendChild(intervalInput);
    configRow.appendChild(intervalBtn);
    body.appendChild(configRow);

    // Waypoint row
    const wp = snapshot.waypoint && typeof snapshot.waypoint === 'object' && !Array.isArray(snapshot.waypoint)
      ? snapshot.waypoint
      : null;
    const wpRow = makeEl(doc, 'div', 'parity-mtb-waypoint');
    const wpInfo = makeEl(
      doc,
      'span',
      'parity-mtb-wp-info',
      wp
        ? `WP: ${wp.label} (${wp.planet} ${wp.x}, ${wp.z})`
        : 'WP: None attached',
    );
    setData(wpInfo, 'role', 'waypoint-display');

    const wpPlanet = makeEl(doc, 'select', 'parity-mtb-select');
    setData(wpPlanet, 'role', 'waypoint-planet');
    for (let i = 0; i < PLANET_OPTIONS.length; i += 1) {
      const p = PLANET_OPTIONS[i];
      const opt = makeEl(doc, 'option', '', p);
      opt.value = p;
      wpPlanet.appendChild(opt);
    }
    wpPlanet.value = wp?.planet ?? 'tatooine';

    const wpX = makeEl(doc, 'input', 'parity-mtb-input');
    wpX.type = 'number';
    wpX.placeholder = 'X';
    wpX.value = wp ? String(wp.x) : '0';
    setData(wpX, 'role', 'waypoint-x');

    const wpZ = makeEl(doc, 'input', 'parity-mtb-input');
    wpZ.type = 'number';
    wpZ.placeholder = 'Z';
    wpZ.value = wp ? String(wp.z) : '0';
    setData(wpZ, 'role', 'waypoint-z');

    const wpLabel = makeEl(doc, 'input', 'parity-mtb-input');
    wpLabel.type = 'text';
    wpLabel.placeholder = 'Store Waypoint Label';
    wpLabel.value = wp?.label ?? '';
    setData(wpLabel, 'role', 'waypoint-label');

    const wpSetBtn = makeEl(doc, 'button', 'parity-mtb-btn', 'Attach WP');
    wpSetBtn.type = 'button';
    setData(wpSetBtn, 'action', 'set-waypoint');
    addDynamic(wpSetBtn, 'click', () => {
      if (!runtime || typeof runtime.setStoreWaypoint !== 'function') return;
      const res = runtime.setStoreWaypoint({
        planet: wpPlanet.value,
        x: Number(wpX.value),
        z: Number(wpZ.value),
        label: wpLabel.value || 'Merchant Tent',
      });
      if (res && res.ok) {
        setStatus(`Waypoint attached: ${res.waypoint.label}`);
      } else {
        setStatus(`Waypoint error: ${res?.error ?? 'error'}`);
      }
    });

    const wpClearBtn = makeEl(doc, 'button', 'parity-mtb-btn', 'Clear WP');
    wpClearBtn.type = 'button';
    setData(wpClearBtn, 'action', 'clear-waypoint');
    addDynamic(wpClearBtn, 'click', () => {
      if (!runtime || typeof runtime.setStoreWaypoint !== 'function') return;
      const res = runtime.setStoreWaypoint(null);
      if (res && res.ok) setStatus('Waypoint cleared.');
    });

    wpRow.appendChild(wpInfo);
    wpRow.appendChild(wpPlanet);
    wpRow.appendChild(wpX);
    wpRow.appendChild(wpZ);
    wpRow.appendChild(wpLabel);
    wpRow.appendChild(wpSetBtn);
    wpRow.appendChild(wpClearBtn);
    body.appendChild(wpRow);

    // Add ad message form
    const form = makeEl(doc, 'div', 'parity-mtb-form');
    const labelInput = makeEl(doc, 'input', 'parity-mtb-input');
    labelInput.type = 'text';
    labelInput.placeholder = 'Ad label';
    setData(labelInput, 'role', 'message-label-input');

    const tagInput = makeEl(doc, 'input', 'parity-mtb-input');
    tagInput.type = 'text';
    tagInput.placeholder = 'Variant (A/B)';
    tagInput.value = 'A';
    setData(tagInput, 'role', 'message-tag-input');

    const textInput = makeEl(doc, 'input', 'parity-mtb-input');
    textInput.type = 'text';
    textInput.placeholder = 'Barker shout message...';
    setData(textInput, 'role', 'message-text-input');

    const addBtn = makeEl(doc, 'button', 'parity-mtb-btn', 'Add Ad');
    addBtn.type = 'button';
    setData(addBtn, 'action', 'add-message');
    addDynamic(addBtn, 'click', () => {
      if (!runtime || typeof runtime.addBarkerMessage !== 'function') return;
      const res = runtime.addBarkerMessage({
        label: labelInput.value || undefined,
        tag: tagInput.value || 'A',
        text: textInput.value,
      });
      if (res && res.ok) {
        labelInput.value = '';
        textInput.value = '';
        setStatus(`Added ad "${res.message.label}".`);
      } else {
        setStatus(`Could not add ad: ${res?.error ?? 'error'}`);
      }
    });

    form.appendChild(labelInput);
    form.appendChild(tagInput);
    form.appendChild(textInput);
    form.appendChild(addBtn);
    body.appendChild(form);

    // Message rotation queue
    const messages = (Array.isArray(snapshot?.messages) ? snapshot.messages : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    if (messages.length === 0) {
      const empty = makeEl(doc, 'p', 'parity-mtb-empty', 'No barker messages queued.');
      setData(empty, 'role', 'empty-messages');
      body.appendChild(empty);
      return;
    }

    const list = makeEl(doc, 'ul', 'parity-mtb-list');
    setData(list, 'role', 'message-list');

    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i];
      const li = makeEl(doc, 'li', 'parity-mtb-item');
      setData(li, 'messageId', msg.id ?? '');

      const head = makeEl(doc, 'div', 'parity-mtb-item-head');
      const labelSpan = makeEl(doc, 'strong', 'parity-mtb-item-label', msg.label ?? msg.id);
      const tagSpan = makeEl(doc, 'span', 'parity-mtb-item-tag', `[${msg.tag ?? 'A'}]`);
      head.appendChild(labelSpan);
      head.appendChild(tagSpan);

      if (msg.isLeader) {
        const leaderBadge = makeEl(doc, 'span', 'parity-mtb-leader', 'LEADER');
        setData(leaderBadge, 'role', 'leader-badge');
        head.appendChild(leaderBadge);
      }

      if (snapshot.activeMessageId === msg.id) {
        const nextBadge = makeEl(doc, 'span', 'parity-mtb-next', 'NEXT');
        setData(nextBadge, 'role', 'next-badge');
        head.appendChild(nextBadge);
      }

      const bodyText = makeEl(doc, 'p', 'parity-mtb-item-text', msg.text ?? '');
      const stats = makeEl(
        doc,
        'div',
        'parity-mtb-item-stats',
        `Bcast: ${msg.broadcasts ?? 0} | Imp: ${msg.impressions ?? 0} | Clicks: ${msg.clicks ?? 0} | Sales: ${msg.sales ?? 0} | Conv: ${formatPct(msg.conversionRate)} | RPB: ${formatCredits(msg.revenuePerBroadcast)}`,
      );

      const actions = makeEl(doc, 'div', 'parity-mtb-item-actions');

      const impBtn = makeEl(doc, 'button', 'parity-mtb-btn', '+Imp');
      impBtn.type = 'button';
      setData(impBtn, 'action', 'record-impression');
      setData(impBtn, 'messageId', msg.id ?? '');
      addDynamic(impBtn, 'click', () => {
        if (!runtime || typeof runtime.recordImpression !== 'function') return;
        runtime.recordImpression({ messageId: msg.id, count: 1 });
      });

      const clickBtn = makeEl(doc, 'button', 'parity-mtb-btn', '+Click');
      clickBtn.type = 'button';
      setData(clickBtn, 'action', 'record-click');
      setData(clickBtn, 'messageId', msg.id ?? '');
      addDynamic(clickBtn, 'click', () => {
        if (!runtime || typeof runtime.recordConversion !== 'function') return;
        runtime.recordConversion({ messageId: msg.id, type: 'click', count: 1 });
      });

      const saleBtn = makeEl(doc, 'button', 'parity-mtb-btn', '+Sale');
      saleBtn.type = 'button';
      setData(saleBtn, 'action', 'record-sale');
      setData(saleBtn, 'messageId', msg.id ?? '');
      addDynamic(saleBtn, 'click', () => {
        if (!runtime || typeof runtime.recordConversion !== 'function') return;
        runtime.recordConversion({ messageId: msg.id, type: 'sale', count: 1, revenue: 1000 });
      });

      const removeBtn = makeEl(doc, 'button', 'parity-mtb-btn', 'Remove');
      removeBtn.type = 'button';
      setData(removeBtn, 'action', 'remove-message');
      setData(removeBtn, 'messageId', msg.id ?? '');
      addDynamic(removeBtn, 'click', () => {
        if (!runtime || typeof runtime.removeBarkerMessage !== 'function') return;
        const res = runtime.removeBarkerMessage(msg.id);
        if (res && res.ok) setStatus(`Removed ad "${msg.id}".`);
      });

      actions.appendChild(impBtn);
      actions.appendChild(clickBtn);
      actions.appendChild(saleBtn);
      actions.appendChild(removeBtn);

      li.appendChild(head);
      li.appendChild(bodyText);
      li.appendChild(stats);
      li.appendChild(actions);
      list.appendChild(li);
    }

    body.appendChild(list);
  }

  function renderFunnelTab(snapshot) {
    const funnel = snapshot?.funnel && typeof snapshot.funnel === 'object' && !Array.isArray(snapshot.funnel)
      ? snapshot.funnel
      : {};
    const summary = makeEl(doc, 'div', 'parity-mtb-funnel-summary');
    setData(summary, 'role', 'funnel-summary');

    const metrics = [
      ['Broadcasts', String(funnel.totalBroadcasts ?? 0)],
      ['Impressions', String(funnel.totalImpressions ?? 0)],
      ['Clicks', String(funnel.totalClicks ?? 0)],
      ['Sales', String(funnel.totalSales ?? 0)],
      ['Revenue', formatCredits(funnel.totalRevenue ?? 0)],
      ['CTR', formatPct(funnel.overallClickThroughRate ?? 0)],
      ['Conv Rate', formatPct(funnel.overallConversionRate ?? 0)],
      ['RPB', formatCredits(funnel.overallRevenuePerBroadcast ?? 0)],
    ];

    for (let i = 0; i < metrics.length; i += 1) {
      const card = makeEl(doc, 'div', 'parity-mtb-kpi');
      card.appendChild(makeEl(doc, 'span', 'parity-mtb-kpi-label', metrics[i][0]));
      card.appendChild(makeEl(doc, 'strong', 'parity-mtb-kpi-value', metrics[i][1]));
      summary.appendChild(card);
    }
    body.appendChild(summary);

    const rankings = (Array.isArray(snapshot?.rankings) ? snapshot.rankings : []).filter(
      (r) => r && typeof r === 'object' && !Array.isArray(r),
    );
    if (rankings.length === 0) {
      const empty = makeEl(doc, 'p', 'parity-mtb-empty', 'No ad metrics recorded yet.');
      setData(empty, 'role', 'empty-funnel');
      body.appendChild(empty);
      return;
    }

    const table = makeEl(doc, 'table', 'parity-mtb-table');
    setData(table, 'role', 'leaderboard-table');

    const thead = makeEl(doc, 'thead', '');
    const headRow = makeEl(doc, 'tr', '');
    const cols = ['Rank', 'Ad', 'Tag', 'Bcast', 'Imp', 'Clicks', 'Sales', 'Conv %', 'RPB', 'Status'];
    for (let i = 0; i < cols.length; i += 1) {
      headRow.appendChild(makeEl(doc, 'th', '', cols[i]));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = makeEl(doc, 'tbody', '');
    for (let i = 0; i < rankings.length; i += 1) {
      const row = rankings[i];
      const tr = makeEl(doc, 'tr', 'parity-mtb-rank-row');
      setData(tr, 'messageId', row.id ?? '');
      tr.appendChild(makeEl(doc, 'td', '', String(row.rank ?? i + 1)));
      tr.appendChild(makeEl(doc, 'td', '', row.label ?? row.id ?? ''));
      tr.appendChild(makeEl(doc, 'td', '', row.tag ?? 'A'));
      tr.appendChild(makeEl(doc, 'td', '', String(row.broadcasts ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', String(row.impressions ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', String(row.clicks ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', String(row.sales ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', formatPct(row.conversionRate ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', formatCredits(row.revenuePerBroadcast ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', row.isLeader ? 'LEADER' : ''));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    body.appendChild(table);
  }

  function renderLogTab(snapshot) {
    const entries = (Array.isArray(snapshot?.broadcastLog) ? snapshot.broadcastLog : []).filter(
      (e) => e && typeof e === 'object' && !Array.isArray(e),
    );
    if (entries.length === 0) {
      const empty = makeEl(doc, 'p', 'parity-mtb-empty', 'No broadcasts emitted yet.');
      setData(empty, 'role', 'empty-log');
      body.appendChild(empty);
      return;
    }

    const table = makeEl(doc, 'table', 'parity-mtb-table');
    setData(table, 'role', 'broadcast-log-table');

    const thead = makeEl(doc, 'thead', '');
    const headRow = makeEl(doc, 'tr', '');
    const cols = ['Seq', 'Time (ms)', 'Ad', 'Message', 'Waypoint'];
    for (let i = 0; i < cols.length; i += 1) {
      headRow.appendChild(makeEl(doc, 'th', '', cols[i]));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = makeEl(doc, 'tbody', '');
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      const tr = makeEl(doc, 'tr', 'parity-mtb-log-row');
      setData(tr, 'logId', entry.id ?? '');
      tr.appendChild(makeEl(doc, 'td', '', String(entry.seq ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', String(entry.emittedAtMs ?? 0)));
      tr.appendChild(makeEl(doc, 'td', '', entry.label ?? entry.messageId ?? ''));
      tr.appendChild(makeEl(doc, 'td', '', entry.text ?? ''));
      tr.appendChild(
        makeEl(
          doc,
          'td',
          '',
          entry.waypointAttached
            ? `${entry.waypointLabel ?? 'WP'} (${entry.waypointPlanet ?? ''} ${entry.waypointCoords ?? ''})`
            : 'None',
        ),
      );
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    body.appendChild(table);
  }

  function renderBody() {
    clearDynamicListeners();
    clearNode(body);

    for (let i = 0; i < TAB_KEYS.length; i += 1) {
      const key = TAB_KEYS[i];
      const btn = tabButtons[key];
      const isActive = key === activeTab;
      btn.className = isActive ? 'parity-mtb-tab parity-mtb-tab-active' : 'parity-mtb-tab';
      setData(btn, 'active', isActive ? 'true' : 'false');
    }

    const snap = lastSnapshot ?? {};
    if (activeTab === 'funnel') renderFunnelTab(snap);
    else if (activeTab === 'log') renderLogTab(snap);
    else renderRotationTab(snap);
  }

  function update(snapshot) {
    if (destroyed) return;
    lastSnapshot = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
    const counts = lastSnapshot.counts && typeof lastSnapshot.counts === 'object' && !Array.isArray(lastSnapshot.counts)
      ? lastSnapshot.counts
      : {};
    const funnel = lastSnapshot.funnel && typeof lastSnapshot.funnel === 'object' && !Array.isArray(lastSnapshot.funnel)
      ? lastSnapshot.funnel
      : {};
    const isEnabled = Boolean(lastSnapshot.enabled);
    const adCount = counts.messages ?? 0;
    const bcastCount = funnel.totalBroadcasts ?? 0;
    const rev = funnel.totalRevenue ?? 0;

    badge.textContent = `${isEnabled ? 'ON' : 'OFF'} | ${adCount} ads | ${bcastCount} bcast | ${formatCredits(rev)}`;
    toggleBtn.textContent = isEnabled ? 'Pause Barker' : 'Start Barker';
    renderBody();
  }

  const unsubscribe =
    runtime && typeof runtime.subscribe === 'function'
      ? runtime.subscribe((snap) => update(snap))
      : () => {};

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  } else {
    update({});
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    for (let i = 0; i < staticCleanups.length; i += 1) {
      staticCleanups[i]();
    }
    staticCleanups.length = 0;
    if (typeof unsubscribe === 'function') unsubscribe();
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
    lastSnapshot = null;
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
