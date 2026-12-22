// Pure-DOM Bio-Engineer Tissue Combiner & DNA Template Calculator UI panel.
// Strictly uses textContent and createElement: zero unsafe markup sinks,
// zero dynamic code execution, zero Node dependencies.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'slots', label: 'DNA Slots' }),
  Object.freeze({ id: 'stats', label: 'Projected Stats' }),
  Object.freeze({ id: 'templates', label: 'Saved Templates' }),
]);

const SLOT_DEFS = Object.freeze([
  Object.freeze({ key: 'physique', label: 'Physique', pair: 'Hardiness / Fortitude' }),
  Object.freeze({ key: 'prowess', label: 'Prowess', pair: 'Dexterity / Endurance' }),
  Object.freeze({ key: 'mental', label: 'Mental', pair: 'Intelligence / Cleave' }),
  Object.freeze({ key: 'psychological', label: 'Psychological', pair: 'Dependability / Courage' }),
  Object.freeze({ key: 'aggression', label: 'Aggression', pair: 'Fierceness / Power' }),
]);

const ATTRIBUTE_DEFS = Object.freeze([
  Object.freeze({ key: 'fortitude', label: 'Fortitude' }),
  Object.freeze({ key: 'cleave', label: 'Cleave' }),
  Object.freeze({ key: 'endurance', label: 'Endurance' }),
  Object.freeze({ key: 'intelligence', label: 'Intelligence' }),
  Object.freeze({ key: 'dexterity', label: 'Dexterity' }),
  Object.freeze({ key: 'courage', label: 'Courage' }),
  Object.freeze({ key: 'dependability', label: 'Dependability' }),
  Object.freeze({ key: 'power', label: 'Power' }),
  Object.freeze({ key: 'fierceness', label: 'Fierceness' }),
  Object.freeze({ key: 'hardiness', label: 'Hardiness' }),
]);

const RESIST_DEFS = Object.freeze([
  Object.freeze({ key: 'kinetic', label: 'Kinetic' }),
  Object.freeze({ key: 'energy', label: 'Energy' }),
  Object.freeze({ key: 'blast', label: 'Blast' }),
  Object.freeze({ key: 'heat', label: 'Heat' }),
  Object.freeze({ key: 'cold', label: 'Cold' }),
  Object.freeze({ key: 'electric', label: 'Electric' }),
  Object.freeze({ key: 'acid', label: 'Acid' }),
  Object.freeze({ key: 'stun', label: 'Stun' }),
]);

const SKILL_MOD_DEFS = Object.freeze([
  Object.freeze({ key: 'bioEngineerAssembly', label: 'Assembly' }),
  Object.freeze({ key: 'bioEngineerExperimentation', label: 'Experimentation' }),
  Object.freeze({ key: 'dnaHarvesting', label: 'DNA Harvesting' }),
  Object.freeze({ key: 'dnaTemplateEfficiency', label: 'Efficiency' }),
  Object.freeze({ key: 'creatureKnowledge', label: 'Creature Knowledge' }),
  Object.freeze({ key: 'tamingSkill', label: 'Taming Skill' }),
]);

