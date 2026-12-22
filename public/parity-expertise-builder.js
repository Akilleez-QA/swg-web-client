// Pure-DOM Expertise Tree, Roadmap & Profession Builder panel.
// Zero external dependencies, pure DOM construction with textContent only,
// works in both browsers and minimal mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'trees', label: 'Expertise Trees' }),
  Object.freeze({ id: 'roadmap', label: 'Roadmap' }),
  Object.freeze({ id: 'skillmods', label: 'Skill Mods' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function formatModValue(value) {
  if (!Number.isFinite(value)) return '0';
  return value >= 0 ? `+${value}` : String(value);
}

function formatNumber(value) {
  return Number.isFinite(value) ? String(value) : '0';
}

export function mountExpertiseBuilderPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountExpertiseBuilderPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountExpertiseBuilderPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountExpertiseBuilderPanel requires an expertise builder runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'trees';
  let lastSnapshot = runtime.getSnapshot();

  const listeners = [];
  const trackListener = (node, type, fn, scope = 'static') => {
    if (typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    listeners.push({ node, type, fn, scope });
  };
  const clearScopedListeners = (scope) => {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      if (listeners[i].scope === scope) {
        if (typeof listeners[i].node.removeEventListener === 'function') {
          listeners[i].node.removeEventListener(listeners[i].type, listeners[i].fn);
        }
        listeners.splice(i, 1);
      }
    }
  };

  const el = makeEl(doc, 'section', 'parity-expertise-builder');
  if (!el.dataset) el.dataset = {};
  el.dataset.parityFeature = 'expertise-builder';
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Expertise Builder');

  // Header
  const header = makeEl(doc, 'header', 'peb-header');
  header.appendChild(makeEl(doc, 'h2', 'peb-title', options.title ?? 'Expertise & Profession Builder'));
  const pointsBadge = makeEl(doc, 'span', 'peb-points-badge', '0 / 45 pts');
  const dirtyBadge = makeEl(doc, 'span', 'peb-dirty-badge', 'committed');
  header.appendChild(pointsBadge);
  header.appendChild(dirtyBadge);
  el.appendChild(header);

  // Action bar
  const actionsBar = makeEl(doc, 'div', 'peb-actions');
  const commitBtn = makeEl(doc, 'button', 'peb-btn-commit', 'Commit Plan');
  commitBtn.type = 'button';
  const resetTreeBtn = makeEl(doc, 'button', 'peb-btn-reset-tree', 'Reset Tree');
  resetTreeBtn.type = 'button';
  const resetAllBtn = makeEl(doc, 'button', 'peb-btn-reset-all', 'Reset All');
  resetAllBtn.type = 'button';
  const feedbackEl = makeEl(doc, 'span', 'peb-feedback', '');
  actionsBar.appendChild(commitBtn);
  actionsBar.appendChild(resetTreeBtn);
  actionsBar.appendChild(resetAllBtn);
  actionsBar.appendChild(feedbackEl);
  el.appendChild(actionsBar);

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'peb-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'peb-tab-btn', tab.label);
    btn.type = 'button';
    if (!btn.dataset) btn.dataset = {};
    btn.dataset.tab = tab.id;
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackListener(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      update(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Tab body container
  const bodyEl = makeEl(doc, 'div', 'peb-body');
  el.appendChild(bodyEl);

  function setFeedback(res, fallbackOk) {
    if (!res) return;
    if (res.ok) {
      feedbackEl.textContent = fallbackOk ?? 'OK';
    } else {
      feedbackEl.textContent = res.error ?? res.code ?? 'Action rejected';
    }
  }

  trackListener(commitBtn, 'click', () => {
    if (destroyed || typeof runtime.commitPlan !== 'function') return;
    const res = runtime.commitPlan();
    setFeedback(res, res?.ok ? `Committed #${res.commitCount} (${res.spentPoints} pts)` : undefined);
  });

  trackListener(resetTreeBtn, 'click', () => {
    if (destroyed || typeof runtime.resetTree !== 'function') return;
    const res = runtime.resetTree(lastSnapshot?.selectedTreeId);
    setFeedback(res, res?.ok ? `Cleared ${res.clearedPoints} pts from tree` : undefined);
  });

  trackListener(resetAllBtn, 'click', () => {
    if (destroyed || typeof runtime.resetTree !== 'function') return;
    const res = runtime.resetTree('all');
    setFeedback(res, res?.ok ? `Reset all trees (${res.clearedPoints} pts cleared)` : undefined);
  });

  function renderTreesTab(snap) {
    const wrap = makeEl(doc, 'div', 'peb-tab-panel peb-trees-panel');
    if (wrap.dataset) wrap.dataset.panel = 'trees';

    const selector = makeEl(doc, 'div', 'peb-tree-selector');
    const trees = (Array.isArray(snap.trees) ? snap.trees : []).filter((t) => t && typeof t === 'object');
    for (const tree of trees) {
      const active = tree.id === snap.selectedTreeId;
      const btn = makeEl(
        doc,
        'button',
        active ? 'peb-tree-btn is-active' : 'peb-tree-btn',
        `${tree.label} (${formatNumber(tree.spentPoints)})`,
      );
      btn.type = 'button';
      if (!btn.dataset) btn.dataset = {};
      btn.dataset.treeId = tree.id;
      setAttr(btn, 'aria-pressed', active ? 'true' : 'false');
      trackListener(btn, 'click', () => {
        if (destroyed || typeof runtime.selectTree !== 'function') return;
        const res = runtime.selectTree(tree.id);
        setFeedback(res, `Selected ${tree.label}`);
      }, 'dynamic');
      selector.appendChild(btn);
    }
    wrap.appendChild(selector);

    if (snap.plan?.hasCycle) {
      wrap.appendChild(makeEl(doc, 'div', 'peb-cycle-warning', 'Prerequisite cycle detected: allocations blocked.'));
    }

    const activeTree = snap.activeTree && typeof snap.activeTree === 'object' ? snap.activeTree : null;
    if (!activeTree || !Array.isArray(activeTree.nodes) || activeTree.nodes.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'peb-empty', 'No expertise nodes in this tree.'));
      return wrap;
    }

    const byTier = new Map();
    for (const node of activeTree.nodes) {
      if (!node || typeof node !== 'object') continue;
      const tier = Number.isInteger(node.tier) ? node.tier : 1;
      let list = byTier.get(tier);
      if (!list) {
        list = [];
        byTier.set(tier, list);
      }
      list.push(node);
    }

    const sortedTiers = [...byTier.keys()].sort((a, b) => a - b);
    for (const tier of sortedTiers) {
      const tierEl = makeEl(doc, 'div', 'peb-tier');
      if (!tierEl.dataset) tierEl.dataset = {};
      tierEl.dataset.tier = String(tier);
      tierEl.appendChild(makeEl(doc, 'h3', 'peb-tier-title', `Tier ${tier}`));

      const grid = makeEl(doc, 'div', 'peb-tier-grid');
      for (const node of byTier.get(tier)) {
        const card = makeEl(doc, 'article', node.rank > 0 ? 'peb-node is-allocated' : 'peb-node');
        if (!card.dataset) card.dataset = {};
        card.dataset.nodeId = node.id;

        const head = makeEl(doc, 'div', 'peb-node-head');
        head.appendChild(makeEl(doc, 'span', 'peb-node-label', node.label));
        head.appendChild(makeEl(doc, 'span', 'peb-node-rank', `${formatNumber(node.rank)} / ${formatNumber(node.maxRank)}`));
        card.appendChild(head);

        card.appendChild(makeEl(doc, 'div', 'peb-node-cost', `Cost: ${formatNumber(node.costPerRank)} pt/rank`));

        if (Array.isArray(node.prereqs) && node.prereqs.length > 0) {
          const prereqs = node.prereqs.filter((p) => p && typeof p === 'object');
          if (prereqs.length > 0) {
            const prereqRow = makeEl(doc, 'div', 'peb-prereqs');
            for (const p of prereqs) {
              const badge = makeEl(
                doc,
                'span',
                p.met ? 'peb-prereq-badge is-met' : 'peb-prereq-badge is-unmet',
                `${p.met ? 'OK' : 'REQ'} ${p.label} >= ${formatNumber(p.minRank)}`,
              );
              prereqRow.appendChild(badge);
            }
            card.appendChild(prereqRow);
          }
        }

        if (Array.isArray(node.skillModEntries) && node.skillModEntries.length > 0) {
          const modEntries = node.skillModEntries.filter((m) => m && typeof m === 'object');
          if (modEntries.length > 0) {
            const modsText = modEntries
              .map((m) => `${m.key} ${formatModValue(m.value)}/rank`)
              .join(', ');
            card.appendChild(makeEl(doc, 'div', 'peb-node-mods', modsText));
          }
        }

        const ctrl = makeEl(doc, 'div', 'peb-node-controls');
        const allocBtn = makeEl(doc, 'button', 'peb-btn-allocate', 'Allocate +');
        allocBtn.type = 'button';
        allocBtn.disabled = !node.canAllocate;
        if (!allocBtn.dataset) allocBtn.dataset = {};
        allocBtn.dataset.nodeId = node.id;
        trackListener(allocBtn, 'click', () => {
          if (destroyed || typeof runtime.allocateRank !== 'function') return;
          const res = runtime.allocateRank(node.id);
          setFeedback(res, res?.ok ? `Allocated ${node.label} (rank ${res.rank})` : undefined);
        }, 'dynamic');

        const deallocBtn = makeEl(doc, 'button', 'peb-btn-deallocate', 'Remove -');
        deallocBtn.type = 'button';
        deallocBtn.disabled = !node.canDeallocate;
        if (!deallocBtn.dataset) deallocBtn.dataset = {};
        deallocBtn.dataset.nodeId = node.id;
        trackListener(deallocBtn, 'click', () => {
          if (destroyed || typeof runtime.deallocateRank !== 'function') return;
          const res = runtime.deallocateRank(node.id);
          setFeedback(res, res?.ok ? `Removed rank from ${node.label} (rank ${res.rank})` : undefined);
        }, 'dynamic');

        ctrl.appendChild(allocBtn);
        ctrl.appendChild(deallocBtn);
        card.appendChild(ctrl);
        grid.appendChild(card);
      }

      tierEl.appendChild(grid);
      wrap.appendChild(tierEl);
    }

    return wrap;
  }

  function renderRoadmapTab(snap) {
    const wrap = makeEl(doc, 'div', 'peb-tab-panel peb-roadmap-panel');
    if (wrap.dataset) wrap.dataset.panel = 'roadmap';

    const roadmap = snap.roadmap && typeof snap.roadmap === 'object' && !Array.isArray(snap.roadmap) ? snap.roadmap : {};
    const tracks = (Array.isArray(snap.tracks) ? snap.tracks : []).filter((t) => t && typeof t === 'object');

    wrap.appendChild(makeEl(doc, 'h3', 'peb-section-title', 'Profession Tracks'));
    const trackRow = makeEl(doc, 'div', 'peb-track-selector');
    for (const track of tracks) {
      const active = track.id === snap.activeTrackId;
      const btn = makeEl(doc, 'button', active ? 'peb-track-btn is-active' : 'peb-track-btn', track.label);
      btn.type = 'button';
      if (!btn.dataset) btn.dataset = {};
      btn.dataset.trackId = track.id;
      setAttr(btn, 'aria-pressed', active ? 'true' : 'false');
      trackListener(btn, 'click', () => {
        if (destroyed || typeof runtime.setRoadmapTrack !== 'function') return;
        const res = runtime.setRoadmapTrack(track.id);
        setFeedback(res, res?.ok ? `Switched track to ${res.label}` : undefined);
      }, 'dynamic');
      trackRow.appendChild(btn);
    }
    wrap.appendChild(trackRow);

    // Level selector
    const levelRow = makeEl(doc, 'div', 'peb-level-controls');
    levelRow.appendChild(
      makeEl(
        doc,
        'span',
        'peb-level-label',
        `Level ${formatNumber(roadmap.plannedLevel)} / ${formatNumber(roadmap.maxLevel)}`,
      ),
    );
    const levelInput = makeEl(doc, 'input', 'peb-level-input');
    levelInput.type = 'number';
    levelInput.min = String(roadmap.minLevel ?? 1);
    levelInput.max = String(roadmap.maxLevel ?? 90);
    levelInput.value = String(roadmap.plannedLevel ?? 1);
    const applyLevelBtn = makeEl(doc, 'button', 'peb-btn-level', 'Set Level');
    applyLevelBtn.type = 'button';
    trackListener(applyLevelBtn, 'click', () => {
      if (destroyed || typeof runtime.setPlannedLevel !== 'function') return;
      const parsed = Number(levelInput.value);
      const res = runtime.setPlannedLevel(parsed);
      setFeedback(res, res?.ok ? `Level set to ${res.plannedLevel}` : undefined);
    }, 'dynamic');
    levelRow.appendChild(levelInput);
    levelRow.appendChild(applyLevelBtn);
    levelRow.appendChild(
      makeEl(
        doc,
        'span',
        'peb-level-allowance',
        `Allowance: ${formatNumber(snap.points?.levelAllowance)} pts`,
      ),
    );
    wrap.appendChild(levelRow);

    // XP Bar
    const pct = Math.max(0, Math.min(100, Math.round((Number.isFinite(roadmap.progressRatio) ? roadmap.progressRatio : 0) * 100)));
    const xpWrap = makeEl(doc, 'div', 'peb-xp-wrap');
    const xpBar = makeEl(doc, 'div', 'peb-xp-bar');
    setAttr(xpBar, 'role', 'progressbar');
    setAttr(xpBar, 'aria-valuemin', '0');
    setAttr(xpBar, 'aria-valuemax', '100');
    setAttr(xpBar, 'aria-valuenow', String(pct));
    const xpFill = makeEl(doc, 'div', 'peb-xp-fill');
    if (xpFill.style) xpFill.style.width = `${pct}%`;
    xpBar.appendChild(xpFill);
    xpWrap.appendChild(xpBar);
    xpWrap.appendChild(
      makeEl(
        doc,
        'div',
        'peb-xp-text',
        `XP: ${formatNumber(roadmap.currentXp)} / ${formatNumber(roadmap.nextLevelXp)} (${pct}%)`,
      ),
    );
    wrap.appendChild(xpWrap);

    // Milestones
    wrap.appendChild(
      makeEl(
        doc,
        'h3',
        'peb-section-title',
        `Milestones (${formatNumber(roadmap.completedMilestones)} / ${formatNumber(roadmap.totalMilestones)})`,
      ),
    );
    const msList = makeEl(doc, 'ul', 'peb-milestones');
    const milestones = (Array.isArray(roadmap.milestones) ? roadmap.milestones : []).filter((m) => m && typeof m === 'object');
    if (milestones.length === 0) {
      msList.appendChild(makeEl(doc, 'li', 'peb-empty', 'No roadmap milestones registered.'));
    } else {
      for (const m of milestones) {
        const item = makeEl(doc, 'li', m.completed ? 'peb-milestone is-complete' : 'peb-milestone');
        item.appendChild(makeEl(doc, 'span', 'peb-milestone-title', m.title));
        item.appendChild(
          makeEl(
            doc,
            'span',
            'peb-milestone-status',
            m.completed ? 'Complete' : `${formatNumber(m.current)} / ${formatNumber(m.target)}`,
          ),
        );
        msList.appendChild(item);
      }
    }
    wrap.appendChild(msList);
    return wrap;
  }

  function renderSkillModsTab(snap) {
    const wrap = makeEl(doc, 'div', 'peb-tab-panel peb-skillmods-panel');
    if (wrap.dataset) wrap.dataset.panel = 'skillmods';

    wrap.appendChild(makeEl(doc, 'h3', 'peb-section-title', 'Aggregated Skill Mods'));
    const entries = (Array.isArray(snap.skillMods?.entries) ? snap.skillMods.entries : []).filter((e) => e && typeof e === 'object');
    if (entries.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'peb-empty', 'Allocate expertise ranks to see skill mod bonuses.'));
    } else {
      const list = makeEl(doc, 'ul', 'peb-skillmod-list');
      for (const entry of entries) {
        const row = makeEl(doc, 'li', 'peb-skillmod-row');
        row.appendChild(makeEl(doc, 'span', 'peb-skillmod-key', entry.key));
        row.appendChild(makeEl(doc, 'span', 'peb-skillmod-value', formatModValue(entry.value)));
        list.appendChild(row);
      }
      wrap.appendChild(list);
    }

    const plan = snap.plan && typeof snap.plan === 'object' && !Array.isArray(snap.plan) ? snap.plan : {};
    const committed = Array.isArray(plan.committedExpertises) ? plan.committedExpertises : [];
    wrap.appendChild(
      makeEl(
        doc,
        'h3',
        'peb-section-title',
        `Committed Plan (#${formatNumber(plan.commitCount)}, ${committed.length} ranks)`,
      ),
    );
    const planText = committed.length > 0 ? committed.join(', ') : 'No committed expertise ranks yet.';
    wrap.appendChild(makeEl(doc, 'div', 'peb-committed-list', planText));

    const skills = Array.isArray(snap.character?.skills) ? snap.character.skills : [];
    if (skills.length > 0) {
      wrap.appendChild(makeEl(doc, 'h3', 'peb-section-title', `Character Skills (${skills.length})`));
      wrap.appendChild(makeEl(doc, 'div', 'peb-skills-list', skills.join(', ')));
    }
    return wrap;
  }

  function update(snapshot) {
    if (destroyed) return;
    if (snapshot && typeof snapshot === 'object') {
      lastSnapshot = snapshot;
    } else if (typeof runtime.getSnapshot === 'function') {
      lastSnapshot = runtime.getSnapshot();
    }
    const snap = lastSnapshot && typeof lastSnapshot === 'object' ? lastSnapshot : {};
    const pts = snap.points && typeof snap.points === 'object' && !Array.isArray(snap.points) ? snap.points : {};
    pointsBadge.textContent = `${formatNumber(pts.spent)} / ${formatNumber(pts.enforcedCap ?? pts.max)} pts (${formatNumber(pts.remaining)} left)`;
    dirtyBadge.textContent = snap.plan?.dirty ? 'unsaved' : 'committed';
    dirtyBadge.className = snap.plan?.dirty ? 'peb-dirty-badge is-dirty' : 'peb-dirty-badge is-clean';

    for (const [id, btn] of tabButtons) {
      const isSelected = id === activeTab;
      btn.className = isSelected ? 'peb-tab-btn is-active' : 'peb-tab-btn';
      setAttr(btn, 'aria-selected', isSelected ? 'true' : 'false');
    }

    clearScopedListeners('dynamic');
    clearNode(bodyEl);
    if (activeTab === 'roadmap') {
      bodyEl.appendChild(renderRoadmapTab(snap));
    } else if (activeTab === 'skillmods') {
      bodyEl.appendChild(renderSkillModsTab(snap));
    } else {
      bodyEl.appendChild(renderTreesTab(snap));
    }
  }

  let unsubscribe = null;
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  container.appendChild(el);
  update(lastSnapshot);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      const { node, type, fn } = listeners[i];
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(type, fn);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
