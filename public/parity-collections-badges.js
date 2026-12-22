// Pure-DOM tabbed panel for Live Collections, Server Firsts, Badges & Biography.
// Zero unsafe HTML/JS sinks, zero external dependencies, works in browsers and
// minimal mock DOM environments.

const TABS = Object.freeze([
  Object.freeze({ id: 'collections', label: 'Collections' }),
  Object.freeze({ id: 'server-firsts', label: 'Server Firsts' }),
  Object.freeze({ id: 'badges', label: 'Badges' }),
  Object.freeze({ id: 'biography', label: 'Biography' }),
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

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampPercent(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio >= 1) return 100;
  return Math.round(ratio * 100);
}

function makeProgressBar(doc, labelText, completed, total, ratio) {
  const pct = clampPercent(ratio);
  const wrap = makeEl(doc, 'div', 'pcb-progress');
  const meta = makeEl(doc, 'div', 'pcb-progress-meta');
  meta.appendChild(makeEl(doc, 'span', 'pcb-progress-label', labelText));
  meta.appendChild(makeEl(doc, 'span', 'pcb-progress-value', `${completed}/${total} (${pct}%)`));
  const track = makeEl(doc, 'div', 'pcb-progress-track');
  setAttr(track, 'role', 'progressbar');
  setAttr(track, 'aria-valuemin', '0');
  setAttr(track, 'aria-valuemax', '100');
  setAttr(track, 'aria-valuenow', String(pct));
  const fill = makeEl(doc, 'div', 'pcb-progress-fill');
  if (fill.style) fill.style.width = `${pct}%`;
  setData(fill, 'percent', pct);
  track.appendChild(fill);
  wrap.appendChild(meta);
  wrap.appendChild(track);
  return wrap;
}

function matchesSearch(queryLower, ...fields) {
  if (!queryLower) return true;
  for (const value of fields) {
    if (typeof value === 'string' && value.toLowerCase().includes(queryLower)) return true;
  }
  return false;
}

export function mountCollectionsBadgesPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCollectionsBadgesPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCollectionsBadgesPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountCollectionsBadgesPanel requires a collections/badges runtime');
  }

  const staticBindings = [];
  const scopedBindings = [];
  const bind = (node, type, fn, scope = null) => {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    if (scope) scopedBindings.push({ node, type, fn, scope });
    else staticBindings.push({ node, type, fn });
  };
  const clearScoped = (scope) => {
    for (let i = scopedBindings.length - 1; i >= 0; i -= 1) {
      const b = scopedBindings[i];
      if (b.scope === scope) {
        if (typeof b.node.removeEventListener === 'function') {
          b.node.removeEventListener(b.type, b.fn);
        }
        scopedBindings.splice(i, 1);
      }
    }
  };

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'collections';
  let lastSnapshot = runtime.getSnapshot();
  let lastRenderedBioText = null;
  let lastQuery = lastSnapshot?.filter?.query ?? '';

  // Root element
  const el = makeEl(doc, 'div', 'parity-collections-badges-panel');
  setData(el, 'parityFeature', 'collections-badges');
  setAttr(el, 'data-parity-feature', 'collections-badges');

  // Header
  const header = makeEl(doc, 'header', 'pcb-header');
  header.appendChild(makeEl(doc, 'h2', 'pcb-title', options.title ?? 'Collections, Badges & Biography'));
  const summaryBadge = makeEl(doc, 'span', 'pcb-summary-badge', '0/0 collections · 0/0 badges');
  const activeTitleEl = makeEl(doc, 'span', 'pcb-active-title', 'No active title');
  header.appendChild(summaryBadge);
  header.appendChild(activeTitleEl);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'div', 'pcb-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  // Feedback line
  const feedbackEl = makeEl(doc, 'div', 'pcb-feedback', '');
  setAttr(feedbackEl, 'role', 'status');

  // Filter / Search bar (shared across Collections / Server Firsts / Badges)
  const toolbar = makeEl(doc, 'div', 'pcb-toolbar');
  const searchInput = makeEl(doc, 'input', 'pcb-search-input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search collections, server firsts, or badges...';
  setAttr(searchInput, 'aria-label', 'Search');
  const showCompletedLabel = makeEl(doc, 'label', 'pcb-toggle-completed-label');
  const showCompletedInput = makeEl(doc, 'input', 'pcb-toggle-completed');
  showCompletedInput.type = 'checkbox';
  showCompletedInput.checked = Boolean(lastSnapshot?.showCompleted ?? true);
  showCompletedLabel.appendChild(showCompletedInput);
  showCompletedLabel.appendChild(makeEl(doc, 'span', 'pcb-toggle-text', 'Show completed'));
  toolbar.appendChild(searchInput);
  toolbar.appendChild(showCompletedLabel);

  // Build tabs and panels
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', `pcb-tab pcb-tab-${tab.id}`, tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);

    const panel = makeEl(doc, 'section', `pcb-panel pcb-panel-${tab.id}`);
    setData(panel, 'panel', tab.id);
    setAttr(panel, 'role', 'tabpanel');
    panel.hidden = tab.id !== activeTab;
    tabPanels.set(tab.id, panel);

    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabVisibility();
    });
  }

  el.appendChild(tabBar);
  el.appendChild(toolbar);
  el.appendChild(feedbackEl);

  for (const tab of TABS) {
    el.appendChild(tabPanels.get(tab.id));
  }

  // Collections tab layout
  const colPanel = tabPanels.get('collections');
  const colOverallBox = makeEl(doc, 'div', 'pcb-collections-overall');
  const bookBar = makeEl(doc, 'div', 'pcb-book-bar');
  const colListBox = makeEl(doc, 'div', 'pcb-collections-list');
  colPanel.appendChild(colOverallBox);
  colPanel.appendChild(bookBar);
  colPanel.appendChild(colListBox);

  // Server Firsts tab layout
  const sfPanel = tabPanels.get('server-firsts');
  const sfHeader = makeEl(doc, 'div', 'pcb-sf-header');
  const sfListBox = makeEl(doc, 'ul', 'pcb-sf-list');
  sfPanel.appendChild(sfHeader);
  sfPanel.appendChild(sfListBox);

  // Badges tab layout
  const badgePanel = tabPanels.get('badges');
  const badgeSummaryBox = makeEl(doc, 'div', 'pcb-badges-summary');
  const badgeListBox = makeEl(doc, 'div', 'pcb-badges-list');
  badgePanel.appendChild(badgeSummaryBox);
  badgePanel.appendChild(badgeListBox);

  // Persistent Biography tab layout (so typing isn't interrupted on updates)
  const bioPanel = tabPanels.get('biography');
  const bioInput = makeEl(doc, 'textarea', 'pcb-bio-input');
  bioInput.rows = 6;
  bioInput.placeholder = 'Write your character biography...';
  setAttr(bioInput, 'aria-label', 'Character biography');
  const bioMeta = makeEl(doc, 'div', 'pcb-bio-meta');
  const bioStatusEl = makeEl(doc, 'span', 'pcb-bio-status', 'idle');
  const bioCountEl = makeEl(doc, 'span', 'pcb-bio-count', '0 / 2048');
  const bioErrorEl = makeEl(doc, 'div', 'pcb-bio-error', '');
  const bioSaveBtn = makeEl(doc, 'button', 'pcb-bio-save', 'Save Biography');
  bioSaveBtn.type = 'button';
  bioMeta.appendChild(bioStatusEl);
  bioMeta.appendChild(bioCountEl);
  bioMeta.appendChild(bioSaveBtn);
  bioPanel.appendChild(bioInput);
  bioPanel.appendChild(bioMeta);
  bioPanel.appendChild(bioErrorEl);

  function syncTabVisibility() {
    for (const tab of TABS) {
      const isSelected = tab.id === activeTab;
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      btn.className = isSelected ? `pcb-tab pcb-tab-${tab.id} is-active` : `pcb-tab pcb-tab-${tab.id}`;
      setAttr(btn, 'aria-selected', isSelected ? 'true' : 'false');
      panel.hidden = !isSelected;
    }
    toolbar.hidden = activeTab === 'biography';
  }

  function setFeedback(text) {
    feedbackEl.textContent = text ? String(text) : '';
  }

  // Static control listeners
  bind(searchInput, 'input', () => {
    if (destroyed) return;
    lastQuery = String(searchInput.value ?? '');
    if (typeof runtime.setFilter === 'function') {
      runtime.setFilter(lastQuery);
    } else {
      update(lastSnapshot);
    }
  });

  bind(showCompletedInput, 'change', () => {
    if (destroyed) return;
    if (typeof runtime.toggleShowCompleted === 'function') {
      runtime.toggleShowCompleted(Boolean(showCompletedInput.checked));
    }
  });

  bind(bioInput, 'input', () => {
    if (destroyed) return;
    const maxLen = lastSnapshot?.biography?.maxLength ?? 2048;
    const len = String(bioInput.value ?? '').length;
    bioCountEl.textContent = `${len} / ${maxLen}`;
  });

  bind(bioSaveBtn, 'click', () => {
    if (destroyed) return;
    if (typeof runtime.setBiography !== 'function') return;
    const res = runtime.setBiography(String(bioInput.value ?? ''));
    if (res?.ok) {
      bioErrorEl.textContent = '';
      setFeedback(
        res.removedControlChars > 0
          ? `Biography updated (${res.removedControlChars} control character(s) stripped).`
          : 'Biography updated.',
      );
    } else {
      const msg = res?.error ?? 'Failed to update biography.';
      bioErrorEl.textContent = msg;
      setFeedback(msg);
    }
  });

  function renderCollections(snapshot) {
    clearScoped('collections');
    clearNode(colOverallBox);
    clearNode(bookBar);
    clearNode(colListBox);

    const summary = isRecord(snapshot?.collectionsSummary) ? snapshot.collectionsSummary : {
      totalCollections: 0,
      completedCollections: 0,
      totalSlots: 0,
      completedSlots: 0,
      ratio: 0,
    };
    colOverallBox.appendChild(
      makeProgressBar(
        doc,
        `Overall (${summary.completedCollections}/${summary.totalCollections} collections)`,
        summary.completedSlots,
        summary.totalSlots,
        summary.ratio,
      ),
    );

    const books = Array.isArray(snapshot?.books) ? snapshot.books.filter(isRecord) : [];
    const selectedBook = snapshot?.selectedBook ?? null;

    const allBtn = makeEl(
      doc,
      'button',
      selectedBook === null ? 'pcb-book-btn is-active' : 'pcb-book-btn',
      'All Books',
    );
    allBtn.type = 'button';
    setData(allBtn, 'book', 'all');
    bind(allBtn, 'click', () => {
      if (!destroyed && typeof runtime.selectBook === 'function') runtime.selectBook(null);
    }, 'collections');
    bookBar.appendChild(allBtn);

    for (const book of books) {
      const btn = makeEl(
        doc,
        'button',
        selectedBook === book.key ? 'pcb-book-btn is-active' : 'pcb-book-btn',
        `${book.title} (${book.completed}/${book.total})`,
      );
      btn.type = 'button';
      setData(btn, 'book', book.key);
      bind(btn, 'click', () => {
        if (!destroyed && typeof runtime.selectBook === 'function') runtime.selectBook(book.key);
      }, 'collections');
      bookBar.appendChild(btn);
    }

    const cols = Array.isArray(snapshot?.collections) ? snapshot.collections.filter(isRecord) : [];
    if (cols.length === 0) {
      colListBox.appendChild(makeEl(doc, 'p', 'pcb-empty', 'No collections match the current filter.'));
      return;
    }

    for (const col of cols) {
      const card = makeEl(doc, 'article', col.isComplete ? 'pcb-collection-card is-complete' : 'pcb-collection-card');
      setData(card, 'collectionKey', col.key);
      const titleRow = makeEl(doc, 'div', 'pcb-collection-header');
      titleRow.appendChild(makeEl(doc, 'h4', 'pcb-collection-title', col.title));
      titleRow.appendChild(makeEl(doc, 'span', 'pcb-collection-meta', `${col.bookTitle ?? col.book} / ${col.pageTitle ?? col.page}`));
      card.appendChild(titleRow);
      card.appendChild(makeProgressBar(doc, col.isComplete ? 'Complete' : 'In Progress', col.completed, col.total, col.ratio));

      if (isRecord(col.serverFirst)) {
        card.appendChild(makeEl(doc, 'div', 'pcb-collection-sf', `Server First: ${col.serverFirst.claimantName}`));
      }

      if (Array.isArray(col.slots) && col.slots.length > 0) {
        const safeSlots = col.slots.filter(isRecord);
        if (safeSlots.length > 0) {
          const slotList = makeEl(doc, 'ul', 'pcb-slot-list');
          for (const slot of safeSlots) {
            const li = makeEl(
              doc,
              'li',
              slot.completed ? 'pcb-slot-item is-complete' : 'pcb-slot-item',
              `${slot.completed ? '[x]' : '[ ]'} ${slot.label} (${slot.current}/${slot.target})`,
            );
            slotList.appendChild(li);
          }
          card.appendChild(slotList);
        }
      }

      colListBox.appendChild(card);
    }
  }

  function renderServerFirsts(snapshot) {
    clearNode(sfHeader);
    clearNode(sfListBox);

    const sf = isRecord(snapshot?.serverFirsts) ? snapshot.serverFirsts : { version: null, entries: [], count: 0 };
    sfHeader.appendChild(makeEl(doc, 'span', 'pcb-sf-version', `Version: ${sf.version ?? '—'}`));
    sfHeader.appendChild(makeEl(doc, 'span', 'pcb-sf-count', `Entries: ${sf.count ?? 0}`));

    const queryLower = String(lastQuery || snapshot?.filter?.query || '').toLowerCase();
    const entries = (Array.isArray(sf.entries) ? sf.entries.filter(isRecord) : []).filter((entry) =>
      matchesSearch(queryLower, entry.collectionName, entry.claimantName, entry.claimantId ?? ''),
    );

    if (entries.length === 0) {
      sfListBox.appendChild(makeEl(doc, 'li', 'pcb-empty', 'No server-first records.'));
      return;
    }

    for (const entry of entries) {
      const li = makeEl(doc, 'li', 'pcb-sf-item');
      li.appendChild(makeEl(doc, 'span', 'pcb-sf-collection', entry.collectionName));
      li.appendChild(makeEl(doc, 'span', 'pcb-sf-claimant', entry.claimantName));
      li.appendChild(makeEl(doc, 'span', 'pcb-sf-time', `t=${entry.claimTime}`));
      sfListBox.appendChild(li);
    }
  }

  function renderBadges(snapshot) {
    clearScoped('badges');
    clearNode(badgeSummaryBox);
    clearNode(badgeListBox);

    const summary = isRecord(snapshot?.badgesSummary) ? snapshot.badgesSummary : { total: 0, earned: 0, activeBadgeId: null, activeTitle: null };
    badgeSummaryBox.appendChild(
      makeEl(doc, 'span', 'pcb-badges-count', `Earned: ${summary.earned}/${summary.total}`),
    );
    badgeSummaryBox.appendChild(
      makeEl(doc, 'span', 'pcb-badges-active', `Active Title: ${summary.activeTitle ?? 'None'}`),
    );
    if (summary.activeBadgeId) {
      const clearBtn = makeEl(doc, 'button', 'pcb-title-clear', 'Clear Title');
      clearBtn.type = 'button';
      bind(clearBtn, 'click', () => {
        if (!destroyed && typeof runtime.setBadgeTitle === 'function') {
          const res = runtime.setBadgeTitle(null);
          setFeedback(res?.ok ? 'Active title cleared.' : (res?.error ?? 'Unable to clear title.'));
        }
      }, 'badges');
      badgeSummaryBox.appendChild(clearBtn);
    }

    const queryLower = String(lastQuery || snapshot?.filter?.query || '').toLowerCase();
    const badges = (Array.isArray(snapshot?.badges) ? snapshot.badges.filter(isRecord) : []).filter((b) =>
      (snapshot?.showCompleted !== false || !b.earned) &&
      matchesSearch(queryLower, b.id, b.name, b.category, b.description, b.titleLabel),
    );

    if (badges.length === 0) {
      badgeListBox.appendChild(makeEl(doc, 'p', 'pcb-empty', 'No badges match the current filter.'));
      return;
    }

    for (const badge of badges) {
      const card = makeEl(
        doc,
        'article',
        badge.earned
          ? (badge.isActiveTitle ? 'pcb-badge-card is-earned is-active-title' : 'pcb-badge-card is-earned')
          : 'pcb-badge-card is-locked',
      );
      setData(card, 'badgeId', badge.id);
      card.appendChild(makeEl(doc, 'h4', 'pcb-badge-name', badge.name));
      card.appendChild(makeEl(doc, 'span', 'pcb-badge-category', badge.category));
      if (badge.description) {
        card.appendChild(makeEl(doc, 'p', 'pcb-badge-desc', badge.description));
      }
      card.appendChild(makeEl(doc, 'span', 'pcb-badge-status', badge.earned ? 'Earned' : 'Locked'));

      if (badge.earned) {
        const titleBtn = makeEl(
          doc,
          'button',
          badge.isActiveTitle ? 'pcb-badge-title-btn is-active' : 'pcb-badge-title-btn',
          badge.isActiveTitle ? 'Active Title' : 'Use Title',
        );
        titleBtn.type = 'button';
        titleBtn.disabled = Boolean(badge.isActiveTitle);
        bind(titleBtn, 'click', () => {
          if (!destroyed && typeof runtime.setBadgeTitle === 'function') {
            const res = runtime.setBadgeTitle(badge.id);
            setFeedback(res?.ok ? `Active title set to ${res.activeTitle}.` : (res?.error ?? 'Failed to set title.'));
          }
        }, 'badges');
        card.appendChild(titleBtn);
      }

      badgeListBox.appendChild(card);
    }
  }

  function renderBiography(snapshot) {
    const bio = isRecord(snapshot?.biography) ? snapshot.biography : { text: '', status: 'idle', length: 0, maxLength: 2048, lastError: null };
    bioStatusEl.textContent = bio.status ?? 'idle';
    bioCountEl.textContent = `${bio.length ?? 0} / ${bio.maxLength ?? 2048}`;
    bioErrorEl.textContent = bio.lastError ?? '';
    if (lastRenderedBioText !== bio.text) {
      bioInput.value = bio.text ?? '';
      lastRenderedBioText = bio.text ?? '';
    }
  }

  function update(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    lastSnapshot = snapshot;

    const cs = isRecord(snapshot.collectionsSummary) ? snapshot.collectionsSummary : { completedCollections: 0, totalCollections: 0 };
    const bs = isRecord(snapshot.badgesSummary) ? snapshot.badgesSummary : { earned: 0, total: 0, activeTitle: null };
    summaryBadge.textContent = `${cs.completedCollections}/${cs.totalCollections} collections · ${bs.earned}/${bs.total} badges`;
    activeTitleEl.textContent = bs.activeTitle ? `Title: ${bs.activeTitle}` : 'No active title';

    showCompletedInput.checked = Boolean(snapshot.showCompleted ?? true);
    const snapQuery = snapshot.filter?.query ?? '';
    if (snapQuery !== lastQuery) {
      lastQuery = snapQuery;
      searchInput.value = snapQuery;
    }

    syncTabVisibility();
    renderCollections(snapshot);
    renderServerFirsts(snapshot);
    renderBadges(snapshot);
    renderBiography(snapshot);
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe(update)
    : () => {};

  syncTabVisibility();
  update(lastSnapshot);
  container.appendChild(el);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      unsubscribe();
    } catch {
      // ignore unsubscribe error
    }
    for (const b of scopedBindings) {
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.fn);
      }
    }
    scopedBindings.length = 0;
    for (const b of staticBindings) {
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.fn);
      }
    }
    staticBindings.length = 0;
    if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    } else if (typeof el.remove === 'function') {
      el.remove();
    }
  }

  return Object.freeze({ el, update, destroy });
}
