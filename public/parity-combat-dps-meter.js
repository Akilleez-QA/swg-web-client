// Pure-DOM tabbed Live Combat Spam, DPS/HPS Meter, Kill Meter & Breakdown panel.
// Safe DOM creation and textContent assignment only; zero external dependencies.

const TABS = Object.freeze([
  Object.freeze({ id: 'dps', label: 'DPS / HPS' }),
  Object.freeze({ id: 'spam', label: 'Combat Spam' }),
  Object.freeze({ id: 'kills', label: 'Kill Meter' }),
  Object.freeze({ id: 'breakdown', label: 'Breakdown' }),
]);

const DAMAGE_TYPE_ORDER = Object.freeze([
  'kinetic',
  'energy',
  'blast',
  'heat',
  'cold',
  'electric',
  'acid',
  'stun',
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

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function fmtNum(value, decimals = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return value.toFixed(decimals);
}

function fmtInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.round(value));
}

function fmtPct(fraction) {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return '0.0%';
  return `${(Math.max(0, Math.min(1, fraction)) * 100).toFixed(1)}%`;
}

function fmtDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0.0s';
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec - mins * 60;
  return `${mins}m ${secs.toFixed(0)}s`;
}

function clampBarPct(value, maxValue) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  if (typeof maxValue !== 'number' || !Number.isFinite(maxValue) || maxValue <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / maxValue) * 1000) / 10));
}

