// Pure-DOM two-pane Secure Trade Handshake panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps,
// zero browser globals required at module import time.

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

function removeAttr(node, name) {
  if (typeof node.removeAttribute === 'function') {
    node.removeAttribute(name);
  }
}

function setHidden(node, hidden) {
  const flag = Boolean(hidden);
  node.hidden = flag;
  if (flag) {
    setAttr(node, 'hidden', '');
    setAttr(node, 'aria-hidden', 'true');
  } else {
    removeAttr(node, 'hidden');
    removeAttr(node, 'aria-hidden');
  }
}

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatCredits(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n.toLocaleString('en-US')} cr`;
}

function formatSeconds(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  return `${Math.ceil(ms / 1000)}s`;
}

function formatStatusLabel(accepted, verified, phase) {
  if (phase === 'completed') return 'Completed';
  if (verified) return 'Verified';
  if (accepted) return 'Accepted';
  if (phase === 'verifying') return 'Awaiting Verify';
  return 'Pending';
}

export function mountSecureTradeHandshakePanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountSecureTradeHandshakePanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountSecureTradeHandshakePanel requires a runtime instance');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSecureTradeHandshakePanel requires a valid DOM document');
  }

  let destroyed = false;
  let unsubscribe = null;
  const listeners = [];

  function listen(target, event, handler) {
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  const root = makeEl(doc, 'section', 'swg-parity-secure-trade');
  setData(root, 'parityFeature', 'secure-trade-handshake');
  setAttr(root, 'aria-label', 'Secure Trade Handshake');

  // Header
  const header = makeEl(doc, 'header', 'swg-sth-header');
  const titleEl = makeEl(doc, 'h2', 'swg-sth-title', 'Secure Trade');
  const partnerEl = makeEl(doc, 'span', 'swg-sth-partner', 'Partner: none');
  setData(partnerEl, 'role', 'partner');
  const phaseBadge = makeEl(doc, 'span', 'swg-sth-phase', 'idle');
  setData(phaseBadge, 'role', 'phase');
  const timeoutEl = makeEl(doc, 'span', 'swg-sth-timeout', '0s');
  setData(timeoutEl, 'role', 'timeout');
  header.appendChild(titleEl);
  header.appendChild(partnerEl);
  header.appendChild(phaseBadge);
  header.appendChild(timeoutEl);
  root.appendChild(header);

  // Anti-scam warning banner
  const alertBanner = makeEl(doc, 'div', 'swg-sth-alert', '');
  setData(alertBanner, 'role', 'anti-scam-banner');
  setAttr(alertBanner, 'role', 'alert');
  setHidden(alertBanner, true);
  root.appendChild(alertBanner);

  // Two-pane trade offer area
  const panes = makeEl(doc, 'div', 'swg-sth-panes');

  // Left pane: My Offer
  const selfPane = makeEl(doc, 'section', 'swg-sth-pane swg-sth-pane-self');
  setData(selfPane, 'pane', 'self');
  const selfHeader = makeEl(doc, 'div', 'swg-sth-pane-header');
  const selfTitle = makeEl(doc, 'h3', 'swg-sth-pane-title', 'My Offer');
  const selfStatus = makeEl(doc, 'span', 'swg-sth-status', 'Pending');
  setData(selfStatus, 'role', 'self-status');
  selfHeader.appendChild(selfTitle);
  selfHeader.appendChild(selfStatus);
  const selfItemsList = makeEl(doc, 'ul', 'swg-sth-items');
  setData(selfItemsList, 'role', 'self-items');
  const selfCreditsRow = makeEl(doc, 'div', 'swg-sth-credits');
  const selfCreditsLabel = makeEl(doc, 'span', 'swg-sth-credits-value', '0 cr');
  setData(selfCreditsLabel, 'role', 'self-credits');
  selfCreditsRow.appendChild(selfCreditsLabel);
  selfPane.appendChild(selfHeader);
  selfPane.appendChild(selfItemsList);
  selfPane.appendChild(selfCreditsRow);

  // Right pane: Partner Offer
  const partnerPane = makeEl(doc, 'section', 'swg-sth-pane swg-sth-pane-partner');
  setData(partnerPane, 'pane', 'partner');
  const partnerHeader = makeEl(doc, 'div', 'swg-sth-pane-header');
  const partnerTitle = makeEl(doc, 'h3', 'swg-sth-pane-title', 'Partner Offer');
  const partnerStatus = makeEl(doc, 'span', 'swg-sth-status', 'Pending');
  setData(partnerStatus, 'role', 'partner-status');
  partnerHeader.appendChild(partnerTitle);
  partnerHeader.appendChild(partnerStatus);
  const partnerItemsList = makeEl(doc, 'ul', 'swg-sth-items');
  setData(partnerItemsList, 'role', 'partner-items');
  const partnerCreditsRow = makeEl(doc, 'div', 'swg-sth-credits');
  const partnerCreditsLabel = makeEl(doc, 'span', 'swg-sth-credits-value', '0 cr');
  setData(partnerCreditsLabel, 'role', 'partner-credits');
  partnerCreditsRow.appendChild(partnerCreditsLabel);
  partnerPane.appendChild(partnerHeader);
  partnerPane.appendChild(partnerItemsList);
  partnerPane.appendChild(partnerCreditsRow);

  panes.appendChild(selfPane);
  panes.appendChild(partnerPane);
  root.appendChild(panes);

  // Action bar
  const actions = makeEl(doc, 'div', 'swg-sth-actions');
  const acceptBtn = makeEl(doc, 'button', 'swg-sth-btn swg-sth-btn-accept', 'Accept');
  acceptBtn.type = 'button';
  setData(acceptBtn, 'role', 'btn-accept');
  const verifyBtn = makeEl(doc, 'button', 'swg-sth-btn swg-sth-btn-verify', 'Verify');
  verifyBtn.type = 'button';
  setData(verifyBtn, 'role', 'btn-verify');
  const abortBtn = makeEl(doc, 'button', 'swg-sth-btn swg-sth-btn-abort', 'Abort');
  abortBtn.type = 'button';
  setData(abortBtn, 'role', 'btn-abort');

  listen(acceptBtn, 'click', () => {
    if (destroyed || acceptBtn.disabled) return;
    if (typeof runtime.toggleAccept === 'function') {
      runtime.toggleAccept();
    }
  });

  listen(verifyBtn, 'click', () => {
    if (destroyed || verifyBtn.disabled) return;
    if (typeof runtime.confirmVerify === 'function') {
      runtime.confirmVerify();
    }
  });

  listen(abortBtn, 'click', () => {
    if (destroyed || abortBtn.disabled) return;
    if (typeof runtime.abortTrade === 'function') {
      runtime.abortTrade('user_abort');
    }
  });

  actions.appendChild(acceptBtn);
  actions.appendChild(verifyBtn);
  actions.appendChild(abortBtn);
  root.appendChild(actions);

  // Audit Log pane
  const auditSection = makeEl(doc, 'section', 'swg-sth-audit');
  setData(auditSection, 'pane', 'audit-log');
  const auditTitle = makeEl(doc, 'h3', 'swg-sth-audit-title', 'Audit Log');
  const auditList = makeEl(doc, 'ul', 'swg-sth-audit-list');
  setData(auditList, 'role', 'audit-log');
  auditSection.appendChild(auditTitle);
  auditSection.appendChild(auditList);
  root.appendChild(auditSection);

  function renderItems(listEl, items, emptyText) {
    clearChildren(listEl);
    if (!Array.isArray(items) || items.length === 0) {
      const emptyRow = makeEl(doc, 'li', 'swg-sth-item-empty', emptyText);
      listEl.appendChild(emptyRow);
      return;
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || typeof item !== 'object') continue;
      const qty = typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity > 1
        ? ` x${Math.trunc(item.quantity)}`
        : '';
      const label = `${item.name ?? item.id ?? 'Item'}${qty}`;
      const row = makeEl(doc, 'li', 'swg-sth-item', label);
      setData(row, 'itemId', item.id ?? '');
      listEl.appendChild(row);
    }
  }

  function renderAuditLog(entries) {
    clearChildren(auditList);
    if (!Array.isArray(entries) || entries.length === 0) {
      const empty = makeEl(doc, 'li', 'swg-sth-audit-empty', 'No trade events yet.');
      auditList.appendChild(empty);
      return;
    }
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (!entry || typeof entry !== 'object') continue;
      const at = typeof entry.atMs === 'number' && Number.isFinite(entry.atMs) ? Math.trunc(entry.atMs) : 0;
      const text = `[${at}ms] ${entry.event ?? 'event'}: ${entry.message ?? ''}`;
      const li = makeEl(doc, 'li', 'swg-sth-audit-entry', text);
      setData(li, 'event', entry.event ?? 'event');
      auditList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;

    const phase = typeof snapshot.phase === 'string' ? snapshot.phase : 'idle';
    const partnerText = snapshot.partnerId ? `Partner: ${snapshot.partnerId}` : 'Partner: none';
    partnerEl.textContent = partnerText;
    phaseBadge.textContent = phase;
    setData(phaseBadge, 'phase', phase);
    timeoutEl.textContent = snapshot.active ? formatSeconds(snapshot.remainingMs) : '0s';

    if (snapshot.lastInvalidationReason) {
      alertBanner.textContent = `Anti-scam reset: ${snapshot.lastInvalidationReason}`;
      setHidden(alertBanner, false);
    } else {
      alertBanner.textContent = '';
      setHidden(alertBanner, true);
    }

    renderItems(selfItemsList, snapshot.selfItems, 'No items offered.');
    renderItems(partnerItemsList, snapshot.partnerItems, 'No items offered.');
    selfCreditsLabel.textContent = formatCredits(snapshot.selfCredits);
    partnerCreditsLabel.textContent = formatCredits(snapshot.partnerCredits);

    selfStatus.textContent = formatStatusLabel(snapshot.selfAccepted, snapshot.selfVerified, phase);
    partnerStatus.textContent = formatStatusLabel(snapshot.partnerAccepted, snapshot.partnerVerified, phase);

    const canToggleAccept = phase === 'negotiating' || phase === 'verifying';
    acceptBtn.disabled = !canToggleAccept;
    acceptBtn.textContent = snapshot.selfAccepted ? 'Unaccept' : 'Accept';

    const canVerify =
      phase === 'verifying' &&
      Boolean(snapshot.bothAccepted) &&
      !snapshot.selfVerified &&
      !snapshot.verificationStale;
    verifyBtn.disabled = !canVerify;

    abortBtn.disabled = !snapshot.active;

    renderAuditLog(snapshot.auditLog);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    while (listeners.length > 0) {
      const { target, event, handler } = listeners.pop();
      target.removeEventListener(event, handler);
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  container.appendChild(root);

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      update(snap);
    });
  }

  const initialSnap =
    options.snapshot ?? (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initialSnap) {
    update(initialSnap);
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
