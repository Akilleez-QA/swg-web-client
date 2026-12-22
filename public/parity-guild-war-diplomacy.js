// Pure-DOM Guild War Diplomacy, Alliances & Enemy Killboard panel renderer.
// Safe DOM element creation and textContent assignment only; zero external deps.

const TAB_DEFS = Object.freeze([
  Object.freeze({ key: 'wars', label: 'Wars & Treaties' }),
  Object.freeze({ key: 'alliances', label: 'Alliances' }),
  Object.freeze({ key: 'killboard', label: 'Killboard' }),
]);

const STATE_LABELS = Object.freeze({
  neutral: 'Neutral',
  warPending: 'War Pending',
  atWar: 'At War',
  peaceOffered: 'Peace Offered',
  allied: 'Allied',
});

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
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

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function mountGuildWarDiplomacyPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  let destroyed = false;
  let activeTab =
    opts.initialTab === 'alliances' || opts.initialTab === 'killboard' ? opts.initialTab : 'wars';
  let lastSnapshot = null;

  const staticBindings = [];
  let dynamicBindings = [];

  function bindStatic(node, event, handler) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      staticBindings.push({ node, event, handler });
    }
  }

  function bindDynamic(node, event, handler) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      dynamicBindings.push({ node, event, handler });
    }
  }

  function clearDynamicBindings() {
    for (let i = 0; i < dynamicBindings.length; i += 1) {
      const b = dynamicBindings[i];
      if (typeof b.node?.removeEventListener === 'function') {
        b.node.removeEventListener(b.event, b.handler);
      }
    }
    dynamicBindings = [];
  }

  const root = makeEl(doc, 'div', 'parity-guild-war-diplomacy-panel');
  setData(root, 'parityFeature', 'guild-war-diplomacy');
  root.setAttribute('data-parity-feature', 'guild-war-diplomacy');

  // Header
  const header = makeEl(doc, 'header', 'pgwd-header');
  const titleEl = makeEl(doc, 'h2', 'pgwd-title', opts.title || 'Guild War Diplomacy');
  const guildBadge = makeEl(doc, 'span', 'pgwd-guild-badge', '');
  const summaryEl = makeEl(doc, 'span', 'pgwd-summary', 'Initializing');
  header.appendChild(titleEl);
  header.appendChild(guildBadge);
  header.appendChild(summaryEl);
  root.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pgwd-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = makeEl(doc, 'button', `pgwd-tab-btn pgwd-tab-${def.key}`, def.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    setData(btn, 'tab', def.key);
    btn.setAttribute('data-tab', def.key);
    bindStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.key;
      syncTabState();
      if (lastSnapshot) renderBody(lastSnapshot);
    });
    tabButtons.set(def.key, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Active tab containers
  const warsPane = makeEl(doc, 'section', 'pgwd-pane pgwd-pane-wars');
  setData(warsPane, 'pane', 'wars');
  const alliancesPane = makeEl(doc, 'section', 'pgwd-pane pgwd-pane-alliances');
  setData(alliancesPane, 'pane', 'alliances');
  const killboardPane = makeEl(doc, 'section', 'pgwd-pane pgwd-pane-killboard');
  setData(killboardPane, 'pane', 'killboard');

  // Static action controls for Wars & Treaties
  const warControlRow = makeEl(doc, 'div', 'pgwd-controls pgwd-war-controls');
  const warTagInput = makeEl(doc, 'input', 'pgwd-war-tag-input');
  warTagInput.setAttribute('type', 'text');
  warTagInput.setAttribute('placeholder', 'Guild tag...');
  warTagInput.setAttribute('aria-label', 'Target guild tag for war');
  const declareWarBtn = makeEl(doc, 'button', 'pgwd-declare-war-btn', 'Declare War');
  declareWarBtn.setAttribute('type', 'button');
  bindStatic(declareWarBtn, 'click', () => {
    if (destroyed) return;
    const tag = String(warTagInput.value ?? '').trim();
    if (tag && typeof runtime?.declareWar === 'function') {
      runtime.declareWar(tag);
      warTagInput.value = '';
    }
  });
  warControlRow.appendChild(warTagInput);
  warControlRow.appendChild(declareWarBtn);

  const warsList = makeEl(doc, 'div', 'pgwd-wars-list');
  warsPane.appendChild(warControlRow);
  warsPane.appendChild(warsList);

  // Static action controls for Alliances
  const allianceControlRow = makeEl(doc, 'div', 'pgwd-controls pgwd-alliance-controls');
  const allianceTagInput = makeEl(doc, 'input', 'pgwd-alliance-tag-input');
  allianceTagInput.setAttribute('type', 'text');
  allianceTagInput.setAttribute('placeholder', 'Ally guild tag...');
  allianceTagInput.setAttribute('aria-label', 'Target guild tag for alliance');
  const addAllianceBtn = makeEl(doc, 'button', 'pgwd-add-alliance-btn', 'Form Alliance');
  addAllianceBtn.setAttribute('type', 'button');
  bindStatic(addAllianceBtn, 'click', () => {
    if (destroyed) return;
    const tag = String(allianceTagInput.value ?? '').trim();
    if (tag && typeof runtime?.setAlliance === 'function') {
      runtime.setAlliance(tag, true);
      allianceTagInput.value = '';
    }
  });
  allianceControlRow.appendChild(allianceTagInput);
  allianceControlRow.appendChild(addAllianceBtn);

  const alliancesList = makeEl(doc, 'div', 'pgwd-alliances-list');
  alliancesPane.appendChild(allianceControlRow);
  alliancesPane.appendChild(alliancesList);

  // Static filter controls for Killboard
  const killFilterRow = makeEl(doc, 'div', 'pgwd-controls pgwd-kill-controls');
  const killSearchInput = makeEl(doc, 'input', 'pgwd-kill-search-input');
  killSearchInput.setAttribute('type', 'text');
  killSearchInput.setAttribute('placeholder', 'Filter combatants...');
  killSearchInput.setAttribute('aria-label', 'Filter killboard');
  bindStatic(killSearchInput, 'input', () => {
    if (destroyed) return;
    if (typeof runtime?.setFilter === 'function') {
      runtime.setFilter({ search: String(killSearchInput.value ?? '') });
    }
  });
  killFilterRow.appendChild(killSearchInput);

  const killboardBody = makeEl(doc, 'div', 'pgwd-killboard-body');
  killboardPane.appendChild(killFilterRow);
  killboardPane.appendChild(killboardBody);

  root.appendChild(warsPane);
  root.appendChild(alliancesPane);
  root.appendChild(killboardPane);

  function syncTabState() {
    for (const [key, btn] of tabButtons) {
      const selected = key === activeTab;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
    warsPane.hidden = activeTab !== 'wars';
    alliancesPane.hidden = activeTab !== 'alliances';
    killboardPane.hidden = activeTab !== 'killboard';
    if (warsPane.style) warsPane.style.display = activeTab === 'wars' ? '' : 'none';
    if (alliancesPane.style) alliancesPane.style.display = activeTab === 'alliances' ? '' : 'none';
    if (killboardPane.style) killboardPane.style.display = activeTab === 'killboard' ? '' : 'none';
  }

  function renderWarsTab(snapshot) {
    clearChildren(warsList);
    const entries = Array.isArray(snapshot?.diplomacy) ? snapshot.diplomacy : [];
    const visible = entries.filter((e) => e && typeof e === 'object' && !Array.isArray(e) && e.state !== 'allied');
    if (visible.length === 0) {
      warsList.appendChild(makeEl(doc, 'p', 'pgwd-empty', 'No guild wars or pending treaties.'));
      return;
    }

    for (let i = 0; i < visible.length; i += 1) {
      const entry = visible[i];
      const row = makeEl(doc, 'div', `pgwd-war-row pgwd-state-${entry.state}`);
      setData(row, 'guildTag', entry.tag);
      setData(row, 'state', entry.state);

      const label = makeEl(doc, 'span', 'pgwd-guild-tag', entry.tag);
      const nameEl = makeEl(doc, 'span', 'pgwd-guild-name', entry.name || entry.tag);
      const badge = makeEl(doc, 'span', 'pgwd-state-badge', STATE_LABELS[entry.state] || entry.state);
      row.appendChild(label);
      row.appendChild(nameEl);
      row.appendChild(badge);

      if (entry.state === 'atWar' || entry.state === 'peaceOffered') {
        const timer = makeEl(
          doc,
          'span',
          'pgwd-war-timer',
          `Duration: ${formatDuration(entry.warDurationMs)}`,
        );
        row.appendChild(timer);
      } else if (entry.state === 'warPending') {
        const timer = makeEl(
          doc,
          'span',
          'pgwd-war-timer',
          `Pending: ${formatDuration(entry.warPendingDurationMs)}`,
        );
        row.appendChild(timer);
      }

      const actions = makeEl(doc, 'span', 'pgwd-row-actions');
      if (entry.state === 'neutral') {
        const btn = makeEl(doc, 'button', 'pgwd-btn-declare', 'Declare War');
        btn.setAttribute('type', 'button');
        setData(btn, 'action', 'declareWar');
        setData(btn, 'guildTag', entry.tag);
        bindDynamic(btn, 'click', () => {
          if (!destroyed && typeof runtime?.declareWar === 'function') {
            runtime.declareWar(entry.tag);
          }
        });
        actions.appendChild(btn);
      } else if (entry.state === 'warPending') {
        const btn = makeEl(doc, 'button', 'pgwd-btn-accept-war', 'Accept War');
        btn.setAttribute('type', 'button');
        setData(btn, 'action', 'acceptWar');
        setData(btn, 'guildTag', entry.tag);
        bindDynamic(btn, 'click', () => {
          if (!destroyed && typeof runtime?.acceptWar === 'function') {
            runtime.acceptWar(entry.tag);
          }
        });
        actions.appendChild(btn);
      } else if (entry.state === 'atWar') {
        const btn = makeEl(doc, 'button', 'pgwd-btn-offer-peace', 'Offer Peace');
        btn.setAttribute('type', 'button');
        setData(btn, 'action', 'offerPeace');
        setData(btn, 'guildTag', entry.tag);
        bindDynamic(btn, 'click', () => {
          if (!destroyed && typeof runtime?.offerPeace === 'function') {
            runtime.offerPeace(entry.tag);
          }
        });
        actions.appendChild(btn);
      } else if (entry.state === 'peaceOffered') {
        const btn = makeEl(doc, 'button', 'pgwd-btn-accept-peace', 'Accept Peace');
        btn.setAttribute('type', 'button');
        setData(btn, 'action', 'acceptPeace');
        setData(btn, 'guildTag', entry.tag);
        bindDynamic(btn, 'click', () => {
          if (!destroyed && typeof runtime?.acceptPeace === 'function') {
            runtime.acceptPeace(entry.tag);
          }
        });
        actions.appendChild(btn);
      }

      row.appendChild(actions);
      warsList.appendChild(row);
    }
  }

  function renderAlliancesTab(snapshot) {
    clearChildren(alliancesList);
    const alliances = (Array.isArray(snapshot?.alliances) ? snapshot.alliances : []).filter(
      (a) => a && typeof a === 'object' && !Array.isArray(a),
    );
    const neutrals = (Array.isArray(snapshot?.neutralGuilds) ? snapshot.neutralGuilds : []).filter(
      (g) => g && typeof g === 'object' && !Array.isArray(g),
    );

    const activeHeading = makeEl(doc, 'h3', 'pgwd-subheading', 'Active Alliances');
    alliancesList.appendChild(activeHeading);

    if (alliances.length === 0) {
      alliancesList.appendChild(makeEl(doc, 'p', 'pgwd-empty', 'No active alliances.'));
    } else {
      for (let i = 0; i < alliances.length; i += 1) {
        const ally = alliances[i];
        const row = makeEl(doc, 'div', 'pgwd-alliance-row');
        setData(row, 'guildTag', ally.tag);
        row.appendChild(makeEl(doc, 'span', 'pgwd-guild-tag', ally.tag));
        row.appendChild(makeEl(doc, 'span', 'pgwd-guild-name', ally.name || ally.tag));
        row.appendChild(
          makeEl(doc, 'span', 'pgwd-alliance-timer', `Allied: ${formatDuration(ally.allianceDurationMs)}`),
        );
        const breakBtn = makeEl(doc, 'button', 'pgwd-btn-break-alliance', 'Break Alliance');
        breakBtn.setAttribute('type', 'button');
        setData(breakBtn, 'action', 'breakAlliance');
        setData(breakBtn, 'guildTag', ally.tag);
        bindDynamic(breakBtn, 'click', () => {
          if (!destroyed && typeof runtime?.setAlliance === 'function') {
            runtime.setAlliance(ally.tag, false);
          }
        });
        row.appendChild(breakBtn);
        alliancesList.appendChild(row);
      }
    }

    if (neutrals.length > 0) {
      const candidateHeading = makeEl(doc, 'h3', 'pgwd-subheading', 'Neutral Guilds');
      alliancesList.appendChild(candidateHeading);
      for (let i = 0; i < neutrals.length; i += 1) {
        const g = neutrals[i];
        const row = makeEl(doc, 'div', 'pgwd-neutral-row');
        setData(row, 'guildTag', g.tag);
        row.appendChild(makeEl(doc, 'span', 'pgwd-guild-tag', g.tag));
        row.appendChild(makeEl(doc, 'span', 'pgwd-guild-name', g.name || g.tag));
        const allyBtn = makeEl(doc, 'button', 'pgwd-btn-form-alliance', 'Form Alliance');
        allyBtn.setAttribute('type', 'button');
        setData(allyBtn, 'action', 'formAlliance');
        setData(allyBtn, 'guildTag', g.tag);
        bindDynamic(allyBtn, 'click', () => {
          if (!destroyed && typeof runtime?.setAlliance === 'function') {
            runtime.setAlliance(g.tag, true);
          }
        });
        row.appendChild(allyBtn);
        alliancesList.appendChild(row);
      }
    }
  }

  function renderKillboardTab(snapshot) {
    clearChildren(killboardBody);
    const kb = snapshot?.killboard && typeof snapshot.killboard === 'object' && !Array.isArray(snapshot.killboard)
      ? snapshot.killboard
      : { entries: [], combatants: [], totalKills: 0 };
    const combatants = (Array.isArray(kb.combatants) ? kb.combatants : []).filter(
      (c) => c && typeof c === 'object' && !Array.isArray(c),
    );
    const entries = (Array.isArray(kb.entries) ? kb.entries : []).filter(
      (ev) => ev && typeof ev === 'object' && !Array.isArray(ev),
    );

    const statsBar = makeEl(
      doc,
      'p',
      'pgwd-killboard-summary',
      `Total Kills: ${kb.totalKills ?? 0} | Combatants: ${combatants.length}`,
    );
    killboardBody.appendChild(statsBar);

    const leadersHeading = makeEl(doc, 'h3', 'pgwd-subheading', 'Combatant Standings');
    killboardBody.appendChild(leadersHeading);

    if (combatants.length === 0) {
      killboardBody.appendChild(makeEl(doc, 'p', 'pgwd-empty', 'No combatant kills recorded.'));
    } else {
      const list = makeEl(doc, 'div', 'pgwd-combatant-list');
      for (let i = 0; i < combatants.length; i += 1) {
        const c = combatants[i];
        const row = makeEl(
          doc,
          'div',
          'pgwd-combatant-row',
          `${c.name} — K: ${c.kills} / D: ${c.deaths} (K/D ${c.kdRatio}) | Streak: ${c.currentStreak} (Best: ${c.bestStreak})`,
        );
        list.appendChild(row);
      }
      killboardBody.appendChild(list);
    }

    const feedHeading = makeEl(doc, 'h3', 'pgwd-subheading', 'Recent Kills');
    killboardBody.appendChild(feedHeading);

    if (entries.length === 0) {
      killboardBody.appendChild(makeEl(doc, 'p', 'pgwd-empty', 'No kill events recorded.'));
    } else {
      const feed = makeEl(doc, 'div', 'pgwd-kill-feed');
      for (let i = 0; i < entries.length; i += 1) {
        const ev = entries[i];
        const row = makeEl(
          doc,
          'div',
          'pgwd-kill-row',
          `[${ev.warTag}] ${ev.killer} defeated ${ev.victim} (streak ${ev.killerStreak})`,
        );
        feed.appendChild(row);
      }
      killboardBody.appendChild(feed);
    }
  }

  function renderBody(snapshot) {
    clearDynamicBindings();
    if (activeTab === 'wars') {
      renderWarsTab(snapshot);
    } else if (activeTab === 'alliances') {
      renderAlliancesTab(snapshot);
    } else {
      renderKillboardTab(snapshot);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;

    const guildText = snapshot.ownGuildName
      ? `${snapshot.ownGuildName}${snapshot.ownGuildTag ? ` <${snapshot.ownGuildTag}>` : ''}`
      : snapshot.ownGuildTag
        ? `<${snapshot.ownGuildTag}>`
        : '';
    guildBadge.textContent = guildText;

    const s = snapshot.summary && typeof snapshot.summary === 'object' && !Array.isArray(snapshot.summary)
      ? snapshot.summary
      : {};
    summaryEl.textContent = `Wars: ${s.atWarCount ?? 0} | Pending: ${s.warPendingCount ?? 0} | Allies: ${s.alliedCount ?? 0} | Kills: ${s.totalKills ?? 0}`;

    syncTabState();
    renderBody(snapshot);
  }

  const unsubscribe =
    typeof runtime?.subscribe === 'function'
      ? runtime.subscribe((snap) => {
          update(snap);
        })
      : null;

  container.appendChild(root);
  syncTabState();
  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicBindings();
    for (let i = 0; i < staticBindings.length; i += 1) {
      const b = staticBindings[i];
      if (typeof b.node?.removeEventListener === 'function') {
        b.node.removeEventListener(b.event, b.handler);
      }
    }
    staticBindings.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    } else if (typeof container.removeChild === 'function') {
      try {
        container.removeChild(root);
      } catch {
        // Ignore if already detached.
      }
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
