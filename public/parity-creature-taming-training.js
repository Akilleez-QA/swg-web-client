// Pure-DOM Creature Taming, Training & Happiness Gauges panel.
// Zero external dependencies, zero unsafe HTML/script sinks, works in both real
// browsers and minimal mock DOM environments.

const TABS = [
  { id: 'taming', label: 'Wild Taming' },
  { id: 'care', label: 'Pet Care' },
  { id: 'training', label: 'Command Training' },
];

const GAUGE_META = [
  { key: 'loyalty', label: 'Loyalty' },
  { key: 'happiness', label: 'Happiness' },
  { key: 'vitality', label: 'Vitality' },
  { key: 'hunger', label: 'Hunger' },
  { key: 'energy', label: 'Energy' },
];

const DEFAULT_FOODS = [
  { key: 'meat', label: 'Meat' },
  { key: 'fruit', label: 'Fruit' },
  { key: 'veggie', label: 'Veggie' },
  { key: 'treat', label: 'Treat' },
  { key: 'kibble', label: 'Kibble' },
];

const DEFAULT_TRICKS = [
  { key: 'sit', label: 'Sit' },
  { key: 'speak', label: 'Speak' },
  { key: 'rollover', label: 'Rollover' },
  { key: 'spin', label: 'Spin' },
  { key: 'salute', label: 'Salute' },
  { key: 'dance', label: 'Dance' },
];

