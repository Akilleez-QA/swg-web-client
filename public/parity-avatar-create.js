// Pure-DOM Avatar Creation & Deletion panel.
// Zero external dependencies, zero HTML string sinks, works in both browsers
// and minimal mock DOM environments.

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = value;
}

function makeSection(doc, name, title) {
  const section = makeEl(doc, 'section', `pac-section pac-${name}`);
  setData(section, 'section', name);
  section.appendChild(makeEl(doc, 'h3', 'pac-section-title', title));
  const body = makeEl(doc, 'div', 'pac-section-body');
  section.appendChild(body);
  return { section, body };
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountAvatarCreatePanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountAvatarCreatePanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountAvatarCreatePanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountAvatarCreatePanel requires an avatar-create runtime');
  }

  const listeners = [];
  const trackListener = (node, type, fn, scope = 'static') => {
    node.addEventListener(type, fn);
    listeners.push({ node, type, fn, scope });
  };
  const clearScopedListeners = (scope) => {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      if (listeners[i].scope === scope) {
        listeners[i].node.removeEventListener(listeners[i].type, listeners[i].fn);
        listeners.splice(i, 1);
      }
    }
  };

  const el = makeEl(doc, 'div', 'parity-avatar-create-panel');
  setData(el, 'parityFeature', 'avatar-create');

  // Header
  const header = makeEl(doc, 'header', 'pac-header');
  header.appendChild(makeEl(doc, 'h2', 'pac-title', options.title ?? 'Avatar Creation'));
  const statusEl = makeEl(doc, 'span', 'pac-status', 'idle');
  setData(statusEl, 'role', 'status');
  header.appendChild(statusEl);
  el.appendChild(header);

  const feedbackEl = makeEl(doc, 'div', 'pac-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  el.appendChild(feedbackEl);

  // Sections
  const speciesSec = makeSection(doc, 'species', 'Species');
  const profSec = makeSection(doc, 'profession', 'Starter Profession');
  const customSec = makeSection(doc, 'customization', 'Customization');
  const nameSec = makeSection(doc, 'name', 'Character Name');
  const rosterSec = makeSection(doc, 'roster', 'Existing Characters');

  // Species selector
  const speciesSelect = makeEl(doc, 'select', 'pac-species-select');
  setData(speciesSelect, 'role', 'species-select');
  const speciesMeta = makeEl(doc, 'p', 'pac-meta', '');
  speciesSec.body.appendChild(speciesSelect);
  speciesSec.body.appendChild(speciesMeta);

  // Profession selector
  const profSelect = makeEl(doc, 'select', 'pac-profession-select');
  setData(profSelect, 'role', 'profession-select');
  const profMeta = makeEl(doc, 'p', 'pac-meta', '');
  profSec.body.appendChild(profSelect);
  profSec.body.appendChild(profMeta);

  // Scale slider + appearance var sliders container
  const scaleRow = makeEl(doc, 'label', 'pac-slider-row');
  scaleRow.appendChild(makeEl(doc, 'span', 'pac-slider-label', 'Scale'));
  const scaleInput = makeEl(doc, 'input', 'pac-scale-slider');
  scaleInput.type = 'range';
  scaleInput.step = '0.01';
  setData(scaleInput, 'role', 'scale-input');
  const scaleValue = makeEl(doc, 'span', 'pac-slider-value', '1');
  scaleRow.appendChild(scaleInput);
  scaleRow.appendChild(scaleValue);
  customSec.body.appendChild(scaleRow);

  const appearanceHost = makeEl(doc, 'div', 'pac-appearance-vars');
  setData(appearanceHost, 'role', 'appearance-vars');
  customSec.body.appendChild(appearanceHost);

  // Name input + validator + Create button
  const nameInput = makeEl(doc, 'input', 'pac-name-input');
  nameInput.type = 'text';
  nameInput.placeholder = 'Enter character name';
  setData(nameInput, 'role', 'name-input');
  const nameValidationEl = makeEl(doc, 'div', 'pac-validation', '');
  setData(nameValidationEl, 'role', 'name-validation');
  const createBtn = makeEl(doc, 'button', 'pac-create-btn', 'Create Character');
  createBtn.type = 'button';
  setData(createBtn, 'role', 'create-btn');
  nameSec.body.appendChild(nameInput);
  nameSec.body.appendChild(nameValidationEl);
  nameSec.body.appendChild(createBtn);

  // DeleteAvatarConfirmation dialog
  const deleteDialog = makeEl(doc, 'div', 'pac-delete-dialog');
  setData(deleteDialog, 'role', 'delete-dialog');
  if (typeof deleteDialog.setAttribute === 'function') {
    deleteDialog.setAttribute('role', 'dialog');
    deleteDialog.setAttribute('aria-label', 'DeleteAvatarConfirmation');
  }
  deleteDialog.hidden = true;
  const deleteTitle = makeEl(doc, 'h4', 'pac-dialog-title', 'DeleteAvatarConfirmation');
  const deletePrompt = makeEl(doc, 'p', 'pac-dialog-prompt', '');
  const deleteActions = makeEl(doc, 'div', 'pac-dialog-actions');
  const confirmDeleteBtn = makeEl(doc, 'button', 'pac-confirm-delete-btn', 'Confirm Delete');
  confirmDeleteBtn.type = 'button';
  setData(confirmDeleteBtn, 'role', 'confirm-delete-btn');
  const cancelDeleteBtn = makeEl(doc, 'button', 'pac-cancel-delete-btn', 'Cancel');
  cancelDeleteBtn.type = 'button';
  setData(cancelDeleteBtn, 'role', 'cancel-delete-btn');
  deleteActions.appendChild(confirmDeleteBtn);
  deleteActions.appendChild(cancelDeleteBtn);
  deleteDialog.appendChild(deleteTitle);
  deleteDialog.appendChild(deletePrompt);
  deleteDialog.appendChild(deleteActions);

  for (const s of [speciesSec, profSec, customSec, nameSec, rosterSec]) {
    el.appendChild(s.section);
  }
  el.appendChild(deleteDialog);

  let destroyed = false;
  let dialogTarget = null; // { characterId, name }
  let renderedSpeciesListKey = '';
  let renderedProfListKey = '';
  let renderedAppearanceSpecies = '';

  function openDeleteDialog(character) {
    dialogTarget = {
      characterId: String(character.networkId),
      name: character.name || String(character.networkId),
    };
    deletePrompt.textContent = `Permanently delete character "${dialogTarget.name}" (ID ${dialogTarget.characterId})?`;
    deleteDialog.hidden = false;
  }

  function closeDeleteDialog() {
    dialogTarget = null;
    deletePrompt.textContent = '';
    deleteDialog.hidden = true;
  }

  // Static listeners
  trackListener(speciesSelect, 'change', () => {
    if (destroyed) return;
    if (typeof runtime.selectSpecies === 'function') {
      const res = runtime.selectSpecies(speciesSelect.value);
      feedbackEl.textContent = res?.ok ? `Selected species: ${res.speciesLabel}` : (res?.error ?? 'Invalid species.');
    }
  });

  trackListener(profSelect, 'change', () => {
    if (destroyed) return;
    if (typeof runtime.selectProfession === 'function') {
      const res = runtime.selectProfession(profSelect.value);
      feedbackEl.textContent = res?.ok ? `Selected profession: ${res.label}` : (res?.error ?? 'Invalid profession.');
    }
  });

  trackListener(scaleInput, 'input', () => {
    if (destroyed) return;
    const val = Number(scaleInput.value);
    if (typeof runtime.setScale === 'function') {
      const res = runtime.setScale(val);
      if (!res?.ok) feedbackEl.textContent = res?.error ?? 'Invalid scale.';
    }
  });

  trackListener(nameInput, 'input', () => {
    if (destroyed) return;
    if (typeof runtime.setName === 'function') {
      runtime.setName(nameInput.value ?? '');
    }
  });

  trackListener(createBtn, 'click', () => {
    if (destroyed) return;
    if (typeof runtime.buildCreatePacket !== 'function') return;
    try {
      const packet = runtime.buildCreatePacket();
      feedbackEl.textContent = `Create packet ready (${packet.byteLength} bytes).`;
      if (typeof options.onCreatePacket === 'function') {
        options.onCreatePacket(packet);
      }
    } catch (err) {
      feedbackEl.textContent = err?.message ?? 'Character data is invalid.';
    }
  });

  trackListener(confirmDeleteBtn, 'click', () => {
    if (destroyed || !dialogTarget) return;
    const targetId = dialogTarget.characterId;
    closeDeleteDialog();
    if (typeof runtime.confirmDelete === 'function') {
      const res = runtime.confirmDelete(targetId);
      if (res?.ok) {
        feedbackEl.textContent = `Delete confirmed for ${targetId} (${res.packet.byteLength} bytes).`;
        if (typeof options.onDeletePacket === 'function') {
          options.onDeletePacket(res.packet);
        }
      } else {
        feedbackEl.textContent = res?.error ?? 'Failed to confirm delete.';
      }
    }
  });

  trackListener(cancelDeleteBtn, 'click', () => {
    if (destroyed) return;
    closeDeleteDialog();
    if (typeof runtime.cancelDelete === 'function') {
      runtime.cancelDelete();
    }
    feedbackEl.textContent = 'Character deletion cancelled.';
  });

  function renderSpeciesOptions(snapshot) {
    const list = safeObjList(snapshot.speciesList);
    const key = list.map((s) => s.id ?? '').join(',');
    if (key !== renderedSpeciesListKey) {
      renderedSpeciesListKey = key;
      clearNode(speciesSelect);
      for (const sp of list) {
        const opt = makeEl(doc, 'option', 'pac-option', sp.label ?? '');
        opt.value = sp.id ?? '';
        speciesSelect.appendChild(opt);
      }
    }
    if (snapshot.species) speciesSelect.value = snapshot.species;
    const surnameNote = snapshot.allowsSurname === false ? 'No surname allowed.' : 'Surname allowed.';
    speciesMeta.textContent = `Template: ${snapshot.templateName ?? '—'} | Scale: ${snapshot.scaleMin ?? 0.8}–${snapshot.scaleMax ?? 1.2} | ${surnameNote}`;
  }

  function renderProfessionOptions(snapshot) {
    const list = safeObjList(snapshot.professionList);
    const key = list.map((p) => p.id ?? '').join(',');
    if (key !== renderedProfListKey) {
      renderedProfListKey = key;
      clearNode(profSelect);
      for (const prof of list) {
        const opt = makeEl(doc, 'option', 'pac-option', prof.label ?? '');
        opt.value = prof.id ?? '';
        profSelect.appendChild(opt);
      }
    }
    if (snapshot.profession) profSelect.value = snapshot.profession;
    const active = list.find((p) => p.id === snapshot.profession);
    profMeta.textContent = active
      ? `${active.description ?? ''} (Start: ${active.startingLocation ?? ''})`
      : `Skill: ${snapshot.skillTemplate ?? '—'}`;
  }

  function renderCustomization(snapshot) {
    scaleInput.min = String(snapshot.scaleMin ?? 0.8);
    scaleInput.max = String(snapshot.scaleMax ?? 1.2);
    scaleInput.value = String(snapshot.scale ?? 1);
    scaleValue.textContent = Number.isFinite(snapshot.scale) ? String(snapshot.scale) : '1';

    const vars = safeObjList(snapshot.appearanceVars);
    const appearance = safeObj(snapshot.appearance);
    const speciesKey = `${snapshot.species ?? ''}:${vars.map((v) => v.key ?? '').join(',')}`;
    if (speciesKey !== renderedAppearanceSpecies) {
      renderedAppearanceSpecies = speciesKey;
      clearScopedListeners('appearance');
      clearNode(appearanceHost);
      for (const v of vars) {
        const row = makeEl(doc, 'label', 'pac-slider-row');
        row.appendChild(makeEl(doc, 'span', 'pac-slider-label', v.label));
        const slider = makeEl(doc, 'input', 'pac-appearance-slider');
        slider.type = 'range';
        slider.min = String(v.min);
        slider.max = String(v.max);
        slider.step = String(v.step ?? 1);
        setData(slider, 'varKey', v.key);
        const valSpan = makeEl(doc, 'span', 'pac-slider-value', String(appearance[v.key] ?? v.defaultValue));
        setData(valSpan, 'varValue', v.key);
        trackListener(
          slider,
          'input',
          () => {
            if (destroyed) return;
            const num = Number(slider.value);
            if (typeof runtime.setAppearanceVar === 'function') {
              const res = runtime.setAppearanceVar(v.key, num);
              if (!res?.ok) feedbackEl.textContent = res?.error ?? 'Invalid appearance value.';
            }
          },
          'appearance',
        );
        row.appendChild(slider);
        row.appendChild(valSpan);
        appearanceHost.appendChild(row);
      }
    } else {
      for (const row of appearanceHost.children ?? []) {
        for (const child of row.children ?? []) {
          if (child.dataset?.varKey) {
            const k = child.dataset.varKey;
            if (Object.hasOwn(appearance, k)) {
              child.value = String(appearance[k]);
            }
          } else if (child.dataset?.varValue) {
            const k = child.dataset.varValue;
            if (Object.hasOwn(appearance, k)) {
              child.textContent = String(appearance[k]);
            }
          }
        }
      }
    }
  }

  function renderNameAndValidation(snapshot) {
    if (nameInput.value !== (snapshot.name ?? '')) {
      nameInput.value = snapshot.name ?? '';
    }
    const validation = safeObj(snapshot.validation);
    const ok = Boolean(validation.ok);
    createBtn.disabled = !ok;
    if (ok) {
      const lastCheck = safeObj(snapshot.lastNameCheck);
      nameValidationEl.textContent = lastCheck.ok === false
        ? `Server rejected name: ${lastCheck.errorMessage?.text || 'unavailable'}`
        : 'Name and configuration valid.';
      nameValidationEl.className = 'pac-validation pac-valid';
    } else {
      const errors = safeObjList(validation.errors);
      const msg = Array.isArray(validation.errors)
        ? errors.map((e) => e.message ?? '').join(' ')
        : 'Invalid character settings.';
      nameValidationEl.textContent = msg;
      nameValidationEl.className = 'pac-validation pac-invalid';
    }
  }

  function renderRoster(snapshot) {
    clearScopedListeners('roster');
    clearNode(rosterSec.body);
    const roster = safeObjList(snapshot.roster);
    if (roster.length === 0) {
      rosterSec.body.appendChild(makeEl(doc, 'p', 'pac-empty', 'No existing characters.'));
      return;
    }
    const list = makeEl(doc, 'ul', 'pac-roster-list');
    for (const entry of roster) {
      const li = makeEl(doc, 'li', 'pac-roster-item');
      li.appendChild(
        makeEl(
          doc,
          'span',
          'pac-roster-label',
          `${entry.name || 'Unnamed'} (${entry.species ?? 'Unknown'}) — ID ${entry.networkId ?? ''}`,
        ),
      );
      const delBtn = makeEl(doc, 'button', 'pac-delete-btn', 'Delete');
      delBtn.type = 'button';
      setData(delBtn, 'characterId', String(entry.networkId ?? ''));
      trackListener(
        delBtn,
        'click',
        () => {
          if (destroyed) return;
          openDeleteDialog(entry);
        },
        'roster',
      );
      li.appendChild(delBtn);
      list.appendChild(li);
    }
    rosterSec.body.appendChild(list);
  }

  function renderStatus(snapshot) {
    const parts = [`create:${snapshot.createStatus ?? 'idle'}`, `delete:${snapshot.deleteStatus ?? 'idle'}`];
    statusEl.textContent = parts.join(' | ');
    const lastError = snapshot.lastError && typeof snapshot.lastError === 'object' && !Array.isArray(snapshot.lastError)
      ? snapshot.lastError
      : null;
    const lastCreateResult = snapshot.lastCreateResult && typeof snapshot.lastCreateResult === 'object' && !Array.isArray(snapshot.lastCreateResult)
      ? snapshot.lastCreateResult
      : null;
    const lastDeleteResult = snapshot.lastDeleteResult && typeof snapshot.lastDeleteResult === 'object' && !Array.isArray(snapshot.lastDeleteResult)
      ? snapshot.lastDeleteResult
      : null;
    if (lastError) {
      feedbackEl.textContent = `${lastError.errorName ?? ''}: ${lastError.description ?? ''}`;
    } else if (lastCreateResult) {
      feedbackEl.textContent = lastCreateResult.ok
        ? `Created character ID ${lastCreateResult.networkId ?? ''}.`
        : `Create failed: ${lastCreateResult.errorMessage?.text || 'rejected'}.`;
    } else if (lastDeleteResult) {
      feedbackEl.textContent = lastDeleteResult.ok
        ? `Character deleted (${lastDeleteResult.resultName ?? ''}).`
        : `Delete failed (${lastDeleteResult.resultName ?? ''}).`;
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
    renderSpeciesOptions(snapshot);
    renderProfessionOptions(snapshot);
    renderCustomization(snapshot);
    renderNameAndValidation(snapshot);
    renderRoster(snapshot);
    renderStatus(snapshot);
  }

  container.appendChild(el);
  update(runtime.getSnapshot());

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    closeDeleteDialog();
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    for (const entry of listeners) {
      entry.node.removeEventListener(entry.type, entry.fn);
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
