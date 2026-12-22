// Pure-DOM Support Tickets, CSR Status & Knowledge Base Browser panel.
// Zero unsafe HTML sinks, zero dynamic code evaluation, zero external deps.
// Uses only safe DOM creation and textContent assignment.

const TAB_KEYS = Object.freeze([
  Object.freeze({ key: 'tickets', label: 'My Tickets' }),
  Object.freeze({ key: 'create', label: 'Create Ticket' }),
  Object.freeze({ key: 'kb', label: 'Knowledge Base' }),
]);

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

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function truncateText(text, maxLen = 84) {
  if (typeof text !== 'string') return '';
  return text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
}

function findCategoryNode(categories, categoryId) {
  if (!Array.isArray(categories) || categoryId === null) return null;
  for (let i = 0; i < categories.length; i += 1) {
    const cat = categories[i];
    if (!cat || typeof cat !== 'object') continue;
    if (cat.categoryId === categoryId) return cat;
    if (Array.isArray(cat.subCategories) && cat.subCategories.length > 0) {
      const nested = findCategoryNode(cat.subCategories, categoryId);
      if (nested) return nested;
    }
  }
  return null;
}

export function mountSupportKbBrowserPanel(container, runtime, opts = {}) {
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
  const defaultCharName = typeof opts.characterName === 'string' ? opts.characterName : '';

  function bind(node, event, handler, bucket = persistentBindings) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearDynamicBindings() {
    for (let i = 0; i < dynamicBindings.length; i += 1) {
      const { node, event, handler } = dynamicBindings[i];
      if (node && typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    dynamicBindings.length = 0;
  }

  let activeTab = TAB_KEYS.some((t) => t.key === opts.initialTab) ? opts.initialTab : 'tickets';
  let currentSnapshot = null;
  let destroyed = false;
  let unsubscribe = null;
  let lastCategoriesSignature = '';

  const root = makeEl(doc, 'section', 'parity-support-kb-browser');
  setData(root, 'parityFeature', 'support-kb-browser');
  setAttr(root, 'data-parity-feature', 'support-kb-browser');

  // --- Header ---
  const header = makeEl(doc, 'header', 'pskb-header');
  const titleEl = makeEl(doc, 'h2', 'pskb-title', opts.title || 'Support & Knowledge Base');

  const statusGroup = makeEl(doc, 'div', 'pskb-status-group');
  const csrBadge = makeEl(doc, 'span', 'pskb-csr-badge', 'CSR Offline');
  setData(csrBadge, 'role', 'csr-status');
  setAttr(csrBadge, 'data-role', 'csr-status');

  const openBadge = makeEl(doc, 'span', 'pskb-open-badge', '0 open');
  setData(openBadge, 'role', 'open-badge');
  setAttr(openBadge, 'data-role', 'open-badge');

  const unreadBadge = makeEl(doc, 'span', 'pskb-unread-badge', '0 unread');
  setData(unreadBadge, 'role', 'unread-badge');
  setAttr(unreadBadge, 'data-role', 'unread-badge');

  const activityBadge = makeEl(doc, 'span', 'pskb-activity-badge', '');
  setData(activityBadge, 'role', 'activity-badge');
  setAttr(activityBadge, 'data-role', 'activity-badge');
  activityBadge.hidden = true;

  const heartbeatEl = makeEl(doc, 'span', 'pskb-heartbeat', 'HB: 0');
  setData(heartbeatEl, 'role', 'heartbeat');
  setAttr(heartbeatEl, 'data-role', 'heartbeat');

  statusGroup.appendChild(csrBadge);
  statusGroup.appendChild(openBadge);
  statusGroup.appendChild(unreadBadge);
  statusGroup.appendChild(activityBadge);
  statusGroup.appendChild(heartbeatEl);

  header.appendChild(titleEl);
  header.appendChild(statusGroup);
  root.appendChild(header);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'div', 'pskb-tabs');
  setAttr(tabBar, 'role', 'tablist');
  setData(tabBar, 'role', 'tablist');

  const tabButtons = new Map();
  for (let i = 0; i < TAB_KEYS.length; i += 1) {
    const spec = TAB_KEYS[i];
    const btn = makeEl(doc, 'button', 'pskb-tab-btn', spec.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', spec.key);
    setAttr(btn, 'data-tab', spec.key);
    tabButtons.set(spec.key, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // --- Tab Panel 1: My Tickets ---
  const ticketsPanel = makeEl(doc, 'div', 'pskb-panel pskb-panel-tickets');
  setAttr(ticketsPanel, 'role', 'tabpanel');
  setData(ticketsPanel, 'panel', 'tickets');
  setAttr(ticketsPanel, 'data-panel', 'tickets');

  const filterBar = makeEl(doc, 'div', 'pskb-filter-bar');
  const ticketFilterInput = makeEl(doc, 'input', 'pskb-ticket-filter-input');
  setAttr(ticketFilterInput, 'type', 'search');
  setAttr(ticketFilterInput, 'placeholder', 'Filter tickets...');
  setAttr(ticketFilterInput, 'aria-label', 'Filter tickets');
  setData(ticketFilterInput, 'role', 'ticket-filter-input');
  setAttr(ticketFilterInput, 'data-role', 'ticket-filter-input');

  const ticketStatusSelect = makeEl(doc, 'select', 'pskb-ticket-status-select');
  setAttr(ticketStatusSelect, 'aria-label', 'Ticket status filter');
  setData(ticketStatusSelect, 'role', 'ticket-status-select');
  setAttr(ticketStatusSelect, 'data-role', 'ticket-status-select');
  for (const [val, label] of [['all', 'All'], ['open', 'Open'], ['closed', 'Closed']]) {
    const opt = makeEl(doc, 'option', '', label);
    opt.value = val;
    ticketStatusSelect.appendChild(opt);
  }

  const unreadLabel = makeEl(doc, 'label', 'pskb-checkbox-label');
  const unreadCheckbox = makeEl(doc, 'input', 'pskb-unread-checkbox');
  setAttr(unreadCheckbox, 'type', 'checkbox');
  setData(unreadCheckbox, 'role', 'ticket-unread-checkbox');
  setAttr(unreadCheckbox, 'data-role', 'ticket-unread-checkbox');
  unreadLabel.appendChild(unreadCheckbox);
  unreadLabel.appendChild(makeEl(doc, 'span', '', 'Unread only'));

  const filterCategorySelect = makeEl(doc, 'select', 'pskb-filter-category-select');
  setAttr(filterCategorySelect, 'aria-label', 'Category filter');
  setData(filterCategorySelect, 'role', 'ticket-category-filter');
  setAttr(filterCategorySelect, 'data-role', 'ticket-category-filter');

  filterBar.appendChild(ticketFilterInput);
  filterBar.appendChild(ticketStatusSelect);
  filterBar.appendChild(filterCategorySelect);
  filterBar.appendChild(unreadLabel);
  ticketsPanel.appendChild(filterBar);

  const ticketsLayout = makeEl(doc, 'div', 'pskb-tickets-layout');
  const ticketList = makeEl(doc, 'ul', 'pskb-ticket-list');
  setData(ticketList, 'role', 'ticket-list');
  setAttr(ticketList, 'data-role', 'ticket-list');

  const ticketDetail = makeEl(doc, 'div', 'pskb-ticket-detail');
  setData(ticketDetail, 'role', 'ticket-detail');
  setAttr(ticketDetail, 'data-role', 'ticket-detail');

  const detailMeta = makeEl(doc, 'div', 'pskb-detail-meta');
  const detailTitle = makeEl(doc, 'h3', 'pskb-detail-title', 'Select a ticket');
  setData(detailTitle, 'role', 'detail-title');
  const detailSub = makeEl(doc, 'p', 'pskb-detail-sub', '');
  setData(detailSub, 'role', 'detail-sub');
  const detailBody = makeEl(doc, 'pre', 'pskb-detail-body', '');
  setData(detailBody, 'role', 'detail-body');
  setAttr(detailBody, 'data-role', 'detail-body');

  const cancelRow = makeEl(doc, 'div', 'pskb-cancel-row');
  const cancelReasonInput = makeEl(doc, 'input', 'pskb-cancel-reason');
  setAttr(cancelReasonInput, 'type', 'text');
  setAttr(cancelReasonInput, 'placeholder', 'Optional cancellation note');
  setAttr(cancelReasonInput, 'aria-label', 'Cancellation reason');
  setData(cancelReasonInput, 'role', 'cancel-reason-input');

  const cancelBtn = makeEl(doc, 'button', 'pskb-btn pskb-cancel-btn', 'Cancel Ticket');
  setAttr(cancelBtn, 'type', 'button');
  setData(cancelBtn, 'action', 'cancel-ticket');
  setAttr(cancelBtn, 'data-action', 'cancel-ticket');
  cancelBtn.disabled = true;

  cancelRow.appendChild(cancelReasonInput);
  cancelRow.appendChild(cancelBtn);

  detailMeta.appendChild(detailTitle);
  detailMeta.appendChild(detailSub);
  detailMeta.appendChild(detailBody);
  detailMeta.appendChild(cancelRow);

  const threadBox = makeEl(doc, 'div', 'pskb-thread-box');
  const threadHeading = makeEl(doc, 'h4', 'pskb-subheading', 'Comments');
  const commentList = makeEl(doc, 'ul', 'pskb-comment-list');
  setData(commentList, 'role', 'comment-list');
  setAttr(commentList, 'data-role', 'comment-list');

  const commentForm = makeEl(doc, 'form', 'pskb-comment-form');
  setData(commentForm, 'role', 'comment-form');
  setAttr(commentForm, 'data-role', 'comment-form');

  const commentInput = makeEl(doc, 'textarea', 'pskb-comment-input');
  setAttr(commentInput, 'placeholder', 'Add a comment...');
  setAttr(commentInput, 'aria-label', 'New comment');
  setData(commentInput, 'field', 'comment');
  setAttr(commentInput, 'data-field', 'comment');

  const commentBtn = makeEl(doc, 'button', 'pskb-btn pskb-comment-btn', 'Post Comment');
  setAttr(commentBtn, 'type', 'submit');
  setData(commentBtn, 'action', 'add-comment');
  setAttr(commentBtn, 'data-action', 'add-comment');
  commentBtn.disabled = true;

  const ticketActionStatus = makeEl(doc, 'p', 'pskb-action-status', '');
  setData(ticketActionStatus, 'role', 'ticket-status-msg');
  setAttr(ticketActionStatus, 'data-role', 'ticket-status-msg');

  commentForm.appendChild(commentInput);
  commentForm.appendChild(commentBtn);
  commentForm.appendChild(ticketActionStatus);

  threadBox.appendChild(threadHeading);
  threadBox.appendChild(commentList);
  threadBox.appendChild(commentForm);

  ticketDetail.appendChild(detailMeta);
  ticketDetail.appendChild(threadBox);

  ticketsLayout.appendChild(ticketList);
  ticketsLayout.appendChild(ticketDetail);
  ticketsPanel.appendChild(ticketsLayout);
  root.appendChild(ticketsPanel);

  // --- Tab Panel 2: Create Ticket ---
  const createPanel = makeEl(doc, 'div', 'pskb-panel pskb-panel-create');
  setAttr(createPanel, 'role', 'tabpanel');
  setData(createPanel, 'panel', 'create');
  setAttr(createPanel, 'data-panel', 'create');

  const createForm = makeEl(doc, 'form', 'pskb-create-form');
  setData(createForm, 'role', 'create-form');
  setAttr(createForm, 'data-role', 'create-form');

  const charInput = makeEl(doc, 'input', 'pskb-input-character');
  setAttr(charInput, 'type', 'text');
  setAttr(charInput, 'placeholder', 'Character name');
  setAttr(charInput, 'aria-label', 'Character name');
  setData(charInput, 'field', 'characterName');
  setAttr(charInput, 'data-field', 'characterName');
  charInput.value = defaultCharName;

  const categorySelect = makeEl(doc, 'select', 'pskb-select-category');
  setAttr(categorySelect, 'aria-label', 'Ticket category');
  setData(categorySelect, 'field', 'category');
  setAttr(categorySelect, 'data-field', 'category');

  const subCategorySelect = makeEl(doc, 'select', 'pskb-select-subcategory');
  setAttr(subCategorySelect, 'aria-label', 'Ticket subcategory');
  setData(subCategorySelect, 'field', 'subCategory');
  setAttr(subCategorySelect, 'data-field', 'subCategory');

  const bugLabel = makeEl(doc, 'label', 'pskb-checkbox-label');
  const bugCheckbox = makeEl(doc, 'input', 'pskb-bug-checkbox');
  setAttr(bugCheckbox, 'type', 'checkbox');
  setData(bugCheckbox, 'field', 'isBug');
  setAttr(bugCheckbox, 'data-field', 'isBug');
  bugLabel.appendChild(bugCheckbox);
  bugLabel.appendChild(makeEl(doc, 'span', '', 'Report as bug'));

  const harassingInput = makeEl(doc, 'input', 'pskb-input-harassing');
  setAttr(harassingInput, 'type', 'text');
  setAttr(harassingInput, 'placeholder', 'Reported player (optional)');
  setAttr(harassingInput, 'aria-label', 'Harassing player name');
  setData(harassingInput, 'field', 'harassingPlayerName');

  const detailsInput = makeEl(doc, 'textarea', 'pskb-input-details');
  setAttr(detailsInput, 'placeholder', 'Describe your issue...');
  setAttr(detailsInput, 'aria-label', 'Ticket details');
  setData(detailsInput, 'field', 'details');
  setAttr(detailsInput, 'data-field', 'details');

  const hiddenDetailsInput = makeEl(doc, 'textarea', 'pskb-input-hidden-details');
  setAttr(hiddenDetailsInput, 'placeholder', 'Extra technical details (optional)');
  setAttr(hiddenDetailsInput, 'aria-label', 'Hidden details');
  setData(hiddenDetailsInput, 'field', 'hiddenDetails');

  const createSubmitBtn = makeEl(doc, 'button', 'pskb-btn pskb-create-btn', 'Submit Ticket');
  setAttr(createSubmitBtn, 'type', 'submit');
  setData(createSubmitBtn, 'action', 'create-ticket');
  setAttr(createSubmitBtn, 'data-action', 'create-ticket');

  const createStatusMsg = makeEl(doc, 'p', 'pskb-create-status', '');
  setData(createStatusMsg, 'role', 'create-status-msg');
  setAttr(createStatusMsg, 'data-role', 'create-status-msg');

  createForm.appendChild(charInput);
  createForm.appendChild(categorySelect);
  createForm.appendChild(subCategorySelect);
  createForm.appendChild(bugLabel);
  createForm.appendChild(harassingInput);
  createForm.appendChild(detailsInput);
  createForm.appendChild(hiddenDetailsInput);
  createForm.appendChild(createSubmitBtn);
  createForm.appendChild(createStatusMsg);
  createPanel.appendChild(createForm);
  root.appendChild(createPanel);

  // --- Tab Panel 3: Knowledge Base ---
  const kbPanel = makeEl(doc, 'div', 'pskb-panel pskb-panel-kb');
  setAttr(kbPanel, 'role', 'tabpanel');
  setData(kbPanel, 'panel', 'kb');
  setAttr(kbPanel, 'data-panel', 'kb');

  const kbSearchForm = makeEl(doc, 'form', 'pskb-kb-search-form');
  setData(kbSearchForm, 'role', 'kb-search-form');
  setAttr(kbSearchForm, 'data-role', 'kb-search-form');

  const kbSearchInput = makeEl(doc, 'input', 'pskb-kb-search-input');
  setAttr(kbSearchInput, 'type', 'search');
  setAttr(kbSearchInput, 'placeholder', 'Search Knowledge Base...');
  setAttr(kbSearchInput, 'aria-label', 'Search Knowledge Base');
  setData(kbSearchInput, 'role', 'kb-search-input');
  setAttr(kbSearchInput, 'data-role', 'kb-search-input');

  const kbSearchBtn = makeEl(doc, 'button', 'pskb-btn pskb-kb-search-btn', 'Search');
  setAttr(kbSearchBtn, 'type', 'submit');
  setData(kbSearchBtn, 'action', 'search-kb');
  setAttr(kbSearchBtn, 'data-action', 'search-kb');

  const kbStatusMsg = makeEl(doc, 'p', 'pskb-kb-status', '');
  setData(kbStatusMsg, 'role', 'kb-status-msg');

  kbSearchForm.appendChild(kbSearchInput);
  kbSearchForm.appendChild(kbSearchBtn);
  kbSearchForm.appendChild(kbStatusMsg);
  kbPanel.appendChild(kbSearchForm);

  const kbLayout = makeEl(doc, 'div', 'pskb-kb-layout');
  const kbResultList = makeEl(doc, 'ul', 'pskb-kb-results');
  setData(kbResultList, 'role', 'kb-result-list');
  setAttr(kbResultList, 'data-role', 'kb-result-list');

  const kbArticlePane = makeEl(doc, 'article', 'pskb-kb-article');
  setData(kbArticlePane, 'role', 'kb-article');
  setAttr(kbArticlePane, 'data-role', 'kb-article');

  const kbArticleTitle = makeEl(doc, 'h3', 'pskb-kb-article-title', 'Select an article');
  setData(kbArticleTitle, 'role', 'kb-article-title');
  const kbArticleId = makeEl(doc, 'p', 'pskb-kb-article-id', '');
  setData(kbArticleId, 'role', 'kb-article-id');
  const kbArticleBody = makeEl(doc, 'pre', 'pskb-kb-article-body', '');
  setData(kbArticleBody, 'role', 'kb-article-body');
  setAttr(kbArticleBody, 'data-role', 'kb-article-body');

  kbArticlePane.appendChild(kbArticleTitle);
  kbArticlePane.appendChild(kbArticleId);
  kbArticlePane.appendChild(kbArticleBody);

  kbLayout.appendChild(kbResultList);
  kbLayout.appendChild(kbArticlePane);
  kbPanel.appendChild(kbLayout);
  root.appendChild(kbPanel);

  // --- Helpers ---
  function applyActiveTab() {
    for (const [key, btn] of tabButtons.entries()) {
      const selected = key === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
    ticketsPanel.hidden = activeTab !== 'tickets';
    createPanel.hidden = activeTab !== 'create';
    kbPanel.hidden = activeTab !== 'kb';
  }

  function populateSubcategories(categories, selectedCatId) {
    const prevValue = subCategorySelect.value;
    clearChildren(subCategorySelect);
    const noneOpt = makeEl(doc, 'option', '', 'General');
    noneOpt.value = '0';
    subCategorySelect.appendChild(noneOpt);

    const catNode = findCategoryNode(categories, selectedCatId);
    const subs = catNode && Array.isArray(catNode.subCategories)
      ? catNode.subCategories.filter((s) => s && typeof s === 'object')
      : [];
    for (let i = 0; i < subs.length; i += 1) {
      const sub = subs[i];
      const opt = makeEl(doc, 'option', '', sub.categoryName || `Subcategory ${sub.categoryId}`);
      opt.value = String(sub.categoryId);
      subCategorySelect.appendChild(opt);
    }
    if (prevValue && subs.some((s) => String(s.categoryId) === prevValue)) {
      subCategorySelect.value = prevValue;
    } else {
      subCategorySelect.value = '0';
    }
  }

  function syncCategorySelects(snapshot) {
    const categories = Array.isArray(snapshot.categories)
      ? snapshot.categories.filter((c) => c && typeof c === 'object')
      : [];
    const flatCategories = Array.isArray(snapshot.flatCategories)
      ? snapshot.flatCategories.filter((c) => c && typeof c === 'object')
      : [];
    const sig = flatCategories.map((c) => `${c.categoryId}:${c.categoryName}:${c.depth}`).join('|');
    if (sig === lastCategoriesSignature) return;
    lastCategoriesSignature = sig;

    const prevCreate = categorySelect.value;
    const prevFilter = filterCategorySelect.value;

    clearChildren(categorySelect);
    for (let i = 0; i < categories.length; i += 1) {
      const cat = categories[i];
      const opt = makeEl(doc, 'option', '', cat.categoryName || `Category ${cat.categoryId}`);
      opt.value = String(cat.categoryId);
      categorySelect.appendChild(opt);
    }
    if (categories.length === 0) {
      const fallback = makeEl(doc, 'option', '', 'No categories loaded');
      fallback.value = '';
      categorySelect.appendChild(fallback);
    } else if (prevCreate && categories.some((c) => String(c.categoryId) === prevCreate)) {
      categorySelect.value = prevCreate;
    } else if (snapshot.selectedCategoryId !== null && categories.some((c) => c.categoryId === snapshot.selectedCategoryId)) {
      categorySelect.value = String(snapshot.selectedCategoryId);
    } else {
      categorySelect.value = String(categories[0].categoryId);
    }

    const parsedSelectedCat = categorySelect.value ? Number(categorySelect.value) : null;
    populateSubcategories(categories, Number.isInteger(parsedSelectedCat) ? parsedSelectedCat : null);

    clearChildren(filterCategorySelect);
    const allOpt = makeEl(doc, 'option', '', 'All categories');
    allOpt.value = '';
    filterCategorySelect.appendChild(allOpt);
    for (let i = 0; i < flatCategories.length; i += 1) {
      const c = flatCategories[i];
      const prefix = c.depth > 0 ? `${'  '.repeat(c.depth)}- ` : '';
      const opt = makeEl(doc, 'option', '', `${prefix}${c.categoryName || `Category ${c.categoryId}`}`);
      opt.value = String(c.categoryId);
      filterCategorySelect.appendChild(opt);
    }
    filterCategorySelect.value = snapshot.searchFilter?.categoryId !== null && snapshot.searchFilter?.categoryId !== undefined
      ? String(snapshot.searchFilter.categoryId)
      : (prevFilter || '');
  }

  function sendPacket(packet) {
    if (emitPacket && packet) {
      emitPacket(packet);
    }
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    currentSnapshot = snapshot;
    clearDynamicBindings();
    applyActiveTab();

    // Header
    const csrOnline = snapshot.csrStatus === 'online';
    csrBadge.textContent = csrOnline ? 'CSR Online' : 'CSR Offline';
    setData(csrBadge, 'status', csrOnline ? 'online' : 'offline');
    openBadge.textContent = `${snapshot.openCount ?? 0} open`;
    unreadBadge.textContent = `${snapshot.unreadCount ?? 0} unread`;
    const hbCount = snapshot.heartbeat?.count ?? 0;
    heartbeatEl.textContent = `HB: ${hbCount}`;

    if (snapshot.activity?.newActivity) {
      activityBadge.hidden = false;
      activityBadge.textContent = `New activity (${snapshot.activity.ticketCount ?? 0})`;
    } else {
      activityBadge.hidden = true;
      activityBadge.textContent = '';
    }

    // Categories
    syncCategorySelects(snapshot);

    // Filter controls reflect snapshot
    const filter = snapshot.searchFilter && typeof snapshot.searchFilter === 'object' ? snapshot.searchFilter : null;
    if (filter) {
      if (ticketStatusSelect.value !== filter.status) {
        ticketStatusSelect.value = filter.status;
      }
      unreadCheckbox.checked = Boolean(filter.unreadOnly);
    }

    // Ticket list
    clearChildren(ticketList);
    const tickets = Array.isArray(snapshot.tickets) ? snapshot.tickets : [];
    if (tickets.length === 0) {
      ticketList.appendChild(makeEl(doc, 'li', 'pskb-empty', 'No tickets found.'));
    } else {
      for (let i = 0; i < tickets.length; i += 1) {
        const ticket = tickets[i];
        if (!ticket || typeof ticket !== 'object') continue;
        const li = makeEl(doc, 'li', 'pskb-ticket-item');
        setData(li, 'ticketId', ticket.ticketId);
        setAttr(li, 'data-ticket-id', ticket.ticketId);
        const isSelected = ticket.ticketId === snapshot.selectedTicketId;
        if (isSelected) setData(li, 'selected', 'true');
        if (ticket.closed) setData(li, 'closed', 'true');
        if (!ticket.read) setData(li, 'unread', 'true');

        const btn = makeEl(doc, 'button', 'pskb-ticket-select-btn');
        setAttr(btn, 'type', 'button');
        setData(btn, 'action', 'select-ticket');
        setAttr(btn, 'data-ticket-id', ticket.ticketId);

        const rowTop = makeEl(doc, 'span', 'pskb-ticket-top', `#${ticket.ticketId} [${ticket.status}]${ticket.read ? '' : ' • UNREAD'}`);
        const rowCat = makeEl(doc, 'span', 'pskb-ticket-cat', ticket.categoryName || `Category ${ticket.categoryId}`);
        const rowPreview = makeEl(doc, 'span', 'pskb-ticket-preview', truncateText(ticket.details, 72));
        btn.appendChild(rowTop);
        btn.appendChild(rowCat);
        btn.appendChild(rowPreview);

        bind(btn, 'click', () => {
          if (destroyed) return;
          if (runtime && typeof runtime.selectTicket === 'function') {
            runtime.selectTicket(ticket.ticketId);
          }
          if (runtime && typeof runtime.buildGetComments === 'function') {
            try {
              sendPacket(runtime.buildGetComments(ticket.ticketId));
            } catch {
              // ignore invalid id
            }
          }
        }, dynamicBindings);

        li.appendChild(btn);
        ticketList.appendChild(li);
      }
    }

    // Ticket detail & comment thread
    const selectedTicket = snapshot.selectedTicket && typeof snapshot.selectedTicket === 'object'
      ? snapshot.selectedTicket
      : null;
    clearChildren(commentList);
    if (!selectedTicket) {
      detailTitle.textContent = 'Select a ticket';
      detailSub.textContent = '';
      detailBody.textContent = '';
      cancelBtn.disabled = true;
      commentBtn.disabled = true;
    } else {
      detailTitle.textContent = `Ticket #${selectedTicket.ticketId} (${selectedTicket.status})`;
      const catLabel = selectedTicket.subCategoryName
        ? `${selectedTicket.categoryName} / ${selectedTicket.subCategoryName}`
        : (selectedTicket.categoryName || `Category ${selectedTicket.categoryId}`);
      detailSub.textContent = `${selectedTicket.characterName || 'Unknown'} — ${catLabel}`;
      detailBody.textContent = selectedTicket.details || '';
      cancelBtn.disabled = Boolean(selectedTicket.closed);
      commentBtn.disabled = false;

      const comments = Array.isArray(snapshot.selectedComments) ? snapshot.selectedComments : [];
      if (comments.length === 0) {
        commentList.appendChild(makeEl(doc, 'li', 'pskb-empty', 'No comments yet.'));
      } else {
        for (let i = 0; i < comments.length; i += 1) {
          const c = comments[i];
          if (!c || typeof c !== 'object') continue;
          const li = makeEl(doc, 'li', c.fromCsr ? 'pskb-comment pskb-comment-csr' : 'pskb-comment pskb-comment-player');
          setData(li, 'commentId', c.commentId);
          setData(li, 'fromCsr', c.fromCsr ? 'true' : 'false');
          const roleTag = c.fromCsr ? '[CSR]' : '[Player]';
          const author = makeEl(doc, 'strong', 'pskb-comment-author', `${roleTag} ${c.commentorName || 'Unknown'}`);
          const text = makeEl(doc, 'p', 'pskb-comment-text', c.comment || '');
          li.appendChild(author);
          li.appendChild(text);
          commentList.appendChild(li);
        }
      }
    }

    // KB search results
    clearChildren(kbResultList);
    const results = Array.isArray(snapshot.searchResults) ? snapshot.searchResults : [];
    if (results.length === 0) {
      kbResultList.appendChild(makeEl(doc, 'li', 'pskb-empty', 'No articles found.'));
    } else {
      for (let i = 0; i < results.length; i += 1) {
        const entry = results[i];
        if (!entry || typeof entry !== 'object') continue;
        const li = makeEl(doc, 'li', 'pskb-kb-result-item');
        setData(li, 'articleId', entry.id);
        setAttr(li, 'data-article-id', entry.id);
        if (entry.id === snapshot.selectedArticleId) {
          setData(li, 'selected', 'true');
        }
        const btn = makeEl(doc, 'button', 'pskb-kb-select-btn');
        setAttr(btn, 'type', 'button');
        setData(btn, 'action', 'select-article');
        const label = makeEl(doc, 'span', 'pskb-kb-result-title', entry.title || entry.id);
        const pct = makeEl(doc, 'span', 'pskb-kb-result-match', `${entry.matchPercent}%`);
        btn.appendChild(label);
        btn.appendChild(pct);

        bind(btn, 'click', () => {
          if (destroyed) return;
          if (runtime && typeof runtime.selectArticle === 'function') {
            runtime.selectArticle(entry.id);
          }
          if (runtime && typeof runtime.buildGetArticle === 'function') {
            try {
              sendPacket(runtime.buildGetArticle(entry.id));
            } catch {
              // ignore invalid id
            }
          }
        }, dynamicBindings);

        li.appendChild(btn);
        kbResultList.appendChild(li);
      }
    }

    // KB article body
    const article = snapshot.selectedArticle && typeof snapshot.selectedArticle === 'object'
      ? snapshot.selectedArticle
      : null;
    if (article) {
      kbArticleTitle.textContent = article.title || article.id;
      kbArticleId.textContent = `Article ID: ${article.id}`;
      kbArticleBody.textContent = article.body || '';
    } else {
      kbArticleTitle.textContent = 'Select an article';
      kbArticleId.textContent = '';
      kbArticleBody.textContent = '';
    }
  }

  // --- Persistent Event Bindings ---
  for (const [key, btn] of tabButtons.entries()) {
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = key;
      applyActiveTab();
    });
  }

  bind(ticketFilterInput, 'input', () => {
    if (destroyed || !runtime || typeof runtime.setSearchFilter !== 'function') return;
    runtime.setSearchFilter({ query: ticketFilterInput.value || '' });
  });

  bind(ticketStatusSelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setSearchFilter !== 'function') return;
    runtime.setSearchFilter({ status: ticketStatusSelect.value || 'all' });
  });

  bind(unreadCheckbox, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setSearchFilter !== 'function') return;
    runtime.setSearchFilter({ unreadOnly: Boolean(unreadCheckbox.checked) });
  });

  bind(filterCategorySelect, 'change', () => {
    if (destroyed || !runtime || typeof runtime.setSearchFilter !== 'function') return;
    const raw = filterCategorySelect.value;
    if (!raw) {
      runtime.setSearchFilter({ categoryId: null });
    } else {
      const parsed = Number(raw);
      if (Number.isInteger(parsed)) {
        runtime.setSearchFilter({ categoryId: parsed });
      }
    }
  });

  bind(categorySelect, 'change', () => {
    if (destroyed || !currentSnapshot) return;
    const raw = categorySelect.value;
    const parsed = raw ? Number(raw) : null;
    if (Number.isInteger(parsed)) {
      if (runtime && typeof runtime.selectCategory === 'function') {
        runtime.selectCategory(parsed);
      }
      populateSubcategories(currentSnapshot.categories || [], parsed);
    }
  });

  bind(cancelBtn, 'click', () => {
    if (destroyed || !currentSnapshot?.selectedTicket || !runtime) return;
    if (typeof runtime.buildCancelTicket !== 'function') return;
    const ticketId = currentSnapshot.selectedTicket.ticketId;
    try {
      const pkt = runtime.buildCancelTicket(ticketId, cancelReasonInput.value || '');
      sendPacket(pkt);
      cancelReasonInput.value = '';
      ticketActionStatus.textContent = `Cancellation requested for ticket #${ticketId}.`;
    } catch (err) {
      ticketActionStatus.textContent = err?.message || 'Unable to cancel ticket.';
    }
  });

  bind(commentForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (destroyed || !currentSnapshot?.selectedTicket || !runtime) return;
    if (typeof runtime.buildAddComment !== 'function') return;
    const ticketId = currentSnapshot.selectedTicket.ticketId;
    try {
      const pkt = runtime.buildAddComment(ticketId, commentInput.value || '');
      sendPacket(pkt);
      commentInput.value = '';
      ticketActionStatus.textContent = `Comment sent for ticket #${ticketId}.`;
    } catch (err) {
      ticketActionStatus.textContent = err?.message || 'Unable to post comment.';
    }
  });

  bind(createForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (destroyed || !runtime || typeof runtime.buildCreateTicket !== 'function') return;
    const category = categorySelect.value ? Number(categorySelect.value) : NaN;
    const subCategory = subCategorySelect.value ? Number(subCategorySelect.value) : 0;
    try {
      const pkt = runtime.buildCreateTicket({
        characterName: charInput.value || defaultCharName,
        category,
        subCategory,
        details: detailsInput.value || '',
        hiddenDetails: hiddenDetailsInput.value || '',
        harassingPlayerName: harassingInput.value || '',
        isBug: Boolean(bugCheckbox.checked),
      });
      sendPacket(pkt);
      detailsInput.value = '';
      hiddenDetailsInput.value = '';
      harassingInput.value = '';
      bugCheckbox.checked = false;
      createStatusMsg.textContent = 'Ticket submitted.';
    } catch (err) {
      createStatusMsg.textContent = err?.message || 'Unable to submit ticket.';
    }
  });

  bind(kbSearchForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (destroyed || !runtime || typeof runtime.buildSearchKb !== 'function') return;
    const query = kbSearchInput.value || '';
    try {
      const pkt = runtime.buildSearchKb(query);
      sendPacket(pkt);
      kbStatusMsg.textContent = `Searching KB for "${query}"...`;
    } catch (err) {
      kbStatusMsg.textContent = err?.message || 'Unable to search Knowledge Base.';
    }
  });

  container.appendChild(root);

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      render(snap);
    });
  }

  if (runtime && typeof runtime.getSnapshot === 'function') {
    render(runtime.getSnapshot());
  } else {
    applyActiveTab();
  }

  function update(snapshot) {
    if (destroyed) return;
    render(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicBindings();
    for (let i = 0; i < persistentBindings.length; i += 1) {
      const { node, event, handler } = persistentBindings[i];
      if (node && typeof node.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    persistentBindings.length = 0;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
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
