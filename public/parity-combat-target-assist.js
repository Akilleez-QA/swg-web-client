// Pure-DOM tabbed panel for Live Group Target Assist, Main Assist & Focus-Fire Queue.
// Constructed exclusively with createElement / textContent / appendChild;
// zero HTML string parsing, zero dynamic code execution, zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'assist-board', label: 'Assist Board' }),
  Object.freeze({ id: 'focus-queue', label: 'Focus Queue' }),
  Object.freeze({ id: 'group-roster', label: 'Group Roster' }),
]);

const PRIORITY_MODES = Object.freeze([
  Object.freeze({ id: 'called', label: 'Called Order' }),
  Object.freeze({ id: 'lowest_hp', label: 'Lowest HP' }),
  Object.freeze({ id: 'highest_threat', label: 'Highest Threat' }),
  Object.freeze({ id: 'closest', label: 'Closest Range' }),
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
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attr, String(value));
  }
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function fmtPct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0.0%';
  return `${Math.max(0, Math.min(100, value)).toFixed(1)}%`;
}

function fmtInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.round(value));
}

function fmtDist(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--';
  return `${value.toFixed(1)}m`;
}

function fmtAge(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0.0s';
  return `${(ms / 1000).toFixed(1)}s`;
}

function makeBar(doc, pct, classPrefix, role) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? Math.round(pct) : 0));
  const track = makeEl(doc, 'div', `${classPrefix}-track`);
  setAttr(track, 'role', 'progressbar');
  setAttr(track, 'aria-valuemin', '0');
  setAttr(track, 'aria-valuemax', '100');
  setAttr(track, 'aria-valuenow', String(clamped));
  const fill = makeEl(doc, 'div', `${classPrefix}-fill`);
  if (fill.style) fill.style.width = `${clamped}%`;
  setData(fill, 'percent', clamped);
  if (role) setData(fill, 'role', role);
  track.appendChild(fill);
  return track;
}

