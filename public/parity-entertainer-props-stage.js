// Pure-DOM Entertainer Stage Props, Effects & Flourish Cue Scheduler panel.
// Zero unsafe sinks, zero external dependencies, strict textContent rendering.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'layout', label: 'Stage Layout' }),
  Object.freeze({ id: 'effects', label: 'Effect Triggers' }),
  Object.freeze({ id: 'cues', label: 'Cue Timeline' }),
]);

const DEFAULT_PROP_PRESETS = Object.freeze([
  Object.freeze({ type: 'spotlight', label: 'Spotlight', x: -4, y: 2, z: 0 }),
  Object.freeze({ type: 'holoprojector', label: 'Holoprojector', x: 0, y: 0, z: 0 }),
  Object.freeze({ type: 'fog_machine', label: 'Fog Machine', x: 3, y: -2, z: 0 }),
  Object.freeze({ type: 'banner', label: 'Banner', x: -6, y: 4, z: 0 }),
  Object.freeze({ type: 'speaker_stack', label: 'Speaker Stack', x: 5, y: 3, z: 0 }),
  Object.freeze({ type: 'dancer_pad', label: 'Dancer Pad', x: 0, y: -1, z: 0 }),
]);

const DEFAULT_EFFECT_PRESETS = Object.freeze([
  Object.freeze({ type: 'color_wash', label: 'Color Wash' }),
  Object.freeze({ type: 'confetti', label: 'Confetti Burst' }),
  Object.freeze({ type: 'smoke_burst', label: 'Smoke Burst' }),
  Object.freeze({ type: 'laser_sweep', label: 'Laser Sweep' }),
  Object.freeze({ type: 'firework_spark', label: 'Firework Spark' }),
]);

const DEFAULT_TEMPO_PRESETS = Object.freeze([90, 120, 140]);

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

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatNum(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '0';
}

function makeKvRow(doc, label, value) {
  const row = makeEl(doc, 'div', 'peps-row');
  row.appendChild(makeEl(doc, 'span', 'peps-label', label));
  row.appendChild(makeEl(doc, 'span', 'peps-value', value));
  return row;
}

export function mountEntertainerPropsStagePanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountEntertainerPropsStagePanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountEntertainerPropsStagePanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountEntertainerPropsStagePanel requires an entertainer-props-stage runtime');
  }

  const propPresets = Array.isArray(options.propPresets) && options.propPresets.length > 0
    ? options.propPresets
    : DEFAULT_PROP_PRESETS;
  const effectPresets = Array.isArray(options.effectPresets) && options.effectPresets.length > 0
    ? options.effectPresets
    : DEFAULT_EFFECT_PRESETS;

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

  const el = makeEl(doc, 'div', 'parity-entertainer-props-stage-panel');
  setData(el, 'parityFeature', 'entertainer-props-stage');

  const header = makeEl(doc, 'header', 'peps-header');
  header.appendChild(makeEl(doc, 'h2', 'peps-title', options.title ?? 'Stage Props & Cue Scheduler'));
  const statusEl = makeEl(doc, 'div', 'peps-status', '');
  setData(statusEl, 'role', 'status');
  header.appendChild(statusEl);
  const hypeEl = makeEl(doc, 'div', 'peps-hype', '');
  setData(hypeEl, 'role', 'hype');
  header.appendChild(hypeEl);
  const feedbackEl = makeEl(doc, 'div', 'peps-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  header.appendChild(feedbackEl);
  el.appendChild(header);

  const tabBar = makeEl(doc, 'nav', 'peps-tabs');
  setData(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  let activeTab = 'layout';
  let destroyed = false;
  let cueCounter = 1;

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
        btn.className = isCurrent ? 'peps-tab is-active' : 'peps-tab';
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
        }
      }
      if (panel) {
        panel.hidden = !isCurrent;
        setData(panel, 'active', isCurrent ? 'true' : 'false');
        panel.className = isCurrent ? 'peps-tabpanel is-active' : 'peps-tabpanel';
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'peps-tab', def.label);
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

    const panel = makeEl(doc, 'section', 'peps-tabpanel');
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

  // --- Stage Layout tab ---
  const layoutPanel = tabPanels.get('layout');
  const layoutSummary = makeEl(doc, 'div', 'peps-layout-summary');
  layoutPanel.appendChild(layoutSummary);

  const propControls = makeEl(doc, 'div', 'peps-controls');
  for (const preset of propPresets) {
    const btn = makeEl(doc, 'button', 'peps-btn', `Place: ${preset.label}`);
    btn.type = 'button';
    setData(btn, 'action', 'place-prop');
    setData(btn, 'propType', preset.type);
    trackListener('static', btn, 'click', () => {
      if (destroyed || typeof runtime.placeProp !== 'function') return;
      const res = runtime.placeProp({
        type: preset.type,
        x: preset.x ?? 0,
        y: preset.y ?? 0,
        z: preset.z ?? 0,
      });
      setFeedback(`Place ${preset.label}`, res);
    });
    propControls.appendChild(btn);
  }
  layoutPanel.appendChild(propControls);

  const propListBody = makeEl(doc, 'div', 'peps-prop-list');
  layoutPanel.appendChild(makeEl(doc, 'h3', 'peps-subtitle', 'Placed Props'));
  layoutPanel.appendChild(propListBody);

  // --- Effect Triggers tab ---
  const effectsPanel = tabPanels.get('effects');
  const effectsSummary = makeEl(doc, 'div', 'peps-effects-summary');
  effectsPanel.appendChild(effectsSummary);

  const effectControls = makeEl(doc, 'div', 'peps-controls');
  const effectButtons = new Map();
  for (const preset of effectPresets) {
    const btn = makeEl(doc, 'button', 'peps-btn', `${preset.label}: Ready`);
    btn.type = 'button';
    setData(btn, 'action', 'trigger-effect');
    setData(btn, 'effectType', preset.type);
    trackListener('static', btn, 'click', () => {
      if (destroyed || typeof runtime.triggerEffect !== 'function') return;
      const res = runtime.triggerEffect(preset.type);
      setFeedback(`Effect ${preset.label}`, res);
    });
    effectControls.appendChild(btn);
    effectButtons.set(preset.type, btn);
  }
  effectsPanel.appendChild(effectControls);

  const activeEffectsBody = makeEl(doc, 'div', 'peps-active-effects');
  effectsPanel.appendChild(makeEl(doc, 'h3', 'peps-subtitle', 'Active Effects'));
  effectsPanel.appendChild(activeEffectsBody);

  // --- Cue Timeline tab ---
  const cuesPanel = tabPanels.get('cues');
  const showSummary = makeEl(doc, 'div', 'peps-show-summary');
  cuesPanel.appendChild(showSummary);

  const showControls = makeEl(doc, 'div', 'peps-controls');
  const startBtn = makeEl(doc, 'button', 'peps-btn', 'Start Show');
  startBtn.type = 'button';
  setData(startBtn, 'action', 'start-show');
  trackListener('static', startBtn, 'click', () => {
    if (destroyed || typeof runtime.startShow !== 'function') return;
    setFeedback('Start Show', runtime.startShow());
  });
  showControls.appendChild(startBtn);

  const stopBtn = makeEl(doc, 'button', 'peps-btn', 'Stop Show');
  stopBtn.type = 'button';
  setData(stopBtn, 'action', 'stop-show');
  trackListener('static', stopBtn, 'click', () => {
    if (destroyed || typeof runtime.stopShow !== 'function') return;
    setFeedback('Stop Show', runtime.stopShow());
  });
  showControls.appendChild(stopBtn);

  for (const bpm of DEFAULT_TEMPO_PRESETS) {
    const bpmBtn = makeEl(doc, 'button', 'peps-btn', `${bpm} BPM`);
    bpmBtn.type = 'button';
    setData(bpmBtn, 'action', 'set-tempo');
    setData(bpmBtn, 'tempoBpm', bpm);
    trackListener('static', bpmBtn, 'click', () => {
      if (destroyed || typeof runtime.setTempoBpm !== 'function') return;
      setFeedback(`Tempo ${bpm}`, runtime.setTempoBpm(bpm));
    });
    showControls.appendChild(bpmBtn);
  }

  const queueCueBtn = makeEl(doc, 'button', 'peps-btn', 'Queue Flourish Cue');
  queueCueBtn.type = 'button';
  setData(queueCueBtn, 'action', 'queue-cue');
  trackListener('static', queueCueBtn, 'click', () => {
    if (destroyed || typeof runtime.queueCue !== 'function') return;
    const idx = cueCounter;
    cueCounter += 1;
    const slot = ((idx - 1) % 8) + 1;
    const res = runtime.queueCue({
      label: `Cue F${slot} #${idx}`,
      flourishSlot: slot,
      beatOffset: idx * 2,
      effectType: idx % 2 === 0 ? 'color_wash' : 'confetti',
    });
    setFeedback(`Queue cue #${idx}`, res);
  });
  showControls.appendChild(queueCueBtn);
  cuesPanel.appendChild(showControls);

  const cueListBody = makeEl(doc, 'div', 'peps-cue-list');
  cuesPanel.appendChild(makeEl(doc, 'h3', 'peps-subtitle', 'Scheduled Cues'));
  cuesPanel.appendChild(cueListBody);

  function renderLayout(snap) {
    clearScope('layout-dynamic');
    clearNode(layoutSummary);
    clearNode(propListBody);

    const limits = isRecord(snap.limits) ? snap.limits : {};
    layoutSummary.appendChild(makeKvRow(doc, 'Venue', snap.venue ?? ''));
    layoutSummary.appendChild(
      makeKvRow(doc, 'Props', `${formatNum(snap.propCount)} / ${formatNum(limits.maxProps)}`),
    );

    const propList = Array.isArray(snap.props) ? snap.props.filter(isRecord) : [];
    if (propList.length === 0) {
      propListBody.appendChild(makeEl(doc, 'div', 'peps-empty', 'No stage props placed'));
      return;
    }

    for (const prop of propList) {
      const row = makeEl(doc, 'div', 'peps-prop-row');
      setData(row, 'propId', prop.id);
      row.appendChild(
        makeEl(
          doc,
          'span',
          'peps-prop-label',
          `${prop.label} (${prop.type}) [${formatNum(prop.x)}, ${formatNum(prop.y)}, ${formatNum(prop.z)}] ${formatNum(prop.rotationDeg)}deg | ${prop.color}`,
        ),
      );
      const removeBtn = makeEl(doc, 'button', 'peps-btn-small', 'Remove');
      removeBtn.type = 'button';
      setData(removeBtn, 'action', 'remove-prop');
      setData(removeBtn, 'propId', prop.id);
      trackListener('layout-dynamic', removeBtn, 'click', () => {
        if (destroyed || typeof runtime.removeProp !== 'function') return;
        setFeedback(`Remove ${prop.id}`, runtime.removeProp(prop.id));
      });
      row.appendChild(removeBtn);
      propListBody.appendChild(row);
    }
  }

  function renderEffects(snap) {
    clearNode(effectsSummary);
    clearNode(activeEffectsBody);

    const effects = isRecord(snap.effects) ? snap.effects : {};
    const active = Array.isArray(effects.active) ? effects.active.filter(isRecord) : [];
    const cooldowns = Array.isArray(effects.cooldowns) ? effects.cooldowns.filter(isRecord) : [];
    effectsSummary.appendChild(makeKvRow(doc, 'Active Effects', formatNum(effects.activeCount ?? active.length)));

    for (const cd of cooldowns) {
      const btn = effectButtons.get(cd.type);
      if (!btn) continue;
      if (cd.ready) {
        btn.textContent = `${cd.label}: Ready`;
        setData(btn, 'ready', 'true');
      } else {
        btn.textContent = `${cd.label}: ${formatNum(Math.ceil(Number.isFinite(cd.remainingMs) ? cd.remainingMs : 0))}ms`;
        setData(btn, 'ready', 'false');
      }
    }

    if (active.length === 0) {
      activeEffectsBody.appendChild(makeEl(doc, 'div', 'peps-empty', 'No active effects'));
      return;
    }

    for (const eff of active) {
      activeEffectsBody.appendChild(
        makeEl(
          doc,
          'div',
          'peps-effect-row',
          `${eff.label} (${eff.color}) | ${formatNum(Math.ceil(Number.isFinite(eff.remainingMs) ? eff.remainingMs : 0))}ms left | x${formatNum(eff.intensity)} | ${eff.source}`,
        ),
      );
    }
  }

  function renderCues(snap) {
    clearScope('cues-dynamic');
    clearNode(showSummary);
    clearNode(cueListBody);

    const show = isRecord(snap.show) ? snap.show : {};
    const cueState = isRecord(snap.cues) ? snap.cues : {};
    showSummary.appendChild(makeKvRow(doc, 'Show', show.active ? (show.name || 'Live') : 'Stopped'));
    showSummary.appendChild(makeKvRow(doc, 'Tempo', `${formatNum(show.tempoBpm)} BPM (${formatNum(show.beatDurationMs)}ms/beat)`));
    showSummary.appendChild(makeKvRow(doc, 'Clock', `${formatNum(show.elapsedMs)}ms | Beat ${formatNum(show.currentBeat)}`));
    showSummary.appendChild(
      makeKvRow(
        doc,
        'Cues',
        `${formatNum(cueState.pendingCount)} pending / ${formatNum(cueState.executedCount)} run / ${formatNum(cueState.cancelledCount)} cancelled`,
      ),
    );

    const items = Array.isArray(cueState.items) ? cueState.items.filter(isRecord) : [];
    if (items.length === 0) {
      cueListBody.appendChild(makeEl(doc, 'div', 'peps-empty', 'No cues queued'));
      return;
    }

    for (const cue of items) {
      const row = makeEl(doc, 'div', 'peps-cue-row');
      setData(row, 'cueId', cue.id);
      setData(row, 'status', cue.status);
      const timing = cue.scheduleMode === 'beat'
        ? `Beat ${formatNum(cue.beatOffset)} (${formatNum(cue.scheduledAtMs)}ms)`
        : `${formatNum(cue.scheduledAtMs)}ms`;
      const extra = cue.effectType ? ` | FX: ${cue.effectType}` : '';
      row.appendChild(
        makeEl(doc, 'span', 'peps-cue-label', `[${cue.status}] ${cue.label} | ${timing}${extra}`),
      );
      if (cue.status === 'pending') {
        const cancelBtn = makeEl(doc, 'button', 'peps-btn-small', 'Cancel');
        cancelBtn.type = 'button';
        setData(cancelBtn, 'action', 'cancel-cue');
        setData(cancelBtn, 'cueId', cue.id);
        trackListener('cues-dynamic', cancelBtn, 'click', () => {
          if (destroyed || typeof runtime.cancelCue !== 'function') return;
          setFeedback(`Cancel ${cue.id}`, runtime.cancelCue(cue.id));
        });
        row.appendChild(cancelBtn);
      }
      cueListBody.appendChild(row);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = isRecord(snapshot) ? snapshot : runtime.getSnapshot();
    if (!isRecord(snap)) return;
    const show = isRecord(snap.show) ? snap.show : {};
    const hype = isRecord(snap.hype) ? snap.hype : {};
    statusEl.textContent = `${snap.venue ?? ''} | ${show.active ? 'Live' : 'Idle'} | ${formatNum(show.tempoBpm)} BPM`;
    hypeEl.textContent = `Hype: ${formatNum(hype.score)} / 100 (${hype.tier ?? 'Quiet'})`;
    renderLayout(snap);
    renderEffects(snap);
    renderCues(snap);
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
    clearScope('layout-dynamic');
    clearScope('cues-dynamic');
    clearScope('static');
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
