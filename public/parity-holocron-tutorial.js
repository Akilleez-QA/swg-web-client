// Pure-DOM Holocron, Newbie Tutorial & Cutscene Director panel.
// Zero external dependencies, zero Node-only APIs, textContent-only safe DOM.

const TABS = Object.freeze([
  Object.freeze({ id: 'holocron', label: 'Holocron' }),
  Object.freeze({ id: 'tutorial', label: 'Tutorial Steps' }),
  Object.freeze({ id: 'hud', label: 'HUD Guides' }),
  Object.freeze({ id: 'cutscenes', label: 'Cutscenes' }),
]);

const DEFAULT_HUD_NAMES = Object.freeze(['chatbox', 'hambar', 'toolbar', 'buttonbar']);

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

function formatNumber(n) {
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountHolocronTutorialPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountHolocronTutorialPanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountHolocronTutorialPanel requires a valid DOM document');
  }

  const onSendPacket = typeof options.onSendPacket === 'function' ? options.onSendPacket : null;
  const persistentBindings = [];
  const dynamicBindings = [];
  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'holocron';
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

  const root = makeEl(doc, 'section', 'parity-holocron-tutorial-panel');
  setData(root, 'parityFeature', 'holocron-tutorial');
  root.setAttribute?.('data-parity-feature', 'holocron-tutorial');
  root.setAttribute?.('aria-label', 'Holocron and Tutorial Director');

  // --- Header ---
  const header = makeEl(doc, 'header', 'pht-header');
  const titleEl = makeEl(doc, 'h2', 'pht-title', options.title ?? 'Holocron & Tutorial');
  const badgesRow = makeEl(doc, 'div', 'pht-header-badges');

  const holocronBadge = makeEl(doc, 'span', 'pht-badge pht-holocron-badge', 'Holocron: Closed');
  setData(holocronBadge, 'role', 'holocron-badge');

  const highlightCountBadge = makeEl(doc, 'span', 'pht-badge pht-highlight-count', '0 highlights');
  setData(highlightCountBadge, 'role', 'highlight-count-badge');

  const cutsceneBadge = makeEl(doc, 'span', 'pht-badge pht-cutscene-badge', 'No cutscene');
  setData(cutsceneBadge, 'role', 'cutscene-badge');

  badgesRow.appendChild(holocronBadge);
  badgesRow.appendChild(highlightCountBadge);
  badgesRow.appendChild(cutsceneBadge);
  header.appendChild(titleEl);
  header.appendChild(badgesRow);
  root.appendChild(header);

  // --- Tabs ---
  const tabList = makeEl(doc, 'div', 'pht-tablist');
  tabList.setAttribute?.('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pht-tab-btn', tab.label);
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

  const errorBanner = makeEl(doc, 'div', 'pht-error', '');
  setData(errorBanner, 'role', 'error');
  errorBanner.hidden = true;
  root.appendChild(errorBanner);

  function showError(message) {
    if (!message) {
      errorBanner.textContent = '';
      errorBanner.hidden = true;
      return;
    }
    errorBanner.textContent = String(message);
    errorBanner.hidden = false;
  }

  // --- Tab 1: Holocron ---
  const holocronPanel = makeEl(doc, 'div', 'pht-tabpanel pht-panel-holocron');
  holocronPanel.setAttribute?.('role', 'tabpanel');
  setData(holocronPanel, 'panel', 'holocron');

  const holocronStateEl = makeEl(doc, 'p', 'pht-holocron-state', 'Closed');
  setData(holocronStateEl, 'role', 'holocron-state');

  const holocronControls = makeEl(doc, 'div', 'pht-controls');
  const pageInput = makeEl(doc, 'input', 'pht-input pht-page-input');
  pageInput.type = 'text';
  pageInput.placeholder = 'welcome_page';
  setData(pageInput, 'role', 'holocron-page-input');

  const openPageBtn = makeEl(doc, 'button', 'pht-btn pht-open-page-btn', 'Open Page');
  openPageBtn.type = 'button';
  setData(openPageBtn, 'action', 'open-page');

  const closeHolocronBtn = makeEl(doc, 'button', 'pht-btn pht-close-btn', 'Close');
  closeHolocronBtn.type = 'button';
  setData(closeHolocronBtn, 'action', 'close-holocron');

  holocronControls.appendChild(pageInput);
  holocronControls.appendChild(openPageBtn);
  holocronControls.appendChild(closeHolocronBtn);

  const holocronHistoryTitle = makeEl(doc, 'h3', 'pht-subheading', 'Page History');
  const holocronHistoryList = makeEl(doc, 'ul', 'pht-list');
  setData(holocronHistoryList, 'role', 'holocron-history');

  holocronPanel.appendChild(holocronStateEl);
  holocronPanel.appendChild(holocronControls);
  holocronPanel.appendChild(holocronHistoryTitle);
  holocronPanel.appendChild(holocronHistoryList);
  tabPanels.set('holocron', holocronPanel);
  root.appendChild(holocronPanel);

  // --- Tab 2: Tutorial Steps ---
  const tutorialPanel = makeEl(doc, 'div', 'pht-tabpanel pht-panel-tutorial');
  tutorialPanel.setAttribute?.('role', 'tabpanel');
  setData(tutorialPanel, 'panel', 'tutorial');

  const lastRequestEl = makeEl(doc, 'p', 'pht-last-request', 'Last request: none');
  setData(lastRequestEl, 'role', 'last-request');

  const tutorialControls = makeEl(doc, 'div', 'pht-controls');
  const requestInput = makeEl(doc, 'input', 'pht-input pht-request-input');
  requestInput.type = 'text';
  requestInput.placeholder = 'tutorial_request_id';
  setData(requestInput, 'role', 'tutorial-request-input');

  const requestBtn = makeEl(doc, 'button', 'pht-btn pht-request-btn', 'Request');
  requestBtn.type = 'button';
  setData(requestBtn, 'action', 'request-tutorial');

  tutorialControls.appendChild(requestInput);
  tutorialControls.appendChild(requestBtn);

  const stepsTitle = makeEl(doc, 'h3', 'pht-subheading', 'Tutorial Steps');
  const stepsList = makeEl(doc, 'ul', 'pht-list');
  setData(stepsList, 'role', 'tutorial-steps');

  const toolbarTitle = makeEl(doc, 'h3', 'pht-subheading', 'Toolbar Assignments');
  const toolbarList = makeEl(doc, 'ul', 'pht-list');
  setData(toolbarList, 'role', 'toolbar-assignments');

  tutorialPanel.appendChild(lastRequestEl);
  tutorialPanel.appendChild(tutorialControls);
  tutorialPanel.appendChild(stepsTitle);
  tutorialPanel.appendChild(stepsList);
  tutorialPanel.appendChild(toolbarTitle);
  tutorialPanel.appendChild(toolbarList);
  tabPanels.set('tutorial', tutorialPanel);
  root.appendChild(tutorialPanel);

  // --- Tab 3: HUD Guides ---
  const hudPanel = makeEl(doc, 'div', 'pht-tabpanel pht-panel-hud');
  hudPanel.setAttribute?.('role', 'tabpanel');
  setData(hudPanel, 'panel', 'hud');

  const hudTitle = makeEl(doc, 'h3', 'pht-subheading', 'HUD Elements');
  const hudList = makeEl(doc, 'ul', 'pht-list');
  setData(hudList, 'role', 'hud-elements');

  const highlightsTitle = makeEl(doc, 'h3', 'pht-subheading', 'Active Highlights');
  const highlightsList = makeEl(doc, 'div', 'pht-highlight-badges');
  setData(highlightsList, 'role', 'highlight-badges');

  const transformTitle = makeEl(doc, 'h3', 'pht-subheading', 'Debug Transform');
  const transformEl = makeEl(doc, 'p', 'pht-debug-transform', 'None');
  setData(transformEl, 'role', 'debug-transform');

  hudPanel.appendChild(hudTitle);
  hudPanel.appendChild(hudList);
  hudPanel.appendChild(highlightsTitle);
  hudPanel.appendChild(highlightsList);
  hudPanel.appendChild(transformTitle);
  hudPanel.appendChild(transformEl);
  tabPanels.set('hud', hudPanel);
  root.appendChild(hudPanel);

  // --- Tab 4: Cutscenes ---
  const cutscenePanel = makeEl(doc, 'div', 'pht-tabpanel pht-panel-cutscenes');
  cutscenePanel.setAttribute?.('role', 'tabpanel');
  setData(cutscenePanel, 'panel', 'cutscenes');

  const activeCutsceneEl = makeEl(doc, 'p', 'pht-active-cutscene', 'Active: none');
  setData(activeCutsceneEl, 'role', 'active-cutscene');

  const cutsceneControls = makeEl(doc, 'div', 'pht-controls');
  const skipCutsceneBtn = makeEl(doc, 'button', 'pht-btn pht-skip-btn', 'Skip Cutscene');
  skipCutsceneBtn.type = 'button';
  setData(skipCutsceneBtn, 'action', 'skip-cutscene');
  cutsceneControls.appendChild(skipCutsceneBtn);

  const cutsceneStatsEl = makeEl(doc, 'p', 'pht-cutscene-stats', 'Played: 0 | Skipped: 0 | Dropped: 0');
  setData(cutsceneStatsEl, 'role', 'cutscene-stats');

  const queueTitle = makeEl(doc, 'h3', 'pht-subheading', 'Queue');
  const queueList = makeEl(doc, 'ul', 'pht-list');
  setData(queueList, 'role', 'cutscene-queue');

  const historyTitle = makeEl(doc, 'h3', 'pht-subheading', 'Cutscene History');
  const historyList = makeEl(doc, 'ul', 'pht-list');
  setData(historyList, 'role', 'cutscene-history');

  cutscenePanel.appendChild(activeCutsceneEl);
  cutscenePanel.appendChild(cutsceneControls);
  cutscenePanel.appendChild(cutsceneStatsEl);
  cutscenePanel.appendChild(queueTitle);
  cutscenePanel.appendChild(queueList);
  cutscenePanel.appendChild(historyTitle);
  cutscenePanel.appendChild(historyList);
  tabPanels.set('cutscenes', cutscenePanel);
  root.appendChild(cutscenePanel);

  function applyTabVisibility() {
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      btn.setAttribute?.('aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels.entries()) {
      const visible = id === activeTab;
      panel.hidden = !visible;
      panel.setAttribute?.('aria-hidden', visible ? 'false' : 'true');
    }
  }

  // --- Wire button actions ---
  bind(openPageBtn, 'click', () => {
    if (destroyed) return;
    const pageId = String(pageInput.value ?? '').trim();
    if (!pageId) {
      showError('Enter a holocron page id.');
      return;
    }
    const res = runtime?.openPage?.(pageId);
    if (res && res.applied === false) {
      showError(`Unable to open page: ${res.reason ?? 'invalid'}`);
      return;
    }
    showError('');
  });

  bind(closeHolocronBtn, 'click', () => {
    if (destroyed) return;
    runtime?.closeHolocron?.();
    showError('');
  });

  bind(requestBtn, 'click', () => {
    if (destroyed) return;
    const reqId = String(requestInput.value ?? '').trim();
    if (!reqId) {
      showError('Enter a tutorial request id.');
      return;
    }
    try {
      const packet = runtime?.buildTutorialRequest?.(reqId);
      showError('');
      if (packet && onSendPacket) {
        onSendPacket(packet);
      }
    } catch (err) {
      showError(err?.message ?? 'Invalid tutorial request id');
    }
  });

  bind(skipCutsceneBtn, 'click', () => {
    if (destroyed) return;
    runtime?.skipCutscene?.();
    showError('');
  });

  function renderSnapshot(snapshot) {
    if (destroyed) return;
    const snap = snapshot ?? runtime?.getSnapshot?.() ?? null;
    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return;
    lastSnapshot = snap;
    clearBindings(dynamicBindings);

    const holocron = safeObj(snap.holocron);
    const steps = safeObjList(snap.tutorialSteps);
    const hudElements = safeObj(snap.hudElements);
    const highlights = safeObjList(snap.highlights);
    const toolbarSlots = safeObj(snap.toolbarSlots);
    const cutscenes = safeObj(snap.cutscenes);
    const activeCutscene = cutscenes.active && typeof cutscenes.active === 'object' && !Array.isArray(cutscenes.active)
      ? cutscenes.active
      : null;

    // Header badges
    holocronBadge.textContent = holocron.open
      ? `Holocron: ${holocron.page ?? 'Open'}`
      : 'Holocron: Closed';
    setData(holocronBadge, 'state', holocron.open ? 'open' : 'closed');

    highlightCountBadge.textContent = `${highlights.length} highlight${highlights.length === 1 ? '' : 's'}`;
    setData(highlightCountBadge, 'count', String(highlights.length));

    cutsceneBadge.textContent = activeCutscene
      ? `Cutscene: ${activeCutscene.cutSceneName ?? ''}`
      : 'No cutscene';
    setData(cutsceneBadge, 'state', activeCutscene ? 'playing' : 'idle');

    // Holocron tab
    holocronStateEl.textContent = holocron.open
      ? `Open — Page: ${holocron.page ?? ''} (opens: ${holocron.openCount ?? 0}, closes: ${holocron.closeCount ?? 0})`
      : `Closed (opens: ${holocron.openCount ?? 0}, closes: ${holocron.closeCount ?? 0})`;
    clearChildren(holocronHistoryList);
    const historyPages = Array.isArray(holocron.history) ? holocron.history : [];
    if (historyPages.length === 0) {
      holocronHistoryList.appendChild(makeEl(doc, 'li', 'pht-empty', 'No pages opened yet.'));
    } else {
      for (const page of historyPages) {
        holocronHistoryList.appendChild(makeEl(doc, 'li', 'pht-history-item', page ?? ''));
      }
    }

    // Tutorial Steps tab
    lastRequestEl.textContent = `Last request: ${snap.lastRequest ?? 'none'}`;
    clearChildren(stepsList);
    if (steps.length === 0) {
      stepsList.appendChild(makeEl(doc, 'li', 'pht-empty', 'No tutorial steps recorded.'));
    } else {
      for (const step of steps) {
        const li = makeEl(
          doc,
          'li',
          'pht-step-item',
          `#${step.seq ?? ''} [${step.direction ?? ''}/${step.status ?? ''}] ${step.request ?? ''}`,
        );
        setData(li, 'role', 'tutorial-step-item');
        stepsList.appendChild(li);
      }
    }

    clearChildren(toolbarList);
    const slotEntries = Object.entries(toolbarSlots).sort((a, b) => Number(a[0]) - Number(b[0]));
    if (slotEntries.length === 0) {
      toolbarList.appendChild(makeEl(doc, 'li', 'pht-empty', 'No toolbar assignments.'));
    } else {
      for (const [slotKey, entry] of slotEntries) {
        const entryObj = safeObj(entry);
        const li = makeEl(
          doc,
          'li',
          'pht-toolbar-item',
          `Slot ${slotKey}: ${entryObj.commandName || '(empty)'} [${entryObj.object ?? ''}]`,
        );
        toolbarList.appendChild(li);
      }
    }

    // HUD Guides tab
    clearChildren(hudList);
    const hudNameSet = new Set(DEFAULT_HUD_NAMES);
    for (const key of Object.keys(hudElements)) hudNameSet.add(key);
    for (const hudName of hudNameSet) {
      const state = Object.hasOwn(hudElements, hudName)
        ? safeObj(hudElements[hudName])
        : { enabled: true, blinkTime: 0 };
      const li = makeEl(doc, 'li', 'pht-hud-item');
      setData(li, 'hudElement', hudName);
      const label = makeEl(
        doc,
        'span',
        'pht-hud-label',
        `${hudName}: ${state.enabled ? 'enabled' : 'disabled'} (blink: ${formatNumber(state.blinkTime)}s)`,
      );
      const toggleBtn = makeEl(
        doc,
        'button',
        'pht-btn pht-hud-toggle',
        state.enabled ? 'Disable' : 'Enable',
      );
      toggleBtn.type = 'button';
      setData(toggleBtn, 'action', 'toggle-hud');
      setData(toggleBtn, 'element', hudName);
      bind(toggleBtn, 'click', () => {
        if (destroyed) return;
        runtime?.setHudEnabled?.(hudName, !state.enabled);
      }, dynamicBindings);
      li.appendChild(label);
      li.appendChild(toggleBtn);
      hudList.appendChild(li);
    }

    clearChildren(highlightsList);
    if (highlights.length === 0) {
      highlightsList.appendChild(makeEl(doc, 'span', 'pht-empty', 'No active highlights.'));
    } else {
      for (const hl of highlights) {
        const badge = makeEl(doc, 'span', 'pht-highlight-badge');
        setData(badge, 'role', 'highlight-badge');
        setData(badge, 'element', hl.element ?? '');
        setData(badge, 'source', hl.source ?? '');
        const textSpan = makeEl(
          doc,
          'span',
          'pht-highlight-text',
          `${hl.element ?? ''} (${hl.source ?? ''}${hl.time > 0 ? ` ${formatNumber(hl.remaining)}s` : ''})`,
        );
        const clearBtn = makeEl(doc, 'button', 'pht-btn pht-clear-highlight-btn', 'Clear');
        clearBtn.type = 'button';
        setData(clearBtn, 'action', 'clear-highlight');
        setData(clearBtn, 'element', hl.element ?? '');
        bind(clearBtn, 'click', () => {
          if (destroyed) return;
          runtime?.highlightElement?.(hl.element, false);
        }, dynamicBindings);
        badge.appendChild(textSpan);
        badge.appendChild(clearBtn);
        highlightsList.appendChild(badge);
      }
    }

    const debugTransform = snap.debugTransform && typeof snap.debugTransform === 'object' && !Array.isArray(snap.debugTransform)
      ? snap.debugTransform
      : null;
    if (debugTransform?.transform && typeof debugTransform.transform === 'object' && !Array.isArray(debugTransform.transform)) {
      const pos = safeObj(debugTransform.transform.position);
      const ori = safeObj(debugTransform.transform.orientation);
      transformEl.textContent = `Cell ${debugTransform.cellId ?? ''} | pos (${formatNumber(pos.x)}, ${formatNumber(pos.y)}, ${formatNumber(pos.z)}) | rot (${formatNumber(ori.x)}, ${formatNumber(ori.y)}, ${formatNumber(ori.z)}, ${formatNumber(ori.w)})`;
    } else {
      transformEl.textContent = 'None';
    }

    // Cutscenes tab
    if (activeCutscene) {
      activeCutsceneEl.textContent = `Active: ${activeCutscene.cutSceneName ?? ''} (${activeCutscene.state ?? ''})`;
      skipCutsceneBtn.disabled = false;
    } else {
      activeCutsceneEl.textContent = 'Active: none';
      skipCutsceneBtn.disabled = true;
    }
    cutsceneStatsEl.textContent = `Played: ${cutscenes.playedCount ?? 0} | Skipped: ${cutscenes.skippedCount ?? 0} | Dropped: ${cutscenes.droppedCount ?? 0}`;

    clearChildren(queueList);
    const queued = safeObjList(cutscenes.queue);
    if (queued.length === 0) {
      queueList.appendChild(makeEl(doc, 'li', 'pht-empty', 'Queue empty.'));
    } else {
      for (const item of queued) {
        queueList.appendChild(makeEl(doc, 'li', 'pht-cutscene-queue-item', `#${item.seq ?? ''} ${item.cutSceneName ?? ''}`));
      }
    }

    clearChildren(historyList);
    const csHistory = safeObjList(cutscenes.history);
    if (csHistory.length === 0) {
      historyList.appendChild(makeEl(doc, 'li', 'pht-empty', 'No cutscene history.'));
    } else {
      for (const item of csHistory) {
        historyList.appendChild(makeEl(doc, 'li', 'pht-cutscene-history-item', `#${item.seq ?? ''} [${item.status ?? ''}] ${item.cutSceneName ?? ''}`));
      }
    }
  }

  applyTabVisibility();
  container.appendChild(root);

  const unsubscribe = typeof runtime?.subscribe === 'function'
    ? runtime.subscribe((snap) => renderSnapshot(snap))
    : null;

  renderSnapshot(runtime?.getSnapshot?.() ?? null);

  function update(snapshot) {
    if (destroyed) return;
    renderSnapshot(snapshot ?? lastSnapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    clearBindings(dynamicBindings);
    clearBindings(persistentBindings);
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
    lastSnapshot = null;
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