export function mountCombatTargetAssistPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCombatTargetAssistPanel requires a DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountCombatTargetAssistPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountCombatTargetAssistPanel requires a combat target assist runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'assist-board';
  let lastSnapshot = null;

  const staticBindings = [];
  const scopedBindings = [];

  function bind(node, type, fn, scope = null) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    if (scope) scopedBindings.push({ node, type, fn, scope });
    else staticBindings.push({ node, type, fn });
  }

  function clearScoped(scope) {
    for (let i = scopedBindings.length - 1; i >= 0; i -= 1) {
      const b = scopedBindings[i];
      if (b.scope === scope) {
        if (typeof b.node.removeEventListener === 'function') {
          b.node.removeEventListener(b.type, b.fn);
        }
        scopedBindings.splice(i, 1);
      }
    }
  }

  const root = makeEl(doc, 'section', 'parity-cta-panel');
  setData(root, 'parityFeature', 'combat-target-assist');
  setAttr(root, 'aria-label', options.title || 'Group Target Assist');

  // --- Header ---
  const header = makeEl(doc, 'header', 'cta-header');
  const titleEl = makeEl(doc, 'h2', 'cta-title', options.title || 'Target Assist & Focus Queue');
  const summaryEl = makeEl(doc, 'div', 'cta-summary-meta', 'Loading...');
  setData(summaryEl, 'role', 'summary-meta');
  header.appendChild(titleEl);
  header.appendChild(summaryEl);
  root.appendChild(header);

  // --- Tab Bar ---
  const tabBar = makeEl(doc, 'nav', 'cta-tab-bar');
  setAttr(tabBar, 'role', 'tablist');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'cta-tab-btn', tab.label);
    btn.type = 'button';
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tab', tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      if (lastSnapshot) update(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabBar.appendChild(btn);
  }
  root.appendChild(tabBar);

  // --- Panes ---
  const assistPane = makeEl(doc, 'div', 'cta-pane cta-pane-assist');
  setAttr(assistPane, 'role', 'tabpanel');
  setData(assistPane, 'panel', 'assist-board');

  const queuePane = makeEl(doc, 'div', 'cta-pane cta-pane-queue');
  setAttr(queuePane, 'role', 'tabpanel');
  setData(queuePane, 'panel', 'focus-queue');

  const rosterPane = makeEl(doc, 'div', 'cta-pane cta-pane-roster');
  setAttr(rosterPane, 'role', 'tabpanel');
  setData(rosterPane, 'panel', 'group-roster');

  // Assist Board dynamic container + static actions
  const assistControls = makeEl(doc, 'div', 'cta-assist-controls');
  const btnCycle = makeEl(doc, 'button', 'cta-btn cta-btn-cycle', 'Cycle Target');
  btnCycle.type = 'button';
  setAttr(btnCycle, 'type', 'button');
  setData(btnCycle, 'action', 'cycle-target');
  bind(btnCycle, 'click', () => {
    if (destroyed || typeof runtime.cyclePriorityTarget !== 'function') return;
    runtime.cyclePriorityTarget();
  });

  const btnClearActive = makeEl(doc, 'button', 'cta-btn cta-btn-clear', 'Clear Active');
  btnClearActive.type = 'button';
  setAttr(btnClearActive, 'type', 'button');
  setData(btnClearActive, 'action', 'clear-active');
  bind(btnClearActive, 'click', () => {
    if (destroyed || typeof runtime.clearTarget !== 'function') return;
    runtime.clearTarget();
  });

  const btnClearAll = makeEl(doc, 'button', 'cta-btn cta-btn-clear-all', 'Clear Queue');
  btnClearAll.type = 'button';
  setAttr(btnClearAll, 'type', 'button');
  setData(btnClearAll, 'action', 'clear-all');
  bind(btnClearAll, 'click', () => {
    if (destroyed || typeof runtime.clearTarget !== 'function') return;
    runtime.clearTarget({ all: true });
  });

  assistControls.appendChild(btnCycle);
  assistControls.appendChild(btnClearActive);
  assistControls.appendChild(btnClearAll);
  const assistContent = makeEl(doc, 'div', 'cta-assist-content');
  setData(assistContent, 'role', 'assist-content');
  assistPane.appendChild(assistControls);
  assistPane.appendChild(assistContent);

  // Focus Queue mode bar + call form + list
  const modeBar = makeEl(doc, 'div', 'cta-mode-bar');
  setData(modeBar, 'role', 'mode-bar');
  const modeButtons = new Map();
  for (const mode of PRIORITY_MODES) {
    const btn = makeEl(doc, 'button', 'cta-mode-btn', mode.label);
    btn.type = 'button';
    setAttr(btn, 'type', 'button');
    setData(btn, 'action', 'set-mode');
    setData(btn, 'mode', mode.id);
    bind(btn, 'click', () => {
      if (destroyed || typeof runtime.cyclePriorityTarget !== 'function') return;
      runtime.cyclePriorityTarget(mode.id);
    });
    modeButtons.set(mode.id, btn);
    modeBar.appendChild(btn);
  }

  const callForm = makeEl(doc, 'div', 'cta-call-form');
  const callKeyInput = makeEl(doc, 'input', 'cta-input');
  callKeyInput.type = 'text';
  setAttr(callKeyInput, 'placeholder', 'target_key');
  setData(callKeyInput, 'role', 'call-key');

  const callNameInput = makeEl(doc, 'input', 'cta-input');
  callNameInput.type = 'text';
  setAttr(callNameInput, 'placeholder', 'Target Name');
  setData(callNameInput, 'role', 'call-name');

  const callHpInput = makeEl(doc, 'input', 'cta-input');
  callHpInput.type = 'number';
  callHpInput.value = '1000';
  setAttr(callHpInput, 'placeholder', 'Max HP');
  setData(callHpInput, 'role', 'call-hp');

  const callThreatInput = makeEl(doc, 'input', 'cta-input');
  callThreatInput.type = 'number';
  callThreatInput.value = '0';
  setAttr(callThreatInput, 'placeholder', 'Threat');
  setData(callThreatInput, 'role', 'call-threat');

  const callDistInput = makeEl(doc, 'input', 'cta-input');
  callDistInput.type = 'number';
  callDistInput.value = '15';
  setAttr(callDistInput, 'placeholder', 'Dist (m)');
  setData(callDistInput, 'role', 'call-distance');

  const btnCallTarget = makeEl(doc, 'button', 'cta-btn cta-btn-call', 'Call Target');
  btnCallTarget.type = 'button';
  setAttr(btnCallTarget, 'type', 'button');
  setData(btnCallTarget, 'action', 'call-target');
  bind(btnCallTarget, 'click', () => {
    if (destroyed || typeof runtime.callTarget !== 'function') return;
    const key = String(callKeyInput.value ?? '').trim();
    if (!key) return;
    const name = String(callNameInput.value ?? '').trim() || key;
    const maxHp = Number(callHpInput.value);
    const threat = Number(callThreatInput.value);
    const distance = Number(callDistInput.value);
    const payload = {
      key,
      name,
      hp: Number.isFinite(maxHp) && maxHp >= 0 ? maxHp : 100,
      maxHp: Number.isFinite(maxHp) && maxHp >= 0 ? maxHp : 100,
      threat: Number.isFinite(threat) && threat >= 0 ? threat : 0,
      ...(Number.isFinite(distance) && distance >= 0 ? { distance } : {}),
    };
    runtime.callTarget(payload);
  });

  callForm.appendChild(callKeyInput);
  callForm.appendChild(callNameInput);
  callForm.appendChild(callHpInput);
  callForm.appendChild(callThreatInput);
  callForm.appendChild(callDistInput);
  callForm.appendChild(btnCallTarget);

  const queueList = makeEl(doc, 'div', 'cta-queue-list');
  setData(queueList, 'role', 'queue-list');

  queuePane.appendChild(modeBar);
  queuePane.appendChild(callForm);
  queuePane.appendChild(queueList);

  // Group Roster form + list
  const memberForm = makeEl(doc, 'div', 'cta-member-form');
  const memberKeyInput = makeEl(doc, 'input', 'cta-input');
  memberKeyInput.type = 'text';
  setAttr(memberKeyInput, 'placeholder', 'member_key');
  setData(memberKeyInput, 'role', 'member-key');

  const memberNameInput = makeEl(doc, 'input', 'cta-input');
  memberNameInput.type = 'text';
  setAttr(memberNameInput, 'placeholder', 'Member Name');
  setData(memberNameInput, 'role', 'member-name');

  const memberProfInput = makeEl(doc, 'input', 'cta-input');
  memberProfInput.type = 'text';
  setAttr(memberProfInput, 'placeholder', 'Profession');
  setData(memberProfInput, 'role', 'member-profession');

  const btnAddMember = makeEl(doc, 'button', 'cta-btn cta-btn-add-member', 'Add Member');
  btnAddMember.type = 'button';
  setAttr(btnAddMember, 'type', 'button');
  setData(btnAddMember, 'action', 'add-member');
  bind(btnAddMember, 'click', () => {
    if (destroyed || typeof runtime.syncGroupMember !== 'function') return;
    const key = String(memberKeyInput.value ?? '').trim();
    if (!key) return;
    runtime.syncGroupMember({
      key,
      name: String(memberNameInput.value ?? '').trim() || key,
      profession: String(memberProfInput.value ?? '').trim(),
      level: 90,
      online: true,
    });
  });

  memberForm.appendChild(memberKeyInput);
  memberForm.appendChild(memberNameInput);
  memberForm.appendChild(memberProfInput);
  memberForm.appendChild(btnAddMember);

  const rosterList = makeEl(doc, 'div', 'cta-roster-list');
  setData(rosterList, 'role', 'roster-list');

  rosterPane.appendChild(memberForm);
  rosterPane.appendChild(rosterList);

  root.appendChild(assistPane);
  root.appendChild(queuePane);
  root.appendChild(rosterPane);

  function renderAssistBoard(snap) {
    clearScoped('assist-board');
    clearNode(assistContent);

    const alignment = snap.alignment ?? { alignedCount: 0, eligibleCount: 0, alignmentPct: 0, divergentMembers: [] };
    const members = Array.isArray(snap.members) ? snap.members : [];
    const mainMember = members.find((m) => m.key === snap.mainAssistKey) ?? null;
    const secMember = members.find((m) => m.key === snap.secondaryAssistKey) ?? null;

    // Roles card
    const rolesCard = makeEl(doc, 'div', 'cta-card cta-roles-card');
    rolesCard.appendChild(makeEl(doc, 'h3', 'cta-section-title', 'Assist Designations'));
    const mainLine = makeEl(
      doc,
      'div',
      'cta-role-line',
      `Main Assist: ${mainMember ? mainMember.name : 'Unassigned'}`,
    );
    setData(mainLine, 'role', 'main-assist');
    const secLine = makeEl(
      doc,
      'div',
      'cta-role-line',
      `Secondary Assist: ${secMember ? secMember.name : 'Unassigned'}`,
    );
    setData(secLine, 'role', 'secondary-assist');
    rolesCard.appendChild(mainLine);
    rolesCard.appendChild(secLine);
    assistContent.appendChild(rolesCard);

    // Alignment card
    const alignCard = makeEl(doc, 'div', 'cta-card cta-alignment-card');
    alignCard.appendChild(makeEl(doc, 'h3', 'cta-section-title', 'Assist Alignment'));
    const alignText = makeEl(
      doc,
      'div',
      'cta-alignment-text',
      `${fmtPct(alignment.alignmentPct)} (${alignment.alignedCount}/${alignment.eligibleCount} aligned)`,
    );
    setData(alignText, 'role', 'alignment-pct');
    alignCard.appendChild(alignText);
    alignCard.appendChild(makeBar(doc, alignment.alignmentPct, 'cta-align-bar', 'alignment-bar'));
    if (Array.isArray(alignment.divergentMembers) && alignment.divergentMembers.length > 0) {
      const divNote = makeEl(
        doc,
        'div',
        'cta-divergent',
        `Off-target: ${alignment.divergentMembers.join(', ')}`,
      );
      setData(divNote, 'role', 'divergent-members');
      alignCard.appendChild(divNote);
    }
    assistContent.appendChild(alignCard);

    // Active target card
    const activeCard = makeEl(doc, 'div', 'cta-card cta-active-target-card');
    activeCard.appendChild(makeEl(doc, 'h3', 'cta-section-title', 'Active Focus Target'));
    const active = snap.activeTarget;
    if (!active) {
      activeCard.appendChild(makeEl(doc, 'div', 'cta-empty', 'No active focus target called.'));
    } else {
      setData(activeCard, 'targetKey', active.key);
      activeCard.appendChild(makeEl(doc, 'div', 'cta-target-name', `${active.name} (Lv ${active.level})`));
      activeCard.appendChild(makeBar(doc, active.hpPct, 'cta-hp-bar', 'active-hp-bar'));
      const metaLine = makeEl(
        doc,
        'div',
        'cta-target-meta',
        `HP: ${fmtInt(active.hp)}/${fmtInt(active.maxHp)} (${fmtPct(active.hpPct)}) · Con: ${active.con?.tier ?? 'unknown'} · Posture: ${active.postureName ?? 'upright'} · Threat: ${fmtInt(active.threat)} · Range: ${fmtDist(active.distance)}`,
      );
      activeCard.appendChild(metaLine);
      const staleLine = makeEl(
        doc,
        'div',
        'cta-target-stale',
        active.stale
          ? 'Status: STALE'
          : `Attackers: ${active.attackerCount} · Expires in: ${fmtAge(active.remainingMs)}`,
      );
      activeCard.appendChild(staleLine);
    }
    assistContent.appendChild(activeCard);
  }

  function renderFocusQueue(snap) {
    clearScoped('focus-queue');
    clearNode(queueList);

    for (const [id, btn] of modeButtons) {
      const selected = id === snap.priorityMode;
      setAttr(btn, 'aria-pressed', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }

    const queue = Array.isArray(snap.focusQueue) ? snap.focusQueue : [];
    if (queue.length === 0) {
      queueList.appendChild(makeEl(doc, 'div', 'cta-empty', 'Focus queue is empty.'));
      return;
    }

    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      const row = makeEl(doc, 'div', 'cta-queue-row');
      setData(row, 'targetKey', item.key);
      setData(row, 'active', item.isActive ? 'true' : 'false');
      setData(row, 'stale', item.stale ? 'true' : 'false');

      const headerLine = makeEl(
        doc,
        'div',
        'cta-queue-header',
        `#${i + 1} ${item.name}${item.isActive ? ' [PRIMARY]' : ''}${item.dead ? ' [DEAD]' : ''}${item.stale ? ' [STALE]' : ''}`,
      );
      const statsLine = makeEl(
        doc,
        'div',
        'cta-queue-stats',
        `HP: ${fmtInt(item.hp)}/${fmtInt(item.maxHp)} (${fmtPct(item.hpPct)}) · Threat: ${fmtInt(item.threat)} · Range: ${fmtDist(item.distance)} · Attackers: ${item.attackerCount}`,
      );
      row.appendChild(headerLine);
      row.appendChild(makeBar(doc, item.hpPct, 'cta-hp-bar', 'queue-hp-bar'));
      row.appendChild(statsLine);

      const rowActions = makeEl(doc, 'div', 'cta-row-actions');
      const btnRemove = makeEl(doc, 'button', 'cta-btn cta-btn-remove-target', 'Clear');
      btnRemove.type = 'button';
      setAttr(btnRemove, 'type', 'button');
      setData(btnRemove, 'action', 'clear-target');
      setData(btnRemove, 'targetKey', item.key);
      bind(btnRemove, 'click', () => {
        if (destroyed || typeof runtime.clearTarget !== 'function') return;
        runtime.clearTarget(item.key);
      }, 'focus-queue');

      rowActions.appendChild(btnRemove);
      row.appendChild(rowActions);
      queueList.appendChild(row);
    }
  }

  function renderGroupRoster(snap) {
    clearScoped('group-roster');
    clearNode(rosterList);

    const members = Array.isArray(snap.members) ? snap.members : [];
    const maxSize = snap.maxGroupSize ?? 8;
    const capBanner = makeEl(doc, 'div', 'cta-roster-cap', `Group Roster: ${members.length} / ${maxSize}`);
    setData(capBanner, 'role', 'roster-capacity');
    rosterList.appendChild(capBanner);

    if (members.length === 0) {
      rosterList.appendChild(makeEl(doc, 'div', 'cta-empty', 'No group members synced.'));
      return;
    }

    for (let i = 0; i < members.length; i += 1) {
      const m = members[i];
      const row = makeEl(doc, 'div', 'cta-member-row');
      setData(row, 'memberKey', m.key);
      setData(row, 'memberRole', m.role);
      setData(row, 'aligned', m.aligned ? 'true' : 'false');

      const roleTag = m.role === 'main' ? '[MAIN]' : m.role === 'secondary' ? '[SEC]' : '[MEMBER]';
      const titleLine = makeEl(
        doc,
        'div',
        'cta-member-title',
        `${roleTag} ${m.name} (Lv ${m.level}${m.profession ? ` · ${m.profession}` : ''})`,
      );
      const targetText = m.targetKey
        ? `${m.targetName || m.targetKey}${m.targetStale ? ' [STALE]' : ''}${m.aligned ? ' [ALIGNED]' : ''}`
        : 'No target';
      const targetLine = makeEl(doc, 'div', 'cta-member-target', `Target: ${targetText}`);

      const actions = makeEl(doc, 'div', 'cta-row-actions');

      const btnMain = makeEl(doc, 'button', 'cta-btn cta-btn-set-main', 'Set Main');
      btnMain.type = 'button';
      setAttr(btnMain, 'type', 'button');
      setData(btnMain, 'action', 'set-main');
      setData(btnMain, 'memberKey', m.key);
      bind(btnMain, 'click', () => {
        if (destroyed || typeof runtime.setMainAssist !== 'function') return;
        runtime.setMainAssist(m.key, 'main');
      }, 'group-roster');

      const btnSec = makeEl(doc, 'button', 'cta-btn cta-btn-set-sec', 'Set Sec');
      btnSec.type = 'button';
      setAttr(btnSec, 'type', 'button');
      setData(btnSec, 'action', 'set-secondary');
      setData(btnSec, 'memberKey', m.key);
      bind(btnSec, 'click', () => {
        if (destroyed || typeof runtime.setMainAssist !== 'function') return;
        runtime.setMainAssist(m.key, 'secondary');
      }, 'group-roster');

      const btnRemove = makeEl(doc, 'button', 'cta-btn cta-btn-remove-member', 'Remove');
      btnRemove.type = 'button';
      setAttr(btnRemove, 'type', 'button');
      setData(btnRemove, 'action', 'remove-member');
      setData(btnRemove, 'memberKey', m.key);
      bind(btnRemove, 'click', () => {
        if (destroyed || typeof runtime.removeGroupMember !== 'function') return;
        runtime.removeGroupMember(m.key);
      }, 'group-roster');

      actions.appendChild(btnMain);
      actions.appendChild(btnSec);
      actions.appendChild(btnRemove);

      row.appendChild(titleLine);
      row.appendChild(targetLine);
      row.appendChild(actions);
      rosterList.appendChild(row);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;

    const queueLen = Array.isArray(snapshot.focusQueue) ? snapshot.focusQueue.length : 0;
    const memberLen = Array.isArray(snapshot.members) ? snapshot.members.length : 0;
    const maxSize = snapshot.maxGroupSize ?? 8;
    const pct = snapshot.alignment?.alignmentPct ?? snapshot.alignmentPct ?? 0;
    summaryEl.textContent = `Group: ${memberLen}/${maxSize} · Focus: ${queueLen} · Alignment: ${fmtPct(pct)}`;

    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }

    assistPane.hidden = activeTab !== 'assist-board';
    queuePane.hidden = activeTab !== 'focus-queue';
    rosterPane.hidden = activeTab !== 'group-roster';

    renderAssistBoard(snapshot);
    renderFocusQueue(snapshot);
    renderGroupRoster(snapshot);
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  container.appendChild(root);
  update(runtime.getSnapshot());

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') unsubscribe();
    clearScoped('assist-board');
    clearScoped('focus-queue');
    clearScoped('group-roster');
    for (let i = staticBindings.length - 1; i >= 0; i -= 1) {
      const b = staticBindings[i];
      if (typeof b.node.removeEventListener === 'function') {
        b.node.removeEventListener(b.type, b.fn);
      }
    }
    staticBindings.length = 0;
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
