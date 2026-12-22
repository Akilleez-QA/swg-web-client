// Pure-DOM tabbed panel for Live Storyteller Props, Event Spawner & Choreography.
// Zero unsafe HTML/JS sinks, zero external dependencies, works in browsers and
// minimal mock DOM environments.

export const STORYTELLER_PANEL_TABS = Object.freeze([
  Object.freeze({ id: 'events', label: 'Active Events' }),
  Object.freeze({ id: 'entities', label: 'Props & NPCs' }),
  Object.freeze({ id: 'budget', label: 'Token Budget' }),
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

function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'no TTL';
  if (ms <= 0) return '0s';
  const totalSec = Math.ceil(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function parseFiniteOrFallback(raw, fallback) {
  if (raw === '' || raw === null || raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : NaN;
}

function clampPercent(spent, total) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!Number.isFinite(spent) || spent <= 0) return 0;
  if (spent >= total) return 100;
  return Math.round((spent / total) * 100);
}

export function mountStorytellerEventsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountStorytellerEventsPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountStorytellerEventsPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountStorytellerEventsPanel requires a storyteller events runtime');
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
  let activeTab = STORYTELLER_PANEL_TABS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'events';
  let selectedEventId = null;
  let statusText = '';
  let statusIsError = false;
  let lastSnapshot = runtime.getSnapshot();

  // Root
  const el = makeEl(doc, 'div', 'parity-storyteller-events-panel');
  setData(el, 'parityFeature', 'storyteller-events');
  setAttr(el, 'data-parity-feature', 'storyteller-events');

  // Header
  const header = makeEl(doc, 'header', 'pse-header');
  header.appendChild(makeEl(doc, 'h2', 'pse-title', options.title ?? 'Storyteller Events'));
  const headerMeta = makeEl(doc, 'div', 'pse-header-meta');
  const eventsCountBadge = makeEl(doc, 'span', 'pse-events-badge', '0 events');
  const budgetBadge = makeEl(doc, 'span', 'pse-budget-badge', '0/0 tokens');
  const clockBadge = makeEl(doc, 'span', 'pse-clock-badge', 't=0ms');
  headerMeta.appendChild(eventsCountBadge);
  headerMeta.appendChild(budgetBadge);
  headerMeta.appendChild(clockBadge);
  header.appendChild(headerMeta);
  el.appendChild(header);

  // Status banner
  const statusBanner = makeEl(doc, 'div', 'pse-status', '');
  setAttr(statusBanner, 'role', 'status');
  statusBanner.hidden = true;
  el.appendChild(statusBanner);

  function setStatus(message, isError = false) {
    statusText = message ? String(message) : '';
    statusIsError = Boolean(isError);
    statusBanner.textContent = statusText;
    statusBanner.hidden = !statusText;
    setData(statusBanner, 'statusKind', statusIsError ? 'error' : 'info');
  }

  function handleActionResult(result, successMessage) {
    if (!result || typeof result !== 'object') return;
    if (result.ok) {
      if (successMessage) setStatus(successMessage, false);
    } else {
      setStatus(result.message ?? result.error ?? 'Action rejected', true);
    }
  }

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pse-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (const tab of STORYTELLER_PANEL_TABS) {
    const btn = makeEl(doc, 'button', 'pse-tab', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabVisibility();
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);

    const panel = makeEl(doc, 'section', `pse-panel pse-panel-${tab.id}`);
    setAttr(panel, 'role', 'tabpanel');
    setData(panel, 'panel', tab.id);
    tabPanels.set(tab.id, panel);
  }
  el.appendChild(tabBar);
  for (const panel of tabPanels.values()) el.appendChild(panel);

  function syncTabVisibility() {
    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels) {
      panel.hidden = id !== activeTab;
    }
  }

  // -------------------------------------------------------------------------
  // Tab 1: Active Events
  // -------------------------------------------------------------------------
  const eventsPanel = tabPanels.get('events');

  const createForm = makeEl(doc, 'div', 'pse-create-form');
  const titleInput = makeEl(doc, 'input', 'pse-input-title');
  setAttr(titleInput, 'type', 'text');
  setAttr(titleInput, 'placeholder', 'Event title');
  setAttr(titleInput, 'aria-label', 'Event title');

  const planetInput = makeEl(doc, 'input', 'pse-input-planet');
  setAttr(planetInput, 'type', 'text');
  setAttr(planetInput, 'placeholder', 'tatooine');
  setAttr(planetInput, 'aria-label', 'Planet');
  planetInput.value = 'tatooine';

  const radiusInput = makeEl(doc, 'input', 'pse-input-radius');
  setAttr(radiusInput, 'type', 'number');
  setAttr(radiusInput, 'placeholder', 'Radius');
  setAttr(radiusInput, 'aria-label', 'Event radius');
  radiusInput.value = '50';

  const createBtn = makeEl(doc, 'button', 'pse-btn pse-btn-create', 'Create Event');
  setAttr(createBtn, 'type', 'button');
  setData(createBtn, 'action', 'create-event');
  bind(createBtn, 'click', () => {
    if (destroyed || typeof runtime.createEvent !== 'function') return;
    const radius = parseFiniteOrFallback(radiusInput.value, 50);
    const res = runtime.createEvent({
      title: titleInput.value || undefined,
      planet: planetInput.value || 'tatooine',
      radius,
    });
    if (res?.ok && res.eventId) {
      selectedEventId = res.eventId;
      titleInput.value = '';
    }
    handleActionResult(res, res?.ok ? `Created event ${res.eventId}` : null);
    update(runtime.getSnapshot());
  });

  createForm.appendChild(titleInput);
  createForm.appendChild(planetInput);
  createForm.appendChild(radiusInput);
  createForm.appendChild(createBtn);
  eventsPanel.appendChild(createForm);

  const eventsList = makeEl(doc, 'div', 'pse-events-list');
  eventsPanel.appendChild(eventsList);

  // -------------------------------------------------------------------------
  // Tab 2: Props & NPCs
  // -------------------------------------------------------------------------
  const entitiesPanel = tabPanels.get('entities');
  const selectedLabel = makeEl(doc, 'div', 'pse-selected-event', 'No event selected');
  entitiesPanel.appendChild(selectedLabel);

  const entityForm = makeEl(doc, 'div', 'pse-entity-form');
  const entityLabelInput = makeEl(doc, 'input', 'pse-input-entity-label');
  setAttr(entityLabelInput, 'type', 'text');
  setAttr(entityLabelInput, 'placeholder', 'Prop / NPC / Effect label');
  setAttr(entityLabelInput, 'aria-label', 'Entity label');

  const entityTemplateInput = makeEl(doc, 'input', 'pse-input-entity-template');
  setAttr(entityTemplateInput, 'type', 'text');
  setAttr(entityTemplateInput, 'placeholder', 'Template or effect path');
  setAttr(entityTemplateInput, 'aria-label', 'Template or effect path');

  const entityXInput = makeEl(doc, 'input', 'pse-input-x');
  setAttr(entityXInput, 'type', 'number');
  setAttr(entityXInput, 'aria-label', 'Position X');
  entityXInput.value = '0';

  const entityZInput = makeEl(doc, 'input', 'pse-input-z');
  setAttr(entityZInput, 'type', 'number');
  setAttr(entityZInput, 'aria-label', 'Position Z');
  entityZInput.value = '0';

  const placePropBtn = makeEl(doc, 'button', 'pse-btn pse-btn-place-prop', 'Place Prop');
  setAttr(placePropBtn, 'type', 'button');
  setData(placePropBtn, 'action', 'place-prop');
  bind(placePropBtn, 'click', () => {
    if (destroyed || typeof runtime.placeProp !== 'function') return;
    if (!selectedEventId) {
      setStatus('Select an event first', true);
      return;
    }
    const res = runtime.placeProp(selectedEventId, {
      label: entityLabelInput.value || undefined,
      template: entityTemplateInput.value || undefined,
      position: {
        x: parseFiniteOrFallback(entityXInput.value, 0),
        y: 0,
        z: parseFiniteOrFallback(entityZInput.value, 0),
      },
    });
    if (res?.ok) entityLabelInput.value = '';
    handleActionResult(res, res?.ok ? `Placed prop ${res.entityId}` : null);
    update(runtime.getSnapshot());
  });

  const spawnActorBtn = makeEl(doc, 'button', 'pse-btn pse-btn-spawn-actor', 'Spawn NPC');
  setAttr(spawnActorBtn, 'type', 'button');
  setData(spawnActorBtn, 'action', 'spawn-actor');
  bind(spawnActorBtn, 'click', () => {
    if (destroyed || typeof runtime.spawnActor !== 'function') return;
    if (!selectedEventId) {
      setStatus('Select an event first', true);
      return;
    }
    const res = runtime.spawnActor(selectedEventId, {
      label: entityLabelInput.value || undefined,
      template: entityTemplateInput.value || undefined,
      position: {
        x: parseFiniteOrFallback(entityXInput.value, 0),
        y: 0,
        z: parseFiniteOrFallback(entityZInput.value, 0),
      },
    });
    if (res?.ok) entityLabelInput.value = '';
    handleActionResult(res, res?.ok ? `Spawned NPC ${res.entityId}` : null);
    update(runtime.getSnapshot());
  });

  const triggerEffectBtn = makeEl(doc, 'button', 'pse-btn pse-btn-trigger-effect', 'Trigger Effect');
  setAttr(triggerEffectBtn, 'type', 'button');
  setData(triggerEffectBtn, 'action', 'trigger-effect');
  bind(triggerEffectBtn, 'click', () => {
    if (destroyed || typeof runtime.triggerEffect !== 'function') return;
    if (!selectedEventId) {
      setStatus('Select an event first', true);
      return;
    }
    const res = runtime.triggerEffect(selectedEventId, {
      label: entityLabelInput.value || undefined,
      effectName: entityTemplateInput.value || undefined,
      position: {
        x: parseFiniteOrFallback(entityXInput.value, 0),
        y: 0,
        z: parseFiniteOrFallback(entityZInput.value, 0),
      },
    });
    if (res?.ok) entityLabelInput.value = '';
    handleActionResult(res, res?.ok ? `Triggered effect ${res.entityId}` : null);
    update(runtime.getSnapshot());
  });

  entityForm.appendChild(entityLabelInput);
  entityForm.appendChild(entityTemplateInput);
  entityForm.appendChild(entityXInput);
  entityForm.appendChild(entityZInput);
  entityForm.appendChild(placePropBtn);
  entityForm.appendChild(spawnActorBtn);
  entityForm.appendChild(triggerEffectBtn);
  entitiesPanel.appendChild(entityForm);

  const entitiesList = makeEl(doc, 'div', 'pse-entities-list');
  entitiesPanel.appendChild(entitiesList);

  // -------------------------------------------------------------------------
  // Tab 3: Token Budget
  // -------------------------------------------------------------------------
  const budgetPanel = tabPanels.get('budget');
  const budgetSummary = makeEl(doc, 'div', 'pse-budget-summary');
  const budgetText = makeEl(doc, 'div', 'pse-budget-text', 'Spent 0 / 0 tokens (0 remaining)');
  const budgetTrack = makeEl(doc, 'div', 'pse-budget-track');
  setAttr(budgetTrack, 'role', 'progressbar');
  setAttr(budgetTrack, 'aria-valuemin', '0');
  setAttr(budgetTrack, 'aria-valuemax', '100');
  setAttr(budgetTrack, 'aria-valuenow', '0');
  const budgetFill = makeEl(doc, 'div', 'pse-budget-fill');
  budgetTrack.appendChild(budgetFill);
  budgetSummary.appendChild(budgetText);
  budgetSummary.appendChild(budgetTrack);
  budgetPanel.appendChild(budgetSummary);

  const ledgerHeading = makeEl(doc, 'h3', 'pse-subheading', 'Token Ledger');
  const ledgerList = makeEl(doc, 'ul', 'pse-ledger-list');
  const logHeading = makeEl(doc, 'h3', 'pse-subheading', 'Choreography Log');
  const logList = makeEl(doc, 'ul', 'pse-choreography-list');
  budgetPanel.appendChild(ledgerHeading);
  budgetPanel.appendChild(ledgerList);
  budgetPanel.appendChild(logHeading);
  budgetPanel.appendChild(logList);

  function renderEvents(snapshot) {
    clearScoped('events');
    clearNode(eventsList);
    const list = Array.isArray(snapshot?.events)
      ? snapshot.events.filter((ev) => ev && typeof ev === 'object')
      : [];

    if (selectedEventId && !list.some((ev) => ev.id === selectedEventId)) {
      selectedEventId = list[0]?.id ?? null;
    } else if (!selectedEventId && list.length > 0) {
      selectedEventId = list[0].id;
    }

    if (list.length === 0) {
      eventsList.appendChild(makeEl(doc, 'p', 'pse-empty', 'No storyteller events yet.'));
      return;
    }

    for (const ev of list) {
      const card = makeEl(doc, 'article', 'pse-event-card');
      setData(card, 'eventId', ev.id);
      setData(card, 'phase', ev.phase);
      setData(card, 'selected', ev.id === selectedEventId ? 'true' : 'false');

      const top = makeEl(doc, 'div', 'pse-event-top');
      top.appendChild(makeEl(doc, 'strong', 'pse-event-title', ev.title));
      top.appendChild(makeEl(doc, 'span', 'pse-event-phase', ev.phase));
      card.appendChild(top);

      const meta = makeEl(
        doc,
        'div',
        'pse-event-meta',
        `${ev.id} · ${ev.planet} · r=${ev.radius}m · ${ev.entityCount} entities · ${formatDuration(ev.remainingMs)}`,
      );
      card.appendChild(meta);

      const actions = makeEl(doc, 'div', 'pse-event-actions');

      const selectBtn = makeEl(doc, 'button', 'pse-btn pse-btn-select', 'Inspect');
      setAttr(selectBtn, 'type', 'button');
      setData(selectBtn, 'action', 'select-event');
      setData(selectBtn, 'eventId', ev.id);
      bind(selectBtn, 'click', () => {
        if (destroyed) return;
        selectedEventId = ev.id;
        activeTab = 'entities';
        syncTabVisibility();
        renderEntities(lastSnapshot);
        renderEvents(lastSnapshot);
      }, 'events');
      actions.appendChild(selectBtn);

      if (ev.phase === 'draft') {
        const startBtn = makeEl(doc, 'button', 'pse-btn pse-btn-phase', 'Start');
        setAttr(startBtn, 'type', 'button');
        setData(startBtn, 'action', 'phase-toggle');
        setData(startBtn, 'eventId', ev.id);
        setData(startBtn, 'targetPhase', 'active');
        bind(startBtn, 'click', () => {
          if (destroyed || typeof runtime.setEventPhase !== 'function') return;
          const res = runtime.setEventPhase(ev.id, 'active');
          handleActionResult(res, res?.ok ? `Started event ${ev.id}` : null);
          update(runtime.getSnapshot());
        }, 'events');
        actions.appendChild(startBtn);
      } else if (ev.phase === 'active') {
        const pauseBtn = makeEl(doc, 'button', 'pse-btn pse-btn-phase', 'Pause');
        setAttr(pauseBtn, 'type', 'button');
        setData(pauseBtn, 'action', 'phase-toggle');
        setData(pauseBtn, 'eventId', ev.id);
        setData(pauseBtn, 'targetPhase', 'paused');
        bind(pauseBtn, 'click', () => {
          if (destroyed || typeof runtime.setEventPhase !== 'function') return;
          const res = runtime.setEventPhase(ev.id, 'paused');
          handleActionResult(res, res?.ok ? `Paused event ${ev.id}` : null);
          update(runtime.getSnapshot());
        }, 'events');
        actions.appendChild(pauseBtn);
      } else if (ev.phase === 'paused') {
        const resumeBtn = makeEl(doc, 'button', 'pse-btn pse-btn-phase', 'Resume');
        setAttr(resumeBtn, 'type', 'button');
        setData(resumeBtn, 'action', 'phase-toggle');
        setData(resumeBtn, 'eventId', ev.id);
        setData(resumeBtn, 'targetPhase', 'active');
        bind(resumeBtn, 'click', () => {
          if (destroyed || typeof runtime.setEventPhase !== 'function') return;
          const res = runtime.setEventPhase(ev.id, 'active');
          handleActionResult(res, res?.ok ? `Resumed event ${ev.id}` : null);
          update(runtime.getSnapshot());
        }, 'events');
        actions.appendChild(resumeBtn);
      }

      if (ev.phase !== 'ended') {
        const endBtn = makeEl(doc, 'button', 'pse-btn pse-btn-end', 'End');
        setAttr(endBtn, 'type', 'button');
        setData(endBtn, 'action', 'end-event');
        setData(endBtn, 'eventId', ev.id);
        bind(endBtn, 'click', () => {
          if (destroyed || typeof runtime.closeEvent !== 'function') return;
          const res = runtime.closeEvent(ev.id);
          handleActionResult(res, res?.ok ? `Ended event ${ev.id}` : null);
          update(runtime.getSnapshot());
        }, 'events');
        actions.appendChild(endBtn);
      }

      card.appendChild(actions);
      eventsList.appendChild(card);
    }
  }

  function renderEntities(snapshot) {
    clearScoped('entities');
    clearNode(entitiesList);
    const list = Array.isArray(snapshot?.events)
      ? snapshot.events.filter((ev) => ev && typeof ev === 'object')
      : [];
    const ev = list.find((item) => item.id === selectedEventId) ?? null;

    if (!ev) {
      selectedLabel.textContent = 'No event selected';
      entitiesList.appendChild(makeEl(doc, 'p', 'pse-empty', 'Create or select an event to manage props, NPCs, and effects.'));
      return;
    }

    selectedLabel.textContent = `${ev.title} (${ev.id} · ${ev.phase} · r=${ev.radius}m)`;
    const combined = [
      ...(Array.isArray(ev.props) ? ev.props : []),
      ...(Array.isArray(ev.actors) ? ev.actors : []),
      ...(Array.isArray(ev.effects) ? ev.effects : []),
    ];

    if (combined.length === 0) {
      entitiesList.appendChild(makeEl(doc, 'p', 'pse-empty', 'No props, NPCs, or effects placed in this event.'));
      return;
    }

    for (const item of combined) {
      if (!item || typeof item !== 'object') continue;
      const row = makeEl(doc, 'div', `pse-entity-row pse-entity-${item.kind}`);
      setData(row, 'entityId', item.id);
      setData(row, 'kind', item.kind);

      const info = makeEl(doc, 'div', 'pse-entity-info');
      info.appendChild(makeEl(doc, 'span', 'pse-entity-kind', item.kind));
      info.appendChild(makeEl(doc, 'strong', 'pse-entity-label', item.label));
      const pos = item.position && typeof item.position === 'object' ? item.position : { x: 0, y: 0, z: 0 };
      info.appendChild(
        makeEl(
          doc,
          'span',
          'pse-entity-meta',
          `(${pos.x}, ${pos.y}, ${pos.z}) · ${item.tokenCost}t · ${formatDuration(item.remainingMs)}`,
        ),
      );
      row.appendChild(info);

      const removeBtn = makeEl(doc, 'button', 'pse-btn pse-btn-remove', 'Remove');
      setAttr(removeBtn, 'type', 'button');
      setData(removeBtn, 'action', 'remove-entity');
      setData(removeBtn, 'eventId', ev.id);
      setData(removeBtn, 'entityId', item.id);
      bind(removeBtn, 'click', () => {
        if (destroyed || typeof runtime.removeEntity !== 'function') return;
        const res = runtime.removeEntity(ev.id, item.id);
        handleActionResult(res, res?.ok ? `Removed ${item.id}` : null);
        update(runtime.getSnapshot());
      }, 'entities');
      row.appendChild(removeBtn);

      entitiesList.appendChild(row);
    }
  }

  function renderBudget(snapshot) {
    clearNode(ledgerList);
    clearNode(logList);
    const budget = snapshot?.budget && typeof snapshot.budget === 'object'
      ? snapshot.budget
      : { total: 0, spent: 0, remaining: 0, ledger: [] };
    const pct = clampPercent(budget.spent, budget.total);
    budgetText.textContent = `Spent ${budget.spent} / ${budget.total} tokens (${budget.remaining} remaining)`;
    setAttr(budgetTrack, 'aria-valuenow', String(pct));
    if (budgetFill.style) budgetFill.style.width = `${pct}%`;
    setData(budgetFill, 'percent', pct);

    const ledger = Array.isArray(budget.ledger) ? budget.ledger.slice(-20).reverse() : [];
    if (ledger.length === 0) {
      ledgerList.appendChild(makeEl(doc, 'li', 'pse-empty', 'No token transactions yet.'));
    } else {
      for (const entry of ledger) {
        if (!entry || typeof entry !== 'object') continue;
        const sign = entry.direction === 'refund' ? '+' : '-';
        ledgerList.appendChild(
          makeEl(
            doc,
            'li',
            'pse-ledger-item',
            `${sign}${entry.amount} ${entry.kind} (${entry.eventId ?? '-'}) -> bal ${entry.balanceAfter} @ ${entry.timestampMs}ms`,
          ),
        );
      }
    }

    const log = Array.isArray(snapshot?.choreographyLog) ? snapshot.choreographyLog.slice(-20).reverse() : [];
    if (log.length === 0) {
      logList.appendChild(makeEl(doc, 'li', 'pse-empty', 'No choreography events yet.'));
    } else {
      for (const entry of log) {
        if (!entry || typeof entry !== 'object') continue;
        logList.appendChild(
          makeEl(
            doc,
            'li',
            'pse-log-item',
            `[${entry.timestampMs}ms] ${entry.action} (${entry.eventId}): ${entry.label}`,
          ),
        );
      }
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const eventCount = Array.isArray(snapshot.events) ? snapshot.events.length : 0;
    const budget = snapshot.budget && typeof snapshot.budget === 'object'
      ? snapshot.budget
      : { spent: 0, total: 0, remaining: 0 };
    eventsCountBadge.textContent = `${eventCount} event${eventCount === 1 ? '' : 's'}`;
    budgetBadge.textContent = `${budget.remaining}/${budget.total} tokens`;
    clockBadge.textContent = `t=${snapshot.nowMs ?? 0}ms`;

    syncTabVisibility();
    renderEvents(snapshot);
    renderEntities(snapshot);
    renderBudget(snapshot);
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