const DEFAULT_COMMANDS = [
  'follow',
  'stay',
  'guard',
  'attack',
  'patrol',
  'followOther',
  'store',
  'friend',
  'trick1',
  'trick2',
  'group',
  'transfer',
  'release',
];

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

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function num(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function pct(value) {
  const v = num(value, 0);
  if (v < 0) return 0;
  if (v > 100) return 100;
  return Math.round(v * 100) / 100;
}

function ensureDataset(node) {
  if (!node.dataset) node.dataset = {};
  return node.dataset;
}

export function mountCreatureTamingTrainingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCreatureTamingTrainingPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCreatureTamingTrainingPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountCreatureTamingTrainingPanel requires a creature-taming-training runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'taming';
  let activePetId = null;
  let selectedCmd = DEFAULT_COMMANDS[0];
  let latestSnapshot = null;
  const staticListeners = [];
  const dynamicListeners = new Map();

  function trackStatic(node, event, handler) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      staticListeners.push({ node, event, handler });
    }
  }

  function clearDynamic(scope) {
    const list = dynamicListeners.get(scope);
    if (!list) return;
    for (const item of list) {
      item.node.removeEventListener?.(item.event, item.handler);
    }
    list.length = 0;
  }

  function trackDynamic(scope, node, event, handler) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    let list = dynamicListeners.get(scope);
    if (!list) {
      list = [];
      dynamicListeners.set(scope, list);
    }
    list.push({ node, event, handler });
  }

  function resolvePet(snapshot) {
    const pets = Array.isArray(snapshot?.pets) ? snapshot.pets : [];
    if (activePetId) {
      const match = pets.find((p) => p.id === activePetId);
      if (match) return match;
    }
    if (snapshot?.selectedPet) return snapshot.selectedPet;
    return pets[0] ?? null;
  }

  const root = makeEl(doc, 'section', 'parity-creature-taming-training-panel');
  ensureDataset(root).parityFeature = 'creature-taming-training';

  // Header
  const header = makeEl(doc, 'header', 'pctt-header');
  header.appendChild(makeEl(doc, 'h2', 'pctt-title', options.title ?? 'Creature Taming & Training'));
  const statusEl = makeEl(doc, 'span', 'pctt-status', 'CH Lv 0 | Pets 0/0');
  header.appendChild(statusEl);
  root.appendChild(header);

  // Feedback bar
  const feedbackEl = makeEl(doc, 'div', 'pctt-feedback', '');
  root.appendChild(feedbackEl);

  function setFeedback(text, isError = false) {
    feedbackEl.textContent = String(text ?? '');
    ensureDataset(feedbackEl).kind = isError ? 'error' : 'info';
  }

  // Tab bar
  const tablist = makeEl(doc, 'div', 'pctt-tablist');
  setAttr(tablist, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function selectTab(tabId) {
    if (destroyed || !tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const panel = tabPanels.get(tab.id);
      const selected = tab.id === activeTab;
      if (btn) {
        setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
        ensureDataset(btn).active = selected ? 'true' : 'false';
      }
      if (panel) {
        panel.hidden = !selected;
        ensureDataset(panel).active = selected ? 'true' : 'false';
      }
    }
  }

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pctt-tab', tab.label);
    btn.type = 'button';
    ensureDataset(btn).tab = tab.id;
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    trackStatic(btn, 'click', () => selectTab(tab.id));
    tabButtons.set(tab.id, btn);
    tablist.appendChild(btn);

    const panel = makeEl(doc, 'div', `pctt-tabpanel pctt-panel-${tab.id}`);
    const pds = ensureDataset(panel);
    pds.tabpanel = tab.id;
    pds.active = tab.id === activeTab ? 'true' : 'false';
    setAttr(panel, 'role', 'tabpanel');
    panel.hidden = tab.id !== activeTab;
    tabPanels.set(tab.id, panel);
  }

  root.appendChild(tablist);
  for (const tab of TABS) {
    root.appendChild(tabPanels.get(tab.id));
  }

  // --- Tab 1: Wild Taming ---
  const tamingPanel = tabPanels.get('taming');
  const wildCardEl = makeEl(doc, 'div', 'pctt-wild-card');
  ensureDataset(wildCardEl).role = 'wild-target';
  const wildNameEl = makeEl(doc, 'div', 'pctt-wild-name', 'No wild creature targeted.');
  const wildMetaEl = makeEl(doc, 'div', 'pctt-wild-meta', '');
  wildCardEl.appendChild(wildNameEl);
  wildCardEl.appendChild(wildMetaEl);

  const tameControls = makeEl(doc, 'div', 'pctt-tame-controls');
  const skillBonusInput = makeEl(doc, 'input', 'pctt-skill-bonus');
  skillBonusInput.type = 'number';
  skillBonusInput.value = '0';
  ensureDataset(skillBonusInput).field = 'skillBonus';
  const tameBtn = makeEl(doc, 'button', 'pctt-btn-tame', 'Attempt Tame');
  tameBtn.type = 'button';
  ensureDataset(tameBtn).action = 'tame';
  tameControls.appendChild(skillBonusInput);
  tameControls.appendChild(tameBtn);

  const outcomeEl = makeEl(doc, 'div', 'pctt-tame-outcome', '');
  ensureDataset(outcomeEl).role = 'tame-outcome';
  const historyListEl = makeEl(doc, 'ul', 'pctt-history-list');

  tamingPanel.appendChild(wildCardEl);
  tamingPanel.appendChild(tameControls);
  tamingPanel.appendChild(outcomeEl);
  tamingPanel.appendChild(historyListEl);

  trackStatic(tameBtn, 'click', () => {
    if (destroyed || typeof runtime.attemptTame !== 'function') return;
    const target = latestSnapshot?.wildTarget;
    if (!target) {
      setFeedback('Target a wild creature first.', true);
      return;
    }
    const parsedBonus = Number(skillBonusInput.value);
    const skillBonus = Number.isFinite(parsedBonus) ? parsedBonus : 0;
    const res = runtime.attemptTame(target.id, skillBonus);
    if (!res?.ok) {
      setFeedback(res?.error ?? 'Tame attempt rejected.', true);
      return;
    }
    setFeedback(`Tame outcome: ${res.outcome} (${num(res.chance)}% chance).`, res.outcome === 'aggro');
  });

  // --- Tab 2: Pet Care ---
  const carePanel = tabPanels.get('care');
  const petListEl = makeEl(doc, 'ul', 'pctt-pet-list');
  const activePetHeaderEl = makeEl(doc, 'div', 'pctt-pet-header', 'No tamed pets yet.');
  const renameRow = makeEl(doc, 'div', 'pctt-rename-row');
  const renameInput = makeEl(doc, 'input', 'pctt-rename-input');
  renameInput.type = 'text';
  renameInput.placeholder = 'New pet name';
  ensureDataset(renameInput).field = 'rename';
  const renameBtn = makeEl(doc, 'button', 'pctt-btn-rename', 'Rename');
  renameBtn.type = 'button';
  ensureDataset(renameBtn).action = 'rename';
  renameRow.appendChild(renameInput);
  renameRow.appendChild(renameBtn);

  const gaugesEl = makeEl(doc, 'div', 'pctt-gauges');
  const foodsEl = makeEl(doc, 'div', 'pctt-foods');
  const tricksEl = makeEl(doc, 'div', 'pctt-tricks');

  carePanel.appendChild(petListEl);
  carePanel.appendChild(activePetHeaderEl);
  carePanel.appendChild(renameRow);
  carePanel.appendChild(gaugesEl);
  carePanel.appendChild(foodsEl);
  carePanel.appendChild(tricksEl);

  trackStatic(renameBtn, 'click', () => {
    if (destroyed || typeof runtime.setPetName !== 'function') return;
    const pet = resolvePet(latestSnapshot);
    if (!pet) {
      setFeedback('Select a pet to rename.', true);
      return;
    }
    const res = runtime.setPetName(pet.id, renameInput.value ?? '');
    if (!res?.ok) {
      setFeedback(res?.error ?? 'Rename failed.', true);
      return;
    }
    renameInput.value = '';
    setFeedback(`Renamed pet to ${res.pet?.name ?? ''}.`);
  });

  // --- Tab 3: Command Training ---
  const trainingPanel = tabPanels.get('training');
  const slotCounterEl = makeEl(doc, 'div', 'pctt-slot-counter', 'Command Slots: 0 / 0');
  const cmdButtonsEl = makeEl(doc, 'div', 'pctt-cmd-buttons');
  const trainForm = makeEl(doc, 'div', 'pctt-train-form');
  const phraseInput = makeEl(doc, 'input', 'pctt-phrase-input');
  phraseInput.type = 'text';
  phraseInput.placeholder = 'Training phrase';
  ensureDataset(phraseInput).field = 'phrase';
  const trainBtn = makeEl(doc, 'button', 'pctt-btn-train', 'Train Command');
  trainBtn.type = 'button';
  ensureDataset(trainBtn).action = 'train';
  trainForm.appendChild(phraseInput);
  trainForm.appendChild(trainBtn);
  const trainedListEl = makeEl(doc, 'ul', 'pctt-trained-list');

  trainingPanel.appendChild(slotCounterEl);
  trainingPanel.appendChild(cmdButtonsEl);
  trainingPanel.appendChild(trainForm);
  trainingPanel.appendChild(trainedListEl);

  trackStatic(trainBtn, 'click', () => {
    if (destroyed || typeof runtime.trainCommand !== 'function') return;
    const pet = resolvePet(latestSnapshot);
    if (!pet) {
      setFeedback('Tame a pet before training commands.', true);
      return;
    }
    const res = runtime.trainCommand(pet.id, selectedCmd, phraseInput.value ?? '');
    if (!res?.ok) {
      setFeedback(res?.error ?? 'Training failed.', true);
      return;
    }
    phraseInput.value = '';
    setFeedback(`Trained ${res.cmd} -> "${res.phrase}".`);
  });

  function renderTaming(snapshot) {
    statusEl.textContent = `CH Lv ${num(snapshot.chLevel)} | Pets ${num(snapshot.petCount)}/${num(snapshot.maxStoredPets)}`;
    const target = snapshot.wildTarget;
    if (!target) {
      wildNameEl.textContent = 'No wild creature targeted.';
      wildMetaEl.textContent = '';
      tameBtn.disabled = true;
    } else {
      wildNameEl.textContent = `${target.name} (CL ${num(target.level)})`;
      wildMetaEl.textContent = `Species: ${target.species} | Diet: ${target.diet} | Ferocity: ${num(target.ferocity)} | Status: ${target.status} | Attempts: ${num(target.attempts)}/${num(target.maxAttempts, 5)} | Tag: ${target.objectTag ?? 'OERC'}`;
      tameBtn.disabled = Boolean(target.tamed || target.aggro || target.status === 'fled' || !target.isBaby);
    }

    const last = snapshot.lastTameResult;
    outcomeEl.textContent = last
      ? `Last attempt: ${last.outcome} (${num(last.chance)}% chance, attempt #${num(last.attempt)})`
      : 'No taming attempts yet.';
    ensureDataset(outcomeEl).outcome = last?.outcome ?? 'none';

    clearNode(historyListEl);
    const history = Array.isArray(snapshot.history) ? snapshot.history : [];
    if (history.length === 0) {
      historyListEl.appendChild(makeEl(doc, 'li', 'pctt-empty', 'No activity yet.'));
    } else {
      for (const entry of history.slice(0, 8)) {
        historyListEl.appendChild(makeEl(doc, 'li', 'pctt-history-item', entry.message ?? ''));
      }
    }
  }

  function renderCare(snapshot) {
    clearDynamic('care');
    clearNode(petListEl);
    const pets = Array.isArray(snapshot.pets) ? snapshot.pets : [];
    const activePet = resolvePet(snapshot);
    activePetId = activePet ? activePet.id : null;

    if (pets.length === 0) {
      petListEl.appendChild(makeEl(doc, 'li', 'pctt-empty', 'No tamed pets yet.'));
    } else {
      for (const pet of pets) {
        const li = makeEl(doc, 'li', 'pctt-pet-item');
        const btn = makeEl(
          doc,
          'button',
          'pctt-pet-select',
          `${pet.name} (CL ${num(pet.level)})`,
        );
        btn.type = 'button';
        const bds = ensureDataset(btn);
        bds.petId = pet.id;
        bds.selected = pet.id === activePetId ? 'true' : 'false';
        trackDynamic('care', btn, 'click', () => {
          if (destroyed) return;
          activePetId = pet.id;
          if (latestSnapshot) {
            renderCare(latestSnapshot);
            renderTraining(latestSnapshot);
          }
        });
        li.appendChild(btn);
        petListEl.appendChild(li);
      }
    }

    clearNode(gaugesEl);
    clearNode(foodsEl);
    clearNode(tricksEl);

    if (!activePet) {
      activePetHeaderEl.textContent = 'No tamed pet selected.';
      renameBtn.disabled = true;
      return;
    }

    activePetHeaderEl.textContent = `${activePet.name} | CL ${num(activePet.level)} | Mood: ${activePet.mood ?? 'content'} | Loyalty: ${activePet.loyaltyTier ?? 'cooperative'} | XP: ${num(activePet.xp)}`;
    renameBtn.disabled = false;

    const gauges = activePet.gauges ?? {};
    for (const meta of GAUGE_META) {
      const value = pct(gauges[meta.key]);
      const row = makeEl(doc, 'div', `pctt-gauge-row pctt-gauge-${meta.key}`);
      ensureDataset(row).gauge = meta.key;

      const label = makeEl(doc, 'span', 'pctt-gauge-label', `${meta.label}: ${value}%`);
      const bar = makeEl(doc, 'div', 'pctt-gauge-bar');
      setAttr(bar, 'role', 'progressbar');
      setAttr(bar, 'aria-label', meta.label);
      setAttr(bar, 'aria-valuemin', '0');
      setAttr(bar, 'aria-valuemax', '100');
      setAttr(bar, 'aria-valuenow', String(value));
      ensureDataset(bar).gauge = meta.key;

      const fill = makeEl(doc, 'div', 'pctt-gauge-fill');
      if (fill.style) fill.style.width = `${value}%`;
      bar.appendChild(fill);
      row.appendChild(label);
      row.appendChild(bar);
      gaugesEl.appendChild(row);
    }

    const foods = Array.isArray(snapshot.availableFoods) && snapshot.availableFoods.length > 0
      ? snapshot.availableFoods
      : DEFAULT_FOODS;
    for (const food of foods) {
      const btn = makeEl(doc, 'button', 'pctt-btn-food', `Feed ${food.label}`);
      btn.type = 'button';
      const fds = ensureDataset(btn);
      fds.action = 'feed';
      fds.food = food.key;
      trackDynamic('care', btn, 'click', () => {
        if (destroyed || typeof runtime.feedPet !== 'function') return;
        const res = runtime.feedPet(activePet.id, food.key);
        if (!res?.ok) setFeedback(res?.error ?? 'Feed failed.', true);
        else setFeedback(`Fed ${activePet.name} ${food.label}.`);
      });
      foodsEl.appendChild(btn);
    }

    const tricks = Array.isArray(snapshot.availableTricks) && snapshot.availableTricks.length > 0
      ? snapshot.availableTricks
      : DEFAULT_TRICKS;
    for (const trick of tricks) {
      const btn = makeEl(doc, 'button', 'pctt-btn-trick', trick.label);
      btn.type = 'button';
      const tds = ensureDataset(btn);
      tds.action = 'trick';
      tds.trick = trick.key;
      trackDynamic('care', btn, 'click', () => {
        if (destroyed || typeof runtime.playTrick !== 'function') return;
        const res = runtime.playTrick(activePet.id, trick.key);
        if (!res?.ok) setFeedback(res?.error ?? 'Trick failed.', true);
        else setFeedback(`${activePet.name} performed ${trick.label}!`);
      });
      tricksEl.appendChild(btn);
    }
  }

  function renderTraining(snapshot) {
    clearDynamic('training');
    clearNode(cmdButtonsEl);
    clearNode(trainedListEl);

    const activePet = resolvePet(snapshot);
    const commands = Array.isArray(snapshot.availableCommands) && snapshot.availableCommands.length > 0
      ? snapshot.availableCommands
      : DEFAULT_COMMANDS;
    if (!commands.includes(selectedCmd)) {
      selectedCmd = commands[0];
    }

    for (const cmd of commands) {
      const btn = makeEl(doc, 'button', 'pctt-btn-cmd', cmd);
      btn.type = 'button';
      const cds = ensureDataset(btn);
      cds.cmd = cmd;
      cds.selected = cmd === selectedCmd ? 'true' : 'false';
      trackDynamic('training', btn, 'click', () => {
        if (destroyed) return;
        selectedCmd = cmd;
        if (latestSnapshot) renderTraining(latestSnapshot);
      });
      cmdButtonsEl.appendChild(btn);
    }

    if (!activePet) {
      slotCounterEl.textContent = `Command Slots: 0 / ${num(snapshot.maxCommandSlots, 8)}`;
      trainBtn.disabled = true;
      trainedListEl.appendChild(makeEl(doc, 'li', 'pctt-empty', 'No pet selected for training.'));
      return;
    }

    const trained = Array.isArray(activePet.commands) ? activePet.commands : [];
    slotCounterEl.textContent = `Command Slots: ${trained.length} / ${num(activePet.maxCommandSlots, 8)}`;
    trainBtn.disabled = false;

    if (trained.length === 0) {
      trainedListEl.appendChild(makeEl(doc, 'li', 'pctt-empty', 'No commands trained yet.'));
    } else {
      for (const entry of trained) {
        const li = makeEl(doc, 'li', 'pctt-trained-item', `${entry.cmd} -> "${entry.phrase}"`);
        ensureDataset(li).cmd = entry.cmd;
        trainedListEl.appendChild(li);
      }
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    latestSnapshot = snapshot;
    renderTaming(snapshot);
    renderCare(snapshot);
    renderTraining(snapshot);
  }

  container.appendChild(root);
  const unsubscribe = typeof runtime.subscribe === 'function' ? runtime.subscribe(update) : null;
  update(runtime.getSnapshot());
  selectTab(activeTab);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    for (const item of staticListeners) {
      item.node.removeEventListener?.(item.event, item.handler);
    }
    staticListeners.length = 0;
    for (const scope of dynamicListeners.keys()) {
      clearDynamic(scope);
    }
    dynamicListeners.clear();
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
