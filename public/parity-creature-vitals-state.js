// Pure-DOM R33 Creature Vitals, Posture & Wave-6/7 State Sync panel.
// Zero external dependencies, zero Node-only APIs, zero HTML/eval sinks.
// All dynamic values are rendered strictly via textContent.

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function pct(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '0%';
  const clamped = Math.min(1, Math.max(0, ratio));
  return `${Math.round(clamped * 100)}%`;
}

function setBarWidth(el, ratio) {
  if (el && el.style && typeof el.style === 'object') {
    el.style.width = pct(ratio);
  }
  if (el && el.dataset) {
    el.dataset.percent = String(Math.round(Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0)) * 100));
  }
}

function makePill(doc, label, value, modifier) {
  const cls = modifier
    ? `parity-cvs-pill parity-cvs-pill-${modifier}`
    : 'parity-cvs-pill';
  const pill = makeEl(doc, 'span', cls, value === undefined ? label : `${label}: ${value}`);
  pill.dataset.pill = label;
  return pill;
}

function makeAttributeBar(doc, attr) {
  const row = makeEl(doc, 'div', 'parity-cvs-attr-row');
  row.dataset.attribute = attr.name;
  row.dataset.hamPool = attr.isHamPool ? 'true' : 'false';
  if (attr.incapacitated && attr.max > 0) {
    row.dataset.incapacitated = 'true';
  }

  const labelLine = makeEl(doc, 'div', 'parity-cvs-attr-label');
  const nameEl = makeEl(doc, 'span', 'parity-cvs-attr-name', attr.name);
  const numbersEl = makeEl(
    doc,
    'span',
    'parity-cvs-attr-values',
    `${attr.clampedCurrent}/${attr.effectiveMax} (max ${attr.max}, wounds ${attr.wounds}, enc ${attr.encumbrance})`,
  );
  labelLine.appendChild(nameEl);
  labelLine.appendChild(numbersEl);

  const track = makeEl(doc, 'div', 'parity-cvs-bar-track');
  const currentFill = makeEl(doc, 'div', 'parity-cvs-bar-current');
  currentFill.dataset.bar = 'current';
  setBarWidth(currentFill, attr.ratio);

  const encFill = makeEl(doc, 'div', 'parity-cvs-bar-encumbrance');
  encFill.dataset.bar = 'encumbrance';
  setBarWidth(encFill, attr.encumbranceRatio);

  const woundFill = makeEl(doc, 'div', 'parity-cvs-bar-wounds');
  woundFill.dataset.bar = 'wounds';
  setBarWidth(woundFill, attr.woundRatio);

  track.appendChild(currentFill);
  track.appendChild(encFill);
  track.appendChild(woundFill);

  row.appendChild(labelLine);
  row.appendChild(track);
  return row;
}

export function mountCreatureVitalsStatePanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCreatureVitalsStatePanel requires a valid container element and document');
  }

  let destroyed = false;
  const cleanups = [];

  function listen(node, eventName, handler) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(eventName, handler);
    cleanups.push(() => {
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(eventName, handler);
      }
    });
  }

  const root = makeEl(doc, 'section', 'parity-creature-vitals-state-panel');
  root.dataset.parityFeature = 'creature-vitals-state';

  // Header & summary counters
  const header = makeEl(doc, 'header', 'parity-cvs-header');
  const titleEl = makeEl(doc, 'h3', 'parity-cvs-title', opts?.title ?? 'Creature Vitals & State');
  const summaryEl = makeEl(doc, 'div', 'parity-cvs-summary');
  summaryEl.dataset.section = 'summary';
  header.appendChild(titleEl);
  header.appendChild(summaryEl);
  root.appendChild(header);

  // Dirty-sync status indicators (CM_objectMenuDirty 555 / CM_attributesDirty 556)
  const dirtySection = makeEl(doc, 'div', 'parity-cvs-dirty');
  dirtySection.dataset.section = 'dirty';
  const menuDirtyEl = makeEl(doc, 'span', 'parity-cvs-dirty-badge', 'menu: clean (0)');
  menuDirtyEl.dataset.dirtyFlag = 'objectMenu';
  const attrDirtyEl = makeEl(doc, 'span', 'parity-cvs-dirty-badge', 'attributes: clean (0)');
  attrDirtyEl.dataset.dirtyFlag = 'attributes';
  dirtySection.appendChild(menuDirtyEl);
  dirtySection.appendChild(attrDirtyEl);
  root.appendChild(dirtySection);

  // Filter controls
  const filterSection = makeEl(doc, 'div', 'parity-cvs-filters');
  filterSection.dataset.section = 'filters';
  const queryInput = makeEl(doc, 'input', 'parity-cvs-filter-query');
  queryInput.type = 'text';
  queryInput.dataset.field = 'query';
  queryInput.value = '';
  const dirtyToggleBtn = makeEl(doc, 'button', 'parity-cvs-filter-dirty', 'Dirty Only: Off');
  dirtyToggleBtn.type = 'button';
  dirtyToggleBtn.dataset.action = 'toggle-dirty-filter';
  const combatToggleBtn = makeEl(doc, 'button', 'parity-cvs-filter-combat', 'Combat Only: Off');
  combatToggleBtn.type = 'button';
  combatToggleBtn.dataset.action = 'toggle-combat-filter';
  filterSection.appendChild(queryInput);
  filterSection.appendChild(dirtyToggleBtn);
  filterSection.appendChild(combatToggleBtn);
  root.appendChild(filterSection);

  let currentFilter = { dirtyOnly: false, combatOnly: false };

  listen(queryInput, 'input', () => {
    if (destroyed || typeof runtime?.setFilter !== 'function') return;
    runtime.setFilter({ query: queryInput.value ?? '' });
  });
  listen(dirtyToggleBtn, 'click', () => {
    if (destroyed || typeof runtime?.setFilter !== 'function') return;
    runtime.setFilter({ dirtyOnly: !currentFilter.dirtyOnly });
  });
  listen(combatToggleBtn, 'click', () => {
    if (destroyed || typeof runtime?.setFilter !== 'function') return;
    runtime.setFilter({ combatOnly: !currentFilter.combatOnly });
  });

  // Creature selector list
  const selectorSection = makeEl(doc, 'div', 'parity-cvs-selector');
  selectorSection.dataset.section = 'selector';
  selectorSection.appendChild(makeEl(doc, 'h4', 'parity-cvs-subtitle', 'Creatures'));
  const creatureListEl = makeEl(doc, 'ul', 'parity-cvs-creature-list');
  selectorSection.appendChild(creatureListEl);
  root.appendChild(selectorSection);

  // Selected creature vitals detail section
  const vitalsSection = makeEl(doc, 'div', 'parity-cvs-vitals');
  vitalsSection.dataset.section = 'vitals';
  const selectedHeaderEl = makeEl(doc, 'div', 'parity-cvs-selected-header');
  const barsEl = makeEl(doc, 'div', 'parity-cvs-bars');
  barsEl.dataset.section = 'ham-bars';
  const shockEl = makeEl(doc, 'div', 'parity-cvs-shock');
  const pillsEl = makeEl(doc, 'div', 'parity-cvs-pills');
  pillsEl.dataset.section = 'pills';
  const mentalEl = makeEl(doc, 'div', 'parity-cvs-mental');
  mentalEl.dataset.section = 'mental-states';
  vitalsSection.appendChild(selectedHeaderEl);
  vitalsSection.appendChild(barsEl);
  vitalsSection.appendChild(shockEl);
  vitalsSection.appendChild(pillsEl);
  vitalsSection.appendChild(mentalEl);
  root.appendChild(vitalsSection);

  // Spawn queue list
  const queueSection = makeEl(doc, 'div', 'parity-cvs-spawn-queue');
  queueSection.dataset.section = 'spawn-queue';
  queueSection.appendChild(makeEl(doc, 'h4', 'parity-cvs-subtitle', 'Spawn Queue'));
  const queueListEl = makeEl(doc, 'ul', 'parity-cvs-queue-list');
  queueSection.appendChild(queueListEl);
  root.appendChild(queueSection);

  container.appendChild(root);

  let selectorCleanups = [];
  function clearSelectorListeners() {
    for (const fn of selectorCleanups) fn();
    selectorCleanups = [];
  }

  function renderSelector(snapshot) {
    clearSelectorListeners();
    clearNode(creatureListEl);
    const list = Array.isArray(snapshot.filteredCreatures)
      ? snapshot.filteredCreatures
      : (Array.isArray(snapshot.creatures) ? snapshot.creatures : []);

    if (list.length === 0) {
      creatureListEl.appendChild(makeEl(doc, 'li', 'parity-cvs-empty', 'No matching creatures'));
      return;
    }

    for (const c of list) {
      const li = makeEl(doc, 'li', 'parity-cvs-creature-item');
      const isSelected = c.objectId === snapshot.selectedCreatureId;
      const btn = makeEl(
        doc,
        'button',
        isSelected ? 'parity-cvs-creature-btn is-selected' : 'parity-cvs-creature-btn',
        `${c.name} [${c.objectId}] ${c.posture?.name ?? 'unknown'}${c.dirty?.any ? ' *dirty' : ''}`,
      );
      btn.type = 'button';
      btn.dataset.action = 'select-creature';
      btn.dataset.creatureId = String(c.objectId);
      if (isSelected) btn.dataset.selected = 'true';

      const onClick = () => {
        if (destroyed || typeof runtime?.selectCreature !== 'function') return;
        runtime.selectCreature(c.objectId);
      };
      if (typeof btn.addEventListener === 'function') {
        btn.addEventListener('click', onClick);
        selectorCleanups.push(() => {
          if (typeof btn.removeEventListener === 'function') {
            btn.removeEventListener('click', onClick);
          }
        });
      }
      li.appendChild(btn);
      creatureListEl.appendChild(li);
    }
  }

  function renderSelectedVitals(selected) {
    clearNode(selectedHeaderEl);
    clearNode(barsEl);
    clearNode(pillsEl);
    clearNode(mentalEl);

    if (!selected) {
      selectedHeaderEl.textContent = 'No creature selected';
      shockEl.textContent = '';
      menuDirtyEl.textContent = 'menu: clean (0)';
      menuDirtyEl.dataset.dirty = 'false';
      attrDirtyEl.textContent = 'attributes: clean (0)';
      attrDirtyEl.dataset.dirty = 'false';
      return;
    }

    const headerTitle = makeEl(
      doc,
      'h4',
      'parity-cvs-selected-name',
      `${selected.name} (${selected.objectId})`,
    );
    const meta = makeEl(
      doc,
      'div',
      'parity-cvs-selected-meta',
      `Lv ${selected.level} | con ${selected.con?.tier ?? 'unknown'} | owner ${selected.ownerId ?? 'none'} | maxHP ${selected.maxHitPoints ?? 0}`,
    );
    selectedHeaderEl.appendChild(headerTitle);
    selectedHeaderEl.appendChild(meta);

    // Dirty indicators for selected creature
    const d = selected.dirty ?? {};
    menuDirtyEl.textContent = `menu: ${d.objectMenu ? 'DIRTY' : 'clean'} (${d.objectMenuCount ?? 0})`;
    menuDirtyEl.dataset.dirty = d.objectMenu ? 'true' : 'false';
    attrDirtyEl.textContent = `attributes: ${d.attributes ? 'DIRTY' : 'clean'} (${d.attributesCount ?? 0})`;
    attrDirtyEl.dataset.dirty = d.attributes ? 'true' : 'false';

    // HAM + secondary attribute bars
    const attrs = Array.isArray(selected.attributes) ? selected.attributes : [];
    for (const attr of attrs) {
      barsEl.appendChild(makeAttributeBar(doc, attr));
    }

    shockEl.textContent = `Shock wounds: ${selected.shockWounds ?? 0}${selected.dead ? ' | DEAD' : (selected.incapacitated ? ' | INCAPACITATED' : '')}`;

    // Posture / locomotion / mood / combat / state pills
    pillsEl.appendChild(makePill(doc, 'posture', selected.posture?.name ?? 'unknown', 'posture'));
    pillsEl.appendChild(makePill(doc, 'locomotion', selected.locomotion?.name ?? 'unknown', 'locomotion'));
    pillsEl.appendChild(makePill(doc, 'mood', String(selected.mood?.id ?? 0), 'mood'));
    if (selected.mood?.animationMood) {
      pillsEl.appendChild(makePill(doc, 'animMood', selected.mood.animationMood, 'mood'));
    }
    if (selected.mood?.animatingSkillData) {
      pillsEl.appendChild(makePill(doc, 'skillAnim', selected.mood.animatingSkillData, 'mood'));
    }
    pillsEl.appendChild(makePill(doc, 'cover', String(selected.combat?.cover ?? 0), 'combat'));
    pillsEl.appendChild(makePill(doc, 'attitude', selected.combat?.attitudeName ?? 'none', 'combat'));
    if (selected.combat?.autoAttack) {
      pillsEl.appendChild(makePill(doc, 'autoAttack', 'on', 'active'));
    }
    if (selected.combat?.invulnerable) {
      pillsEl.appendChild(makePill(doc, 'invulnerable', 'true', 'invuln'));
    }
    if (selected.pvp) {
      pillsEl.appendChild(makePill(doc, 'faction', selected.pvp.factionName ?? 'neutral', selected.pvp.alignedFaction ? 'aligned' : 'neutral'));
      if (selected.pvp.overt) pillsEl.appendChild(makePill(doc, 'pvp', 'overt', 'pvp'));
      if (selected.pvp.attackable) pillsEl.appendChild(makePill(doc, 'pvp', 'attackable', 'pvp'));
      if (selected.pvp.tef) pillsEl.appendChild(makePill(doc, 'pvp', 'tef', 'pvp'));
    }

    const stateNames = Array.isArray(selected.states?.names) ? selected.states.names : [];
    for (const sName of stateNames) {
      pillsEl.appendChild(makePill(doc, 'state', sName, 'state'));
    }

    // Mental states summary
    const mStates = Array.isArray(selected.mentalStates) ? selected.mentalStates : [];
    const mSummary = mStates
      .map((m) => `${m.name} ${m.value.toFixed(2)}/${m.max.toFixed(2)} (decay ${m.decay.toFixed(2)})`)
      .join(' | ');
    const towardCount = Array.isArray(selected.mentalToward) ? selected.mentalToward.length : 0;
    mentalEl.textContent = `Mental: ${mSummary || 'none'} | toward targets: ${towardCount}`;
  }

  function renderSpawnQueue(queue) {
    clearNode(queueListEl);
    const list = Array.isArray(queue) ? queue : [];
    if (list.length === 0) {
      queueListEl.appendChild(makeEl(doc, 'li', 'parity-cvs-empty', 'Spawn queue empty'));
      return;
    }
    for (const entry of list) {
      queueListEl.appendChild(
        makeEl(doc, 'li', 'parity-cvs-queue-item', `player ${entry.playerId} @ ${entry.spawnTime}`),
      );
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;

    const counts = snapshot.counts ?? {};
    const ds = snapshot.dirtySummary ?? {};
    summaryEl.textContent = `creatures ${counts.totalCreatures ?? 0} (shown ${counts.filteredCreatures ?? 0}) | dirty ${counts.dirty ?? 0} (menu:${ds.objectMenuDirtyCount ?? 0} attr:${ds.attributesDirtyCount ?? 0}) | spawnQueue ${counts.spawnQueue ?? 0}`;

    const f = snapshot.filter ?? {};
    currentFilter = {
      dirtyOnly: Boolean(f.dirtyOnly),
      combatOnly: Boolean(f.combatOnly),
    };
    dirtyToggleBtn.textContent = `Dirty Only: ${currentFilter.dirtyOnly ? 'On' : 'Off'}`;
    combatToggleBtn.textContent = `Combat Only: ${currentFilter.combatOnly ? 'On' : 'Off'}`;

    renderSelector(snapshot);
    renderSelectedVitals(snapshot.selected ?? null);
    renderSpawnQueue(snapshot.spawnQueue);
  }

  let unsubscribe = null;
  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearSelectorListeners();
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (const fn of cleanups) fn();
    cleanups.length = 0;
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
