// Pure-DOM Live Galactic Event Calendar, Guild/City Reminders & RSVP Roster panel.
// Zero unsafe markup sinks, zero dynamic execution, browser/ESM-safe pure DOM.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'upcoming', label: 'Upcoming' }),
  Object.freeze({ id: 'create', label: 'Create Event' }),
  Object.freeze({ id: 'rsvps', label: 'RSVPs & Reminders' }),
]);

const CATEGORY_OPTIONS = Object.freeze([
  Object.freeze({ value: 'all', label: 'All Categories' }),
  Object.freeze({ value: 'guild_raid', label: 'Guild Raid' }),
  Object.freeze({ value: 'heroic_run', label: 'Heroic Run' }),
  Object.freeze({ value: 'city_election', label: 'City Election' }),
  Object.freeze({ value: 'cantina_night', label: 'Cantina Night' }),
  Object.freeze({ value: 'pvp_base', label: 'PvP Base' }),
  Object.freeze({ value: 'space_sortie', label: 'Space Sortie' }),
]);

const CADENCE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'none', label: 'One-Time' }),
  Object.freeze({ value: 'daily', label: 'Daily' }),
  Object.freeze({ value: 'weekly', label: 'Weekly' }),
  Object.freeze({ value: 'biweekly', label: 'Biweekly' }),
  Object.freeze({ value: 'monthly', label: 'Monthly' }),
]);

const RSVP_ACTIONS = Object.freeze([
  Object.freeze({ status: 'accepted', label: 'Accept' }),
  Object.freeze({ status: 'tentative', label: 'Tentative' }),
  Object.freeze({ status: 'declined', label: 'Decline' }),
]);

const MINUTE_MS = 60_000;

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    el.setAttribute(attrName, String(value));
  }
}

