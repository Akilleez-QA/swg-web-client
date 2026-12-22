// Pure-DOM tabbed SWG Source Chef Food, Drink & Spice Meal Loadout Planner panel.
// Strictly uses safe DOM APIs and textContent; zero unsafe HTML sinks.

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
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hours}h ${String(remMins).padStart(2, '0')}m`;
  }
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

function formatStats(stats) {
  if (!stats || typeof stats !== 'object') return 'None';
  const keys = Object.keys(stats).sort();
  if (keys.length === 0) return 'None';
  return keys
    .map((key) => {
      const val = stats[key];
      const sign = typeof val === 'number' && val > 0 ? '+' : '';
      return `${key}: ${sign}${val}`;
    })
    .join(', ');
}

const TABS = [
  { id: 'planner', label: 'Meal Planner' },
  { id: 'active', label: 'Active Buffs & Spice' },
  { id: 'plans', label: 'Saved Plans' },
];

const KIND_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'food', label: 'Food' },
  { id: 'drink', label: 'Drink' },
  { id: 'spice', label: 'Spice' },
];

export function mountChefSpiceRecipesPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountChefSpiceRecipesPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountChefSpiceRecipesPanel requires a valid runtime');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountChefSpiceRecipesPanel requires a DOM document');
  }

  const root = makeEl(doc, 'section', 'parity-chef-spice-panel');
  setData(root, 'parityFeature', 'chef-spice-recipes');
  root.setAttribute('data-parity-feature', 'chef-spice-recipes');
  root.setAttribute('aria-label', options.title || 'SWG Source Chef Meal & Spice Planner');

  const header = makeEl(doc, 'header', 'parity-chef-spice-header');
  const titleEl = makeEl(doc, 'h2', 'parity-chef-spice-title', options.title || 'Chef Meal & Spice Planner');
  const statusEl = makeEl(doc, 'div', 'parity-chef-spice-status', 'Ready');
  setData(statusEl, 'role', 'status-message');
  statusEl.setAttribute('aria-live', 'polite');
  header.appendChild(titleEl);
  header.appendChild(statusEl);

  const tabBar = makeEl(doc, 'div', 'parity-chef-spice-tabs');
  tabBar.setAttribute('role', 'tablist');

  const listenerRemovers = [];
  function bind(target, eventName, handler) {
    target.addEventListener(eventName, handler);
    listenerRemovers.push(() => {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    });
  }

  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'planner';
  let activeKindFilter = 'all';
  let destroyed = false;

  const tabButtons = new Map();
  const tabPanels = new Map();

  function setStatus(message, isError = false) {
    statusEl.textContent = String(message ?? '');
    setData(statusEl, 'state', isError ? 'error' : 'ok');
  }

  function applyTabState() {
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      const selected = tab.id === activeTab;
      if (btn) {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
        setData(btn, 'active', selected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !selected;
        setData(panel, 'active', selected ? 'true' : 'false');
      }
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'parity-chef-spice-tab', tab.label);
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

  // --- Tab 1: Meal Planner ---
  const plannerPanel = makeEl(doc, 'div', 'parity-chef-spice-tabpanel');
  plannerPanel.setAttribute('role', 'tabpanel');
  setData(plannerPanel, 'panel', 'planner');

  const stomachSummary = makeEl(doc, 'div', 'parity-chef-spice-stomach');
  const foodLabel = makeEl(doc, 'span', 'parity-chef-spice-label', 'Food: 0 / 100');
  setData(foodLabel, 'role', 'food-label');
  const foodTrack = makeEl(doc, 'div', 'parity-chef-spice-bar-track');
  const foodFill = makeEl(doc, 'div', 'parity-chef-spice-bar-fill');
  foodTrack.appendChild(foodFill);
  const drinkLabel = makeEl(doc, 'span', 'parity-chef-spice-label', 'Drink: 0 / 100');
  setData(drinkLabel, 'role', 'drink-label');
  const drinkTrack = makeEl(doc, 'div', 'parity-chef-spice-bar-track');
  const drinkFill = makeEl(doc, 'div', 'parity-chef-spice-bar-fill');
  drinkTrack.appendChild(drinkFill);
  const effLabel = makeEl(doc, 'div', 'parity-chef-spice-efficiency', 'Efficiency: 0.00 / stomach unit');
  setData(effLabel, 'role', 'efficiency-label');

  stomachSummary.appendChild(foodLabel);
  stomachSummary.appendChild(foodTrack);
  stomachSummary.appendChild(drinkLabel);
  stomachSummary.appendChild(drinkTrack);
  stomachSummary.appendChild(effLabel);

  const limitsRow = makeEl(doc, 'div', 'parity-chef-spice-limits');
  const maxFoodInput = makeEl(doc, 'input', 'parity-chef-spice-input');
  maxFoodInput.type = 'number';
  maxFoodInput.placeholder = 'Max Food';
  setData(maxFoodInput, 'role', 'max-food-input');
  const maxDrinkInput = makeEl(doc, 'input', 'parity-chef-spice-input');
  maxDrinkInput.type = 'number';
  maxDrinkInput.placeholder = 'Max Drink';
  setData(maxDrinkInput, 'role', 'max-drink-input');
  const applyLimitsBtn = makeEl(doc, 'button', 'parity-chef-spice-btn', 'Apply Limits');
  applyLimitsBtn.type = 'button';
  setData(applyLimitsBtn, 'role', 'apply-limits-btn');
  bind(applyLimitsBtn, 'click', () => {
    if (destroyed || typeof runtime.setStomachLimits !== 'function') return;
    const res = runtime.setStomachLimits({
      maxFood: Number(maxFoodInput.value),
      maxDrink: Number(maxDrinkInput.value),
    });
    if (!res.ok) setStatus(res.error || res.code, true);
    else setStatus(`Updated stomach caps: ${res.maxFood} / ${res.maxDrink}`);
    update();
  });
  limitsRow.appendChild(maxFoodInput);
  limitsRow.appendChild(maxDrinkInput);
  limitsRow.appendChild(applyLimitsBtn);

  const presetBar = makeEl(doc, 'div', 'parity-chef-spice-presets');
  setData(presetBar, 'role', 'preset-bar');

  const filterBar = makeEl(doc, 'div', 'parity-chef-spice-filters');
  for (const flt of KIND_FILTERS) {
    const btn = makeEl(doc, 'button', 'parity-chef-spice-filter', flt.label);
    btn.type = 'button';
    setData(btn, 'role', 'kind-filter');
    setData(btn, 'kind', flt.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeKindFilter = flt.id;
      update();
    });
    filterBar.appendChild(btn);
  }

  const catalogList = makeEl(doc, 'div', 'parity-chef-spice-catalog');
  setData(catalogList, 'role', 'catalog-list');

  plannerPanel.appendChild(stomachSummary);
  plannerPanel.appendChild(limitsRow);
  plannerPanel.appendChild(presetBar);
  plannerPanel.appendChild(filterBar);
  plannerPanel.appendChild(catalogList);

  // --- Tab 2: Active Buffs & Spice ---
  const activePanel = makeEl(doc, 'div', 'parity-chef-spice-tabpanel');
  activePanel.setAttribute('role', 'tabpanel');
  setData(activePanel, 'panel', 'active');

  const spiceCard = makeEl(doc, 'div', 'parity-chef-spice-state');
  setData(spiceCard, 'role', 'spice-state');
  const spiceTitle = makeEl(doc, 'h3', 'parity-chef-spice-subheading', 'Active Spice');
  const spiceStatus = makeEl(doc, 'div', 'parity-chef-spice-spice-phase', 'Phase: idle');
  setData(spiceStatus, 'role', 'spice-phase');
  const spiceStatsEl = makeEl(doc, 'div', 'parity-chef-spice-spice-stats', 'Stats: None');
  setData(spiceStatsEl, 'role', 'spice-stats');
  spiceCard.appendChild(spiceTitle);
  spiceCard.appendChild(spiceStatus);
  spiceCard.appendChild(spiceStatsEl);

  const coursesHeading = makeEl(doc, 'h3', 'parity-chef-spice-subheading', 'Active Courses');
  const coursesList = makeEl(doc, 'div', 'parity-chef-spice-courses');
  setData(coursesList, 'role', 'courses-list');

  const totalStatsEl = makeEl(doc, 'div', 'parity-chef-spice-total-stats', 'Combined Stats: None');
  setData(totalStatsEl, 'role', 'total-stats');

  activePanel.appendChild(spiceCard);
  activePanel.appendChild(coursesHeading);
  activePanel.appendChild(coursesList);
  activePanel.appendChild(totalStatsEl);

  // --- Tab 3: Saved Plans ---
  const plansPanel = makeEl(doc, 'div', 'parity-chef-spice-tabpanel');
  plansPanel.setAttribute('role', 'tabpanel');
  setData(plansPanel, 'panel', 'plans');

  const saveForm = makeEl(doc, 'div', 'parity-chef-spice-save-form');
  const planNameInput = makeEl(doc, 'input', 'parity-chef-spice-input');
  planNameInput.type = 'text';
  planNameInput.placeholder = 'Meal plan name';
  setData(planNameInput, 'role', 'plan-name-input');
  const savePlanBtn = makeEl(doc, 'button', 'parity-chef-spice-btn', 'Save Plan');
  savePlanBtn.type = 'button';
  setData(savePlanBtn, 'role', 'save-plan-btn');
  bind(savePlanBtn, 'click', () => {
    if (destroyed || typeof runtime.saveMealPlan !== 'function') return;
    const res = runtime.saveMealPlan(planNameInput.value);
    if (!res.ok) {
      setStatus(res.error || res.code, true);
    } else {
      setStatus(`Saved plan: ${res.plan.name}`);
      planNameInput.value = '';
    }
    update();
  });
  const planCapEl = makeEl(doc, 'span', 'parity-chef-spice-plan-cap', '0 / 24');
  setData(planCapEl, 'role', 'plan-cap');
  saveForm.appendChild(planNameInput);
  saveForm.appendChild(savePlanBtn);
  saveForm.appendChild(planCapEl);

  const savedPlansList = makeEl(doc, 'div', 'parity-chef-spice-saved-plans');
  setData(savedPlansList, 'role', 'saved-plans-list');

  plansPanel.appendChild(saveForm);
  plansPanel.appendChild(savedPlansList);

  tabPanels.set('planner', plannerPanel);
  tabPanels.set('active', activePanel);
  tabPanels.set('plans', plansPanel);

  root.appendChild(header);
  root.appendChild(tabBar);
  root.appendChild(plannerPanel);
  root.appendChild(activePanel);
  root.appendChild(plansPanel);
  container.appendChild(root);

  let dynamicRemovers = [];
  function clearDynamicListeners() {
    for (const removeFn of dynamicRemovers) removeFn();
    dynamicRemovers = [];
  }
  function bindDynamic(target, eventName, handler) {
    target.addEventListener(eventName, handler);
    dynamicRemovers.push(() => {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    });
  }

  function renderPresets(snap) {
    clearNode(presetBar);
    const presets = Array.isArray(snap.presets) ? snap.presets : [];
    for (const preset of presets) {
      const btn = makeEl(doc, 'button', 'parity-chef-spice-preset-btn', preset.label);
      btn.type = 'button';
      setData(btn, 'role', 'preset-btn');
      setData(btn, 'presetId', preset.id);
      setData(btn, 'active', snap.activePresetId === preset.id ? 'true' : 'false');
      bindDynamic(btn, 'click', () => {
        if (destroyed || typeof runtime.setRolePreset !== 'function') return;
        const res = runtime.setRolePreset(preset.id);
        if (!res.ok) setStatus(res.error || res.code, true);
        else setStatus(`Applied preset: ${res.label}`);
        update();
      });
      presetBar.appendChild(btn);
    }
  }

  function renderCatalog(snap) {
    clearNode(catalogList);
    const catalog = Array.isArray(snap.catalog) ? snap.catalog : [];
    const filtered = activeKindFilter === 'all'
      ? catalog
      : catalog.filter((item) => item.kind === activeKindFilter);

    for (const item of filtered) {
      const card = makeEl(doc, 'div', 'parity-chef-spice-item');
      setData(card, 'role', 'catalog-item');
      setData(card, 'itemId', item.id);
      setData(card, 'kind', item.kind);

      const title = makeEl(doc, 'strong', 'parity-chef-spice-item-name', item.name);
      const meta = makeEl(
        doc,
        'div',
        'parity-chef-spice-item-meta',
        item.kind === 'spice'
          ? `Spice | Boost ${formatDuration(item.boostDurationMs)} | Downer ${formatDuration(item.downerDurationMs)}`
          : `${item.kind} | Group: ${item.buffGroup} | Fill: ${item.filling} | Eff: ${item.efficiency}/u`,
      );
      const statsLine = makeEl(doc, 'div', 'parity-chef-spice-item-stats', formatStats(item.stats));

      const actionBtn = makeEl(
        doc,
        'button',
        'parity-chef-spice-btn',
        item.kind === 'spice' ? 'Apply Spice' : 'Consume',
      );
      actionBtn.type = 'button';
      setData(actionBtn, 'role', item.kind === 'spice' ? 'apply-spice-btn' : 'consume-btn');
      setData(actionBtn, 'itemId', item.id);
      bindDynamic(actionBtn, 'click', () => {
        if (destroyed) return;
        const res = item.kind === 'spice'
          ? (typeof runtime.applySpice === 'function' ? runtime.applySpice(item.id) : { ok: false, error: 'unavailable' })
          : (typeof runtime.consumeItem === 'function' ? runtime.consumeItem(item.id) : { ok: false, error: 'unavailable' });
        if (!res.ok) setStatus(res.error || res.code, true);
        else setStatus(`${item.kind === 'spice' ? 'Applied' : 'Consumed'}: ${item.name}`);
        update();
      });

      card.appendChild(title);
      card.appendChild(meta);
      card.appendChild(statsLine);
      card.appendChild(actionBtn);
      catalogList.appendChild(card);
    }
  }

  function renderActiveTab(snap) {
    const spice = snap.spice || { phase: 'idle', remainingMs: 0, activeStats: {} };
    if (spice.phase === 'idle') {
      spiceStatus.textContent = 'Phase: idle (No active spice)';
      spiceStatsEl.textContent = 'Stats: None';
    } else {
      spiceStatus.textContent = `Phase: ${spice.phase} | ${spice.name} | Remaining: ${formatDuration(spice.remainingMs)}`;
      spiceStatsEl.textContent = `Stats: ${formatStats(spice.activeStats)}`;
    }

    clearNode(coursesList);
    const activeCourses = Array.isArray(snap.activeCourses) ? snap.activeCourses : [];
    if (activeCourses.length === 0) {
      coursesList.appendChild(makeEl(doc, 'div', 'parity-chef-spice-empty', 'No active courses consumed.'));
    } else {
      for (const course of activeCourses) {
        const row = makeEl(doc, 'div', 'parity-chef-spice-course');
        setData(row, 'role', 'active-course');
        setData(row, 'courseId', course.courseId);

        const info = makeEl(
          doc,
          'div',
          'parity-chef-spice-course-info',
          `${course.name} (${course.kind}, ${course.buffGroup}) | Fill: ${course.filling} | Eff: ${course.efficiency}/u | ${formatDuration(course.remainingMs)}`,
        );
        const removeBtn = makeEl(doc, 'button', 'parity-chef-spice-btn', 'Remove');
        removeBtn.type = 'button';
        setData(removeBtn, 'role', 'remove-course-btn');
        setData(removeBtn, 'courseId', course.courseId);
        bindDynamic(removeBtn, 'click', () => {
          if (destroyed || typeof runtime.removeCourse !== 'function') return;
          const res = runtime.removeCourse(course.courseId);
          if (!res.ok) setStatus(res.error || res.code, true);
          else setStatus(`Removed course: ${course.name}`);
          update();
        });

        row.appendChild(info);
        row.appendChild(removeBtn);
        coursesList.appendChild(row);
      }
    }

    totalStatsEl.textContent = `Combined Stats: ${formatStats(snap.totalStats)}`;
  }

  function renderPlansTab(snap) {
    const plans = Array.isArray(snap.savedPlans) ? snap.savedPlans : [];
    const cap = Number.isInteger(snap.maxSavedPlans) ? snap.maxSavedPlans : 24;
    planCapEl.textContent = `${plans.length} / ${cap}`;

    clearNode(savedPlansList);
    if (plans.length === 0) {
      savedPlansList.appendChild(makeEl(doc, 'div', 'parity-chef-spice-empty', 'No saved meal plans.'));
      return;
    }

    for (const plan of plans) {
      const card = makeEl(doc, 'div', 'parity-chef-spice-plan-card');
      setData(card, 'role', 'saved-plan');
      setData(card, 'planId', plan.planId);

      const nameEl = makeEl(doc, 'strong', 'parity-chef-spice-plan-name', plan.name);
      const summaryEl = makeEl(
        doc,
        'div',
        'parity-chef-spice-plan-meta',
        `Courses: ${plan.itemIds.length} | Food: ${plan.foodUsed}/${plan.maxFood} | Drink: ${plan.drinkUsed}/${plan.maxDrink} | Eff: ${plan.overallEfficiency}/u`,
      );
      const deleteBtn = makeEl(doc, 'button', 'parity-chef-spice-btn', 'Delete');
      deleteBtn.type = 'button';
      setData(deleteBtn, 'role', 'delete-plan-btn');
      setData(deleteBtn, 'planId', plan.planId);
      bindDynamic(deleteBtn, 'click', () => {
        if (destroyed || typeof runtime.deleteMealPlan !== 'function') return;
        const res = runtime.deleteMealPlan(plan.planId);
        if (!res.ok) setStatus(res.error || res.code, true);
        else setStatus(`Deleted plan: ${plan.name}`);
        update();
      });

      card.appendChild(nameEl);
      card.appendChild(summaryEl);
      card.appendChild(deleteBtn);
      savedPlansList.appendChild(card);
    }
  }

  function update() {
    if (destroyed) return;
    clearDynamicListeners();
    const snap = runtime.getSnapshot();
    const stomach = snap.stomach || { foodUsed: 0, maxFood: 100, foodPercent: 0, drinkUsed: 0, maxDrink: 100, drinkPercent: 0 };
    foodLabel.textContent = `Food: ${stomach.foodUsed} / ${stomach.maxFood} (${stomach.foodPercent}%)`;
    setWidthPct(foodFill, stomach.foodPercent);
    drinkLabel.textContent = `Drink: ${stomach.drinkUsed} / ${stomach.maxDrink} (${stomach.drinkPercent}%)`;
    setWidthPct(drinkFill, stomach.drinkPercent);
    const eff = snap.efficiency || { overallEfficiency: 0, mealBuffValue: 0 };
    effLabel.textContent = `Efficiency: ${eff.overallEfficiency} / stomach unit (Value: ${eff.mealBuffValue})`;

    if (maxFoodInput.value === '') maxFoodInput.value = String(stomach.maxFood);
    if (maxDrinkInput.value === '') maxDrinkInput.value = String(stomach.maxDrink);

    renderPresets(snap);
    renderCatalog(snap);
    renderActiveTab(snap);
    renderPlansTab(snap);
    applyTabState();
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe(() => {
      if (!destroyed) update();
    })
    : () => {};

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    for (const removeFn of listenerRemovers) removeFn();
    listenerRemovers.length = 0;
    try {
      unsubscribe();
    } catch {
      // Idempotent teardown.
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  update();

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
