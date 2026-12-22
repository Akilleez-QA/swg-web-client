// Pure-DOM Entertainer, Image Designer, Medic & BuffBuilder panel.
// Zero external dependencies, safe node construction only.

const DEFAULT_BUFF_PRESETS = Object.freeze([
  Object.freeze({ key: 'bm_strength', label: 'Strength', points: 4 }),
  Object.freeze({ key: 'bm_precision', label: 'Precision', points: 4 }),
  Object.freeze({ key: 'bm_agility', label: 'Agility', points: 4 }),
  Object.freeze({ key: 'bm_stamina', label: 'Stamina', points: 4 }),
  Object.freeze({ key: 'bm_constitution', label: 'Constitution', points: 4 }),
  Object.freeze({ key: 'bm_luck', label: 'Luck', points: 4 }),
]);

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
  return Number.isFinite(value) ? String(value) : '0';
}

function makeKvRow(doc, label, value) {
  const row = makeEl(doc, 'div', 'pem-row');
  row.appendChild(makeEl(doc, 'span', 'pem-label', label));
  row.appendChild(makeEl(doc, 'span', 'pem-value', value));
  return row;
}

function makeSection(doc, name, title) {
  const section = makeEl(doc, 'section', `pem-section pem-${name}`);
  setData(section, 'section', name);
  section.appendChild(makeEl(doc, 'h3', 'pem-section-title', title));
  const body = makeEl(doc, 'div', 'pem-section-body');
  section.appendChild(body);
  return { section, body };
}

