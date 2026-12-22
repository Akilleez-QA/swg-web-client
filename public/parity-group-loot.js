// Pure-DOM Group, Loot Rules & Loot Lottery UI panel.
// Constructed exclusively with createElement / textContent / appendChild;
// zero HTML string parsing, zero dynamic code execution, zero external deps.

const LOOT_RULE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'freeForAll', label: 'Free for All (FF)' }),
  Object.freeze({ value: 'masterLooter', label: 'Master Looter (ML)' }),
  Object.freeze({ value: 'lottery', label: 'Lottery (LO)' }),
  Object.freeze({ value: 'random', label: 'Random (RN)' }),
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

function setAttr(el, name, value) {
  if (typeof el.setAttribute === 'function') {
    el.setAttribute(name, String(value));
  }
}

function makeSection(doc, name, headingText) {
  const section = makeEl(doc, 'section', `parity-group-loot-section parity-group-loot-${name}`);
  setData(section, 'section', name);
  const heading = makeEl(doc, 'h3', 'parity-group-loot-heading', headingText);
  const body = makeEl(doc, 'div', 'parity-group-loot-body');
  section.appendChild(heading);
  section.appendChild(body);
  return { section, body };
}

function formatRemaining(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  return `${Math.ceil(ms / 1000)}s`;
}

