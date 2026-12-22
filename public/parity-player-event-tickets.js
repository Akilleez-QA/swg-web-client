// Pure-DOM Player Event Ticketing, Door Check-In & Escrow Ledger panel.
// Strictly textContent rendering, zero unsafe markup sinks, zero external deps,
// zero Node built-ins, zero random or wall-clock calls.

const TABS = Object.freeze([
  Object.freeze({ id: 'events', label: 'Events & Tiers' }),
  Object.freeze({ id: 'checkin', label: 'Door Check-In' }),
  Object.freeze({ id: 'ledger', label: 'Escrow Ledger' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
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

function formatCredits(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n} cr`;
}

export function mountPlayerEventTicketsPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountPlayerEventTicketsPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountPlayerEventTicketsPanel requires a valid runtime instance');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountPlayerEventTicketsPanel requires a DOM document');
  }

  let destroyed = false;
  let activeTab = TABS.some((tab) => tab.id === options.initialTab) ? options.initialTab : 'events';
  let lastSnapshot = runtime.getSnapshot();
  let unsubscribe = null;

  const staticListeners = [];
  const dynamicListeners = [];

  function listen(target, type, fn, isDynamic = false) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn);
    const list = isDynamic ? dynamicListeners : staticListeners;
    list.push({ target, type, fn });
  }

  function clearDynamicListeners() {
    while (dynamicListeners.length > 0) {
      const entry = dynamicListeners.pop();
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.type, entry.fn);
      }
    }
  }

  const el = makeEl(doc, 'section', 'swg-parity-player-event-tickets');
  setData(el, 'parityFeature', 'player-event-tickets');
  setAttr(el, 'role', 'region');
  setAttr(el, 'aria-label', options.title ?? 'Player Event Tickets');

  // Header
  const header = makeEl(doc, 'header', 'ppet-header');
  header.appendChild(makeEl(doc, 'h2', 'ppet-title', options.title ?? 'Player Event Tickets'));
  const grossBadge = makeEl(doc, 'span', 'ppet-badge ppet-gross', 'Gross: 0 cr');
  setData(grossBadge, 'role', 'gross');
  const escrowBadge = makeEl(doc, 'span', 'ppet-badge ppet-escrow', 'Escrowed: 0 cr');
  setData(escrowBadge, 'role', 'escrowed');
  const balanceBadge = makeEl(doc, 'span', 'ppet-badge ppet-balance', 'Balanced: YES');
  setData(balanceBadge, 'role', 'balanced');
  const feedbackEl = makeEl(doc, 'span', 'ppet-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  setAttr(feedbackEl, 'role', 'status');
  header.appendChild(grossBadge);
  header.appendChild(escrowBadge);
  header.appendChild(balanceBadge);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // Tabs
  const tabBar = makeEl(doc, 'nav', 'ppet-tabs');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'ppet-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-selected', tab.id === activeTab ? 'true' : 'false');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      render(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Body
  const bodyEl = makeEl(doc, 'div', 'ppet-body');
  setData(bodyEl, 'role', 'body');
  el.appendChild(bodyEl);

  function setFeedback(res, okText) {
    if (!res || typeof res !== 'object') return;
    if (res.ok) {
      feedbackEl.textContent = okText ?? 'Updated';
      setData(feedbackEl, 'status', 'ok');
    } else {
      feedbackEl.textContent = String(res.error ?? 'Action rejected');
      setData(feedbackEl, 'status', 'error');
    }
  }

  function renderEventsTab(snap) {
    const panel = makeEl(doc, 'div', 'ppet-panel ppet-panel-events');
    setData(panel, 'panel', 'events');

    const eventsList = Array.isArray(snap.events) ? snap.events : [];
    if (eventsList.length === 0) {
      panel.appendChild(makeEl(doc, 'p', 'ppet-empty', 'No player events scheduled.'));
      return panel;
    }

    for (let i = 0; i < eventsList.length; i += 1) {
      const ev = eventsList[i];
      if (!ev || typeof ev !== 'object') continue;
      const card = makeEl(doc, 'article', 'ppet-event-card');
      setData(card, 'eventId', ev.eventId ?? '');
      setData(card, 'status', ev.status ?? 'draft');

      const cardHead = makeEl(doc, 'div', 'ppet-event-head');
      cardHead.appendChild(makeEl(doc, 'h3', 'ppet-event-title', ev.title ?? ev.eventId));
      cardHead.appendChild(makeEl(doc, 'span', 'ppet-event-status', ev.status ?? 'draft'));
      cardHead.appendChild(makeEl(doc, 'span', 'ppet-event-venue', ev.venue ?? ''));
      card.appendChild(cardHead);

      const tierList = makeEl(doc, 'ul', 'ppet-tier-list');
      const tiers = Array.isArray(ev.tiers) ? ev.tiers : [];
      for (let j = 0; j < tiers.length; j += 1) {
        const tier = tiers[j];
        if (!tier || typeof tier !== 'object') continue;
        const text = `${tier.label ?? tier.id}: ${formatCredits(tier.price)} (${tier.activeCount ?? 0}/${tier.cap ?? 0}, ${tier.remaining ?? 0} left)`;
        const li = makeEl(doc, 'li', 'ppet-tier-item', text);
        setData(li, 'tierId', tier.id ?? '');
        tierList.appendChild(li);
      }
      card.appendChild(tierList);

      const actions = makeEl(doc, 'div', 'ppet-event-actions');
      const canEnd = ev.status === 'open' || ev.status === 'live';
      const canSettle = ev.status === 'ended';
      const canCancel = ev.status !== 'cancelled' && ev.status !== 'settled';

      const endBtn = makeEl(doc, 'button', 'ppet-btn ppet-btn-end', 'End Event');
      endBtn.type = 'button';
      endBtn.disabled = !canEnd;
      setData(endBtn, 'action', 'end-event');
      setData(endBtn, 'eventId', ev.eventId ?? '');
      listen(endBtn, 'click', () => {
        if (destroyed || endBtn.disabled || typeof runtime.setEventStatus !== 'function') return;
        const res = runtime.setEventStatus(ev.eventId, 'ended');
        setFeedback(res, `Ended ${ev.eventId}`);
      }, true);

      const settleBtn = makeEl(doc, 'button', 'ppet-btn ppet-btn-settle', 'Settle Payout');
      settleBtn.type = 'button';
      settleBtn.disabled = !canSettle;
      setData(settleBtn, 'action', 'settle-event');
      setData(settleBtn, 'eventId', ev.eventId ?? '');
      listen(settleBtn, 'click', () => {
        if (destroyed || settleBtn.disabled || typeof runtime.settlePayout !== 'function') return;
        const res = runtime.settlePayout(ev.eventId);
        setFeedback(res, res?.ok ? `Settled ${formatCredits(res.settledAmount)}` : undefined);
      }, true);

      const cancelBtn = makeEl(doc, 'button', 'ppet-btn ppet-btn-cancel', 'Cancel & Refund');
      cancelBtn.type = 'button';
      cancelBtn.disabled = !canCancel;
      setData(cancelBtn, 'action', 'cancel-event');
      setData(cancelBtn, 'eventId', ev.eventId ?? '');
      listen(cancelBtn, 'click', () => {
        if (destroyed || cancelBtn.disabled || typeof runtime.cancelEvent !== 'function') return;
        const res = runtime.cancelEvent(ev.eventId);
        setFeedback(res, res?.ok ? `Refunded ${res.refundedCount} ticket(s)` : undefined);
      }, true);

      actions.appendChild(endBtn);
      actions.appendChild(settleBtn);
      actions.appendChild(cancelBtn);
      card.appendChild(actions);
      panel.appendChild(card);
    }

    return panel;
  }

  function renderCheckInTab(snap) {
    const panel = makeEl(doc, 'div', 'ppet-panel ppet-panel-checkin');
    setData(panel, 'panel', 'checkin');

    const stats = snap.checkInStats ?? {};
    const statsBar = makeEl(
      doc,
      'div',
      'ppet-checkin-stats',
      `Accepted: ${stats.accepted ?? 0} | Duplicates Rejected: ${stats.duplicateRejected ?? 0} | Refunded Rejected: ${stats.refundedRejected ?? 0} | Invalid Rejected: ${stats.invalidRejected ?? 0}`,
    );
    setData(statsBar, 'role', 'checkin-stats');
    panel.appendChild(statsBar);

    const ticketList = Array.isArray(snap.tickets) ? snap.tickets : [];
    if (ticketList.length === 0) {
      panel.appendChild(makeEl(doc, 'p', 'ppet-empty', 'No tickets issued yet.'));
      return panel;
    }

    const ul = makeEl(doc, 'ul', 'ppet-ticket-list');
    for (let i = 0; i < ticketList.length; i += 1) {
      const tk = ticketList[i];
      if (!tk || typeof tk !== 'object') continue;
      const li = makeEl(doc, 'li', `ppet-ticket-row is-${tk.status ?? 'issued'}`);
      setData(li, 'ticketId', tk.ticketId ?? '');
      setData(li, 'serial', tk.serial ?? '');
      setData(li, 'status', tk.status ?? 'issued');

      const summary = `${tk.serial ?? tk.ticketId} | ${tk.tierLabel ?? tk.tierId} | ${tk.holderId ?? ''} | ${formatCredits(tk.price)} | ${tk.status ?? 'issued'}`;
      li.appendChild(makeEl(doc, 'span', 'ppet-ticket-label', summary));

      const checkInBtn = makeEl(doc, 'button', 'ppet-btn ppet-btn-checkin', 'Check In');
      checkInBtn.type = 'button';
      checkInBtn.disabled = tk.status !== 'issued';
      setData(checkInBtn, 'action', 'check-in');
      setData(checkInBtn, 'ticketId', tk.ticketId ?? '');
      listen(checkInBtn, 'click', () => {
        if (destroyed || checkInBtn.disabled || typeof runtime.checkInTicket !== 'function') return;
        const res = runtime.checkInTicket(tk.serial ?? tk.ticketId);
        setFeedback(res, res?.ok ? `Checked in ${tk.serial}` : undefined);
      }, true);

      const refundBtn = makeEl(doc, 'button', 'ppet-btn ppet-btn-refund', 'Refund');
      refundBtn.type = 'button';
      refundBtn.disabled = tk.status !== 'issued';
      setData(refundBtn, 'action', 'refund');
      setData(refundBtn, 'ticketId', tk.ticketId ?? '');
      listen(refundBtn, 'click', () => {
        if (destroyed || refundBtn.disabled || typeof runtime.refundTicket !== 'function') return;
        const res = runtime.refundTicket(tk.ticketId);
        setFeedback(res, res?.ok ? `Refunded ${formatCredits(res.refundedAmount)}` : undefined);
      }, true);

      li.appendChild(checkInBtn);
      li.appendChild(refundBtn);
      ul.appendChild(li);
    }

    panel.appendChild(ul);
    return panel;
  }

  function renderLedgerTab(snap) {
    const panel = makeEl(doc, 'div', 'ppet-panel ppet-panel-ledger');
    setData(panel, 'panel', 'ledger');

    const totals = snap.totals ?? {};
    const conservation = makeEl(
      doc,
      'div',
      'ppet-conservation',
      `Gross: ${formatCredits(totals.grossSales)} | Escrowed: ${formatCredits(totals.escrowed)} | Refunded: ${formatCredits(totals.refunded)} | Settled: ${formatCredits(totals.settled)} | Balanced: ${totals.escrowBalanced ? 'YES' : 'NO'}`,
    );
    setData(conservation, 'role', 'conservation');
    panel.appendChild(conservation);

    const entries = Array.isArray(snap.ledger) ? snap.ledger : [];
    if (entries.length === 0) {
      panel.appendChild(makeEl(doc, 'p', 'ppet-empty', 'No escrow ledger entries yet.'));
      return panel;
    }

    const ul = makeEl(doc, 'ul', 'ppet-ledger-list');
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (!entry || typeof entry !== 'object') continue;
      const line = `#${entry.seq ?? 0} [${entry.atMs ?? 0}ms] ${entry.eventId ?? ''} ${entry.kind ?? ''} ${formatCredits(entry.amount)} — ${entry.note ?? ''}`;
      const li = makeEl(doc, 'li', 'ppet-ledger-entry', line);
      setData(li, 'kind', entry.kind ?? '');
      ul.appendChild(li);
    }
    panel.appendChild(ul);
    return panel;
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const totals = snapshot.totals ?? {};
    grossBadge.textContent = `Gross: ${formatCredits(totals.grossSales)}`;
    escrowBadge.textContent = `Escrowed: ${formatCredits(totals.escrowed)}`;
    balanceBadge.textContent = `Balanced: ${totals.escrowBalanced ? 'YES' : 'NO'}`;

    for (const [id, btn] of tabButtons.entries()) {
      const isActive = id === activeTab;
      btn.className = isActive ? 'ppet-tab-btn is-active' : 'ppet-tab-btn';
      setAttr(btn, 'aria-selected', isActive ? 'true' : 'false');
    }

    clearDynamicListeners();
    clearNode(bodyEl);

    if (activeTab === 'checkin') {
      bodyEl.appendChild(renderCheckInTab(snapshot));
    } else if (activeTab === 'ledger') {
      bodyEl.appendChild(renderLedgerTab(snapshot));
    } else {
      bodyEl.appendChild(renderEventsTab(snapshot));
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const next = snapshot ?? runtime.getSnapshot();
    render(next);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      const fn = unsubscribe;
      unsubscribe = null;
      fn();
    }
    clearDynamicListeners();
    while (staticListeners.length > 0) {
      const entry = staticListeners.pop();
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.type, entry.fn);
      }
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => render(snap));
  }

  container.appendChild(el);
  render(lastSnapshot);

  return Object.freeze({ el, update, destroy });
}
