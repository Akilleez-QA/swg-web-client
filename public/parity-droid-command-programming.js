// Pure-DOM Droid Command Programming panel (closes 1078 CM_droidCommandProgramming).
// Zero unsafe markup sinks, zero dynamic code execution, zero Node built-ins,
// zero Node byte-buffer globals, zero browser globals required at module import time.

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (el.dataset) el.dataset[key] = value;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, value);
}

function formatMemory(used, max) {
  const u = typeof used === 'number' && Number.isFinite(used) ? used : 0;
  const m = typeof max === 'number' && Number.isFinite(max) ? max : 0;
  return `${u} / ${m} B`;
}

export function mountDroidCommandProgrammingPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountDroidCommandProgrammingPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountDroidCommandProgrammingPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountDroidCommandProgrammingPanel requires a runtime instance');
  }

  const persistentListeners = [];
  let dynamicListeners = [];
  let destroyed = false;
  let lastSnapshot = null;
  let lastSelectedSlot = null;
  let unsubscribe = null;

  function listen(target, event, handler, bucket = persistentListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    bucket.push({ target, event, handler });
  }

  function clearDynamicListeners() {
    for (let i = 0; i < dynamicListeners.length; i += 1) {
      const entry = dynamicListeners[i];
      if (typeof entry.target?.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    dynamicListeners = [];
  }

  function setStatus(message, ok = true) {
    statusEl.textContent = typeof message === 'string' ? message : '';
    setDataAttr(statusEl, 'ok', 'data-ok', ok ? 'true' : 'false');
  }

  const el = doc.createElement('div');
  el.className = 'parity-droid-command-programming-panel';
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'droid-command-programming');

  // Header
  const header = doc.createElement('div');
  header.className = 'parity-dcp-header';

  const title = doc.createElement('h2');
  title.className = 'parity-dcp-title';
  title.textContent = 'Droid Command Programming';

  const deviceBadge = doc.createElement('span');
  deviceBadge.className = 'parity-dcp-device';
  setDataAttr(deviceBadge, 'role', 'data-role', 'device-badge');
  deviceBadge.textContent = 'Device: None';

  const memoryBadge = doc.createElement('span');
  memoryBadge.className = 'parity-dcp-memory';
  setDataAttr(memoryBadge, 'role', 'data-role', 'memory-meter');
  memoryBadge.textContent = '0 / 1024 B';

  header.appendChild(title);
  header.appendChild(deviceBadge);
  header.appendChild(memoryBadge);
  el.appendChild(header);

  // Status feedback
  const statusEl = doc.createElement('div');
  statusEl.className = 'parity-dcp-status';
  setDataAttr(statusEl, 'role', 'data-role', 'status-message');
  setDataAttr(statusEl, 'ok', 'data-ok', 'true');
  statusEl.textContent = '';
  el.appendChild(statusEl);

  // Slot list
  const slotList = doc.createElement('div');
  slotList.className = 'parity-dcp-slot-list';
  setDataAttr(slotList, 'role', 'data-role', 'slot-list');
  el.appendChild(slotList);

  // Phrase editor
  const editor = doc.createElement('div');
  editor.className = 'parity-dcp-editor';
  setDataAttr(editor, 'role', 'data-role', 'editor');

  const slotLabel = doc.createElement('span');
  slotLabel.className = 'parity-dcp-slot-label';
  setDataAttr(slotLabel, 'role', 'data-role', 'selected-slot-label');
  slotLabel.textContent = 'Slot #1';

  const phraseInput = doc.createElement('input');
  phraseInput.type = 'text';
  phraseInput.className = 'parity-dcp-phrase-input';
  phraseInput.placeholder = 'Enter command phrase (e.g. /follow)';
  setDataAttr(phraseInput, 'role', 'data-role', 'phrase-input');

  const buttonRow = doc.createElement('div');
  buttonRow.className = 'parity-dcp-actions';

  const saveBtn = doc.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'parity-dcp-save-btn';
  setDataAttr(saveBtn, 'role', 'data-role', 'save-slot-btn');
  saveBtn.textContent = 'Save Phrase';

  const clearBtn = doc.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'parity-dcp-clear-btn';
  setDataAttr(clearBtn, 'role', 'data-role', 'clear-slot-btn');
  clearBtn.textContent = 'Clear';

  const commitBtn = doc.createElement('button');
  commitBtn.type = 'button';
  commitBtn.className = 'parity-dcp-commit-btn';
  setDataAttr(commitBtn, 'role', 'data-role', 'commit-btn');
  commitBtn.textContent = 'Commit';

  listen(saveBtn, 'click', () => {
    if (destroyed || typeof runtime.assignPhrase !== 'function') return;
    const idx = lastSnapshot?.selectedSlot ?? 0;
    const res = runtime.assignPhrase(idx, phraseInput.value);
    if (res?.ok) {
      setStatus(`Saved slot #${idx + 1}: ${res.phrase}`, true);
    } else {
      setStatus(res?.error || 'Failed to save phrase.', false);
    }
  });

  listen(clearBtn, 'click', () => {
    if (destroyed || typeof runtime.clearSlot !== 'function') return;
    const idx = lastSnapshot?.selectedSlot ?? 0;
    const res = runtime.clearSlot(idx);
    if (res?.ok) {
      phraseInput.value = '';
      setStatus(`Cleared slot #${idx + 1}`, true);
    } else {
      setStatus(res?.error || 'Failed to clear slot.', false);
    }
  });

  listen(commitBtn, 'click', () => {
    if (destroyed || typeof runtime.buildProgrammingPacket !== 'function') return;
    const targetDevice = options.droidId ?? lastSnapshot?.droidControlDevice ?? undefined;
    try {
      const packet = runtime.buildProgrammingPacket(targetDevice);
      const len = packet instanceof Uint8Array ? packet.byteLength : 0;
      setStatus(`Committed CM_droidCommandProgramming (1078): ${len} bytes`, true);
      if (typeof options.onCommit === 'function') {
        options.onCommit(packet, lastSnapshot);
      }
    } catch (err) {
      setStatus(err?.message || 'Unable to commit droid command program.', false);
    }
  });

  buttonRow.appendChild(saveBtn);
  buttonRow.appendChild(clearBtn);
  buttonRow.appendChild(commitBtn);

  editor.appendChild(slotLabel);
  editor.appendChild(phraseInput);
  editor.appendChild(buttonRow);
  el.appendChild(editor);

  function renderSlots(slots, selectedSlot) {
    clearDynamicListeners();
    clearChildren(slotList);

    const list = Array.isArray(slots) ? slots : [];
    for (let i = 0; i < list.length; i += 1) {
      const slot = list[i];
      if (!slot || typeof slot !== 'object') continue;
      const idx = Number.isInteger(slot.index) ? slot.index : i;
      const isSelected = idx === selectedSlot;
      const occupied = Boolean(slot.occupied && typeof slot.phrase === 'string' && slot.phrase.length > 0);

      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = isSelected ? 'parity-dcp-slot is-selected' : 'parity-dcp-slot';
      setDataAttr(btn, 'role', 'data-role', 'slot-item');
      setDataAttr(btn, 'slotIndex', 'data-slot-index', String(idx));
      setDataAttr(btn, 'selected', 'data-selected', isSelected ? 'true' : 'false');
      setDataAttr(btn, 'occupied', 'data-occupied', occupied ? 'true' : 'false');
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      }

      const idxSpan = doc.createElement('span');
      idxSpan.className = 'parity-dcp-slot-index';
      idxSpan.textContent = `#${idx + 1}`;

      const phraseSpan = doc.createElement('span');
      phraseSpan.className = 'parity-dcp-slot-phrase';
      phraseSpan.textContent = occupied ? slot.phrase : '(empty)';

      btn.appendChild(idxSpan);
      btn.appendChild(phraseSpan);

      listen(btn, 'click', () => {
        if (destroyed || typeof runtime.selectSlot !== 'function') return;
        const res = runtime.selectSlot(idx);
        if (res && !res.ok) {
          setStatus(res.error || 'Failed to select slot.', false);
        }
      }, dynamicListeners);

      slotList.appendChild(btn);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const deviceText = snapshot.droidControlDevice ? String(snapshot.droidControlDevice) : 'None';
    deviceBadge.textContent = `Device: ${deviceText}`;
    memoryBadge.textContent = formatMemory(snapshot.usedMemoryBytes, snapshot.maxMemoryBytes);

    if (typeof snapshot.maxPhraseLength === 'number' && Number.isInteger(snapshot.maxPhraseLength)) {
      phraseInput.maxLength = snapshot.maxPhraseLength;
      if (typeof phraseInput.setAttribute === 'function') {
        phraseInput.setAttribute('maxlength', String(snapshot.maxPhraseLength));
      }
    }

    const selected = Number.isInteger(snapshot.selectedSlot) ? snapshot.selectedSlot : 0;
    slotLabel.textContent = `Slot #${selected + 1}`;

    renderSlots(snapshot.slots, selected);

    const activeSlot = Array.isArray(snapshot.slots)
      ? snapshot.slots.find((s) => s && s.index === selected)
      : null;

    if (lastSelectedSlot !== selected || activeSlot) {
      phraseInput.value = activeSlot && activeSlot.occupied ? activeSlot.phrase : '';
      lastSelectedSlot = selected;
    }

    if (typeof snapshot.lastError === 'string' && snapshot.lastError.length > 0) {
      setStatus(snapshot.lastError, false);
    }
  }

  container.appendChild(el);

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snapshot) => {
      update(snapshot);
    });
  }

  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    for (let i = 0; i < persistentListeners.length; i += 1) {
      const entry = persistentListeners[i];
      if (typeof entry.target?.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    persistentListeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
