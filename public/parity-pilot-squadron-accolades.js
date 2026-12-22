// Pure-DOM tabbed panel for Live JTL Pilot Squadron, Wingman Formations & Kills Ace Tracker.
// Zero unsafe sinks (textContent / createElement / setAttribute only); zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'squadron', label: 'Squadron & Formation' }),
  Object.freeze({ id: 'kills', label: 'Sortie Kills' }),
  Object.freeze({ id: 'medals', label: 'Ace Medals' }),
]);

const FACTION_BUTTONS = Object.freeze([
  Object.freeze({ id: 'rebel', label: 'Rebel' }),
  Object.freeze({ id: 'imperial', label: 'Imperial' }),
  Object.freeze({ id: 'freelance', label: 'Freelance' }),
]);

const FORMATION_BUTTONS = Object.freeze([
  Object.freeze({ id: 'wedge', label: 'Wedge' }),
  Object.freeze({ id: 'echelon', label: 'Echelon' }),
  Object.freeze({ id: 'spread', label: 'Spread' }),
  Object.freeze({ id: 'escort', label: 'Escort' }),
]);

const SHIP_OPTIONS = Object.freeze([
  Object.freeze({ id: 'xwing', label: 'T-65 X-Wing' }),
  Object.freeze({ id: 'tie_interceptor', label: 'TIE/IN Interceptor' }),
  Object.freeze({ id: 'tie_fighter', label: 'TIE/ln Fighter' }),
  Object.freeze({ id: 'ywing', label: 'BTL-S3 Y-Wing' }),
  Object.freeze({ id: 'awing', label: 'RZ-1 A-Wing' }),
  Object.freeze({ id: 'bwing', label: 'A/SF-01 B-Wing' }),
  Object.freeze({ id: 'firespray', label: 'Firespray-31' }),
  Object.freeze({ id: 'decimator', label: 'VT-49 Decimator' }),
  Object.freeze({ id: 'corvette', label: 'Corellian Corvette' }),
]);

const QUICK_MILESTONES = Object.freeze([
  Object.freeze({ id: 'deep_space_scout', label: 'Hyperspace Pathfinder' }),
  Object.freeze({ id: 'wing_savior', label: 'Wingman Savior' }),
  Object.freeze({ id: 'flawless_sortie', label: 'Flawless Sortie' }),
]);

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

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function clampPercent(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio >= 1) return 100;
  return Math.round(ratio * 100);
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.floor(ms / 1_000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  const pad = (n) => (n < 10 ? `0${n}` : String(n));
  return `${pad(minutes)}:${pad(seconds)}`;
}

function sanitizeId(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  if (!cleaned || cleaned === '__proto__' || cleaned === 'constructor' || cleaned === 'prototype') {
    return fallback;
  }
  return cleaned.slice(0, 48);
}

function makeMeter(doc, labelText, valueText, ratio, modifierClass = '') {
  const pct = clampPercent(ratio);
  const wrap = makeEl(doc, 'div', `ppsa-meter ${modifierClass}`.trim());
  const meta = makeEl(doc, 'div', 'ppsa-meter-meta');
  meta.appendChild(makeEl(doc, 'span', 'ppsa-meter-label', labelText));
  meta.appendChild(makeEl(doc, 'span', 'ppsa-meter-value', valueText));
  const track = makeEl(doc, 'div', 'ppsa-meter-track');
  setAttr(track, 'role', 'progressbar');
  setAttr(track, 'aria-valuemin', '0');
  setAttr(track, 'aria-valuemax', '100');
  setAttr(track, 'aria-valuenow', String(pct));
  const fill = makeEl(doc, 'div', 'ppsa-meter-fill');
  if (fill.style) fill.style.width = `${pct}%`;
  setData(fill, 'percent', String(pct));
  track.appendChild(fill);
  wrap.appendChild(meta);
  wrap.appendChild(track);
  return wrap;
}

export function mountPilotSquadronAccoladesPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new Error('mountPilotSquadronAccoladesPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new Error('mountPilotSquadronAccoladesPanel requires a valid runtime');
  }

  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new Error('mountPilotSquadronAccoladesPanel requires a DOM document');
  }

  let activeTab = typeof opts.initialTab === 'string' && TABS.some((t) => t.id === opts.initialTab)
    ? opts.initialTab
    : 'squadron';
  let destroyed = false;
  let lastSnapshot = runtime.getSnapshot();
  let wingmanSeq = 1;

  const staticBindings = [];
  const dynamicBindings = [];

  function bind(node, type, handler, isDynamic = false) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, handler);
    (isDynamic ? dynamicBindings : staticBindings).push({ node, type, handler });
  }

  function clearDynamicBindings() {
    for (let i = 0; i < dynamicBindings.length; i += 1) {
      const b = dynamicBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.handler);
      }
    }
    dynamicBindings.length = 0;
  }

  const el = makeEl(doc, 'section', 'ppsa-panel');
  setData(el, 'parityFeature', 'pilot-squadron-accolades');
  setAttr(el, 'data-parity-feature', 'pilot-squadron-accolades');
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', 'Pilot Squadron and Ace Tracker');

  // Header
  const header = makeEl(doc, 'header', 'ppsa-header');
  const titleWrap = makeEl(doc, 'div', 'ppsa-title-wrap');
  const titleEl = makeEl(doc, 'h3', 'ppsa-title', 'Pilot Squadron & Accolades');
  const callsignBadge = makeEl(doc, 'span', 'ppsa-badge ppsa-badge-callsign', '');
  titleWrap.appendChild(titleEl);
  titleWrap.appendChild(callsignBadge);

  const badgeRow = makeEl(doc, 'div', 'ppsa-badges');
  const factionBadge = makeEl(doc, 'span', 'ppsa-badge ppsa-badge-faction', '');
  const formationBadge = makeEl(doc, 'span', 'ppsa-badge ppsa-badge-formation', '');
  const rankBadge = makeEl(doc, 'span', 'ppsa-badge ppsa-badge-rank', '');
  const killsBadge = makeEl(doc, 'span', 'ppsa-badge ppsa-badge-kills', '');
  badgeRow.appendChild(factionBadge);
  badgeRow.appendChild(formationBadge);
  badgeRow.appendChild(rankBadge);
  badgeRow.appendChild(killsBadge);

  header.appendChild(titleWrap);
  header.appendChild(badgeRow);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'div', 'ppsa-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'ppsa-tab-btn', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'data-tab', tab.id);
    bind(btn, 'click', () => {
      if (destroyed || activeTab === tab.id) return;
      activeTab = tab.id;
      renderSnapshot(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Panes
  const squadronPane = makeEl(doc, 'div', 'ppsa-pane ppsa-pane-squadron');
  setAttr(squadronPane, 'role', 'tabpanel');
  setData(squadronPane, 'pane', 'squadron');

  const killsPane = makeEl(doc, 'div', 'ppsa-pane ppsa-pane-kills');
  setAttr(killsPane, 'role', 'tabpanel');
  setData(killsPane, 'pane', 'kills');

  const medalsPane = makeEl(doc, 'div', 'ppsa-pane ppsa-pane-medals');
  setAttr(medalsPane, 'role', 'tabpanel');
  setData(medalsPane, 'pane', 'medals');

  el.appendChild(squadronPane);
  el.appendChild(killsPane);
  el.appendChild(medalsPane);

  // --- Render Tab 1: Squadron & Formation ---
  function renderSquadronPane(snapshot) {
    clearChildren(squadronPane);
    const sq = snapshot?.squadron && typeof snapshot.squadron === 'object' && !Array.isArray(snapshot.squadron)
      ? snapshot.squadron
      : {};
    const form = snapshot?.formation && typeof snapshot.formation === 'object' && !Array.isArray(snapshot.formation)
      ? snapshot.formation
      : {};
    const bonuses = form.bonuses && typeof form.bonuses === 'object' && !Array.isArray(form.bonuses)
      ? form.bonuses
      : {};
    const wingmen = (Array.isArray(snapshot?.wingmen) ? snapshot.wingmen : []).filter(
      (w) => w && typeof w === 'object' && !Array.isArray(w),
    );

    // Summary card
    const summary = makeEl(doc, 'div', 'ppsa-summary');
    summary.appendChild(makeEl(doc, 'p', 'ppsa-summary-name', `${sq.name ?? 'Squadron'} (${sq.insignia ?? ''})`));
    summary.appendChild(
      makeEl(
        doc,
        'p',
        'ppsa-summary-meta',
        `Sector: ${sq.activeZone ?? 'space_tatooine'} · HQ: ${sq.hqZone ?? 'space_tatooine'} · Wingmen: ${snapshot?.wingmanCount ?? 0}/${snapshot?.maxWingmen ?? 8}`,
      ),
    );
    summary.appendChild(
      makeMeter(doc, 'Squadron Cohesion', `${snapshot?.cohesionPct ?? 0}%`, (snapshot?.cohesionPct ?? 0) / 100, 'is-cohesion'),
    );
    squadronPane.appendChild(summary);

    // Faction selector
    const factionRow = makeEl(doc, 'div', 'ppsa-control-row ppsa-faction-row');
    factionRow.appendChild(makeEl(doc, 'span', 'ppsa-control-label', 'Faction:'));
    for (const f of FACTION_BUTTONS) {
      const btn = makeEl(
        doc,
        'button',
        sq.faction === f.id ? 'ppsa-btn ppsa-faction-btn is-active' : 'ppsa-btn ppsa-faction-btn',
        f.label,
      );
      setAttr(btn, 'type', 'button');
      setData(btn, 'faction', f.id);
      setAttr(btn, 'data-faction', f.id);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime.setSquadronFaction !== 'function') return;
        runtime.setSquadronFaction(f.id);
      }, true);
      factionRow.appendChild(btn);
    }
    squadronPane.appendChild(factionRow);

    // Formation selector
    const formRow = makeEl(doc, 'div', 'ppsa-control-row ppsa-formation-row');
    formRow.appendChild(makeEl(doc, 'span', 'ppsa-control-label', 'Formation:'));
    for (const fm of FORMATION_BUTTONS) {
      const btn = makeEl(
        doc,
        'button',
        form.id === fm.id ? 'ppsa-btn ppsa-formation-btn is-active' : 'ppsa-btn ppsa-formation-btn',
        fm.label,
      );
      setAttr(btn, 'type', 'button');
      setData(btn, 'formation', fm.id);
      setAttr(btn, 'data-formation', fm.id);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime.setFormation !== 'function') return;
        runtime.setFormation(fm.id);
      }, true);
      formRow.appendChild(btn);
    }
    squadronPane.appendChild(formRow);

    // Formation bonuses
    const bonusBox = makeEl(doc, 'div', 'ppsa-bonuses');
    bonusBox.appendChild(
      makeEl(
        doc,
        'p',
        'ppsa-bonuses-desc',
        form.description ?? 'Standard tactical formation.',
      ),
    );
    const bonusList = makeEl(doc, 'div', 'ppsa-bonuses-grid');
    bonusList.appendChild(makeEl(doc, 'span', 'ppsa-bonus-chip', `Cohesion +${bonuses.cohesion ?? 0}`));
    bonusList.appendChild(makeEl(doc, 'span', 'ppsa-bonus-chip', `Firepower +${bonuses.firepower ?? 0}`));
    bonusList.appendChild(makeEl(doc, 'span', 'ppsa-bonus-chip', `Evasion +${bonuses.evasion ?? 0}`));
    bonusList.appendChild(makeEl(doc, 'span', 'ppsa-bonus-chip', `Defense +${bonuses.defense ?? 0}`));
    bonusBox.appendChild(bonusList);
    squadronPane.appendChild(bonusBox);

    // Add Wingman controls
    const addRow = makeEl(doc, 'div', 'ppsa-add-wingman');
    const callsignInput = makeEl(doc, 'input', 'ppsa-input ppsa-wingman-callsign');
    setAttr(callsignInput, 'type', 'text');
    setAttr(callsignInput, 'placeholder', 'Wingman callsign');
    setAttr(callsignInput, 'aria-label', 'Wingman callsign');

    const shipSelect = makeEl(doc, 'select', 'ppsa-select ppsa-wingman-ship');
    setAttr(shipSelect, 'aria-label', 'Wingman ship class');
    for (const s of SHIP_OPTIONS) {
      const opt = makeEl(doc, 'option', '', s.label);
      opt.value = s.id;
      setAttr(opt, 'value', s.id);
      shipSelect.appendChild(opt);
    }

    const addBtn = makeEl(doc, 'button', 'ppsa-btn ppsa-add-wingman-btn', 'Add Wingman');
    setAttr(addBtn, 'type', 'button');
    setData(addBtn, 'action', 'add-wingman');
    setAttr(addBtn, 'data-action', 'add-wingman');
    bind(addBtn, 'click', () => {
      if (destroyed || typeof runtime.addWingman !== 'function') return;
      const rawName = typeof callsignInput.value === 'string' && callsignInput.value.trim()
        ? callsignInput.value.trim()
        : `WING-${wingmanSeq}`;
      const id = sanitizeId(rawName, `wing_${wingmanSeq}`);
      wingmanSeq += 1;
      const shipClass = typeof shipSelect.value === 'string' && shipSelect.value ? shipSelect.value : 'xwing';
      runtime.addWingman({
        id,
        callsign: rawName,
        shipClass,
        role: 'escort',
      });
    }, true);

    addRow.appendChild(callsignInput);
    addRow.appendChild(shipSelect);
    addRow.appendChild(addBtn);
    squadronPane.appendChild(addRow);

    // Wingman roster list
    if (wingmen.length === 0) {
      squadronPane.appendChild(makeEl(doc, 'p', 'ppsa-empty', 'No wingmen assigned.'));
      return;
    }

    const listEl = makeEl(doc, 'ul', 'ppsa-wingman-list');
    for (const w of wingmen) {
      const li = makeEl(doc, 'li', 'ppsa-wingman-item');
      setData(li, 'wingmanId', w.id);
      setAttr(li, 'data-wingman-id', w.id);

      const head = makeEl(doc, 'div', 'ppsa-wingman-head');
      head.appendChild(makeEl(doc, 'span', 'ppsa-wingman-name', `${w.callsign} (${w.shipLabel ?? w.shipClass})`));
      const removeBtn = makeEl(doc, 'button', 'ppsa-btn ppsa-remove-wingman-btn', 'Remove');
      setAttr(removeBtn, 'type', 'button');
      setData(removeBtn, 'removeWingman', w.id);
      setAttr(removeBtn, 'data-remove-wingman', w.id);
      bind(removeBtn, 'click', () => {
        if (destroyed || typeof runtime.removeWingman !== 'function') return;
        runtime.removeWingman(w.id);
      }, true);
      head.appendChild(removeBtn);
      li.appendChild(head);

      const off = w.offset && typeof w.offset === 'object' && !Array.isArray(w.offset)
        ? w.offset
        : { x: 0, y: 0, z: 0 };
      li.appendChild(
        makeEl(
          doc,
          'p',
          'ppsa-wingman-meta',
          `Role: ${w.role} · Offset (${off.x}, ${off.y}, ${off.z})m · Integrity ${w.integrityPct}% · Shield ${w.shieldPct}%`,
        ),
      );
      listEl.appendChild(li);
    }
    squadronPane.appendChild(listEl);
  }

  // --- Render Tab 2: Sortie Kills ---
  function renderKillsPane(snapshot) {
    clearChildren(killsPane);
    const k = snapshot?.kills && typeof snapshot.kills === 'object' && !Array.isArray(snapshot.kills)
      ? snapshot.kills
      : {};

    const stats = makeEl(doc, 'div', 'ppsa-kill-stats');
    stats.appendChild(makeEl(doc, 'span', 'ppsa-stat-chip', `Total Kills: ${k.total ?? 0}`));
    stats.appendChild(makeEl(doc, 'span', 'ppsa-stat-chip', `Sortie: ${k.sortie ?? 0}`));
    stats.appendChild(makeEl(doc, 'span', 'ppsa-stat-chip', `Streak: ${k.streak ?? 0}`));
    stats.appendChild(makeEl(doc, 'span', 'ppsa-stat-chip', `Best Streak: ${k.bestStreak ?? 0}`));
    stats.appendChild(makeEl(doc, 'span', 'ppsa-stat-chip', `Points: ${k.totalPoints ?? 0}`));
    stats.appendChild(makeEl(doc, 'span', 'ppsa-stat-chip', `Streak Timer: ${formatDuration(k.streakRemainingMs ?? 0)}`));
    killsPane.appendChild(stats);

    // Quick record kill controls
    const killRow = makeEl(doc, 'div', 'ppsa-record-kill');
    const shipSelect = makeEl(doc, 'select', 'ppsa-select ppsa-kill-ship');
    setAttr(shipSelect, 'aria-label', 'Target ship class');
    for (const s of SHIP_OPTIONS) {
      const opt = makeEl(doc, 'option', '', s.label);
      opt.value = s.id;
      setAttr(opt, 'value', s.id);
      shipSelect.appendChild(opt);
    }

    const tierSelect = makeEl(doc, 'select', 'ppsa-select ppsa-kill-tier');
    setAttr(tierSelect, 'aria-label', 'Target tier');
    for (let t = 1; t <= 5; t += 1) {
      const opt = makeEl(doc, 'option', '', `Tier ${t}`);
      opt.value = String(t);
      setAttr(opt, 'value', String(t));
      tierSelect.appendChild(opt);
    }

    const recordBtn = makeEl(doc, 'button', 'ppsa-btn ppsa-record-kill-btn', 'Record Kill');
    setAttr(recordBtn, 'type', 'button');
    setData(recordBtn, 'action', 'record-kill');
    setAttr(recordBtn, 'data-action', 'record-kill');
    bind(recordBtn, 'click', () => {
      if (destroyed || typeof runtime.recordSortieKill !== 'function') return;
      const shipClass = typeof shipSelect.value === 'string' && shipSelect.value ? shipSelect.value : 'tie_fighter';
      const tierNum = Number(tierSelect.value);
      const tier = Number.isInteger(tierNum) && tierNum >= 1 && tierNum <= 5 ? tierNum : 1;
      runtime.recordSortieKill(shipClass, tier);
    }, true);

    killRow.appendChild(shipSelect);
    killRow.appendChild(tierSelect);
    killRow.appendChild(recordBtn);
    killsPane.appendChild(killRow);

    // Tier breakdown
    const byTier = k.byTier && typeof k.byTier === 'object' && !Array.isArray(k.byTier) ? k.byTier : {};
    const tierBox = makeEl(doc, 'div', 'ppsa-tier-breakdown');
    const maxTierKills = Math.max(1, ...[1, 2, 3, 4, 5].map((t) => Number(byTier[String(t)] ?? 0)));
    for (let t = 1; t <= 5; t += 1) {
      const count = Number(byTier[String(t)] ?? 0);
      tierBox.appendChild(makeMeter(doc, `Tier ${t}`, String(count), count / maxTierKills, `is-tier-${t}`));
    }
    killsPane.appendChild(tierBox);

    // Recent kills list
    const recent = (Array.isArray(k.recent) ? k.recent : []).filter(
      (entry) => entry && typeof entry === 'object' && !Array.isArray(entry),
    );
    if (recent.length === 0) {
      killsPane.appendChild(makeEl(doc, 'p', 'ppsa-empty', 'No sortie kills recorded yet.'));
      return;
    }

    const recentList = makeEl(doc, 'ul', 'ppsa-kill-list');
    for (const entry of recent) {
      const li = makeEl(
        doc,
        'li',
        'ppsa-kill-item',
        `#${entry.seq} ${entry.shipLabel ?? entry.shipClass} · Tier ${entry.tier} · +${entry.points} pts`,
      );
      setData(li, 'killSeq', entry.seq);
      recentList.appendChild(li);
    }
    killsPane.appendChild(recentList);
  }

  // --- Render Tab 3: Ace Medals ---
  function renderMedalsPane(snapshot) {
    clearChildren(medalsPane);
    const ace = snapshot?.ace && typeof snapshot.ace === 'object' && !Array.isArray(snapshot.ace)
      ? snapshot.ace
      : {};
    const rank = ace.rank && typeof ace.rank === 'object' && !Array.isArray(ace.rank)
      ? ace.rank
      : { label: 'Novice Pilot', id: 'trainee' };
    const nextRank = ace.nextRank && typeof ace.nextRank === 'object' && !Array.isArray(ace.nextRank)
      ? ace.nextRank
      : null;

    const rankCard = makeEl(doc, 'div', 'ppsa-rank-card');
    rankCard.appendChild(makeEl(doc, 'p', 'ppsa-rank-title', `Rank: ${rank.label}`));
    const nextLabel = nextRank
      ? `Next: ${nextRank.label} (${ace.killsToNext ?? 0} kills / ${ace.pointsToNext ?? 0} pts remaining)`
      : 'Maximum Ace Rank Reached';
    rankCard.appendChild(
      makeMeter(doc, nextLabel, `${clampPercent(ace.progressRatio ?? 0)}%`, ace.progressRatio ?? 0, 'is-rank'),
    );
    medalsPane.appendChild(rankCard);

    // Quick milestone controls
    const msRow = makeEl(doc, 'div', 'ppsa-control-row ppsa-milestone-row');
    msRow.appendChild(makeEl(doc, 'span', 'ppsa-control-label', 'Log Milestone:'));
    for (const ms of QUICK_MILESTONES) {
      const btn = makeEl(doc, 'button', 'ppsa-btn ppsa-milestone-btn', ms.label);
      setAttr(btn, 'type', 'button');
      setData(btn, 'milestone', ms.id);
      setAttr(btn, 'data-milestone', ms.id);
      bind(btn, 'click', () => {
        if (destroyed || typeof runtime.recordAceMilestone !== 'function') return;
        runtime.recordAceMilestone(ms.id);
      }, true);
      msRow.appendChild(btn);
    }
    medalsPane.appendChild(msRow);

    // Medals catalog
    const medals = (Array.isArray(ace.medals) ? ace.medals : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    const listEl = makeEl(doc, 'ul', 'ppsa-medal-list');
    for (const m of medals) {
      const li = makeEl(doc, 'li', m.unlocked ? 'ppsa-medal-item is-unlocked' : 'ppsa-medal-item is-locked');
      setData(li, 'medalId', m.id);
      setData(li, 'unlocked', m.unlocked ? 'true' : 'false');
      setAttr(li, 'data-medal-id', m.id);
      const head = makeEl(doc, 'div', 'ppsa-medal-head');
      head.appendChild(makeEl(doc, 'span', 'ppsa-medal-name', m.label));
      head.appendChild(makeEl(doc, 'span', 'ppsa-medal-status', m.unlocked ? 'EARNED' : 'LOCKED'));
      li.appendChild(head);
      li.appendChild(makeEl(doc, 'p', 'ppsa-medal-desc', `${m.description} (+${m.bonusPoints} pts)`));
      listEl.appendChild(li);
    }
    medalsPane.appendChild(listEl);
  }

  function renderSnapshot(snapshot) {
    if (destroyed) return;
    const raw = snapshot ?? runtime.getSnapshot();
    const safeSnap = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    lastSnapshot = safeSnap;
    clearDynamicBindings();

    const sq = safeSnap.squadron && typeof safeSnap.squadron === 'object' && !Array.isArray(safeSnap.squadron)
      ? safeSnap.squadron
      : {};
    const form = safeSnap.formation && typeof safeSnap.formation === 'object' && !Array.isArray(safeSnap.formation)
      ? safeSnap.formation
      : {};
    const ace = safeSnap.ace && typeof safeSnap.ace === 'object' && !Array.isArray(safeSnap.ace)
      ? safeSnap.ace
      : {};
    const kills = safeSnap.kills && typeof safeSnap.kills === 'object' && !Array.isArray(safeSnap.kills)
      ? safeSnap.kills
      : {};

    callsignBadge.textContent = sq.callsign ?? 'PILOT-1';
    factionBadge.textContent = sq.factionLabel ?? sq.faction ?? 'Rebel';
    formationBadge.textContent = form.label ?? form.id ?? 'Wedge';
    rankBadge.textContent = ace.rank?.label ?? 'Novice Pilot';
    killsBadge.textContent = `${kills.total ?? 0} kills`;

    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      btn.className = selected ? 'ppsa-tab-btn is-active' : 'ppsa-tab-btn';
    }

    squadronPane.hidden = activeTab !== 'squadron';
    killsPane.hidden = activeTab !== 'kills';
    medalsPane.hidden = activeTab !== 'medals';

    if (activeTab === 'squadron') renderSquadronPane(lastSnapshot);
    else if (activeTab === 'kills') renderKillsPane(lastSnapshot);
    else renderMedalsPane(lastSnapshot);
  }

  const unsubscribe =
    typeof runtime.subscribe === 'function' ? runtime.subscribe(renderSnapshot) : () => {};

  container.appendChild(el);
  renderSnapshot(lastSnapshot);

  function update(snapshot) {
    if (destroyed) return;
    renderSnapshot(snapshot ?? runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      unsubscribe();
    } catch {
      // Ignore unsubscribe errors.
    }
    clearDynamicBindings();
    for (let i = 0; i < staticBindings.length; i += 1) {
      const b = staticBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.handler);
      }
    }
    staticBindings.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    } else if (typeof el.remove === 'function') {
      el.remove();
    }
  }

  return Object.freeze({ el, update, destroy });
}
