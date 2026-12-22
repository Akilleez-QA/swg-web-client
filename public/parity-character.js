// Pure-DOM Tier-4 Character & Equipment panel.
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

function formatVec(vec) {
  if (!vec) return '—';
  const fmt = (n) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0');
  return `${fmt(vec.x)}, ${fmt(vec.y)}, ${fmt(vec.z)}`;
}

function formatNumber(n) {
  return Number.isFinite(n) ? String(n) : '—';
}

function makeKvRow(doc, label, value) {
  const row = makeEl(doc, 'div', 'pc-row');
  row.appendChild(makeEl(doc, 'span', 'pc-label', label));
  row.appendChild(makeEl(doc, 'span', 'pc-value', value));
  return row;
}

function makeSection(doc, name, title) {
  const section = makeEl(doc, 'section', `pc-section pc-${name}`);
  if (section.dataset) section.dataset.section = name;
  section.appendChild(makeEl(doc, 'h3', 'pc-section-title', title));
  const body = makeEl(doc, 'div', 'pc-section-body');
  section.appendChild(body);
  return { section, body };
}

export function mountCharacterPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCharacterPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCharacterPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountCharacterPanel requires a character runtime');
  }

  const listeners = [];
  const trackListener = (node, type, fn) => {
    node.addEventListener(type, fn);
    listeners.push({ node, type, fn });
  };
  const clearDynamicListeners = (scope) => {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      if (listeners[i].scope === scope) {
        listeners[i].node.removeEventListener(listeners[i].type, listeners[i].fn);
        listeners.splice(i, 1);
      }
    }
  };
  const trackScoped = (scope, node, type, fn) => {
    node.addEventListener(type, fn);
    listeners.push({ node, type, fn, scope });
  };

  const el = makeEl(doc, 'div', 'parity-character-panel');
  if (!el.dataset) el.dataset = {};
  el.dataset.parityTier = '4';

  const header = makeEl(doc, 'header', 'pc-header');
  header.appendChild(makeEl(doc, 'h2', 'pc-title', options.title ?? 'Character & Equipment'));
  header.appendChild(makeEl(doc, 'span', 'pc-tier-badge', 'Tier 4'));
  const identityEl = makeEl(doc, 'span', 'pc-identity', '—');
  header.appendChild(identityEl);
  el.appendChild(header);

  const sheetSec = makeSection(doc, 'sheet', 'Character Sheet');
  const factionsSec = makeSection(doc, 'factions', 'Faction Standings');
  const collectionsSec = makeSection(doc, 'collections', 'Collections');
  const expertiseSec = makeSection(doc, 'expertise', 'Expertise & Roadmap');
  const bioSec = makeSection(doc, 'biography', 'Biography');
  const equipmentSec = makeSection(doc, 'equipment', 'Equipment Slots');
  const inventorySec = makeSection(doc, 'inventory', 'Inventory');
  const dataStorageSec = makeSection(doc, 'dataStorage', 'DataStorage');
  const cyberneticsSec = makeSection(doc, 'cybernetics', 'Cybernetics');
  const imageDesignerSec = makeSection(doc, 'imageDesigner', 'Image Designer');
  const buffBuilderSec = makeSection(doc, 'buffBuilder', 'Buff Builder');

  // Persistent Biography editor controls so typing isn't interrupted on unrelated updates.
  const bioInput = makeEl(doc, 'textarea', 'pc-bio-input');
  bioInput.placeholder = 'Enter character biography...';
  bioInput.rows = 4;
  const bioControls = makeEl(doc, 'div', 'pc-bio-controls');
  const bioStatus = makeEl(doc, 'span', 'pc-bio-status', 'idle');
  const bioCount = makeEl(doc, 'span', 'pc-bio-count', '0 chars');
  const bioSaveBtn = makeEl(doc, 'button', 'pc-bio-save', 'Save Bio');
  bioSaveBtn.type = 'button';
  bioControls.appendChild(bioStatus);
  bioControls.appendChild(bioCount);
  bioControls.appendChild(bioSaveBtn);
  bioSec.body.appendChild(bioInput);
  bioSec.body.appendChild(bioControls);

  const feedbackEl = makeEl(doc, 'div', 'pc-feedback', '');
  el.appendChild(feedbackEl);

  for (const s of [
    sheetSec,
    factionsSec,
    collectionsSec,
    expertiseSec,
    bioSec,
    equipmentSec,
    inventorySec,
    dataStorageSec,
    cyberneticsSec,
    imageDesignerSec,
    buffBuilderSec,
  ]) {
    el.appendChild(s.section);
  }

  let destroyed = false;
  let lastRenderedBio = null;

  trackListener(bioSaveBtn, 'click', () => {
    if (destroyed) return;
    if (typeof runtime.updateBio === 'function') {
      const res = runtime.updateBio(bioInput.value ?? '');
      feedbackEl.textContent = res?.ok ? 'Biography updated.' : (res?.error ?? 'Failed to update biography.');
    }
  });

  function setActionFeedback(label, res) {
    if (!res) return;
    feedbackEl.textContent = res.ok ? `${label} ok.` : (res.error ?? `${label} failed.`);
  }

  function renderSheet(snapshot) {
    clearNode(sheetSec.body);
    const primaryChar = Array.isArray(snapshot.characters) && snapshot.characters.length > 0
      ? snapshot.characters[0]
      : null;
    identityEl.textContent = primaryChar
      ? `${primaryChar.name ?? 'Unnamed'} (${primaryChar.characterType ?? 'Unknown'})`
      : 'No character loaded';

    const s = snapshot.sheet;
    if (s) {
      sheetSec.body.appendChild(makeKvRow(doc, 'Born', formatNumber(s.bornDate)));
      sheetSec.body.appendChild(makeKvRow(doc, 'Played', formatNumber(s.played)));
      sheetSec.body.appendChild(makeKvRow(doc, 'Bind', `${s.bindPlanet ?? '—'} (${formatVec(s.bindLoc)})`));
      sheetSec.body.appendChild(makeKvRow(doc, 'Bank', `${s.bankPlanet ?? '—'} (${formatVec(s.bankLoc)})`));
      sheetSec.body.appendChild(makeKvRow(doc, 'Residence', `${s.residencePlanet ?? '—'} (${formatVec(s.residenceLoc)})`));
      sheetSec.body.appendChild(makeKvRow(doc, 'Citizens Of', s.citizensOf || '—'));
      sheetSec.body.appendChild(makeKvRow(doc, 'Spouse', s.spouseName || '—'));
      sheetSec.body.appendChild(makeKvRow(doc, 'Lots Used', formatNumber(s.lotsUsed)));
    } else {
      sheetSec.body.appendChild(makeEl(doc, 'p', 'pc-empty', 'No character sheet data.'));
    }

    const m = snapshot.money;
    sheetSec.body.appendChild(makeKvRow(doc, 'Cash', m ? formatNumber(m.cash) : '—'));
    sheetSec.body.appendChild(makeKvRow(doc, 'Bank Credits', m ? formatNumber(m.bank) : '—'));
  }

  function renderFactions(snapshot) {
    clearNode(factionsSec.body);
    const f = snapshot.factions;
    if (!f) {
      factionsSec.body.appendChild(makeEl(doc, 'p', 'pc-empty', 'No faction data.'));
      return;
    }
    factionsSec.body.appendChild(makeKvRow(doc, 'Rebel', formatNumber(f.rebel)));
    factionsSec.body.appendChild(makeKvRow(doc, 'Imperial', formatNumber(f.imperial)));
    factionsSec.body.appendChild(makeKvRow(doc, 'Criminal', formatNumber(f.criminal)));
    const npcList = makeEl(doc, 'ul', 'pc-list pc-npc-factions');
    if (Array.isArray(f.npc) && f.npc.length > 0) {
      for (const entry of f.npc) {
        const li = makeEl(doc, 'li', 'pc-list-item', `${entry.name}: ${entry.value}`);
        npcList.appendChild(li);
      }
    } else {
      npcList.appendChild(makeEl(doc, 'li', 'pc-empty', 'No NPC standings.'));
    }
    factionsSec.body.appendChild(npcList);
  }

  function renderCollections(snapshot) {
    clearNode(collectionsSec.body);
    const col = snapshot.collections;
    collectionsSec.body.appendChild(makeKvRow(doc, 'Version', col?.version ?? '—'));
    const list = makeEl(doc, 'ul', 'pc-list pc-collections-list');
    const items = Array.isArray(col?.items) ? col.items : [];
    if (items.length === 0) {
      list.appendChild(makeEl(doc, 'li', 'pc-empty', 'No collections recorded.'));
    } else {
      for (const entry of items) {
        const sf = entry.serverFirst ? ` | First: ${entry.serverFirst.holderName}` : '';
        const text = `${entry.title} (${entry.completed}/${entry.total})${entry.isComplete ? ' [Complete]' : ''}${sf}`;
        list.appendChild(makeEl(doc, 'li', 'pc-list-item', text));
      }
    }
    collectionsSec.body.appendChild(list);
  }

  function renderExpertise(snapshot) {
    clearNode(expertiseSec.body);
    const exp = snapshot.expertise;
    const rm = snapshot.roadmap;
    expertiseSec.body.appendChild(makeKvRow(doc, 'Spent Points', formatNumber(exp?.spentPoints)));
    expertiseSec.body.appendChild(makeKvRow(doc, 'Remaining Points', formatNumber(exp?.remainingPoints)));
    expertiseSec.body.appendChild(makeKvRow(doc, 'Reset Cost', formatNumber(exp?.resetCost)));
    expertiseSec.body.appendChild(
      makeKvRow(
        doc,
        'Roadmap Milestones',
        `${rm?.completedMilestones ?? 0}/${rm?.totalMilestones ?? 0}`,
      ),
    );
  }

  function renderBiography(snapshot) {
    const bio = snapshot.biography;
    const text = bio?.text ?? '';
    if (lastRenderedBio !== text) {
      bioInput.value = text;
      lastRenderedBio = text;
    }
    bioStatus.textContent = bio?.status ?? 'idle';
    bioCount.textContent = `${bio?.length ?? text.length} chars`;
  }

  function renderEquipmentAndInventory(snapshot) {
    clearDynamicListeners('inv');
    clearNode(equipmentSec.body);
    clearNode(inventorySec.body);
    clearNode(dataStorageSec.body);

    const equipped = Array.isArray(snapshot.equipment?.equipped) ? snapshot.equipment.equipped : [];
    if (equipped.length === 0) {
      equipmentSec.body.appendChild(makeEl(doc, 'p', 'pc-empty', 'No items equipped.'));
    } else {
      const eqList = makeEl(doc, 'ul', 'pc-list pc-equipment-list');
      for (const entry of equipped) {
        const li = makeEl(doc, 'li', 'pc-list-item');
        if (li.dataset) li.dataset.slot = entry.slot;
        li.appendChild(makeEl(doc, 'span', 'pc-item-label', `${entry.slot}: ${entry.item.name}`));
        const unequipBtn = makeEl(doc, 'button', 'pc-btn pc-btn-unequip', 'Unequip');
        unequipBtn.type = 'button';
        if (unequipBtn.dataset) unequipBtn.dataset.itemId = entry.item.key;
        trackScoped('inv', unequipBtn, 'click', () => {
          if (destroyed || typeof runtime.unequipItem !== 'function') return;
          setActionFeedback('Unequip', runtime.unequipItem(entry.item.key));
        });
        li.appendChild(unequipBtn);
        eqList.appendChild(li);
      }
      equipmentSec.body.appendChild(eqList);
    }

    const invItems = Array.isArray(snapshot.inventory?.items) ? snapshot.inventory.items : [];
    if (invItems.length === 0) {
      inventorySec.body.appendChild(makeEl(doc, 'p', 'pc-empty', 'Inventory empty.'));
    } else {
      const list = makeEl(doc, 'ul', 'pc-list pc-inventory-list');
      for (const item of invItems) {
        const li = makeEl(doc, 'li', 'pc-list-item');
        if (li.dataset) li.dataset.itemId = item.key;
        const qtySuffix = item.quantity !== null ? ` x${item.quantity}` : '';
        li.appendChild(
          makeEl(doc, 'span', 'pc-item-label', `${item.name}${qtySuffix} [${item.parent}]`),
        );

        const actions = makeEl(doc, 'span', 'pc-item-actions');
        if (item.slots.length > 0 && item.parent !== 'worn') {
          const equipBtn = makeEl(doc, 'button', 'pc-btn pc-btn-equip', 'Equip');
          equipBtn.type = 'button';
          trackScoped('inv', equipBtn, 'click', () => {
            if (destroyed || typeof runtime.equipItem !== 'function') return;
            setActionFeedback('Equip', runtime.equipItem(item.key, item.slots[0]));
          });
          actions.appendChild(equipBtn);
        }

        const moveTarget = item.parent === 'bag' ? 'datapad' : 'bag';
        const moveBtn = makeEl(
          doc,
          'button',
          'pc-btn pc-btn-move',
          moveTarget === 'datapad' ? 'To DataStorage' : 'To Bag',
        );
        moveBtn.type = 'button';
        trackScoped('inv', moveBtn, 'click', () => {
          if (destroyed || typeof runtime.moveItem !== 'function') return;
          setActionFeedback('Move', runtime.moveItem(item.key, moveTarget));
        });
        actions.appendChild(moveBtn);

        const dropBtn = makeEl(doc, 'button', 'pc-btn pc-btn-drop', 'Drop');
        dropBtn.type = 'button';
        trackScoped('inv', dropBtn, 'click', () => {
          if (destroyed || typeof runtime.dropItem !== 'function') return;
          setActionFeedback('Drop', runtime.dropItem(item.key));
        });
        actions.appendChild(dropBtn);

        li.appendChild(actions);
        list.appendChild(li);
      }
      inventorySec.body.appendChild(list);
    }

    const dsItems = Array.isArray(snapshot.dataStorage?.items) ? snapshot.dataStorage.items : [];
    if (dsItems.length === 0) {
      dataStorageSec.body.appendChild(makeEl(doc, 'p', 'pc-empty', 'No DataStorage entries.'));
    } else {
      const dsList = makeEl(doc, 'ul', 'pc-list pc-datastorage-list');
      for (const item of dsItems) {
        dsList.appendChild(makeEl(doc, 'li', 'pc-list-item', `${item.name} (${item.category})`));
      }
      dataStorageSec.body.appendChild(dsList);
    }
  }

  function renderCybernetics(snapshot) {
    clearNode(cyberneticsSec.body);
    const cy = snapshot.cybernetics;
    cyberneticsSec.body.appendChild(makeKvRow(doc, 'Terminal', cy?.open ? 'Open' : 'Closed'));
    const installed = Array.isArray(cy?.installed) ? cy.installed : [];
    if (installed.length === 0) {
      cyberneticsSec.body.appendChild(makeEl(doc, 'p', 'pc-empty', 'No implants installed.'));
      return;
    }
    const list = makeEl(doc, 'ul', 'pc-list pc-cybernetics-list');
    for (const implant of installed) {
      const cond = implant.condition?.valid
        ? `${implant.condition.current}/${implant.condition.maximum}`
        : '—';
      list.appendChild(makeEl(doc, 'li', 'pc-list-item', `${implant.slot}: ${implant.name} (${cond})`));
    }
    cyberneticsSec.body.appendChild(list);
  }

  function renderImageDesigner(snapshot) {
    clearNode(imageDesignerSec.body);
    const id = snapshot.imageDesigner;
    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Session', id?.active ? 'Active' : 'Inactive'));
    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Holo-Emote', id?.holoEmote || '—'));
    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Fee / Offered', `${id?.fee ?? 0} / ${id?.offeredCredits ?? 0}`));
    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Preview Changes', formatNumber(id?.previewCount)));
    imageDesignerSec.body.appendChild(makeKvRow(doc, 'Committed Changes', formatNumber(id?.committedCount)));
  }

  function renderBuffBuilder(snapshot) {
    clearNode(buffBuilderSec.body);
    const bb = snapshot.buffBuilder;
    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Session', bb?.active ? 'Active' : 'Inactive'));
    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Accepted', bb?.accepted ? 'Yes' : 'No'));
    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Required Credits', formatNumber(bb?.requiredCredits)));
    const comps = Array.isArray(bb?.components) ? bb.components : [];
    if (comps.length === 0) {
      buffBuilderSec.body.appendChild(makeEl(doc, 'p', 'pc-empty', 'No buff components staged.'));
    } else {
      const list = makeEl(doc, 'ul', 'pc-list pc-buff-components');
      for (const comp of comps) {
        list.appendChild(
          makeEl(doc, 'li', 'pc-list-item', `${comp.name} x${comp.count} (mod ${comp.expertiseModifier})`),
        );
      }
      buffBuilderSec.body.appendChild(list);
    }
    const activeBuffs = Array.isArray(bb?.display?.buffs) ? bb.display.buffs : [];
    buffBuilderSec.body.appendChild(makeKvRow(doc, 'Active Buffs', formatNumber(activeBuffs.length)));
  }

  function update(snapshot) {
    if (destroyed || !snapshot) return;
    renderSheet(snapshot);
    renderFactions(snapshot);
    renderCollections(snapshot);
    renderExpertise(snapshot);
    renderBiography(snapshot);
    renderEquipmentAndInventory(snapshot);
    renderCybernetics(snapshot);
    renderImageDesigner(snapshot);
    renderBuffBuilder(snapshot);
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
