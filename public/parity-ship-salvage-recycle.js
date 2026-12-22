// Pure-DOM Shipwright Salvage, Insurance & Scrap Recycling UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const TAB_KEYS = Object.freeze(['queue', 'scrap', 'insurance']);
const TAB_LABELS = Object.freeze({
  queue: 'Salvage Queue',
  scrap: 'Scrap & Credits',
  insurance: 'Ship Insurance',
});

const PART_KIND_OPTIONS = Object.freeze([
  ['reactor', 'Reactor'],
  ['engine', 'Engine'],
  ['shield', 'Shield Generator'],
  ['armor', 'Armor Plating'],
  ['capacitor', 'Capacitor'],
  ['booster', 'Booster'],
  ['weapon', 'Weapon'],
  ['droid_interface', 'Droid Interface'],
  ['cargo_hold', 'Cargo Hold'],
  ['chassis', 'Chassis Frame'],
]);

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function setData(el, key, value) {
  if (el && el.dataset) {
    el.dataset[key] = String(value);
  }
  if (el && typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function formatNum(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.round(value));
}

function formatCooldown(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'Ready';
  const secs = Math.ceil(ms / 1000);
  return `Cooldown: ${secs}s`;
}

function parseStrictPositiveInt(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return NaN;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : NaN;
}

function parseFiniteNum(raw, fallback) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

export function mountShipSalvageRecyclePanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountShipSalvageRecyclePanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  let activeTab = TAB_KEYS.includes(options.initialTab) ? options.initialTab : 'queue';
  let lastSnapshot = null;
  let lastStatus = '';
  let lastStatusOk = true;
  let destroyed = false;

  const staticListeners = [];
  let dynamicListeners = [];

  function bind(target, eventName, handler, bucket = staticListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bucket.push({ target, eventName, handler });
  }

  function clearBucket(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i];
      if (typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.eventName, entry.handler);
      }
    }
    bucket.length = 0;
  }

  function setStatus(message, ok = true) {
    lastStatus = String(message ?? '');
    lastStatusOk = Boolean(ok);
    statusEl.textContent = lastStatus;
    setData(statusEl, 'ok', lastStatusOk ? 'true' : 'false');
  }

  const el = makeEl(doc, 'section', 'parity-ssr-panel');
  el.dataset.parityFeature = 'ship-salvage-recycle';
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('data-parity-feature', 'ship-salvage-recycle');
  }

  // Header
  const header = makeEl(doc, 'header', 'parity-ssr-header');
  const titleEl = makeEl(doc, 'h2', 'parity-ssr-title', options.title ?? 'Ship Salvage & Recycling');
  const metrics = makeEl(doc, 'div', 'parity-ssr-metrics');
  const tagBadge = makeEl(doc, 'span', 'parity-ssr-badge', 'PIHS');
  setData(tagBadge, 'ssrMetric', 'wireTag');
  const creditsEl = makeEl(doc, 'span', 'parity-ssr-credits', 'Credits: 0');
  setData(creditsEl, 'ssrMetric', 'credits');
  const scrapEl = makeEl(doc, 'span', 'parity-ssr-scrap', 'Scrap: 0');
  setData(scrapEl, 'ssrMetric', 'scrap');
  metrics.appendChild(tagBadge);
  metrics.appendChild(creditsEl);
  metrics.appendChild(scrapEl);
  header.appendChild(titleEl);
  header.appendChild(metrics);
  el.appendChild(header);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'parity-ssr-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const key = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'parity-ssr-tab', TAB_LABELS[key]);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'tab', key);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      syncTabButtons();
      renderBody(lastSnapshot ?? {});
    });
    tabButtons.set(key, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Status banner
  const statusEl = makeEl(doc, 'div', 'parity-ssr-status', '');
  statusEl.setAttribute('role', 'status');
  setData(statusEl, 'ok', 'true');
  el.appendChild(statusEl);

  // Body
  const bodyEl = makeEl(doc, 'div', 'parity-ssr-body');
  el.appendChild(bodyEl);

  function syncTabButtons() {
    for (const [key, btn] of tabButtons) {
      const selected = key === activeTab;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
  }

  function renderQueueTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-ssr-tab-panel');
    setData(wrap, 'tabPanel', 'queue');

    // Queue part form
    const form = makeEl(doc, 'div', 'parity-ssr-form');
    const nameInput = makeEl(doc, 'input', 'parity-ssr-input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Part name';
    setData(nameInput, 'field', 'partName');

    const kindSelect = makeEl(doc, 'select', 'parity-ssr-select');
    setData(kindSelect, 'field', 'partKind');
    for (let i = 0; i < PART_KIND_OPTIONS.length; i += 1) {
      const opt = makeEl(doc, 'option', '', PART_KIND_OPTIONS[i][1]);
      opt.value = PART_KIND_OPTIONS[i][0];
      kindSelect.appendChild(opt);
    }
    kindSelect.value = 'reactor';

    const tierInput = makeEl(doc, 'input', 'parity-ssr-input');
    tierInput.type = 'number';
    tierInput.value = '1';
    setData(tierInput, 'field', 'partTier');

    const massInput = makeEl(doc, 'input', 'parity-ssr-input');
    massInput.type = 'number';
    massInput.value = '500';
    setData(massInput, 'field', 'partMass');

    const condInput = makeEl(doc, 'input', 'parity-ssr-input');
    condInput.type = 'number';
    condInput.value = '1';
    setData(condInput, 'field', 'partCondition');

    const queueBtn = makeEl(doc, 'button', 'parity-ssr-btn', 'Queue Part');
    queueBtn.type = 'button';
    setData(queueBtn, 'action', 'queue-part');
    bind(queueBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.queuePart !== 'function') return;
      const tier = parseStrictPositiveInt(tierInput.value);
      const mass = parseFiniteNum(massInput.value, NaN);
      const condition = parseFiniteNum(condInput.value, NaN);
      const res = runtime.queuePart({
        name: nameInput.value,
        kind: kindSelect.value || 'reactor',
        tier,
        mass,
        condition,
      });
      if (res && res.ok) {
        setStatus(`Queued ${res.part?.name ?? 'part'}.`, true);
      } else {
        setStatus(`Queue failed: ${res?.error ?? 'unknown_error'}`, false);
      }
    }, dynamicListeners);

    form.appendChild(nameInput);
    form.appendChild(kindSelect);
    form.appendChild(tierInput);
    form.appendChild(massInput);
    form.appendChild(condInput);
    form.appendChild(queueBtn);
    wrap.appendChild(form);

    // Queue list
    const queue = (Array.isArray(snap?.queue) ? snap.queue : []).filter(
      (p) => p && typeof p === 'object' && !Array.isArray(p),
    );
    const list = makeEl(doc, 'ul', 'parity-ssr-queue-list');
    setData(list, 'list', 'queue');
    if (queue.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'parity-ssr-empty', 'No ship parts queued for salvage.'));
    } else {
      for (let i = 0; i < queue.length; i += 1) {
        const part = queue[i];
        const li = makeEl(doc, 'li', 'parity-ssr-queue-item');
        setData(li, 'partId', part.id);
        const est = part.estimate && typeof part.estimate === 'object' && !Array.isArray(part.estimate)
          ? part.estimate
          : {};
        const condPct = Math.round((Number.isFinite(part.condition) ? part.condition : 0) * 100);
        const info = makeEl(
          doc,
          'span',
          'parity-ssr-item-info',
          `${part.name} (${part.kind} Mk ${part.tier}, ${formatNum(part.mass)}kg, ${condPct}%) -> ${formatNum(est.scrapUnits)} scrap (~${formatNum(est.estimatedCredits)} cr)`,
        );
        li.appendChild(info);

        const actions = makeEl(doc, 'div', 'parity-ssr-item-actions');

        const estBtn = makeEl(doc, 'button', 'parity-ssr-btn', 'Estimate');
        estBtn.type = 'button';
        setData(estBtn, 'action', 'estimate-part');
        setData(estBtn, 'partId', part.id);
        bind(estBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.estimateYield !== 'function') return;
          const res = runtime.estimateYield(part.id);
          if (res && res.ok && res.estimate) {
            setStatus(
              `Estimate ${part.id}: ${formatNum(res.estimate.scrapUnits)} ${res.estimate.scrapType} scrap (~${formatNum(res.estimate.estimatedCredits)} cr)`,
              true,
            );
          } else {
            setStatus(`Estimate failed: ${res?.error ?? 'unknown_error'}`, false);
          }
        }, dynamicListeners);

        const salvageBtn = makeEl(doc, 'button', 'parity-ssr-btn', 'Salvage');
        salvageBtn.type = 'button';
        setData(salvageBtn, 'action', 'salvage-part');
        setData(salvageBtn, 'partId', part.id);
        bind(salvageBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.salvagePart !== 'function') return;
          const res = runtime.salvagePart(part.id);
          if (res && res.ok) {
            setStatus(`Salvaged ${part.name}: +${formatNum(res.yield?.scrapUnits)} scrap.`, true);
          } else {
            setStatus(`Salvage failed: ${res?.error ?? 'unknown_error'}`, false);
          }
        }, dynamicListeners);

        const removeBtn = makeEl(doc, 'button', 'parity-ssr-btn', 'Remove');
        removeBtn.type = 'button';
        setData(removeBtn, 'action', 'remove-part');
        setData(removeBtn, 'partId', part.id);
        bind(removeBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.removePart !== 'function') return;
          const res = runtime.removePart(part.id);
          if (res && res.ok) {
            setStatus(`Removed ${part.id} from queue.`, true);
          } else {
            setStatus(`Remove failed: ${res?.error ?? 'unknown_error'}`, false);
          }
        }, dynamicListeners);

        actions.appendChild(estBtn);
        actions.appendChild(salvageBtn);
        actions.appendChild(removeBtn);
        li.appendChild(actions);
        list.appendChild(li);
      }
    }
    wrap.appendChild(list);
    bodyEl.appendChild(wrap);
  }

  function renderScrapTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-ssr-tab-panel');
    setData(wrap, 'tabPanel', 'scrap');

    const byType = snap?.scrapByType && typeof snap.scrapByType === 'object' && !Array.isArray(snap.scrapByType)
      ? snap.scrapByType
      : {};
    const breakdown = makeEl(
      doc,
      'div',
      'parity-ssr-breakdown',
      `Alloy: ${formatNum(byType.alloy)} | Electronics: ${formatNum(byType.electronics)} | Hull Plate: ${formatNum(byType.hull_plate)}`,
    );
    setData(breakdown, 'ssrMetric', 'scrapBreakdown');
    wrap.appendChild(breakdown);

    // Sell scrap form
    const form = makeEl(doc, 'div', 'parity-ssr-form');
    const qtyInput = makeEl(doc, 'input', 'parity-ssr-input');
    qtyInput.type = 'number';
    qtyInput.placeholder = 'Scrap qty';
    qtyInput.value = '10';
    setData(qtyInput, 'field', 'sellQty');

    const priceInput = makeEl(doc, 'input', 'parity-ssr-input');
    priceInput.type = 'number';
    priceInput.placeholder = 'Unit price';
    priceInput.value = '20';
    setData(priceInput, 'field', 'sellUnitPrice');

    const sellBtn = makeEl(doc, 'button', 'parity-ssr-btn', 'Sell Scrap');
    sellBtn.type = 'button';
    setData(sellBtn, 'action', 'sell-scrap');
    bind(sellBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.sellScrap !== 'function') return;
      const qty = parseStrictPositiveInt(qtyInput.value);
      const unitPrice = parseFiniteNum(priceInput.value, NaN);
      const res = runtime.sellScrap(qty, unitPrice);
      if (res && res.ok) {
        setStatus(`Sold ${formatNum(res.qty)} scrap for ${formatNum(res.totalCredits)} cr.`, true);
      } else {
        setStatus(`Sale failed: ${res?.error ?? 'unknown_error'}`, false);
      }
    }, dynamicListeners);

    form.appendChild(qtyInput);
    form.appendChild(priceInput);
    form.appendChild(sellBtn);
    wrap.appendChild(form);

    // Credit ledger
    const ledger = (Array.isArray(snap?.ledger) ? snap.ledger : []).filter(
      (e) => e && typeof e === 'object' && !Array.isArray(e),
    );
    const list = makeEl(doc, 'ul', 'parity-ssr-ledger-list');
    setData(list, 'list', 'ledger');
    if (ledger.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'parity-ssr-empty', 'No salvage or credit transactions recorded.'));
    } else {
      for (let i = ledger.length - 1; i >= 0; i -= 1) {
        const entry = ledger[i];
        const li = makeEl(
          doc,
          'li',
          'parity-ssr-ledger-item',
          `[${entry.kind}] ${entry.label} | scrap ${entry.scrapDelta >= 0 ? '+' : ''}${formatNum(entry.scrapDelta)} | cr ${entry.creditDelta >= 0 ? '+' : ''}${formatNum(entry.creditDelta)} | bal ${formatNum(entry.balanceAfter)} cr`,
        );
        list.appendChild(li);
      }
    }
    wrap.appendChild(list);
    bodyEl.appendChild(wrap);
  }

  function renderInsuranceTab(snap) {
    const wrap = makeEl(doc, 'div', 'parity-ssr-tab-panel');
    setData(wrap, 'tabPanel', 'insurance');

    // Insure ship form
    const form = makeEl(doc, 'div', 'parity-ssr-form');
    const shipIdInput = makeEl(doc, 'input', 'parity-ssr-input');
    shipIdInput.type = 'text';
    shipIdInput.placeholder = 'Ship ID';
    setData(shipIdInput, 'field', 'shipId');

    const feeInput = makeEl(doc, 'input', 'parity-ssr-input');
    feeInput.type = 'number';
    feeInput.placeholder = 'Insurance fee';
    feeInput.value = '1000';
    setData(feeInput, 'field', 'insuranceFee');

    const insureBtn = makeEl(doc, 'button', 'parity-ssr-btn', 'Insure Ship');
    insureBtn.type = 'button';
    setData(insureBtn, 'action', 'insure-ship');
    bind(insureBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.insureShip !== 'function') return;
      const fee = parseStrictPositiveInt(feeInput.value);
      const res = runtime.insureShip(shipIdInput.value, fee);
      if (res && res.ok) {
        setStatus(`Insured ${res.policy?.shipId ?? shipIdInput.value} for ${formatNum(fee)} cr.`, true);
      } else {
        setStatus(`Insurance failed: ${res?.error ?? 'unknown_error'}`, false);
      }
    }, dynamicListeners);

    form.appendChild(shipIdInput);
    form.appendChild(feeInput);
    form.appendChild(insureBtn);
    wrap.appendChild(form);

    // Policies list
    const policies = (Array.isArray(snap?.policies) ? snap.policies : []).filter(
      (p) => p && typeof p === 'object' && !Array.isArray(p),
    );
    const list = makeEl(doc, 'ul', 'parity-ssr-policy-list');
    setData(list, 'list', 'policies');
    if (policies.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'parity-ssr-empty', 'No active ship insurance policies.'));
    } else {
      for (let i = 0; i < policies.length; i += 1) {
        const policy = policies[i];
        const li = makeEl(doc, 'li', 'parity-ssr-policy-item');
        setData(li, 'shipId', policy.shipId);
        const stateText = policy.expired
          ? 'Expired'
          : policy.ready
            ? 'Ready'
            : formatCooldown(policy.cooldownRemainingMs);
        const info = makeEl(
          doc,
          'span',
          'parity-ssr-item-info',
          `${policy.shipName} (${policy.shipId}) | Fee: ${formatNum(policy.fee)} cr | Payout: ${formatNum(policy.coverageValue)} cr | Claims: ${formatNum(policy.claimsCount)} | ${stateText}`,
        );
        li.appendChild(info);

        const claimBtn = makeEl(doc, 'button', 'parity-ssr-btn', 'Claim Loss');
        claimBtn.type = 'button';
        claimBtn.disabled = !policy.ready;
        setData(claimBtn, 'action', 'claim-loss');
        setData(claimBtn, 'shipId', policy.shipId);
        bind(claimBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.claimLoss !== 'function') return;
          const res = runtime.claimLoss(policy.shipId, lastSnapshot?.nowMs);
          if (res && res.ok) {
            setStatus(`Claim paid for ${policy.shipId}: +${formatNum(res.payout)} cr.`, true);
          } else {
            setStatus(`Claim failed: ${res?.error ?? 'unknown_error'}`, false);
          }
        }, dynamicListeners);
        li.appendChild(claimBtn);
        list.appendChild(li);
      }
    }
    wrap.appendChild(list);
    bodyEl.appendChild(wrap);
  }

  function renderBody(snap) {
    clearBucket(dynamicListeners);
    clearNode(bodyEl);
    if (activeTab === 'queue') {
      renderQueueTab(snap);
    } else if (activeTab === 'scrap') {
      renderScrapTab(snap);
    } else {
      renderInsuranceTab(snap);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
    lastSnapshot = snap;
    tagBadge.textContent = snap.shipWireTag ? String(snap.shipWireTag) : 'PIHS';
    creditsEl.textContent = `Credits: ${formatNum(snap.credits)}`;
    scrapEl.textContent = `Scrap: ${formatNum(snap.scrapBalance)}`;
    syncTabButtons();
    renderBody(snap);
  }

  container.appendChild(el);
  const unsub = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  const initialSnap = options.snapshot
    ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  update(initialSnap);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsub === 'function') unsub();
    clearBucket(dynamicListeners);
    clearBucket(staticListeners);
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
