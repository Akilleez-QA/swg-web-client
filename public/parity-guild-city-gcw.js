// Pure-DOM Guild, City & GCW War Map panel renderer.
// Uses safe DOM element creation and textContent assignment only; zero external deps.

const PERMISSION_OPTIONS = Object.freeze([
  '',
  'MAIL',
  'SPONSOR',
  'TITLE',
  'ACCEPT',
  'KICK',
  'WAR',
  'NAMECHANGE',
  'DISBAND',
  'ALLEGIANCE',
  'RANK',
]);

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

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

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function setStyleWidth(node, percent) {
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 50;
  if (node.style) {
    node.style.width = `${clamped}%`;
  }
  return clamped;
}

function makeSection(doc, sectionKey, headingText) {
  const section = makeEl(doc, 'section', 'pgcg-section');
  setData(section, 'section', sectionKey);
  section.setAttribute('data-section', sectionKey);
  const heading = makeEl(doc, 'h3', 'pgcg-heading', headingText);
  const body = makeEl(doc, 'div', 'pgcg-body');
  section.appendChild(heading);
  section.appendChild(body);
  return { section, body };
}

function makeEmpty(doc, label) {
  return makeEl(doc, 'p', 'pgcg-empty', label);
}

function makeBalanceBar(doc, rebelPercent, imperialPercent, label) {
  const bar = makeEl(doc, 'div', 'pgcg-balance-bar');
  const rebEl = makeEl(doc, 'div', 'pgcg-bar-rebel');
  const impEl = makeEl(doc, 'div', 'pgcg-bar-imperial');
  const reb = setStyleWidth(rebEl, rebelPercent);
  const imp = setStyleWidth(impEl, imperialPercent);
  setData(bar, 'rebelPercent', String(reb));
  setData(bar, 'imperialPercent', String(imp));
  setData(rebEl, 'faction', 'rebel');
  setData(impEl, 'faction', 'imperial');
  if (label) bar.setAttribute('aria-label', String(label));
  bar.appendChild(rebEl);
  bar.appendChild(impEl);
  return bar;
}

