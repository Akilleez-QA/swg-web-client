// Pure-DOM Live Crafting Stage, Experimentation Mods & Schematics UI panel.
// Pure DOM APIs only, XSS-safe textContent, zero external deps.

const ATTR_ORDER = Object.freeze([
  'OQ',
  'SR',
  'PE',
  'DR',
  'CD',
  'FL',
  'HR',
  'MA',
  'UT',
]);

const STAGE_ORDER = Object.freeze([
  'idle',
  'draft',
  'assembly',
  'experiment',
  'customize',
  'summary',
]);

const CM_CODES = Object.freeze([269, 275, 446, 553, 554, 1248]);

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function setData(el, key, value) {
  if (el.dataset) {
    el.dataset[key] = String(value);
  }
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function formatPct(prob) {
  if (typeof prob !== 'number' || !Number.isFinite(prob)) return '0.0%';
  return `${(prob * 100).toFixed(1)}%`;
}

function formatNum(value, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return value.toFixed(digits);
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

function safeFixed(v, d = 1) {
  const fallback = d > 0 ? `0.${'0'.repeat(d)}` : '0';
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : fallback;
}

export function mountCraftingStageModsPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const listeners = [];
  let destroyed = false;

  function listen(el, event, handler) {
    el.addEventListener(event, handler);
    listeners.push({ el, event, handler });
  }

  const root = makeEl(doc, 'div', 'parity-crafting-stage-mods-panel');
  setData(root, 'parityFeature', 'crafting-stage-mods');

  // Header
  const header = makeEl(doc, 'div', 'parity-csm-header');
  const title = makeEl(doc, 'h2', 'parity-csm-title', 'Crafting Stage & Mods');
  const stageBadge = makeEl(doc, 'span', 'parity-csm-stage-badge', 'Stage: idle');
  setData(stageBadge, 'role', 'stage-badge');
  const recipeBadge = makeEl(doc, 'span', 'parity-csm-recipe-badge', 'Recipe: none');
  setData(recipeBadge, 'role', 'recipe-badge');
  const readyBadge = makeEl(doc, 'span', 'parity-csm-ready-badge', 'Ready: no');
  setData(readyBadge, 'role', 'ready-badge');
  header.appendChild(title);
  header.appendChild(stageBadge);
  header.appendChild(recipeBadge);
  header.appendChild(readyBadge);
  root.appendChild(header);

  // Stage tracker bar
  const stageSec = makeEl(doc, 'section', 'parity-csm-section parity-csm-stages');
  setData(stageSec, 'section', 'stages');
  const stageHeading = makeEl(doc, 'h3', 'parity-csm-heading', 'Stage Tracker');
  const stageBar = makeEl(doc, 'div', 'parity-csm-stage-bar');
  setData(stageBar, 'role', 'stage-bar');
  const stageButtons = new Map();
  for (let i = 0; i < STAGE_ORDER.length; i += 1) {
    const stageName = STAGE_ORDER[i];
    const btn = makeEl(doc, 'button', 'parity-csm-stage-btn', stageName);
    btn.type = 'button';
    setData(btn, 'role', 'stage-btn');
    setData(btn, 'stage', stageName);
    btn.setAttribute('aria-pressed', 'false');
    listen(btn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.selectStage !== 'function') return;
      runtime.selectStage(stageName);
    });
    stageBar.appendChild(btn);
    stageButtons.set(stageName, btn);
  }
  stageSec.appendChild(stageHeading);
  stageSec.appendChild(stageBar);
  root.appendChild(stageSec);

  // Controls (complexity + mod apply + reset)
  const ctrlSec = makeEl(doc, 'section', 'parity-csm-section parity-csm-controls');
  setData(ctrlSec, 'section', 'controls');
  const ctrlHeading = makeEl(doc, 'h3', 'parity-csm-heading', 'Complexity & Skill Mods');
  const ctrlRow = makeEl(doc, 'div', 'parity-csm-ctrl-row');

  const complexityInput = makeEl(doc, 'input', 'parity-csm-input');
  complexityInput.type = 'number';
  complexityInput.placeholder = 'Complexity';
  setData(complexityInput, 'role', 'complexity-input');
  const complexityBtn = makeEl(doc, 'button', 'parity-csm-btn', 'Set Complexity');
  complexityBtn.type = 'button';
  setData(complexityBtn, 'action', 'set-complexity');
  listen(complexityBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.setComplexity !== 'function') return;
    const parsed = Number(complexityInput.value);
    if (Number.isFinite(parsed)) {
      runtime.setComplexity(parsed);
    }
  });

  const modKeyInput = makeEl(doc, 'input', 'parity-csm-input');
  modKeyInput.type = 'text';
  modKeyInput.placeholder = 'Mod key';
  setData(modKeyInput, 'role', 'mod-key-input');
  const modValInput = makeEl(doc, 'input', 'parity-csm-input');
  modValInput.type = 'number';
  modValInput.placeholder = 'Mod value';
  setData(modValInput, 'role', 'mod-value-input');
  const applyModBtn = makeEl(doc, 'button', 'parity-csm-btn', 'Apply Mod');
  applyModBtn.type = 'button';
  setData(applyModBtn, 'action', 'apply-mod');
  listen(applyModBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.applyMod !== 'function') return;
    const key = String(modKeyInput.value ?? '').trim();
    const val = Number(modValInput.value);
    if (key && Number.isFinite(val)) {
      runtime.applyMod(key, val);
    }
  });

  const resetBtn = makeEl(doc, 'button', 'parity-csm-btn parity-csm-reset', 'Reset');
  resetBtn.type = 'button';
  setData(resetBtn, 'action', 'reset');
  listen(resetBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.reset !== 'function') return;
    runtime.reset();
  });

  ctrlRow.appendChild(complexityInput);
  ctrlRow.appendChild(complexityBtn);
  ctrlRow.appendChild(modKeyInput);
  ctrlRow.appendChild(modValInput);
  ctrlRow.appendChild(applyModBtn);
  ctrlRow.appendChild(resetBtn);
  ctrlSec.appendChild(ctrlHeading);
  ctrlSec.appendChild(ctrlRow);
  root.appendChild(ctrlSec);

  // Probability readout section
  const probSec = makeEl(doc, 'section', 'parity-csm-section parity-csm-probabilities');
  setData(probSec, 'section', 'probabilities');
  const probHeading = makeEl(doc, 'h3', 'parity-csm-heading', 'Success Probabilities');
  const probGrid = makeEl(doc, 'div', 'parity-csm-prob-grid');

  const qualityReadout = makeEl(doc, 'div', 'parity-csm-prob-item', 'Quality: 0.0 / 1000');
  setData(qualityReadout, 'role', 'quality-readout');
  const assemblyReadout = makeEl(doc, 'div', 'parity-csm-prob-item', 'Assembly: 0.0%');
  setData(assemblyReadout, 'role', 'assembly-chance');
  const experimentReadout = makeEl(doc, 'div', 'parity-csm-prob-item', 'Experiment: 0.0%');
  setData(experimentReadout, 'role', 'experiment-chance');
  const criticalReadout = makeEl(doc, 'div', 'parity-csm-prob-item', 'Critical: 0.0%');
  setData(criticalReadout, 'role', 'critical-chance');
  const failureReadout = makeEl(doc, 'div', 'parity-csm-prob-item', 'Failure: 0.0%');
  setData(failureReadout, 'role', 'failure-chance');
  const complexityReadout = makeEl(doc, 'div', 'parity-csm-prob-item', 'Complexity: 15');
  setData(complexityReadout, 'role', 'complexity-readout');

  const activeTrack = makeEl(doc, 'div', 'parity-csm-bar-track');
  const activeFill = makeEl(doc, 'div', 'parity-csm-bar-fill');
  setData(activeFill, 'role', 'active-chance-bar');
  activeTrack.appendChild(activeFill);

  probGrid.appendChild(qualityReadout);
  probGrid.appendChild(assemblyReadout);
  probGrid.appendChild(experimentReadout);
  probGrid.appendChild(criticalReadout);
  probGrid.appendChild(failureReadout);
  probGrid.appendChild(complexityReadout);
  probSec.appendChild(probHeading);
  probSec.appendChild(probGrid);
  probSec.appendChild(activeTrack);
  root.appendChild(probSec);

  // Weighted attribute bars section
  const attrSec = makeEl(doc, 'section', 'parity-csm-section parity-csm-attributes');
  setData(attrSec, 'section', 'attributes');
  const attrHeading = makeEl(doc, 'h3', 'parity-csm-heading', 'Weighted Resource Attributes');
  const attrGrid = makeEl(doc, 'div', 'parity-csm-attr-grid');
  setData(attrGrid, 'role', 'attribute-grid');
  const attrRefs = new Map();

  for (let i = 0; i < ATTR_ORDER.length; i += 1) {
    const code = ATTR_ORDER[i];
    const row = makeEl(doc, 'div', 'parity-csm-attr-row');
    setData(row, 'role', 'attribute-row');
    setData(row, 'attr', code);
    const codeEl = makeEl(doc, 'span', 'parity-csm-attr-code', code);
    const track = makeEl(doc, 'div', 'parity-csm-bar-track');
    const fill = makeEl(doc, 'div', 'parity-csm-bar-fill');
    setData(fill, 'role', 'attribute-bar-fill');
    setData(fill, 'attr', code);
    track.appendChild(fill);
    const valEl = makeEl(doc, 'span', 'parity-csm-attr-value', '0 (w:0%)');
    setData(valEl, 'role', 'attribute-value');
    setData(valEl, 'attr', code);
    row.appendChild(codeEl);
    row.appendChild(track);
    row.appendChild(valEl);
    attrGrid.appendChild(row);
    attrRefs.set(code, { fill, valEl });
  }
  attrSec.appendChild(attrHeading);
  attrSec.appendChild(attrGrid);
  root.appendChild(attrSec);

  // Active mods section
  const modsSec = makeEl(doc, 'section', 'parity-csm-section parity-csm-mods');
  setData(modsSec, 'section', 'mods');
  const modsHeading = makeEl(doc, 'h3', 'parity-csm-heading', 'Active Mods');
  const modsList = makeEl(doc, 'div', 'parity-csm-mod-list');
  setData(modsList, 'role', 'mod-list');
  modsSec.appendChild(modsHeading);
  modsSec.appendChild(modsList);
  root.appendChild(modsSec);

  // CM_* telemetry section
  const cmSec = makeEl(doc, 'section', 'parity-csm-section parity-csm-telemetry');
  setData(cmSec, 'section', 'telemetry');
  const cmHeading = makeEl(doc, 'h3', 'parity-csm-heading', 'Protocol Telemetry');
  const cmLine = makeEl(doc, 'div', 'parity-csm-cm-counts', '');
  setData(cmLine, 'role', 'cm-counts');
  const resultLine = makeEl(doc, 'div', 'parity-csm-results', '');
  setData(resultLine, 'role', 'result-summary');
  cmSec.appendChild(cmHeading);
  cmSec.appendChild(cmLine);
  cmSec.appendChild(resultLine);
  root.appendChild(cmSec);

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;

    const stage = snapshot.stage ?? 'idle';
    stageBadge.textContent = `Stage: ${stage}`;
    recipeBadge.textContent = `Recipe: ${snapshot.activeRecipeId ?? 'none'}`;
    readyBadge.textContent = `Ready: ${snapshot.nextStageReady ? 'yes' : 'no'}`;

    for (const [stageName, btn] of stageButtons.entries()) {
      const isActive = stageName === stage;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      setData(btn, 'active', isActive ? 'true' : 'false');
    }

    const probs = safeObj(snapshot.probabilities);
    qualityReadout.textContent = `Quality: ${formatNum(probs.weightedQuality, 1)} / 1000`;
    assemblyReadout.textContent = `Assembly: ${formatPct(probs.assembly)}`;
    experimentReadout.textContent = `Experiment: ${formatPct(probs.experiment)}`;
    criticalReadout.textContent = `Critical: ${formatPct(probs.critical)}`;
    failureReadout.textContent = `Failure: ${formatPct(probs.failure)}`;
    complexityReadout.textContent = `Complexity: ${snapshot.complexity ?? 0}`;
    if (activeFill.style) {
      const activeRaw = Number.isFinite(probs.active) ? probs.active : 0;
      const activePct = Math.max(0, Math.min(100, activeRaw * 100));
      activeFill.style.width = `${safeFixed(activePct, 1)}%`;
    }

    const attrs = safeObjList(snapshot.attributes);
    for (let i = 0; i < attrs.length; i += 1) {
      const item = attrs[i];
      const ref = attrRefs.get(item.code);
      if (!ref) continue;
      if (ref.fill.style) {
        const normRaw = Number.isFinite(item.normalized) ? item.normalized : 0;
        const pct = Math.max(0, Math.min(100, normRaw * 100));
        ref.fill.style.width = `${safeFixed(pct, 1)}%`;
      }
      const weightRaw = Number.isFinite(item.weight) ? item.weight : 0;
      ref.valEl.textContent = `${formatNum(item.value, 0)} (w:${safeFixed(weightRaw * 100, 0)}%)`;
    }

    clearNode(modsList);
    const modItems = safeObjList(snapshot.mods);
    if (modItems.length === 0) {
      modsList.appendChild(makeEl(doc, 'div', 'parity-csm-empty', 'No active mods'));
    } else {
      for (let i = 0; i < modItems.length; i += 1) {
        const m = modItems[i];
        const row = makeEl(doc, 'div', 'parity-csm-mod-row');
        setData(row, 'role', 'mod-row');
        const crcTag = m.crc !== null && m.crc !== undefined ? ` [crc:${m.crc}]` : '';
        row.textContent = `${m.key ?? ''}: ${formatNum(m.value, 2)} (${m.source ?? ''})${crcTag}`;
        modsList.appendChild(row);
      }
    }

    const stats = safeObj(snapshot.stats);
    const counts = safeObj(stats.cmCounts);
    const parts = [];
    for (let i = 0; i < CM_CODES.length; i += 1) {
      const code = CM_CODES[i];
      parts.push(`CM_${code}:${counts[code] ?? 0}`);
    }
    cmLine.textContent = parts.join(' | ');

    const lastExp = safeObj(snapshot.lastExperimentResult);
    const expLabel = lastExp.label ?? 'none';
    const lastStage = snapshot.lastStageResult && typeof snapshot.lastStageResult === 'object' && !Array.isArray(snapshot.lastStageResult)
      ? snapshot.lastStageResult
      : null;
    const stageRes = lastStage ? `${lastStage.response ?? ''}` : 'none';
    const commodityVersions = safeObj(snapshot.commodityVersions);
    const resVer = commodityVersions.resourceTypes || '-';
    resultLine.textContent = `Last Exp: ${expLabel} | Last Stage Res: ${stageRes} | ResVer: ${resVer}`;
  }

  let unsubscribe = null;
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }
  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }
  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    for (let i = 0; i < listeners.length; i += 1) {
      const { el, event, handler } = listeners[i];
      if (typeof el.removeEventListener === 'function') {
        el.removeEventListener(event, handler);
      }
    }
    listeners.length = 0;
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
