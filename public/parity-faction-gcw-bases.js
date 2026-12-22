// Pure-DOM tabbed panel for Live Faction Standing, GCW Bases & Vulnerability Timers.
// Zero unsafe sinks (textContent / createElement / setAttribute only); zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'standing', label: 'Faction Standing' }),
  Object.freeze({ id: 'bases', label: 'GCW Bases' }),
  Object.freeze({ id: 'timers', label: 'Vulnerability Timers' }),
]);

const STATUS_BUTTONS = Object.freeze([
  Object.freeze({ id: 'on_leave', label: 'On Leave' }),
  Object.freeze({ id: 'combatant', label: 'Combatant' }),
  Object.freeze({ id: 'special_forces', label: 'Special Forces' }),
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
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1_000);
  const hours = Math.floor(totalSec / 3_600);
  const minutes = Math.floor((totalSec % 3_600) / 60);
  const seconds = totalSec % 60;
  const pad = (n) => (n < 10 ? `0${n}` : String(n));
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function capitalize(str) {
  if (typeof str !== 'string' || !str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

function safeFixed(v, d = 2) {
  const fallback = d > 0 ? `0.${'0'.repeat(d)}` : '0';
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : fallback;
}

function makeMeter(doc, labelText, valueText, ratio, modifierClass = '') {
  const pct = clampPercent(ratio);
  const wrap = makeEl(doc, 'div', `pfgb-meter ${modifierClass}`.trim());
  const meta = makeEl(doc, 'div', 'pfgb-meter-meta');
  meta.appendChild(makeEl(doc, 'span', 'pfgb-meter-label', labelText));
  meta.appendChild(makeEl(doc, 'span', 'pfgb-meter-value', valueText));
  const track = makeEl(doc, 'div', 'pfgb-meter-track');
  setAttr(track, 'role', 'progressbar');
  setAttr(track, 'aria-valuemin', '0');
  setAttr(track, 'aria-valuemax', '100');
  setAttr(track, 'aria-valuenow', String(pct));
  const fill = makeEl(doc, 'div', 'pfgb-meter-fill');
  if (fill.style) fill.style.width = `${pct}%`;
  setData(fill, 'percent', String(pct));
  track.appendChild(fill);
  wrap.appendChild(meta);
  wrap.appendChild(track);
  return wrap;
}

function makeBalanceBar(doc, imperialPct, rebelPct, label) {
  const imp = Number.isFinite(imperialPct) ? Math.max(0, Math.min(100, imperialPct)) : 50;
  const reb = Number.isFinite(rebelPct) ? Math.max(0, Math.min(100, rebelPct)) : 50;
  const bar = makeEl(doc, 'div', 'pfgb-balance-bar');
  setData(bar, 'imperialPercent', String(imp));
  setData(bar, 'rebelPercent', String(reb));
  if (label) setAttr(bar, 'aria-label', label);
  const impEl = makeEl(doc, 'div', 'pfgb-bar-imperial');
  const rebEl = makeEl(doc, 'div', 'pfgb-bar-rebel');
  if (impEl.style) impEl.style.width = `${imp}%`;
  if (rebEl.style) rebEl.style.width = `${reb}%`;
  bar.appendChild(impEl);
  bar.appendChild(rebEl);
  return bar;
}

export function mountFactionGcwBasesPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountFactionGcwBasesPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountFactionGcwBasesPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountFactionGcwBasesPanel requires a faction/GCW bases runtime');
  }

  const staticBindings = [];
  const dynamicBindings = [];
  function bind(node, type, handler, isDynamic = false) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, handler);
    (isDynamic ? dynamicBindings : staticBindings).push({ node, type, handler });
  }
  function clearDynamicBindings() {
    for (let i = dynamicBindings.length - 1; i >= 0; i -= 1) {
      const b = dynamicBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.handler);
      }
    }
    dynamicBindings.length = 0;
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'standing';
  let lastSnapshot = runtime.getSnapshot();

  // Root
  const el = makeEl(doc, 'div', 'parity-faction-gcw-bases-panel');
  setData(el, 'parityFeature', 'faction-gcw-bases');
  setAttr(el, 'data-parity-feature', 'faction-gcw-bases');

  // Header
  const header = makeEl(doc, 'header', 'pfgb-header');
  const titleEl = makeEl(doc, 'h2', 'pfgb-title', options.title ?? 'Faction Standing & GCW Bases');
  const factionBadge = makeEl(doc, 'span', 'pfgb-faction-badge', 'Neutral');
  const statusBadge = makeEl(doc, 'span', 'pfgb-status-badge', 'On Leave');
  const bonusBadge = makeEl(doc, 'span', 'pfgb-bonus-badge', '1.00x');
  header.appendChild(titleEl);
  header.appendChild(factionBadge);
  header.appendChild(statusBadge);
  header.appendChild(bonusBadge);
  el.appendChild(header);

  // Filter bar
  const filterBar = makeEl(doc, 'div', 'pfgb-filters');
  const planetLabel = makeEl(doc, 'label', 'pfgb-filter-label', 'Planet: ');
  const planetSelect = makeEl(doc, 'select', 'pfgb-planet-select');
  setAttr(planetSelect, 'aria-label', 'Filter by planet');
  setData(planetSelect, 'control', 'planet-filter');
  planetLabel.appendChild(planetSelect);
  filterBar.appendChild(planetLabel);
  el.appendChild(filterBar);

  bind(planetSelect, 'change', () => {
    if (destroyed) return;
    if (typeof runtime.setPlanetFilter === 'function') {
      runtime.setPlanetFilter(planetSelect.value || 'all');
    }
  });

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'pfgb-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pfgb-tab-btn', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'data-tab', tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      renderSnapshot(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Content panes
  const content = makeEl(doc, 'div', 'pfgb-content');
  const standingPane = makeEl(doc, 'section', 'pfgb-pane');
  setData(standingPane, 'pane', 'standing');
  setAttr(standingPane, 'data-pane', 'standing');

  const basesPane = makeEl(doc, 'section', 'pfgb-pane');
  setData(basesPane, 'pane', 'bases');
  setAttr(basesPane, 'data-pane', 'bases');

  const timersPane = makeEl(doc, 'section', 'pfgb-pane');
  setData(timersPane, 'pane', 'timers');
  setAttr(timersPane, 'data-pane', 'timers');

  content.appendChild(standingPane);
  content.appendChild(basesPane);
  content.appendChild(timersPane);
  el.appendChild(content);

  function syncPlanetOptions(snapshot) {
    const known = new Set(['all']);
    const list = safeObjList(snapshot?.planets);
    for (const p of list) {
      if (p.planet) known.add(p.planet);
    }
    const desired = [...known];
    const current = [];
    const childNodes = planetSelect.children ?? planetSelect.childNodes ?? [];
    for (let i = 0; i < childNodes.length; i += 1) {
      current.push(childNodes[i].value);
    }
    const same =
      current.length === desired.length &&
      current.every((val, idx) => val === desired[idx]);
    if (!same) {
      clearChildren(planetSelect);
      for (const planet of desired) {
        const opt = makeEl(doc, 'option', '', planet === 'all' ? 'All Planets' : capitalize(planet));
        opt.value = planet;
        setAttr(opt, 'value', planet);
        planetSelect.appendChild(opt);
      }
    }
    planetSelect.value = snapshot?.planetFilter ?? 'all';
  }

  function renderStanding(snapshot) {
    clearChildren(standingPane);
    const st = safeObj(snapshot?.standing);
    const statusRow = makeEl(doc, 'div', 'pfgb-status-controls');
    statusRow.appendChild(makeEl(doc, 'span', 'pfgb-control-label', 'PvP Status: '));
    for (const sb of STATUS_BUTTONS) {
      const btn = makeEl(doc, 'button', 'pfgb-status-btn', sb.label);
      setAttr(btn, 'type', 'button');
      setData(btn, 'status', sb.id);
      setAttr(btn, 'data-status', sb.id);
      setAttr(btn, 'aria-pressed', st.status === sb.id ? 'true' : 'false');
      if (st.status === sb.id) btn.className = 'pfgb-status-btn is-active';
      bind(
        btn,
        'click',
        () => {
          if (destroyed) return;
          if (typeof runtime.setFactionStatus === 'function') {
            runtime.setFactionStatus(sb.id);
          }
        },
        true,
      );
      statusRow.appendChild(btn);
    }
    standingPane.appendChild(statusRow);

    const impRank = safeObj(st.imperialRank);
    const rebRank = safeObj(st.rebelRank);
    const cap = Number.isFinite(st.pointMax) ? st.pointMax : 25_000;

    const metersWrap = makeEl(doc, 'div', 'pfgb-meters');
    metersWrap.appendChild(
      makeMeter(
        doc,
        `Imperial — ${impRank.title ?? 'Civilian'} (Rank ${impRank.rank ?? 0})`,
        `${st.imperial ?? 0} / ${cap}`,
        st.imperialRatio ?? 0,
        'is-imperial',
      ),
    );
    metersWrap.appendChild(
      makeMeter(
        doc,
        `Rebel — ${rebRank.title ?? 'Civilian'} (Rank ${rebRank.rank ?? 0})`,
        `${st.rebel ?? 0} / ${cap}`,
        st.rebelRatio ?? 0,
        'is-rebel',
      ),
    );
    standingPane.appendChild(metersWrap);

    const flags = safeObj(st.pvpFlags);
    const flagSummary = [
      flags.declared ? 'Overt/Declared' : 'Covert/Safe',
      flags.youCanAttack ? 'CanAttack' : null,
      flags.canAttackYou ? 'Attackable' : null,
      flags.hasEnemies ? 'TEF' : null,
    ].filter(Boolean).join(' · ');

    const metaList = makeEl(doc, 'div', 'pfgb-standing-meta');
    metaList.appendChild(makeEl(doc, 'p', 'pfgb-criminal', `Criminal Standing: ${st.criminal ?? 0}`));
    metaList.appendChild(makeEl(doc, 'p', 'pfgb-pvp-flags', `PvP Flags: ${flagSummary || 'None'}`));
    standingPane.appendChild(metaList);

    const npcList = safeObjList(st.npcFactions);
    const npcSection = makeEl(doc, 'div', 'pfgb-npc-section');
    npcSection.appendChild(makeEl(doc, 'h3', 'pfgb-subheading', 'NPC Faction Standings'));
    if (npcList.length === 0) {
      npcSection.appendChild(makeEl(doc, 'p', 'pfgb-empty', 'No NPC faction standings recorded.'));
    } else {
      const ul = makeEl(doc, 'ul', 'pfgb-npc-list');
      for (const npc of npcList) {
        const li = makeEl(doc, 'li', 'pfgb-npc-item');
        li.appendChild(makeEl(doc, 'span', 'pfgb-npc-name', npc.name ?? ''));
        const npcVal = Number.isFinite(npc.value) ? Math.round(npc.value * 10) / 10 : 0;
        li.appendChild(makeEl(doc, 'span', 'pfgb-npc-value', String(npcVal)));
        ul.appendChild(li);
      }
      npcSection.appendChild(ul);
    }
    standingPane.appendChild(npcSection);
  }

  function renderBases(snapshot) {
    clearChildren(basesPane);
    const planets = safeObjList(snapshot?.planets);
    const filter = snapshot?.planetFilter ?? 'all';
    const visiblePlanets = filter === 'all' ? planets : planets.filter((p) => p.planet === filter);

    const summaryWrap = makeEl(doc, 'div', 'pfgb-planet-summaries');
    for (const p of visiblePlanets) {
      if (p.regionCount === 0 && p.baseCount === 0) continue;
      const card = makeEl(doc, 'div', 'pfgb-planet-card');
      setData(card, 'planet', p.planet ?? '');
      const top = makeEl(doc, 'div', 'pfgb-planet-card-head');
      top.appendChild(makeEl(doc, 'strong', 'pfgb-planet-name', capitalize(p.planet)));
      const bonus = safeObj(p.bonus);
      const mult = Number.isFinite(bonus.multiplier) ? bonus.multiplier : 1;
      top.appendChild(
        makeEl(
          doc,
          'span',
          'pfgb-planet-bonus',
          `${capitalize(bonus.controlFaction ?? 'neutral')} ${safeFixed(mult, 2)}x${bonus.contested ? ' (Contested)' : ''}`,
        ),
      );
      card.appendChild(top);
      card.appendChild(
        makeBalanceBar(doc, p.imperialPercent, p.rebelPercent, `${p.planet ?? ''} GCW balance`),
      );
      summaryWrap.appendChild(card);
    }
    basesPane.appendChild(summaryWrap);

    const bases = safeObjList(snapshot?.bases);
    if (bases.length === 0) {
      basesPane.appendChild(makeEl(doc, 'p', 'pfgb-empty', 'No GCW bases match the current filter.'));
      return;
    }

    const listEl = makeEl(doc, 'ul', 'pfgb-base-list');
    for (const base of bases) {
      const li = makeEl(doc, 'li', 'pfgb-base-item');
      setData(li, 'baseId', base.id ?? '');
      setAttr(li, 'data-base-id', base.id ?? '');
      const isSelected = snapshot.selectedBaseId === base.id;
      if (isSelected) li.className = 'pfgb-base-item is-selected';

      const btn = makeEl(doc, 'button', 'pfgb-base-select-btn');
      setAttr(btn, 'type', 'button');
      setData(btn, 'selectBase', base.id ?? '');
      setAttr(btn, 'aria-pressed', isSelected ? 'true' : 'false');
      bind(
        btn,
        'click',
        () => {
          if (destroyed) return;
          if (typeof runtime.selectBase === 'function') {
            runtime.selectBase(base.id);
          }
        },
        true,
      );

      btn.appendChild(makeEl(doc, 'span', 'pfgb-base-name', base.name ?? ''));
      btn.appendChild(makeEl(doc, 'span', 'pfgb-base-tag', base.objectTag ?? ''));
      btn.appendChild(makeEl(doc, 'span', 'pfgb-base-faction', capitalize(base.faction)));
      btn.appendChild(makeEl(doc, 'span', 'pfgb-base-planet', capitalize(base.planet)));
      btn.appendChild(
        makeEl(doc, 'span', 'pfgb-base-vuln', String(base.vulnerability?.state ?? 'unscheduled').toUpperCase()),
      );
      li.appendChild(btn);

      li.appendChild(
        makeMeter(
          doc,
          'Integrity',
          `${Math.round(Number.isFinite(base.hpRemaining) ? base.hpRemaining : 0)} / ${Math.round(Number.isFinite(base.maxHitPoints) ? base.maxHitPoints : 0)}`,
          base.healthRatio ?? 0,
          'is-hp',
        ),
      );

      const defs = safeObj(base.defenses);
      const turrets = safeObj(defs.turrets);
      const minefields = safeObj(defs.minefields);
      const uplink = safeObj(defs.uplink);
      const defRow = makeEl(doc, 'div', 'pfgb-base-defenses');
      defRow.appendChild(
        makeEl(
          doc,
          'span',
          'pfgb-def-turrets',
          `Turrets: ${turrets.online ?? 0}/${turrets.total ?? 0} (${turrets.status ?? 'offline'})`,
        ),
      );
      defRow.appendChild(
        makeEl(
          doc,
          'span',
          'pfgb-def-mines',
          `Minefields: ${minefields.online ?? 0}/${minefields.total ?? 0} (${minefields.status ?? 'offline'})`,
        ),
      );
      defRow.appendChild(
        makeEl(
          doc,
          'span',
          'pfgb-def-uplink',
          `Uplink: ${uplink.status ?? 'offline'}${uplink.hacked ? ' (Hacked)' : ''}`,
        ),
      );
      li.appendChild(defRow);
      listEl.appendChild(li);
    }
    basesPane.appendChild(listEl);

    const sel = snapshot.selectedBase && typeof snapshot.selectedBase === 'object' && !Array.isArray(snapshot.selectedBase)
      ? snapshot.selectedBase
      : null;
    if (sel && bases.some((b) => b.id === sel.id)) {
      const coords = safeObj(sel.coordinates);
      const detail = makeEl(doc, 'div', 'pfgb-base-detail');
      setData(detail, 'section', 'base-detail');
      detail.appendChild(makeEl(doc, 'h3', 'pfgb-subheading', `Selected: ${sel.name ?? ''}`));
      detail.appendChild(
        makeEl(
          doc,
          'p',
          'pfgb-detail-coords',
          `Planet: ${capitalize(sel.planet)} · Coords: (${coords.x ?? 0}, ${coords.y ?? 0}, ${coords.z ?? 0})`,
        ),
      );
      if (sel.objectTag === 'INSO') {
        detail.appendChild(
          makeEl(
            doc,
            'p',
            'pfgb-detail-power',
            `Installation Power: ${sel.power ?? 0} (rate ${sel.powerRate ?? 0}) · ${sel.activated ? 'Active' : 'Inactive'}`,
          ),
        );
      }
      basesPane.appendChild(detail);
    }
  }

  function renderTimers(snapshot) {
    clearChildren(timersPane);
    const timers = safeObjList(snapshot?.vulnerabilityTimers);
    if (timers.length === 0) {
      timersPane.appendChild(makeEl(doc, 'p', 'pfgb-empty', 'No vulnerability windows scheduled.'));
      return;
    }

    const listEl = makeEl(doc, 'ul', 'pfgb-timer-list');
    for (const t of timers) {
      const li = makeEl(doc, 'li', `pfgb-timer-item is-${t.state ?? ''}`);
      setData(li, 'baseId', t.baseId ?? '');
      setData(li, 'state', t.state ?? '');
      setAttr(li, 'data-state', t.state ?? '');

      const head = makeEl(doc, 'div', 'pfgb-timer-head');
      head.appendChild(makeEl(doc, 'span', 'pfgb-timer-name', `${t.name ?? ''} (${capitalize(t.planet)})`));
      head.appendChild(makeEl(doc, 'span', 'pfgb-timer-state', String(t.state ?? '').toUpperCase()));
      li.appendChild(head);

      let countdownLabel = 'Unscheduled';
      if (t.state === 'open') countdownLabel = `Window closes in ${formatDuration(t.remainingMs)}`;
      else if (t.state === 'upcoming') countdownLabel = `Opens in ${formatDuration(t.startsInMs)}`;
      else if (t.state === 'cooldown') {
        countdownLabel = t.cooldownRemainingMs > 0
          ? `Cooldown: ${formatDuration(t.cooldownRemainingMs)}`
          : 'Cooldown complete';
      }

      li.appendChild(
        makeMeter(
          doc,
          capitalize(t.faction),
          countdownLabel,
          t.progressRatio ?? 0,
          `is-${t.state ?? ''}`,
        ),
      );
      listEl.appendChild(li);
    }
    timersPane.appendChild(listEl);
  }

  function renderSnapshot(snapshot) {
    if (destroyed) return;
    lastSnapshot = safeObj(snapshot ?? runtime.getSnapshot());
    clearDynamicBindings();

    const st = safeObj(lastSnapshot.standing);
    factionBadge.textContent = capitalize(st.faction ?? 'neutral');
    statusBadge.textContent = String(st.status ?? 'on_leave').replace(/_/g, ' ');
    const bonus = safeObj(lastSnapshot.activePlanetBonus);
    const rawMult = Number(bonus.multiplier ?? 1);
    bonusBadge.textContent = `${safeFixed(rawMult, 2)}x`;

    syncPlanetOptions(lastSnapshot);

    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      btn.className = selected ? 'pfgb-tab-btn is-active' : 'pfgb-tab-btn';
    }

    standingPane.hidden = activeTab !== 'standing';
    basesPane.hidden = activeTab !== 'bases';
    timersPane.hidden = activeTab !== 'timers';

    if (activeTab === 'standing') renderStanding(lastSnapshot);
    else if (activeTab === 'bases') renderBases(lastSnapshot);
    else renderTimers(lastSnapshot);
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
    for (const b of staticBindings) {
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
