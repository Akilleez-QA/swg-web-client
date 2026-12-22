// Pure-DOM R137 Ranger Area Tracking Radar & Field Camp Module Planner UI panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.
// All dynamic values are rendered strictly via textContent.

const UI_TABS = Object.freeze([
  Object.freeze({ id: 'radar', label: 'Area Radar' }),
  Object.freeze({ id: 'camp', label: 'Field Camp' }),
  Object.freeze({ id: 'log', label: 'Scan Log' }),
]);

const CONTACT_CATEGORIES = Object.freeze([
  'creature',
  'npc',
  'player',
  'harvestable',
]);

const CAMP_MODULE_SLOTS = Object.freeze([
  'healing',
  'wound',
  'crafting',
  'shuttle',
  'mission',
  'defense',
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
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function bindListener(node, event, handler, bucket) {
  if (!node || typeof node.addEventListener !== 'function') return;
  node.addEventListener(event, handler);
  if (bucket) bucket.push({ node, event, handler });
}

function clearBucket(bucket) {
  for (let i = 0; i < bucket.length; i += 1) {
    const { node, event, handler } = bucket[i];
    if (typeof node.removeEventListener === 'function') {
      node.removeEventListener(event, handler);
    }
  }
  bucket.length = 0;
}

function makeButton(doc, className, label, attrs, handler, bucket) {
  const btn = makeEl(doc, 'button', className, label);
  if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
  if (attrs && typeof attrs === 'object') {
    for (const [k, v] of Object.entries(attrs)) {
      setData(btn, k, v);
    }
  }
  bindListener(btn, 'click', handler, bucket);
  return btn;
}

function parseFinite(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return Number.NaN;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : Number.NaN;
}

function formatNum(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatResult(label, res) {
  if (!res || typeof res !== 'object') return `${label}: ignored`;
  if (!res.ok) return `${label} rejected (${res.code ?? 'error'}): ${res.error ?? 'failed'}`;
  return `${label}: ok`;
}

function formatDurationMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

export function mountRangerTrackingCampPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountRangerTrackingCampPanel requires a valid container element and document');
  }

  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
  const persistentListeners = [];
  const dynamicListeners = [];
  let activeTab = 'radar';
  let latestSnap = null;
  let destroyed = false;
  let unsubscribe = null;

  const selectedCategories = new Set(CONTACT_CATEGORIES);
  let selectedTier = 'basic';
  const selectedModules = new Set();

  const root = makeEl(doc, 'section', 'parity-ranger-tracking-camp-panel');
  setData(root, 'parityFeature', 'ranger-tracking-camp');

  // Header
  const header = makeEl(doc, 'header', 'prtc-header');
  const titleEl = makeEl(doc, 'h3', 'prtc-title', opts.title || 'Ranger Tracking & Field Camp');
  const skillBadge = makeEl(doc, 'span', 'prtc-skill-badge', 'Skill 0 · 64m');
  setData(skillBadge, 'role', 'skill-badge');
  const campBadge = makeEl(doc, 'span', 'prtc-camp-badge', 'Camp: none');
  setData(campBadge, 'role', 'camp-badge');
  const statusLine = makeEl(doc, 'div', 'prtc-status', 'Ready');
  setData(statusLine, 'role', 'status-line');
  header.appendChild(titleEl);
  header.appendChild(skillBadge);
  header.appendChild(campBadge);
  header.appendChild(statusLine);
  root.appendChild(header);

  function report(label, res) {
    statusLine.textContent = formatResult(label, res);
    if (onAction) onAction(res);
  }

  // Controls bar
  const controls = makeEl(doc, 'div', 'prtc-controls');
  setData(controls, 'section', 'controls');

  const skillInput = makeEl(doc, 'input', 'prtc-input-skill');
  skillInput.type = 'number';
  skillInput.value = '0';
  setData(skillInput, 'role', 'skill-input');

  const setSkillBtn = makeButton(
    doc,
    'prtc-btn prtc-btn-skill',
    'Set Skill',
    { action: 'set-skill', role: 'set-skill-button' },
    () => {
      if (destroyed || !runtime || typeof runtime.setRangerSkill !== 'function') return;
      const val = parseFinite(skillInput.value);
      const res = runtime.setRangerSkill(val);
      report('Set Skill', res);
    },
    persistentListeners,
  );

  const scanBtn = makeButton(
    doc,
    'prtc-btn prtc-btn-scan',
    'Scan Area',
    { action: 'scan-area', role: 'scan-button' },
    () => {
      if (destroyed || !runtime || typeof runtime.scanArea !== 'function') return;
      const res = runtime.scanArea({ categories: [...selectedCategories] });
      report('Scan Area', res);
    },
    persistentListeners,
  );

  const catBar = makeEl(doc, 'div', 'prtc-category-filters');
  setData(catBar, 'section', 'category-filters');
  const catButtons = new Map();
  for (let i = 0; i < CONTACT_CATEGORIES.length; i += 1) {
    const cat = CONTACT_CATEGORIES[i];
    const btn = makeButton(
      doc,
      'prtc-cat-btn is-active',
      cat,
      { action: 'toggle-category', category: cat, role: `cat-${cat}`, active: 'true' },
      () => {
        if (destroyed) return;
        if (selectedCategories.has(cat)) {
          selectedCategories.delete(cat);
        } else {
          selectedCategories.add(cat);
        }
        const active = selectedCategories.has(cat);
        btn.className = active ? 'prtc-cat-btn is-active' : 'prtc-cat-btn';
        setData(btn, 'active', active ? 'true' : 'false');
        if (latestSnap && activeTab === 'radar') renderRadar(latestSnap);
      },
      persistentListeners,
    );
    catButtons.set(cat, btn);
    catBar.appendChild(btn);
  }

  controls.appendChild(skillInput);
  controls.appendChild(setSkillBtn);
  controls.appendChild(scanBtn);
  controls.appendChild(catBar);
  root.appendChild(controls);

  // Tabs
  const tabBar = makeEl(doc, 'div', 'prtc-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();

  for (let i = 0; i < UI_TABS.length; i += 1) {
    const def = UI_TABS[i];
    const btn = makeButton(
      doc,
      def.id === activeTab ? 'prtc-tab is-active' : 'prtc-tab',
      def.label,
      { tab: def.id, role: `tab-${def.id}` },
      () => {
        if (destroyed || activeTab === def.id) return;
        activeTab = def.id;
        syncTabState();
        if (latestSnap) renderActiveTab(latestSnap);
      },
      persistentListeners,
    );
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Panels
  const radarPanel = makeEl(doc, 'div', 'prtc-panel prtc-panel-radar');
  setData(radarPanel, 'panel', 'radar');
  const campPanel = makeEl(doc, 'div', 'prtc-panel prtc-panel-camp');
  setData(campPanel, 'panel', 'camp');
  const logPanel = makeEl(doc, 'div', 'prtc-panel prtc-panel-log');
  setData(logPanel, 'panel', 'log');

  const panels = new Map([
    ['radar', radarPanel],
    ['camp', campPanel],
    ['log', logPanel],
  ]);

  root.appendChild(radarPanel);
  root.appendChild(campPanel);
  root.appendChild(logPanel);

  function syncTabState() {
    for (const [id, btn] of tabButtons.entries()) {
      const active = id === activeTab;
      btn.className = active ? 'prtc-tab is-active' : 'prtc-tab';
      setData(btn, 'active', active ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    }
    for (const [id, panel] of panels.entries()) {
      const active = id === activeTab;
      if (panel.style && typeof panel.style === 'object') {
        panel.style.display = active ? '' : 'none';
      }
      setData(panel, 'hidden', active ? 'false' : 'true');
    }
  }

  function appendStatRow(parent, label, value, role) {
    const row = makeEl(doc, 'div', 'prtc-stat-row');
    const k = makeEl(doc, 'span', 'prtc-stat-label', label);
    const v = makeEl(doc, 'span', 'prtc-stat-value', value);
    if (role) setData(v, 'role', role);
    row.appendChild(k);
    row.appendChild(v);
    parent.appendChild(row);
  }

  function renderRadar(snap) {
    clearNode(radarPanel);
    const ranger = snap?.ranger;
    const radar = snap?.radar;
    const summary = makeEl(doc, 'div', 'prtc-radar-summary');
    setData(summary, 'role', 'radar-summary');
    const pos = ranger?.position ?? { x: 0, y: 0, z: 0 };
    summary.textContent = `Position (${formatNum(pos.x)}, ${formatNum(pos.y)}, ${formatNum(pos.z)}) · Range ${formatNum(ranger?.trackRadius ?? 0)}m`;
    radarPanel.appendChild(summary);

    const lastScan = radar?.lastScan;
    if (lastScan) {
      appendStatRow(
        radarPanel,
        'Last Scan',
        `${lastScan.detectedCount} detected · ${lastScan.maskedCount} masked · ${lastScan.outOfRangeCount} out of range`,
        'last-scan-summary',
      );
    }

    const contacts = Array.isArray(radar?.contacts) ? radar.contacts : [];
    const visible = contacts.filter((c) => selectedCategories.has(c.category));

    if (visible.length === 0) {
      radarPanel.appendChild(makeEl(doc, 'div', 'prtc-empty', 'No contacts in selected categories'));
      return;
    }

    const listEl = makeEl(doc, 'div', 'prtc-contact-list');
    setData(listEl, 'role', 'contact-list');

    for (let i = 0; i < visible.length; i += 1) {
      const c = visible[i];
      const item = makeEl(doc, 'div', 'prtc-contact-row');
      setData(item, 'role', 'contact-row');
      setData(item, 'contactId', c.id);
      setData(item, 'category', c.category);
      if (c.masked) setData(item, 'masked', 'true');
      if (c.detected) setData(item, 'detected', 'true');

      const nameEl = makeEl(doc, 'span', 'prtc-contact-name', c.name);
      setData(nameEl, 'role', 'contact-name');
      const catEl = makeEl(doc, 'span', 'prtc-contact-cat', c.category);
      const bearingEl = makeEl(
        doc,
        'span',
        'prtc-contact-bearing',
        `${formatNum(c.distance)}m ${c.compass} (${formatNum(c.bearingDeg)}°)`,
      );
      setData(bearingEl, 'role', 'contact-bearing');

      const statusText = !c.inRange
        ? 'out-of-range'
        : c.masked
          ? `masked (${c.effectiveConcealment})`
          : 'detected';
      const statusBadge = makeEl(doc, 'span', 'prtc-contact-status', statusText);
      setData(statusBadge, 'role', 'contact-status');

      item.appendChild(nameEl);
      item.appendChild(catEl);
      item.appendChild(bearingEl);
      item.appendChild(statusBadge);
      listEl.appendChild(item);
    }

    radarPanel.appendChild(listEl);
  }

  function renderCamp(snap) {
    clearNode(campPanel);
    const camp = snap?.camp;
    const tiers = Array.isArray(snap?.campTiers) ? snap.campTiers : [];

    // Active camp summary
    const statusBox = makeEl(doc, 'div', 'prtc-camp-status-box');
    setData(statusBox, 'role', 'camp-status-box');
    if (camp && camp.state && camp.state !== 'none') {
      appendStatRow(statusBox, 'Camp', camp.label || camp.tier || 'camp', 'camp-label');
      appendStatRow(statusBox, 'State', camp.state, 'camp-state');
      appendStatRow(
        statusBox,
        'Integrity',
        `${formatNum(camp.integrity)}% (${formatDurationMs(camp.remainingMs)})`,
        'camp-integrity',
      );
      appendStatRow(
        statusBox,
        'Modules',
        camp.modules && camp.modules.length > 0 ? camp.modules.join(', ') : 'none',
        'camp-modules',
      );
      appendStatRow(
        statusBox,
        'Bonuses',
        `Heal +${camp.healBonus} · Wound +${camp.woundBonus} · Def ${camp.defenseRating} · XP x${camp.xpMultiplier}`,
        'camp-bonuses',
      );
      appendStatRow(statusBox, 'Visitors', String(camp.visitorCount ?? 0), 'camp-visitor-count');
    } else {
      statusBox.appendChild(makeEl(doc, 'div', 'prtc-empty', 'No active field camp'));
    }
    campPanel.appendChild(statusBox);

    // Tier selector
    const tierRow = makeEl(doc, 'div', 'prtc-tier-row');
    setData(tierRow, 'section', 'camp-tiers');
    for (let i = 0; i < tiers.length; i += 1) {
      const t = tiers[i];
      const active = t.id === selectedTier;
      const btn = makeButton(
        doc,
        active ? 'prtc-tier-btn is-selected' : 'prtc-tier-btn',
        `${t.label} (S${t.minSkill}/${t.maxSlots})`,
        {
          action: 'select-tier',
          tier: t.id,
          role: `tier-${t.id}`,
          selected: active ? 'true' : 'false',
        },
        () => {
          if (destroyed) return;
          selectedTier = t.id;
          if (latestSnap) renderCamp(latestSnap);
        },
        dynamicListeners,
      );
      tierRow.appendChild(btn);
    }
    campPanel.appendChild(tierRow);

    // Module toggles
    const modRow = makeEl(doc, 'div', 'prtc-module-row');
    setData(modRow, 'section', 'camp-modules');
    for (let i = 0; i < CAMP_MODULE_SLOTS.length; i += 1) {
      const mod = CAMP_MODULE_SLOTS[i];
      const active = selectedModules.has(mod);
      const btn = makeButton(
        doc,
        active ? 'prtc-mod-btn is-selected' : 'prtc-mod-btn',
        mod,
        {
          action: 'toggle-module',
          module: mod,
          role: `mod-${mod}`,
          selected: active ? 'true' : 'false',
        },
        () => {
          if (destroyed) return;
          if (selectedModules.has(mod)) {
            selectedModules.delete(mod);
          } else {
            selectedModules.add(mod);
          }
          if (latestSnap) renderCamp(latestSnap);
        },
        dynamicListeners,
      );
      modRow.appendChild(btn);
    }
    campPanel.appendChild(modRow);

    // Deploy / Teardown actions
    const actionRow = makeEl(doc, 'div', 'prtc-camp-actions');
    const deployBtn = makeButton(
      doc,
      'prtc-btn prtc-btn-deploy',
      'Deploy Camp',
      { action: 'deploy-camp', role: 'deploy-camp-button' },
      () => {
        if (destroyed || !runtime || typeof runtime.deployCamp !== 'function') return;
        const res = runtime.deployCamp({
          tier: selectedTier,
          modules: [...selectedModules],
        });
        report('Deploy Camp', res);
      },
      dynamicListeners,
    );
    const teardownBtn = makeButton(
      doc,
      'prtc-btn prtc-btn-teardown',
      'Teardown Camp',
      { action: 'teardown-camp', role: 'teardown-camp-button' },
      () => {
        if (destroyed || !runtime || typeof runtime.teardownCamp !== 'function') return;
        const res = runtime.teardownCamp();
        report('Teardown Camp', res);
      },
      dynamicListeners,
    );
    actionRow.appendChild(deployBtn);
    actionRow.appendChild(teardownBtn);
    campPanel.appendChild(actionRow);

    // Visitor controls
    const visitorRow = makeEl(doc, 'div', 'prtc-visitor-row');
    const visitorInput = makeEl(doc, 'input', 'prtc-input-visitor');
    visitorInput.type = 'text';
    visitorInput.value = 'visitor_1';
    setData(visitorInput, 'role', 'visitor-input');

    const enterBtn = makeButton(
      doc,
      'prtc-btn prtc-btn-enter',
      'Enter Camp',
      { action: 'enter-camp', role: 'enter-camp-button' },
      () => {
        if (destroyed || !runtime || typeof runtime.enterCamp !== 'function') return;
        const id = String(visitorInput.value ?? '').trim();
        const res = runtime.enterCamp(id);
        report('Enter Camp', res);
      },
      dynamicListeners,
    );
    const leaveBtn = makeButton(
      doc,
      'prtc-btn prtc-btn-leave',
      'Leave Camp',
      { action: 'leave-camp', role: 'leave-camp-button' },
      () => {
        if (destroyed || !runtime || typeof runtime.leaveCamp !== 'function') return;
        const id = String(visitorInput.value ?? '').trim();
        const res = runtime.leaveCamp(id);
        report('Leave Camp', res);
      },
      dynamicListeners,
    );

    visitorRow.appendChild(visitorInput);
    visitorRow.appendChild(enterBtn);
    visitorRow.appendChild(leaveBtn);
    campPanel.appendChild(visitorRow);

    // Visitor list
    if (camp && Array.isArray(camp.visitors) && camp.visitors.length > 0) {
      const vList = makeEl(doc, 'div', 'prtc-visitor-list');
      setData(vList, 'role', 'visitor-list');
      for (let i = 0; i < camp.visitors.length; i += 1) {
        const v = camp.visitors[i];
        const vEl = makeEl(doc, 'div', 'prtc-visitor-item', `${v.label} (${v.id})`);
        setData(vEl, 'role', 'visitor-item');
        vList.appendChild(vEl);
      }
      campPanel.appendChild(vList);
    }
  }

  function renderLog(snap) {
    clearNode(logPanel);
    const entries = Array.isArray(snap?.scanLog) ? snap.scanLog : [];
    if (entries.length === 0) {
      logPanel.appendChild(makeEl(doc, 'div', 'prtc-empty', 'Scan log is empty'));
      return;
    }

    const listEl = makeEl(doc, 'div', 'prtc-log-list');
    setData(listEl, 'role', 'scan-log-list');
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const e = entries[i];
      const row = makeEl(doc, 'div', 'prtc-log-row');
      setData(row, 'role', 'scan-log-row');
      const meta = makeEl(doc, 'span', 'prtc-log-meta', `[#${e.seq} · ${e.nowMs}ms · ${e.type}]`);
      const detail = makeEl(doc, 'span', 'prtc-log-detail', e.detail);
      setData(detail, 'role', 'scan-log-detail');
      row.appendChild(meta);
      row.appendChild(detail);
      listEl.appendChild(row);
    }
    logPanel.appendChild(listEl);
  }

  function renderActiveTab(snap) {
    clearBucket(dynamicListeners);
    if (activeTab === 'radar') {
      renderRadar(snap);
    } else if (activeTab === 'camp') {
      renderCamp(snap);
    } else {
      renderLog(snap);
    }
  }

  function update(snap) {
    if (destroyed) return;
    const next = snap || (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!next) return;
    latestSnap = next;

    skillBadge.textContent = `Skill ${next.ranger?.skill ?? 0} · ${formatNum(next.ranger?.trackRadius ?? 0)}m`;
    const campState = next.camp?.state ?? 'none';
    const campLabel = next.camp?.label ? `${next.camp.label} [${campState}]` : `Camp: ${campState}`;
    campBadge.textContent = campLabel;

    syncTabState();
    renderActiveTab(next);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearBucket(dynamicListeners);
    clearBucket(persistentListeners);
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  container.appendChild(root);
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  update(runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
