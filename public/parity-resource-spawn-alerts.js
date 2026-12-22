// Pure-DOM Resource Shift, Spawn Rotation & Stat Watchlist Alerts UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_KEYS = Object.freeze(['spawns', 'rules', 'alerts']);
const TAB_LABELS = Object.freeze({
  spawns: 'Active Spawns',
  rules: 'Watch Rules',
  alerts: 'Triggered Alerts',
});

const ATTR_KEYS = Object.freeze([
  'CR',
  'CD',
  'DR',
  'FL',
  'HR',
  'MA',
  'OQ',
  'PE',
  'SR',
  'UT',
  'ER',
]);

const RULE_OPS = Object.freeze(['>=', '>', '<=', '<', '==']);

const WEIGHT_PRESETS = Object.freeze([
  Object.freeze({ id: 'oq', label: 'OQ 100%', weights: Object.freeze({ OQ: 100 }) }),
  Object.freeze({ id: 'weapon', label: 'Weapon (OQ/SR)', weights: Object.freeze({ OQ: 50, SR: 50 }) }),
  Object.freeze({ id: 'armor', label: 'Armor (OQ/SR/MA)', weights: Object.freeze({ OQ: 34, SR: 33, MA: 33 }) }),
  Object.freeze({ id: 'food', label: 'Chef (OQ/PE/FL)', weights: Object.freeze({ OQ: 50, PE: 25, FL: 25 }) }),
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

function formatTtl(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'Expired';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${totalSec}s`;
}

function formatStats(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const parts = [];
  const keys = Object.keys(stats);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    parts.push(`${key} ${stats[key]}`);
  }
  return parts.join(' | ');
}

function formatWeights(weights) {
  if (!weights || typeof weights !== 'object') return '';
  const keys = Object.keys(weights);
  if (keys.length === 0) return '';
  const parts = [];
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    parts.push(`${key}:${weights[key]}`);
  }
  return parts.join(' ');
}

function slugRuleId(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function mountResourceSpawnAlertsPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  let activeTab = TAB_KEYS.includes(opts.initialTab) ? opts.initialTab : 'spawns';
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

  const root = makeEl(doc, 'div', 'parity-rsa-panel');
  setData(root, 'parityFeature', 'resource-spawn-alerts');

  // Header
  const header = makeEl(doc, 'div', 'parity-rsa-header');
  const title = makeEl(doc, 'h3', 'parity-rsa-title', 'Resource Spawn & Stat Alerts');
  const badge = makeEl(doc, 'span', 'parity-rsa-badge', '0 active | 0 rules | 0 alerts');
  setData(badge, 'role', 'summary-badge');
  header.appendChild(title);
  header.appendChild(badge);
  root.appendChild(header);

  // Controls bar: planet filter + weight presets
  const controlsBar = makeEl(doc, 'div', 'parity-rsa-controls');

  const planetLabel = makeEl(doc, 'label', 'parity-rsa-label', 'Planet: ');
  const planetSelect = makeEl(doc, 'select', 'parity-rsa-planet-select');
  setData(planetSelect, 'role', 'planet-filter');
  planetLabel.appendChild(planetSelect);
  controlsBar.appendChild(planetLabel);

  const weightsLabel = makeEl(doc, 'span', 'parity-rsa-weights-label', 'Weights: ');
  const weightsBar = makeEl(doc, 'div', 'parity-rsa-weights-bar');
  setData(weightsBar, 'role', 'weight-presets');
  weightsBar.appendChild(weightsLabel);

  for (let i = 0; i < WEIGHT_PRESETS.length; i += 1) {
    const preset = WEIGHT_PRESETS[i];
    const btn = makeEl(doc, 'button', 'parity-rsa-preset-btn', preset.label);
    btn.type = 'button';
    setData(btn, 'action', 'weight-preset');
    setData(btn, 'preset', preset.id);
    addStatic(btn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.rankForWeights !== 'function') return;
      const res = runtime.rankForWeights({ ...preset.weights });
      setStatus(res && res.ok ? `Ranked by ${preset.label}` : `Weight error: ${res?.error ?? 'failed'}`);
    });
    weightsBar.appendChild(btn);
  }
  controlsBar.appendChild(weightsBar);

  const statusEl = makeEl(doc, 'div', 'parity-rsa-status', '');
  setData(statusEl, 'role', 'status');
  controlsBar.appendChild(statusEl);
  root.appendChild(controlsBar);

  // Tab bar
  const tabBar = makeEl(doc, 'div', 'parity-rsa-tabs');
  setData(tabBar, 'role', 'tablist');
  const tabButtons = {};
  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const key = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'parity-rsa-tab', TAB_LABELS[key]);
    btn.type = 'button';
    setData(btn, 'tab', key);
    setData(btn, 'role', 'tab');
    addStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      renderBody();
    });
    tabButtons[key] = btn;
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Body container
  const body = makeEl(doc, 'div', 'parity-rsa-body');
  setData(body, 'role', 'tabpanel');
  root.appendChild(body);

  function setStatus(msg) {
    statusText = String(msg ?? '');
    statusEl.textContent = statusText;
  }

  function syncPlanetOptions(snapshot) {
    const planets = Array.isArray(snapshot?.planets) ? snapshot.planets : [];
    const current = typeof snapshot?.planetFilter === 'string' ? snapshot.planetFilter : 'all';
    clearNode(planetSelect);

    const allOpt = makeEl(doc, 'option', '', 'All Planets');
    allOpt.value = 'all';
    planetSelect.appendChild(allOpt);

    for (let i = 0; i < planets.length; i += 1) {
      const p = String(planets[i]);
      const opt = makeEl(doc, 'option', '', p);
      opt.value = p;
      planetSelect.appendChild(opt);
    }
    planetSelect.value = current;
  }

  addStatic(planetSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setPlanetFilter !== 'function') return;
    const next = String(planetSelect.value ?? 'all');
    const res = runtime.setPlanetFilter(next);
    setStatus(res && res.ok ? `Filter: ${res.planetFilter}` : `Filter error: ${res?.error ?? 'failed'}`);
  });

  function renderSpawnsTab(snapshot) {
    const rawRankings = Array.isArray(snapshot?.rankings)
      ? snapshot.rankings
      : Array.isArray(snapshot?.activeSpawns)
        ? snapshot.activeSpawns
        : [];
    const rankings = rawRankings.filter((sp) => sp && typeof sp === 'object' && !Array.isArray(sp));
    const weightsText = formatWeights(snapshot?.activeWeights);
    const meta = makeEl(
      doc,
      'div',
      'parity-rsa-meta',
      weightsText ? `Ranking Formula: ${weightsText}` : 'Ranking Formula: default',
    );
    setData(meta, 'role', 'active-weights');
    body.appendChild(meta);

    if (rankings.length === 0) {
      const empty = makeEl(doc, 'p', 'parity-rsa-empty', 'No active spawns match the current filter.');
      setData(empty, 'role', 'empty-spawns');
      body.appendChild(empty);
      return;
    }

    const table = makeEl(doc, 'table', 'parity-rsa-table');
    setData(table, 'role', 'rankings-table');

    const thead = makeEl(doc, 'thead', '');
    const headRow = makeEl(doc, 'tr', '');
    const headers = ['Rank', 'Resource', 'Class', 'Planets', 'Score', 'TTL', 'Stats', 'Action'];
    for (let i = 0; i < headers.length; i += 1) {
      headRow.appendChild(makeEl(doc, 'th', '', headers[i]));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = makeEl(doc, 'tbody', '');
    for (let i = 0; i < rankings.length; i += 1) {
      const sp = rankings[i];
      const tr = makeEl(doc, 'tr', 'parity-rsa-spawn-row');
      setData(tr, 'spawnId', sp.id ?? '');

      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-rank', String(sp.rank ?? i + 1)));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-name', sp.name ?? sp.id ?? ''));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-class', sp.resourceClass ?? ''));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-planets', Array.isArray(sp.planets) ? sp.planets.join(', ') : ''));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-score', typeof sp.score === 'number' && Number.isFinite(sp.score) ? sp.score.toFixed(2) : '0.00'));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-ttl', formatTtl(sp.ttlRemainingMs)));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-stats', formatStats(sp.stats)));

      const actionTd = makeEl(doc, 'td', 'parity-rsa-actions');
      const despawnBtn = makeEl(doc, 'button', 'parity-rsa-despawn-btn', 'Despawn');
      despawnBtn.type = 'button';
      setData(despawnBtn, 'action', 'despawn');
      setData(despawnBtn, 'spawnId', sp.id ?? '');
      addDynamic(despawnBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.despawn !== 'function') return;
        const res = runtime.despawn(sp.id);
        setStatus(res && res.ok ? `Despawned ${sp.name ?? sp.id}` : `Despawn error: ${res?.error ?? 'failed'}`);
      });
      actionTd.appendChild(despawnBtn);
      tr.appendChild(actionTd);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    body.appendChild(table);
  }

  function renderRulesTab(snapshot) {
    // Compact rule builder form
    const form = makeEl(doc, 'div', 'parity-rsa-rule-form');
    setData(form, 'role', 'rule-form');

    const idInput = makeEl(doc, 'input', 'parity-rsa-input');
    idInput.type = 'text';
    idInput.placeholder = 'Rule ID (e.g. high_oq)';
    setData(idInput, 'role', 'rule-id-input');

    const labelInput = makeEl(doc, 'input', 'parity-rsa-input');
    labelInput.type = 'text';
    labelInput.placeholder = 'Label (optional)';
    setData(labelInput, 'role', 'rule-label-input');

    const statSelect = makeEl(doc, 'select', 'parity-rsa-select');
    setData(statSelect, 'role', 'rule-stat-select');
    for (let i = 0; i < ATTR_KEYS.length; i += 1) {
      const opt = makeEl(doc, 'option', '', ATTR_KEYS[i]);
      opt.value = ATTR_KEYS[i];
      statSelect.appendChild(opt);
    }
    statSelect.value = 'OQ';

    const opSelect = makeEl(doc, 'select', 'parity-rsa-select');
    setData(opSelect, 'role', 'rule-op-select');
    for (let i = 0; i < RULE_OPS.length; i += 1) {
      const opt = makeEl(doc, 'option', '', RULE_OPS[i]);
      opt.value = RULE_OPS[i];
      opSelect.appendChild(opt);
    }
    opSelect.value = '>=';

    const valInput = makeEl(doc, 'input', 'parity-rsa-input');
    valInput.type = 'number';
    valInput.placeholder = '0-1000';
    valInput.value = '900';
    setData(valInput, 'role', 'rule-value-input');

    const addBtn = makeEl(doc, 'button', 'parity-rsa-add-rule-btn', 'Add Rule');
    addBtn.type = 'button';
    setData(addBtn, 'action', 'add-rule');

    addDynamic(addBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.addWatchRule !== 'function') return;
      const rawId = String(idInput.value ?? '').trim() || slugRuleId(`${statSelect.value}_${valInput.value}`);
      const label = String(labelInput.value ?? '').trim() || rawId;
      const stat = String(statSelect.value ?? 'OQ');
      const op = String(opSelect.value ?? '>=');
      const val = Number(String(valInput.value ?? '').trim());
      const res = runtime.addWatchRule({
        id: rawId,
        label,
        conditions: [{ stat, op, value: val }],
      });
      if (res && res.ok) {
        idInput.value = '';
        labelInput.value = '';
        setStatus(`Added rule ${res.rule.label}`);
      } else {
        setStatus(`Rule error: ${res?.error ?? 'failed'}`);
      }
    });

    form.appendChild(idInput);
    form.appendChild(labelInput);
    form.appendChild(statSelect);
    form.appendChild(opSelect);
    form.appendChild(valInput);
    form.appendChild(addBtn);
    body.appendChild(form);

    const rules = (Array.isArray(snapshot?.rules) ? snapshot.rules : []).filter(
      (r) => r && typeof r === 'object' && !Array.isArray(r),
    );
    if (rules.length === 0) {
      const empty = makeEl(doc, 'p', 'parity-rsa-empty', 'No watch rules configured.');
      setData(empty, 'role', 'empty-rules');
      body.appendChild(empty);
      return;
    }

    const list = makeEl(doc, 'ul', 'parity-rsa-rule-list');
    setData(list, 'role', 'rules-list');
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i];
      const li = makeEl(doc, 'li', 'parity-rsa-rule-item');
      setData(li, 'ruleId', rule.id ?? '');

      const info = makeEl(
        doc,
        'span',
        'parity-rsa-rule-text',
        `${rule.label ?? rule.id}: ${rule.summary ?? ''}${rule.planet && rule.planet !== 'all' ? ` [${rule.planet}]` : ''}`,
      );
      const removeBtn = makeEl(doc, 'button', 'parity-rsa-remove-rule-btn', 'Remove');
      removeBtn.type = 'button';
      setData(removeBtn, 'action', 'remove-rule');
      setData(removeBtn, 'ruleId', rule.id ?? '');
      addDynamic(removeBtn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.removeWatchRule !== 'function') return;
        const res = runtime.removeWatchRule(rule.id);
        setStatus(res && res.ok ? `Removed rule ${rule.id}` : `Remove error: ${res?.error ?? 'failed'}`);
      });

      li.appendChild(info);
      li.appendChild(removeBtn);
      list.appendChild(li);
    }
    body.appendChild(list);
  }

  function renderAlertsTab(snapshot) {
    const alerts = (Array.isArray(snapshot?.alerts) ? snapshot.alerts : []).filter(
      (a) => a && typeof a === 'object' && !Array.isArray(a),
    );
    if (alerts.length === 0) {
      const empty = makeEl(doc, 'p', 'parity-rsa-empty', 'No alerts triggered yet.');
      setData(empty, 'role', 'empty-alerts');
      body.appendChild(empty);
      return;
    }

    const table = makeEl(doc, 'table', 'parity-rsa-table');
    setData(table, 'role', 'alerts-table');

    const thead = makeEl(doc, 'thead', '');
    const headRow = makeEl(doc, 'tr', '');
    const headers = ['Rule', 'Spawn', 'Planets', 'Matched Stats', 'Time (ms)'];
    for (let i = 0; i < headers.length; i += 1) {
      headRow.appendChild(makeEl(doc, 'th', '', headers[i]));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = makeEl(doc, 'tbody', '');
    for (let i = 0; i < alerts.length; i += 1) {
      const alert = alerts[i];
      const tr = makeEl(doc, 'tr', 'parity-rsa-alert-row');
      setData(tr, 'alertId', alert.id ?? '');

      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-alert-rule', `${alert.ruleLabel ?? alert.ruleId} (${alert.ruleSummary ?? ''})`));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-alert-spawn', alert.spawnName ?? alert.spawnId ?? ''));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-alert-planets', Array.isArray(alert.planets) ? alert.planets.join(', ') : ''));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-alert-stats', formatStats(alert.matchedStats)));
      tr.appendChild(makeEl(doc, 'td', 'parity-rsa-alert-time', String(alert.triggeredAtMs ?? 0)));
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
      const isSelected = key === activeTab;
      btn.className = isSelected ? 'parity-rsa-tab parity-rsa-tab-active' : 'parity-rsa-tab';
      setData(btn, 'active', isSelected ? 'true' : 'false');
    }

    const snap = lastSnapshot ?? {};
    if (activeTab === 'rules') renderRulesTab(snap);
    else if (activeTab === 'alerts') renderAlertsTab(snap);
    else renderSpawnsTab(snap);
  }

  function update(snapshot) {
    if (destroyed) return;
    lastSnapshot = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
    const counts = lastSnapshot.counts && typeof lastSnapshot.counts === 'object' && !Array.isArray(lastSnapshot.counts)
      ? lastSnapshot.counts
      : {};
    const activeCount = counts.filteredActiveSpawns ?? counts.activeSpawns ?? 0;
    const ruleCount = counts.rules ?? (Array.isArray(lastSnapshot.rules) ? lastSnapshot.rules.length : 0);
    const alertCount = counts.alerts ?? (Array.isArray(lastSnapshot.alerts) ? lastSnapshot.alerts.length : 0);
    badge.textContent = `${activeCount} active | ${ruleCount} rules | ${alertCount} alerts`;
    syncPlanetOptions(lastSnapshot);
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
