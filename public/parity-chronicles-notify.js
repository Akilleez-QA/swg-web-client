// Pure-DOM tabbed Live Chronicles Saga, Rating Window, Notifications & Highlight panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps,
// zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'notifications', label: 'Notifications' }),
  Object.freeze({ id: 'chronicles', label: 'Chronicles Draft' }),
  Object.freeze({ id: 'ratings-news', label: 'Ratings & News' }),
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

export function mountChroniclesNotifyPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountChroniclesNotifyPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountChroniclesNotifyPanel requires a runtime instance');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountChroniclesNotifyPanel requires a valid DOM document');
  }

  let destroyed = false;
  let activeTab = 'notifications';
  let unsubscribe = null;
  const listeners = [];
  const rowListeners = [];
  const tabButtons = new Map();
  const tabPanels = new Map();

  function listen(target, event, handler, trackAsRow = false) {
    target.addEventListener(event, handler);
    const entry = { target, event, handler };
    if (trackAsRow) {
      rowListeners.push(entry);
    } else {
      listeners.push(entry);
    }
  }

  function clearRowListeners() {
    while (rowListeners.length > 0) {
      const { target, event, handler } = rowListeners.pop();
      target.removeEventListener(event, handler);
    }
  }

  const root = makeEl(doc, 'section', 'swg-parity-chronicles-notify');
  setData(root, 'parityFeature', 'chronicles-notify');
  setAttr(root, 'aria-label', 'Chronicles, Ratings, and Notifications');

  const header = makeEl(doc, 'header', 'swg-cn-header');
  const titleEl = makeEl(doc, 'h2', 'swg-cn-title', 'Chronicles & Alerts');
  const countBadge = makeEl(doc, 'span', 'swg-cn-badge', '0 active');
  setData(countBadge, 'role', 'active-count');
  header.appendChild(titleEl);
  header.appendChild(countBadge);
  root.appendChild(header);

  const tabBar = makeEl(doc, 'nav', 'swg-cn-tabs');
  setAttr(tabBar, 'role', 'tablist');
  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'swg-cn-tab', def.label);
    btn.type = 'button';
    setData(btn, 'role', 'tab');
    setData(btn, 'tab', def.id);
    setAttr(btn, 'role', 'tab');
    listen(btn, 'click', () => {
      if (destroyed) return;
      selectTab(def.id);
    });
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  function createTabPanel(id) {
    const panel = makeEl(doc, 'div', `swg-cn-panel swg-cn-panel-${id}`);
    setData(panel, 'role', 'tabpanel');
    setData(panel, 'tabPanel', id);
    setAttr(panel, 'role', 'tabpanel');
    tabPanels.set(id, panel);
    root.appendChild(panel);
    return panel;
  }

  // --- Tab 1: Notifications & Highlights ---
  const notifyPanel = createTabPanel('notifications');
  const notifyActions = makeEl(doc, 'div', 'swg-cn-actions');
  const clearBtn = makeEl(doc, 'button', 'swg-cn-btn', 'Clear All');
  clearBtn.type = 'button';
  setData(clearBtn, 'role', 'clear-notifications');
  listen(clearBtn, 'click', () => {
    if (destroyed) return;
    if (typeof runtime.clearNotifications === 'function') {
      const res = runtime.clearNotifications();
      if (res?.snapshot) update(res.snapshot);
    }
  });
  notifyActions.appendChild(clearBtn);
  notifyPanel.appendChild(notifyActions);

  const toastList = makeEl(doc, 'ul', 'swg-cn-toast-list');
  setData(toastList, 'role', 'notification-list');
  notifyPanel.appendChild(toastList);

  const hlSection = makeEl(doc, 'div', 'swg-cn-highlights');
  hlSection.appendChild(makeEl(doc, 'h3', 'swg-cn-subtitle', 'HUD Highlights'));
  const hlList = makeEl(doc, 'ul', 'swg-cn-highlight-list');
  setData(hlList, 'role', 'highlight-list');
  hlSection.appendChild(hlList);
  notifyPanel.appendChild(hlSection);

  // --- Tab 2: Chronicles Draft & Received Sagas ---
  const sagaPanel = createTabPanel('chronicles');
  const sagaForm = makeEl(doc, 'div', 'swg-cn-saga-form');

  const nameLabel = makeEl(doc, 'label', 'swg-cn-label', 'Saga Name');
  const nameInput = makeEl(doc, 'input', 'swg-cn-input');
  nameInput.type = 'text';
  setData(nameInput, 'role', 'saga-name');
  nameLabel.appendChild(nameInput);
  sagaForm.appendChild(nameLabel);

  const descLabel = makeEl(doc, 'label', 'swg-cn-label', 'Description');
  const descInput = makeEl(doc, 'textarea', 'swg-cn-textarea');
  setData(descInput, 'role', 'saga-description');
  descLabel.appendChild(descInput);
  sagaForm.appendChild(descLabel);

  const rewardsLabel = makeEl(doc, 'label', 'swg-cn-label', 'Rewards');
  const rewardsInput = makeEl(doc, 'input', 'swg-cn-input');
  rewardsInput.type = 'text';
  setData(rewardsInput, 'role', 'saga-rewards');
  rewardsLabel.appendChild(rewardsInput);
  sagaForm.appendChild(rewardsLabel);

  const shareLabel = makeEl(doc, 'label', 'swg-cn-label', 'Share Amount');
  const shareInput = makeEl(doc, 'input', 'swg-cn-input');
  shareInput.type = 'number';
  shareInput.min = '0';
  shareInput.value = '0';
  setData(shareInput, 'role', 'saga-share');
  shareLabel.appendChild(shareInput);
  sagaForm.appendChild(shareLabel);

  const recipeLabel = makeEl(doc, 'label', 'swg-cn-label', 'Recipe');
  const recipeInput = makeEl(doc, 'input', 'swg-cn-checkbox');
  recipeInput.type = 'checkbox';
  setData(recipeInput, 'role', 'saga-recipe');
  recipeLabel.appendChild(recipeInput);
  sagaForm.appendChild(recipeLabel);

  const saveSagaBtn = makeEl(doc, 'button', 'swg-cn-btn', 'Save Draft');
  saveSagaBtn.type = 'button';
  setData(saveSagaBtn, 'role', 'save-saga');
  const sagaStatus = makeEl(doc, 'div', 'swg-cn-status', '');
  setData(sagaStatus, 'role', 'saga-status');
  listen(saveSagaBtn, 'click', () => {
    if (destroyed || typeof runtime.saveSagaDraft !== 'function') return;
    const rawShare = Number(shareInput.value || 0);
    const res = runtime.saveSagaDraft({
      questName: nameInput.value,
      questDescription: descInput.value,
      rewards: rewardsInput.value,
      shareAmount: rawShare,
      recipe: Boolean(recipeInput.checked),
      tasks: [],
    });
    if (res?.ok) {
      setData(sagaStatus, 'state', 'ok');
      sagaStatus.textContent = 'Draft saved';
      if (res.snapshot) update(res.snapshot);
    } else {
      setData(sagaStatus, 'state', 'error');
      sagaStatus.textContent = `Save failed: ${res?.error ?? 'invalid'}`;
    }
  });
  sagaForm.appendChild(saveSagaBtn);
  sagaForm.appendChild(sagaStatus);
  sagaPanel.appendChild(sagaForm);

  const sagaListSection = makeEl(doc, 'div', 'swg-cn-sagas');
  sagaListSection.appendChild(makeEl(doc, 'h3', 'swg-cn-subtitle', 'Chronicles'));
  const sagaList = makeEl(doc, 'ul', 'swg-cn-saga-list');
  setData(sagaList, 'role', 'saga-list');
  sagaListSection.appendChild(sagaList);
  sagaPanel.appendChild(sagaListSection);

  // --- Tab 3: Ratings & News ---
  const ratingsPanel = createTabPanel('ratings-news');

  const ratingCard = makeEl(doc, 'div', 'swg-cn-rating-card');
  setData(ratingCard, 'role', 'rating-card');
  const ratingTitle = makeEl(doc, 'h3', 'swg-cn-subtitle', 'Chronicle Rating');
  setData(ratingTitle, 'role', 'rating-title');
  const ratingDesc = makeEl(doc, 'p', 'swg-cn-rating-desc', 'No active rating prompt.');
  setData(ratingDesc, 'role', 'rating-description');

  const ratingValueLabel = makeEl(doc, 'label', 'swg-cn-label', 'Score (1-5)');
  const ratingInput = makeEl(doc, 'input', 'swg-cn-input');
  ratingInput.type = 'number';
  ratingInput.min = '1';
  ratingInput.max = '5';
  ratingInput.value = '5';
  setData(ratingInput, 'role', 'rating-input');
  ratingValueLabel.appendChild(ratingInput);

  const commentLabel = makeEl(doc, 'label', 'swg-cn-label', 'Comment');
  const commentInput = makeEl(doc, 'input', 'swg-cn-input');
  commentInput.type = 'text';
  setData(commentInput, 'role', 'rating-comment');
  commentLabel.appendChild(commentInput);

  const submitRatingBtn = makeEl(doc, 'button', 'swg-cn-btn', 'Submit Rating');
  submitRatingBtn.type = 'button';
  setData(submitRatingBtn, 'role', 'submit-rating');
  const ratingStatus = makeEl(doc, 'div', 'swg-cn-status', '');
  setData(ratingStatus, 'role', 'rating-status');

  listen(submitRatingBtn, 'click', () => {
    if (destroyed || typeof runtime.submitRating !== 'function') return;
    const score = Number(ratingInput.value);
    const res = runtime.submitRating(score, commentInput.value);
    if (res?.ok) {
      setData(ratingStatus, 'state', 'ok');
      ratingStatus.textContent = `Submitted rating ${res.entry.rating}/5`;
      commentInput.value = '';
      if (res.snapshot) update(res.snapshot);
    } else {
      setData(ratingStatus, 'state', 'error');
      ratingStatus.textContent = `Rating rejected: ${res?.error ?? 'invalid'}`;
    }
  });

  ratingCard.appendChild(ratingTitle);
  ratingCard.appendChild(ratingDesc);
  ratingCard.appendChild(ratingValueLabel);
  ratingCard.appendChild(commentLabel);
  ratingCard.appendChild(submitRatingBtn);
  ratingCard.appendChild(ratingStatus);
  ratingsPanel.appendChild(ratingCard);

  const ratingHistorySection = makeEl(doc, 'div', 'swg-cn-rating-history');
  ratingHistorySection.appendChild(makeEl(doc, 'h3', 'swg-cn-subtitle', 'Rating History'));
  const ratingHistoryList = makeEl(doc, 'ul', 'swg-cn-history-list');
  setData(ratingHistoryList, 'role', 'rating-history');
  ratingHistorySection.appendChild(ratingHistoryList);
  ratingsPanel.appendChild(ratingHistorySection);

  const newsSection = makeEl(doc, 'div', 'swg-cn-news');
  newsSection.appendChild(makeEl(doc, 'h3', 'swg-cn-subtitle', 'News & System Notices'));
  const newsList = makeEl(doc, 'ul', 'swg-cn-news-list');
  setData(newsList, 'role', 'news-list');
  newsSection.appendChild(newsList);
  ratingsPanel.appendChild(newsSection);

  const creditsSection = makeEl(doc, 'div', 'swg-cn-credits');
  creditsSection.appendChild(makeEl(doc, 'h3', 'swg-cn-subtitle', 'Credits Notices'));
  const creditsList = makeEl(doc, 'ul', 'swg-cn-credits-list');
  setData(creditsList, 'role', 'credits-list');
  creditsSection.appendChild(creditsList);
  ratingsPanel.appendChild(creditsSection);

  function selectTab(tabId) {
    if (!tabPanels.has(tabId)) return;
    activeTab = tabId;
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels.entries()) {
      setHidden(panel, id !== activeTab);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    clearRowListeners();

    const notes = Array.isArray(snapshot.notifications) ? snapshot.notifications : [];
    const highlights = Array.isArray(snapshot.highlights) ? snapshot.highlights : [];
    const sagas = Array.isArray(snapshot.sagas) ? snapshot.sagas : [];
    const newsItems = Array.isArray(snapshot.news) ? snapshot.news : [];
    const creditsItems = Array.isArray(snapshot.credits) ? snapshot.credits : [];
    const historyItems = Array.isArray(snapshot.ratingHistory) ? snapshot.ratingHistory : [];
    const draft = snapshot.sagaDraft && typeof snapshot.sagaDraft === 'object' ? snapshot.sagaDraft : null;
    const ratingWindow =
      snapshot.ratingWindow && typeof snapshot.ratingWindow === 'object' ? snapshot.ratingWindow : null;

    countBadge.textContent = `${notes.length} active`;
    clearBtn.disabled = notes.length === 0;

    clearChildren(toastList);
    if (notes.length === 0) {
      const empty = makeEl(doc, 'li', 'swg-cn-empty', 'No active notifications.');
      toastList.appendChild(empty);
    } else {
      for (const note of notes) {
        const li = makeEl(doc, 'li', 'swg-cn-toast');
        setData(li, 'noteId', note.id);
        setData(li, 'severity', note.severity || 'info');
        if (note.title) {
          li.appendChild(makeEl(doc, 'strong', 'swg-cn-toast-title', note.title));
        }
        li.appendChild(makeEl(doc, 'span', 'swg-cn-toast-body', note.contents || ''));
        const dismissBtn = makeEl(doc, 'button', 'swg-cn-dismiss', 'Dismiss');
        dismissBtn.type = 'button';
        setData(dismissBtn, 'role', 'dismiss-notification');
        setData(dismissBtn, 'noteId', note.id);
        listen(
          dismissBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.dismissNotification !== 'function') return;
            const res = runtime.dismissNotification(note.id);
            if (res?.snapshot) update(res.snapshot);
          },
          true,
        );
        li.appendChild(dismissBtn);
        toastList.appendChild(li);
      }
    }

    clearChildren(hlList);
    if (highlights.length === 0) {
      hlList.appendChild(makeEl(doc, 'li', 'swg-cn-empty', 'No active UI highlights.'));
    } else {
      for (const hl of highlights) {
        const li = makeEl(doc, 'li', 'swg-cn-highlight');
        setData(li, 'widgetPath', hl.widgetPath);
        li.textContent = `${hl.widgetPath} (${hl.timeSec}s)`;
        hlList.appendChild(li);
      }
    }

    if (draft) {
      if (typeof draft.questName === 'string' && !nameInput.value && draft.questName) {
        nameInput.value = draft.questName;
      }
      if (typeof draft.questDescription === 'string' && !descInput.value && draft.questDescription) {
        descInput.value = draft.questDescription;
      }
      if (typeof draft.rewards === 'string' && !rewardsInput.value && draft.rewards) {
        rewardsInput.value = draft.rewards;
      }
      if (draft.status === 'draft') {
        sagaStatus.textContent = draft.questName ? `Draft: ${draft.questName}` : 'Draft saved';
      }
    }

    clearChildren(sagaList);
    if (sagas.length === 0) {
      sagaList.appendChild(makeEl(doc, 'li', 'swg-cn-empty', 'No chronicles received yet.'));
    } else {
      for (const saga of sagas) {
        const li = makeEl(doc, 'li', 'swg-cn-saga-item');
        setData(li, 'sagaId', saga.id);
        li.appendChild(makeEl(doc, 'strong', 'swg-cn-saga-name', saga.questName || 'Untitled Saga'));
        if (saga.questDescription) {
          li.appendChild(makeEl(doc, 'span', 'swg-cn-saga-desc', saga.questDescription));
        }
        sagaList.appendChild(li);
      }
    }

    if (ratingWindow) {
      setData(ratingCard, 'open', ratingWindow.open ? 'true' : 'false');
      ratingTitle.textContent = ratingWindow.title || 'Chronicle Rating';
      ratingDesc.textContent = ratingWindow.open
        ? ratingWindow.description || 'Please rate this chronicle.'
        : ratingWindow.lastRating !== null
          ? `Last submitted rating: ${ratingWindow.lastRating}/5`
          : 'No active rating prompt.';
    }

    clearChildren(ratingHistoryList);
    if (historyItems.length === 0) {
      ratingHistoryList.appendChild(makeEl(doc, 'li', 'swg-cn-empty', 'No ratings submitted.'));
    } else {
      for (const item of historyItems) {
        const li = makeEl(doc, 'li', 'swg-cn-history-item');
        li.textContent = `${item.title}: ${item.rating}/5${item.comment ? ` - ${item.comment}` : ''}`;
        ratingHistoryList.appendChild(li);
      }
    }

    clearChildren(newsList);
    if (newsItems.length === 0) {
      newsList.appendChild(makeEl(doc, 'li', 'swg-cn-empty', 'No news or system notices.'));
    } else {
      for (const item of newsItems) {
        const li = makeEl(doc, 'li', 'swg-cn-news-item');
        setData(li, 'category', item.category || 'system');
        li.textContent = `[${item.category}] ${item.message}`;
        newsList.appendChild(li);
      }
    }

    clearChildren(creditsList);
    if (creditsItems.length === 0) {
      creditsList.appendChild(makeEl(doc, 'li', 'swg-cn-empty', 'No credits notices.'));
    } else {
      for (const item of creditsItems) {
        const li = makeEl(doc, 'li', 'swg-cn-credits-item');
        const amountLabel = item.amount !== null ? ` (${item.amount})` : '';
        li.textContent = `${item.text}${amountLabel}`;
        creditsList.appendChild(li);
      }
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearRowListeners();
    while (listeners.length > 0) {
      const { target, event, handler } = listeners.pop();
      target.removeEventListener(event, handler);
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  selectTab('notifications');
  container.appendChild(root);

  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