function formatCountdown(ms) {
  const safeMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const totalMinutes = Math.floor(safeMs / MINUTE_MS);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountGalacticEventCalendarPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountGalacticEventCalendarPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountGalacticEventCalendarPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountGalacticEventCalendarPanel requires a runtime instance');
  }

  const listeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'upcoming';
  let currentPlayerId = typeof options.playerId === 'string' && options.playerId.trim()
    ? options.playerId.trim()
    : 'player_1';
  let selectedEventId = '';
  let lastSnapshot = null;

  function listen(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  function makeEl(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showStatus(text, isError = false) {
    statusEl.textContent = String(text ?? '');
    setDataAttr(statusEl, 'kind', 'data-kind', isError ? 'error' : 'ok');
  }

  function reportResult(res, okLabel) {
    if (!res || typeof res !== 'object') {
      showStatus(okLabel, false);
      return;
    }
    if (res.ok === false) {
      showStatus(res.error || res.code || 'Action rejected', true);
    } else {
      showStatus(okLabel, false);
    }
  }

  function refreshFromRuntime() {
    if (destroyed) return;
    if (typeof runtime.getSnapshot === 'function') {
      update(runtime.getSnapshot());
    }
  }

  const el = makeEl('div', 'parity-galactic-event-calendar-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'galactic-event-calendar');

  // Header
  const header = makeEl('div', 'pgec-header');
  const title = makeEl('h2', 'pgec-title', 'Galactic Event Calendar');
  const summaryBadge = makeEl('span', 'pgec-summary-badge', '0 Events');
  setDataAttr(summaryBadge, 'role', 'data-role', 'summary-badge');
  const reminderBadge = makeEl('span', 'pgec-reminder-badge', '0 Reminders');
  setDataAttr(reminderBadge, 'role', 'data-role', 'reminder-badge');
  header.appendChild(title);
  header.appendChild(summaryBadge);
  header.appendChild(reminderBadge);
  el.appendChild(header);

  const statusEl = makeEl('p', 'pgec-status', 'Ready');
  setDataAttr(statusEl, 'role', 'data-role', 'status-message');
  el.appendChild(statusEl);

  // Tab bar
  const tabBar = makeEl('div', 'pgec-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabState() {
    for (const def of TAB_DEFS) {
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      const selected = def.id === activeTab;
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', selected ? 'true' : 'false');
        }
        setDataAttr(btn, 'active', 'data-active', selected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !selected;
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl('button', 'pgec-tab-btn', def.label);
    btn.type = 'button';
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      applyTabState();
    });
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabBar);

  // ---- Tab 1: Upcoming ----
  const upcomingPanel = makeEl('section', 'pgec-tab-panel');
  setDataAttr(upcomingPanel, 'panel', 'data-panel', 'upcoming');
  if (typeof upcomingPanel.setAttribute === 'function') upcomingPanel.setAttribute('role', 'tabpanel');

  const filterBar = makeEl('div', 'pgec-filter-bar');
  const filterLabel = makeEl('label', 'pgec-label', 'Category');
  const categorySelect = makeEl('select', 'pgec-select');
  setDataAttr(categorySelect, 'role', 'data-role', 'category-filter');
  for (const optDef of CATEGORY_OPTIONS) {
    const optEl = makeEl('option', '', optDef.label);
    optEl.value = optDef.value;
    categorySelect.appendChild(optEl);
  }
  listen(categorySelect, 'change', () => {
    if (destroyed || typeof runtime.setCategoryFilter !== 'function') return;
    const res = runtime.setCategoryFilter(categorySelect.value);
    reportResult(res, `Filter: ${categorySelect.value}`);
    refreshFromRuntime();
  });

  const playerLabel = makeEl('label', 'pgec-label', 'Player ID');
  const playerInput = makeEl('input', 'pgec-input');
  playerInput.type = 'text';
  playerInput.value = currentPlayerId;
  setDataAttr(playerInput, 'role', 'data-role', 'player-id-input');
  listen(playerInput, 'change', () => {
    if (destroyed) return;
    currentPlayerId = String(playerInput.value ?? '').trim() || 'player_1';
  });

  filterBar.appendChild(filterLabel);
  filterBar.appendChild(categorySelect);
  filterBar.appendChild(playerLabel);
  filterBar.appendChild(playerInput);
  upcomingPanel.appendChild(filterBar);

  const eventListEl = makeEl('div', 'pgec-event-list');
  setDataAttr(eventListEl, 'role', 'data-role', 'event-list');
  upcomingPanel.appendChild(eventListEl);

  el.appendChild(upcomingPanel);
  tabPanels.set('upcoming', upcomingPanel);

  // ---- Tab 2: Create Event ----
  const createPanel = makeEl('section', 'pgec-tab-panel');
  setDataAttr(createPanel, 'panel', 'data-panel', 'create');
  if (typeof createPanel.setAttribute === 'function') createPanel.setAttribute('role', 'tabpanel');

  const formEl = makeEl('form', 'pgec-create-form');
  setDataAttr(formEl, 'role', 'data-role', 'create-form');

  function makeField(labelText, inputTag, roleName, defaultValue = '') {
    const row = makeEl('div', 'pgec-field');
    const lbl = makeEl('label', 'pgec-label', labelText);
    const input = makeEl(inputTag, 'pgec-input');
    setDataAttr(input, 'role', 'data-role', roleName);
    if (inputTag === 'input') {
      input.type = 'text';
      input.value = defaultValue;
    }
    row.appendChild(lbl);
    row.appendChild(input);
    formEl.appendChild(row);
    return input;
  }

  const titleInput = makeField('Title', 'input', 'create-title', '');
  const idInput = makeField('Event ID (optional)', 'input', 'create-id', '');

  const catRow = makeEl('div', 'pgec-field');
  catRow.appendChild(makeEl('label', 'pgec-label', 'Category'));
  const createCatSelect = makeEl('select', 'pgec-select');
  setDataAttr(createCatSelect, 'role', 'data-role', 'create-category');
  for (const optDef of CATEGORY_OPTIONS) {
    if (optDef.value === 'all') continue;
    const optEl = makeEl('option', '', optDef.label);
    optEl.value = optDef.value;
    createCatSelect.appendChild(optEl);
  }
  catRow.appendChild(createCatSelect);
  formEl.appendChild(catRow);

  const planetInput = makeField('Planet', 'input', 'create-planet', 'tatooine');
  const locationInput = makeField('Location', 'input', 'create-location', '');
  const descInput = makeField('Description', 'input', 'create-description', '');

  const cadenceRow = makeEl('div', 'pgec-field');
  cadenceRow.appendChild(makeEl('label', 'pgec-label', 'Cadence'));
  const cadenceSelect = makeEl('select', 'pgec-select');
  setDataAttr(cadenceSelect, 'role', 'data-role', 'create-cadence');
  for (const optDef of CADENCE_OPTIONS) {
    const optEl = makeEl('option', '', optDef.label);
    optEl.value = optDef.value;
    cadenceSelect.appendChild(optEl);
  }
  cadenceRow.appendChild(cadenceSelect);
  formEl.appendChild(cadenceRow);

  const offsetInput = makeField('Start Offset (min)', 'input', 'create-offset-min', '60');
  const durationInput = makeField('Duration (min)', 'input', 'create-duration-min', '60');
  const leadInput = makeField('Reminder Lead (min)', 'input', 'create-lead-min', '15');

  const submitBtn = makeEl('button', 'pgec-btn pgec-btn-primary', 'Schedule Event');
  submitBtn.type = 'submit';
  setDataAttr(submitBtn, 'role', 'data-role', 'create-submit');
  formEl.appendChild(submitBtn);

  function handleCreate() {
    if (destroyed || typeof runtime.createEvent !== 'function') return;
    const baseNow = lastSnapshot && Number.isFinite(lastSnapshot.nowMs) ? lastSnapshot.nowMs : 0;
    const offsetMin = Number(offsetInput.value);
    const durationMin = Number(durationInput.value);
    const leadMin = Number(leadInput.value);
    const payload = {
      title: String(titleInput.value ?? ''),
      category: createCatSelect.value || 'guild_raid',
      planet: String(planetInput.value ?? ''),
      location: String(locationInput.value ?? ''),
      description: String(descInput.value ?? ''),
      cadence: cadenceSelect.value || 'none',
      startMs: Number.isFinite(offsetMin) ? baseNow + offsetMin * MINUTE_MS : NaN,
      durationMs: Number.isFinite(durationMin) ? durationMin * MINUTE_MS : NaN,
      reminderLeadMs: Number.isFinite(leadMin) ? leadMin * MINUTE_MS : NaN,
    };
    const trimmedId = String(idInput.value ?? '').trim();
    if (trimmedId) payload.id = trimmedId;

    const res = runtime.createEvent(payload);
    reportResult(res, res?.ok ? `Scheduled ${res.event.title}` : 'Could not schedule event');
    if (res?.ok) {
      titleInput.value = '';
      idInput.value = '';
      locationInput.value = '';
      descInput.value = '';
      selectedEventId = res.event.id;
      activeTab = 'upcoming';
      applyTabState();
      refreshFromRuntime();
    }
  }

  listen(formEl, 'submit', (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    handleCreate();
  });
  listen(submitBtn, 'click', (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    handleCreate();
  });

  createPanel.appendChild(formEl);
  el.appendChild(createPanel);
  tabPanels.set('create', createPanel);

  // ---- Tab 3: RSVPs & Reminders ----
  const rsvpPanel = makeEl('section', 'pgec-tab-panel');
  setDataAttr(rsvpPanel, 'panel', 'data-panel', 'rsvps');
  if (typeof rsvpPanel.setAttribute === 'function') rsvpPanel.setAttribute('role', 'tabpanel');

  const rsvpHeader = makeEl('div', 'pgec-rsvp-controls');
  const eventPicker = makeEl('select', 'pgec-select');
  setDataAttr(eventPicker, 'role', 'data-role', 'rsvp-event-select');
  listen(eventPicker, 'change', () => {
    if (destroyed) return;
    selectedEventId = eventPicker.value;
    if (lastSnapshot) renderRsvpTab(lastSnapshot);
  });
  rsvpHeader.appendChild(makeEl('label', 'pgec-label', 'Event'));
  rsvpHeader.appendChild(eventPicker);
  rsvpPanel.appendChild(rsvpHeader);

  const rosterSummaryEl = makeEl('p', 'pgec-roster-summary', 'No event selected');
  setDataAttr(rosterSummaryEl, 'role', 'data-role', 'roster-summary');
  rsvpPanel.appendChild(rosterSummaryEl);

  const rosterListEl = makeEl('ul', 'pgec-roster-list');
  setDataAttr(rosterListEl, 'role', 'data-role', 'roster-list');
  rsvpPanel.appendChild(rosterListEl);

  const remindersHeading = makeEl('h3', 'pgec-subtitle', 'Reminder Alerts');
  rsvpPanel.appendChild(remindersHeading);

  const remindersListEl = makeEl('ul', 'pgec-reminders-list');
  setDataAttr(remindersListEl, 'role', 'data-role', 'reminders-list');
  rsvpPanel.appendChild(remindersListEl);

  el.appendChild(rsvpPanel);
  tabPanels.set('rsvps', rsvpPanel);

  function renderEventList(snapshot) {
    clearChildren(eventListEl);
    const items = safeObjList(snapshot.events);
    if (items.length === 0) {
      eventListEl.appendChild(makeEl('p', 'pgec-empty', 'No events match this category filter.'));
      return;
    }

    for (const ev of items) {
      const rsvpCounts = safeObj(ev.rsvpCounts);
      const partyRoster = safeObj(ev.partyRoster);
      const card = makeEl('article', 'pgec-event-card');
      setDataAttr(card, 'eventId', 'data-event-id', ev.id ?? '');
      setDataAttr(card, 'status', 'data-status', ev.status ?? '');

      const cardHead = makeEl('div', 'pgec-card-head');
      const cardTitle = makeEl('h3', 'pgec-card-title', ev.title ?? '');
      const badge = makeEl('span', 'pgec-category-badge', ev.categoryLabel ?? '');
      cardHead.appendChild(cardTitle);
      cardHead.appendChild(badge);
      card.appendChild(cardHead);

      const metaLine = ev.activeNow
        ? `${ev.planet ?? ''} | ${ev.location || 'TBD'} | Active Now | ${ev.cadence ?? ''}`
        : ev.cancelled
          ? `${ev.planet ?? ''} | ${ev.location || 'TBD'} | Cancelled`
          : `${ev.planet ?? ''} | ${ev.location || 'TBD'} | In ${formatCountdown(ev.timeUntilStartMs)} | ${ev.cadence ?? ''}`;
      card.appendChild(makeEl('p', 'pgec-card-meta', metaLine));

      if (ev.description) {
        card.appendChild(makeEl('p', 'pgec-card-desc', ev.description));
      }

      const benchCount = Number.isFinite(partyRoster.benchCount) ? partyRoster.benchCount : 0;
      const countsText = `Accepted: ${rsvpCounts.accepted ?? 0} | Tentative: ${rsvpCounts.tentative ?? 0} | Declined: ${rsvpCounts.declined ?? 0} | Party: ${partyRoster.memberCount ?? 0}/${partyRoster.maxPartySize ?? 0}`
        + (benchCount > 0 ? ` (+${benchCount} bench)` : '');
      const countsEl = makeEl('p', 'pgec-card-counts', countsText);
      setDataAttr(countsEl, 'role', 'data-role', 'rsvp-counts');
      card.appendChild(countsEl);

      if (!ev.cancelled) {
        const actions = makeEl('div', 'pgec-card-actions');
        for (const action of RSVP_ACTIONS) {
          const btn = makeEl('button', 'pgec-btn', action.label);
          btn.type = 'button';
          setDataAttr(btn, 'rsvpAction', 'data-rsvp-action', action.status);
          setDataAttr(btn, 'eventId', 'data-event-id', ev.id ?? '');
          listen(btn, 'click', () => {
            if (destroyed || typeof runtime.setRsvp !== 'function') return;
            const pid = String(playerInput.value ?? currentPlayerId).trim() || 'player_1';
            currentPlayerId = pid;
            const res = runtime.setRsvp(ev.id, pid, action.status);
            reportResult(res, `${pid} marked ${action.status} for ${ev.title ?? ''}`);
            refreshFromRuntime();
          });
          actions.appendChild(btn);
        }

        const cancelBtn = makeEl('button', 'pgec-btn pgec-btn-danger', 'Cancel');
        cancelBtn.type = 'button';
        setDataAttr(cancelBtn, 'action', 'data-action', 'cancel-event');
        setDataAttr(cancelBtn, 'eventId', 'data-event-id', ev.id ?? '');
        listen(cancelBtn, 'click', () => {
          if (destroyed || typeof runtime.cancelEvent !== 'function') return;
          const res = runtime.cancelEvent(ev.id);
          reportResult(res, `Cancelled ${ev.title ?? ''}`);
          refreshFromRuntime();
        });
        actions.appendChild(cancelBtn);
        card.appendChild(actions);
      }

      eventListEl.appendChild(card);
    }
  }

  function renderRsvpTab(snapshot) {
    const allItems = safeObjList(snapshot.allEvents);
    clearChildren(eventPicker);
    for (const ev of allItems) {
      const optEl = makeEl('option', '', `${ev.title ?? ''} (${ev.status ?? ''})`);
      optEl.value = ev.id ?? '';
      eventPicker.appendChild(optEl);
    }

    if (!allItems.some((e) => e.id === selectedEventId)) {
      selectedEventId = allItems[0]?.id ?? '';
    }
    eventPicker.value = selectedEventId;

    clearChildren(rosterListEl);
    const picked = allItems.find((e) => e.id === selectedEventId) ?? null;
    if (!picked) {
      rosterSummaryEl.textContent = 'No event selected';
    } else {
      const rsvpCounts = safeObj(picked.rsvpCounts);
      const partyRoster = safeObj(picked.partyRoster);
      const members = safeObjList(partyRoster.members);
      const rsvps = safeObjList(picked.rsvps);
      rosterSummaryEl.textContent = `${picked.title ?? ''} — ${rsvpCounts.accepted ?? 0} accepted, ${rsvpCounts.tentative ?? 0} tentative, ${rsvpCounts.declined ?? 0} declined (Party ${partyRoster.memberCount ?? 0}/${partyRoster.maxPartySize ?? 0})`;
      const partySet = new Set(members.map((m) => m.key));
      if (rsvps.length === 0) {
        rosterListEl.appendChild(makeEl('li', 'pgec-empty', 'No RSVPs yet.'));
      } else {
        for (const rsvp of rsvps) {
          const slotLabel = rsvp.status === 'accepted'
            ? partySet.has(rsvp.playerId)
              ? ' [Party]'
              : ' [Bench]'
            : '';
          const li = makeEl(
            'li',
            'pgec-roster-item',
            `${rsvp.playerName ?? ''} (${rsvp.playerId ?? ''}) — ${rsvp.status ?? ''}${slotLabel}`,
          );
          rosterListEl.appendChild(li);
        }
      }
    }

    clearChildren(remindersListEl);
    const reminders = safeObjList(snapshot.reminders);
    if (reminders.length === 0) {
      remindersListEl.appendChild(makeEl('li', 'pgec-empty', 'No reminder alerts fired yet.'));
    } else {
      for (const rem of [...reminders].reverse()) {
        const label = rem.status === 'starting_now' ? 'STARTING NOW' : `T-${formatCountdown(rem.timeUntilStartMs)}`;
        const li = makeEl(
          'li',
          'pgec-reminder-item',
          `[${label}] ${rem.title ?? ''} (${rem.planet ?? ''}) — ${rem.acceptedCount ?? 0} accepted`,
        );
        remindersListEl.appendChild(li);
      }
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot
      : typeof runtime.getSnapshot === 'function'
        ? runtime.getSnapshot()
        : null;
    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return;

    const counts = safeObj(snap.counts);
    lastSnapshot = snap;
    summaryBadge.textContent = `${snap.eventCount ?? 0} Events (${counts.scheduled ?? 0} scheduled)`;
    reminderBadge.textContent = `${counts.remindersFired ?? 0} Reminders`;
    categorySelect.value = snap.categoryFilter ?? 'all';

    renderEventList(snap);
    renderRsvpTab(snap);
    applyTabState();
  }

  let unsubscribe = null;
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  applyTabState();
  container.appendChild(el);
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (const entry of listeners) {
      if (entry.target && typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    listeners.length = 0;
    clearChildren(el);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