const TAB_SET = new Set(TAB_DEFS.map((t) => t.id));

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function makeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function setData(el, key, value) {
  if (!el) return;
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function setAttr(el, name, value) {
  if (el && typeof el.setAttribute === 'function') {
    el.setAttribute(name, String(value));
  }
}

function removeAttr(el, name) {
  if (el && typeof el.removeAttribute === 'function') {
    el.removeAttribute(name);
  }
}

function setHidden(el, hidden) {
  const flag = Boolean(hidden);
  el.hidden = flag;
  if (flag) {
    setAttr(el, 'hidden', '');
    setAttr(el, 'aria-hidden', 'true');
  } else {
    removeAttr(el, 'hidden');
    removeAttr(el, 'aria-hidden');
  }
}

function clearChildren(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatSigned(val) {
  const num = Number(val) || 0;
  return num > 0 ? `+${num}` : String(num);
}

function formatResist(val) {
  return val < 0 ? 'Vulnerable' : `${val}%`;
}

export function mountBioEngineerTissuesPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountBioEngineerTissuesPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountBioEngineerTissuesPanel requires a runtime instance');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountBioEngineerTissuesPanel requires a valid DOM document');
  }

  let destroyed = false;
  let activeTab = TAB_SET.has(options.initialTab) ? options.initialTab : 'slots';
  let statusText = '';
  let lastSnapshot = null;
  let compareA = 'draft';
  let compareB = '';
  let unsubscribe = null;

  const staticCleanups = [];
  let dynamicCleanups = [];

  function bindListener(target, type, fn, store) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn);
    store.push(() => {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(type, fn);
      }
    });
  }

  function addStatic(target, type, fn) {
    bindListener(target, type, fn, staticCleanups);
  }

  function addDynamic(target, type, fn) {
    bindListener(target, type, fn, dynamicCleanups);
  }

  function clearDynamicListeners() {
    while (dynamicCleanups.length > 0) {
      const cleanup = dynamicCleanups.pop();
      cleanup();
    }
  }

  function setStatus(message) {
    statusText = String(message ?? '');
    statusEl.textContent = statusText;
  }

  // Root shell
  const el = makeEl(doc, 'section', 'parity-bet-panel');
  setData(el, 'parityFeature', 'bio-engineer-tissues');
  setAttr(el, 'aria-label', options.title ?? 'Bio-Engineer Tissue Combiner');

  // Header
  const header = makeEl(doc, 'header', 'parity-bet-header');
  const titleWrap = makeEl(doc, 'div', 'parity-bet-title-wrap');
  const titleEl = makeEl(doc, 'h2', 'parity-bet-title', options.title ?? 'Bio-Engineer Tissue Combiner');
  const summaryEl = makeEl(doc, 'div', 'parity-bet-summary', '');
  titleWrap.appendChild(titleEl);
  titleWrap.appendChild(summaryEl);

  const resetBtn = makeEl(doc, 'button', 'parity-bet-btn', 'Reset');
  resetBtn.type = 'button';
  setData(resetBtn, 'action', 'reset');
  header.appendChild(titleWrap);
  header.appendChild(resetBtn);
  el.appendChild(header);

  const statusEl = makeEl(doc, 'div', 'parity-bet-status', '');
  setAttr(statusEl, 'role', 'status');
  el.appendChild(statusEl);

  // Tab bar
  const tabList = makeEl(doc, 'div', 'parity-bet-tabs');
  setAttr(tabList, 'role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (const def of TAB_DEFS) {
    const btn = makeEl(doc, 'button', 'parity-bet-tab', def.label);
    btn.type = 'button';
    setAttr(btn, 'role', 'tab');
    setAttr(btn, 'aria-controls', `parity-bet-panel-${def.id}`);
    setData(btn, 'tab', def.id);
    addStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      syncTabs();
    });
    tabList.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabList);

  const body = makeEl(doc, 'div', 'parity-bet-body');
  for (const def of TAB_DEFS) {
    const panel = makeEl(doc, 'div', `parity-bet-tabpanel parity-bet-tabpanel-${def.id}`);
    panel.id = `parity-bet-panel-${def.id}`;
    setAttr(panel, 'role', 'tabpanel');
    setData(panel, 'panel', def.id);
    body.appendChild(panel);
    tabPanels.set(def.id, panel);
  }
  el.appendChild(body);

  function syncTabs() {
    for (const def of TAB_DEFS) {
      const active = def.id === activeTab;
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      setAttr(btn, 'aria-selected', active ? 'true' : 'false');
      setHidden(panel, !active);
    }
  }

  addStatic(resetBtn, 'click', () => {
    if (destroyed) return;
    runtime.reset();
    compareA = 'draft';
    compareB = '';
    setStatus('Tissue combiner reset.');
    render(runtime.getSnapshot());
  });

  function renderSlotsTab(snap) {
    const panel = tabPanels.get('slots');
    clearChildren(panel);

    const slotGrid = makeEl(doc, 'div', 'parity-bet-slot-grid');
    const presets = Array.isArray(snap.presets) ? snap.presets : [];

    for (const def of SLOT_DEFS) {
      const card = makeEl(doc, 'article', 'parity-bet-slot-card');
      setData(card, 'slot', def.key);

      const cardHead = makeEl(doc, 'div', 'parity-bet-slot-head');
      cardHead.appendChild(makeEl(doc, 'h3', 'parity-bet-slot-title', def.label));
      cardHead.appendChild(makeEl(doc, 'span', 'parity-bet-slot-pair', def.pair));
      card.appendChild(cardHead);

      const sample = snap.slots ? snap.slots[def.key] : null;
      if (sample) {
        card.appendChild(makeEl(doc, 'div', 'parity-bet-sample-name', sample.label));
        card.appendChild(makeEl(
          doc,
          'div',
          'parity-bet-sample-meta',
          `Species: ${sample.species} | Quality: ${sample.qualityLabel} (${sample.qualityScore}) | Armor: ${sample.armorRating}`,
        ));
        const specText = sample.specialAttacks && sample.specialAttacks.length > 0
          ? sample.specialAttacks.join(', ')
          : 'none';
        card.appendChild(makeEl(doc, 'div', 'parity-bet-sample-specials', `Specials: ${specText}`));
      } else {
        card.appendChild(makeEl(doc, 'div', 'parity-bet-empty', 'Empty slot'));
      }

      const controls = makeEl(doc, 'div', 'parity-bet-slot-controls');
      const select = makeEl(doc, 'select', 'parity-bet-select');
      setData(select, 'role', `preset-select-${def.key}`);
      for (const preset of presets) {
        const opt = makeEl(doc, 'option', '', preset.label);
        opt.value = preset.id;
        if (preset.suggestedSlot === def.key) opt.selected = true;
        select.appendChild(opt);
      }

      const loadBtn = makeEl(doc, 'button', 'parity-bet-btn', 'Load');
      loadBtn.type = 'button';
      setData(loadBtn, 'action', 'load-slot');
      setData(loadBtn, 'slot', def.key);
      addDynamic(loadBtn, 'click', () => {
        if (destroyed) return;
        const chosen = select.value || (presets[0] ? presets[0].id : '');
        const res = runtime.loadSlotSample(def.key, chosen);
        setStatus(res && res.ok ? `Loaded sample into ${def.label}.` : (res?.message ?? 'Load failed.'));
      });

      const clearBtn = makeEl(doc, 'button', 'parity-bet-btn', 'Clear');
      clearBtn.type = 'button';
      clearBtn.disabled = !sample;
      setData(clearBtn, 'action', 'clear-slot');
      setData(clearBtn, 'slot', def.key);
      addDynamic(clearBtn, 'click', () => {
        if (destroyed) return;
        const res = runtime.clearSlotSample(def.key);
        setStatus(res && res.ok ? `Cleared ${def.label} slot.` : (res?.message ?? 'Clear failed.'));
      });

      controls.appendChild(select);
      controls.appendChild(loadBtn);
      controls.appendChild(clearBtn);
      card.appendChild(controls);
      slotGrid.appendChild(card);
    }
    panel.appendChild(slotGrid);

    // Skill Mods section
    const modsSection = makeEl(doc, 'section', 'parity-bet-section');
    modsSection.appendChild(makeEl(doc, 'h3', 'parity-bet-section-title', 'Skill Mod Bonuses'));
    const modsGrid = makeEl(doc, 'div', 'parity-bet-mods-grid');
    const modInputs = {};

    for (const def of SKILL_MOD_DEFS) {
      const wrap = makeEl(doc, 'label', 'parity-bet-field');
      wrap.appendChild(makeEl(doc, 'span', 'parity-bet-field-label', def.label));
      const input = makeEl(doc, 'input', 'parity-bet-input');
      input.type = 'number';
      input.value = String(snap.skillMods ? (snap.skillMods[def.key] ?? 0) : 0);
      setData(input, 'skillMod', def.key);
      modInputs[def.key] = input;
      wrap.appendChild(input);
      modsGrid.appendChild(wrap);
    }
    modsSection.appendChild(modsGrid);

    const applyModsBtn = makeEl(doc, 'button', 'parity-bet-btn', 'Apply Skill Mods');
    applyModsBtn.type = 'button';
    setData(applyModsBtn, 'action', 'apply-skill-mods');
    addDynamic(applyModsBtn, 'click', () => {
      if (destroyed) return;
      const payload = {};
      for (const def of SKILL_MOD_DEFS) {
        const num = Number(modInputs[def.key].value);
        if (!Number.isFinite(num)) {
          setStatus(`Invalid number for ${def.label}.`);
          return;
        }
        payload[def.key] = num;
      }
      const res = runtime.setSkillMods(payload);
      setStatus(res && res.ok ? 'Skill mods applied.' : (res?.message ?? 'Failed to apply skill mods.'));
    });
    modsSection.appendChild(applyModsBtn);
    panel.appendChild(modsSection);

    // Target Metadata & Combine section
    const combineSection = makeEl(doc, 'section', 'parity-bet-section');
    combineSection.appendChild(makeEl(doc, 'h3', 'parity-bet-section-title', 'Target Template'));

    const nameInput = makeEl(doc, 'input', 'parity-bet-input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Creature template name';
    nameInput.value = snap.targetTemplate?.name ?? '';
    setData(nameInput, 'role', 'target-name-input');

    const speciesInput = makeEl(doc, 'input', 'parity-bet-input');
    speciesInput.type = 'text';
    speciesInput.placeholder = 'Species';
    speciesInput.value = snap.targetTemplate?.species ?? '';
    setData(speciesInput, 'role', 'target-species-input');

    const combineBtn = makeEl(doc, 'button', 'parity-bet-btn parity-bet-btn-primary', 'Combine Draft');
    combineBtn.type = 'button';
    setData(combineBtn, 'action', 'combine-draft');
    addDynamic(combineBtn, 'click', () => {
      if (destroyed) return;
      if (nameInput.value || speciesInput.value) {
        runtime.setTargetTemplate({
          name: nameInput.value,
          species: speciesInput.value,
        });
      }
      const res = runtime.combineDraft();
      setStatus(
        res && res.ok
          ? `Combined draft: CL ${res.draft.combatLevel}, HAM ${res.draft.ham.total}.`
          : (res?.message ?? 'Combine failed.'),
      );
    });

    combineSection.appendChild(nameInput);
    combineSection.appendChild(speciesInput);
    combineSection.appendChild(combineBtn);
    panel.appendChild(combineSection);
  }

  function renderStatsTab(snap) {
    const panel = tabPanels.get('stats');
    clearChildren(panel);
    const draft = snap.draft;

    const overview = makeEl(doc, 'div', 'parity-bet-overview');
    const items = [
      `Combat Level: ${draft.combatLevel}`,
      `Max Control CL: ${draft.maxControlCl}`,
      `Quality: ${draft.qualityLabel} (${draft.qualityScore})`,
      `Armor: ${draft.armorLabel} (${draft.armorRating})`,
      `Damage: ${draft.minDamage}-${draft.maxDamage}`,
      `Speed: ${draft.attackSpeed}s`,
    ];
    for (const text of items) {
      overview.appendChild(makeEl(doc, 'div', 'parity-bet-stat-chip', text));
    }
    panel.appendChild(overview);

    // HAM Pools
    const hamSec = makeEl(doc, 'section', 'parity-bet-section');
    hamSec.appendChild(makeEl(doc, 'h3', 'parity-bet-section-title', 'HAM Pools'));
    const hamRow = makeEl(doc, 'div', 'parity-bet-ham-row');
    hamRow.appendChild(makeEl(doc, 'span', 'parity-bet-ham-item', `Health: ${draft.ham.health}`));
    hamRow.appendChild(makeEl(doc, 'span', 'parity-bet-ham-item', `Action: ${draft.ham.action}`));
    hamRow.appendChild(makeEl(doc, 'span', 'parity-bet-ham-item', `Mind: ${draft.ham.mind}`));
    hamRow.appendChild(makeEl(doc, 'span', 'parity-bet-ham-item', `Total: ${draft.ham.total}`));
    hamSec.appendChild(hamRow);
    panel.appendChild(hamSec);

    // 10 Attributes
    const attrSec = makeEl(doc, 'section', 'parity-bet-section');
    attrSec.appendChild(makeEl(doc, 'h3', 'parity-bet-section-title', 'Projected Attributes'));
    const attrList = makeEl(doc, 'div', 'parity-bet-attr-grid');
    for (const def of ATTRIBUTE_DEFS) {
      const base = draft.baseAttributes[def.key] ?? 0;
      const finalVal = draft.attributes[def.key] ?? 0;
      const row = makeEl(
        doc,
        'div',
        'parity-bet-attr-row',
        `${def.label}: ${finalVal} (base ${base})`,
      );
      setData(row, 'attribute', def.key);
      attrList.appendChild(row);
    }
    attrSec.appendChild(attrList);
    panel.appendChild(attrSec);

    // 8 Resists
    const resSec = makeEl(doc, 'section', 'parity-bet-section');
    resSec.appendChild(makeEl(doc, 'h3', 'parity-bet-section-title', 'Damage Resists'));
    const resList = makeEl(doc, 'div', 'parity-bet-resist-grid');
    for (const def of RESIST_DEFS) {
      const val = draft.resists[def.key] ?? 0;
      const row = makeEl(doc, 'div', 'parity-bet-resist-row', `${def.label}: ${formatResist(val)}`);
      setData(row, 'resist', def.key);
      resList.appendChild(row);
    }
    resSec.appendChild(resList);
    panel.appendChild(resSec);

    // Special attacks
    const spSec = makeEl(doc, 'section', 'parity-bet-section');
    spSec.appendChild(makeEl(doc, 'h3', 'parity-bet-section-title', 'Special Attack Slots'));
    if (draft.specialAttacks && draft.specialAttacks.length > 0) {
      for (const atk of draft.specialAttacks) {
        spSec.appendChild(makeEl(
          doc,
          'div',
          'parity-bet-special-row',
          `${atk.label} (Tier ${atk.tier}, ${atk.unlocked ? 'Unlocked' : `Req CK ${atk.minKnowledge}`})`,
        ));
      }
    } else {
      spSec.appendChild(makeEl(doc, 'div', 'parity-bet-empty', 'No special attacks assigned.'));
    }
    panel.appendChild(spSec);

    // Save template quick action
    const saveSec = makeEl(doc, 'section', 'parity-bet-section');
    const saveNameInput = makeEl(doc, 'input', 'parity-bet-input');
    saveNameInput.type = 'text';
    saveNameInput.placeholder = 'Template name';
    saveNameInput.value = draft.name ?? '';
    setData(saveNameInput, 'role', 'save-template-name');

    const saveBtn = makeEl(doc, 'button', 'parity-bet-btn parity-bet-btn-primary', 'Save Template');
    saveBtn.type = 'button';
    setData(saveBtn, 'action', 'save-template');
    addDynamic(saveBtn, 'click', () => {
      if (destroyed) return;
      const res = runtime.saveTemplate({ name: saveNameInput.value });
      setStatus(
        res && res.ok
          ? `Saved template "${res.template.name}".`
          : (res?.message ?? 'Save failed.'),
      );
    });
    saveSec.appendChild(saveNameInput);
    saveSec.appendChild(saveBtn);
    panel.appendChild(saveSec);
  }

  function renderTemplatesTab(snap) {
    const panel = tabPanels.get('templates');
    clearChildren(panel);
    const list = Array.isArray(snap.templates) ? snap.templates : [];

    panel.appendChild(makeEl(
      doc,
      'div',
      'parity-bet-template-cap',
      `Saved Templates: ${list.length} / ${snap.maxTemplates}`,
    ));

    if (list.length === 0) {
      panel.appendChild(makeEl(doc, 'div', 'parity-bet-empty', 'No saved templates yet.'));
    } else {
      const listEl = makeEl(doc, 'div', 'parity-bet-template-list');
      for (const tpl of list) {
        const card = makeEl(doc, 'article', 'parity-bet-template-row');
        setData(card, 'templateId', tpl.id);
        card.appendChild(makeEl(doc, 'h4', 'parity-bet-template-name', tpl.name));
        card.appendChild(makeEl(
          doc,
          'div',
          'parity-bet-template-meta',
          `CL ${tpl.combatLevel} | HAM ${tpl.ham.total} | Armor ${tpl.armorLabel} | Quality ${tpl.qualityLabel} (${tpl.qualityScore})`,
        ));
        if (tpl.notes) {
          card.appendChild(makeEl(doc, 'div', 'parity-bet-template-notes', tpl.notes));
        }

        const delBtn = makeEl(doc, 'button', 'parity-bet-btn', 'Delete');
        delBtn.type = 'button';
        setData(delBtn, 'action', 'delete-template');
        setData(delBtn, 'templateId', tpl.id);
        addDynamic(delBtn, 'click', () => {
          if (destroyed) return;
          const res = runtime.deleteTemplate(tpl.id);
          setStatus(res && res.ok ? `Deleted template ${tpl.id}.` : (res?.message ?? 'Delete failed.'));
        });
        card.appendChild(delBtn);
        listEl.appendChild(card);
      }
      panel.appendChild(listEl);
    }

    // Comparison section
    const cmpSec = makeEl(doc, 'section', 'parity-bet-section');
    cmpSec.appendChild(makeEl(doc, 'h3', 'parity-bet-section-title', 'Compare Templates'));

    const optionsList = [{ id: 'draft', label: `Current Draft (${snap.draft.name})` }];
    for (const tpl of list) optionsList.push({ id: tpl.id, label: tpl.name });

    const selA = makeEl(doc, 'select', 'parity-bet-select');
    setData(selA, 'role', 'compare-a');
    const selB = makeEl(doc, 'select', 'parity-bet-select');
    setData(selB, 'role', 'compare-b');

    if (!compareB && list.length > 0) compareB = list[0].id;
    for (const item of optionsList) {
      const oa = makeEl(doc, 'option', '', item.label);
      oa.value = item.id;
      if (item.id === compareA) oa.selected = true;
      selA.appendChild(oa);

      const ob = makeEl(doc, 'option', '', item.label);
      ob.value = item.id;
      if (item.id === compareB) ob.selected = true;
      selB.appendChild(ob);
    }

    const cmpBtn = makeEl(doc, 'button', 'parity-bet-btn', 'Compare');
    cmpBtn.type = 'button';
    setData(cmpBtn, 'action', 'compare-templates');
    addDynamic(cmpBtn, 'click', () => {
      if (destroyed) return;
      compareA = selA.value || 'draft';
      compareB = selB.value || (list[0] ? list[0].id : 'draft');
      const res = runtime.compareTemplates(compareA, compareB);
      setStatus(res && res.ok ? `Compared ${res.nameA} vs ${res.nameB}.` : (res?.message ?? 'Compare failed.'));
    });

    cmpSec.appendChild(selA);
    cmpSec.appendChild(selB);
    cmpSec.appendChild(cmpBtn);

    const cmp = snap.lastComparison;
    if (cmp && cmp.ok) {
      const diffBox = makeEl(doc, 'div', 'parity-bet-compare-result');
      diffBox.appendChild(makeEl(
        doc,
        'div',
        'parity-bet-compare-summary',
        `${cmp.nameA} -> ${cmp.nameB} | CL ${formatSigned(cmp.clDelta)} | HAM ${formatSigned(cmp.hamDeltas.total)} | Armor ${formatSigned(cmp.armorDelta)} | Avg Resist ${formatSigned(cmp.avgResistDelta)}%`,
      ));
      const attrDiffs = ATTRIBUTE_DEFS.map(
        (d) => `${d.label} ${formatSigned(cmp.attributeDeltas[d.key])}`,
      ).join(', ');
      diffBox.appendChild(makeEl(doc, 'div', 'parity-bet-compare-attrs', `Attributes: ${attrDiffs}`));
      cmpSec.appendChild(diffBox);
    }

    panel.appendChild(cmpSec);
  }

  function render(snapshot) {
    if (destroyed || !snapshot) return;
    lastSnapshot = snapshot;
    clearDynamicListeners();

    const parityTag = snapshot.parity
      ? `${snapshot.parity.creatureTag}/${snapshot.parity.tissueTag}`
      : '';
    summaryEl.textContent =
      `Slots ${snapshot.filledSlotCount}/5 | CL ${snapshot.draft.combatLevel} | HAM ${snapshot.draft.ham.total} | ${parityTag}`;

    renderSlotsTab(snapshot);
    renderStatsTab(snapshot);
    renderTemplatesTab(snapshot);
    syncTabs();
  }

  function update(nextSnapshot) {
    if (destroyed) return;
    render(nextSnapshot ?? runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    while (staticCleanups.length > 0) {
      const cleanup = staticCleanups.pop();
      cleanup();
    }
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
    lastSnapshot = null;
  }

  container.appendChild(el);
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      if (!destroyed) render(snap);
    });
  }
  render(runtime.getSnapshot());

  return Object.freeze({ el, update, destroy });
}
