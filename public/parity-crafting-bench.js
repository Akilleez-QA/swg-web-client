// Pure-DOM Live Crafting Workbench UI panel.
// Zero HTML-string injection, zero dynamic code execution, zero external deps.

const ATTR_ORDER = Object.freeze([
  'OQ',
  'CD',
  'CR',
  'DR',
  'ER',
  'FL',
  'HR',
  'MA',
  'PE',
  'SR',
  'UT',
]);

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

function makeSection(doc, name, headingText) {
  const section = makeEl(doc, 'section', `parity-bench-section parity-bench-${name}`);
  setData(section, 'section', name);
  const heading = makeEl(doc, 'h3', 'parity-bench-heading', headingText);
  const body = makeEl(doc, 'div', 'parity-bench-body');
  section.appendChild(heading);
  section.appendChild(body);
  return { section, body };
}

function formatScore(value) {
  if (value === null || value === undefined || typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toFixed(1);
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountCraftingBenchPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);

  const root = makeEl(doc, 'div', 'parity-crafting-bench-panel');
  setData(root, 'parityFeature', 'crafting-bench');

  const stageHeader = makeEl(doc, 'div', 'parity-bench-stage', 'Stage: idle');
  setData(stageHeader, 'role', 'stage-header');
  root.appendChild(stageHeader);

  // 1. Schematic list
  const schemSec = makeSection(doc, 'schematics', 'Draft Schematics');
  const schemList = makeEl(doc, 'div', 'parity-bench-schematic-list');
  setData(schemList, 'role', 'schematic-list');
  schemSec.body.appendChild(schemList);

  // 2. Ingredient slot fill/empty controls
  const slotsSec = makeSection(doc, 'slots', 'Ingredient Slots');
  const slotsList = makeEl(doc, 'div', 'parity-bench-slot-list');
  setData(slotsList, 'role', 'slot-list');
  slotsSec.body.appendChild(slotsList);

  // 3. 11-attribute weighted preview bar
  const previewSec = makeSection(doc, 'preview', 'Weighted Quality Preview');
  const overallRow = makeEl(doc, 'div', 'parity-bench-overall-row');
  const overallLabel = makeEl(doc, 'span', 'parity-bench-overall-label', 'Overall Score: 0.0 / 1000');
  setData(overallLabel, 'role', 'overall-score');
  const overallTrack = makeEl(doc, 'div', 'parity-bench-bar-track');
  const overallFill = makeEl(doc, 'div', 'parity-bench-bar-fill');
  setData(overallFill, 'role', 'overall-bar-fill');
  overallTrack.appendChild(overallFill);
  overallRow.appendChild(overallLabel);
  overallRow.appendChild(overallTrack);

  const attrGrid = makeEl(doc, 'div', 'parity-bench-attr-grid');
  setData(attrGrid, 'role', 'attribute-preview-grid');
  const attrBars = new Map();
  for (const attr of ATTR_ORDER) {
    const row = makeEl(doc, 'div', 'parity-bench-attr-row');
    setData(row, 'role', 'attribute-bar');
    setData(row, 'attr', attr);
    const codeEl = makeEl(doc, 'span', 'parity-bench-attr-code', attr);
    const track = makeEl(doc, 'div', 'parity-bench-bar-track');
    const fill = makeEl(doc, 'div', 'parity-bench-bar-fill');
    setData(fill, 'role', 'attribute-bar-fill');
    setData(fill, 'attr', attr);
    track.appendChild(fill);
    const valueEl = makeEl(doc, 'span', 'parity-bench-attr-value', '— (w:0)');
    setData(valueEl, 'role', 'attribute-value');
    setData(valueEl, 'attr', attr);
    row.appendChild(codeEl);
    row.appendChild(track);
    row.appendChild(valueEl);
    attrGrid.appendChild(row);
    attrBars.set(attr, { row, fill, valueEl });
  }
  previewSec.body.appendChild(overallRow);
  previewSec.body.appendChild(attrGrid);

  // 4. Experimentation point allocators
  const expSec = makeSection(doc, 'experimentation', 'Experimentation');
  const expSummary = makeEl(doc, 'div', 'parity-bench-exp-summary', 'Points: 0/0 (Risk 0%)');
  setData(expSummary, 'role', 'experiment-summary');
  const expList = makeEl(doc, 'div', 'parity-bench-exp-list');
  setData(expList, 'role', 'experiment-list');
  expSec.body.appendChild(expSummary);
  expSec.body.appendChild(expList);

  // 5. Crafting result summary
  const resultSec = makeSection(doc, 'result', 'Crafting Result');
  const resultSummary = makeEl(doc, 'div', 'parity-bench-result-summary', 'No crafting result yet');
  setData(resultSummary, 'role', 'result-summary');
  resultSec.body.appendChild(resultSummary);

  root.appendChild(schemSec.section);
  root.appendChild(slotsSec.section);
  root.appendChild(previewSec.section);
  root.appendChild(expSec.section);
  root.appendChild(resultSec.section);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  let dynamicCleanups = [];
  let destroyed = false;

  function clearDynamicListeners() {
    for (const cleanup of dynamicCleanups) cleanup();
    dynamicCleanups = [];
  }

  function bindClick(el, handler) {
    if (typeof el.addEventListener !== 'function') return;
    el.addEventListener('click', handler);
    if (typeof el.removeEventListener === 'function') {
      dynamicCleanups.push(() => el.removeEventListener('click', handler));
    }
  }

  function renderSchematics(snap) {
    clearNode(schemList);
    const list = safeObjList(snap?.schematics);
    if (list.length === 0) {
      schemList.appendChild(makeEl(doc, 'div', 'parity-bench-empty', 'No schematics'));
      return;
    }
    for (const schem of list) {
      const btn = makeEl(
        doc,
        'button',
        'parity-bench-schematic-btn',
        `${schem.name ?? ''} (${schem.slotCount ?? 0} slots)`,
      );
      if (typeof btn.setAttribute === 'function') btn.setAttribute('type', 'button');
      setData(btn, 'role', 'schematic-button');
      setData(btn, 'schematicId', schem.id ?? '');
      if (snap.selectedSchematicId === schem.id) {
        setData(btn, 'selected', 'true');
      }
      bindClick(btn, () => {
        if (runtime && typeof runtime.selectSchematic === 'function') {
          runtime.selectSchematic(schem.id);
        }
      });
      schemList.appendChild(btn);
    }
  }

  function renderSlots(snap) {
    clearNode(slotsList);
    const slots = safeObjList(snap?.slots);
    if (slots.length === 0) {
      slotsList.appendChild(makeEl(doc, 'div', 'parity-bench-empty', 'No slots'));
      return;
    }
    for (const slot of slots) {
      const row = makeEl(doc, 'div', 'parity-bench-slot-row');
      setData(row, 'role', 'slot-row');
      setData(row, 'slotIdx', slot.slotIdx ?? 0);

      const statusText = slot.filled
        ? `${slot.resourceName || slot.resourceId || ''} (${slot.filledQuantity ?? 0}/${slot.maxQuantity ?? 0})`
        : `empty (0/${slot.maxQuantity ?? 0})`;
      const label = makeEl(
        doc,
        'span',
        'parity-bench-slot-label',
        `${slot.name ?? ''} [${slot.required ? 'req' : 'opt'}]: ${statusText}`,
      );

      const resInput = makeEl(doc, 'input', 'parity-bench-slot-resource-input');
      resInput.value = slot.resourceId ?? '';
      if (typeof resInput.setAttribute === 'function') {
        resInput.setAttribute('type', 'text');
        resInput.setAttribute('aria-label', `Resource ID for ${slot.name}`);
      }
      setData(resInput, 'role', 'slot-resource-input');
      setData(resInput, 'slotIdx', slot.slotIdx);

      const qtyInput = makeEl(doc, 'input', 'parity-bench-slot-qty-input');
      qtyInput.value = String(slot.filledQuantity > 0 ? slot.filledQuantity : slot.maxQuantity);
      if (typeof qtyInput.setAttribute === 'function') {
        qtyInput.setAttribute('type', 'number');
        qtyInput.setAttribute('min', '1');
        qtyInput.setAttribute('max', String(slot.maxQuantity));
        qtyInput.setAttribute('aria-label', `Quantity for ${slot.name}`);
      }
      setData(qtyInput, 'role', 'slot-qty-input');
      setData(qtyInput, 'slotIdx', slot.slotIdx);

      const fillBtn = makeEl(doc, 'button', 'parity-bench-slot-fill-btn', 'Fill');
      if (typeof fillBtn.setAttribute === 'function') fillBtn.setAttribute('type', 'button');
      setData(fillBtn, 'role', 'slot-fill-button');
      setData(fillBtn, 'slotIdx', slot.slotIdx);
      bindClick(fillBtn, () => {
        if (!runtime || typeof runtime.fillSlot !== 'function') return;
        const resourceId = String(resInput.value ?? '').trim();
        const parsedQty = Number.parseInt(String(qtyInput.value ?? ''), 10);
        const qty = Number.isInteger(parsedQty) && parsedQty > 0 ? parsedQty : slot.maxQuantity;
        runtime.fillSlot(slot.slotIdx, resourceId, qty);
      });

      const emptyBtn = makeEl(doc, 'button', 'parity-bench-slot-empty-btn', 'Empty');
      if (typeof emptyBtn.setAttribute === 'function') emptyBtn.setAttribute('type', 'button');
      setData(emptyBtn, 'role', 'slot-empty-button');
      setData(emptyBtn, 'slotIdx', slot.slotIdx);
      bindClick(emptyBtn, () => {
        if (runtime && typeof runtime.emptySlot === 'function') {
          runtime.emptySlot(slot.slotIdx);
        }
      });

      row.appendChild(label);
      row.appendChild(resInput);
      row.appendChild(qtyInput);
      row.appendChild(fillBtn);
      row.appendChild(emptyBtn);
      slotsList.appendChild(row);
    }
  }

  function renderPreview(snap) {
    const preview = safeObj(snap?.preview);
    const maxStat = Number.isFinite(preview.maxStat) && preview.maxStat > 0 ? preview.maxStat : 1000;
    const score = Number.isFinite(preview.overallScore) ? preview.overallScore : 0;
    const rawPct = Number.isFinite(preview.percent)
      ? preview.percent
      : (maxStat > 0 ? (score / maxStat) * 100 : 0);
    const pct = Math.max(0, Math.min(100, rawPct));

    overallLabel.textContent = `Overall Score: ${formatScore(score)} / ${maxStat} (${pct.toFixed(1)}%)`;
    setData(overallFill, 'percent', pct.toFixed(1));
    if (overallFill.style) {
      overallFill.style.width = `${pct.toFixed(1)}%`;
    }

    const attrs = safeObj(preview.attributes);
    const weights = safeObj(snap?.activeWeights ?? preview.weights);
    for (const attr of ATTR_ORDER) {
      const refs = attrBars.get(attr);
      const entry = safeObj(attrs[attr]);
      const val = entry.value ?? null;
      const weight = Number.isFinite(entry.weight)
        ? entry.weight
        : (Number.isFinite(weights[attr]) ? weights[attr] : 0);
      const barPct = Number.isFinite(entry.percent)
        ? Math.max(0, Math.min(100, entry.percent))
        : 0;
      refs.valueEl.textContent = `${formatScore(val)} (w:${weight})`;
      setData(refs.fill, 'percent', barPct.toFixed(1));
      if (refs.fill.style) {
        refs.fill.style.width = `${barPct.toFixed(1)}%`;
      }
    }
  }

  function renderExperimentation(snap) {
    clearNode(expList);
    const exp = safeObj(snap?.experimentation);
    expSummary.textContent = `Points: ${exp.spent ?? 0}/${exp.budget ?? 0} (Remaining: ${exp.remaining ?? 0}, Risk: ${exp.riskPercent ?? 0}%)`;

    const props = safeObjList(exp.properties);
    if (props.length === 0) {
      expList.appendChild(makeEl(doc, 'div', 'parity-bench-empty', 'No experimentable properties'));
      return;
    }

    for (const prop of props) {
      const row = makeEl(doc, 'div', 'parity-bench-exp-row');
      setData(row, 'role', 'experiment-row');
      setData(row, 'propIdx', prop.propIdx ?? 0);

      const label = makeEl(doc, 'span', 'parity-bench-exp-label', `${prop.label ?? ''}: ${prop.points ?? 0}`);

      const decBtn = makeEl(doc, 'button', 'parity-bench-exp-dec', '-');
      if (typeof decBtn.setAttribute === 'function') decBtn.setAttribute('type', 'button');
      decBtn.disabled = (prop.points ?? 0) <= 0;
      setData(decBtn, 'role', 'experiment-dec');
      setData(decBtn, 'propIdx', prop.propIdx ?? 0);
      bindClick(decBtn, () => {
        if (runtime && typeof runtime.setExperimentation === 'function') {
          runtime.setExperimentation(prop.propIdx, Math.max(0, (prop.points ?? 0) - 1));
        }
      });

      const incBtn = makeEl(doc, 'button', 'parity-bench-exp-inc', '+');
      if (typeof incBtn.setAttribute === 'function') incBtn.setAttribute('type', 'button');
      incBtn.disabled = (exp.remaining ?? 0) <= 0;
      setData(incBtn, 'role', 'experiment-inc');
      setData(incBtn, 'propIdx', prop.propIdx ?? 0);
      bindClick(incBtn, () => {
        if (runtime && typeof runtime.setExperimentation === 'function') {
          runtime.setExperimentation(prop.propIdx, (prop.points ?? 0) + 1);
        }
      });

      row.appendChild(label);
      row.appendChild(decBtn);
      row.appendChild(incBtn);
      expList.appendChild(row);
    }
  }

  function renderResult(snap) {
    const res = snap?.result && typeof snap.result === 'object' && !Array.isArray(snap.result)
      ? snap.result
      : null;
    if (!res) {
      resultSummary.textContent = `Stage: ${snap?.stage ?? 'idle'} — No crafting result yet`;
      return;
    }
    if (res.type === 'CM_craftingResult') {
      resultSummary.textContent = `Result: response=${res.response} (req=${res.requestId}, seq=${res.sequenceId})`;
      return;
    }
    resultSummary.textContent = `Result: ${res.type ?? ''} (seq=${res.sequenceId ?? ''})`;
  }

  function update(snapshot) {
    if (destroyed) return;
    const snap = safeObj(snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {}));
    const schemPart = snap?.schematicName ? ` | ${snap.schematicName}` : '';
    stageHeader.textContent = `Stage: ${snap?.stage ?? 'idle'}${schemPart}`;

    clearDynamicListeners();
    renderSchematics(snap);
    renderSlots(snap);
    renderPreview(snap);
    renderExperimentation(snap);
    renderResult(snap);
  }

  let unsubscribe = null;
  if (opts.autoSubscribe !== false && runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return { el: root, update, destroy };
}
