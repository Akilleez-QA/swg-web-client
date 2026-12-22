// Pure-DOM Live Combat Stances, Posture Modifiers & Special Attack Queue panel.
// Zero external dependencies, zero Node APIs, strictly safe DOM construction
// using textContent only (no HTML string sinks or dynamic code evaluation).

const TABS = Object.freeze([
  Object.freeze({ id: 'stance-posture', label: 'Stance & Posture' }),
  Object.freeze({ id: 'action-queue', label: 'Action Queue' }),
  Object.freeze({ id: 'specials-catalog', label: 'Specials Catalog' }),
]);

const POSTURE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'standing', label: 'Standing' }),
  Object.freeze({ id: 'kneeling', label: 'Kneeling' }),
  Object.freeze({ id: 'prone', label: 'Prone' }),
]);

const STANCE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'balanced', label: 'Balanced' }),
  Object.freeze({ id: 'aggressive', label: 'Aggressive' }),
  Object.freeze({ id: 'defensive', label: 'Defensive' }),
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

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function formatNum(value, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return digits > 0 ? value.toFixed(digits) : String(Math.round(value));
}

function formatSigned(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return value >= 0 ? `+${value}` : String(value);
}

function formatSec(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'Ready';
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatHamCost(cost) {
  if (!cost || typeof cost !== 'object') return 'H:0 A:0 M:0';
  return `H:${formatNum(cost.health)} A:${formatNum(cost.action)} M:${formatNum(cost.mind)}`;
}

export function mountCombatSpecialsStancesPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCombatSpecialsStancesPanel requires a container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCombatSpecialsStancesPanel requires a DOM document');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'stance-posture';
  let lastSnapshot = runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null;
  let feedbackText = '';
  let unsubscribe = null;

  const listeners = [];
  function trackListener(node, type, fn, scope = 'static') {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    listeners.push({ node, type, fn, scope });
  }

  function clearScopedListeners(scope) {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      if (listeners[i].scope === scope) {
        const { node, type, fn } = listeners[i];
        if (typeof node.removeEventListener === 'function') {
          node.removeEventListener(type, fn);
        }
        listeners.splice(i, 1);
      }
    }
  }

  function readExecuteNow() {
    if (typeof options.now === 'function') {
      const n = options.now();
      if (typeof n === 'number' && Number.isFinite(n)) return n;
    }
    if (lastSnapshot && typeof lastSnapshot.nowMs === 'number' && Number.isFinite(lastSnapshot.nowMs)) {
      return lastSnapshot.nowMs;
    }
    return 0;
  }

  function applyFeedback(result, fallbackLabel) {
    if (!result || typeof result !== 'object') {
      feedbackText = '';
      return;
    }
    if (result.ok) {
      feedbackText = `${fallbackLabel}: ok`;
    } else {
      const reason = typeof result.reason === 'string' ? result.reason : 'blocked';
      feedbackText = `${fallbackLabel}: ${reason}`;
    }
  }

  // Root element
  const el = makeEl(doc, 'section', 'parity-combat-specials-stances');
  setData(el, 'parityFeature', 'combat-specials-stances');
  setAttr(el, 'data-parity-feature', 'combat-specials-stances');
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Combat Stances & Special Queue');

  // Header
  const header = makeEl(doc, 'header', 'pcss-header');
  header.appendChild(makeEl(doc, 'h3', 'pcss-title', options.title ?? 'Combat Stances & Special Queue'));
  const summaryBadge = makeEl(doc, 'span', 'pcss-summary-badge', 'Standing | Balanced');
  setData(summaryBadge, 'role', 'summary-badge');
  const gcdBadge = makeEl(doc, 'span', 'pcss-gcd-badge', 'GCD: Ready');
  setData(gcdBadge, 'role', 'gcd-badge');
  const feedbackEl = makeEl(doc, 'span', 'pcss-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  header.appendChild(summaryBadge);
  header.appendChild(gcdBadge);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // Tab navigation
  const tabBar = makeEl(doc, 'nav', 'pcss-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pcss-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackListener(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      if (lastSnapshot) update(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Tab body
  const body = makeEl(doc, 'div', 'pcss-body');
  setData(body, 'role', 'tab-body');
  el.appendChild(body);

  container.appendChild(el);

  function renderStancePostureTab(snap) {
    const wrap = makeEl(doc, 'div', 'pcss-tab-panel pcss-stance-posture');
    setData(wrap, 'panel', 'stance-posture');

    // Posture selector
    const postureSection = makeEl(doc, 'div', 'pcss-section pcss-postures');
    postureSection.appendChild(makeEl(doc, 'h4', 'pcss-subtitle', 'Posture'));
    const postureRow = makeEl(doc, 'div', 'pcss-btn-row');
    const currentPostureKey = snap.posture?.key ?? 'standing';
    for (const p of POSTURE_OPTIONS) {
      const btn = makeEl(doc, 'button', 'pcss-posture-btn', p.label);
      btn.type = 'button';
      setData(btn, 'action', 'set-posture');
      setData(btn, 'posture', p.id);
      setData(btn, 'active', p.id === currentPostureKey ? 'true' : 'false');
      setAttr(btn, 'aria-pressed', p.id === currentPostureKey ? 'true' : 'false');
      trackListener(btn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.setPosture !== 'function') return;
        const res = runtime.setPosture(p.id);
        applyFeedback(res, `Posture ${p.label}`);
        feedbackEl.textContent = feedbackText;
      }, 'dynamic');
      postureRow.appendChild(btn);
    }
    postureSection.appendChild(postureRow);
    wrap.appendChild(postureSection);

    // Stance selector
    const stanceSection = makeEl(doc, 'div', 'pcss-section pcss-stances');
    stanceSection.appendChild(makeEl(doc, 'h4', 'pcss-subtitle', 'Combat Stance'));
    const stanceRow = makeEl(doc, 'div', 'pcss-btn-row');
    const currentStanceId = snap.stance?.id ?? 'balanced';
    for (const s of STANCE_OPTIONS) {
      const btn = makeEl(doc, 'button', 'pcss-stance-btn', s.label);
      btn.type = 'button';
      setData(btn, 'action', 'set-stance');
      setData(btn, 'stance', s.id);
      setData(btn, 'active', s.id === currentStanceId ? 'true' : 'false');
      setAttr(btn, 'aria-pressed', s.id === currentStanceId ? 'true' : 'false');
      trackListener(btn, 'click', () => {
        if (destroyed || !runtime || typeof runtime.setCombatStance !== 'function') return;
        const res = runtime.setCombatStance(s.id);
        applyFeedback(res, `Stance ${s.label}`);
        feedbackEl.textContent = feedbackText;
      }, 'dynamic');
      stanceRow.appendChild(btn);
    }
    stanceSection.appendChild(stanceRow);
    wrap.appendChild(stanceSection);

    // Combined modifiers readout
    const modSection = makeEl(doc, 'div', 'pcss-section pcss-modifiers');
    setData(modSection, 'role', 'modifiers');
    modSection.appendChild(makeEl(doc, 'h4', 'pcss-subtitle', 'Active Combat Modifiers'));
    const mods = snap.combinedModifiers ?? {};
    const modList = makeEl(doc, 'ul', 'pcss-mod-list');
    modList.appendChild(makeEl(doc, 'li', 'pcss-mod-item', `Damage Multiplier: x${formatNum(mods.damageMultiplier ?? 1, 2)}`));
    modList.appendChild(makeEl(doc, 'li', 'pcss-mod-item', `Accuracy Bonus: ${formatSigned(mods.accuracyBonus ?? 0)}`));
    modList.appendChild(makeEl(doc, 'li', 'pcss-mod-item', `Defense Bonus: ${formatSigned(mods.defenseBonus ?? 0)}`));
    modList.appendChild(makeEl(doc, 'li', 'pcss-mod-item', `Melee / Ranged Def: ${formatSigned(mods.meleeDefenseMod ?? 0)} / ${formatSigned(mods.rangedDefenseMod ?? 0)}`));
    modList.appendChild(makeEl(doc, 'li', 'pcss-mod-item', `HAM Cost Mult: x${formatNum(mods.actionCostMultiplier ?? 1, 2)}`));
    modList.appendChild(makeEl(doc, 'li', 'pcss-mod-item', `Move Speed Mult: x${formatNum(mods.speedMultiplier ?? 1, 2)}`));
    modSection.appendChild(modList);
    wrap.appendChild(modSection);

    // HAM Pools
    const hamSection = makeEl(doc, 'div', 'pcss-section pcss-ham');
    setData(hamSection, 'role', 'ham-pools');
    hamSection.appendChild(makeEl(doc, 'h4', 'pcss-subtitle', 'HAM Pools'));
    const ham = snap.ham ?? {};
    for (const [label, pool] of [['Health', ham.health], ['Action', ham.action], ['Mind', ham.mind]]) {
      const cur = formatNum(pool?.clampedCurrent ?? pool?.current ?? 0);
      const eff = formatNum(pool?.effectiveMax ?? pool?.max ?? 0);
      const wounds = formatNum(pool?.wounds ?? 0);
      const row = makeEl(doc, 'div', 'pcss-ham-row', `${label}: ${cur} / ${eff} (wounds: ${wounds})`);
      setData(row, 'pool', label.toLowerCase());
      hamSection.appendChild(row);
    }
    wrap.appendChild(hamSection);

    // CC State pills
    const ccSection = makeEl(doc, 'div', 'pcss-section pcss-cc');
    setData(ccSection, 'role', 'cc-states');
    ccSection.appendChild(makeEl(doc, 'h4', 'pcss-subtitle', 'CC / Status States'));
    const activeCc = Array.isArray(snap.states?.activeCc) ? snap.states.activeCc : [];
    if (activeCc.length === 0) {
      ccSection.appendChild(makeEl(doc, 'div', 'pcss-cc-clear', 'Clear (no active CC)'));
    } else {
      const pillRow = makeEl(doc, 'div', 'pcss-pill-row');
      for (const cc of activeCc) {
        const pill = makeEl(doc, 'span', 'pcss-cc-pill', cc);
        setData(pill, 'ccState', cc);
        pillRow.appendChild(pill);
      }
      ccSection.appendChild(pillRow);
    }
    wrap.appendChild(ccSection);

    return wrap;
  }

  function renderActionQueueTab(snap) {
    const wrap = makeEl(doc, 'div', 'pcss-tab-panel pcss-action-queue');
    setData(wrap, 'panel', 'action-queue');

    const controls = makeEl(doc, 'div', 'pcss-queue-controls');
    const depthLabel = makeEl(
      doc,
      'span',
      'pcss-queue-depth',
      `Queue: ${snap.queueSize ?? 0} / ${snap.maxQueueSize ?? 16}`,
    );
    setData(depthLabel, 'role', 'queue-depth');
    const executeBtn = makeEl(doc, 'button', 'pcss-btn-execute', 'Execute Next');
    executeBtn.type = 'button';
    setData(executeBtn, 'action', 'execute-next');
    trackListener(executeBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.executeNext !== 'function') return;
      const res = runtime.executeNext(readExecuteNow());
      applyFeedback(res, 'Execute Next');
      feedbackEl.textContent = feedbackText;
    }, 'dynamic');
    controls.appendChild(depthLabel);
    controls.appendChild(executeBtn);
    wrap.appendChild(controls);

    // FIFO Queue list
    const queueList = makeEl(doc, 'ul', 'pcss-queue-list');
    setData(queueList, 'role', 'queue-list');
    const entries = Array.isArray(snap.queue) ? snap.queue : [];
    if (entries.length === 0) {
      queueList.appendChild(makeEl(doc, 'li', 'pcss-empty', 'Queue empty'));
    } else {
      for (const item of entries) {
        const li = makeEl(doc, 'li', 'pcss-queue-item');
        setData(li, 'queueId', item.queueId);
        setData(li, 'actionId', item.id);
        const status = item.ready
          ? 'Ready'
          : (!item.affordable
            ? 'Low HAM'
            : (!item.cooldownReady ? formatSec(item.cooldownRemainingMs) : 'Blocked'));
        const info = makeEl(
          doc,
          'span',
          'pcss-queue-label',
          `#${(item.position ?? 0) + 1} ${item.label ?? item.id} [${formatHamCost(item.effectiveHamCost)}] (${status})`,
        );
        const cancelBtn = makeEl(doc, 'button', 'pcss-btn-cancel', 'Cancel');
        cancelBtn.type = 'button';
        setData(cancelBtn, 'action', 'cancel-queued');
        setData(cancelBtn, 'queueId', item.queueId);
        trackListener(cancelBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.cancelQueued !== 'function') return;
          const res = runtime.cancelQueued(item.queueId);
          applyFeedback(res, `Cancel ${item.queueId}`);
          feedbackEl.textContent = feedbackText;
        }, 'dynamic');
        li.appendChild(info);
        li.appendChild(cancelBtn);
        queueList.appendChild(li);
      }
    }
    wrap.appendChild(queueList);

    // Active cooldowns
    const cdSection = makeEl(doc, 'div', 'pcss-section pcss-cooldowns');
    setData(cdSection, 'role', 'cooldowns');
    cdSection.appendChild(makeEl(doc, 'h4', 'pcss-subtitle', 'Active Cooldowns'));
    const cds = Array.isArray(snap.cooldowns) ? snap.cooldowns : [];
    if (cds.length === 0) {
      cdSection.appendChild(makeEl(doc, 'div', 'pcss-empty', 'No active ability cooldowns'));
    } else {
      const cdList = makeEl(doc, 'ul', 'pcss-cooldown-list');
      for (const cd of cds) {
        cdList.appendChild(
          makeEl(doc, 'li', 'pcss-cooldown-item', `${cd.label ?? cd.id}: ${formatSec(cd.remainingMs)}`),
        );
      }
      cdSection.appendChild(cdList);
    }
    wrap.appendChild(cdSection);

    // Execution history
    const histSection = makeEl(doc, 'div', 'pcss-section pcss-history');
    setData(histSection, 'role', 'history');
    histSection.appendChild(makeEl(doc, 'h4', 'pcss-subtitle', 'Recent Executions'));
    const history = Array.isArray(snap.history) ? snap.history : [];
    if (history.length === 0) {
      histSection.appendChild(makeEl(doc, 'div', 'pcss-empty', 'No specials executed yet'));
    } else {
      const histList = makeEl(doc, 'ul', 'pcss-history-list');
      const maxShown = Math.min(history.length, 10);
      for (let i = 0; i < maxShown; i += 1) {
        const h = history[i];
        histList.appendChild(
          makeEl(
            doc,
            'li',
            'pcss-history-item',
            `${h.label ?? h.id} (${h.posture ?? 'standing'}/${h.stance ?? 'balanced'}, x${formatNum(h.damageMultiplier ?? 1, 2)}, acc ${formatSigned(h.accuracyBonus ?? 0)})`,
          ),
        );
      }
      histSection.appendChild(histList);
    }
    wrap.appendChild(histSection);

    return wrap;
  }

  function renderSpecialsCatalogTab(snap) {
    const wrap = makeEl(doc, 'div', 'pcss-tab-panel pcss-specials-catalog');
    setData(wrap, 'panel', 'specials-catalog');

    const list = makeEl(doc, 'ul', 'pcss-catalog-list');
    setData(list, 'role', 'catalog-list');
    const catalog = Array.isArray(snap.catalog) ? snap.catalog : [];
    if (catalog.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'pcss-empty', 'No specials available'));
    } else {
      for (const item of catalog) {
        const li = makeEl(doc, 'li', 'pcss-catalog-item');
        setData(li, 'actionId', item.id);
        setData(li, 'affordable', item.affordable ? 'true' : 'false');
        const effectTag = item.effect && item.effect !== 'none' ? ` [${item.effect}]` : '';
        const text = `${item.label ?? item.id}${effectTag} (${item.category ?? 'special'}) | ${formatHamCost(item.effectiveHamCost)} | CD ${formatSec(item.cooldownMs)} | x${formatNum(item.damageMultiplier ?? 1, 2)} | ${item.cooldownReady ? 'Ready' : formatSec(item.cooldownRemainingMs)}`;
        const info = makeEl(doc, 'span', 'pcss-catalog-label', text);
        const queueBtn = makeEl(doc, 'button', 'pcss-btn-queue', 'Queue');
        queueBtn.type = 'button';
        setData(queueBtn, 'action', 'queue-special');
        setData(queueBtn, 'actionId', item.id);
        trackListener(queueBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.enqueueSpecial !== 'function') return;
          const res = runtime.enqueueSpecial(item.id);
          applyFeedback(res, `Queue ${item.label ?? item.id}`);
          feedbackEl.textContent = feedbackText;
        }, 'dynamic');
        li.appendChild(info);
        li.appendChild(queueBtn);
        list.appendChild(li);
      }
    }
    wrap.appendChild(list);
    return wrap;
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const postureLabel = snapshot.posture?.label ?? snapshot.posture?.key ?? 'Standing';
    const stanceLabel = snapshot.stance?.label ?? snapshot.stance?.id ?? 'Balanced';
    summaryBadge.textContent = `${postureLabel} | ${stanceLabel}`;
    gcdBadge.textContent = snapshot.gcd?.active
      ? `GCD: ${formatSec(snapshot.gcd.remainingMs)}`
      : 'GCD: Ready';
    setData(gcdBadge, 'active', snapshot.gcd?.active ? 'true' : 'false');
    if (feedbackText) {
      feedbackEl.textContent = feedbackText;
    }

    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }

    clearScopedListeners('dynamic');
    clearNode(body);

    if (activeTab === 'action-queue') {
      body.appendChild(renderActionQueueTab(snapshot));
    } else if (activeTab === 'specials-catalog') {
      body.appendChild(renderSpecialsCatalogTab(snapshot));
    } else {
      body.appendChild(renderStancePostureTab(snapshot));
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
      const { node, type, fn } = listeners[i];
      if (node && typeof node.removeEventListener === 'function') {
        node.removeEventListener(type, fn);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  if (lastSnapshot) {
    update(lastSnapshot);
  }

  return Object.freeze({ el, update, destroy });
}
