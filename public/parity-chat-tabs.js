// Pure-DOM Multi-Tab SWG Chat Window panel renderer.
// Uses only safe DOM node creation and textContent assignment; zero external deps.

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

export function mountChatTabsPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const rootBindings = [];
  let tabBindings = [];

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

  const root = makeEl(doc, 'section', 'parity-chat-tabs-panel');
  setData(root, 'parityFeature', 'chat-tabs');
  root.setAttribute('data-parity-feature', 'chat-tabs');

  // Header
  const header = makeEl(doc, 'header', 'pct-header');
  const titleEl = makeEl(doc, 'h2', 'pct-title', opts.title || 'Chat');
  const channelIndicator = makeEl(doc, 'span', 'pct-active-channel', '#spatial');
  setData(channelIndicator, 'role', 'active-channel');
  header.appendChild(titleEl);
  header.appendChild(channelIndicator);
  root.appendChild(header);

  // Tab strip
  const tabStrip = makeEl(doc, 'div', 'pct-tab-strip');
  tabStrip.setAttribute('role', 'tablist');
  root.appendChild(tabStrip);

  // Active tab channel pills
  const channelList = makeEl(doc, 'div', 'pct-channel-list');
  root.appendChild(channelList);

  // Filtered message history
  const logEl = makeEl(doc, 'ul', 'pct-message-log');
  logEl.setAttribute('role', 'log');
  logEl.setAttribute('aria-live', 'polite');
  root.appendChild(logEl);

  // Status feedback
  const statusEl = makeEl(doc, 'div', 'pct-status', '');
  root.appendChild(statusEl);

  // Input submit bar
  const form = makeEl(doc, 'form', 'pct-input-form');
  const input = makeEl(doc, 'input', 'pct-input');
  input.setAttribute('type', 'text');
  input.setAttribute('placeholder', 'Say or /tell, /r, /g, /guild, /who, /join...');
  input.setAttribute('aria-label', 'Chat input');
  const submitBtn = makeEl(doc, 'button', 'pct-submit', 'Send');
  submitBtn.setAttribute('type', 'submit');
  form.appendChild(input);
  form.appendChild(submitBtn);
  root.appendChild(form);

  let destroyed = false;

  function renderTabs(snapshot) {
    clearBindings(tabBindings);
    clearChildren(tabStrip);
    const tabs = Array.isArray(snapshot?.tabs)
      ? snapshot.tabs.filter((t) => t && typeof t === 'object')
      : [];
    for (const tab of tabs) {
      const btn = makeEl(
        doc,
        'button',
        tab.active ? 'pct-tab pct-tab-active' : 'pct-tab',
        tab.unread > 0 ? `${tab.title} (${tab.unread})` : tab.title,
      );
      btn.setAttribute('type', 'button');
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', tab.active ? 'true' : 'false');
      setData(btn, 'tabId', tab.id);
      bind(btn, 'click', () => {
        if (destroyed) return;
        if (typeof runtime?.selectTab === 'function') {
          runtime.selectTab(tab.id);
        }
      }, tabBindings);
      tabStrip.appendChild(btn);
    }
  }

  function renderChannels(snapshot) {
    const activeChannel = snapshot?.activeChannel || 'spatial';
    channelIndicator.textContent = `#${activeChannel}`;
    setData(channelIndicator, 'channel', activeChannel);

    clearChildren(channelList);
    const tabs = Array.isArray(snapshot?.tabs)
      ? snapshot.tabs.filter((t) => t && typeof t === 'object')
      : [];
    const activeTab = tabs.find((t) => t.active) ?? tabs[0] ?? null;
    const channels = Array.isArray(activeTab?.channels) ? activeTab.channels : [];
    for (const ch of channels) {
      if (typeof ch !== 'string') continue;
      const pill = makeEl(
        doc,
        'span',
        ch === activeChannel ? 'pct-channel-pill pct-channel-pill-active' : 'pct-channel-pill',
        ch,
      );
      setData(pill, 'channel', ch);
      channelList.appendChild(pill);
    }
  }

  function renderMessages(snapshot) {
    clearChildren(logEl);
    const tabs = Array.isArray(snapshot?.tabs)
      ? snapshot.tabs.filter((t) => t && typeof t === 'object')
      : [];
    const activeTab = tabs.find((t) => t.active) ?? null;
    const messages = Array.isArray(activeTab?.messages)
      ? activeTab.messages
      : (Array.isArray(snapshot?.messages) ? snapshot.messages : []);

    if (messages.length === 0) {
      const empty = makeEl(doc, 'li', 'pct-empty', 'No messages yet.');
      logEl.appendChild(empty);
      return;
    }

    for (const msg of messages) {
      if (!msg || typeof msg !== 'object') continue;
      const item = makeEl(doc, 'li', 'pct-message');
      setData(item, 'channel', msg.channel ?? '');
      const chSpan = makeEl(doc, 'span', 'pct-msg-channel', `[${msg.channel ?? 'system'}] `);
      const senderSpan = makeEl(doc, 'span', 'pct-msg-sender', `${msg.sender ?? 'System'}: `);
      const textSpan = makeEl(doc, 'span', 'pct-msg-text', msg.text ?? '');
      item.appendChild(chSpan);
      item.appendChild(senderSpan);
      item.appendChild(textSpan);
      logEl.appendChild(item);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot && typeof snapshot === 'object'
      ? snapshot
      : (typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    if (!raw || typeof raw !== 'object') return;
    const snap = raw;
    renderTabs(snap);
    renderChannels(snap);
    renderMessages(snap);
  }

  function handleSubmit(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    if (destroyed) return;
    const raw = typeof input.value === 'string' ? input.value : '';
    if (typeof runtime?.submitInput !== 'function') return;
    const res = runtime.submitInput(raw);
    if (res && res.ok) {
      input.value = '';
      statusEl.textContent = '';
      if (res.packet && typeof opts.onSendPacket === 'function') {
        opts.onSendPacket(res.packet);
      }
    } else if (res && res.error) {
      statusEl.textContent = `Error: ${res.error}`;
    }
  }

  bind(form, 'submit', handleSubmit);
  container.appendChild(root);

  const unsubscribe = typeof runtime?.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  update(typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : null);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearBindings(tabBindings);
    clearBindings(rootBindings);
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    } else if (typeof container.removeChild === 'function') {
      container.removeChild(root);
    }
  }

  return { el: root, update, destroy };
}
