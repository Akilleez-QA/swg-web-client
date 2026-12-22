// Pure-DOM Zone Transition, Start Locations & Cloning Respawn panel.
// Zero external dependencies; zero imports; zero unsafe HTML sinks.
// Strictly uses safe DOM APIs and textContent.

function clearChildren(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node) return;
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  const attrName = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(attrName, String(value));
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatCoord(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.round(value));
}

function formatPercent(progress) {
  if (typeof progress !== 'number' || !Number.isFinite(progress)) return 0;
  const clamped = Math.max(0, Math.min(1, progress));
  return Math.round(clamped * 100);
}

export function mountZoneTransitionStartlocPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountZoneTransitionStartlocPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const bindings = [];
  let destroyed = false;
  let unsubscribe = null;
  let cardBindings = [];

  function on(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    bindings.push({ target, eventName, handler });
  }

  function clearCardBindings() {
    for (let i = 0; i < cardBindings.length; i += 1) {
      const b = cardBindings[i];
      if (b.target && typeof b.target.removeEventListener === 'function') {
        b.target.removeEventListener(b.eventName, b.handler);
      }
    }
    cardBindings = [];
  }

  const el = makeEl(doc, 'section', 'parity-zone-transition-startloc');
  setData(el, 'parityFeature', 'zone-transition-startloc');

  // Header
  const header = makeEl(doc, 'header', 'pzts-header');
  const titleEl = makeEl(doc, 'h2', 'pzts-title', options.title ?? 'Zone Transition & Start Locations');
  const stateBadge = makeEl(doc, 'span', 'pzts-state-badge', 'idle');
  setData(stateBadge, 'role', 'fsm-state');
  header.appendChild(titleEl);
  header.appendChild(stateBadge);
  el.appendChild(header);

  // Transfer status section
  const statusBox = makeEl(doc, 'div', 'pzts-status');
  const sceneEl = makeEl(doc, 'div', 'pzts-scene', 'Scene: none');
  setData(sceneEl, 'role', 'current-scene');
  const coordsEl = makeEl(doc, 'div', 'pzts-coords', 'Coords: (0, 0, 0)');
  setData(coordsEl, 'role', 'current-coords');
  const pendingEl = makeEl(doc, 'div', 'pzts-pending', 'Pending: none');
  setData(pendingEl, 'role', 'pending-transfer');
  const flagsEl = makeEl(doc, 'div', 'pzts-flags', 'Out: no | In: no');
  setData(flagsEl, 'role', 'transition-flags');
  statusBox.appendChild(sceneEl);
  statusBox.appendChild(coordsEl);
  statusBox.appendChild(pendingEl);
  statusBox.appendChild(flagsEl);
  el.appendChild(statusBox);

  // Loading progress bar
  const progressWrap = makeEl(doc, 'div', 'pzts-progress-wrap');
  const progressBar = makeEl(doc, 'div', 'pzts-progress-bar');
  setData(progressBar, 'role', 'progress-bar');
  setData(progressBar, 'progress', '0');
  progressBar.setAttribute('role', 'progressbar');
  progressBar.setAttribute('aria-valuemin', '0');
  progressBar.setAttribute('aria-valuemax', '100');
  progressBar.setAttribute('aria-valuenow', '0');
  const progressFill = makeEl(doc, 'div', 'pzts-progress-fill');
  setData(progressFill, 'role', 'progress-fill');
  if (progressFill.style) progressFill.style.width = '0%';
  progressBar.appendChild(progressFill);
  const progressLabel = makeEl(doc, 'span', 'pzts-progress-label', '0%');
  setData(progressLabel, 'role', 'progress-label');
  progressWrap.appendChild(progressBar);
  progressWrap.appendChild(progressLabel);
  el.appendChild(progressWrap);

  // Error banner
  const errorEl = makeEl(doc, 'div', 'pzts-error', '');
  setData(errorEl, 'role', 'error-banner');
  errorEl.hidden = true;
  el.appendChild(errorEl);

  // Start location cards
  const cardsSection = makeEl(doc, 'div', 'pzts-startlocs-section');
  const cardsHeading = makeEl(doc, 'h3', 'pzts-subheading', 'Start Locations');
  const cardsList = makeEl(doc, 'div', 'pzts-startloc-list');
  setData(cardsList, 'role', 'startloc-list');
  cardsSection.appendChild(cardsHeading);
  cardsSection.appendChild(cardsList);
  el.appendChild(cardsSection);

  // Action buttons
  const controls = makeEl(doc, 'div', 'pzts-controls');
  const confirmBtn = makeEl(doc, 'button', 'pzts-btn pzts-btn-confirm', 'Confirm Transfer');
  confirmBtn.type = 'button';
  setData(confirmBtn, 'role', 'btn-confirm');
  const cancelBtn = makeEl(doc, 'button', 'pzts-btn pzts-btn-cancel', 'Cancel Transfer');
  cancelBtn.type = 'button';
  setData(cancelBtn, 'role', 'btn-cancel');
  controls.appendChild(confirmBtn);
  controls.appendChild(cancelBtn);
  el.appendChild(controls);

  // Feedback line
  const feedbackEl = makeEl(doc, 'div', 'pzts-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  el.appendChild(feedbackEl);

  function setFeedback(text, tone = 'info') {
    feedbackEl.textContent = String(text ?? '');
    setData(feedbackEl, 'tone', tone);
  }

  on(confirmBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.confirmTransfer !== 'function') return;
    const res = runtime.confirmTransfer();
    if (res && res.ok) setFeedback(`Confirmed transfer to ${res.planet ?? 'scene'}`, 'ok');
    else setFeedback(`Confirm failed: ${res?.reason ?? 'unavailable'}`, 'error');
  });

  on(cancelBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.cancelTransfer !== 'function') return;
    const res = runtime.cancelTransfer();
    if (res && res.ok) setFeedback('Transfer cancelled', 'info');
    else setFeedback(`Cancel failed: ${res?.reason ?? 'idle'}`, 'error');
  });

  function renderCards(snapshot) {
    clearCardBindings();
    clearChildren(cardsList);
    const list = (Array.isArray(snapshot?.startLocations) ? snapshot.startLocations : []).filter(
      (loc) => loc && typeof loc === 'object' && !Array.isArray(loc),
    );
    if (list.length === 0) {
      const empty = makeEl(doc, 'div', 'pzts-empty', 'No start locations loaded.');
      setData(empty, 'role', 'startloc-empty');
      cardsList.appendChild(empty);
      return;
    }

    const selectedId = snapshot?.selectedStartLocationId ?? null;
    for (let i = 0; i < list.length; i += 1) {
      const loc = list[i];
      const isSelected = selectedId !== null && loc.id === selectedId;
      const isAvailable = Boolean(loc.available);

      const card = makeEl(doc, 'button', 'pzts-startloc-card');
      card.type = 'button';
      card.disabled = !isAvailable;
      setData(card, 'role', 'startloc-card');
      setData(card, 'startlocId', loc.id ?? '');
      setData(card, 'selected', isSelected ? 'true' : 'false');
      setData(card, 'available', isAvailable ? 'true' : 'false');

      const nameEl = makeEl(doc, 'span', 'pzts-card-name', loc.name ?? '');
      const planetEl = makeEl(doc, 'span', 'pzts-card-planet', loc.planet ?? '');
      const coordEl = makeEl(
        doc,
        'span',
        'pzts-card-coords',
        `(${formatCoord(loc.x)}, ${formatCoord(loc.z)})`,
      );
      const availEl = makeEl(
        doc,
        'span',
        'pzts-card-status',
        isAvailable ? (isSelected ? 'Selected' : 'Available') : 'Unavailable',
      );
      card.appendChild(nameEl);
      card.appendChild(planetEl);
      card.appendChild(coordEl);
      card.appendChild(availEl);

      const handler = () => {
        if (destroyed || !runtime || typeof runtime.selectStartLocation !== 'function') return;
        const res = runtime.selectStartLocation(loc.id);
        if (res && res.ok) setFeedback(`Selected ${loc.name}`, 'ok');
        else setFeedback(`Select failed: ${res?.reason ?? 'unavailable'}`, 'error');
      };
      if (typeof card.addEventListener === 'function') {
        card.addEventListener('click', handler);
        cardBindings.push({ target: card, eventName: 'click', handler });
      }
      cardsList.appendChild(card);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    const state = String(snapshot.state ?? 'idle');
    stateBadge.textContent = state;
    setData(stateBadge, 'state', state);

    sceneEl.textContent = `Scene: ${snapshot.currentScene ?? 'none'}`;
    const pos = snapshot.currentPosition && typeof snapshot.currentPosition === 'object' && !Array.isArray(snapshot.currentPosition)
      ? snapshot.currentPosition
      : {};
    coordsEl.textContent = `Coords: (${formatCoord(pos.x)}, ${formatCoord(pos.y)}, ${formatCoord(pos.z)})`;

    const pt = snapshot.pendingTransfer && typeof snapshot.pendingTransfer === 'object' && !Array.isArray(snapshot.pendingTransfer)
      ? snapshot.pendingTransfer
      : null;
    if (pt) {
      pendingEl.textContent = `Pending: ${pt.label ?? pt.planet ?? 'target'} (${pt.kind ?? 'transfer'})`;
    } else {
      pendingEl.textContent = 'Pending: none';
    }

    flagsEl.textContent = `Out: ${snapshot.transitioningOut ? 'yes' : 'no'} | In: ${snapshot.transitioningIn ? 'yes' : 'no'}`;

    const pct = formatPercent(snapshot.progress);
    setData(progressBar, 'progress', String(pct));
    progressBar.setAttribute('aria-valuenow', String(pct));
    if (progressFill.style) progressFill.style.width = `${pct}%`;
    progressLabel.textContent = `${pct}%`;

    if (snapshot.errorReason) {
      errorEl.hidden = false;
      errorEl.textContent = `Error: ${snapshot.errorReason}`;
    } else {
      errorEl.hidden = true;
      errorEl.textContent = '';
    }

    const canConfirm = Boolean(snapshot.pendingTransfer || snapshot.selectedStartLocationId);
    confirmBtn.disabled = !canConfirm || state === 'loadingScene';
    cancelBtn.disabled = state !== 'requesting' && state !== 'loadingScene' && state !== 'error';

    renderCards(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearCardBindings();
    for (let i = 0; i < bindings.length; i += 1) {
      const b = bindings[i];
      if (b.target && typeof b.target.removeEventListener === 'function') {
        b.target.removeEventListener(b.eventName, b.handler);
      }
    }
    bindings.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }
  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  return Object.freeze({ el, update, destroy });
}
