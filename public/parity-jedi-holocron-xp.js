// Pure-DOM Jedi Holocron, Force Power Regen & Meditation XP Planner panel.
// Zero external dependencies, strictly textContent, zero unsafe sinks,
// works in browsers and minimal mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'holocron-hints', label: 'Holocron Hints' }),
  Object.freeze({ id: 'force-meditation', label: 'Force & Meditation' }),
  Object.freeze({ id: 'xp-planner', label: 'XP Planner' }),
]);

const POSTURES = Object.freeze([
  Object.freeze({ id: 'standing', label: 'Standing' }),
  Object.freeze({ id: 'sitting', label: 'Sitting' }),
  Object.freeze({ id: 'meditating', label: 'Meditating' }),
]);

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

function ensureDataset(node) {
  if (!node.dataset) node.dataset = {};
  return node.dataset;
}

function setStyleProp(node, prop, value) {
  if (node.style) {
    node.style[prop] = value;
  }
}

function formatNum(value) {
  return Number.isFinite(value) ? String(Math.round(value)) : '0';
}

function formatDecimal(value) {
  return Number.isFinite(value) ? value.toFixed(1) : '0.0';
}

function formatDurationSec(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  return `${Math.ceil(ms / 1000)}s`;
}

function buildProgressBar(doc, className, labelText, current, max) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 1;
  const safeCur = Number.isFinite(current) ? Math.max(0, Math.min(current, safeMax)) : 0;
  const pct = Math.round((safeCur / safeMax) * 100);

  const track = makeEl(doc, 'div', className);
  setAttr(track, 'role', 'progressbar');
  setAttr(track, 'aria-label', labelText);
  setAttr(track, 'aria-valuemin', '0');
  setAttr(track, 'aria-valuemax', String(Math.round(safeMax)));
  setAttr(track, 'aria-valuenow', String(Math.round(safeCur)));

  const fill = makeEl(doc, 'div', `${className}-fill`);
  setStyleProp(fill, 'width', `${pct}%`);
  track.appendChild(fill);
  return track;
}

