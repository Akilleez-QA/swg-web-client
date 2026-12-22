// Pure-DOM NPC Conversation & STF Dialogue panel renderer.
// Uses only safe DOM node creation and textContent assignment; zero unsafe sinks.

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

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

function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function mountNpcConversationPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const rootBindings = [];
  let responseBindings = [];

  function bind(node, event, handler, bucket = rootBindings) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearBindings(bucket) {
    for (const { node, event, handler } of bucket) {
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  const root = makeEl(doc, 'section', 'parity-npc-conversation-panel');
  setData(root, 'parityFeature', 'npc-conversation');
  root.setAttribute('data-parity-feature', 'npc-conversation');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', opts.title || 'NPC Conversation');
  root.setAttribute('tabindex', '0');

  // Speaker header
  const header = makeEl(doc, 'header', 'pnc-header');
  const speakerInfo = makeEl(doc, 'div', 'pnc-speaker-info');
  const speakerNameEl = makeEl(doc, 'h2', 'pnc-speaker-name', 'No Active Conversation');
  const speakerMetaEl = makeEl(doc, 'span', 'pnc-speaker-meta', '');
  const stateBadgeEl = makeEl(doc, 'span', 'pnc-state-badge', 'idle');
  setData(stateBadgeEl, 'state', 'idle');
  speakerInfo.appendChild(speakerNameEl);
  speakerInfo.appendChild(speakerMetaEl);
  speakerInfo.appendChild(stateBadgeEl);

  const closeBtn = makeEl(doc, 'button', 'pnc-close-btn', 'Close');
  closeBtn.setAttribute('type', 'button');
  closeBtn.setAttribute('aria-label', 'Close conversation');
  header.appendChild(speakerInfo);
  header.appendChild(closeBtn);
  root.appendChild(header);

  // Message body
  const body = makeEl(doc, 'div', 'pnc-body');
  const messageEl = makeEl(doc, 'p', 'pnc-message', '');
  messageEl.setAttribute('role', 'status');
  messageEl.setAttribute('aria-live', 'polite');
  const endLabelEl = makeEl(doc, 'div', 'pnc-end-label', '');
  body.appendChild(messageEl);
  body.appendChild(endLabelEl);
  root.appendChild(body);

  // Numbered responses (1..9 shortcuts)
  const responsesEl = makeEl(doc, 'div', 'pnc-responses');
  responsesEl.setAttribute('role', 'group');
  responsesEl.setAttribute('aria-label', 'Conversation responses');
  root.appendChild(responsesEl);

  // Status feedback
  const statusEl = makeEl(doc, 'div', 'pnc-status', '');
  root.appendChild(statusEl);

  // Conversation history log
  const logHeading = makeEl(doc, 'h3', 'pnc-log-heading', 'Conversation Log');
  const logEl = makeEl(doc, 'ul', 'pnc-log');
  logEl.setAttribute('role', 'log');
  logEl.setAttribute('aria-live', 'polite');
  root.appendChild(logHeading);
  root.appendChild(logEl);

  let destroyed = false;
  let currentState = 'idle';
  let currentResponses = [];

  function triggerSelect(index) {
    if (destroyed || typeof runtime?.selectResponse !== 'function') return;
    const res = runtime.selectResponse(index);
    if (res && res.ok) {
      statusEl.textContent = '';
      if (res.packet && typeof opts.onSendPacket === 'function') {
        opts.onSendPacket(res.packet);
      }
    } else if (res && res.reason) {
      statusEl.textContent = `Unable to select response: ${res.reason}`;
    }
  }

  function triggerClose() {
    if (destroyed || typeof runtime?.stopConversation !== 'function') return;
    const res = runtime.stopConversation();
    if (res && res.ok) {
      statusEl.textContent = '';
      if (typeof opts.onClose === 'function') {
        opts.onClose(res);
      }
    } else if (res && res.reason && res.reason !== 'idle') {
      statusEl.textContent = `Unable to close conversation: ${res.reason}`;
    }
  }

  function renderHeader(snapshot) {
    const state = typeof snapshot?.state === 'string' ? snapshot.state : 'idle';
    const speaker = snapshot?.speaker ?? {};
    currentState = state;

    const displayName = speaker.name
      ? speaker.name
      : (speaker.id ? `NPC ${speaker.id}` : 'No Active Conversation');
    speakerNameEl.textContent = displayName;

    const metaParts = [];
    if (speaker.title) metaParts.push(speaker.title);
    if (speaker.conversationName) metaParts.push(speaker.conversationName);
    if (speaker.id && speaker.name) metaParts.push(`#${speaker.id}`);
    speakerMetaEl.textContent = metaParts.join(' • ');

    stateBadgeEl.textContent = state;
    setData(stateBadgeEl, 'state', state);
    setData(root, 'state', state);
    root.setAttribute('data-state', state);

    closeBtn.disabled = state === 'idle';
  }

  function renderMessage(snapshot) {
    const msg = typeof snapshot?.currentMessage === 'string'
      ? snapshot.currentMessage
      : (typeof snapshot?.prompt === 'string' ? snapshot.prompt : '');
    messageEl.textContent = msg;
    const endLabel = typeof snapshot?.endLabel === 'string' ? snapshot.endLabel : '';
    endLabelEl.textContent = endLabel;
  }

  function renderResponses(snapshot) {
    clearBindings(responseBindings);
    clearChildren(responsesEl);

    const rawList = Array.isArray(snapshot?.responses)
      ? snapshot.responses
      : (Array.isArray(snapshot?.choices)
        ? snapshot.choices.map((text, index) => ({
          index,
          key: index < 9 ? String(index + 1) : null,
          text: String(text ?? ''),
        }))
        : []);

    currentResponses = rawList;

    if (rawList.length === 0) {
      return;
    }

    const selectable = snapshot?.state === 'active';
    for (let i = 0; i < rawList.length; i += 1) {
      const item = rawList[i];
      const idx = Number.isInteger(item?.index) ? item.index : i;
      const key = item?.key ?? (idx < 9 ? String(idx + 1) : null);
      const text = typeof item?.text === 'string' ? item.text : '';

      const btn = makeEl(doc, 'button', 'pnc-response-btn');
      btn.setAttribute('type', 'button');
      btn.disabled = !selectable;
      setData(btn, 'index', idx);
      btn.setAttribute('data-index', String(idx));
      if (key) {
        setData(btn, 'key', key);
        btn.setAttribute('data-key', key);
        const keySpan = makeEl(doc, 'span', 'pnc-response-key', `[${key}] `);
        btn.appendChild(keySpan);
      }
      const textSpan = makeEl(doc, 'span', 'pnc-response-text', text);
      btn.appendChild(textSpan);

      bind(btn, 'click', () => {
        if (destroyed) return;
        triggerSelect(idx);
      }, responseBindings);

      responsesEl.appendChild(btn);
    }
  }

  function renderLog(snapshot) {
    clearChildren(logEl);
    const entries = Array.isArray(snapshot?.history) ? snapshot.history : [];
    if (entries.length === 0) {
      const empty = makeEl(doc, 'li', 'pnc-log-empty', 'No dialogue yet.');
      logEl.appendChild(empty);
      return;
    }

    for (const entry of entries) {
      const role = entry?.role === 'player' ? 'player' : 'npc';
      const item = makeEl(doc, 'li', `pnc-log-entry pnc-log-${role}`);
      setData(item, 'role', role);
      const speakerLabel = entry?.speakerName
        ? entry.speakerName
        : (role === 'player' ? 'You' : 'NPC');
      const speakerSpan = makeEl(doc, 'span', 'pnc-log-speaker', `${speakerLabel}: `);
      const textSpan = makeEl(doc, 'span', 'pnc-log-text', entry?.text ?? '');
      item.appendChild(speakerSpan);
      item.appendChild(textSpan);
      logEl.appendChild(item);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot && typeof snapshot === 'object'
      ? snapshot
      : (typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    renderHeader(snap);
    renderMessage(snap);
    renderResponses(snap);
    renderLog(snap);
  }

  function handleKeyDown(ev) {
    if (destroyed || !ev) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isEditableTarget(ev.target)) return;

    const key = typeof ev.key === 'string' ? ev.key : '';
    if (key === 'Escape' && currentState !== 'idle') {
      if (typeof ev.preventDefault === 'function') ev.preventDefault();
      triggerClose();
      return;
    }

    if (currentState !== 'active') return;
    if (/^[1-9]$/.test(key)) {
      const index = Number(key) - 1;
      if (index >= 0 && index < currentResponses.length) {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        triggerSelect(index);
      }
    }
  }

  bind(closeBtn, 'click', () => triggerClose());
  const keyboardTarget = opts.keyboardTarget ?? root;
  bind(keyboardTarget, 'keydown', handleKeyDown);

  container.appendChild(root);

  const unsubscribe = typeof runtime?.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  update(typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : null);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearBindings(responseBindings);
    clearBindings(rootBindings);
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    } else if (typeof container.removeChild === 'function') {
      container.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
