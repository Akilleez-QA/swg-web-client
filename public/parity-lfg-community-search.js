// Pure-DOM LFG, Community Friends/Ignore & Search panel renderer.
// Uses only safe DOM node creation and textContent assignment.
// Zero external imports, zero unsafe HTML/script sinks.

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function makeCheckbox(doc, field, labelText, checked) {
  const label = makeEl(doc, 'label', 'plcs-checkbox-label');
  const input = makeEl(doc, 'input', 'plcs-checkbox');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  setAttr(input, 'type', 'checkbox');
  setData(input, 'field', field);
  label.appendChild(input);
  label.appendChild(makeEl(doc, 'span', 'plcs-checkbox-text', labelText));
  return { label, input };
}

const ROLE_OPTIONS = [
  'any',
  'tank',
  'damage',
  'healer',
  'support',
  'entertainer',
  'crafter',
  'spy',
  'leader',
];

const TAB_DEFS = [
  { id: 'friends', label: 'Friends' },
  { id: 'ignore', label: 'Ignore' },
  { id: 'lfg', label: 'LFG & Search' },
  { id: 'history', label: 'History' },
];

function fillRoleSelect(doc, selectEl, selectedRole) {
  clearChildren(selectEl);
  for (let i = 0; i < ROLE_OPTIONS.length; i += 1) {
    const role = ROLE_OPTIONS[i];
    const opt = makeEl(doc, 'option', '', role);
    opt.value = role;
    setAttr(opt, 'value', role);
    if (role === selectedRole) opt.selected = true;
    selectEl.appendChild(opt);
  }
  selectEl.value = selectedRole || 'any';
}

export function mountLfgCommunitySearchPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const rootBindings = [];
  const listBindings = [];

  function bind(node, event, handler, bucket = rootBindings) {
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

  let activeTab = TAB_DEFS.some((t) => t.id === opts.initialTab) ? opts.initialTab : 'friends';
  let destroyed = false;

  const root = makeEl(doc, 'section', 'parity-lfg-community-search-panel');
  setData(root, 'parityFeature', 'lfg-community-search');
  setAttr(root, 'data-parity-feature', 'lfg-community-search');

  // Header
  const header = makeEl(doc, 'header', 'plcs-header');
  const titleEl = makeEl(doc, 'h2', 'plcs-title', opts.title || 'Community & LFG');
  const countsEl = makeEl(doc, 'span', 'plcs-counts', '0 online');
  setData(countsEl, 'role', 'counts');
  header.appendChild(titleEl);
  header.appendChild(countsEl);
  root.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'div', 'plcs-tab-bar');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = makeEl(doc, 'button', 'plcs-tab', def.label);
    btn.type = 'button';
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', def.id === activeTab ? 'true' : 'false');
    setData(btn, 'tab', def.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      syncTabVisibility();
    });
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // Status banner
  const statusEl = makeEl(doc, 'div', 'plcs-status', '');
  setData(statusEl, 'role', 'status');
  root.appendChild(statusEl);

  function setStatus(text, isError = false) {
    statusEl.textContent = text ? String(text) : '';
    statusEl.className = isError ? 'plcs-status plcs-status-error' : 'plcs-status';
    setData(statusEl, 'kind', isError ? 'error' : 'info');
  }

  // --- Friends tab panel ---
  const friendsPane = makeEl(doc, 'div', 'plcs-pane');
  setData(friendsPane, 'pane', 'friends');

  const friendForm = makeEl(doc, 'form', 'plcs-form');
  setData(friendForm, 'role', 'add-friend-form');
  const friendNameInput = makeEl(doc, 'input', 'plcs-input');
  friendNameInput.type = 'text';
  friendNameInput.value = '';
  setAttr(friendNameInput, 'type', 'text');
  setAttr(friendNameInput, 'placeholder', 'Player name');
  setData(friendNameInput, 'field', 'friend-name');
  const friendNoteInput = makeEl(doc, 'input', 'plcs-input');
  friendNoteInput.type = 'text';
  friendNoteInput.value = '';
  setAttr(friendNoteInput, 'type', 'text');
  setAttr(friendNoteInput, 'placeholder', 'Note (optional)');
  setData(friendNoteInput, 'field', 'friend-note');
  const friendSubmitBtn = makeEl(doc, 'button', 'plcs-btn', 'Add Friend');
  friendSubmitBtn.type = 'submit';
  setAttr(friendSubmitBtn, 'type', 'submit');
  setData(friendSubmitBtn, 'action', 'add-friend');
  friendForm.appendChild(friendNameInput);
  friendForm.appendChild(friendNoteInput);
  friendForm.appendChild(friendSubmitBtn);
  friendsPane.appendChild(friendForm);

  const friendsList = makeEl(doc, 'ul', 'plcs-list');
  setData(friendsList, 'role', 'friends-list');
  friendsPane.appendChild(friendsList);

  bind(friendForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (destroyed || typeof runtime?.addFriend !== 'function') return;
    const res = runtime.addFriend(friendNameInput.value, friendNoteInput.value);
    if (res && res.ok === false) {
      setStatus(res.error || 'Unable to add friend.', true);
      return;
    }
    friendNameInput.value = '';
    friendNoteInput.value = '';
    setStatus(`Added friend ${res?.friend?.name ?? ''}.`.trim(), false);
  });

  // --- Ignore tab panel ---
  const ignorePane = makeEl(doc, 'div', 'plcs-pane');
  setData(ignorePane, 'pane', 'ignore');

  const ignoreForm = makeEl(doc, 'form', 'plcs-form');
  setData(ignoreForm, 'role', 'add-ignore-form');
  const ignoreNameInput = makeEl(doc, 'input', 'plcs-input');
  ignoreNameInput.type = 'text';
  ignoreNameInput.value = '';
  setAttr(ignoreNameInput, 'type', 'text');
  setAttr(ignoreNameInput, 'placeholder', 'Player name');
  setData(ignoreNameInput, 'field', 'ignore-name');
  const ignoreSubmitBtn = makeEl(doc, 'button', 'plcs-btn', 'Add Ignore');
  ignoreSubmitBtn.type = 'submit';
  setAttr(ignoreSubmitBtn, 'type', 'submit');
  setData(ignoreSubmitBtn, 'action', 'add-ignore');
  ignoreForm.appendChild(ignoreNameInput);
  ignoreForm.appendChild(ignoreSubmitBtn);
  ignorePane.appendChild(ignoreForm);

  const ignoreList = makeEl(doc, 'ul', 'plcs-list');
  setData(ignoreList, 'role', 'ignore-list');
  ignorePane.appendChild(ignoreList);

  bind(ignoreForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (destroyed || typeof runtime?.addIgnore !== 'function') return;
    const res = runtime.addIgnore(ignoreNameInput.value);
    if (res && res.ok === false) {
      setStatus(res.error || 'Unable to ignore player.', true);
      return;
    }
    ignoreNameInput.value = '';
    setStatus(`Ignoring ${res?.ignored ?? ''}.`.trim(), false);
  });

  // --- LFG & Search tab panel ---
  const lfgPane = makeEl(doc, 'div', 'plcs-pane');
  setData(lfgPane, 'pane', 'lfg');

  const lfgHeader = makeEl(doc, 'h3', 'plcs-subhead', 'LFG Profile');
  lfgPane.appendChild(lfgHeader);

  const lfgForm = makeEl(doc, 'form', 'plcs-form');
  setData(lfgForm, 'role', 'lfg-flags-form');
  const lfgActive = makeCheckbox(doc, 'lfg-active', 'LFG Active', false);
  const lfgRoleSelect = makeEl(doc, 'select', 'plcs-select');
  setData(lfgRoleSelect, 'field', 'lfg-role');
  fillRoleSelect(doc, lfgRoleSelect, 'any');
  const lfgMinLevel = makeEl(doc, 'input', 'plcs-input plcs-input-num');
  lfgMinLevel.type = 'number';
  lfgMinLevel.value = '1';
  setAttr(lfgMinLevel, 'type', 'number');
  setData(lfgMinLevel, 'field', 'lfg-min-level');
  const lfgMaxLevel = makeEl(doc, 'input', 'plcs-input plcs-input-num');
  lfgMaxLevel.type = 'number';
  lfgMaxLevel.value = '90';
  setAttr(lfgMaxLevel, 'type', 'number');
  setData(lfgMaxLevel, 'field', 'lfg-max-level');
  const lfgHelper = makeCheckbox(doc, 'lfg-helper', 'Helper', false);
  const lfgRoleplay = makeCheckbox(doc, 'lfg-roleplay', 'RP', false);
  const lfgPvp = makeCheckbox(doc, 'lfg-pvp', 'PvP', false);
  const lfgAnon = makeCheckbox(doc, 'lfg-anonymous', 'Anonymous', false);
  const lfgSaveBtn = makeEl(doc, 'button', 'plcs-btn', 'Apply LFG');
  lfgSaveBtn.type = 'submit';
  setAttr(lfgSaveBtn, 'type', 'submit');
  setData(lfgSaveBtn, 'action', 'apply-lfg');

  lfgForm.appendChild(lfgActive.label);
  lfgForm.appendChild(lfgRoleSelect);
  lfgForm.appendChild(lfgMinLevel);
  lfgForm.appendChild(lfgMaxLevel);
  lfgForm.appendChild(lfgHelper.label);
  lfgForm.appendChild(lfgRoleplay.label);
  lfgForm.appendChild(lfgPvp.label);
  lfgForm.appendChild(lfgAnon.label);
  lfgForm.appendChild(lfgSaveBtn);
  lfgPane.appendChild(lfgForm);

  bind(lfgForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (destroyed || typeof runtime?.setLfgFlags !== 'function') return;
    const minLevel = Number(lfgMinLevel.value);
    const maxLevel = Number(lfgMaxLevel.value);
    const res = runtime.setLfgFlags({
      active: Boolean(lfgActive.input.checked),
      role: lfgRoleSelect.value,
      minLevel,
      maxLevel,
      helper: Boolean(lfgHelper.input.checked),
      roleplay: Boolean(lfgRoleplay.input.checked),
      pvp: Boolean(lfgPvp.input.checked),
      anonymous: Boolean(lfgAnon.input.checked),
    });
    if (res && res.ok === false) {
      setStatus(res.error || 'Invalid LFG flags.', true);
      return;
    }
    setStatus('LFG profile updated.', false);
  });

  const searchHeader = makeEl(doc, 'h3', 'plcs-subhead', 'Player Search');
  lfgPane.appendChild(searchHeader);

  const searchForm = makeEl(doc, 'form', 'plcs-form');
  setData(searchForm, 'role', 'search-form');
  const searchQueryInput = makeEl(doc, 'input', 'plcs-input');
  searchQueryInput.type = 'text';
  searchQueryInput.value = '';
  setAttr(searchQueryInput, 'type', 'text');
  setAttr(searchQueryInput, 'placeholder', 'Search name, guild, bio...');
  setData(searchQueryInput, 'field', 'search-query');
  const searchPlanetInput = makeEl(doc, 'input', 'plcs-input');
  searchPlanetInput.type = 'text';
  searchPlanetInput.value = '';
  setAttr(searchPlanetInput, 'type', 'text');
  setAttr(searchPlanetInput, 'placeholder', 'Planet');
  setData(searchPlanetInput, 'field', 'search-planet');
  const searchRoleSelect = makeEl(doc, 'select', 'plcs-select');
  setData(searchRoleSelect, 'field', 'search-role');
  fillRoleSelect(doc, searchRoleSelect, 'any');
  const searchMinLevel = makeEl(doc, 'input', 'plcs-input plcs-input-num');
  searchMinLevel.type = 'number';
  searchMinLevel.value = '1';
  setAttr(searchMinLevel, 'type', 'number');
  setData(searchMinLevel, 'field', 'search-min-level');
  const searchMaxLevel = makeEl(doc, 'input', 'plcs-input plcs-input-num');
  searchMaxLevel.type = 'number';
  searchMaxLevel.value = '90';
  setAttr(searchMaxLevel, 'type', 'number');
  setData(searchMaxLevel, 'field', 'search-max-level');
  const searchHelperOnly = makeCheckbox(doc, 'search-helper-only', 'Helper only', false);
  const searchRpOnly = makeCheckbox(doc, 'search-rp-only', 'RP only', false);
  const searchPvpOnly = makeCheckbox(doc, 'search-pvp-only', 'PvP only', false);
  const searchIncludeAnon = makeCheckbox(doc, 'search-include-anonymous', 'Include anon', false);
  const searchSubmitBtn = makeEl(doc, 'button', 'plcs-btn', 'Search');
  searchSubmitBtn.type = 'submit';
  setAttr(searchSubmitBtn, 'type', 'submit');
  setData(searchSubmitBtn, 'action', 'search');

  searchForm.appendChild(searchQueryInput);
  searchForm.appendChild(searchPlanetInput);
  searchForm.appendChild(searchRoleSelect);
  searchForm.appendChild(searchMinLevel);
  searchForm.appendChild(searchMaxLevel);
  searchForm.appendChild(searchHelperOnly.label);
  searchForm.appendChild(searchRpOnly.label);
  searchForm.appendChild(searchPvpOnly.label);
  searchForm.appendChild(searchIncludeAnon.label);
  searchForm.appendChild(searchSubmitBtn);
  lfgPane.appendChild(searchForm);

  bind(searchForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (destroyed || typeof runtime?.setSearchCriteria !== 'function') return;
    const res = runtime.setSearchCriteria({
      query: searchQueryInput.value,
      planet: searchPlanetInput.value,
      role: searchRoleSelect.value,
      minLevel: Number(searchMinLevel.value),
      maxLevel: Number(searchMaxLevel.value),
      helperOnly: Boolean(searchHelperOnly.input.checked),
      roleplayOnly: Boolean(searchRpOnly.input.checked),
      pvpOnly: Boolean(searchPvpOnly.input.checked),
      includeAnonymous: Boolean(searchIncludeAnon.input.checked),
    });
    if (res && res.ok === false) {
      setStatus(res.error || 'Invalid search criteria.', true);
      return;
    }
    setStatus(`Found ${res?.resultCount ?? 0} match(es).`, false);
  });

  const matchesList = makeEl(doc, 'ul', 'plcs-list');
  setData(matchesList, 'role', 'matches-list');
  lfgPane.appendChild(matchesList);

  const moreMatchesEl = makeEl(doc, 'div', 'plcs-more-matches', '');
  setData(moreMatchesEl, 'role', 'more-matches');
  lfgPane.appendChild(moreMatchesEl);

  // --- History tab panel ---
  const historyPane = makeEl(doc, 'div', 'plcs-pane');
  setData(historyPane, 'pane', 'history');
  const historyList = makeEl(doc, 'ul', 'plcs-list');
  setData(historyList, 'role', 'history-list');
  historyPane.appendChild(historyList);

  const panes = {
    friends: friendsPane,
    ignore: ignorePane,
    lfg: lfgPane,
    history: historyPane,
  };
  root.appendChild(friendsPane);
  root.appendChild(ignorePane);
  root.appendChild(lfgPane);
  root.appendChild(historyPane);

  function syncTabVisibility() {
    for (let i = 0; i < TAB_DEFS.length; i += 1) {
      const id = TAB_DEFS[i].id;
      const isSelected = id === activeTab;
      const btn = tabButtons.get(id);
      if (btn) {
        btn.className = isSelected ? 'plcs-tab plcs-tab-active' : 'plcs-tab';
        setAttr(btn, 'aria-selected', isSelected ? 'true' : 'false');
      }
      const pane = panes[id];
      if (pane) {
        pane.hidden = !isSelected;
        setAttr(pane, 'aria-hidden', isSelected ? 'false' : 'true');
      }
    }
  }

  function renderFriends(friends) {
    clearChildren(friendsList);
    const safeFriends = Array.isArray(friends) ? friends.filter(isRecord) : [];
    if (safeFriends.length === 0) {
      friendsList.appendChild(makeEl(doc, 'li', 'plcs-empty', 'No friends added.'));
      return;
    }
    for (let i = 0; i < safeFriends.length; i += 1) {
      const f = safeFriends[i];
      const row = makeEl(doc, 'li', 'plcs-row');
      setData(row, 'friendName', f.name);
      const badge = makeEl(doc, 'span', f.online ? 'plcs-online' : 'plcs-offline', f.online ? 'Online' : 'Offline');
      const nameSpan = makeEl(doc, 'span', 'plcs-name', f.name);
      const metaText = [f.planet, f.note].filter(Boolean).join(' - ');
      const metaSpan = makeEl(doc, 'span', 'plcs-meta', metaText);
      const removeBtn = makeEl(doc, 'button', 'plcs-btn-sm', 'Remove');
      removeBtn.type = 'button';
      setAttr(removeBtn, 'type', 'button');
      setData(removeBtn, 'action', 'remove-friend');
      setData(removeBtn, 'target', f.name);
      bind(removeBtn, 'click', () => {
        if (destroyed || typeof runtime?.removeFriend !== 'function') return;
        runtime.removeFriend(f.name);
      }, listBindings);
      const ignoreBtn = makeEl(doc, 'button', 'plcs-btn-sm', 'Ignore');
      ignoreBtn.type = 'button';
      setAttr(ignoreBtn, 'type', 'button');
      setData(ignoreBtn, 'action', 'ignore-friend');
      setData(ignoreBtn, 'target', f.name);
      bind(ignoreBtn, 'click', () => {
        if (destroyed || typeof runtime?.addIgnore !== 'function') return;
        runtime.addIgnore(f.name);
      }, listBindings);

      row.appendChild(badge);
      row.appendChild(nameSpan);
      if (metaText) row.appendChild(metaSpan);
      row.appendChild(removeBtn);
      row.appendChild(ignoreBtn);
      friendsList.appendChild(row);
    }
  }

  function renderIgnore(ignored) {
    clearChildren(ignoreList);
    const safeIgnored = Array.isArray(ignored) ? ignored.filter(isRecord) : [];
    if (safeIgnored.length === 0) {
      ignoreList.appendChild(makeEl(doc, 'li', 'plcs-empty', 'No ignored players.'));
      return;
    }
    for (let i = 0; i < safeIgnored.length; i += 1) {
      const entry = safeIgnored[i];
      const row = makeEl(doc, 'li', 'plcs-row');
      setData(row, 'ignoredName', entry.name);
      const nameSpan = makeEl(doc, 'span', 'plcs-name', entry.name);
      const removeBtn = makeEl(doc, 'button', 'plcs-btn-sm', 'Remove');
      removeBtn.type = 'button';
      setAttr(removeBtn, 'type', 'button');
      setData(removeBtn, 'action', 'remove-ignore');
      setData(removeBtn, 'target', entry.name);
      bind(removeBtn, 'click', () => {
        if (destroyed || typeof runtime?.removeIgnore !== 'function') return;
        runtime.removeIgnore(entry.name);
      }, listBindings);
      row.appendChild(nameSpan);
      row.appendChild(removeBtn);
      ignoreList.appendChild(row);
    }
  }

  function renderLfgAndMatches(snapshot) {
    const flags = isRecord(snapshot?.lfgFlags) ? snapshot.lfgFlags : {};
    lfgActive.input.checked = Boolean(flags.active);
    lfgRoleSelect.value = flags.role || 'any';
    lfgMinLevel.value = String(flags.minLevel ?? 1);
    lfgMaxLevel.value = String(flags.maxLevel ?? 90);
    lfgHelper.input.checked = Boolean(flags.helper);
    lfgRoleplay.input.checked = Boolean(flags.roleplay);
    lfgPvp.input.checked = Boolean(flags.pvp);
    lfgAnon.input.checked = Boolean(flags.anonymous);

    const criteria = isRecord(snapshot?.searchCriteria) ? snapshot.searchCriteria : {};
    searchQueryInput.value = criteria.query ?? '';
    searchPlanetInput.value = criteria.planet ?? '';
    searchRoleSelect.value = criteria.role || 'any';
    searchMinLevel.value = String(criteria.minLevel ?? 1);
    searchMaxLevel.value = String(criteria.maxLevel ?? 90);
    searchHelperOnly.input.checked = Boolean(criteria.helperOnly);
    searchRpOnly.input.checked = Boolean(criteria.roleplayOnly);
    searchPvpOnly.input.checked = Boolean(criteria.pvpOnly);
    searchIncludeAnon.input.checked = Boolean(criteria.includeAnonymous);

    const results = Array.isArray(snapshot?.searchResults) ? snapshot.searchResults.filter(isRecord) : [];
    clearChildren(matchesList);
    if (results.length === 0) {
      matchesList.appendChild(makeEl(doc, 'li', 'plcs-empty', 'No matching players.'));
    } else {
      for (let i = 0; i < results.length; i += 1) {
        const m = results[i];
        const row = makeEl(doc, 'li', 'plcs-row plcs-match-row');
        setData(row, 'characterId', m.characterId);
        const guildPart = m.guildAbbrev ? `<${m.guildAbbrev}>` : (m.guildName || '');
        const summary = [
          m.characterName,
          guildPart,
          `Lv ${m.level}`,
          m.profession || '',
          m.locationPlanet || '',
        ].filter(Boolean).join(' ');
        const titleSpan = makeEl(doc, 'span', 'plcs-match-title', summary);
        row.appendChild(titleSpan);

        if (m.biography) {
          row.appendChild(makeEl(doc, 'span', 'plcs-match-bio', m.biography));
        }
        if (Array.isArray(m.groupMembers) && m.groupMembers.length > 0) {
          row.appendChild(makeEl(doc, 'span', 'plcs-match-group', `Group: ${m.groupMembers.length}`));
        }

        const addFriendBtn = makeEl(doc, 'button', 'plcs-btn-sm', 'Add Friend');
        addFriendBtn.type = 'button';
        setAttr(addFriendBtn, 'type', 'button');
        setData(addFriendBtn, 'action', 'friend-match');
        setData(addFriendBtn, 'target', m.characterName);
        bind(addFriendBtn, 'click', () => {
          if (destroyed || typeof runtime?.addFriend !== 'function') return;
          const res = runtime.addFriend(m.characterName);
          if (res && res.ok === false) {
            setStatus(res.error || 'Unable to add friend.', true);
          }
        }, listBindings);

        const ignoreBtn = makeEl(doc, 'button', 'plcs-btn-sm', 'Ignore');
        ignoreBtn.type = 'button';
        setAttr(ignoreBtn, 'type', 'button');
        setData(ignoreBtn, 'action', 'ignore-match');
        setData(ignoreBtn, 'target', m.characterName);
        bind(ignoreBtn, 'click', () => {
          if (destroyed || typeof runtime?.addIgnore !== 'function') return;
          runtime.addIgnore(m.characterName);
        }, listBindings);

        row.appendChild(addFriendBtn);
        row.appendChild(ignoreBtn);
        matchesList.appendChild(row);
      }
    }

    moreMatchesEl.textContent = snapshot?.hasMoreMatches ? 'More matches available.' : '';
  }

  function renderHistory(entries) {
    clearChildren(historyList);
    const safeEntries = Array.isArray(entries) ? entries.filter(isRecord) : [];
    if (safeEntries.length === 0) {
      historyList.appendChild(makeEl(doc, 'li', 'plcs-empty', 'No recent interactions.'));
      return;
    }
    for (let i = safeEntries.length - 1; i >= 0; i -= 1) {
      const e = safeEntries[i];
      const row = makeEl(doc, 'li', 'plcs-row plcs-history-row');
      setData(row, 'historySeq', e.seq);
      const parts = [e.action, e.playerName, e.detail, e.planet].filter(Boolean);
      row.appendChild(makeEl(doc, 'span', 'plcs-history-text', parts.join(' - ')));
      historyList.appendChild(row);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? (typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!isRecord(snap)) return;

    clearBindings(listBindings);

    const friends = Array.isArray(snap.friends) ? snap.friends.filter(isRecord) : [];
    const ignored = Array.isArray(snap.ignored) ? snap.ignored.filter(isRecord) : [];
    const historyEntries = Array.isArray(snap.history) ? snap.history.filter(isRecord) : [];
    const onlineCount = Number.isFinite(snap.onlineFriendsCount)
      ? snap.onlineFriendsCount
      : friends.filter((f) => f.online).length;
    countsEl.textContent = `${onlineCount}/${friends.length} online, ${ignored.length} ignored`;

    renderFriends(friends);
    renderIgnore(ignored);
    renderLfgAndMatches(snap);
    renderHistory(historyEntries);
    syncTabVisibility();
  }

  container.appendChild(root);
  syncTabVisibility();

  const unsubscribe = typeof runtime?.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    clearBindings(listBindings);
    clearBindings(rootBindings);
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