export function mountEntertainerMedicPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountEntertainerMedicPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountEntertainerMedicPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountEntertainerMedicPanel requires an entertainer-medic runtime');
  }

  const buffPresets = Array.isArray(options.buffPresets) && options.buffPresets.length > 0
    ? options.buffPresets
    : DEFAULT_BUFF_PRESETS;
  const defaultTargetId = options.defaultTargetId ? String(options.defaultTargetId) : 'recipient-1';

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

  const el = makeEl(doc, 'div', 'parity-entertainer-medic-panel');
  setData(el, 'parityFeature', 'entertainer-medic');

  const header = makeEl(doc, 'header', 'pem-header');
  header.appendChild(makeEl(doc, 'h2', 'pem-title', options.title ?? 'Entertainer, Image Designer & Medic'));
  const feedbackEl = makeEl(doc, 'div', 'pem-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  header.appendChild(feedbackEl);
  el.appendChild(header);

  const buffBuilderSec = makeSection(doc, 'buffBuilder', 'Buff Builder');
  const imageDesignerSec = makeSection(doc, 'imageDesigner', 'Image Designer');
  const activeBuffsSec = makeSection(doc, 'activeBuffs', 'Active Buffs');
  const medicSec = makeSection(doc, 'medic', 'Medic Heal Tracker');

  el.appendChild(buffBuilderSec.section);
  el.appendChild(imageDesignerSec.section);
  el.appendChild(activeBuffsSec.section);
  el.appendChild(medicSec.section);

  let destroyed = false;

  function setFeedback(prefix, result) {
    if (!result) return;
    feedbackEl.textContent = result.ok
      ? `${prefix}: ok`
      : `${prefix}: ${result.error || result.code || 'failed'}`;
  }

  function renderBuffBuilder(snap) {
    clearScope('buffBuilder');
    clearNode(buffBuilderSec.body);
    const bb = isRecord(snap?.buffBuilder) ? snap.buffBuilder : {};
    const status = bb.active ? 'Active' : bb.accepted ? 'Accepted' : 'Inactive';
    const budgetText = `${formatNum(bb.pointsUsed)} / ${formatNum(bb.maxPoints)} (${formatNum(bb.pointsRemaining)} left)`;

    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Session', status));
    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Recipient', bb.recipientId || '—'));
    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Budget', budgetText));
    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Required Credits', formatNum(bb.requiredCredits)));

    const sessionBar = makeEl(doc, 'div', 'pem-actions');
    const startBtn = makeEl(doc, 'button', 'pem-btn pem-buff-start', 'Start Buff Session');
    startBtn.type = 'button';
    setData(startBtn, 'action', 'buff-start');
    trackListener('buffBuilder', startBtn, 'click', () => {
      if (destroyed || typeof runtime.startBuffSession !== 'function') return;
      setFeedback('Buff Start', runtime.startBuffSession(defaultTargetId));
    });
    const commitBtn = makeEl(doc, 'button', 'pem-btn pem-buff-commit', 'Commit Buffs');
    commitBtn.type = 'button';
    setData(commitBtn, 'action', 'buff-commit');
    trackListener('buffBuilder', commitBtn, 'click', () => {
      if (destroyed || typeof runtime.commitBuffSession !== 'function') return;
      setFeedback('Buff Commit', runtime.commitBuffSession());
    });
    const cancelBtn = makeEl(doc, 'button', 'pem-btn pem-buff-cancel', 'Cancel Buffs');
    cancelBtn.type = 'button';
    setData(cancelBtn, 'action', 'buff-cancel');
    trackListener('buffBuilder', cancelBtn, 'click', () => {
      if (destroyed || typeof runtime.cancelBuffSession !== 'function') return;
      setFeedback('Buff Cancel', runtime.cancelBuffSession());
    });
    sessionBar.appendChild(startBtn);
    sessionBar.appendChild(commitBtn);
    sessionBar.appendChild(cancelBtn);
    buffBuilderSec.body.appendChild(sessionBar);

    const comps = Array.isArray(bb.components) ? bb.components.filter(isRecord) : [];
    const activeKeys = new Set(comps.map((c) => c.name));
    const toggles = makeEl(doc, 'div', 'pem-stat-toggles');
    setData(toggles, 'role', 'buff-toggles');
    for (const preset of buffPresets) {
      const selected = activeKeys.has(preset.key);
      const btn = makeEl(
        doc,
        'button',
        selected ? 'pem-btn pem-stat-toggle is-active' : 'pem-btn pem-stat-toggle',
        `${preset.label} (${preset.points} pt)${selected ? ' [ON]' : ''}`,
      );
      btn.type = 'button';
      setData(btn, 'statKey', preset.key);
      trackListener('buffBuilder', btn, 'click', () => {
        if (destroyed || typeof runtime.toggleBuffStat !== 'function') return;
        setFeedback(`Toggle ${preset.key}`, runtime.toggleBuffStat(preset.key, preset.points));
      });
      toggles.appendChild(btn);
    }
    buffBuilderSec.body.appendChild(toggles);

    if (comps.length === 0) {
      buffBuilderSec.body.appendChild(makeEl(doc, 'p', 'pem-empty', 'No buff components staged.'));
    } else {
      const list = makeEl(doc, 'ul', 'pem-list pem-buff-components');
      for (const comp of comps) {
        list.appendChild(
          makeEl(doc, 'li', 'pem-list-item', `${comp.name}: ${formatNum(comp.points)} pt (mod ${formatNum(comp.expertiseModifier)})`),
        );
      }
      buffBuilderSec.body.appendChild(list);
    }
  }

  function renderImageDesigner(snap) {
    clearScope('imageDesigner');
    clearNode(imageDesignerSec.body);
    const id = isRecord(snap?.imageDesigner) ? snap.imageDesigner : {};
    const status = id.active ? 'Active' : id.cancelled ? 'Cancelled' : 'Inactive';

    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Session', status));
    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Target', id.recipientId || '—'));
    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Holo-Emote', id.holoEmote || '—'));
    imageDesignerSec.body.appendChild(
      makeKvRow(doc, 'Fee / Offered', `${formatNum(id.fee)} / ${formatNum(id.offeredCredits)}`),
    );
    imageDesignerSec.body.appendChild(
      makeKvRow(doc, 'Preview / Committed', `${formatNum(id.previewCount)} / ${formatNum(id.committedCount)}`),
    );
    if (id.outsideTentWarning) {
      imageDesignerSec.body.appendChild(
        makeEl(doc, 'div', 'pem-warning', 'Outside tent timeout warning'),
      );
    }

    const controls = makeEl(doc, 'div', 'pem-actions');
    const startBtn = makeEl(doc, 'button', 'pem-btn pem-id-start', 'Start Design');
    startBtn.type = 'button';
    setData(startBtn, 'action', 'design-start');
    trackListener('imageDesigner', startBtn, 'click', () => {
      if (destroyed || typeof runtime.startImageDesign !== 'function') return;
      setFeedback('Design Start', runtime.startImageDesign(defaultTargetId));
    });
    const heightBtn = makeEl(doc, 'button', 'pem-btn pem-id-height', 'Set Height 0.7');
    heightBtn.type = 'button';
    setData(heightBtn, 'action', 'design-set-var');
    trackListener('imageDesigner', heightBtn, 'click', () => {
      if (destroyed || typeof runtime.setDesignVar !== 'function') return;
      setFeedback('Design Var', runtime.setDesignVar('height', 0.7));
    });
    const commitBtn = makeEl(doc, 'button', 'pem-btn pem-id-commit', 'Commit Design');
    commitBtn.type = 'button';
    setData(commitBtn, 'action', 'design-commit');
    trackListener('imageDesigner', commitBtn, 'click', () => {
      if (destroyed || typeof runtime.commitImageDesign !== 'function') return;
      setFeedback('Design Commit', runtime.commitImageDesign());
    });
    controls.appendChild(startBtn);
    controls.appendChild(heightBtn);
    controls.appendChild(commitBtn);
    imageDesignerSec.body.appendChild(controls);

    const staged = Array.isArray(id.stagedVars) ? id.stagedVars.filter(isRecord) : [];
    const committed = Array.isArray(id.committedVars) ? id.committedVars.filter(isRecord) : [];
    if (staged.length > 0) {
      const stagedList = makeEl(doc, 'ul', 'pem-list pem-design-staged');
      for (const entry of staged) {
        stagedList.appendChild(
          makeEl(doc, 'li', 'pem-list-item', `[staged] ${entry.key} (${entry.kind}): ${entry.value}`),
        );
      }
      imageDesignerSec.body.appendChild(stagedList);
    }
    if (committed.length > 0) {
      const committedList = makeEl(doc, 'ul', 'pem-list pem-design-committed');
      for (const entry of committed) {
        committedList.appendChild(
          makeEl(doc, 'li', 'pem-list-item', `[committed] ${entry.key} (${entry.kind}): ${entry.value}`),
        );
      }
      imageDesignerSec.body.appendChild(committedList);
    }
    if (staged.length === 0 && committed.length === 0) {
      imageDesignerSec.body.appendChild(makeEl(doc, 'p', 'pem-empty', 'No design variables set.'));
    }
  }

  function renderActiveBuffs(snap) {
    clearNode(activeBuffsSec.body);
    const display = isRecord(snap?.buffs) ? snap.buffs : {};
    const buffs = Array.isArray(display.buffs) ? display.buffs.filter(isRecord) : [];
    const debuffs = Array.isArray(display.debuffs) ? display.debuffs.filter(isRecord) : [];
    const states = Array.isArray(display.states) ? display.states.filter(isRecord) : [];

    activeBuffsSec.body.appendChild(
      makeKvRow(doc, 'Counts', `${buffs.length} buffs / ${debuffs.length} debuffs / ${states.length} states`),
    );

    const entries = [...buffs, ...debuffs, ...states];
    if (entries.length === 0) {
      activeBuffsSec.body.appendChild(makeEl(doc, 'p', 'pem-empty', 'No active buffs.'));
      return;
    }
    const list = makeEl(doc, 'ul', 'pem-list pem-active-buffs');
    setData(list, 'role', 'active-buff-list');
    for (const entry of entries) {
      const rem = entry.remainingMs === null || !Number.isFinite(entry.remainingMs) ? 'perm' : `${Math.ceil(entry.remainingMs / 1000)}s`;
      const suffix = entry.blinking ? ' [expiring]' : '';
      list.appendChild(
        makeEl(doc, 'li', 'pem-list-item', `${entry.name} x${formatNum(entry.stacks)} (${entry.kind}, ${rem})${suffix}`),
      );
    }
    activeBuffsSec.body.appendChild(list);
  }

  function renderMedic(snap) {
    clearNode(medicSec.body);
    const medic = isRecord(snap?.medic) ? snap.medic : {};
    const pools = isRecord(medic.pools) ? medic.pools : {};

    medicSec.body.appendChild(
      makeKvRow(
        doc,
        'Totals',
        `Healed ${formatNum(medic.totalHealed)} | Overheal ${formatNum(medic.totalOverheal)}`,
      ),
    );

    const poolGrid = makeEl(doc, 'div', 'pem-medic-pools');
    setData(poolGrid, 'role', 'medic-pools');
    for (const name of ['health', 'action']) {
      const p = isRecord(pools[name]) ? pools[name] : { current: 0, max: 0, healed: 0 };
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      poolGrid.appendChild(
        makeKvRow(
          doc,
          label,
          `${formatNum(p.current)}/${formatNum(p.max)} (healed ${formatNum(p.healed)})`,
        ),
      );
    }
    medicSec.body.appendChild(poolGrid);

    const history = Array.isArray(medic.history) ? medic.history.filter(isRecord) : [];
    if (history.length === 0) {
      medicSec.body.appendChild(makeEl(doc, 'p', 'pem-empty', 'No heals recorded.'));
      return;
    }
    const list = makeEl(doc, 'ul', 'pem-list pem-heal-history');
    for (const item of history.slice(-5)) {
      list.appendChild(
        makeEl(
          doc,
          'li',
          'pem-list-item',
          `${item.pool}: +${formatNum(item.appliedHeal)} hp (overheal ${formatNum(item.overheal)})`,
        ),
      );
    }
    medicSec.body.appendChild(list);
  }

  function update(snapshot) {
    if (destroyed || !isRecord(snapshot)) return;
    renderBuffBuilder(snapshot);
    renderImageDesigner(snapshot);
    renderActiveBuffs(snapshot);
    renderMedic(snapshot);
  }

  container.appendChild(el);
  update(runtime.getSnapshot());

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    for (const entry of listeners) {
      if (typeof entry.node.removeEventListener === 'function') {
        entry.node.removeEventListener(entry.type, entry.fn);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    } else if (typeof container.removeChild === 'function') {
      container.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
