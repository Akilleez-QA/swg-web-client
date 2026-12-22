// Pure-DOM Guild Raffles, Treasury Drawings & Payout Ledger panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero imports,
// zero browser globals required at module import time.

const TABS = Object.freeze([
  Object.freeze({ id: 'active', label: 'Active Raffles' }),
  Object.freeze({ id: 'tickets', label: 'Buy Tickets' }),
  Object.freeze({ id: 'ledger', label: 'Payout Ledger' }),
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attrName = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attrName, String(value));
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatCredits(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n.toLocaleString('en-US')} cr`;
}

function formatRemaining(remainingMs, status) {
  if (status !== 'open') return typeof status === 'string' ? status.replace('_', ' ') : 'unknown';
  if (typeof remainingMs !== 'number' || !Number.isFinite(remainingMs) || remainingMs <= 0) {
    return 'expiring';
  }
  const totalSec = Math.ceil(remainingMs / 1000);
  if (totalSec >= 3600) return `${Math.floor(totalSec / 3600)}h ${Math.floor((totalSec % 3600) / 60)}m left`;
  if (totalSec >= 60) return `${Math.floor(totalSec / 60)}m ${totalSec % 60}s left`;
  return `${totalSec}s left`;
}

function parsePositiveInt(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return n;
}

function parseNonNegNumber(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function mountGuildRaffleLedgerPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountGuildRaffleLedgerPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountGuildRaffleLedgerPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountGuildRaffleLedgerPanel requires a runtime instance');
  }

  const staticCleanups = [];
  let dynamicCleanups = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = 'active';
  let selectedRaffleId = '';
  let lastSnapshot = null;

  function listen(node, event, handler, bucket = staticCleanups) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(event, handler);
    if (typeof node.removeEventListener === 'function') {
      bucket.push(() => node.removeEventListener(event, handler));
    }
  }

  function clearDynamicListeners() {
    for (let i = 0; i < dynamicCleanups.length; i += 1) {
      dynamicCleanups[i]();
    }
    dynamicCleanups = [];
  }

  const el = makeEl(doc, 'div', 'parity-guild-raffle-ledger-panel');
  setData(el, 'parityFeature', 'guild-raffle-ledger');

  // Header
  const header = makeEl(doc, 'header', 'grl-header');
  const titleEl = makeEl(doc, 'h2', 'grl-title', options.title || 'Guild Raffles & Treasury Ledger');
  const conservedBadge = makeEl(doc, 'span', 'grl-conserved-badge', 'Balanced');
  setData(conservedBadge, 'role', 'conservation-badge');
  const statusLine = makeEl(doc, 'div', 'grl-status-line', '');
  setData(statusLine, 'role', 'status-line');
  header.appendChild(titleEl);
  header.appendChild(conservedBadge);
  header.appendChild(statusLine);
  el.appendChild(header);

  // KPI strip
  const kpiRow = makeEl(doc, 'div', 'grl-kpi-row');
  const kpiGross = makeEl(doc, 'div', 'grl-kpi', 'Gross: 0 cr');
  setData(kpiGross, 'role', 'kpi-gross');
  const kpiEscrow = makeEl(doc, 'div', 'grl-kpi', 'Escrow: 0 cr');
  setData(kpiEscrow, 'role', 'kpi-escrow');
  const kpiPaid = makeEl(doc, 'div', 'grl-kpi', 'Paid: 0 cr');
  setData(kpiPaid, 'role', 'kpi-paid');
  const kpiCut = makeEl(doc, 'div', 'grl-kpi', 'Guild Cut: 0 cr');
  setData(kpiCut, 'role', 'kpi-cut');
  const kpiRefunds = makeEl(doc, 'div', 'grl-kpi', 'Refunds: 0 cr');
  setData(kpiRefunds, 'role', 'kpi-refunds');
  kpiRow.appendChild(kpiGross);
  kpiRow.appendChild(kpiEscrow);
  kpiRow.appendChild(kpiPaid);
  kpiRow.appendChild(kpiCut);
  kpiRow.appendChild(kpiRefunds);
  el.appendChild(kpiRow);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'grl-tabs');
  setData(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'grl-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabState();
      if (lastSnapshot) renderBody(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Tab body container
  const body = makeEl(doc, 'section', 'grl-body');
  setData(body, 'role', 'panel-body');
  el.appendChild(body);

  function setStatus(message, isError = false) {
    statusLine.textContent = String(message ?? '');
    setData(statusLine, 'level', isError ? 'error' : 'info');
  }

  function syncTabState() {
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
      setData(btn, 'active', selected ? 'true' : 'false');
    }
  }

  function renderHeaderAndKpis(snapshot) {
    const guildName = snapshot?.guildName || 'Guild Treasury';
    titleEl.textContent = options.title || `${guildName} — Raffles & Ledger`;
    const treasury = snapshot?.treasury && typeof snapshot.treasury === 'object' && !Array.isArray(snapshot.treasury)
      ? snapshot.treasury
      : {};
    kpiGross.textContent = `Gross: ${formatCredits(treasury.grossCollected)}`;
    kpiEscrow.textContent = `Escrow: ${formatCredits(treasury.escrowedPot)}`;
    kpiPaid.textContent = `Paid: ${formatCredits(treasury.prizesPaidOut)}`;
    kpiCut.textContent = `Guild Cut: ${formatCredits(treasury.guildCutCollected)}`;
    kpiRefunds.textContent = `Refunds: ${formatCredits(treasury.refundsIssued)}`;

    const balanced = Boolean(treasury.conserved);
    conservedBadge.textContent = balanced ? 'Balanced' : 'Mismatch';
    setData(conservedBadge, 'balanced', balanced ? 'true' : 'false');
  }

  function renderActiveTab(snapshot) {
    const wrap = makeEl(doc, 'div', 'grl-active-tab');

    // Create raffle form
    const form = makeEl(doc, 'div', 'grl-create-form');
    setData(form, 'role', 'create-raffle-form');
    const titleInput = makeEl(doc, 'input', 'grl-input');
    titleInput.type = 'text';
    titleInput.placeholder = 'Raffle title';
    setData(titleInput, 'role', 'input-create-title');

    const prizeInput = makeEl(doc, 'input', 'grl-input');
    prizeInput.type = 'text';
    prizeInput.placeholder = 'Prize label';
    setData(prizeInput, 'role', 'input-create-prize');

    const priceInput = makeEl(doc, 'input', 'grl-input');
    priceInput.type = 'number';
    priceInput.value = '1000';
    setData(priceInput, 'role', 'input-create-price');

    const capInput = makeEl(doc, 'input', 'grl-input');
    capInput.type = 'number';
    capInput.value = '50';
    setData(capInput, 'role', 'input-create-cap');

    const limitInput = makeEl(doc, 'input', 'grl-input');
    limitInput.type = 'number';
    limitInput.value = '5';
    setData(limitInput, 'role', 'input-create-limit');

    const cutInput = makeEl(doc, 'input', 'grl-input');
    cutInput.type = 'number';
    cutInput.value = '10';
    setData(cutInput, 'role', 'input-create-cut-pct');

    const createBtn = makeEl(doc, 'button', 'grl-btn grl-btn-primary', 'Create Raffle');
    createBtn.type = 'button';
    setData(createBtn, 'role', 'btn-create-raffle');
    listen(
      createBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.createRaffle !== 'function') return;
        const ticketPrice = parsePositiveInt(priceInput.value);
        const ticketCap = parsePositiveInt(capInput.value);
        const perPlayerLimit = parsePositiveInt(limitInput.value);
        const guildCutPct = parseNonNegNumber(cutInput.value);
        if (ticketPrice === null || ticketCap === null || perPlayerLimit === null || guildCutPct === null) {
          setStatus('Enter valid positive numbers for price, cap, limit, and guild cut %.', true);
          return;
        }
        const res = runtime.createRaffle({
          title: titleInput.value,
          prizeLabel: prizeInput.value || 'Treasury Pot',
          ticketPrice,
          ticketCap,
          perPlayerLimit,
          guildCutPct,
        });
        if (!res?.ok) {
          setStatus(res?.error || 'Failed to create raffle.', true);
        } else {
          selectedRaffleId = res.raffle?.id || '';
          titleInput.value = '';
          prizeInput.value = '';
          setStatus(`Created raffle "${res.raffle?.title || res.raffle?.id}".`);
        }
      },
      dynamicCleanups,
    );

    form.appendChild(titleInput);
    form.appendChild(prizeInput);
    form.appendChild(priceInput);
    form.appendChild(capInput);
    form.appendChild(limitInput);
    form.appendChild(cutInput);
    form.appendChild(createBtn);
    wrap.appendChild(form);

    // Raffle list
    const list = makeEl(doc, 'div', 'grl-raffle-list');
    setData(list, 'role', 'raffle-list');
    const raffles = (Array.isArray(snapshot?.raffles) ? snapshot.raffles : []).filter((r) => r && typeof r === 'object');
    if (raffles.length === 0) {
      list.appendChild(makeEl(doc, 'p', 'grl-empty', 'No raffles created yet.'));
    } else {
      for (let i = 0; i < raffles.length; i += 1) {
        const r = raffles[i];
        const card = makeEl(doc, 'article', 'grl-raffle-card');
        setData(card, 'role', 'raffle-card');
        setData(card, 'raffleId', r.id);
        setData(card, 'status', r.status);

        const cardHead = makeEl(doc, 'div', 'grl-card-head');
        cardHead.appendChild(makeEl(doc, 'h3', 'grl-card-title', r.title));
        const badge = makeEl(doc, 'span', 'grl-status-badge', r.status);
        setData(badge, 'role', 'raffle-status');
        cardHead.appendChild(badge);
        card.appendChild(cardHead);

        const metaText = [
          `Prize: ${r.prizeLabel}`,
          `Tickets: ${r.ticketsSold}/${r.ticketCap} (max ${r.perPlayerLimit}/player)`,
          `Price: ${formatCredits(r.ticketPrice)}`,
          `Pot: ${formatCredits(r.totalPot)}`,
          `Pool: ${formatCredits(r.prizePool)}`,
          `Cut: ${formatCredits(r.guildCut)} (${r.guildCutPct}%)`,
          formatRemaining(r.remainingMs, r.status),
        ].join(' | ');
        card.appendChild(makeEl(doc, 'div', 'grl-card-meta', metaText));

        if (r.winnerId) {
          card.appendChild(
            makeEl(
              doc,
              'div',
              'grl-winner-line',
              `Winner: ${r.winnerId} (Ticket #${r.winningTicketNumber})`,
            ),
          );
        }
        if (r.refundedTotal > 0) {
          card.appendChild(
            makeEl(doc, 'div', 'grl-refund-line', `Refunded: ${formatCredits(r.refundedTotal)}`),
          );
        }

        // Controls
        const controls = makeEl(doc, 'div', 'grl-card-controls');

        const seedInput = makeEl(doc, 'input', 'grl-input grl-seed-input');
        seedInput.type = 'text';
        seedInput.placeholder = 'Optional seed';
        seedInput.disabled = r.status !== 'open';
        setData(seedInput, 'role', 'input-draw-seed');
        setData(seedInput, 'raffleId', r.id);

        const drawBtn = makeEl(doc, 'button', 'grl-btn', 'Draw');
        drawBtn.type = 'button';
        drawBtn.disabled = r.status !== 'open' || r.ticketsSold === 0;
        setData(drawBtn, 'role', 'btn-draw');
        setData(drawBtn, 'raffleId', r.id);
        listen(
          drawBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.drawWinner !== 'function') return;
            const rawSeed = String(seedInput.value ?? '').trim();
            const res = rawSeed
              ? runtime.drawWinner(r.id, rawSeed)
              : runtime.drawWinner(r.id);
            if (!res?.ok) setStatus(res?.error || 'Draw failed.', true);
            else setStatus(`Winner drawn: ${res.winnerId} (ticket #${res.winningTicketNumber}).`);
          },
          dynamicCleanups,
        );

        const cancelBtn = makeEl(doc, 'button', 'grl-btn grl-btn-danger', 'Cancel');
        cancelBtn.type = 'button';
        cancelBtn.disabled = r.status !== 'open';
        setData(cancelBtn, 'role', 'btn-cancel');
        setData(cancelBtn, 'raffleId', r.id);
        listen(
          cancelBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.cancelRaffle !== 'function') return;
            const res = runtime.cancelRaffle(r.id);
            if (!res?.ok) setStatus(res?.error || 'Cancel failed.', true);
            else setStatus(`Cancelled "${r.title}"; refunded ${formatCredits(res.refundedTotal)}.`);
          },
          dynamicCleanups,
        );

        const payoutBtn = makeEl(doc, 'button', 'grl-btn grl-btn-primary', 'Payout');
        payoutBtn.type = 'button';
        payoutBtn.disabled = r.status !== 'drawn';
        setData(payoutBtn, 'role', 'btn-payout');
        setData(payoutBtn, 'raffleId', r.id);
        listen(
          payoutBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.recordPayout !== 'function') return;
            const res = runtime.recordPayout(r.id);
            if (!res?.ok) setStatus(res?.error || 'Payout failed.', true);
            else setStatus(`Paid ${formatCredits(res.prizePool)} to ${res.winnerId} (cut ${formatCredits(res.guildCut)}).`);
          },
          dynamicCleanups,
        );

        controls.appendChild(seedInput);
        controls.appendChild(drawBtn);
        controls.appendChild(cancelBtn);
        controls.appendChild(payoutBtn);
        card.appendChild(controls);
        list.appendChild(card);
      }
    }

    wrap.appendChild(list);
    body.appendChild(wrap);
  }

  function renderTicketsTab(snapshot) {
    const wrap = makeEl(doc, 'div', 'grl-tickets-tab');
    const raffles = (Array.isArray(snapshot?.raffles) ? snapshot.raffles : []).filter((r) => r && typeof r === 'object');
    const openRaffles = raffles.filter((r) => r.status === 'open');

    if (openRaffles.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'grl-empty', 'No open raffles accepting tickets.'));
      body.appendChild(wrap);
      return;
    }

    if (!openRaffles.some((r) => r.id === selectedRaffleId)) {
      selectedRaffleId = openRaffles[0].id;
    }

    const form = makeEl(doc, 'div', 'grl-buy-form');
    const select = makeEl(doc, 'select', 'grl-select');
    setData(select, 'role', 'select-raffle');
    for (let i = 0; i < openRaffles.length; i += 1) {
      const r = openRaffles[i];
      const opt = makeEl(doc, 'option', '', `${r.title} (${formatCredits(r.ticketPrice)}/ea)`);
      opt.value = r.id;
      if (r.id === selectedRaffleId) opt.selected = true;
      select.appendChild(opt);
    }
    select.value = selectedRaffleId;
    listen(
      select,
      'change',
      () => {
        if (destroyed) return;
        selectedRaffleId = select.value;
        if (lastSnapshot) renderBody(lastSnapshot);
      },
      dynamicCleanups,
    );

    const buyerInput = makeEl(doc, 'input', 'grl-input');
    buyerInput.type = 'text';
    buyerInput.placeholder = 'Buyer ID';
    setData(buyerInput, 'role', 'input-buyer-id');

    const countInput = makeEl(doc, 'input', 'grl-input');
    countInput.type = 'number';
    countInput.value = '1';
    setData(countInput, 'role', 'input-ticket-count');

    const buyBtn = makeEl(doc, 'button', 'grl-btn grl-btn-primary', 'Buy Tickets');
    buyBtn.type = 'button';
    setData(buyBtn, 'role', 'btn-buy-tickets');
    listen(
      buyBtn,
      'click',
      () => {
        if (destroyed || typeof runtime.buyTickets !== 'function') return;
        const count = parsePositiveInt(countInput.value);
        if (count === null) {
          setStatus('Enter a valid positive integer ticket count.', true);
          return;
        }
        const targetId = select.value || selectedRaffleId;
        const res = runtime.buyTickets(targetId, buyerInput.value, count);
        if (!res?.ok) setStatus(res?.error || 'Ticket purchase failed.', true);
        else setStatus(`Purchased ${count} ticket(s) for ${formatCredits(res.cost)}.`);
      },
      dynamicCleanups,
    );

    form.appendChild(select);
    form.appendChild(buyerInput);
    form.appendChild(countInput);
    form.appendChild(buyBtn);
    wrap.appendChild(form);

    // Current ticket breakdown for selected raffle
    const current = openRaffles.find((r) => r.id === selectedRaffleId) || openRaffles[0];
    const summary = makeEl(doc, 'div', 'grl-ticket-summary');
    summary.appendChild(
      makeEl(
        doc,
        'h3',
        'grl-subhead',
        `${current.title}: ${current.ticketsSold}/${current.ticketCap} sold (limit ${current.perPlayerLimit}/player)`,
      ),
    );
    const buyers = (Array.isArray(current.buyers) ? current.buyers : []).filter((b) => b && typeof b === 'object');
    if (buyers.length === 0) {
      summary.appendChild(makeEl(doc, 'p', 'grl-empty', 'No tickets sold for this raffle yet.'));
    } else {
      const list = makeEl(doc, 'ul', 'grl-buyer-list');
      for (let i = 0; i < buyers.length; i += 1) {
        const b = buyers[i];
        const li = makeEl(
          doc,
          'li',
          'grl-buyer-item',
          `${b.buyerId}: ${b.ticketCount} ticket(s) — ${formatCredits(b.amount)}`,
        );
        list.appendChild(li);
      }
      summary.appendChild(list);
    }
    wrap.appendChild(summary);
    body.appendChild(wrap);
  }

  function renderLedgerTab(snapshot) {
    const wrap = makeEl(doc, 'div', 'grl-ledger-tab');
    const entries = (Array.isArray(snapshot?.ledger) ? snapshot.ledger : []).filter((e) => e && typeof e === 'object');
    if (entries.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'grl-empty', 'Ledger is empty.'));
      body.appendChild(wrap);
      return;
    }

    if (snapshot?.ledgerTruncated) {
      wrap.appendChild(
        makeEl(
          doc,
          'div',
          'grl-ledger-note',
          `Showing most recent ${entries.length} of ${snapshot.totalLedgerCount} ledger entries.`,
        ),
      );
    }

    const list = makeEl(doc, 'div', 'grl-ledger-list');
    setData(list, 'role', 'ledger-list');
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      const row = makeEl(doc, 'div', 'grl-ledger-row');
      setData(row, 'role', 'ledger-row');
      setData(row, 'type', entry.type);
      const summaryText = [
        `#${entry.seq}`,
        `[${entry.type}]`,
        entry.raffleTitle,
        `${entry.actorId} -> ${entry.recipientId}`,
        formatCredits(entry.amount),
        entry.note,
      ]
        .filter(Boolean)
        .join(' | ');
      row.textContent = summaryText;
      list.appendChild(row);
    }
    wrap.appendChild(list);
    body.appendChild(wrap);
  }

  function renderBody(snapshot) {
    clearDynamicListeners();
    clearChildren(body);
    if (activeTab === 'active') renderActiveTab(snapshot);
    else if (activeTab === 'tickets') renderTicketsTab(snapshot);
    else renderLedgerTab(snapshot);
  }

  function update(snapshot) {
    if (destroyed) return;
    if (!snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    syncTabState();
    renderHeaderAndKpis(snapshot);
    renderBody(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    for (let i = 0; i < staticCleanups.length; i += 1) {
      staticCleanups[i]();
    }
    staticCleanups.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  } else {
    syncTabState();
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