export function mountGroupLootPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onSetLootRule = typeof opts.onSetLootRule === 'function' ? opts.onSetLootRule : null;
  const onSetMasterLooter = typeof opts.onSetMasterLooter === 'function' ? opts.onSetMasterLooter : null;
  const onSetLeader = typeof opts.onSetLeader === 'function' ? opts.onSetLeader : null;
  const onToggleLotteryItem = typeof opts.onToggleLotteryItem === 'function' ? opts.onToggleLotteryItem : null;
  const onSubmitLottery = typeof opts.onSubmitLottery === 'function' ? opts.onSubmitLottery : null;

  const root = makeEl(doc, 'div', 'parity-group-loot-panel');
  setData(root, 'parityFeature', 'group-loot');

  // Header & summary
  const summarySec = makeSection(doc, 'summary', 'Group & Loot');
  const groupTitle = makeEl(doc, 'div', 'parity-group-title', 'No active group');
  const groupMeta = makeEl(doc, 'div', 'parity-group-meta', 'Members: 0 / 8');
  setData(groupTitle, 'role', 'group-title');
  setData(groupMeta, 'role', 'group-meta');
  summarySec.body.appendChild(groupTitle);
  summarySec.body.appendChild(groupMeta);

  // Loot rule selector
  const ruleSec = makeSection(doc, 'loot-rule', 'Loot Rule');
  const ruleRow = makeEl(doc, 'div', 'parity-loot-rule-row');
  const ruleLabel = makeEl(doc, 'label', 'parity-loot-rule-label', 'Rule: ');
  const ruleSelect = makeEl(doc, 'select', 'parity-loot-rule-select');
  setData(ruleSelect, 'role', 'loot-rule-select');
  setAttr(ruleSelect, 'aria-label', 'Group loot rule');
  for (const optDef of LOOT_RULE_OPTIONS) {
    const opt = makeEl(doc, 'option', 'parity-loot-rule-option', optDef.label);
    opt.value = optDef.value;
    setAttr(opt, 'value', optDef.value);
    ruleSelect.appendChild(opt);
  }
  const ruleBadge = makeEl(doc, 'span', 'parity-loot-rule-badge', 'FF');
  setData(ruleBadge, 'role', 'loot-rule-badge');
  const masterLabel = makeEl(doc, 'div', 'parity-master-looter-label', 'Master Looter: none');
  setData(masterLabel, 'role', 'master-looter-label');

  ruleRow.appendChild(ruleLabel);
  ruleRow.appendChild(ruleSelect);
  ruleRow.appendChild(ruleBadge);
  ruleSec.body.appendChild(ruleRow);
  ruleSec.body.appendChild(masterLabel);

  // Roster & Leader/Master-Looter controls
  const rosterSec = makeSection(doc, 'roster', 'Group Roster');
  const rosterList = makeEl(doc, 'div', 'parity-group-roster-list');
  setData(rosterList, 'role', 'roster-list');
  rosterSec.body.appendChild(rosterList);

  // Loot lottery checklist
  const lotterySec = makeSection(doc, 'lottery', 'Loot Lottery');
  const lotteryList = makeEl(doc, 'div', 'parity-lottery-list');
  setData(lotteryList, 'role', 'lottery-list');
  lotterySec.body.appendChild(lotteryList);

  root.appendChild(summarySec.section);
  root.appendChild(ruleSec.section);
  root.appendChild(rosterSec.section);
  root.appendChild(lotterySec.section);

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  let dynamicCleanups = [];
  let destroyed = false;

  function clearDynamicListeners() {
    for (const cleanup of dynamicCleanups) {
      cleanup();
    }
    dynamicCleanups = [];
  }

  function listen(el, eventName, handler) {
    if (!el || typeof el.addEventListener !== 'function') return;
    el.addEventListener(eventName, handler);
    dynamicCleanups.push(() => {
      if (typeof el.removeEventListener === 'function') {
        el.removeEventListener(eventName, handler);
      }
    });
  }

  const handleRuleChange = () => {
    if (destroyed) return;
    const rule = String(ruleSelect.value ?? '').trim();
    if (!rule) return;
    if (runtime && typeof runtime.setLootRule === 'function') {
      runtime.setLootRule(rule);
    }
    if (onSetLootRule) onSetLootRule(rule);
  };

  if (typeof ruleSelect.addEventListener === 'function') {
    ruleSelect.addEventListener('change', handleRuleChange);
  }

  function renderRoster(snap) {
    clearNode(rosterList);
    const members = (Array.isArray(snap?.members) ? snap.members : []).filter((m) => m && typeof m === 'object');
    if (members.length === 0) {
      rosterList.appendChild(makeEl(doc, 'div', 'parity-empty', 'No group members'));
      return;
    }

    for (const member of members) {
      const memberId = String(member.id ?? member.key ?? '');
      const row = makeEl(doc, 'div', 'parity-group-member-row');
      setData(row, 'memberId', memberId);
      setData(row, 'leader', member.isLeader ? 'true' : 'false');
      setData(row, 'masterLooter', member.isMasterLooter ? 'true' : 'false');

      const info = makeEl(
        doc,
        'span',
        'parity-group-member-name',
        `${member.name ?? memberId} (Lv ${Number.isInteger(member.level) ? member.level : 1})`,
      );
      row.appendChild(info);

      if (member.isLeader) {
        const badge = makeEl(doc, 'span', 'parity-badge parity-badge-leader', 'Leader');
        setData(badge, 'role', 'leader-badge');
        row.appendChild(badge);
      }
      if (member.isMasterLooter) {
        const badge = makeEl(doc, 'span', 'parity-badge parity-badge-ml', 'ML');
        setData(badge, 'role', 'ml-badge');
        row.appendChild(badge);
      }

      const controls = makeEl(doc, 'span', 'parity-group-member-controls');

      const mlBtn = makeEl(
        doc,
        'button',
        'parity-btn parity-btn-set-ml',
        member.isMasterLooter ? 'Master Looter' : 'Set ML',
      );
      setAttr(mlBtn, 'type', 'button');
      setData(mlBtn, 'role', 'set-master-looter');
      setData(mlBtn, 'memberId', memberId);
      mlBtn.disabled = Boolean(member.isMasterLooter);
      listen(mlBtn, 'click', () => {
        if (destroyed) return;
        if (runtime && typeof runtime.setMasterLooter === 'function') {
          runtime.setMasterLooter(memberId);
        }
        if (onSetMasterLooter) onSetMasterLooter(memberId);
      });
      controls.appendChild(mlBtn);

      const leaderBtn = makeEl(
        doc,
        'button',
        'parity-btn parity-btn-set-leader',
        member.isLeader ? 'Leader' : 'Make Leader',
      );
      setAttr(leaderBtn, 'type', 'button');
      setData(leaderBtn, 'role', 'set-leader');
      setData(leaderBtn, 'memberId', memberId);
      leaderBtn.disabled = Boolean(member.isLeader);
      listen(leaderBtn, 'click', () => {
        if (destroyed) return;
        if (runtime && typeof runtime.applyMessage === 'function') {
          runtime.applyMessage({ type: 'GroupLeader', id: memberId, key: member.key ?? memberId });
        }
        if (onSetLeader) onSetLeader(memberId);
      });
      controls.appendChild(leaderBtn);

      row.appendChild(controls);
      rosterList.appendChild(row);
    }
  }

  function renderLotteries(snap) {
    clearNode(lotteryList);
    const lotteries = (Array.isArray(snap?.lotteries) ? snap.lotteries : []).filter((l) => l && typeof l === 'object');
    if (lotteries.length === 0) {
      lotteryList.appendChild(makeEl(doc, 'div', 'parity-empty', 'No active loot lotteries'));
      return;
    }

    for (const lottery of lotteries) {
      const containerId = String(lottery.containerId ?? '');
      const card = makeEl(doc, 'div', 'parity-lottery-card');
      setData(card, 'containerId', containerId);
      const status = lottery.submitted
        ? 'Submitted'
        : lottery.closed
          ? 'Closed'
          : lottery.expired
            ? 'Expired'
            : 'Open';
      setData(card, 'status', status.toLowerCase());

      const header = makeEl(
        doc,
        'div',
        'parity-lottery-header',
        `Container ${containerId} — ${status} (${formatRemaining(lottery.remainingMs)})`,
      );
      setData(header, 'role', 'lottery-header');
      card.appendChild(header);

      const itemsWrap = makeEl(doc, 'div', 'parity-lottery-items');
      const items = (Array.isArray(lottery.items) ? lottery.items : []).filter((it) => it && typeof it === 'object');
      const disabled = Boolean(lottery.submitted || lottery.closed || lottery.expired);

      if (items.length === 0) {
        itemsWrap.appendChild(makeEl(doc, 'div', 'parity-empty', 'No items'));
      } else {
        for (const item of items) {
          const itemId = String(item.id ?? item.key ?? '');
          const itemRow = makeEl(doc, 'label', 'parity-lottery-item');
          setData(itemRow, 'itemId', itemId);

          const checkbox = makeEl(doc, 'input', 'parity-lottery-checkbox');
          setAttr(checkbox, 'type', 'checkbox');
          setData(checkbox, 'role', 'lottery-item-checkbox');
          setData(checkbox, 'containerId', containerId);
          setData(checkbox, 'itemId', itemId);
          checkbox.checked = Boolean(item.selected);
          checkbox.disabled = disabled;

          listen(checkbox, 'change', () => {
            if (destroyed) return;
            const want = Boolean(checkbox.checked);
            if (runtime && typeof runtime.toggleLotteryItem === 'function') {
              runtime.toggleLotteryItem(containerId, itemId, want);
            }
            if (onToggleLotteryItem) onToggleLotteryItem(containerId, itemId, want);
          });

          const entrantsCount = Array.isArray(item.entrants) ? item.entrants.length : 0;
          const winnerText = item.winnerKey ? ` — Winner: ${item.winnerKey}` : '';
          const text = makeEl(
            doc,
            'span',
            'parity-lottery-item-label',
            `${item.name ?? itemId} (${entrantsCount} want)${winnerText}`,
          );

          itemRow.appendChild(checkbox);
          itemRow.appendChild(text);
          itemsWrap.appendChild(itemRow);
        }
      }
      card.appendChild(itemsWrap);

      const submitBtn = makeEl(
        doc,
        'button',
        'parity-btn parity-btn-submit-lottery',
        lottery.submitted ? 'Submitted' : 'Submit Choice',
      );
      setAttr(submitBtn, 'type', 'button');
      setData(submitBtn, 'role', 'submit-lottery');
      setData(submitBtn, 'containerId', containerId);
      submitBtn.disabled = disabled;
      listen(submitBtn, 'click', () => {
        if (destroyed) return;
        if (runtime && typeof runtime.submitLotteryChoice === 'function') {
          runtime.submitLotteryChoice(containerId);
        }
        if (onSubmitLottery) onSubmitLottery(containerId);
      });
      card.appendChild(submitBtn);

      lotteryList.appendChild(card);
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const rawSnap = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : {});
    const snap = rawSnap && typeof rawSnap === 'object' ? rawSnap : {};
    clearDynamicListeners();

    const members = (Array.isArray(snap.members) ? snap.members : []).filter((m) => m && typeof m === 'object');
    const name = snap?.groupName ? snap.groupName : (snap?.groupId ? `Group ${snap.groupId}` : 'No active group');
    groupTitle.textContent = name;
    const levelPart = Number.isInteger(snap?.groupLevel) && snap.groupLevel > 0 ? ` • Level ${snap.groupLevel}` : '';
    groupMeta.textContent = `Members: ${members.length} / 8${levelPart}`;

    const lootRule = typeof snap?.lootRule === 'string' ? snap.lootRule : 'freeForAll';
    ruleSelect.value = lootRule;
    ruleBadge.textContent = typeof snap?.lootCode === 'string' ? snap.lootCode : 'FF';
    masterLabel.textContent = snap?.masterLooterId
      ? `Master Looter: ${snap.masterLooterId}`
      : 'Master Looter: none';

    renderRoster(snap);
    renderLotteries(snap);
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
    if (typeof ruleSelect.removeEventListener === 'function') {
      ruleSelect.removeEventListener('change', handleRuleChange);
    }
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
