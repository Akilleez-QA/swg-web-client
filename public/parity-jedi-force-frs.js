// Pure-DOM Force Progression, Jedi Visibility & FRS Rank Tracker panel.
// Zero external dependencies, pure DOM construction with textContent only,
// works in browsers and minimal mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'force', label: 'Force & Visibility' }),
  Object.freeze({ id: 'council', label: 'FRS Council' }),
  Object.freeze({ id: 'alignment', label: 'Alignment & Rank' }),
]);

const COUNCIL_FILTERS = Object.freeze([
  Object.freeze({ id: 'all', label: 'All' }),
  Object.freeze({ id: 'light', label: 'Light' }),
  Object.freeze({ id: 'dark', label: 'Dark' }),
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

function setStyleProp(node, prop, value) {
  if (node.style) {
    node.style[prop] = value;
  }
}

function formatNum(value) {
  return Number.isFinite(value) ? String(Math.round(value)) : '0';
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

export function mountJediForceFrsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountJediForceFrsPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountJediForceFrsPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountJediForceFrsPanel requires a Jedi Force/FRS runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'force';
  let councilFilter = 'all';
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

  const el = makeEl(doc, 'section', 'parity-jedi-force-frs');
  if (!el.dataset) el.dataset = {};
  el.dataset.parityFeature = 'jedi-force-frs';
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Force Progression & FRS');

  // Header
  const header = makeEl(doc, 'header', 'pjf-header');
  header.appendChild(makeEl(doc, 'h2', 'pjf-title', options.title ?? 'Force Progression & FRS'));
  const rankBadge = makeEl(doc, 'span', 'pjf-rank-badge', 'Rank 0');
  const alignBadge = makeEl(doc, 'span', 'pjf-align-badge', 'neutral');
  const visBadge = makeEl(doc, 'span', 'pjf-vis-badge', 'hidden');
  header.appendChild(rankBadge);
  header.appendChild(alignBadge);
  header.appendChild(visBadge);
  el.appendChild(header);

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'pjf-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pjf-tab-btn', tab.label);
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

  // Content area
  const body = makeEl(doc, 'div', 'pjf-body');
  setAttr(body, 'role', 'tabpanel');
  el.appendChild(body);

  function renderForceTab(snap) {
    // Force pool section
    const forceCard = makeEl(doc, 'section', 'pjf-card pjf-force-card');
    forceCard.appendChild(makeEl(doc, 'h3', 'pjf-section-title', 'Force Power Pool'));
    const forceStats = makeEl(
      doc,
      'div',
      'pjf-force-stats',
      `${formatNum(snap.force.current)} / ${formatNum(snap.force.max)} (${snap.force.percent}%) — Regen ${formatNum(snap.force.regenPerSec)}/s`,
    );
    forceCard.appendChild(forceStats);
    forceCard.appendChild(
      buildProgressBar(doc, 'pjf-force-bar', 'Force Power', snap.force.current, snap.force.max),
    );
    body.appendChild(forceCard);

    // Visibility & BH-terminal section
    const visCard = makeEl(doc, 'section', 'pjf-card pjf-visibility-card');
    visCard.appendChild(makeEl(doc, 'h3', 'pjf-section-title', 'Jedi Visibility & Bounty Status'));
    const statusLabel = snap.visibility.onBountyTerminal
      ? 'HUNTED — Listed on BH Terminals'
      : snap.visibility.alertLevel === 'elevated'
        ? 'ELEVATED — Approach Threshold Carefully'
        : 'HIDDEN — Off BH Terminals';
    visCard.appendChild(makeEl(doc, 'div', `pjf-vis-status pjf-vis-${snap.visibility.alertLevel}`, statusLabel));
    visCard.appendChild(
      makeEl(
        doc,
        'div',
        'pjf-vis-stats',
        `${formatNum(snap.visibility.current)} / ${formatNum(snap.visibility.max)} (Threshold: ${formatNum(snap.visibility.bountyThreshold)})`,
      ),
    );
    visCard.appendChild(
      buildProgressBar(doc, 'pjf-visibility-bar', 'Jedi Visibility', snap.visibility.current, snap.visibility.max),
    );
    body.appendChild(visCard);

    // Lightsaber crystal tuning card
    const saberCard = makeEl(doc, 'section', 'pjf-card pjf-saber-card');
    saberCard.appendChild(makeEl(doc, 'h3', 'pjf-section-title', 'Lightsaber Tuning'));
    const swatchRow = makeEl(doc, 'div', 'pjf-saber-row');
    const swatch = makeEl(doc, 'span', 'pjf-crystal-swatch');
    setStyleProp(swatch, 'backgroundColor', snap.lightsaber.colorHex);
    swatchRow.appendChild(swatch);
    swatchRow.appendChild(
      makeEl(
        doc,
        'span',
        'pjf-crystal-label',
        `${snap.lightsaber.colorName} (${snap.lightsaber.bladeType}) — ${formatNum(snap.lightsaber.damageMin)}-${formatNum(snap.lightsaber.damageMax)} dmg`,
      ),
    );
    saberCard.appendChild(swatchRow);
    if (snap.lightsaber.powerCrystals.length > 0) {
      saberCard.appendChild(
        makeEl(doc, 'div', 'pjf-power-crystals', `Crystals: ${snap.lightsaber.powerCrystals.join(', ')}`),
      );
    }
    body.appendChild(saberCard);

    // Active bounties
    const bountyCard = makeEl(doc, 'section', 'pjf-card pjf-bounty-card');
    bountyCard.appendChild(makeEl(doc, 'h3', 'pjf-section-title', `Bounty Listings (${snap.bounties.count})`));
    if (snap.bounties.listings.length === 0) {
      bountyCard.appendChild(makeEl(doc, 'div', 'pjf-empty', 'No active bounty contracts.'));
    } else {
      const list = makeEl(doc, 'ul', 'pjf-bounty-list');
      for (const b of snap.bounties.listings) {
        const li = makeEl(
          doc,
          'li',
          'pjf-bounty-item',
          `${b.targetName} — ${formatNum(b.reward)} cr (${b.planet}, ${b.status}, Hunter: ${b.hunterName})`,
        );
        list.appendChild(li);
      }
      bountyCard.appendChild(list);
    }
    body.appendChild(bountyCard);

    // Alerts
    if (snap.alerts.length > 0) {
      const alertCard = makeEl(doc, 'section', 'pjf-card pjf-alerts-card');
      alertCard.appendChild(makeEl(doc, 'h3', 'pjf-section-title', 'Recent Alerts'));
      const alertList = makeEl(doc, 'ul', 'pjf-alert-list');
      const recent = snap.alerts.slice(-5).reverse();
      for (const a of recent) {
        alertList.appendChild(makeEl(doc, 'li', `pjf-alert-item pjf-alert-${a.kind}`, a.message));
      }
      alertCard.appendChild(alertList);
      body.appendChild(alertCard);
    }
  }

  function renderCouncilTab(snap) {
    const summary = makeEl(
      doc,
      'div',
      'pjf-council-summary',
      `Seats: ${snap.council.totalSeats} / ${snap.council.cap} (Light: ${snap.council.lightSeats}, Dark: ${snap.council.darkSeats})`,
    );
    body.appendChild(summary);

    const filterRow = makeEl(doc, 'div', 'pjf-filter-row');
    for (const filter of COUNCIL_FILTERS) {
      const btn = makeEl(doc, 'button', 'pjf-filter-btn', filter.label);
      btn.type = 'button';
      if (!btn.dataset) btn.dataset = {};
      btn.dataset.filter = filter.id;
      setAttr(btn, 'aria-pressed', councilFilter === filter.id ? 'true' : 'false');
      trackListener(btn, 'click', () => {
        if (destroyed) return;
        councilFilter = filter.id;
        update(lastSnapshot);
      }, 'dynamic');
      filterRow.appendChild(btn);
    }
    body.appendChild(filterRow);

    const filtered = councilFilter === 'all'
      ? snap.council.members
      : snap.council.members.filter((m) => m.alignment === councilFilter);

    if (filtered.length === 0) {
      body.appendChild(makeEl(doc, 'div', 'pjf-empty', 'No council members match the active filter.'));
      return;
    }

    const list = makeEl(doc, 'ul', 'pjf-council-list');
    for (const m of filtered) {
      const item = makeEl(doc, 'li', `pjf-council-item pjf-align-${m.alignment}`);
      if (!item.dataset) item.dataset = {};
      item.dataset.memberId = m.id;
      const presence = m.online ? 'online' : 'offline';
      item.appendChild(
        makeEl(doc, 'span', 'pjf-member-name', `${m.name} [Rank ${m.rank} — ${m.title}]`),
      );
      item.appendChild(
        makeEl(
          doc,
          'span',
          'pjf-member-meta',
          `Seat ${m.seat} | ${m.alignment} | ${m.planet} | ${presence} | ${m.faction}`,
        ),
      );
      list.appendChild(item);
    }
    body.appendChild(list);
  }

  function renderAlignmentTab(snap) {
    const card = makeEl(doc, 'section', 'pjf-card pjf-alignment-card');
    card.appendChild(makeEl(doc, 'h3', 'pjf-section-title', 'Force Alignment'));
    card.appendChild(
      makeEl(
        doc,
        'div',
        'pjf-alignment-summary',
        `Alignment: ${snap.alignment.type} (${formatNum(snap.alignment.value)})`,
      ),
    );

    const btnRow = makeEl(doc, 'div', 'pjf-align-controls');
    for (const alignChoice of ['light', 'neutral', 'dark']) {
      const label = alignChoice.charAt(0).toUpperCase() + alignChoice.slice(1);
      const btn = makeEl(doc, 'button', 'pjf-btn-alignment', label);
      btn.type = 'button';
      if (!btn.dataset) btn.dataset = {};
      btn.dataset.alignment = alignChoice;
      setAttr(btn, 'aria-pressed', snap.alignment.type === alignChoice ? 'true' : 'false');
      trackListener(btn, 'click', () => {
        if (destroyed || typeof runtime.setAlignment !== 'function') return;
        runtime.setAlignment(alignChoice);
      }, 'dynamic');
      btnRow.appendChild(btn);
    }
    card.appendChild(btnRow);
    body.appendChild(card);

    // FRS XP & Rank progress
    const frsCard = makeEl(doc, 'section', 'pjf-card pjf-frs-card');
    frsCard.appendChild(makeEl(doc, 'h3', 'pjf-section-title', 'FRS Rank Progression'));
    frsCard.appendChild(
      makeEl(
        doc,
        'div',
        'pjf-frs-summary',
        `Rank ${snap.frs.rank}: ${snap.frs.title} — ${formatNum(snap.frs.xp)} XP`,
      ),
    );
    const nextText = snap.frs.maxRank
      ? 'Maximum FRS rank reached.'
      : `Next: Rank ${snap.frs.nextRank} at ${formatNum(snap.frs.nextRankMinXp)} XP (${formatNum(snap.frs.xpToNextRank)} XP remaining)`;
    frsCard.appendChild(makeEl(doc, 'div', 'pjf-frs-next', nextText));
    frsCard.appendChild(
      buildProgressBar(doc, 'pjf-frs-bar', 'FRS Rank Progress', snap.frs.progressPercent, 100),
    );
    body.appendChild(frsCard);

    // Rank ladder 0..11
    const ladder = makeEl(doc, 'ul', 'pjf-rank-ladder');
    for (const tier of snap.frs.thresholds) {
      const isCurrent = tier.rank === snap.frs.rank;
      const tierTitle = snap.alignment.type === 'dark' ? tier.darkTitle : tier.lightTitle;
      const li = makeEl(
        doc,
        'li',
        isCurrent ? 'pjf-rank-row pjf-rank-current' : 'pjf-rank-row',
        `Rank ${tier.rank} — ${tierTitle} (${formatNum(tier.minXp)} XP, seats: ${tier.maxSeats})`,
      );
      if (!li.dataset) li.dataset = {};
      li.dataset.rank = String(tier.rank);
      if (isCurrent) setAttr(li, 'aria-current', 'step');
      ladder.appendChild(li);
    }
    body.appendChild(ladder);
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? runtime.getSnapshot();
    if (!snap || typeof snap !== 'object') return;
    lastSnapshot = snap;

    rankBadge.textContent = `Rank ${snap.frs.rank}`;
    alignBadge.textContent = snap.alignment.type;
    visBadge.textContent = snap.visibility.onBountyTerminal ? 'BH TERM' : snap.visibility.alertLevel;

    for (const [id, btn] of tabButtons) {
      setAttr(btn, 'aria-selected', id === activeTab ? 'true' : 'false');
    }

    clearScopedListeners('dynamic');
    clearNode(body);

    if (activeTab === 'council') renderCouncilTab(snap);
    else if (activeTab === 'alignment') renderAlignmentTab(snap);
    else renderForceTab(snap);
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
      const entry = listeners[i];
      if (typeof entry.node.removeEventListener === 'function') {
        entry.node.removeEventListener(entry.type, entry.fn);
      }
    }
    listeners.length = 0;
    if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    } else if (typeof el.remove === 'function') {
      el.remove();
    }
  }

  return Object.freeze({ el, update, destroy });
}