export function mountGuildCityGcwPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const bindings = [];
  function bind(node, event, handler) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bindings.push({ node, event, handler });
    }
  }

  const root = makeEl(doc, 'div', 'parity-guild-city-gcw-panel');
  setData(root, 'parityFeature', 'guild-city-gcw');
  root.setAttribute('data-parity-feature', 'guild-city-gcw');

  // Header
  const header = makeEl(doc, 'header', 'pgcg-header');
  const titleEl = makeEl(doc, 'h2', 'pgcg-title', opts.title || 'Guild, City & GCW');
  const statusEl = makeEl(doc, 'span', 'pgcg-status', 'Initializing');
  const cityBadge = makeEl(doc, 'span', 'pgcg-city-badge', '');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  header.appendChild(cityBadge);
  root.appendChild(header);

  // Persistent filter bar
  const filterBar = makeEl(doc, 'div', 'pgcg-filters');
  setData(filterBar, 'section', 'filters');

  const searchInput = makeEl(doc, 'input', 'pgcg-filter-search');
  searchInput.setAttribute('type', 'text');
  searchInput.setAttribute('placeholder', 'Filter roster...');
  searchInput.setAttribute('aria-label', 'Filter guild roster');

  const onlineLabel = makeEl(doc, 'label', 'pgcg-filter-toggle');
  const onlineCheck = makeEl(doc, 'input', 'pgcg-filter-online');
  onlineCheck.setAttribute('type', 'checkbox');
  onlineLabel.appendChild(onlineCheck);
  onlineLabel.appendChild(makeEl(doc, 'span', '', 'Online only'));

  const contestedLabel = makeEl(doc, 'label', 'pgcg-filter-toggle');
  const contestedCheck = makeEl(doc, 'input', 'pgcg-filter-contested');
  contestedCheck.setAttribute('type', 'checkbox');
  contestedLabel.appendChild(contestedCheck);
  contestedLabel.appendChild(makeEl(doc, 'span', '', 'Contested only'));

  const minRankSelect = makeEl(doc, 'select', 'pgcg-filter-min-rank');
  minRankSelect.setAttribute('aria-label', 'Minimum rank');
  for (let r = 0; r <= 10; r += 1) {
    const opt = makeEl(doc, 'option', '', `Rank ${r}+`);
    opt.value = String(r);
    minRankSelect.appendChild(opt);
  }

  const permSelect = makeEl(doc, 'select', 'pgcg-filter-permission');
  permSelect.setAttribute('aria-label', 'Required permission');
  for (const name of PERMISSION_OPTIONS) {
    const opt = makeEl(doc, 'option', '', name || 'Any permission');
    opt.value = name;
    permSelect.appendChild(opt);
  }

  const planetInput = makeEl(doc, 'input', 'pgcg-filter-planet');
  planetInput.setAttribute('type', 'text');
  planetInput.setAttribute('placeholder', 'Planet...');
  planetInput.setAttribute('aria-label', 'Filter GCW planet');

  const clearBtn = makeEl(doc, 'button', 'pgcg-filter-clear', 'Clear');
  clearBtn.setAttribute('type', 'button');

  filterBar.appendChild(searchInput);
  filterBar.appendChild(onlineLabel);
  filterBar.appendChild(contestedLabel);
  filterBar.appendChild(minRankSelect);
  filterBar.appendChild(permSelect);
  filterBar.appendChild(planetInput);
  filterBar.appendChild(clearBtn);
  root.appendChild(filterBar);

  // Sections
  const rosterSec = makeSection(doc, 'guild-roster', 'Guild Roster');
  const ranksSec = makeSection(doc, 'guild-ranks', 'Ranks & Permissions');
  const sponsoredSec = makeSection(doc, 'guild-sponsored', 'Sponsored & Pending');
  const gcwBalanceSec = makeSection(doc, 'gcw-balance', 'GCW Faction Balance');
  const gcwRegionsSec = makeSection(doc, 'gcw-regions', 'Region Standings');
  const gcwGroupsSec = makeSection(doc, 'gcw-groups', 'Group Standings');

  root.appendChild(rosterSec.section);
  root.appendChild(ranksSec.section);
  root.appendChild(sponsoredSec.section);
  root.appendChild(gcwBalanceSec.section);
  root.appendChild(gcwRegionsSec.section);
  root.appendChild(gcwGroupsSec.section);

  function pushFilter(patch) {
    if (typeof runtime?.setFilter === 'function') {
      runtime.setFilter(patch);
    }
  }

  bind(searchInput, 'input', () => {
    pushFilter({ search: String(searchInput.value ?? '') });
  });
  bind(onlineCheck, 'change', () => {
    pushFilter({ onlineOnly: Boolean(onlineCheck.checked) });
  });
  bind(contestedCheck, 'change', () => {
    pushFilter({ contestedOnly: Boolean(contestedCheck.checked) });
  });
  bind(minRankSelect, 'change', () => {
    pushFilter({ minRank: Number(minRankSelect.value) || 0 });
  });
  bind(permSelect, 'change', () => {
    const val = String(permSelect.value ?? '');
    pushFilter({ requiredPermissions: val ? [val] : 0 });
  });
  bind(planetInput, 'input', () => {
    pushFilter({ planet: String(planetInput.value ?? '').trim() || null });
  });
  bind(clearBtn, 'click', () => {
    searchInput.value = '';
    onlineCheck.checked = false;
    contestedCheck.checked = false;
    minRankSelect.value = '0';
    permSelect.value = '';
    planetInput.value = '';
    pushFilter({
      search: '',
      onlineOnly: false,
      contestedOnly: false,
      minRank: 0,
      maxRank: 10,
      requiredPermissions: 0,
      planet: null,
    });
  });

  container.appendChild(root);

  let destroyed = false;
  let unsubscribe = null;
  let regionButtons = [];

  function releaseRegionBindings() {
    for (let i = 0; i < regionButtons.length; i += 1) {
      const { node, handler } = regionButtons[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener('click', handler);
      }
    }
    regionButtons = [];
  }

  function update(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;

    const guild = isRecord(snapshot.guild) ? snapshot.guild : {};
    const summary = isRecord(guild.summary) ? guild.summary : {};
    const gcw = isRecord(snapshot.gcw) ? snapshot.gcw : {};
    const gcwSum = isRecord(gcw.summary) ? gcw.summary : {};

    // Header
    const guildTitle = summary.guildName || 'Unaffiliated';
    const membersLabel = `${summary.memberCount ?? 0} members`;
    const gcwPlanet = gcw.planet || 'galaxy';
    statusEl.textContent = `${guildTitle} | ${membersLabel} | ${gcwPlanet}`;
    if (isRecord(guild.city) && guild.city.name) {
      cityBadge.textContent = `City: ${guild.city.name} (R${guild.city.rank}, ${guild.city.citizens} citizens)`;
    } else {
      cityBadge.textContent = '';
    }

    // 1. Guild Roster
    clearChildren(rosterSec.body);
    const abbrevs = Array.isArray(guild.abbrevs) ? guild.abbrevs : [];
    const roster = Array.isArray(guild.roster) ? guild.roster.filter(isRecord) : [];
    rosterSec.body.appendChild(
      makeEl(
        doc,
        'p',
        'pgcg-sub',
        `Showing ${roster.length} of ${summary.memberCount ?? roster.length} | Online: ${summary.onlineCount ?? 0} | Abbrevs: ${abbrevs.length}`,
      ),
    );
    if (abbrevs.length > 0) {
      const abbrevLine = makeEl(doc, 'p', 'pgcg-abbrevs', `Tags: ${abbrevs.join(', ')}`);
      rosterSec.body.appendChild(abbrevLine);
    }
    if (roster.length === 0) {
      rosterSec.body.appendChild(makeEmpty(doc, 'No guild members match current filters.'));
    } else {
      const ul = makeEl(doc, 'ul', 'pgcg-roster-list');
      for (let i = 0; i < roster.length; i += 1) {
        const m = roster[i];
        const li = makeEl(doc, 'li', 'pgcg-roster-item');
        setData(li, 'memberKey', m.key ?? '');
        setData(li, 'rank', String(m.rank ?? 0));
        setData(li, 'online', m.online ? 'true' : 'false');
        const permNames = Array.isArray(m.permissionNames) && m.permissionNames.length > 0
          ? m.permissionNames.join(', ')
          : 'NONE';
        const line = `${m.name}${m.title ? ` (${m.title})` : ''} | R${m.rank ?? 0} | Lv ${m.level ?? 1} | ${m.online ? 'online' : 'offline'} | [${permNames}]`;
        li.appendChild(makeEl(doc, 'span', 'pgcg-member-line', line));
        ul.appendChild(li);
      }
      rosterSec.body.appendChild(ul);
    }

    // 2. Ranks & Permissions breakdown
    clearChildren(ranksSec.body);
    const rankEntries = isRecord(summary.rankCounts)
      ? Object.entries(summary.rankCounts).sort((a, b) => Number(a[0]) - Number(b[0]))
      : [];
    const permCounts = new Map();
    for (let i = 0; i < roster.length; i += 1) {
      const names = Array.isArray(roster[i].permissionNames) ? roster[i].permissionNames : [];
      for (let j = 0; j < names.length; j += 1) {
        permCounts.set(names[j], (permCounts.get(names[j]) ?? 0) + 1);
      }
    }
    if (rankEntries.length === 0 && permCounts.size === 0) {
      ranksSec.body.appendChild(makeEmpty(doc, 'No rank or permission data.'));
    } else {
      if (rankEntries.length > 0) {
        const rList = makeEl(doc, 'ul', 'pgcg-rank-list');
        for (let i = 0; i < rankEntries.length; i += 1) {
          const [rank, count] = rankEntries[i];
          rList.appendChild(makeEl(doc, 'li', 'pgcg-rank-item', `Rank ${rank}: ${count}`));
        }
        ranksSec.body.appendChild(rList);
      }
      if (permCounts.size > 0) {
        const pList = makeEl(doc, 'ul', 'pgcg-perm-list');
        const sortedPerms = [...permCounts.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
        for (let i = 0; i < sortedPerms.length; i += 1) {
          const [perm, count] = sortedPerms[i];
          pList.appendChild(makeEl(doc, 'li', 'pgcg-perm-item', `${perm}: ${count}`));
        }
        ranksSec.body.appendChild(pList);
      }
    }

    // 3. Sponsored & Pending list
    clearChildren(sponsoredSec.body);
    const sponsored = Array.isArray(guild.sponsored) ? guild.sponsored.filter(isRecord) : [];
    sponsoredSec.body.appendChild(
      makeEl(doc, 'p', 'pgcg-sub', `Sponsored: ${summary.sponsoredCount ?? sponsored.length} | Pending: ${summary.pendingCount ?? 0}`),
    );
    if (sponsored.length === 0) {
      sponsoredSec.body.appendChild(makeEmpty(doc, 'No sponsored or pending candidates.'));
    } else {
      const sList = makeEl(doc, 'ul', 'pgcg-sponsored-list');
      for (let i = 0; i < sponsored.length; i += 1) {
        const sp = sponsored[i];
        const sponsorSuffix = sp.sponsorName ? ` by ${sp.sponsorName}` : '';
        const text = `${sp.name} [${sp.status}]${sponsorSuffix}${sp.title ? ` — ${sp.title}` : ''}`;
        const li = makeEl(doc, 'li', 'pgcg-sponsored-item', text);
        setData(li, 'status', sp.status ?? 'pending');
        sList.appendChild(li);
      }
      sponsoredSec.body.appendChild(sList);
    }

    // 4. GCW Faction Balance bars
    clearChildren(gcwBalanceSec.body);
    const rebPct = Number.isFinite(gcwSum.rebelPercent) ? gcwSum.rebelPercent : 50;
    const impPct = Number.isFinite(gcwSum.imperialPercent) ? gcwSum.imperialPercent : 50;
    const controller = gcwSum.controller || 'neutral';
    gcwBalanceSec.body.appendChild(
      makeEl(
        doc,
        'p',
        'pgcg-gcw-summary',
        `${gcwPlanet}: Rebel ${rebPct}% / Imperial ${impPct}% (${controller})`,
      ),
    );
    gcwBalanceSec.body.appendChild(
      makeBalanceBar(doc, rebPct, impPct, `${gcwPlanet} Rebel ${rebPct}% Imperial ${impPct}%`),
    );

    const gAvg = isRecord(gcw.galaxyAverage) ? gcw.galaxyAverage : null;
    if (gAvg && gAvg.regionCount > 0) {
      gcwBalanceSec.body.appendChild(
        makeEl(
          doc,
          'p',
          'pgcg-gcw-galaxy',
          `Galaxy avg (${gAvg.regionCount} regions, ${gAvg.contestedCount} contested): Rebel ${gAvg.rebelPercent}% / Imperial ${gAvg.imperialPercent}%`,
        ),
      );
      gcwBalanceSec.body.appendChild(
        makeBalanceBar(doc, gAvg.rebelPercent, gAvg.imperialPercent, `Galaxy Rebel ${gAvg.rebelPercent}% Imperial ${gAvg.imperialPercent}%`),
      );
    }

    if (isRecord(gcw.selectedRegion)) {
      const sel = gcw.selectedRegion;
      gcwBalanceSec.body.appendChild(
        makeEl(
          doc,
          'p',
          'pgcg-selected-region',
          `Selected: ${sel.planet}/${sel.name} — Rebel ${sel.rebelPercent}% / Imperial ${sel.imperialPercent}% (${sel.controller}${sel.contested ? ', contested' : ''})`,
        ),
      );
    }

    // 5. Region Standings
    releaseRegionBindings();
    clearChildren(gcwRegionsSec.body);
    const regions = Array.isArray(gcw.regions) ? gcw.regions.filter(isRecord) : [];
    if (regions.length === 0) {
      gcwRegionsSec.body.appendChild(makeEmpty(doc, 'No GCW regions.'));
    } else {
      const rUl = makeEl(doc, 'ul', 'pgcg-region-list');
      for (let i = 0; i < regions.length; i += 1) {
        const reg = regions[i];
        const li = makeEl(doc, 'li', reg.selected ? 'pgcg-region-item is-selected' : 'pgcg-region-item');
        setData(li, 'regionKey', reg.key);
        const btn = makeEl(doc, 'button', 'pgcg-region-btn');
        btn.setAttribute('type', 'button');
        setData(btn, 'regionKey', reg.key);
        const coords = Number.isFinite(reg.x) && Number.isFinite(reg.z)
          ? ` (${Math.round(reg.x)}, ${Math.round(reg.z)} r=${Math.round(reg.size ?? 0)})`
          : '';
        btn.textContent = `${reg.planet}/${reg.name}${coords} — R ${reg.rebelPercent}% / I ${reg.imperialPercent}% (${reg.controller}${reg.contested ? ', contested' : ''})`;
        const handler = () => {
          if (typeof runtime?.selectRegion === 'function') {
            runtime.selectRegion(reg.key);
          }
        };
        if (typeof btn.addEventListener === 'function') {
          btn.addEventListener('click', handler);
          regionButtons.push({ node: btn, handler });
        }
        li.appendChild(btn);
        li.appendChild(
          makeBalanceBar(doc, reg.rebelPercent, reg.imperialPercent, `${reg.name} balance`),
        );
        rUl.appendChild(li);
      }
      gcwRegionsSec.body.appendChild(rUl);
    }

    // 6. Group Standings
    clearChildren(gcwGroupsSec.body);
    const groups = Array.isArray(gcw.groups) ? gcw.groups.filter(isRecord) : [];
    if (groups.length === 0) {
      gcwGroupsSec.body.appendChild(makeEmpty(doc, 'No GCW group standings.'));
    } else {
      const gUl = makeEl(doc, 'ul', 'pgcg-group-list');
      for (let i = 0; i < groups.length; i += 1) {
        const grp = groups[i];
        const li = makeEl(doc, 'li', 'pgcg-group-item');
        setData(li, 'groupKey', grp.key);
        const safeScores = Array.isArray(grp.scores) ? grp.scores.filter(isRecord) : [];
        const scoreSuffix = safeScores.length > 0
          ? ` [${safeScores.map((s) => `${s.key}:${s.score}`).join(', ')}]`
          : '';
        li.appendChild(
          makeEl(
            doc,
            'span',
            'pgcg-group-line',
            `${grp.group} — R ${grp.rebelPercent}% / I ${grp.imperialPercent}% (${grp.controller})${scoreSuffix}`,
          ),
        );
        li.appendChild(
          makeBalanceBar(doc, grp.rebelPercent, grp.imperialPercent, `${grp.group} balance`),
        );
        gUl.appendChild(li);
      }
      gcwGroupsSec.body.appendChild(gUl);
    }
  }

  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }
  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    releaseRegionBindings();
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (let i = 0; i < bindings.length; i += 1) {
      const { node, event, handler } = bindings[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bindings.length = 0;
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
