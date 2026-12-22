// Pure-DOM Character Sheet, Appearance/Stats Customize & Name Check panel.
// Zero external dependencies, zero HTML string sinks, textContent only,
// works in both browsers and minimal mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'sheet', label: 'Character Sheet' }),
  Object.freeze({ id: 'faction', label: 'Faction & Lots' }),
  Object.freeze({ id: 'customize', label: 'Customize' }),
  Object.freeze({ id: 'namecheck', label: 'Name Check' }),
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

function formatNumber(n) {
  return Number.isFinite(n) ? String(n) : '0';
}

function formatVec(planet, loc) {
  const p = planet || '—';
  if (!loc || !Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
    return p;
  }
  const f = (v) => String(Math.round(v * 100) / 100);
  return `${p} (${f(loc.x)}, ${f(loc.y)}, ${f(loc.z)})`;
}

function makeKvRow(doc, label, value, valueClass = 'pcsc-value') {
  const row = makeEl(doc, 'div', 'pcsc-row');
  row.appendChild(makeEl(doc, 'span', 'pcsc-label', label));
  row.appendChild(makeEl(doc, 'span', valueClass, value));
  return row;
}

function makeProgressBar(doc, className, label, current, max) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 1;
  const safeCur = Number.isFinite(current) ? Math.max(0, Math.min(safeMax, current)) : 0;
  const pct = Math.round((safeCur / safeMax) * 100);
  const bar = makeEl(doc, 'div', className);
  setAttr(bar, 'role', 'progressbar');
  setAttr(bar, 'aria-label', label);
  setAttr(bar, 'aria-valuemin', '0');
  setAttr(bar, 'aria-valuemax', String(safeMax));
  setAttr(bar, 'aria-valuenow', String(safeCur));
  const fill = makeEl(doc, 'span', `${className}-fill`, `${safeCur} / ${safeMax} (${pct}%)`);
  bar.appendChild(fill);
  return bar;
}

export function mountCharacterSyncCustomizePanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCharacterSyncCustomizePanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCharacterSyncCustomizePanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountCharacterSyncCustomizePanel requires a character sync runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'sheet';
  let lastSnapshot = runtime.getSnapshot();

  const listeners = [];
  const trackListener = (node, type, fn, scope = 'static') => {
    if (!node || typeof node.addEventListener !== 'function') return;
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

  const el = makeEl(doc, 'section', 'parity-character-sync-customize');
  if (!el.dataset) el.dataset = {};
  el.dataset.parityFeature = 'character-sync-customize';
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Character Sync & Customize');

  // Header
  const header = makeEl(doc, 'header', 'pcsc-header');
  header.appendChild(makeEl(doc, 'h2', 'pcsc-title', options.title ?? 'Character Sheet & Customize'));
  const identityBadge = makeEl(doc, 'span', 'pcsc-identity-badge', '—');
  const lotsBadge = makeEl(doc, 'span', 'pcsc-lots-badge', 'Lots: 0/10');
  const feedbackEl = makeEl(doc, 'span', 'pcsc-feedback', '');
  header.appendChild(identityBadge);
  header.appendChild(lotsBadge);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pcsc-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pcsc-tab-btn', tab.label);
    btn.type = 'button';
    if (!btn.dataset) btn.dataset = {};
    btn.dataset.tab = tab.id;
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackListener(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      feedbackEl.textContent = '';
      update(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Panels container
  const body = makeEl(doc, 'div', 'pcsc-body');
  el.appendChild(body);

  // Persistent interactive controls for each tab so input state survives live updates.
  const bioRequestBtn = makeEl(doc, 'button', 'pcsc-btn-bio-request', 'Request Biography');
  bioRequestBtn.type = 'button';
  trackListener(bioRequestBtn, 'click', () => {
    if (destroyed || typeof runtime.buildBiographyRequest !== 'function') return;
    const res = runtime.buildBiographyRequest(lastSnapshot.characterId ?? '0');
    feedbackEl.textContent = res.ok
      ? `Biography requested for ${res.objectId}`
      : (res.error ?? 'Biography request failed');
  });

  const factionKeyInput = makeEl(doc, 'input', 'pcsc-faction-key-input');
  factionKeyInput.type = 'text';
  factionKeyInput.placeholder = 'rebel, imperial, criminal, or npc faction';
  const factionValInput = makeEl(doc, 'input', 'pcsc-faction-val-input');
  factionValInput.type = 'number';
  factionValInput.placeholder = '0';
  const factionApplyBtn = makeEl(doc, 'button', 'pcsc-btn-faction-apply', 'Set Standing');
  factionApplyBtn.type = 'button';
  trackListener(factionApplyBtn, 'click', () => {
    if (destroyed || typeof runtime.setFactionStanding !== 'function') return;
    const key = String(factionKeyInput.value ?? '').trim();
    const num = Number(factionValInput.value);
    const res = runtime.setFactionStanding(key, num);
    feedbackEl.textContent = res.ok
      ? `Set ${res.faction} standing to ${res.value}`
      : (res.error ?? 'Invalid faction standing');
  });

  const appearKeyInput = makeEl(doc, 'input', 'pcsc-appear-key-input');
  appearKeyInput.type = 'text';
  appearKeyInput.placeholder = 'appearance var key (e.g. blend_jaw)';
  const appearValInput = makeEl(doc, 'input', 'pcsc-appear-val-input');
  appearValInput.type = 'number';
  appearValInput.placeholder = '0.5';
  const appearApplyBtn = makeEl(doc, 'button', 'pcsc-btn-appear-apply', 'Apply Var');
  appearApplyBtn.type = 'button';
  trackListener(appearApplyBtn, 'click', () => {
    if (destroyed || typeof runtime.updateAppearanceVar !== 'function') return;
    const key = String(appearKeyInput.value ?? '').trim();
    const num = Number(appearValInput.value);
    const res = runtime.updateAppearanceVar(key, num);
    feedbackEl.textContent = res.ok
      ? `Updated ${res.key} = ${res.after} (delta ${res.delta >= 0 ? `+${res.delta}` : res.delta})`
      : (res.error ?? 'Invalid appearance var');
  });

  const nameInput = makeEl(doc, 'input', 'pcsc-name-input');
  nameInput.type = 'text';
  nameInput.placeholder = 'Enter player name to verify';
  const nameCheckBtn = makeEl(doc, 'button', 'pcsc-btn-name-check', 'Verify Name');
  nameCheckBtn.type = 'button';
  trackListener(nameCheckBtn, 'click', () => {
    if (destroyed || typeof runtime.buildVerifyName !== 'function') return;
    const res = runtime.buildVerifyName(String(nameInput.value ?? ''));
    feedbackEl.textContent = res.ok
      ? `VerifyPlayerNameMessage queued for ${res.name}`
      : (res.error ?? 'Invalid name');
  });

  function renderSheetTab(snap) {
    const pane = makeEl(doc, 'div', 'pcsc-pane pcsc-pane-sheet');
    if (!pane.dataset) pane.dataset = {};
    pane.dataset.panel = 'sheet';

    const sheet = snap.sheet ?? {};
    const credits = snap.credits ?? {};
    const stomach = snap.stomach ?? {};
    const play = snap.playObject ?? {};
    const bio = snap.biography ?? {};

    const locSec = makeEl(doc, 'div', 'pcsc-section');
    locSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Identity & Locations'));
    locSec.appendChild(makeKvRow(doc, 'Bind', formatVec(sheet.bind?.planet, sheet.bind?.loc)));
    locSec.appendChild(makeKvRow(doc, 'Bank', formatVec(sheet.bank?.planet, sheet.bank?.loc)));
    locSec.appendChild(makeKvRow(doc, 'Home', formatVec(sheet.home?.planet, sheet.home?.loc)));
    locSec.appendChild(makeKvRow(doc, 'Citizens Of', sheet.home?.citizensOf || play.citizenshipCity || '—'));
    locSec.appendChild(makeKvRow(doc, 'Spouse', sheet.spouseName || '—'));
    locSec.appendChild(makeKvRow(doc, 'Born / Played', `${formatNumber(sheet.bornDate)} / ${formatNumber(sheet.played)}`));
    locSec.appendChild(makeKvRow(doc, 'Credits (Cash / Bank / Total)', `${formatNumber(credits.cash)} / ${formatNumber(credits.bank)} / ${formatNumber(credits.total)}`));
    pane.appendChild(locSec);

    const stomachSec = makeEl(doc, 'div', 'pcsc-section');
    stomachSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Stomach'));
    stomachSec.appendChild(makeProgressBar(doc, 'pcsc-stomach-food', 'Food', stomach.food, stomach.maxFood));
    stomachSec.appendChild(makeProgressBar(doc, 'pcsc-stomach-drink', 'Drink', stomach.drink, stomach.maxDrink));
    pane.appendChild(stomachSec);

    const profSec = makeEl(doc, 'div', 'pcsc-section');
    profSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Skills, Titles & PLAY Tag'));
    profSec.appendChild(makeKvRow(doc, 'Profession Template', snap.professionTemplate || play.skillTemplate || '—'));
    profSec.appendChild(makeKvRow(doc, 'Working Skill', snap.currentWorkingSkill || '—'));
    profSec.appendChild(makeKvRow(doc, 'Skill Title', snap.titles?.skillTitle || '—'));
    profSec.appendChild(makeKvRow(doc, 'GCW Points / Rank', `${formatNumber(play.currentGcwPoints)} / ${formatNumber(play.currentGcwRank)}`));
    profSec.appendChild(makeKvRow(doc, 'PvP Kills (Curr / Life)', `${formatNumber(play.currentPvpKills)} / ${formatNumber(play.lifetimePvpKills)}`));
    const skillsList = makeEl(doc, 'div', 'pcsc-skills-list');
    const skills = Array.isArray(snap.skills) ? snap.skills : [];
    if (skills.length === 0) {
      skillsList.appendChild(makeEl(doc, 'span', 'pcsc-empty', 'No skills recorded.'));
    } else {
      for (const s of skills) {
        skillsList.appendChild(makeEl(doc, 'span', 'pcsc-skill-chip', s));
      }
    }
    profSec.appendChild(skillsList);
    pane.appendChild(profSec);

    const bioSec = makeEl(doc, 'div', 'pcsc-section');
    bioSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Biography'));
    bioSec.appendChild(makeKvRow(doc, 'Bio Status', bio.status || 'idle'));
    bioSec.appendChild(makeEl(doc, 'p', 'pcsc-bio-text', bio.text || 'No biography loaded.'));
    bioSec.appendChild(bioRequestBtn);
    pane.appendChild(bioSec);

    return pane;
  }

  function renderFactionTab(snap) {
    const pane = makeEl(doc, 'div', 'pcsc-pane pcsc-pane-faction');
    if (!pane.dataset) pane.dataset = {};
    pane.dataset.panel = 'faction';

    const sheet = snap.sheet ?? {};
    const factions = snap.factions ?? {};

    const lotsSec = makeEl(doc, 'div', 'pcsc-section');
    lotsSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Lots'));
    lotsSec.appendChild(makeProgressBar(doc, 'pcsc-lots-bar', 'Lots Used', sheet.lotsUsed, sheet.maxLots));
    lotsSec.appendChild(makeKvRow(doc, 'Lots Remaining', formatNumber(sheet.lotsRemaining)));
    pane.appendChild(lotsSec);

    const coreSec = makeEl(doc, 'div', 'pcsc-section');
    coreSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Core Faction Standings'));
    coreSec.appendChild(makeKvRow(doc, 'Rebel', formatNumber(factions.rebel), 'pcsc-faction-rebel'));
    coreSec.appendChild(makeKvRow(doc, 'Imperial', formatNumber(factions.imperial), 'pcsc-faction-imperial'));
    coreSec.appendChild(makeKvRow(doc, 'Criminal', formatNumber(factions.criminal), 'pcsc-faction-criminal'));
    pane.appendChild(coreSec);

    const npcSec = makeEl(doc, 'div', 'pcsc-section');
    npcSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'NPC Faction Standings'));
    const npcList = Array.isArray(factions.npc) ? factions.npc : [];
    if (npcList.length === 0) {
      npcSec.appendChild(makeEl(doc, 'div', 'pcsc-empty', 'No NPC faction standings recorded.'));
    } else {
      for (const entry of npcList) {
        npcSec.appendChild(makeKvRow(doc, entry.name, formatNumber(entry.value)));
      }
    }
    pane.appendChild(npcSec);

    const form = makeEl(doc, 'div', 'pcsc-faction-form');
    form.appendChild(factionKeyInput);
    form.appendChild(factionValInput);
    form.appendChild(factionApplyBtn);
    pane.appendChild(form);

    return pane;
  }

  function renderCustomizeTab(snap) {
    const pane = makeEl(doc, 'div', 'pcsc-pane pcsc-pane-customize');
    if (!pane.dataset) pane.dataset = {};
    pane.dataset.panel = 'customize';

    const cust = snap.customization ?? {};
    const edits = snap.edits ?? {};
    const appear = snap.appearance ?? {};
    const stats = snap.stats ?? {};

    const statusSec = makeEl(doc, 'div', 'pcsc-section');
    statusSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Customization Session'));
    statusSec.appendChild(makeKvRow(doc, 'Window Open', cust.open ? 'yes' : 'no'));
    statusSec.appendChild(makeKvRow(doc, 'Palette', cust.paletteName || '—'));
    statusSec.appendChild(makeKvRow(doc, 'Appearance Target', edits.appearanceTargetId || cust.targetId || '—'));
    statusSec.appendChild(makeKvRow(doc, 'Stats Target', edits.statsTargetId || stats.targetId || '—'));
    statusSec.appendChild(makeKvRow(doc, 'Scale Factor', formatNumber(appear.scaleFactor)));
    pane.appendChild(statusSec);

    const editForm = makeEl(doc, 'div', 'pcsc-appear-form');
    editForm.appendChild(appearKeyInput);
    editForm.appendChild(appearValInput);
    editForm.appendChild(appearApplyBtn);
    pane.appendChild(editForm);

    const diffSec = makeEl(doc, 'div', 'pcsc-section');
    diffSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Appearance Diff'));
    const diffs = Array.isArray(appear.diff) ? appear.diff : [];
    if (diffs.length === 0) {
      diffSec.appendChild(makeEl(doc, 'div', 'pcsc-empty', 'No uncommitted appearance changes.'));
    } else {
      for (const d of diffs) {
        const deltaStr = d.delta >= 0 ? `+${d.delta}` : String(d.delta);
        diffSec.appendChild(makeKvRow(doc, d.key, `${d.before} -> ${d.after} (${deltaStr})`, 'pcsc-appear-diff-row'));
      }
    }
    pane.appendChild(diffSec);

    const statsSec = makeEl(doc, 'div', 'pcsc-section');
    statsSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Stat Edit Diffs'));
    const statDiffs = Array.isArray(stats.diff) ? stats.diff : [];
    if (statDiffs.length === 0) {
      statsSec.appendChild(makeEl(doc, 'div', 'pcsc-empty', 'No stat diffs recorded.'));
    } else {
      for (const d of statDiffs) {
        const deltaStr = d.delta >= 0 ? `+${d.delta}` : String(d.delta);
        statsSec.appendChild(makeKvRow(doc, `Attr #${d.index}`, `${d.before} -> ${d.after} (${deltaStr})`));
      }
    }
    if (cust.lastCancel) {
      statsSec.appendChild(makeKvRow(
        doc,
        'Last Image Designer Cancel',
        `${cust.lastCancel.morphChanges?.length ?? 0} morphs, ${cust.lastCancel.indexChanges?.length ?? 0} indexes`,
      ));
    }
    pane.appendChild(statsSec);

    return pane;
  }

  function renderNameCheckTab(snap) {
    const pane = makeEl(doc, 'div', 'pcsc-pane pcsc-pane-namecheck');
    if (!pane.dataset) pane.dataset = {};
    pane.dataset.panel = 'namecheck';

    const nc = snap.nameCheck ?? {};

    const form = makeEl(doc, 'div', 'pcsc-name-form');
    form.appendChild(nameInput);
    form.appendChild(nameCheckBtn);
    pane.appendChild(form);

    const statusSec = makeEl(doc, 'div', 'pcsc-section');
    statusSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Name Verification Status'));
    statusSec.appendChild(makeKvRow(doc, 'Status', nc.status || 'idle', 'pcsc-name-status'));
    statusSec.appendChild(makeKvRow(doc, 'Name', nc.name || '—', 'pcsc-name-value'));
    statusSec.appendChild(makeKvRow(doc, 'Reason', nc.reason || '—', 'pcsc-name-reason'));
    statusSec.appendChild(makeKvRow(doc, 'Source ID', nc.sourceNetworkId || '0'));
    pane.appendChild(statusSec);

    const histSec = makeEl(doc, 'div', 'pcsc-section');
    histSec.appendChild(makeEl(doc, 'h3', 'pcsc-section-title', 'Recent Checks'));
    const hist = Array.isArray(nc.history) ? nc.history : [];
    if (hist.length === 0) {
      histSec.appendChild(makeEl(doc, 'div', 'pcsc-empty', 'No name checks yet.'));
    } else {
      for (const h of hist) {
        histSec.appendChild(makeKvRow(doc, h.name || '—', `${h.status} (${h.reason || '—'})`));
      }
    }
    pane.appendChild(histSec);

    return pane;
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : runtime.getSnapshot();
    lastSnapshot = snap;

    const idLabel = snap.playObject?.objectName || snap.characterId || '—';
    identityBadge.textContent = idLabel;
    lotsBadge.textContent = `Lots: ${formatNumber(snap.sheet?.lotsUsed)}/${formatNumber(snap.sheet?.maxLots)}`;

    for (const [id, btn] of tabButtons) {
      setAttr(btn, 'aria-selected', id === activeTab ? 'true' : 'false');
    }

    clearScopedListeners('dynamic');
    clearNode(body);

    let pane;
    if (activeTab === 'faction') pane = renderFactionTab(snap);
    else if (activeTab === 'customize') pane = renderCustomizeTab(snap);
    else if (activeTab === 'namecheck') pane = renderNameCheckTab(snap);
    else pane = renderSheetTab(snap);

    body.appendChild(pane);
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  update(lastSnapshot);
  container.appendChild(el);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      const entry = listeners[i];
      if (entry.node && typeof entry.node.removeEventListener === 'function') {
        entry.node.removeEventListener(entry.type, entry.fn);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    } else if (typeof container.removeChild === 'function') {
      try {
        container.removeChild(el);
      } catch {
        // Already detached.
      }
    }
  }

  return Object.freeze({ el, update, destroy });
}
