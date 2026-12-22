// Pure-DOM Live Quest Journal & Mission Tracker panel.
// Zero unsafe sinks, zero external deps, XSS-safe textContent rendering only.

const TABS = Object.freeze([
  { id: 'active', label: 'Active Quests' },
  { id: 'completed', label: 'Completed' },
  { id: 'browser', label: 'Mission Browser' },
  { id: 'pinned', label: 'Pinned Helper' },
]);

const MISSION_FILTER_TYPES = Object.freeze([
  'all',
  'destroy',
  'deliver',
  'bounty',
  'dancer',
  'musician',
  'crafting',
  'recon',
  'survey',
  'hunting',
  'escort',
  'other',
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
  if (el.dataset) {
    el.dataset[key] = String(value);
  }
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function formatCredits(value) {
  const n = Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n.toLocaleString('en-US')} cr`;
}

export function mountQuestTrackerPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onSendPacket = typeof opts.onSendPacket === 'function' ? opts.onSendPacket : null;
  const onAcceptMission = typeof opts.onAcceptMission === 'function' ? opts.onAcceptMission : null;
  const onAbortMission = typeof opts.onAbortMission === 'function' ? opts.onAbortMission : null;
  const onCreateWaypoint = typeof opts.onCreateWaypoint === 'function' ? opts.onCreateWaypoint : null;

  let activeTab = TABS.some((t) => t.id === opts.initialTab) ? opts.initialTab : 'active';
  let lastSnapshot = null;
  let destroyed = false;
  const staticCleanups = [];
  let dynamicCleanups = [];

  function bind(el, type, fn) {
    if (!el || typeof el.addEventListener !== 'function') return;
    el.addEventListener(type, fn);
    if (typeof el.removeEventListener === 'function') {
      staticCleanups.push(() => el.removeEventListener(type, fn));
    }
  }

  function bindDynamic(el, type, fn) {
    if (!el || typeof el.addEventListener !== 'function') return;
    el.addEventListener(type, fn);
    if (typeof el.removeEventListener === 'function') {
      dynamicCleanups.push(() => el.removeEventListener(type, fn));
    }
  }

  function clearDynamicListeners() {
    for (const cleanup of dynamicCleanups) {
      cleanup();
    }
    dynamicCleanups = [];
  }

  const root = makeEl(doc, 'div', 'parity-quest-tracker-panel');
  setData(root, 'parityFeature', 'quest-tracker');

  // Header & reward summary strip
  const header = makeEl(doc, 'div', 'parity-qt-header');
  const title = makeEl(doc, 'h3', 'parity-qt-title', 'Quest Journal & Mission Tracker');
  const summary = makeEl(doc, 'div', 'parity-qt-summary', '');
  setData(summary, 'role', 'reward-summary');
  header.appendChild(title);
  header.appendChild(summary);
  root.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'div', 'parity-qt-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'parity-qt-tab', tab.label);
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('type', 'button');
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', tab.id === activeTab ? 'true' : 'false');
    }
    setData(btn, 'role', 'tab');
    setData(btn, 'tabId', tab.id);
    bind(btn, 'click', () => {
      activeTab = tab.id;
      updateTabStyles();
      renderBody(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Browser filter controls (shown on Mission Browser tab)
  const filterBar = makeEl(doc, 'div', 'parity-qt-filters');
  setData(filterBar, 'role', 'filter-bar');

  const searchInput = makeEl(doc, 'input', 'parity-qt-filter-search');
  if (typeof searchInput.setAttribute === 'function') {
    searchInput.setAttribute('type', 'search');
    searchInput.setAttribute('placeholder', 'Search missions...');
    searchInput.setAttribute('aria-label', 'Search missions');
  }
  setData(searchInput, 'role', 'filter-search');

  const typeSelect = makeEl(doc, 'select', 'parity-qt-filter-type');
  if (typeof typeSelect.setAttribute === 'function') {
    typeSelect.setAttribute('aria-label', 'Mission type filter');
  }
  setData(typeSelect, 'role', 'filter-type');
  for (const t of MISSION_FILTER_TYPES) {
    const opt = makeEl(doc, 'option', '', t === 'all' ? 'All types' : t);
    opt.value = t;
    if (typeof opt.setAttribute === 'function') opt.setAttribute('value', t);
    typeSelect.appendChild(opt);
  }

  const planetInput = makeEl(doc, 'input', 'parity-qt-filter-planet');
  if (typeof planetInput.setAttribute === 'function') {
    planetInput.setAttribute('type', 'text');
    planetInput.setAttribute('placeholder', 'Planet');
    planetInput.setAttribute('aria-label', 'Planet filter');
  }
  setData(planetInput, 'role', 'filter-planet');

  const minPayoutInput = makeEl(doc, 'input', 'parity-qt-filter-payout');
  if (typeof minPayoutInput.setAttribute === 'function') {
    minPayoutInput.setAttribute('type', 'number');
    minPayoutInput.setAttribute('min', '0');
    minPayoutInput.setAttribute('placeholder', 'Min payout');
    minPayoutInput.setAttribute('aria-label', 'Minimum payout filter');
  }
  setData(minPayoutInput, 'role', 'filter-min-payout');

  const applyFilterBtn = makeEl(doc, 'button', 'parity-qt-filter-apply', 'Filter');
  if (typeof applyFilterBtn.setAttribute === 'function') applyFilterBtn.setAttribute('type', 'button');
  setData(applyFilterBtn, 'role', 'filter-apply');

  const clearFilterBtn = makeEl(doc, 'button', 'parity-qt-filter-clear', 'Clear');
  if (typeof clearFilterBtn.setAttribute === 'function') clearFilterBtn.setAttribute('type', 'button');
  setData(clearFilterBtn, 'role', 'filter-clear');

  function pushFilters() {
    if (!runtime || typeof runtime.setFilter !== 'function') return;
    const minRaw = Number.parseInt(String(minPayoutInput.value ?? ''), 10);
    const planetVal = String(planetInput.value ?? '').trim();
    const typeVal = String(typeSelect.value ?? 'all');
    runtime.setFilter({
      search: String(searchInput.value ?? ''),
      type: typeVal === 'all' ? null : typeVal,
      planet: planetVal || null,
      minReward: Number.isInteger(minRaw) && minRaw >= 0 ? minRaw : 0,
    });
  }

  bind(applyFilterBtn, 'click', pushFilters);
  bind(searchInput, 'input', pushFilters);
  bind(typeSelect, 'change', pushFilters);
  bind(planetInput, 'change', pushFilters);
  bind(minPayoutInput, 'change', pushFilters);
  bind(clearFilterBtn, 'click', () => {
    searchInput.value = '';
    typeSelect.value = 'all';
    planetInput.value = '';
    minPayoutInput.value = '';
    if (runtime && typeof runtime.setFilter === 'function') {
      runtime.setFilter({ reset: true });
    }
  });

  filterBar.appendChild(searchInput);
  filterBar.appendChild(typeSelect);
  filterBar.appendChild(planetInput);
  filterBar.appendChild(minPayoutInput);
  filterBar.appendChild(applyFilterBtn);
  filterBar.appendChild(clearFilterBtn);
  root.appendChild(filterBar);

  // Body container
  const body = makeEl(doc, 'div', 'parity-qt-body');
  setData(body, 'role', 'panel-body');
  root.appendChild(body);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  function updateTabStyles() {
    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      btn.className = selected ? 'parity-qt-tab is-active' : 'parity-qt-tab';
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
    }
    if (filterBar.style) {
      filterBar.style.display = activeTab === 'browser' ? 'flex' : 'none';
    }
  }

  function makeActionBtn(label, role, itemId, handler) {
    const btn = makeEl(doc, 'button', `parity-qt-btn parity-qt-btn-${role}`, label);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
    setData(btn, 'role', role);
    setData(btn, 'itemId', itemId);
    bindDynamic(btn, 'click', handler);
    return btn;
  }

  function emitPacketSafely(builder, id, callback) {
    let packet = null;
    if (typeof builder === 'function') {
      try {
        packet = builder(id);
      } catch {
        packet = null;
      }
    }
    if (callback) callback(id, packet);
    if (packet && onSendPacket) onSendPacket(packet);
  }

  function renderQuestRow(quest, allowActions) {
    if (!quest || typeof quest !== 'object') return null;
    const row = makeEl(doc, 'div', quest.selected ? 'parity-qt-row is-selected' : 'parity-qt-row');
    setData(row, 'role', 'quest-row');
    setData(row, 'questId', quest.id);

    const headerBtn = makeEl(
      doc,
      'button',
      'parity-qt-row-title',
      `${quest.title} (Lv ${quest.level}${quest.planet ? `, ${quest.planet}` : ''})`,
    );
    if (typeof headerBtn.setAttribute === 'function') headerBtn.setAttribute('type', 'button');
    setData(headerBtn, 'role', 'select-quest');
    setData(headerBtn, 'questId', quest.id);
    bindDynamic(headerBtn, 'click', () => {
      if (runtime && typeof runtime.selectQuest === 'function') {
        runtime.selectQuest(quest.id);
      }
    });
    row.appendChild(headerBtn);

    const rewardText = `Rewards: ${formatCredits(quest.rewards?.credits ?? 0)}, ${quest.rewards?.xp ?? 0} XP`;
    row.appendChild(makeEl(doc, 'div', 'parity-qt-rewards', rewardText));

    const tasks = (Array.isArray(quest.tasks) ? quest.tasks : []).filter((t) => t && typeof t === 'object');
    for (const t of tasks) {
      const status = t.completed ? 'Done' : `${t.currentCount}/${t.targetCount}`;
      const timerNote = t.expired ? ' [EXPIRED]' : (t.flashing ? ' [URGENT]' : '');
      const taskEl = makeEl(doc, 'div', 'parity-qt-task', `${t.title}: ${status}${timerNote}`);
      setData(taskEl, 'role', 'task-row');
      setData(taskEl, 'taskId', t.key);
      row.appendChild(taskEl);
    }

    if (allowActions) {
      const actions = makeEl(doc, 'div', 'parity-qt-actions');
      actions.appendChild(
        makeActionBtn(quest.pinned ? 'Unpin' : 'Pin', 'pin', quest.id, () => {
          if (runtime && typeof runtime.toggleTracked === 'function') {
            runtime.toggleTracked(quest.id);
          }
        }),
      );
      actions.appendChild(
        makeActionBtn('Waypoint', 'waypoint', quest.id, () => {
          emitPacketSafely(runtime?.buildCreateWaypoint, quest.id, onCreateWaypoint);
        }),
      );
      row.appendChild(actions);
    }

    return row;
  }

  function renderActiveTab(snap) {
    const quests = (Array.isArray(snap?.activeQuests) ? snap.activeQuests : []).filter((q) => q && typeof q === 'object');
    const missions = (Array.isArray(snap?.activeMissions) ? snap.activeMissions : []).filter((m) => m && typeof m === 'object');

    if (quests.length === 0 && missions.length === 0) {
      body.appendChild(makeEl(doc, 'div', 'parity-qt-empty', 'No active quests or missions'));
      return;
    }

    for (const q of quests) {
      body.appendChild(renderQuestRow(q, true));
    }

    for (const m of missions) {
      const row = makeEl(doc, 'div', 'parity-qt-row parity-qt-active-mission');
      setData(row, 'role', 'active-mission-row');
      setData(row, 'missionId', m.id);
      row.appendChild(
        makeEl(
          doc,
          'div',
          'parity-qt-row-title',
          `[Mission: ${m.type}] ${m.title}${m.planet ? ` (${m.planet})` : ''}`,
        ),
      );
      row.appendChild(
        makeEl(doc, 'div', 'parity-qt-rewards', `Payout: ${formatCredits(m.payment)}`),
      );
      const actions = makeEl(doc, 'div', 'parity-qt-actions');
      actions.appendChild(
        makeActionBtn(m.pinned ? 'Unpin' : 'Pin', 'pin', m.id, () => {
          if (runtime && typeof runtime.toggleTracked === 'function') {
            runtime.toggleTracked(m.id);
          }
        }),
      );
      actions.appendChild(
        makeActionBtn('Waypoint', 'waypoint', m.id, () => {
          emitPacketSafely(runtime?.buildCreateWaypoint, m.id, onCreateWaypoint);
        }),
      );
      actions.appendChild(
        makeActionBtn('Abort', 'abort', m.id, () => {
          emitPacketSafely(runtime?.buildAbortMission, m.id, onAbortMission);
        }),
      );
      row.appendChild(actions);
      body.appendChild(row);
    }
  }

  function renderCompletedTab(snap) {
    const quests = (Array.isArray(snap?.completedQuests) ? snap.completedQuests : []).filter((q) => q && typeof q === 'object');
    if (quests.length === 0) {
      body.appendChild(makeEl(doc, 'div', 'parity-qt-empty', 'No completed quests'));
      return;
    }
    for (const q of quests) {
      body.appendChild(renderQuestRow(q, false));
    }
  }

  function renderBrowserTab(snap) {
    const listings = (Array.isArray(snap?.missionBrowser?.listings)
      ? snap.missionBrowser.listings
      : []).filter((m) => m && typeof m === 'object');
    if (listings.length === 0) {
      body.appendChild(makeEl(doc, 'div', 'parity-qt-empty', 'No matching missions'));
      return;
    }
    for (const m of listings) {
      const row = makeEl(doc, 'div', 'parity-qt-row parity-qt-mission-row');
      setData(row, 'role', 'mission-row');
      setData(row, 'missionId', m.id);
      row.appendChild(
        makeEl(
          doc,
          'div',
          'parity-qt-row-title',
          `[${m.type}] ${m.title} — ${m.creator}${m.planet ? ` (${m.planet})` : ''}`,
        ),
      );
      row.appendChild(
        makeEl(
          doc,
          'div',
          'parity-qt-rewards',
          `Payout: ${formatCredits(m.payment)} | Diff: ${m.difficulty}`,
        ),
      );
      const actions = makeEl(doc, 'div', 'parity-qt-actions');
      actions.appendChild(
        makeActionBtn('Accept', 'accept', m.id, () => {
          emitPacketSafely(runtime?.buildAcceptMission, m.id, onAcceptMission);
        }),
      );
      actions.appendChild(
        makeActionBtn(m.pinned ? 'Unpin' : 'Pin', 'pin', m.id, () => {
          if (runtime && typeof runtime.toggleTracked === 'function') {
            runtime.toggleTracked(m.id);
          }
        }),
      );
      actions.appendChild(
        makeActionBtn('Waypoint', 'waypoint', m.id, () => {
          emitPacketSafely(runtime?.buildCreateWaypoint, m.id, onCreateWaypoint);
        }),
      );
      row.appendChild(actions);
      body.appendChild(row);
    }
  }

  function renderPinnedTab(snap) {
    const pinned = (Array.isArray(snap?.pinnedObjectives) ? snap.pinnedObjectives : []).filter((p) => p && typeof p === 'object');
    if (pinned.length === 0) {
      body.appendChild(makeEl(doc, 'div', 'parity-qt-empty', 'No pinned objectives'));
      return;
    }
    for (const item of pinned) {
      const row = makeEl(doc, 'div', 'parity-qt-row parity-qt-pinned-row');
      setData(row, 'role', 'pinned-row');
      setData(row, 'itemId', item.id);
      row.appendChild(
        makeEl(
          doc,
          'div',
          'parity-qt-row-title',
          `[${item.kind}] ${item.title}${item.planet ? ` (${item.planet})` : ''}`,
        ),
      );
      const tasks = (Array.isArray(item.tasks) ? item.tasks : []).filter((t) => t && typeof t === 'object');
      for (const t of tasks) {
        row.appendChild(
          makeEl(
            doc,
            'div',
            'parity-qt-task',
            `${t.title}: ${t.completed ? 'Done' : `${t.currentCount}/${t.targetCount}`}`,
          ),
        );
      }
      const actions = makeEl(doc, 'div', 'parity-qt-actions');
      actions.appendChild(
        makeActionBtn('Unpin', 'pin', item.id, () => {
          if (runtime && typeof runtime.toggleTracked === 'function') {
            runtime.toggleTracked(item.id);
          }
        }),
      );
      actions.appendChild(
        makeActionBtn('Waypoint', 'waypoint', item.id, () => {
          emitPacketSafely(runtime?.buildCreateWaypoint, item.id, onCreateWaypoint);
        }),
      );
      if (item.kind === 'mission') {
        actions.appendChild(
          makeActionBtn('Abort', 'abort', item.id, () => {
            emitPacketSafely(runtime?.buildAbortMission, item.id, onAbortMission);
          }),
        );
      }
      row.appendChild(actions);
      body.appendChild(row);
    }
  }

  function renderBody(snap) {
    clearDynamicListeners();
    clearNode(body);
    if (activeTab === 'completed') {
      renderCompletedTab(snap);
    } else if (activeTab === 'browser') {
      renderBrowserTab(snap);
    } else if (activeTab === 'pinned') {
      renderPinnedTab(snap);
    } else {
      renderActiveTab(snap);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const rawSnap = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    const snap = rawSnap && typeof rawSnap === 'object' ? rawSnap : {};
    lastSnapshot = snap;
    const r = snap.rewards && typeof snap.rewards === 'object' && !Array.isArray(snap.rewards) ? snap.rewards : {};
    summary.textContent = `Pending: ${formatCredits(r.totalPendingCredits ?? 0)} | Earned: ${formatCredits(r.totalEarnedCredits ?? 0)} | XP: ${r.completedQuestXp ?? 0}`;
    updateTabStyles();
    renderBody(snap);
  }

  let unsubscribe = null;
  if (opts.autoSubscribe !== false && runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  updateTabStyles();
  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    while (staticCleanups.length > 0) {
      const fn = staticCleanups.pop();
      fn();
    }
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