export function mountJediHolocronXpPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountJediHolocronXpPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountJediHolocronXpPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountJediHolocronXpPanel requires a Jedi Holocron XP runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'holocron-hints';
  let latestSnapshot = runtime.getSnapshot();
  let unsubscribe = null;
  const listeners = [];

  function trackListener(node, event, handler, scope = 'static') {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    listeners.push({ node, event, handler, scope });
  }

  function clearScopedListeners(scope) {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      const item = listeners[i];
      if (item.scope === scope) {
        if (typeof item.node.removeEventListener === 'function') {
          item.node.removeEventListener(item.event, item.handler);
        }
        listeners.splice(i, 1);
      }
    }
  }

  const root = makeEl(doc, 'section', 'parity-jedi-holocron-xp');
  ensureDataset(root).parityFeature = 'jedi-holocron-xp';
  setAttr(root, 'role', 'region');
  setAttr(root, 'aria-label', options.title ?? 'Jedi Holocron & Meditation XP Planner');

  // Header
  const header = makeEl(doc, 'header', 'pjhx-header');
  header.appendChild(
    makeEl(doc, 'h2', 'pjhx-title', options.title ?? 'Jedi Holocron & Meditation XP'),
  );
  const discBadge = makeEl(doc, 'span', 'pjhx-disc-badge', 'lightsaber');
  const forceBadge = makeEl(doc, 'span', 'pjhx-force-badge', '100% Force');
  const medBadge = makeEl(doc, 'span', 'pjhx-med-badge', 'idle');
  header.appendChild(discBadge);
  header.appendChild(forceBadge);
  header.appendChild(medBadge);
  root.appendChild(header);

  // Feedback banner
  const feedbackEl = makeEl(doc, 'div', 'pjhx-feedback', '');
  root.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    ensureDataset(feedbackEl).kind = isError ? 'error' : 'info';
  }

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pjhx-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'pjhx-tab-btn', tab.label);
    btn.type = 'button';
    ensureDataset(btn).tab = tab.id;
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackListener(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      update(latestSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Body panel
  const body = makeEl(doc, 'div', 'pjhx-body');
  setAttr(body, 'role', 'tabpanel');
  root.appendChild(body);

  function renderHolocronHintsTab(snap) {
    // Holocron controls
    const holoGrid = makeEl(doc, 'div', 'pjhx-holocron-grid');
    const types = ['jedi', 'sith'];
    for (let i = 0; i < types.length; i += 1) {
      const type = types[i];
      const info = snap.holocrons[type];
      const card = makeEl(doc, 'section', `pjhx-card pjhx-holocron-${type}`);
      card.appendChild(makeEl(doc, 'h3', 'pjhx-section-title', info.label));
      card.appendChild(
        makeEl(
          doc,
          'div',
          'pjhx-holocron-charges',
          `Charges: ${info.charges} / ${info.maxCharges}`,
        ),
      );
      const cdLabel = info.ready
        ? 'Ready'
        : `Cooldown: ${formatDurationSec(info.remainingMs)} (${info.swgProgressPercent}%)`;
      card.appendChild(makeEl(doc, 'div', 'pjhx-holocron-cd', cdLabel));

      const activateBtn = makeEl(doc, 'button', 'pjhx-btn pjhx-btn-activate', `Activate ${info.label}`);
      activateBtn.type = 'button';
      ensureDataset(activateBtn).holocron = type;
      activateBtn.disabled = !info.ready || info.charges <= 0;
      trackListener(
        activateBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.activateHolocron !== 'function') return;
          const res = runtime.activateHolocron(type);
          if (!res?.ok) {
            setFeedback(`Could not activate ${info.label}: ${res?.reason ?? 'error'}`, true);
          } else {
            setFeedback(`Activated ${info.label}: ${res.hint.profession} hint queued.`);
          }
        },
        'body',
      );
      card.appendChild(activateBtn);
      holoGrid.appendChild(card);
    }
    body.appendChild(holoGrid);

    // Active hint card
    const activeCard = makeEl(doc, 'section', 'pjhx-card pjhx-active-hint');
    activeCard.appendChild(makeEl(doc, 'h3', 'pjhx-section-title', 'Active Profession Mastery Hint'));
    if (snap.hints.active) {
      activeCard.appendChild(
        makeEl(
          doc,
          'div',
          'pjhx-hint-title',
          `${snap.hints.active.profession} (${snap.hints.active.holocronType})`,
        ),
      );
      activeCard.appendChild(makeEl(doc, 'p', 'pjhx-hint-message', snap.hints.active.message));
      activeCard.appendChild(
        makeEl(
          doc,
          'div',
          'pjhx-hint-reward',
          `Reward: +${snap.hints.active.xpReward} XP | +${snap.hints.active.forceBonus} Force`,
        ),
      );
      const consumeBtn = makeEl(doc, 'button', 'pjhx-btn pjhx-btn-consume', 'Consume Next Hint');
      consumeBtn.type = 'button';
      ensureDataset(consumeBtn).action = 'consume-hint';
      trackListener(
        consumeBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.consumeHint !== 'function') return;
          const res = runtime.consumeHint();
          if (!res?.ok) {
            setFeedback(`Could not consume hint: ${res?.reason ?? 'error'}`, true);
          } else {
            setFeedback(`Consumed ${res.hint.profession} hint (+${res.xpAwarded} XP).`);
          }
        },
        'body',
      );
      activeCard.appendChild(consumeBtn);
    } else {
      activeCard.appendChild(
        makeEl(doc, 'div', 'pjhx-empty', 'No active hints. Activate a Jedi or Sith holocron.'),
      );
    }
    body.appendChild(activeCard);

    // Hint queue list
    const queueCard = makeEl(doc, 'section', 'pjhx-card pjhx-hint-queue');
    queueCard.appendChild(
      makeEl(
        doc,
        'h3',
        'pjhx-section-title',
        `Hint Queue (${snap.hints.queueLength} / ${snap.hints.maxHints})`,
      ),
    );
    if (snap.hints.queue.length === 0) {
      queueCard.appendChild(makeEl(doc, 'div', 'pjhx-empty', 'Queue is empty.'));
    } else {
      const list = makeEl(doc, 'ul', 'pjhx-hint-list');
      for (let i = 0; i < snap.hints.queue.length; i += 1) {
        const hint = snap.hints.queue[i];
        const row = makeEl(doc, 'li', 'pjhx-hint-item');
        row.appendChild(
          makeEl(
            doc,
            'span',
            'pjhx-hint-item-text',
            `[${hint.holocronType}] ${hint.profession}: ${hint.message}`,
          ),
        );
        const btn = makeEl(doc, 'button', 'pjhx-btn pjhx-btn-consume-item', 'Consume');
        btn.type = 'button';
        ensureDataset(btn).hintId = hint.id;
        trackListener(
          btn,
          'click',
          () => {
            if (destroyed || typeof runtime.consumeHint !== 'function') return;
            const res = runtime.consumeHint(hint.id);
            if (!res?.ok) {
              setFeedback(`Consume failed: ${res?.reason ?? 'error'}`, true);
            } else {
              setFeedback(`Consumed ${res.hint.profession} (+${res.xpAwarded} XP).`);
            }
          },
          'body',
        );
        row.appendChild(btn);
        list.appendChild(row);
      }
      queueCard.appendChild(list);
    }
    body.appendChild(queueCard);
  }

  function renderForceMeditationTab(snap) {
    // Force pool card
    const forceCard = makeEl(doc, 'section', 'pjhx-card pjhx-force-card');
    forceCard.appendChild(makeEl(doc, 'h3', 'pjhx-section-title', 'Force Power Pool'));
    forceCard.appendChild(
      makeEl(
        doc,
        'div',
        'pjhx-force-stats',
        `${formatNum(snap.force.current)} / ${formatNum(snap.force.max)} (${snap.force.percent}%)`,
      ),
    );
    forceCard.appendChild(
      buildProgressBar(doc, 'pjhx-force-bar', 'Force Power', snap.force.current, snap.force.max),
    );
    forceCard.appendChild(
      makeEl(
        doc,
        'div',
        'pjhx-regen-breakdown',
        `Regen: ${formatDecimal(snap.force.effectiveRegenPerSec)}/s (Base ${formatDecimal(snap.force.baseRegenPerSec)} x ${snap.force.postureMultiplier}x ${snap.force.posture} x ${formatDecimal(snap.force.woundMultiplier)} wound x ${formatDecimal(snap.force.visibilityMultiplier)} visibility)`,
      ),
    );
    forceCard.appendChild(
      makeEl(
        doc,
        'div',
        'pjhx-vis-line',
        `Visibility: ${formatNum(snap.force.visibility)} / ${formatNum(snap.force.maxVisibility)} | Wound Ratio: ${formatDecimal(snap.force.woundRatio)}`,
      ),
    );

    const postureRow = makeEl(doc, 'div', 'pjhx-posture-row');
    for (let i = 0; i < POSTURES.length; i += 1) {
      const p = POSTURES[i];
      const btn = makeEl(doc, 'button', 'pjhx-btn pjhx-posture-btn', p.label);
      btn.type = 'button';
      ensureDataset(btn).posture = p.id;
      const isActive = snap.force.posture === p.id;
      ensureDataset(btn).active = isActive ? 'true' : 'false';
      setAttr(btn, 'aria-pressed', isActive ? 'true' : 'false');
      trackListener(
        btn,
        'click',
        () => {
          if (destroyed || typeof runtime.setForcePool !== 'function') return;
          const res = runtime.setForcePool({ posture: p.id });
          if (!res?.ok) {
            setFeedback(`Posture update failed: ${res?.reason ?? 'error'}`, true);
          } else {
            setFeedback(`Posture set to ${p.label} (${formatDecimal(res.effectiveRegenPerSec)}/s).`);
          }
        },
        'body',
      );
      postureRow.appendChild(btn);
    }
    forceCard.appendChild(postureRow);
    body.appendChild(forceCard);

    // Meditation channel FSM card
    const medCard = makeEl(doc, 'section', 'pjhx-card pjhx-meditation-card');
    medCard.appendChild(makeEl(doc, 'h3', 'pjhx-section-title', 'Meditation Channel'));
    medCard.appendChild(
      makeEl(doc, 'div', 'pjhx-med-state', `State: ${snap.meditation.state}`),
    );
    medCard.appendChild(
      makeEl(
        doc,
        'div',
        'pjhx-med-stats',
        `Elapsed: ${formatDurationSec(snap.meditation.elapsedMs)} / ${formatDurationSec(snap.meditation.durationMs)} | XP Accrued: ${formatNum(snap.meditation.xpAccrued)} | Force Restored: ${formatNum(snap.meditation.forceRestored)}`,
      ),
    );
    medCard.appendChild(
      buildProgressBar(
        doc,
        'pjhx-med-bar',
        'Meditation Progress',
        snap.meditation.elapsedMs,
        snap.meditation.durationMs || 1,
      ),
    );

    const medActions = makeEl(doc, 'div', 'pjhx-med-actions');
    const startBtn = makeEl(doc, 'button', 'pjhx-btn pjhx-btn-med-start', 'Start Meditation');
    startBtn.type = 'button';
    ensureDataset(startBtn).action = 'start-meditation';
    startBtn.disabled = snap.meditation.state === 'channeling';
    trackListener(
      startBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.startMeditation !== 'function') return;
        const res = runtime.startMeditation();
        if (!res?.ok) {
          setFeedback(`Cannot start meditation: ${res?.reason ?? 'error'}`, true);
        } else {
          setFeedback(`Meditation channeling (${formatDurationSec(res.durationMs)}).`);
        }
      },
      'body',
    );

    const stopBtn = makeEl(doc, 'button', 'pjhx-btn pjhx-btn-med-stop', 'Stop Meditation');
    stopBtn.type = 'button';
    ensureDataset(stopBtn).action = 'stop-meditation';
    stopBtn.disabled = snap.meditation.state !== 'channeling';
    trackListener(
      stopBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.stopMeditation !== 'function') return;
        const res = runtime.stopMeditation('player_cancelled');
        if (!res?.ok) {
          setFeedback(`Cannot stop meditation: ${res?.reason ?? 'error'}`, true);
        } else {
          setFeedback(`Meditation interrupted (+${res.xpAccrued} XP accrued).`);
        }
      },
      'body',
    );

    medActions.appendChild(startBtn);
    medActions.appendChild(stopBtn);
    medCard.appendChild(medActions);
    body.appendChild(medCard);
  }

  function renderXpPlannerTab(snap) {
    // XP summary card
    const summaryCard = makeEl(doc, 'section', 'pjhx-card pjhx-xp-summary');
    summaryCard.appendChild(makeEl(doc, 'h3', 'pjhx-section-title', 'Jedi XP Pool'));
    summaryCard.appendChild(
      makeEl(
        doc,
        'div',
        'pjhx-xp-stats',
        `Available: ${formatNum(snap.xp.available)} / ${formatNum(snap.xp.cap)} | Spent: ${formatNum(snap.xp.spent)} | Earned: ${formatNum(snap.xp.totalEarned)}${snap.xp.capped ? ' [CAPPED]' : ''}`,
      ),
    );
    summaryCard.appendChild(
      buildProgressBar(doc, 'pjhx-xp-bar', 'Jedi XP Cap', snap.xp.available, snap.xp.cap),
    );

    const gainRow = makeEl(doc, 'div', 'pjhx-xp-gain-row');
    const gainBtn = makeEl(doc, 'button', 'pjhx-btn pjhx-btn-gain-xp', 'Record +10,000 XP');
    gainBtn.type = 'button';
    ensureDataset(gainBtn).action = 'record-xp';
    trackListener(
      gainBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.recordXpGain !== 'function') return;
        const res = runtime.recordXpGain(10_000, 'planner_entry');
        if (!res?.ok) {
          setFeedback(`XP gain failed: ${res?.reason ?? 'error'}`, true);
        } else {
          setFeedback(`Recorded +${res.applied} XP${res.overflow > 0 ? ` (${res.overflow} capped)` : ''}.`);
        }
      },
      'body',
    );
    gainRow.appendChild(gainBtn);
    summaryCard.appendChild(gainRow);
    body.appendChild(summaryCard);

    // Discipline selector + 5 Jedi XP trees
    const treesWrap = makeEl(doc, 'div', 'pjhx-xp-trees');
    for (let i = 0; i < snap.xp.trees.length; i += 1) {
      const tree = snap.xp.trees[i];
      const isSelected = snap.discipline.active === tree.id;
      const card = makeEl(doc, 'section', `pjhx-card pjhx-tree-card${isSelected ? ' pjhx-tree-active' : ''}`);
      ensureDataset(card).discipline = tree.id;
      card.appendChild(
        makeEl(doc, 'h3', 'pjhx-section-title', `${tree.label} (Rank ${tree.rank}/${tree.maxRank})`),
      );
      card.appendChild(makeEl(doc, 'p', 'pjhx-tree-role', tree.role));
      const costText = tree.nextRankCost !== null
        ? `Next Rank Cost: ${formatNum(tree.nextRankCost)} XP`
        : 'Mastered (Max Rank)';
      card.appendChild(makeEl(doc, 'div', 'pjhx-tree-cost', costText));
      card.appendChild(
        makeEl(
          doc,
          'div',
          'pjhx-tree-totals',
          `Spent: ${formatNum(tree.spentOnTree)} XP | Earned: ${formatNum(tree.earnedOnTree)} XP`,
        ),
      );

      const actions = makeEl(doc, 'div', 'pjhx-tree-actions');
      const selectBtn = makeEl(
        doc,
        'button',
        'pjhx-btn pjhx-btn-select-disc',
        isSelected ? 'Active Discipline' : 'Set Active',
      );
      selectBtn.type = 'button';
      ensureDataset(selectBtn).selectDiscipline = tree.id;
      selectBtn.disabled = isSelected;
      trackListener(
        selectBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.setDiscipline !== 'function') return;
          const res = runtime.setDiscipline(tree.id);
          if (!res?.ok) {
            setFeedback(`Could not switch discipline: ${res?.reason ?? 'error'}`, true);
          } else {
            setFeedback(`Active discipline set to ${tree.label}.`);
          }
        },
        'body',
      );

      const spendBtn = makeEl(
        doc,
        'button',
        'pjhx-btn pjhx-btn-spend-xp',
        tree.nextRankCost !== null ? `Train Rank ${tree.rank + 1}` : 'Maxed',
      );
      spendBtn.type = 'button';
      ensureDataset(spendBtn).spendDiscipline = tree.id;
      spendBtn.disabled = !tree.canAffordNext;
      trackListener(
        spendBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.spendXp !== 'function') return;
          const res = runtime.spendXp(tree.id);
          if (!res?.ok) {
            setFeedback(`Training failed: ${res?.reason ?? 'error'}`, true);
          } else {
            setFeedback(`${tree.label} trained to rank ${res.toRank} (-${res.cost} XP).`);
          }
        },
        'body',
      );

      actions.appendChild(selectBtn);
      actions.appendChild(spendBtn);
      card.appendChild(actions);
      treesWrap.appendChild(card);
    }
    body.appendChild(treesWrap);
  }

  function update(nextSnapshot) {
    if (destroyed) return;
    latestSnapshot = nextSnapshot ?? runtime.getSnapshot();
    const snap = latestSnapshot;

    discBadge.textContent = snap.discipline.active;
    forceBadge.textContent = `${snap.force.percent}% Force`;
    medBadge.textContent = snap.meditation.state;

    for (let i = 0; i < TABS.length; i += 1) {
      const tab = TABS[i];
      const btn = tabButtons.get(tab.id);
      if (btn) {
        const selected = tab.id === activeTab;
        setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
        ensureDataset(btn).active = selected ? 'true' : 'false';
      }
    }

    clearScopedListeners('body');
    clearNode(body);

    if (activeTab === 'holocron-hints') {
      renderHolocronHintsTab(snap);
    } else if (activeTab === 'force-meditation') {
      renderForceMeditationTab(snap);
    } else {
      renderXpPlannerTab(snap);
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      const item = listeners[i];
      if (typeof item.node.removeEventListener === 'function') {
        item.node.removeEventListener(item.event, item.handler);
      }
    }
    listeners.length = 0;
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  container.appendChild(root);
  update(latestSnapshot);

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
