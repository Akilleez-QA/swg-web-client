// Pure-DOM Persistent Mail Browser & Composer panel renderer.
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

function formatTimestamp(timeStamp) {
  if (!Number.isInteger(timeStamp) || timeStamp <= 0) return '';
  return new Date(timeStamp * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

export function mountMailBrowserPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const persistentBindings = [];
  const dynamicBindings = [];
  const emitPacket = typeof opts.onSendPacket === 'function' ? opts.onSendPacket : null;

  function bind(node, event, handler, bucket = persistentBindings) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearDynamicBindings() {
    for (let i = 0; i < dynamicBindings.length; i += 1) {
      const { node, event, handler } = dynamicBindings[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    dynamicBindings.length = 0;
  }

  const root = makeEl(doc, 'div', 'parity-mail-browser');
  setData(root, 'parityFeature', 'mail-browser');
  root.setAttribute('data-parity-feature', 'mail-browser');

  // Header
  const header = makeEl(doc, 'header', 'pmb-header');
  const titleEl = makeEl(doc, 'h2', 'pmb-title', opts.title || 'Persistent Mail');
  const unreadBadge = makeEl(doc, 'span', 'pmb-unread-badge', '0 unread');
  setData(unreadBadge, 'role', 'unread-badge');
  unreadBadge.setAttribute('data-role', 'unread-badge');
  const statusEl = makeEl(doc, 'span', 'pmb-status', 'Offline');
  setData(statusEl, 'role', 'status');
  header.appendChild(titleEl);
  header.appendChild(unreadBadge);
  header.appendChild(statusEl);
  root.appendChild(header);

  // Inbox section
  const inboxSec = makeEl(doc, 'section', 'pmb-section pmb-inbox');
  setData(inboxSec, 'section', 'inbox');
  const inboxHeading = makeEl(doc, 'h3', 'pmb-heading', 'Inbox');
  const inboxList = makeEl(doc, 'ul', 'pmb-inbox-list');
  setData(inboxList, 'role', 'inbox-list');
  inboxSec.appendChild(inboxHeading);
  inboxSec.appendChild(inboxList);
  root.appendChild(inboxSec);

  // Message viewer section
  const viewerSec = makeEl(doc, 'section', 'pmb-section pmb-viewer');
  setData(viewerSec, 'section', 'viewer');
  const viewerHeading = makeEl(doc, 'h3', 'pmb-heading', 'Message');
  const viewerMeta = makeEl(doc, 'div', 'pmb-viewer-meta');
  const viewerFrom = makeEl(doc, 'p', 'pmb-viewer-from', '');
  const viewerSubject = makeEl(doc, 'p', 'pmb-viewer-subject', '');
  const viewerDate = makeEl(doc, 'p', 'pmb-viewer-date', '');
  viewerMeta.appendChild(viewerFrom);
  viewerMeta.appendChild(viewerSubject);
  viewerMeta.appendChild(viewerDate);

  const viewerBody = makeEl(doc, 'pre', 'pmb-viewer-body', 'Select a message to read.');
  setData(viewerBody, 'role', 'message-body');

  const attachBox = makeEl(doc, 'div', 'pmb-attachments');
  setData(attachBox, 'section', 'attachments');
  const attachHeading = makeEl(doc, 'h4', 'pmb-subheading', 'Attachments & Waypoints');
  const attachList = makeEl(doc, 'ul', 'pmb-attachment-list');
  setData(attachList, 'role', 'attachment-list');
  attachBox.appendChild(attachHeading);
  attachBox.appendChild(attachList);

  const viewerActions = makeEl(doc, 'div', 'pmb-viewer-actions');
  const replyBtn = makeEl(doc, 'button', 'pmb-btn pmb-reply-btn', 'Reply');
  replyBtn.setAttribute('type', 'button');
  setData(replyBtn, 'action', 'reply');
  const deleteBtn = makeEl(doc, 'button', 'pmb-btn pmb-delete-btn', 'Delete');
  deleteBtn.setAttribute('type', 'button');
  setData(deleteBtn, 'action', 'delete');
  viewerActions.appendChild(replyBtn);
  viewerActions.appendChild(deleteBtn);

  viewerSec.appendChild(viewerHeading);
  viewerSec.appendChild(viewerMeta);
  viewerSec.appendChild(viewerBody);
  viewerSec.appendChild(attachBox);
  viewerSec.appendChild(viewerActions);
  root.appendChild(viewerSec);

  // Compose section
  const composeSec = makeEl(doc, 'section', 'pmb-section pmb-compose');
  setData(composeSec, 'section', 'compose');
  const composeHeading = makeEl(doc, 'h3', 'pmb-heading', 'Compose');
  const composeForm = makeEl(doc, 'form', 'pmb-compose-form');
  setData(composeForm, 'role', 'compose-form');

  const toInput = makeEl(doc, 'input', 'pmb-input-to');
  toInput.setAttribute('type', 'text');
  toInput.setAttribute('placeholder', 'Recipient');
  toInput.setAttribute('aria-label', 'Recipient');
  setData(toInput, 'field', 'to');

  const subjectInput = makeEl(doc, 'input', 'pmb-input-subject');
  subjectInput.setAttribute('type', 'text');
  subjectInput.setAttribute('placeholder', 'Subject');
  subjectInput.setAttribute('aria-label', 'Subject');
  setData(subjectInput, 'field', 'subject');

  const bodyInput = makeEl(doc, 'textarea', 'pmb-input-body');
  bodyInput.setAttribute('placeholder', 'Message body...');
  bodyInput.setAttribute('aria-label', 'Message body');
  setData(bodyInput, 'field', 'body');

  const composeActions = makeEl(doc, 'div', 'pmb-compose-actions');
  const sendBtn = makeEl(doc, 'button', 'pmb-btn pmb-send-btn', 'Send');
  sendBtn.setAttribute('type', 'submit');
  setData(sendBtn, 'action', 'send');
  const clearBtn = makeEl(doc, 'button', 'pmb-btn pmb-clear-btn', 'Clear');
  clearBtn.setAttribute('type', 'button');
  setData(clearBtn, 'action', 'clear');
  composeActions.appendChild(sendBtn);
  composeActions.appendChild(clearBtn);

  const composeStatus = makeEl(doc, 'p', 'pmb-compose-status', '');
  setData(composeStatus, 'role', 'compose-status');

  composeForm.appendChild(toInput);
  composeForm.appendChild(subjectInput);
  composeForm.appendChild(bodyInput);
  composeForm.appendChild(composeActions);
  composeForm.appendChild(composeStatus);

  composeSec.appendChild(composeHeading);
  composeSec.appendChild(composeForm);
  root.appendChild(composeSec);

  let currentSnapshot = null;
  let replyToId = null;
  let destroyed = false;
  let unsubscribe = null;

  function resetCompose() {
    replyToId = null;
    toInput.value = '';
    subjectInput.value = '';
    bodyInput.value = '';
    composeHeading.textContent = 'Compose';
  }

  bind(replyBtn, 'click', () => {
    const selected = currentSnapshot?.selectedMessage;
    if (!selected) return;
    replyToId = selected.id;
    toInput.value = selected.fromCharacterName || selected.sender || '';
    const baseSubject = selected.subject || '(No subject)';
    subjectInput.value = /^re:\s*/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`;
    bodyInput.value = '';
    composeHeading.textContent = `Reply to ${toInput.value}`;
    composeStatus.textContent = `Replying to #${selected.id}`;
  });

  bind(deleteBtn, 'click', () => {
    const selected = currentSnapshot?.selectedMessage;
    if (!selected) return;
    if (replyToId === selected.id) resetCompose();
    if (typeof opts.onDelete === 'function') {
      opts.onDelete(selected.id);
    } else if (typeof runtime?.buildDeleteMail === 'function') {
      const packet = runtime.buildDeleteMail(selected.id);
      if (emitPacket) emitPacket(packet);
    }
    composeStatus.textContent = `Deleted #${selected.id}`;
  });

  bind(clearBtn, 'click', () => {
    resetCompose();
    composeStatus.textContent = '';
  });

  bind(composeForm, 'submit', (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const to = String(toInput.value ?? '').trim();
    const subject = String(subjectInput.value ?? '').trim();
    const body = String(bodyInput.value ?? '');
    try {
      let packet = null;
      if (replyToId !== null && typeof runtime?.buildReply === 'function') {
        packet = runtime.buildReply(replyToId, body);
      } else if (typeof runtime?.buildSendMail === 'function') {
        packet = runtime.buildSendMail(to, subject, body, '');
      }
      if (packet && emitPacket) emitPacket(packet);
      if (typeof opts.onSendMail === 'function') {
        opts.onSendMail({ to, subject, body, replyToId });
      }
      composeStatus.textContent = replyToId !== null ? 'Reply sent.' : 'Mail sent.';
      resetCompose();
    } catch (err) {
      composeStatus.textContent = err instanceof Error ? err.message : 'Failed to send mail.';
    }
  });

  function renderInbox(messages, selectedId) {
    clearDynamicBindings();
    clearChildren(inboxList);
    const list = (Array.isArray(messages) ? messages : []).filter(
      (m) => m && typeof m === 'object' && !Array.isArray(m),
    );
    if (list.length === 0) {
      inboxList.appendChild(makeEl(doc, 'li', 'pmb-empty', 'No messages.'));
      return;
    }
    for (let i = 0; i < list.length; i += 1) {
      const msg = list[i];
      const item = makeEl(doc, 'li', 'pmb-inbox-item');
      setData(item, 'messageId', String(msg.id));
      item.setAttribute('data-message-id', String(msg.id));
      setData(item, 'unread', msg.unread ? 'true' : 'false');
      if (msg.id === selectedId) {
        setData(item, 'selected', 'true');
        item.className = 'pmb-inbox-item is-selected';
      } else if (msg.unread) {
        item.className = 'pmb-inbox-item is-unread';
      }

      const btn = makeEl(doc, 'button', 'pmb-inbox-row');
      btn.setAttribute('type', 'button');
      const prefix = msg.unread ? '[NEW] ' : '';
      const wpCount = Array.isArray(msg.waypoints) ? msg.waypoints.length : 0;
      const attachTag = wpCount > 0 ? ' [WP]' : msg.hasAttachment ? ' [ATT]' : '';
      btn.appendChild(makeEl(doc, 'span', 'pmb-row-subject', `${prefix}${msg.subject || '(No subject)'}${attachTag}`));
      btn.appendChild(makeEl(doc, 'span', 'pmb-row-sender', msg.sender || 'Unknown'));
      const ts = formatTimestamp(msg.timeStamp);
      if (ts) btn.appendChild(makeEl(doc, 'span', 'pmb-row-date', ts));

      bind(btn, 'click', () => {
        if (typeof runtime?.selectMessage === 'function') {
          const result = runtime.selectMessage(msg.id);
          if (result?.needsFetch && typeof runtime?.buildFetchBody === 'function') {
            const fetchPacket = runtime.buildFetchBody(msg.id);
            if (emitPacket) emitPacket(fetchPacket);
          }
        }
        if (typeof opts.onSelect === 'function') {
          opts.onSelect(msg.id);
        }
      }, dynamicBindings);

      item.appendChild(btn);
      inboxList.appendChild(item);
    }
  }

  function renderAttachments(selected) {
    clearChildren(attachList);
    if (!selected || !selected.hasAttachment) {
      attachList.appendChild(makeEl(doc, 'li', 'pmb-empty', 'No attachments.'));
      return;
    }
    const oob = selected.oobSummary && typeof selected.oobSummary === 'object' && !Array.isArray(selected.oobSummary)
      ? selected.oobSummary
      : null;
    const waypoints = Array.isArray(oob?.waypoints) ? oob.waypoints : [];
    const prose = Array.isArray(oob?.prose) ? oob.prose : [];
    const attrs = Array.isArray(oob?.attributes) ? oob.attributes : [];
    let rendered = 0;

    for (let i = 0; i < waypoints.length; i += 1) {
      const wp = waypoints[i];
      if (!wp || typeof wp !== 'object' || Array.isArray(wp)) continue;
      const li = makeEl(doc, 'li', 'pmb-attachment pmb-waypoint', `Waypoint: ${wp.summary}`);
      setData(li, 'attachmentKind', 'waypoint');
      attachList.appendChild(li);
      rendered += 1;
    }
    for (let i = 0; i < prose.length; i += 1) {
      const p = prose[i];
      if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
      const li = makeEl(doc, 'li', 'pmb-attachment pmb-prose', `Prose: ${p.summary}`);
      setData(li, 'attachmentKind', 'prose');
      attachList.appendChild(li);
      rendered += 1;
    }
    for (let i = 0; i < attrs.length; i += 1) {
      const a = attrs[i];
      if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
      const li = makeEl(doc, 'li', 'pmb-attachment pmb-attr', `${a.name}: ${a.value}`);
      setData(li, 'attachmentKind', 'attribute');
      attachList.appendChild(li);
      rendered += 1;
    }
    if (rendered === 0 && oob?.rawPreview) {
      attachList.appendChild(makeEl(doc, 'li', 'pmb-attachment pmb-raw', oob.rawPreview));
    } else if (rendered === 0) {
      attachList.appendChild(makeEl(doc, 'li', 'pmb-attachment pmb-raw', 'Attachment present'));
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    currentSnapshot = snapshot;

    const unreadCount = Number.isInteger(snapshot.unreadCount) ? snapshot.unreadCount : 0;
    unreadBadge.textContent = `${unreadCount} unread`;
    setData(unreadBadge, 'unreadCount', String(unreadCount));

    if (snapshot.chatServerOnline === false) {
      statusEl.textContent = 'Server Offline';
    } else if (snapshot.chatConnected) {
      statusEl.textContent = 'Connected';
    } else {
      statusEl.textContent = 'Ready';
    }

    const messages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
    renderInbox(messages, snapshot.selectedId ?? null);

    const selected = snapshot.selectedMessage && typeof snapshot.selectedMessage === 'object' && !Array.isArray(snapshot.selectedMessage)
      ? snapshot.selectedMessage
      : null;
    if (!selected) {
      viewerFrom.textContent = '';
      viewerSubject.textContent = '';
      viewerDate.textContent = '';
      viewerBody.textContent = 'Select a message to read.';
      replyBtn.disabled = true;
      deleteBtn.disabled = true;
    } else {
      viewerFrom.textContent = `From: ${selected.sender || 'Unknown'}`;
      viewerSubject.textContent = `Subject: ${selected.subject || '(No subject)'}`;
      const ts = formatTimestamp(selected.timeStamp);
      viewerDate.textContent = ts ? `Date: ${ts}` : '';
      viewerBody.textContent = selected.hasBody
        ? (selected.body ?? '')
        : 'Loading message body...';
      replyBtn.disabled = false;
      deleteBtn.disabled = false;
    }
    renderAttachments(selected);
  }

  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }
  if (typeof runtime?.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  container.appendChild(root);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicBindings();
    for (let i = 0; i < persistentBindings.length; i += 1) {
      const { node, event, handler } = persistentBindings[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    persistentBindings.length = 0;
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    } else if (typeof root.remove === 'function') {
      root.remove();
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