export function mountCombatDpsMeterPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountCombatDpsMeterPanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCombatDpsMeterPanel requires a DOM document');
  }

  const root = makeEl(doc, 'section', 'parity-cdm-panel');
  setData(root, 'parityFeature', 'combat-dps-meter');
  root.setAttribute('data-parity-feature', 'combat-dps-meter');
  root.setAttribute('aria-label', options.title || 'Combat DPS/HPS Meter');

  // --- Header & Encounter Controls ---
  const header = makeEl(doc, 'header', 'parity-cdm-header');
  const titleEl = makeEl(doc, 'h3', 'parity-cdm-title', options.title || 'Combat Meter');
  const encounterStatus = makeEl(doc, 'span', 'parity-cdm-encounter-status', 'Idle');
  setData(encounterStatus, 'role', 'encounter-status');

  const controls = makeEl(doc, 'div', 'parity-cdm-controls');
  const btnStart = makeEl(doc, 'button', 'parity-cdm-btn parity-cdm-btn-start', 'Start Encounter');
  btnStart.type = 'button';
  setData(btnStart, 'action', 'start-encounter');

  const btnEnd = makeEl(doc, 'button', 'parity-cdm-btn parity-cdm-btn-end', 'End Encounter');
  btnEnd.type = 'button';
  setData(btnEnd, 'action', 'end-encounter');

  const btnReset = makeEl(doc, 'button', 'parity-cdm-btn parity-cdm-btn-reset', 'Reset');
  btnReset.type = 'button';
  setData(btnReset, 'action', 'reset');

  controls.appendChild(btnStart);
  controls.appendChild(btnEnd);
  controls.appendChild(btnReset);
  header.appendChild(titleEl);
  header.appendChild(encounterStatus);
  header.appendChild(controls);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'parity-cdm-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();
  const listeners = [];

  function bindListener(node, event, handler) {
    if (typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      listeners.push(() => {
        if (typeof node.removeEventListener === 'function') {
          node.removeEventListener(event, handler);
        }
      });
    }
  }

  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'dps';

  function setActiveTab(tabId) {
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    setData(root, 'activeTab', tabId);
    for (const [id, btn] of tabButtons) {
      const isSelected = id === tabId;
      setData(btn, 'active', isSelected ? 'true' : 'false');
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels) {
      const isSelected = id === tabId;
      setData(panel, 'active', isSelected ? 'true' : 'false');
      panel.hidden = !isSelected;
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'parity-cdm-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'tab', tab.id);
    bindListener(btn, 'click', () => setActiveTab(tab.id));
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl(doc, 'div', `parity-cdm-tabpanel parity-cdm-panel-${tab.id}`);
    panel.setAttribute('role', 'tabpanel');
    setData(panel, 'panel', tab.id);
    tabPanels.set(tab.id, panel);
  }

  // --- Panel 1: DPS / HPS ---
  const dpsPanel = tabPanels.get('dps');
  const summaryRow = makeEl(doc, 'div', 'parity-cdm-summary');
  const metricWindowDps = makeEl(doc, 'div', 'parity-cdm-metric', 'Win DPS: 0.0');
  const metricEncDps = makeEl(doc, 'div', 'parity-cdm-metric', 'Enc DPS: 0.0');
  const metricWindowHps = makeEl(doc, 'div', 'parity-cdm-metric', 'Win HPS: 0.0');
  const metricEncHps = makeEl(doc, 'div', 'parity-cdm-metric', 'Enc HPS: 0.0');
  setData(metricWindowDps, 'role', 'window-dps');
  setData(metricEncDps, 'role', 'encounter-dps');
  setData(metricWindowHps, 'role', 'window-hps');
  setData(metricEncHps, 'role', 'encounter-hps');
  summaryRow.appendChild(metricWindowDps);
  summaryRow.appendChild(metricEncDps);
  summaryRow.appendChild(metricWindowHps);
  summaryRow.appendChild(metricEncHps);

  const actorsHeader = makeEl(doc, 'div', 'parity-cdm-subhead', 'Actors');
  const actorsList = makeEl(doc, 'div', 'parity-cdm-actors');
  setData(actorsList, 'role', 'actors-list');

  const abilitiesHeader = makeEl(doc, 'div', 'parity-cdm-subhead', 'Abilities');
  const abilitiesList = makeEl(doc, 'div', 'parity-cdm-abilities');
  setData(abilitiesList, 'role', 'abilities-list');

  const threatHeader = makeEl(doc, 'div', 'parity-cdm-subhead', 'Threat');
  const threatList = makeEl(doc, 'div', 'parity-cdm-threat');
  setData(threatList, 'role', 'threat-list');

  dpsPanel.appendChild(summaryRow);
  dpsPanel.appendChild(actorsHeader);
  dpsPanel.appendChild(actorsList);
  dpsPanel.appendChild(abilitiesHeader);
  dpsPanel.appendChild(abilitiesList);
  dpsPanel.appendChild(threatHeader);
  dpsPanel.appendChild(threatList);

  // --- Panel 2: Combat Spam ---
  const spamPanel = tabPanels.get('spam');
  const spamList = makeEl(doc, 'ul', 'parity-cdm-spam-list');
  setData(spamList, 'role', 'spam-list');
  spamPanel.appendChild(spamList);

  // --- Panel 3: Kill Meter ---
  const killsPanel = tabPanels.get('kills');
  const killsSummary = makeEl(doc, 'div', 'parity-cdm-summary');
  const metricKills = makeEl(doc, 'div', 'parity-cdm-metric', 'Kills: 0');
  const metricXp = makeEl(doc, 'div', 'parity-cdm-metric', 'XP: 0 (0.0/hr)');
  const metricCredits = makeEl(doc, 'div', 'parity-cdm-metric', 'Credits: 0 (0.0/hr)');
  setData(metricKills, 'role', 'kills-total');
  setData(metricXp, 'role', 'kills-xp');
  setData(metricCredits, 'role', 'kills-credits');
  killsSummary.appendChild(metricKills);
  killsSummary.appendChild(metricXp);
  killsSummary.appendChild(metricCredits);
  const killsList = makeEl(doc, 'ul', 'parity-cdm-kills-list');
  setData(killsList, 'role', 'kills-list');
  killsPanel.appendChild(killsSummary);
  killsPanel.appendChild(killsList);

  // --- Panel 4: Breakdown ---
  const breakdownPanel = tabPanels.get('breakdown');
  const outcomeGrid = makeEl(doc, 'div', 'parity-cdm-breakdown-grid');
  setData(outcomeGrid, 'role', 'outcome-breakdown');
  const dmgTypeHead = makeEl(doc, 'div', 'parity-cdm-subhead', 'Damage Types');
  const dmgTypeList = makeEl(doc, 'div', 'parity-cdm-dmgtype-list');
  setData(dmgTypeList, 'role', 'damage-type-breakdown');
  breakdownPanel.appendChild(outcomeGrid);
  breakdownPanel.appendChild(dmgTypeHead);
  breakdownPanel.appendChild(dmgTypeList);

  // Assemble DOM
  root.appendChild(header);
  root.appendChild(tabBar);
  for (const tab of TABS) {
    root.appendChild(tabPanels.get(tab.id));
  }
  setActiveTab(activeTab);
  container.appendChild(root);

  // Bind action buttons
  bindListener(btnStart, 'click', () => {
    if (destroyed) return;
    if (runtime && typeof runtime.startEncounter === 'function') {
      runtime.startEncounter();
    }
  });
  bindListener(btnEnd, 'click', () => {
    if (destroyed) return;
    if (runtime && typeof runtime.endEncounter === 'function') {
      runtime.endEncounter();
    }
  });
  bindListener(btnReset, 'click', () => {
    if (destroyed) return;
    if (runtime && typeof runtime.resetSession === 'function') {
      runtime.resetSession();
    } else if (runtime && typeof runtime.reset === 'function') {
      runtime.reset();
    }
  });

  let destroyed = false;
  let unsubscribe = null;

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;

    // Encounter header
    const enc = snapshot.encounter ?? {};
    const encLabel = typeof enc.label === 'string' && enc.label ? enc.label : 'Idle';
    const encState = enc.active ? 'Active' : enc.endedAtMs !== null && enc.endedAtMs !== undefined ? 'Ended' : 'Idle';
    encounterStatus.textContent = `${encState}: ${encLabel} (${fmtDuration(enc.durationMs)})`;
    setData(encounterStatus, 'state', encState.toLowerCase());

    // DPS / HPS summary
    const dps = snapshot.dps ?? {};
    const hps = snapshot.hps ?? {};
    metricWindowDps.textContent = `Win DPS: ${fmtNum(dps.windowDps)}`;
    metricEncDps.textContent = `Enc DPS: ${fmtNum(dps.encounterDps)}`;
    metricWindowHps.textContent = `Win HPS: ${fmtNum(hps.windowHps)}`;
    metricEncHps.textContent = `Enc HPS: ${fmtNum(hps.encounterHps)}`;

    // Actors
    clearNode(actorsList);
    const actors = Array.isArray(snapshot.actors) ? snapshot.actors : [];
    const maxActorDmg = actors.reduce((m, a) => Math.max(m, Number.isFinite(a?.damageDone) ? a.damageDone : 0), 0);
    for (const actor of actors) {
      if (!actor || typeof actor !== 'object') continue;
      const row = makeEl(doc, 'div', 'parity-cdm-row');
      setData(row, 'actorId', actor.id ?? '');
      const label = makeEl(
        doc,
        'span',
        'parity-cdm-row-label',
        `${actor.name ?? actor.id ?? 'actor'} | DMG ${fmtInt(actor.damageDone)} (${fmtNum(actor.windowDps)} dps) | HEAL ${fmtInt(actor.healingDone)} (${fmtNum(actor.windowHps)} hps)`,
      );
      const track = makeEl(doc, 'div', 'parity-cdm-bar-track');
      const fill = makeEl(doc, 'div', 'parity-cdm-bar-fill');
      if (fill.style) fill.style.width = `${clampBarPct(actor.damageDone, maxActorDmg)}%`;
      track.appendChild(fill);
      row.appendChild(label);
      row.appendChild(track);
      actorsList.appendChild(row);
    }

    // Abilities
    clearNode(abilitiesList);
    const abilities = Array.isArray(snapshot.abilities) ? snapshot.abilities : [];
    for (const ab of abilities) {
      if (!ab || typeof ab !== 'object') continue;
      const row = makeEl(
        doc,
        'div',
        'parity-cdm-row',
        `${ab.label ?? ab.key ?? 'ability'} [${ab.kind ?? 'damage'}]: ${fmtInt(ab.total)} (${fmtNum(ab.windowRate)}/s, hits ${fmtInt(ab.hits)})`,
      );
      setData(row, 'abilityKey', ab.key ?? '');
      abilitiesList.appendChild(row);
    }

    // Threat
    clearNode(threatList);
    const threatTable = Array.isArray(snapshot.threatTable) ? snapshot.threatTable : [];
    for (const t of threatTable) {
      if (!t || typeof t !== 'object') continue;
      const row = makeEl(
        doc,
        'div',
        'parity-cdm-row',
        `${t.name ?? t.id ?? 'actor'}: ${fmtNum(t.threat, 1)} (${fmtPct(t.share)})`,
      );
      setData(row, 'actorId', t.id ?? '');
      threatList.appendChild(row);
    }

    // Combat Spam
    clearNode(spamList);
    const spam = Array.isArray(snapshot.spam) ? snapshot.spam : [];
    for (const entry of spam) {
      if (!entry || typeof entry !== 'object') continue;
      const li = makeEl(doc, 'li', `parity-cdm-spam-item parity-cdm-spam-${entry.kind ?? 'hit'}`, entry.text ?? '');
      setData(li, 'spamId', entry.id ?? '');
      setData(li, 'kind', entry.kind ?? 'hit');
      spamList.appendChild(li);
    }

    // Kill Meter
    const kills = snapshot.kills ?? {};
    metricKills.textContent = `Kills: ${fmtInt(kills.total)} (${fmtNum(kills.killsPerHour)}/hr)`;
    metricXp.textContent = `XP: ${fmtInt(kills.xp)} (${fmtNum(kills.xpPerHour)}/hr)`;
    metricCredits.textContent = `Credits: ${fmtInt(kills.credits)} (${fmtNum(kills.creditsPerHour)}/hr)`;
    clearNode(killsList);
    const recentKills = Array.isArray(kills.recent) ? kills.recent : [];
    for (const k of recentKills) {
      if (!k || typeof k !== 'object') continue;
      const conPart = k.conTier ? ` [${k.conTier}]` : '';
      const li = makeEl(
        doc,
        'li',
        'parity-cdm-kill-item',
        `${k.victimName ?? 'target'}${conPart} — +${fmtInt(k.xp)} XP, +${fmtInt(k.credits)} cr`,
      );
      setData(li, 'killId', k.id ?? '');
      killsList.appendChild(li);
    }

    // Breakdown
    const bd = snapshot.breakdown ?? {};
    const rates = bd.rates ?? {};
    clearNode(outcomeGrid);
    const outcomeRows = [
      ['Attempts', fmtInt(bd.attempts)],
      ['Hits', `${fmtInt(bd.hits)} (${fmtPct(rates.hitRate)})`],
      ['Crits', `${fmtInt(bd.crits)} (${fmtPct(rates.critRate)})`],
      ['Glancing', `${fmtInt(bd.glancings)} (${fmtPct(rates.glancingRate)})`],
      ['Misses', `${fmtInt(bd.misses)} (${fmtPct(rates.missRate)})`],
      ['Dodges', `${fmtInt(bd.dodges)} (${fmtPct(rates.dodgeRate)})`],
      ['Blocks', `${fmtInt(bd.blocks)} (${fmtPct(rates.blockRate)}, ${fmtInt(bd.blockedDamage)} dmg)`],
      ['Parries', `${fmtInt(bd.parries)} (${fmtPct(rates.parryRate)})`],
    ];
    for (const [label, val] of outcomeRows) {
      const cell = makeEl(doc, 'div', 'parity-cdm-bd-item', `${label}: ${val}`);
      setData(cell, 'metric', label.toLowerCase());
      outcomeGrid.appendChild(cell);
    }

    clearNode(dmgTypeList);
    const dmgTypes = bd.damageTypes ?? {};
    const maxTypeDmg = DAMAGE_TYPE_ORDER.reduce((m, dt) => Math.max(m, Number.isFinite(dmgTypes[dt]) ? dmgTypes[dt] : 0), 0);
    for (const dt of DAMAGE_TYPE_ORDER) {
      const val = Number.isFinite(dmgTypes[dt]) ? dmgTypes[dt] : 0;
      const row = makeEl(doc, 'div', 'parity-cdm-row');
      setData(row, 'damageType', dt);
      const label = makeEl(doc, 'span', 'parity-cdm-row-label', `${dt}: ${fmtInt(val)}`);
      const track = makeEl(doc, 'div', 'parity-cdm-bar-track');
      const fill = makeEl(doc, 'div', 'parity-cdm-bar-fill');
      if (fill.style) fill.style.width = `${clampBarPct(val, maxTypeDmg)}%`;
      track.appendChild(fill);
      row.appendChild(label);
      row.appendChild(track);
      dmgTypeList.appendChild(row);
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const off of listeners) off();
    listeners.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  const initial =
    options.initialSnapshot ??
    (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initial) {
    update(initial);
  }

  return Object.freeze({ el: root, update, destroy });
}
