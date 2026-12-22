// Pure-DOM Entertainer Performance, Band Sync & Cantina Venue panel.
// Zero unsafe sinks, zero external dependencies, strict textContent rendering.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'performance', label: 'Performance' }),
  Object.freeze({ id: 'band', label: 'Band Sync' }),
  Object.freeze({ id: 'audience', label: 'Audience & Tips' }),
]);

const DEFAULT_MUSIC_PRESETS = Object.freeze(['starwars1', 'rock', 'jazz', 'cantina']);
const DEFAULT_DANCE_PRESETS = Object.freeze(['basic', 'rhythmic', 'popular', 'exotic']);
const DEFAULT_INSTRUMENTS = Object.freeze(['slitherhorn', 'kloo_horn', 'nalargon', 'bandfill', 'vocals']);

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node) return;
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function clearNode(node) {
  if (!node) return;
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatNum(value) {
  return Number.isFinite(value) ? String(value) : '0';
}

function makeKvRow(doc, label, value) {
  const row = makeEl(doc, 'div', 'peb-row');
  row.appendChild(makeEl(doc, 'span', 'peb-label', label));
  row.appendChild(makeEl(doc, 'span', 'peb-value', value));
  return row;
}

export function mountEntertainerBandPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountEntertainerBandPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountEntertainerBandPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountEntertainerBandPanel requires an entertainer-band runtime');
  }

  const musicPresets = Array.isArray(options.musicPresets) && options.musicPresets.length > 0
    ? options.musicPresets
    : DEFAULT_MUSIC_PRESETS;
  const dancePresets = Array.isArray(options.dancePresets) && options.dancePresets.length > 0
    ? options.dancePresets
    : DEFAULT_DANCE_PRESETS;

  const listeners = [];
  const trackListener = (scope, node, type, fn) => {
    if (typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    listeners.push({ scope, node, type, fn });
  };
  const clearScope = (scope) => {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      const entry = listeners[i];
      if (entry.scope === scope) {
        if (typeof entry.node.removeEventListener === 'function') {
          entry.node.removeEventListener(entry.type, entry.fn);
        }
        listeners.splice(i, 1);
      }
    }
  };

  const el = makeEl(doc, 'div', 'parity-entertainer-band-panel');
  setData(el, 'parityFeature', 'entertainer-band');

  const header = makeEl(doc, 'header', 'peb-header');
  header.appendChild(makeEl(doc, 'h2', 'peb-title', options.title ?? 'Entertainer & Band Sync'));
  const venueEl = makeEl(doc, 'div', 'peb-venue', '');
  setData(venueEl, 'role', 'venue');
  header.appendChild(venueEl);
  const feedbackEl = makeEl(doc, 'div', 'peb-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  header.appendChild(feedbackEl);
  el.appendChild(header);

  const tabBar = makeEl(doc, 'nav', 'peb-tabs');
  setData(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  let activeTab = 'performance';
  let destroyed = false;
  let memberCounter = 1;
  let listenerCounter = 1;

  function setFeedback(prefix, result) {
    if (!result) return;
    feedbackEl.textContent = result.ok
      ? `${prefix}: ok`
      : `${prefix}: ${result.error ?? result.code ?? 'error'}`;
  }

  function applyActiveTab() {
    for (const def of TAB_DEFS) {
      const isCurrent = def.id === activeTab;
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      if (btn) {
        setData(btn, 'active', isCurrent ? 'true' : 'false');
        btn.className = isCurrent ? 'peb-tab is-active' : 'peb-tab';
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
        }
      }
      if (panel) {
        panel.hidden = !isCurrent;
        setData(panel, 'active', isCurrent ? 'true' : 'false');
        panel.className = isCurrent ? 'peb-tabpanel is-active' : 'peb-tabpanel';
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'peb-tab', def.label);
    btn.type = 'button';
    setData(btn, 'tab', def.id);
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('role', 'tab');
    }
    trackListener('static', btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      applyActiveTab();
    });
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);

    const panel = makeEl(doc, 'section', 'peb-tabpanel');
    setData(panel, 'panel', def.id);
    if (typeof panel.setAttribute === 'function') {
      panel.setAttribute('role', 'tabpanel');
    }
    tabPanels.set(def.id, panel);
  }

  el.appendChild(tabBar);
  for (const def of TAB_DEFS) {
    el.appendChild(tabPanels.get(def.id));
  }
  applyActiveTab();

  // --- Performance tab static controls ---
  const perfPanel = tabPanels.get('performance');
  const perfStatusBody = makeEl(doc, 'div', 'peb-status-body');
  perfPanel.appendChild(perfStatusBody);

  const perfControls = makeEl(doc, 'div', 'peb-controls');
  for (const piece of musicPresets) {
    const btn = makeEl(doc, 'button', 'peb-btn', `Play: ${piece}`);
    btn.type = 'button';
    setData(btn, 'action', 'start-music');
    setData(btn, 'musicName', piece);
    trackListener('static', btn, 'click', () => {
      if (destroyed || typeof runtime.startPerformance !== 'function') return;
      setFeedback(`Music ${piece}`, runtime.startPerformance('music', piece));
    });
    perfControls.appendChild(btn);
  }
  for (const dance of dancePresets) {
    const btn = makeEl(doc, 'button', 'peb-btn', `Dance: ${dance}`);
    btn.type = 'button';
    setData(btn, 'action', 'start-dance');
    setData(btn, 'danceName', dance);
    trackListener('static', btn, 'click', () => {
      if (destroyed || typeof runtime.startPerformance !== 'function') return;
      setFeedback(`Dance ${dance}`, runtime.startPerformance('dance', dance));
    });
    perfControls.appendChild(btn);
  }
  const stopBtn = makeEl(doc, 'button', 'peb-btn peb-btn-stop', 'Stop');
  stopBtn.type = 'button';
  setData(stopBtn, 'action', 'stop-performance');
  trackListener('static', stopBtn, 'click', () => {
    if (destroyed || typeof runtime.stopPerformance !== 'function') return;
    setFeedback('Stop', runtime.stopPerformance());
  });
  perfControls.appendChild(stopBtn);
  perfPanel.appendChild(perfControls);

  const flourishTitle = makeEl(doc, 'h3', 'peb-subtitle', 'Flourishes (1-8)');
  perfPanel.appendChild(flourishTitle);
  const flourishGrid = makeEl(doc, 'div', 'peb-flourish-grid');
  const flourishButtons = [];
  for (let slot = 1; slot <= 8; slot += 1) {
    const btn = makeEl(doc, 'button', 'peb-flourish-btn', `F${slot}: Ready`);
    btn.type = 'button';
    setData(btn, 'action', 'trigger-flourish');
    setData(btn, 'flourishSlot', slot);
    trackListener('static', btn, 'click', () => {
      if (destroyed || typeof runtime.triggerFlourish !== 'function') return;
      setFeedback(`Flourish ${slot}`, runtime.triggerFlourish(slot));
    });
    flourishGrid.appendChild(btn);
    flourishButtons.push(btn);
  }
  perfPanel.appendChild(flourishGrid);

  // --- Band Sync tab static controls ---
  const bandPanel = tabPanels.get('band');
  const bandSummaryBody = makeEl(doc, 'div', 'peb-band-summary');
  bandPanel.appendChild(bandSummaryBody);

  const bandControls = makeEl(doc, 'div', 'peb-controls');
  const addMemberBtn = makeEl(doc, 'button', 'peb-btn', 'Add Band Member');
  addMemberBtn.type = 'button';
  setData(addMemberBtn, 'action', 'add-band-member');
  trackListener('static', addMemberBtn, 'click', () => {
    if (destroyed || typeof runtime.upsertBandMember !== 'function') return;
    const idx = memberCounter;
    memberCounter += 1;
    const instrument = DEFAULT_INSTRUMENTS[(idx - 1) % DEFAULT_INSTRUMENTS.length];
    const res = runtime.upsertBandMember({
      id: `member_${idx}`,
      name: `Musician ${idx}`,
      instrument,
      synced: true,
      inRange: true,
    });
    setFeedback(`Add member_${idx}`, res);
  });
  bandControls.appendChild(addMemberBtn);
  bandPanel.appendChild(bandControls);

  const bandListBody = makeEl(doc, 'div', 'peb-band-list');
  bandPanel.appendChild(bandListBody);

  // --- Audience & Tips tab static controls ---
  const audiencePanel = tabPanels.get('audience');
  const audienceSummaryBody = makeEl(doc, 'div', 'peb-audience-summary');
  audiencePanel.appendChild(audienceSummaryBody);

  const audienceControls = makeEl(doc, 'div', 'peb-controls');
  const addListenerBtn = makeEl(doc, 'button', 'peb-btn', 'Add Listener');
  addListenerBtn.type = 'button';
  setData(addListenerBtn, 'action', 'add-listener');
  trackListener('static', addListenerBtn, 'click', () => {
    if (destroyed || typeof runtime.addListener !== 'function') return;
    const idx = listenerCounter;
    listenerCounter += 1;
    const res = runtime.addListener(`patron_${idx}`);
    setFeedback(`Add patron_${idx}`, res);
  });
  audienceControls.appendChild(addListenerBtn);

  const tipBtn = makeEl(doc, 'button', 'peb-btn', 'Tip 100 cr');
  tipBtn.type = 'button';
  setData(tipBtn, 'action', 'record-tip');
  trackListener('static', tipBtn, 'click', () => {
    if (destroyed || typeof runtime.recordTip !== 'function') return;
    const res = runtime.recordTip('CantinaPatron', 100);
    setFeedback('Tip 100 cr', res);
  });
  audienceControls.appendChild(tipBtn);
  audiencePanel.appendChild(audienceControls);

  const listenersBody = makeEl(doc, 'div', 'peb-listeners-list');
  audiencePanel.appendChild(makeEl(doc, 'h3', 'peb-subtitle', 'Audience'));
  audiencePanel.appendChild(listenersBody);

  const tipsBody = makeEl(doc, 'div', 'peb-tips-list');
  audiencePanel.appendChild(makeEl(doc, 'h3', 'peb-subtitle', 'Tip Ledger'));
  audiencePanel.appendChild(tipsBody);

  function renderPerformance(snap) {
    clearNode(perfStatusBody);
    const perf = snap.performance && typeof snap.performance === 'object' ? snap.performance : {};
    if (perf.active) {
      perfStatusBody.appendChild(makeKvRow(doc, 'Status', 'Performing'));
      perfStatusBody.appendChild(makeKvRow(doc, 'Type', perf.type ?? ''));
      perfStatusBody.appendChild(makeKvRow(doc, 'Piece', perf.name ?? ''));
      perfStatusBody.appendChild(makeKvRow(doc, 'Tempo', `${formatNum(perf.tempoBpm)} BPM`));
      perfStatusBody.appendChild(makeKvRow(doc, 'Combo', `${formatNum(perf.comboCount)} (${formatNum(perf.bonusMultiplier)}x)`));
      perfStatusBody.appendChild(makeKvRow(doc, 'Flourishes', formatNum(perf.flourishCount)));
    } else {
      perfStatusBody.appendChild(makeKvRow(doc, 'Status', 'Idle'));
      perfStatusBody.appendChild(makeKvRow(doc, 'Combo', '0 (1x)'));
    }
    if (perf.lastAnimationAction) {
      perfStatusBody.appendChild(makeKvRow(doc, 'Animation', perf.lastAnimationAction));
    }

    const slots = Array.isArray(snap.flourishes) ? snap.flourishes : [];
    for (let i = 0; i < flourishButtons.length; i += 1) {
      const btn = flourishButtons[i];
      const info = slots[i];
      if (!info || typeof info !== 'object') {
        btn.textContent = `F${i + 1}: Ready`;
        setData(btn, 'ready', 'true');
        continue;
      }
      if (info.ready) {
        btn.textContent = `F${info.slot}: Ready (${formatNum(info.uses)})`;
        setData(btn, 'ready', 'true');
      } else {
        btn.textContent = `F${info.slot}: ${formatNum(Math.ceil(info.remainingMs))}ms`;
        setData(btn, 'ready', 'false');
      }
    }
  }

  function renderBand(snap) {
    clearScope('band-dynamic');
    clearNode(bandSummaryBody);
    clearNode(bandListBody);

    const band = snap.band && typeof snap.band === 'object' ? snap.band : {};
    bandSummaryBody.appendChild(makeKvRow(doc, 'Leader', band.leaderId ?? 'None'));
    bandSummaryBody.appendChild(makeKvRow(doc, 'Members', `${formatNum(band.syncedCount)} / ${formatNum(band.memberCount)} synced`));
    bandSummaryBody.appendChild(makeKvRow(doc, 'Sync Bonus', `${formatNum(band.syncBonusMultiplier)}x`));

    const members = Array.isArray(band.members) ? band.members : [];
    if (members.length === 0) {
      bandListBody.appendChild(makeEl(doc, 'div', 'peb-empty', 'No band members'));
      return;
    }
    for (const member of members) {
      if (!member || typeof member !== 'object') continue;
      const row = makeEl(doc, 'div', 'peb-member-row');
      setData(row, 'memberId', member.id);
      const roleTag = member.isLeader ? ' [Leader]' : '';
      const syncTag = member.synced && member.inRange ? 'Synced' : 'Out of sync';
      row.appendChild(
        makeEl(doc, 'span', 'peb-member-label', `${member.name} (${member.instrument})${roleTag} - ${syncTag}`),
      );
      const removeBtn = makeEl(doc, 'button', 'peb-btn-small', 'Remove');
      removeBtn.type = 'button';
      setData(removeBtn, 'action', 'remove-band-member');
      setData(removeBtn, 'memberId', member.id);
      trackListener('band-dynamic', removeBtn, 'click', () => {
        if (destroyed || typeof runtime.removeBandMember !== 'function') return;
        setFeedback(`Remove ${member.id}`, runtime.removeBandMember(member.id));
      });
      row.appendChild(removeBtn);
      bandListBody.appendChild(row);
    }
  }

  function renderAudienceAndTips(snap) {
    clearNode(audienceSummaryBody);
    clearNode(listenersBody);
    clearNode(tipsBody);

    const aud = snap.audience && typeof snap.audience === 'object' ? snap.audience : {};
    const tips = snap.tips && typeof snap.tips === 'object' ? snap.tips : {};
    audienceSummaryBody.appendChild(makeKvRow(doc, 'Listeners', formatNum(aud.listenerCount)));
    audienceSummaryBody.appendChild(makeKvRow(doc, 'Buff Ticks', formatNum(aud.totalTicks)));
    audienceSummaryBody.appendChild(makeKvRow(doc, 'Inspiration Total', formatNum(aud.totalBuffPointsApplied)));
    audienceSummaryBody.appendChild(makeKvRow(doc, 'Inspiration Duration', `${formatNum(aud.totalInspirationDurationSec)}s`));
    audienceSummaryBody.appendChild(makeKvRow(doc, 'Tips Total', `${formatNum(tips.totalTips)} cr (${formatNum(tips.tipCount)})`));

    const listenerList = Array.isArray(aud.listeners) ? aud.listeners : [];
    if (listenerList.length === 0) {
      listenersBody.appendChild(makeEl(doc, 'div', 'peb-empty', 'No audience listeners'));
    } else {
      for (const listener of listenerList) {
        if (!listener || typeof listener !== 'object') continue;
        listenersBody.appendChild(
          makeEl(
            doc,
            'div',
            'peb-listener-row',
            `${listener.name} | Inspiration ${formatNum(listener.inspirationProgress)}/${formatNum(listener.inspirationMax)} | Duration ${formatNum(listener.inspirationDurationSec)}s`,
          ),
        );
      }
    }

    const ledger = Array.isArray(tips.ledger) ? tips.ledger : [];
    if (ledger.length === 0) {
      tipsBody.appendChild(makeEl(doc, 'div', 'peb-empty', 'No tips recorded'));
    } else {
      for (let i = ledger.length - 1; i >= 0; i -= 1) {
        const entry = ledger[i];
        if (!entry || typeof entry !== 'object') continue;
        tipsBody.appendChild(
          makeEl(doc, 'div', 'peb-tip-row', `${entry.from}: ${formatNum(entry.amount)} cr`),
        );
      }
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot && typeof snapshot === 'object'
      ? snapshot
      : (typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!raw || typeof raw !== 'object') return;
    const snap = raw;
    venueEl.textContent = snap.venue ?? '';
    renderPerformance(snap);
    renderBand(snap);
    renderAudienceAndTips(snap);
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  update(runtime.getSnapshot());
  container.appendChild(el);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearScope('band-dynamic');
    clearScope('static');
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
