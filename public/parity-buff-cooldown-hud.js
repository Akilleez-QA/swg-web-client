// Pure-DOM compact Buff Display, Debuff/DoT, Cooldown & State Alerts HUD strip.
// Uses only safe DOM creation and textContent assignment; zero external deps.

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function formatSeconds(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  return `${(ms / 1000).toFixed(1)}s`;
}

function clampPercent(fraction) {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return 0;
  if (fraction <= 0) return 0;
  if (fraction >= 1) return 100;
  return Math.round(fraction * 1000) / 10;
}

function formatBuffText(entry) {
  const name = typeof entry?.name === 'string' && entry.name ? entry.name : String(entry?.id ?? '');
  const stacks = Number.isInteger(entry?.stacks) && entry.stacks > 1 ? ` x${entry.stacks}` : '';
  const dot = entry?.dotType ? ` [${entry.dotType}]` : '';
  const dmg =
    typeof entry?.damagePerTick === 'number' && Number.isFinite(entry.damagePerTick) && entry.damagePerTick > 0
      ? ` ${entry.damagePerTick}/t`
      : '';
  const rem = formatSeconds(entry?.remainingMs);
  return `${name}${dot}${stacks}${dmg}${rem ? ` (${rem})` : ''}`;
}

export function mountBuffCooldownHudPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('mountBuffCooldownHudPanel requires a container element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountBuffCooldownHudPanel requires a DOM document');
  }

  const root = makeEl(doc, 'section', 'parity-bcd-hud');
  setData(root, 'parityFeature', 'buff-cooldown-hud');
  root.setAttribute('data-parity-feature', 'buff-cooldown-hud');
  root.setAttribute('aria-label', options.title || 'Buffs, Debuffs & Cooldowns');

  // --- Row 1: Buffs ---
  const buffsSection = makeEl(doc, 'div', 'parity-bcd-section parity-bcd-buffs');
  setData(buffsSection, 'section', 'buffs');
  const buffsLabel = makeEl(doc, 'span', 'parity-bcd-label', 'Buffs');
  const buffsRow = makeEl(doc, 'ul', 'parity-bcd-row parity-bcd-buff-row');
  setData(buffsRow, 'role', 'buffs-row');
  buffsSection.appendChild(buffsLabel);
  buffsSection.appendChild(buffsRow);

  // --- Row 2: Debuffs / DoTs ---
  const debuffsSection = makeEl(doc, 'div', 'parity-bcd-section parity-bcd-debuffs');
  setData(debuffsSection, 'section', 'debuffs');
  const debuffsLabel = makeEl(doc, 'span', 'parity-bcd-label', 'Debuffs / DoTs');
  const debuffsRow = makeEl(doc, 'ul', 'parity-bcd-row parity-bcd-debuff-row');
  setData(debuffsRow, 'role', 'debuffs-row');
  debuffsSection.appendChild(debuffsLabel);
  debuffsSection.appendChild(debuffsRow);

  // --- Row 3: Cooldowns & GCD progress bars ---
  const cooldownsSection = makeEl(doc, 'div', 'parity-bcd-section parity-bcd-cooldowns');
  setData(cooldownsSection, 'section', 'cooldowns');
  const cooldownsLabel = makeEl(doc, 'span', 'parity-bcd-label', 'Cooldowns');
  const gcdWrap = makeEl(doc, 'div', 'parity-bcd-gcd');
  setData(gcdWrap, 'role', 'gcd-bar');
  const gcdText = makeEl(doc, 'span', 'parity-bcd-gcd-label', 'GCD: Ready');
  const gcdTrack = makeEl(doc, 'div', 'parity-bcd-bar-track');
  const gcdFill = makeEl(doc, 'div', 'parity-bcd-bar-fill parity-bcd-gcd-fill');
  gcdTrack.appendChild(gcdFill);
  gcdWrap.appendChild(gcdText);
  gcdWrap.appendChild(gcdTrack);

  const cooldownsRow = makeEl(doc, 'div', 'parity-bcd-cooldown-list');
  setData(cooldownsRow, 'role', 'cooldowns-row');
  cooldownsSection.appendChild(cooldownsLabel);
  cooldownsSection.appendChild(gcdWrap);
  cooldownsSection.appendChild(cooldownsRow);

  // --- Row 4: Active State pills ---
  const statesSection = makeEl(doc, 'div', 'parity-bcd-section parity-bcd-states');
  setData(statesSection, 'section', 'states');
  const statesLabel = makeEl(doc, 'span', 'parity-bcd-label', 'States');
  const statesRow = makeEl(doc, 'div', 'parity-bcd-row parity-bcd-state-row');
  setData(statesRow, 'role', 'states-row');
  statesSection.appendChild(statesLabel);
  statesSection.appendChild(statesRow);

  root.appendChild(buffsSection);
  root.appendChild(debuffsSection);
  root.appendChild(cooldownsSection);
  root.appendChild(statesSection);
  container.appendChild(root);

  let destroyed = false;
  let unsubscribe = null;

  function renderBuffList(targetRow, entries, kindFallback) {
    clearNode(targetRow);
    const list = Array.isArray(entries) ? entries : [];
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const kind = entry.kind === 'debuff' ? 'debuff' : kindFallback;
      const cls = entry.dotType
        ? `parity-bcd-chip parity-bcd-${kind} parity-bcd-dot parity-bcd-dot-${entry.dotType}`
        : `parity-bcd-chip parity-bcd-${kind}`;
      const li = makeEl(doc, 'li', cls, formatBuffText(entry));
      setData(li, 'buffId', entry.id ?? '');
      setData(li, 'kind', kind);
      setData(li, 'stacks', Number.isInteger(entry.stacks) ? entry.stacks : 1);
      setData(li, 'blinking', entry.blinking ? 'true' : 'false');
      if (entry.dotType) setData(li, 'dotType', entry.dotType);
      targetRow.appendChild(li);
    }
  }

  function renderCooldownItem(cd) {
    const item = makeEl(doc, 'div', 'parity-bcd-cooldown-item');
    const remText = formatSeconds(cd.effectiveRemainingMs ?? cd.remainingMs);
    const baseLabel = typeof cd.label === 'string' && cd.label ? cd.label : String(cd.key ?? 'cmd');
    const suffix = cd.blockedByGlobal ? ' [GCD]' : '';
    const title = makeEl(doc, 'span', 'parity-bcd-cooldown-label', `${baseLabel}${suffix} ${remText}`.trim());
    const track = makeEl(doc, 'div', 'parity-bcd-bar-track');
    const fill = makeEl(doc, 'div', 'parity-bcd-bar-fill');
    const pct = clampPercent(cd.remainingFraction);
    if (fill.style) fill.style.width = `${pct}%`;
    track.appendChild(fill);
    item.appendChild(title);
    item.appendChild(track);
    setData(item, 'cmdKey', cd.key ?? '');
    if (cd.cmdHash !== null && cd.cmdHash !== undefined) {
      setData(item, 'cmdHash', cd.cmdHash);
    }
    if (cd.group !== null && cd.group !== undefined) {
      setData(item, 'group', cd.group);
    }
    setData(item, 'blockedByGlobal', cd.blockedByGlobal ? 'true' : 'false');
    setData(item, 'progressPercent', String(pct));
    return item;
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;

    // 1. Buffs row
    const buffs = Array.isArray(snapshot.buffs) ? snapshot.buffs : [];
    renderBuffList(buffsRow, buffs, 'buff');
    setData(buffsSection, 'count', buffs.length);

    // 2. Debuffs / DoTs row
    const debuffs = Array.isArray(snapshot.debuffs) ? snapshot.debuffs : [];
    renderBuffList(debuffsRow, debuffs, 'debuff');
    setData(debuffsSection, 'count', debuffs.length);
    const dotCount = Array.isArray(snapshot.dots)
      ? snapshot.dots.length
      : debuffs.filter((e) => e && e.dotType).length;
    setData(debuffsSection, 'dotCount', dotCount);

    // 3. Cooldowns & GCD
    const gcd = snapshot.globalCooldown ?? null;
    const gcdActive = Boolean(gcd && gcd.active);
    setData(gcdWrap, 'active', gcdActive ? 'true' : 'false');
    if (gcdActive) {
      const pct = clampPercent(gcd.remainingFraction);
      gcdText.textContent = `GCD: ${formatSeconds(gcd.remainingMs)}`;
      if (gcdFill.style) gcdFill.style.width = `${pct}%`;
    } else {
      gcdText.textContent = 'GCD: Ready';
      if (gcdFill.style) gcdFill.style.width = '0%';
    }

    clearNode(cooldownsRow);
    const cooldowns = Array.isArray(snapshot.cooldowns) ? snapshot.cooldowns : [];
    const groups = Array.isArray(snapshot.cooldownGroups) ? snapshot.cooldownGroups : [];
    for (const cd of cooldowns) {
      if (!cd || typeof cd !== 'object') continue;
      cooldownsRow.appendChild(renderCooldownItem(cd));
    }
    for (const grp of groups) {
      if (!grp || typeof grp !== 'object') continue;
      const item = renderCooldownItem(grp);
      setData(item, 'isGroup', 'true');
      cooldownsRow.appendChild(item);
    }
    setData(cooldownsSection, 'count', cooldowns.length + groups.length);

    // 4. Active State pills (posture + active state bits / alerts)
    clearNode(statesRow);
    if (snapshot.posture && typeof snapshot.posture.name === 'string') {
      const posturePill = makeEl(doc, 'span', 'parity-bcd-pill parity-bcd-posture', snapshot.posture.name);
      setData(posturePill, 'role', 'posture-pill');
      setData(posturePill, 'postureId', snapshot.posture.id ?? 0);
      statesRow.appendChild(posturePill);
    }

    const alerts = Array.isArray(snapshot.states?.alerts) ? snapshot.states.alerts : [];
    for (const entry of alerts) {
      if (!entry || typeof entry !== 'object') continue;
      const severity = typeof entry.severity === 'string' ? entry.severity : 'info';
      const pill = makeEl(
        doc,
        'span',
        `parity-bcd-pill parity-bcd-state parity-bcd-severity-${severity}`,
        entry.label ?? entry.name ?? '',
      );
      setData(pill, 'stateBit', entry.bit ?? '');
      setData(pill, 'stateName', entry.name ?? '');
      setData(pill, 'category', entry.category ?? 'status');
      setData(pill, 'severity', severity);
      setData(pill, 'alert', entry.alert ? 'true' : 'false');
      statesRow.appendChild(pill);
    }
    setData(statesSection, 'count', alerts.length);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  const initial = options.initialSnapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initial) {
    update(initial);
  }

  return Object.freeze({ el: root, update, destroy });
}
