// Pure-DOM tabbed Chef Buff Food, Stomach Fill & Recipe Cookbook panel.
// Zero imports, zero unsafe HTML sinks; uses only safe DOM APIs and textContent.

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

function setWidthPct(node, pct) {
  if (!node || !node.style) return;
  const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  node.style.width = `${clamped}%`;
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

function formatStats(stats) {
  if (!stats || typeof stats !== 'object') return 'None';
  const entries = Object.keys(stats)
    .sort()
    .map((key) => {
      const val = stats[key];
      const sign = typeof val === 'number' && val > 0 ? '+' : '';
      return `${key}: ${sign}${val}`;
    });
  return entries.length > 0 ? entries.join(', ') : 'None';
}

const TABS = [
  { id: 'stomach', label: 'Stomach & Active Buffs' },
  { id: 'menu', label: 'Menu / Consume' },
  { id: 'recipes', label: 'Recipe Book' },
];

const CATEGORY_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'food', label: 'Food' },
  { value: 'drink', label: 'Drink' },
  { value: 'dessert', label: 'Dessert' },
  { value: 'buff_food', label: 'Buff Food' },
  { value: 'buff_drink', label: 'Buff Drink' },
];

export function mountChefBuffStomachPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountChefBuffStomachPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountChefBuffStomachPanel requires a valid runtime');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountChefBuffStomachPanel requires a DOM document');
  }

  const root = makeEl(doc, 'section', 'parity-chef-panel');
  setData(root, 'parityFeature', 'chef-buff-stomach');
  root.setAttribute('data-parity-feature', 'chef-buff-stomach');
  root.setAttribute('aria-label', options.title || 'Chef Buff Food, Stomach & Recipe Book');

  // Header & status line
  const header = makeEl(doc, 'header', 'parity-chef-header');
  const titleEl = makeEl(doc, 'h2', 'parity-chef-title', options.title || 'Chef Buff Food & Stomach');
  const statusEl = makeEl(doc, 'div', 'parity-chef-status', 'Ready');
  setData(statusEl, 'role', 'status-message');
  statusEl.setAttribute('aria-live', 'polite');
  header.appendChild(titleEl);
  header.appendChild(statusEl);

  // Tab bar
  const tabBar = makeEl(doc, 'div', 'parity-chef-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  // Persistent listener registry for clean idempotent destroy()
  const listenerRemovers = [];
  function bind(target, eventName, handler) {
    target.addEventListener(eventName, handler);
    listenerRemovers.push(() => {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    });
  }

  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'stomach';
  let destroyed = false;

  function applyTabState() {
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      const isSelected = tab.id === activeTab;
      if (btn) {
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        setData(btn, 'active', isSelected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !isSelected;
        setData(panel, 'active', isSelected ? 'true' : 'false');
      }
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'parity-chef-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'role', 'tab');
    setData(btn, 'tabId', tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      applyTabState();
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }

  // --- Tab 1: Stomach & Active Buffs ---
  const stomachPanel = makeEl(doc, 'div', 'parity-chef-tabpanel parity-chef-stomach-panel');
  stomachPanel.setAttribute('role', 'tabpanel');
  setData(stomachPanel, 'panel', 'stomach');

  const barsWrap = makeEl(doc, 'div', 'parity-chef-bars');

  const foodBarWrap = makeEl(doc, 'div', 'parity-chef-bar-group');
  setData(foodBarWrap, 'role', 'food-bar');
  const foodLabel = makeEl(doc, 'span', 'parity-chef-bar-label', 'Food: 0 / 100 (0%)');
  setData(foodLabel, 'role', 'food-label');
  const foodTrack = makeEl(doc, 'div', 'parity-chef-bar-track');
  const foodFill = makeEl(doc, 'div', 'parity-chef-bar-fill parity-chef-food-fill');
  setData(foodFill, 'role', 'food-bar-fill');
  foodTrack.appendChild(foodFill);
  foodBarWrap.appendChild(foodLabel);
  foodBarWrap.appendChild(foodTrack);

  const drinkBarWrap = makeEl(doc, 'div', 'parity-chef-bar-group');
  setData(drinkBarWrap, 'role', 'drink-bar');
  const drinkLabel = makeEl(doc, 'span', 'parity-chef-bar-label', 'Drink: 0 / 100 (0%)');
  setData(drinkLabel, 'role', 'drink-label');
  const drinkTrack = makeEl(doc, 'div', 'parity-chef-bar-track');
  const drinkFill = makeEl(doc, 'div', 'parity-chef-bar-fill parity-chef-drink-fill');
  setData(drinkFill, 'role', 'drink-bar-fill');
  drinkTrack.appendChild(drinkFill);
  drinkBarWrap.appendChild(drinkLabel);
  drinkBarWrap.appendChild(drinkTrack);

  const syncRow = makeEl(doc, 'div', 'parity-chef-sync-row');
  const requestBtn = makeEl(doc, 'button', 'parity-chef-btn parity-chef-sync-btn', 'Sync Stomach');
  requestBtn.type = 'button';
  setData(requestBtn, 'role', 'stomach-request-btn');
  const reqCountEl = makeEl(doc, 'span', 'parity-chef-req-count', 'Requests: 0');
  setData(reqCountEl, 'role', 'stomach-request-count');
  bind(requestBtn, 'click', () => {
    if (destroyed || typeof runtime.applyMessage !== 'function') return;
    const res = runtime.applyMessage({ type: 'StomachRequestMessage' });
    setStatus(res?.ok ? 'Stomach status requested.' : (res?.error || 'Stomach request failed.'), Boolean(res?.ok));
  });
  syncRow.appendChild(requestBtn);
  syncRow.appendChild(reqCountEl);

  barsWrap.appendChild(foodBarWrap);
  barsWrap.appendChild(drinkBarWrap);
  barsWrap.appendChild(syncRow);

  const totalsEl = makeEl(doc, 'div', 'parity-chef-totals', 'Active Bonuses: None');
  setData(totalsEl, 'role', 'active-totals');

  const buffsHeading = makeEl(doc, 'h3', 'parity-chef-subheading', 'Active Food & Drink Buffs');
  const activeBuffsList = makeEl(doc, 'ul', 'parity-chef-buff-list');
  setData(activeBuffsList, 'role', 'active-buffs-list');

  stomachPanel.appendChild(barsWrap);
  stomachPanel.appendChild(totalsEl);
  stomachPanel.appendChild(buffsHeading);
  stomachPanel.appendChild(activeBuffsList);
  tabPanels.set('stomach', stomachPanel);

  // Shared filter bar for Menu & Recipe Book
  function createFilterControls() {
    const row = makeEl(doc, 'div', 'parity-chef-filters');
    const searchInput = makeEl(doc, 'input', 'parity-chef-search');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search dishes, drinks, stats, ingredients...';
    setData(searchInput, 'role', 'filter-query');

    const categorySelect = makeEl(doc, 'select', 'parity-chef-category');
    setData(categorySelect, 'role', 'filter-category');
    for (const optDef of CATEGORY_OPTIONS) {
      const optEl = makeEl(doc, 'option', '', optDef.label);
      optEl.value = optDef.value;
      categorySelect.appendChild(optEl);
    }

    bind(searchInput, 'input', () => {
      if (destroyed || typeof runtime.setFilter !== 'function') return;
      runtime.setFilter({ query: String(searchInput.value ?? '') });
    });
    bind(categorySelect, 'change', () => {
      if (destroyed || typeof runtime.setFilter !== 'function') return;
      runtime.setFilter({ category: String(categorySelect.value ?? 'all') });
    });

    row.appendChild(searchInput);
    row.appendChild(categorySelect);
    return { row, searchInput, categorySelect };
  }

  // --- Tab 2: Menu / Consume ---
  const menuPanel = makeEl(doc, 'div', 'parity-chef-tabpanel parity-chef-menu-panel');
  menuPanel.setAttribute('role', 'tabpanel');
  setData(menuPanel, 'panel', 'menu');
  const menuFilter = createFilterControls();
  const menuList = makeEl(doc, 'ul', 'parity-chef-menu-list');
  setData(menuList, 'role', 'menu-list');
  menuPanel.appendChild(menuFilter.row);
  menuPanel.appendChild(menuList);
  tabPanels.set('menu', menuPanel);

  // --- Tab 3: Recipe Book ---
  const recipePanel = makeEl(doc, 'div', 'parity-chef-tabpanel parity-chef-recipe-panel');
  recipePanel.setAttribute('role', 'tabpanel');
  setData(recipePanel, 'panel', 'recipes');
  const recipeFilter = createFilterControls();
  const recipeList = makeEl(doc, 'ul', 'parity-chef-recipe-list');
  setData(recipeList, 'role', 'recipe-list');
  recipePanel.appendChild(recipeFilter.row);
  recipePanel.appendChild(recipeList);
  tabPanels.set('recipes', recipePanel);

  root.appendChild(header);
  root.appendChild(tabBar);
  root.appendChild(stomachPanel);
  root.appendChild(menuPanel);
  root.appendChild(recipePanel);
  container.appendChild(root);
  applyTabState();

  function setStatus(message, ok = true) {
    statusEl.textContent = String(message ?? '');
    setData(statusEl, 'state', ok ? 'ok' : 'error');
  }

  function renderActiveBuffs(snapshot) {
    const buffs = Array.isArray(snapshot?.activeBuffs) ? snapshot.activeBuffs : [];
    clearNode(activeBuffsList);
    if (buffs.length === 0) {
      const empty = makeEl(doc, 'li', 'parity-chef-empty', 'No active food or drink buffs.');
      activeBuffsList.appendChild(empty);
      return;
    }
    for (const buff of buffs) {
      const li = makeEl(doc, 'li', 'parity-chef-buff-item');
      setData(li, 'role', 'active-buff-item');
      setData(li, 'buffId', buff.id);
      setData(li, 'kind', buff.kind);
      setData(li, 'blinking', buff.blinking ? 'true' : 'false');

      const head = makeEl(
        doc,
        'div',
        'parity-chef-buff-head',
        `${buff.name} [${buff.kind}] — ${formatDuration(buff.remainingMs)}`,
      );
      const detail = makeEl(
        doc,
        'div',
        'parity-chef-buff-stats',
        `Group: ${buff.buffGroup} | ${formatStats(buff.stats)}`,
      );
      li.appendChild(head);
      li.appendChild(detail);
      activeBuffsList.appendChild(li);
    }
  }

  function renderMenu(snapshot) {
    const items = Array.isArray(snapshot?.filteredRecipes) ? snapshot.filteredRecipes : [];
    clearNode(menuList);
    if (items.length === 0) {
      menuList.appendChild(makeEl(doc, 'li', 'parity-chef-empty', 'No consumables match the current filter.'));
      return;
    }
    for (const item of items) {
      const li = makeEl(doc, 'li', 'parity-chef-menu-item');
      setData(li, 'role', 'menu-item');
      setData(li, 'recipeId', item.id);
      setData(li, 'kind', item.kind);

      const info = makeEl(doc, 'div', 'parity-chef-menu-info');
      const nameEl = makeEl(
        doc,
        'div',
        'parity-chef-item-name',
        `${item.name} [${item.category}] — Fill ${item.filling} | ${formatDuration(item.durationMs)}`,
      );
      const statsEl = makeEl(doc, 'div', 'parity-chef-item-stats', formatStats(item.stats));
      info.appendChild(nameEl);
      info.appendChild(statsEl);

      const btnLabel = item.kind === 'drink' ? 'Drink' : 'Eat';
      const btn = makeEl(doc, 'button', 'parity-chef-btn parity-chef-consume-btn', btnLabel);
      btn.type = 'button';
      setData(btn, 'role', 'consume-btn');
      setData(btn, 'recipeId', item.id);
      setData(btn, 'kind', item.kind);
      btn.addEventListener('click', () => {
        if (destroyed) return;
        const fn = item.kind === 'drink' ? runtime.consumeDrink : runtime.consumeFood;
        if (typeof fn !== 'function') return;
        const res = fn(item.id);
        if (res?.ok) {
          const replaced = Array.isArray(res.replacedBuffIds) && res.replacedBuffIds.length > 0
            ? ` (replaced ${res.replacedBuffIds.join(', ')})`
            : '';
          setStatus(`Consumed ${item.name}${replaced}.`, true);
        } else {
          setStatus(res?.error || `Could not consume ${item.name}.`, false);
        }
      });

      li.appendChild(info);
      li.appendChild(btn);
      menuList.appendChild(li);
    }
  }

  function renderRecipes(snapshot) {
    const recipes = Array.isArray(snapshot?.filteredRecipes) ? snapshot.filteredRecipes : [];
    clearNode(recipeList);
    if (recipes.length === 0) {
      recipeList.appendChild(makeEl(doc, 'li', 'parity-chef-empty', 'No recipes match the current filter.'));
      return;
    }
    for (const recipe of recipes) {
      const li = makeEl(doc, 'li', 'parity-chef-recipe-item');
      setData(li, 'role', 'recipe-item');
      setData(li, 'recipeId', recipe.id);

      const title = makeEl(
        doc,
        'div',
        'parity-chef-recipe-name',
        `${recipe.name} (${recipe.kind} / ${recipe.category}) — Diff ${recipe.craftDifficulty}, XP ${recipe.xp}`,
      );
      const meta = makeEl(
        doc,
        'div',
        'parity-chef-recipe-meta',
        `Skill: ${recipe.skillRequired} | Group: ${recipe.buffGroup} | Fill: ${recipe.filling} | Duration: ${formatDuration(recipe.durationMs)}`,
      );
      const stats = makeEl(doc, 'div', 'parity-chef-recipe-stats', `Effects: ${formatStats(recipe.stats)}`);
      const desc = recipe.description
        ? makeEl(doc, 'div', 'parity-chef-recipe-desc', recipe.description)
        : null;

      const ingList = makeEl(doc, 'ul', 'parity-chef-ingredient-list');
      const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
      for (const ing of ingredients) {
        const ingText = `${ing.slot}: ${ing.units}x ${ing.resourceClass} (OQ ${Math.round(ing.weightOQ * 100)}% / FL ${Math.round(ing.weightFL * 100)}% / PE ${Math.round(ing.weightPE * 100)}%)`;
        ingList.appendChild(makeEl(doc, 'li', 'parity-chef-ingredient-item', ingText));
      }

      li.appendChild(title);
      li.appendChild(meta);
      li.appendChild(stats);
      if (desc) li.appendChild(desc);
      li.appendChild(ingList);
      recipeList.appendChild(li);
    }
  }

  function syncFilterInputs(snapshot) {
    const f = snapshot?.filter;
    if (!f) return;
    for (const fc of [menuFilter, recipeFilter]) {
      if (String(fc.searchInput.value ?? '') !== f.query) {
        fc.searchInput.value = f.query;
      }
      if (String(fc.categorySelect.value ?? 'all') !== f.category) {
        fc.categorySelect.value = f.category;
      }
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? runtime.getSnapshot();
    if (!snap || typeof snap !== 'object') return;

    const stomach = snap.stomach ?? {};
    const foodVal = stomach.food ?? 0;
    const foodMax = stomach.foodMax ?? 100;
    const foodPct = stomach.foodPct ?? 0;
    const drinkVal = stomach.drink ?? 0;
    const drinkMax = stomach.drinkMax ?? 100;
    const drinkPct = stomach.drinkPct ?? 0;

    foodLabel.textContent = `Food: ${foodVal} / ${foodMax} (${foodPct}%)`;
    drinkLabel.textContent = `Drink: ${drinkVal} / ${drinkMax} (${drinkPct}%)`;
    setWidthPct(foodFill, foodPct);
    setWidthPct(drinkFill, drinkPct);
    setData(foodBarWrap, 'pct', foodPct);
    setData(drinkBarWrap, 'pct', drinkPct);

    reqCountEl.textContent = `Requests: ${snap.counts?.stomachRequests ?? 0}`;
    totalsEl.textContent = `Active Bonuses: ${formatStats(snap.activeTotals)}`;

    syncFilterInputs(snap);
    renderActiveBuffs(snap);
    renderMenu(snap);
    renderRecipes(snap);
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  update(runtime.getSnapshot());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    while (listenerRemovers.length > 0) {
      const remove = listenerRemovers.pop();
      remove();
    }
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
