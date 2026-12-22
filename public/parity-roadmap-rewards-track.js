// Pure-DOM Roadmap Milestones & Reward Claims panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps,
// pure textContent rendering compatible with browsers and mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'track', label: 'Roadmap Track' }),
  Object.freeze({ id: 'rewards', label: 'Rewards' }),
  Object.freeze({ id: 'respec', label: 'Respec Log' }),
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

function formatNumber(value) {
  return Number.isFinite(value) ? String(Math.trunc(value)) : '0';
}

function formatPercent(ratio) {
  if (!Number.isFinite(ratio)) return '0%';
  const clamped = Math.max(0, Math.min(1, ratio));
  return `${Math.round(clamped * 100)}%`;
}

export function mountRoadmapRewardsTrackPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountRoadmapRewardsTrackPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountRoadmapRewardsTrackPanel requires a roadmap rewards track runtime');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountRoadmapRewardsTrackPanel requires a DOM document');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'track';
  let lastSnapshot = runtime.getSnapshot();
  let unsubscribe = null;

  const staticListeners = [];
  const dynamicListeners = [];

  function listen(target, type, fn, isDynamic = false) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn);
    const list = isDynamic ? dynamicListeners : staticListeners;
    list.push({ target, type, fn });
  }

  function clearDynamicListeners() {
    while (dynamicListeners.length > 0) {
      const entry = dynamicListeners.pop();
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.type, entry.fn);
      }
    }
  }

  const el = makeEl(doc, 'section', 'parity-roadmap-rewards-track');
  setData(el, 'parityFeature', 'roadmap-rewards-track');
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Roadmap Milestones & Rewards');

  // Header
  const header = makeEl(doc, 'header', 'prrt-header');
  header.appendChild(makeEl(doc, 'h2', 'prrt-title', options.title ?? 'Roadmap Milestones & Rewards'));
  const levelBadge = makeEl(doc, 'span', 'prrt-level-badge', 'Level 1');
  const ratioBadge = makeEl(doc, 'span', 'prrt-ratio-badge', '0 / 8 milestones');
  const feedbackEl = makeEl(doc, 'span', 'prrt-feedback', '');
  setAttr(feedbackEl, 'role', 'status');
  header.appendChild(levelBadge);
  header.appendChild(ratioBadge);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // XP progress bar
  const xpWrap = makeEl(doc, 'div', 'prrt-xp-wrap');
  const xpLabel = makeEl(doc, 'div', 'prrt-xp-label', '0 XP (0%)');
  const xpTrack = makeEl(doc, 'div', 'prrt-xp-track');
  setAttr(xpTrack, 'role', 'progressbar');
  setAttr(xpTrack, 'aria-valuemin', '0');
  setAttr(xpTrack, 'aria-valuemax', '100');
  const xpFill = makeEl(doc, 'div', 'prrt-xp-fill');
  xpTrack.appendChild(xpFill);
  xpWrap.appendChild(xpLabel);
  xpWrap.appendChild(xpTrack);
  el.appendChild(xpWrap);

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'prrt-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'prrt-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      update(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Body container
  const bodyEl = makeEl(doc, 'div', 'prrt-body');
  el.appendChild(bodyEl);

  function setFeedback(res, okText) {
    if (!res) return;
    if (res.ok) {
      feedbackEl.textContent = okText ?? 'Updated';
      setData(feedbackEl, 'status', 'ok');
    } else {
      feedbackEl.textContent = String(res.error ?? res.code ?? 'Action rejected');
      setData(feedbackEl, 'status', 'error');
    }
  }

  function makeClaimButton(rewardId, unlocked, claimed, labelText) {
    const btn = makeEl(doc, 'button', 'prrt-btn-claim', labelText);
    btn.type = 'button';
    setData(btn, 'rewardId', rewardId);
    btn.disabled = !unlocked || claimed;
    listen(btn, 'click', () => {
      if (destroyed || typeof runtime.claimReward !== 'function') return;
      const res = runtime.claimReward(rewardId);
      setFeedback(res, res?.ok ? `Claimed ${res.title}` : undefined);
    }, true);
    return btn;
  }

  function renderTrackTab(snap) {
    const panel = makeEl(doc, 'div', 'prrt-panel prrt-panel-track');
    setData(panel, 'panel', 'track');

    // Profession selector
    const profBar = makeEl(doc, 'div', 'prrt-professions');
    const profs = (Array.isArray(snap.professions) ? snap.professions : []).filter((p) => p && typeof p === 'object');
    for (const prof of profs) {
      const btn = makeEl(
        doc,
        'button',
        prof.id === snap.profession ? 'prrt-prof-btn is-active' : 'prrt-prof-btn',
        `${prof.label} (${prof.category})`,
      );
      btn.type = 'button';
      setData(btn, 'profession', prof.id);
      setAttr(btn, 'aria-pressed', prof.id === snap.profession ? 'true' : 'false');
      listen(btn, 'click', () => {
        if (destroyed || typeof runtime.selectProfession !== 'function') return;
        const res = runtime.selectProfession(prof.id);
        setFeedback(res, res?.ok ? `Selected ${res.label}` : undefined);
      }, true);
      profBar.appendChild(btn);
    }
    panel.appendChild(profBar);

    // Milestones list
    const list = makeEl(doc, 'div', 'prrt-milestones');
    const milestones = (Array.isArray(snap.milestones) ? snap.milestones : []).filter((m) => m && typeof m === 'object');
    for (const ms of milestones) {
      const row = makeEl(doc, 'div', ms.unlocked ? 'prrt-milestone is-unlocked' : 'prrt-milestone');
      setData(row, 'milestoneId', ms.id);

      const info = makeEl(doc, 'div', 'prrt-milestone-info');
      info.appendChild(makeEl(doc, 'span', 'prrt-milestone-level', `L${formatNumber(ms.level)}`));
      info.appendChild(makeEl(doc, 'span', 'prrt-milestone-title', ms.title ?? ms.id));
      info.appendChild(makeEl(
        doc,
        'span',
        'prrt-milestone-ratio',
        `${formatNumber(ms.current)}/${formatNumber(ms.target)} (${formatPercent(ms.ratio)})`,
      ));
      row.appendChild(info);

      const controls = makeEl(doc, 'div', 'prrt-milestone-controls');
      if (!ms.unlocked) {
        const unlockBtn = makeEl(doc, 'button', 'prrt-btn-unlock', 'Unlock');
        unlockBtn.type = 'button';
        setData(unlockBtn, 'milestoneId', ms.id);
        listen(unlockBtn, 'click', () => {
          if (destroyed || typeof runtime.unlockMilestone !== 'function') return;
          const res = runtime.unlockMilestone(ms.id);
          setFeedback(res, res?.ok ? `Unlocked ${ms.title ?? ms.id}` : undefined);
        }, true);
        controls.appendChild(unlockBtn);
      }

      const claimLabel = ms.claimed ? 'Claimed' : ms.unlocked ? 'Claim' : 'Locked';
      controls.appendChild(makeClaimButton(ms.rewardId, ms.unlocked, ms.claimed, claimLabel));
      row.appendChild(controls);
      list.appendChild(row);
    }
    panel.appendChild(list);
    return panel;
  }

  function renderRewardsTab(snap) {
    const panel = makeEl(doc, 'div', 'prrt-panel prrt-panel-rewards');
    setData(panel, 'panel', 'rewards');

    const rewards = (Array.isArray(snap.rewards) ? snap.rewards : []).filter((r) => r && typeof r === 'object');
    const list = makeEl(doc, 'div', 'prrt-rewards-list');
    for (const rw of rewards) {
      const row = makeEl(doc, 'div', rw.claimed ? 'prrt-reward is-claimed' : 'prrt-reward');
      setData(row, 'rewardId', rw.id);

      const meta = makeEl(doc, 'div', 'prrt-reward-meta');
      meta.appendChild(makeEl(doc, 'span', 'prrt-reward-tier', `Tier ${formatNumber(rw.tier)} · L${formatNumber(rw.level)}`));
      meta.appendChild(makeEl(doc, 'span', 'prrt-reward-title', rw.title ?? rw.id));
      meta.appendChild(makeEl(doc, 'span', 'prrt-reward-item', `${rw.item ?? ''} (${formatNumber(rw.credits)} cr)`));
      row.appendChild(meta);

      const claimLabel = rw.claimed ? 'Claimed' : rw.unlocked ? 'Claim' : 'Locked';
      row.appendChild(makeClaimButton(rw.id, rw.unlocked, rw.claimed, claimLabel));
      list.appendChild(row);
    }
    panel.appendChild(list);
    return panel;
  }

  function renderRespecTab(snap) {
    const panel = makeEl(doc, 'div', 'prrt-panel prrt-panel-respec');
    setData(panel, 'panel', 'respec');

    const summary = makeEl(doc, 'div', 'prrt-respec-summary');
    summary.appendChild(makeEl(doc, 'span', 'prrt-respec-count', `Respecs: ${formatNumber(snap.totalRespecs)}`));
    summary.appendChild(makeEl(doc, 'span', 'prrt-respec-total', `Total spent: ${formatNumber(snap.totalRespecCost)} cr`));
    summary.appendChild(makeEl(doc, 'span', 'prrt-respec-next', `Suggested next: ${formatNumber(snap.nextSuggestedRespecCost)} cr`));
    panel.appendChild(summary);

    const form = makeEl(doc, 'div', 'prrt-respec-form');
    const costInput = makeEl(doc, 'input', 'prrt-respec-input');
    costInput.type = 'number';
    costInput.min = '0';
    costInput.value = formatNumber(snap.nextSuggestedRespecCost);
    setAttr(costInput, 'aria-label', 'Respec credit cost');

    const recordBtn = makeEl(doc, 'button', 'prrt-btn-record-respec', 'Record Respec');
    recordBtn.type = 'button';
    listen(recordBtn, 'click', () => {
      if (destroyed || typeof runtime.recordRespec !== 'function') return;
      const res = runtime.recordRespec(costInput.value);
      setFeedback(res, res?.ok ? `Recorded respec (${formatNumber(res.entry.cost)} cr)` : undefined);
    }, true);

    form.appendChild(costInput);
    form.appendChild(recordBtn);
    panel.appendChild(form);

    const historyWrap = makeEl(doc, 'div', 'prrt-respec-history');
    const history = (Array.isArray(snap.respecHistory) ? snap.respecHistory : []).filter((e) => e && typeof e === 'object');
    if (history.length === 0) {
      historyWrap.appendChild(makeEl(doc, 'div', 'prrt-respec-empty', 'No respecs recorded yet.'));
    } else {
      for (const entry of history) {
        const row = makeEl(doc, 'div', 'prrt-respec-row');
        row.textContent = `#${formatNumber(entry.seq)} ${entry.profession ?? ''} · L${formatNumber(entry.previousLevel)} · ${formatNumber(entry.cost)} cr`;
        historyWrap.appendChild(row);
      }
    }
    panel.appendChild(historyWrap);
    return panel;
  }

  function update(snapshot) {
    if (destroyed) return;
    if (snapshot && typeof snapshot === 'object') {
      lastSnapshot = snapshot;
    }
    const snap = lastSnapshot && typeof lastSnapshot === 'object' ? lastSnapshot : {};

    const profLabel = snap.professionLabel ?? snap.profession ?? '';
    levelBadge.textContent = `${profLabel} · Level ${formatNumber(snap.level)} / ${formatNumber(snap.maxLevel ?? 90)}`;
    const msSummary = snap.milestoneSummary && typeof snap.milestoneSummary === 'object' && !Array.isArray(snap.milestoneSummary)
      ? snap.milestoneSummary
      : {};
    ratioBadge.textContent = `${formatNumber(msSummary.unlocked)} / ${formatNumber(msSummary.total)} milestones (${formatPercent(msSummary.ratio)})`;

    const pct = formatPercent(snap.levelProgressRatio);
    xpLabel.textContent = `${formatNumber(snap.xp)} / ${formatNumber(snap.nextLevelXp)} XP (${pct})`;
    const safeRatio = Number.isFinite(snap.levelProgressRatio) ? snap.levelProgressRatio : 0;
    setAttr(xpTrack, 'aria-valuenow', String(Math.round(Math.max(0, Math.min(1, safeRatio)) * 100)));
    if (!xpFill.style) xpFill.style = {};
    xpFill.style.width = pct;

    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      btn.className = selected ? 'prrt-tab-btn is-active' : 'prrt-tab-btn';
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
    }

    clearDynamicListeners();
    clearNode(bodyEl);
    if (activeTab === 'rewards') {
      bodyEl.appendChild(renderRewardsTab(snap));
    } else if (activeTab === 'respec') {
      bodyEl.appendChild(renderRespecTab(snap));
    } else {
      bodyEl.appendChild(renderTrackTab(snap));
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    while (staticListeners.length > 0) {
      const entry = staticListeners.pop();
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.type, entry.fn);
      }
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);
  update(lastSnapshot);
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  return Object.freeze({ el, update, destroy });
}
