// Pure-DOM Treasure Maps, Decryption & Guardian Chest panel.
// Zero external dependencies, zero Node-only APIs, textContent-only safe DOM.

const TABS = Object.freeze([
  Object.freeze({ id: 'maps', label: 'Treasure Maps' }),
  Object.freeze({ id: 'radar', label: 'Radar & Dig Site' }),
  Object.freeze({ id: 'guardians', label: 'Guardians & Loot' }),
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

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatNum(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '0.0';
}

export function mountTreasureMapDiggingPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountTreasureMapDiggingPanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountTreasureMapDiggingPanel requires a valid DOM document');
  }

  const persistentBindings = [];
  const dynamicBindings = [];
  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'maps';
  let lastSnapshot = null;

  function bind(node, event, handler, bucket = persistentBindings) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearBindings(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { node, event, handler } = bucket[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  const root = makeEl(doc, 'section', 'parity-treasure-map-panel');
  setData(root, 'parityFeature', 'treasure-map-digging');
  root.setAttribute?.('data-parity-feature', 'treasure-map-digging');
  root.setAttribute?.('aria-label', 'Treasure Maps, Decryption and Guardian Chests');

  // --- Header ---
  const header = makeEl(doc, 'header', 'ptm-header');
  const titleEl = makeEl(doc, 'h2', 'ptm-title', options.title ?? 'Treasure Maps');
  const badgesRow = makeEl(doc, 'div', 'ptm-badges');

  const countBadge = makeEl(doc, 'span', 'ptm-badge ptm-count-badge', '0 maps');
  setData(countBadge, 'role', 'map-count-badge');

  const stateBadge = makeEl(doc, 'span', 'ptm-badge ptm-state-badge', 'State: none');
  setData(stateBadge, 'role', 'selected-state-badge');

  const creditsBadge = makeEl(doc, 'span', 'ptm-badge ptm-credits-badge', '0 cr');
  setData(creditsBadge, 'role', 'credits-badge');

  badgesRow.appendChild(countBadge);
  badgesRow.appendChild(stateBadge);
  badgesRow.appendChild(creditsBadge);
  header.appendChild(titleEl);
  header.appendChild(badgesRow);
  root.appendChild(header);

  // --- Tabs ---
  const tabList = makeEl(doc, 'div', 'ptm-tablist');
  tabList.setAttribute?.('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'ptm-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    btn.setAttribute?.('role', 'tab');
    btn.setAttribute?.('data-tab', tab.id);
    tabButtons.set(tab.id, btn);
    tabList.appendChild(btn);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      applyTabVisibility();
    });
  }
  root.appendChild(tabList);

  // --- Tab 1: Treasure Maps ---
  const mapsPanel = makeEl(doc, 'div', 'ptm-panel ptm-panel-maps');
  setData(mapsPanel, 'panel', 'maps');
  mapsPanel.setAttribute?.('role', 'tabpanel');
  const mapsList = makeEl(doc, 'div', 'ptm-maps-list');
  setData(mapsList, 'role', 'maps-list');
  mapsPanel.appendChild(mapsList);
  tabPanels.set('maps', mapsPanel);
  root.appendChild(mapsPanel);

  // --- Tab 2: Radar & Dig Site ---
  const radarPanel = makeEl(doc, 'div', 'ptm-panel ptm-panel-radar');
  setData(radarPanel, 'panel', 'radar');
  radarPanel.setAttribute?.('role', 'tabpanel');

  const radarSummary = makeEl(doc, 'div', 'ptm-radar-summary');
  setData(radarSummary, 'role', 'radar-summary');
  const waypLine = makeEl(doc, 'div', 'ptm-wayp-line', 'WAYP: none');
  setData(waypLine, 'role', 'wayp-line');
  const playerLine = makeEl(doc, 'div', 'ptm-player-line', 'Player: tatooine (0.0, 0.0, 0.0)');
  setData(playerLine, 'role', 'player-line');
  const bearingLine = makeEl(doc, 'div', 'ptm-bearing-line', 'Bearing: --');
  setData(bearingLine, 'role', 'bearing-line');
  const distanceLine = makeEl(doc, 'div', 'ptm-distance-line', 'Distance: --');
  setData(distanceLine, 'role', 'distance-line');

  const digBtn = makeEl(doc, 'button', 'ptm-btn ptm-dig-btn', 'Dig');
  digBtn.type = 'button';
  setData(digBtn, 'action', 'dig-chest');
  digBtn.disabled = true;
  bind(digBtn, 'click', () => {
    if (destroyed) return;
    const selectedId = lastSnapshot?.selectedMapId;
    if (selectedId && typeof runtime?.digChest === 'function') {
      runtime.digChest(selectedId);
    }
  });

  radarSummary.appendChild(waypLine);
  radarSummary.appendChild(playerLine);
  radarSummary.appendChild(bearingLine);
  radarSummary.appendChild(distanceLine);
  radarPanel.appendChild(radarSummary);
  radarPanel.appendChild(digBtn);
  tabPanels.set('radar', radarPanel);
  root.appendChild(radarPanel);

  // --- Tab 3: Guardians & Loot ---
  const guardiansPanel = makeEl(doc, 'div', 'ptm-panel ptm-panel-guardians');
  setData(guardiansPanel, 'panel', 'guardians');
  guardiansPanel.setAttribute?.('role', 'tabpanel');

  const waveLine = makeEl(doc, 'div', 'ptm-wave-line', 'Wave: 0/0');
  setData(waveLine, 'role', 'wave-line');
  const guardiansList = makeEl(doc, 'div', 'ptm-guardians-list');
  setData(guardiansList, 'role', 'guardians-list');
  const lootHeader = makeEl(doc, 'div', 'ptm-loot-header', 'Chest Loot: 0 items / 0 cr');
  setData(lootHeader, 'role', 'loot-header');
  const lootList = makeEl(doc, 'div', 'ptm-loot-list');
  setData(lootList, 'role', 'loot-list');

  const lootBtn = makeEl(doc, 'button', 'ptm-btn ptm-loot-btn', 'Loot');
  lootBtn.type = 'button';
  setData(lootBtn, 'action', 'loot-chest');
  lootBtn.disabled = true;
  bind(lootBtn, 'click', () => {
    if (destroyed) return;
    const selectedId = lastSnapshot?.selectedMapId;
    if (selectedId && typeof runtime?.lootChest === 'function') {
      runtime.lootChest(selectedId);
    }
  });

  guardiansPanel.appendChild(waveLine);
  guardiansPanel.appendChild(guardiansList);
  guardiansPanel.appendChild(lootHeader);
  guardiansPanel.appendChild(lootList);
  guardiansPanel.appendChild(lootBtn);
  tabPanels.set('guardians', guardiansPanel);
  root.appendChild(guardiansPanel);

  function applyTabVisibility() {
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      const isActive = tab.id === activeTab;
      if (btn) {
        btn.setAttribute?.('aria-selected', isActive ? 'true' : 'false');
        setData(btn, 'active', isActive ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !isActive;
      }
    }
  }

  function renderMaps(maps, selectedId) {
    clearChildren(mapsList);
    const list = (Array.isArray(maps) ? maps : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    if (list.length === 0) {
      mapsList.appendChild(makeEl(doc, 'div', 'ptm-empty', 'No treasure maps loaded.'));
      return;
    }

    for (let i = 0; i < list.length; i += 1) {
      const m = list[i];
      const row = makeEl(doc, 'div', 'ptm-map-row');
      setData(row, 'role', 'map-row');
      setData(row, 'mapId', m.id);
      setData(row, 'selected', m.id === selectedId ? 'true' : 'false');

      const title = makeEl(doc, 'span', 'ptm-map-title', m.title);
      setData(title, 'role', 'map-title');
      const meta = makeEl(
        doc,
        'span',
        'ptm-map-meta',
        `${m.tier} | ${m.planetName} | ${m.state}`,
      );
      setData(meta, 'role', 'map-meta');

      const actions = makeEl(doc, 'div', 'ptm-map-actions');
      const selectBtn = makeEl(doc, 'button', 'ptm-btn ptm-select-btn', 'Select');
      selectBtn.type = 'button';
      setData(selectBtn, 'action', 'select-map');
      setData(selectBtn, 'mapId', m.id);
      bind(
        selectBtn,
        'click',
        () => {
          if (destroyed) return;
          if (typeof runtime?.selectMap === 'function') runtime.selectMap(m.id);
        },
        dynamicBindings,
      );

      const decryptBtn = makeEl(doc, 'button', 'ptm-btn ptm-decrypt-btn', 'Decrypt');
      decryptBtn.type = 'button';
      setData(decryptBtn, 'action', 'decrypt-map');
      setData(decryptBtn, 'mapId', m.id);
      decryptBtn.disabled = m.state !== 'encrypted' || Boolean(m.decrypt?.inProgress);
      bind(
        decryptBtn,
        'click',
        () => {
          if (destroyed) return;
          if (typeof runtime?.decryptMap === 'function') runtime.decryptMap(m.id);
        },
        dynamicBindings,
      );

      actions.appendChild(selectBtn);
      actions.appendChild(decryptBtn);
      row.appendChild(title);
      row.appendChild(meta);
      row.appendChild(actions);
      mapsList.appendChild(row);
    }
  }

  function renderRadar(snapshot) {
    const selected = snapshot.selectedMap && typeof snapshot.selectedMap === 'object' && !Array.isArray(snapshot.selectedMap)
      ? snapshot.selectedMap
      : null;
    const player = snapshot.player && typeof snapshot.player === 'object' && !Array.isArray(snapshot.player)
      ? snapshot.player
      : null;
    if (player) {
      playerLine.textContent = `Player: ${player.planetName} (${formatNum(player.x)}, ${formatNum(player.y)}, ${formatNum(player.z)})`;
    } else {
      playerLine.textContent = 'Player: unknown';
    }

    if (!selected) {
      waypLine.textContent = 'WAYP: none';
      bearingLine.textContent = 'Bearing: --';
      distanceLine.textContent = 'Distance: --';
      digBtn.disabled = true;
      return;
    }

    const wp = selected.waypoint && typeof selected.waypoint === 'object' ? selected.waypoint : null;
    const coords = selected.coords && typeof selected.coords === 'object' ? selected.coords : {};
    waypLine.textContent = `WAYP [${wp?.wireTag ?? 'PYAW'}]: ${selected.title} @ ${selected.planetName} (${formatNum(coords.x)}, ${formatNum(coords.y)}, ${formatNum(coords.z)}) [${wp?.waypointActive ? 'active' : 'inactive'} / ${wp?.waypointColor ?? 'blue'}]`;

    const r = selected.radar && typeof selected.radar === 'object' && !Array.isArray(selected.radar)
      ? selected.radar
      : null;
    if (r) {
      bearingLine.textContent = `Bearing: ${formatNum(r.bearingDeg)} deg (${r.cardinal})`;
      distanceLine.textContent = `Distance: ${formatNum(r.distance2D)}m (3D: ${formatNum(r.distance3D)}m) | ${r.inRange ? 'IN RANGE' : r.samePlanet ? 'OUT OF RANGE' : 'WRONG PLANET'}`;
    } else {
      bearingLine.textContent = 'Bearing: --';
      distanceLine.textContent = 'Distance: --';
    }

    digBtn.disabled = !(selected.state === 'searching' && r?.inRange);
  }

  function renderGuardiansAndLoot(snapshot) {
    const selected = snapshot.selectedMap && typeof snapshot.selectedMap === 'object' && !Array.isArray(snapshot.selectedMap)
      ? snapshot.selectedMap
      : null;
    clearChildren(guardiansList);
    clearChildren(lootList);

    if (!selected) {
      waveLine.textContent = 'Wave: 0/0';
      lootHeader.textContent = 'Chest Loot: 0 items / 0 cr';
      lootBtn.disabled = true;
      return;
    }

    waveLine.textContent = `Wave: ${selected.currentWave}/${selected.totalWaves} (${selected.livingGuardians} active)`;
    const guardians = (Array.isArray(selected.guardians) ? selected.guardians : []).filter(
      (g) => g && typeof g === 'object' && !Array.isArray(g),
    );
    if (guardians.length === 0) {
      guardiansList.appendChild(makeEl(doc, 'div', 'ptm-empty', 'No guardians spawned.'));
    } else {
      for (let i = 0; i < guardians.length; i += 1) {
        const g = guardians[i];
        const row = makeEl(doc, 'div', 'ptm-guardian-row');
        setData(row, 'role', 'guardian-row');
        setData(row, 'guardianId', g.id);

        const label = makeEl(
          doc,
          'span',
          'ptm-guardian-label',
          `[W${g.wave}] ${g.name} (Lv ${g.level}) HP ${g.hp}/${g.maxHp} ${g.defeated ? 'DEFEATED' : 'ALIVE'}`,
        );
        setData(label, 'role', 'guardian-label');

        const defeatBtn = makeEl(doc, 'button', 'ptm-btn ptm-defeat-btn', 'Defeat');
        defeatBtn.type = 'button';
        setData(defeatBtn, 'action', 'defeat-guardian');
        setData(defeatBtn, 'guardianId', g.id);
        defeatBtn.disabled = g.defeated || selected.state !== 'guarded';
        bind(
          defeatBtn,
          'click',
          () => {
            if (destroyed) return;
            if (typeof runtime?.recordGuardianDefeated === 'function') {
              runtime.recordGuardianDefeated(selected.id, g.id);
            }
          },
          dynamicBindings,
        );

        row.appendChild(label);
        row.appendChild(defeatBtn);
        guardiansList.appendChild(row);
      }
    }

    const items = (Array.isArray(selected.loot) ? selected.loot : []).filter(
      (it) => it && typeof it === 'object' && !Array.isArray(it),
    );
    lootHeader.textContent = `Chest Loot: ${items.length} items / ${selected.credits ?? 0} cr`;
    if (items.length === 0) {
      lootList.appendChild(makeEl(doc, 'div', 'ptm-empty', 'No loot listed.'));
    } else {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const row = makeEl(
          doc,
          'div',
          'ptm-loot-row',
          `${item.name} x${item.qty} (${item.rarity}) [${item.claimed ? 'CLAIMED' : 'SEALED'}]`,
        );
        setData(row, 'role', 'loot-row');
        lootList.appendChild(row);
      }
    }

    lootBtn.disabled = selected.state !== 'unlocked';
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    lastSnapshot = snapshot;
    clearBindings(dynamicBindings);

    const maps = (Array.isArray(snapshot.maps) ? snapshot.maps : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    countBadge.textContent = `${maps.length} ${maps.length === 1 ? 'map' : 'maps'}`;
    stateBadge.textContent = `State: ${snapshot.selectedMap?.state ?? 'none'}`;
    creditsBadge.textContent = `${snapshot.stats?.totalCreditsEarned ?? 0} cr`;

    renderMaps(maps, snapshot.selectedMapId ?? null);
    renderRadar(snapshot);
    renderGuardiansAndLoot(snapshot);
    applyTabVisibility();
  }

  container.appendChild(root);
  applyTabVisibility();

  const unsubscribe =
    typeof runtime?.subscribe === 'function'
      ? runtime.subscribe((snap) => update(snap))
      : null;

  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearBindings(dynamicBindings);
    clearBindings(persistentBindings);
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
