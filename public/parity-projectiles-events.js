// Pure-DOM Live Projectiles, Client Events & WEAO Combat VFX inspector panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero imports,
// zero browser globals required at module import time.

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function fmtNum(value, digits = 2) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '0.00';
}

function fmtPct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0%';
  const clamped = Math.min(1, Math.max(0, value));
  return `${Math.round(clamped * 100)}%`;
}

function setDataAttr(el, key, attrName, value) {
  if (el.dataset) el.dataset[key] = value;
  if (typeof el.setAttribute === 'function') el.setAttribute(attrName, value);
}

function makeSection(doc, titleText, className, role) {
  const section = doc.createElement('section');
  section.className = className;
  if (role) setDataAttr(section, 'role', 'data-role', role);
  const heading = doc.createElement('h3');
  heading.textContent = titleText;
  section.appendChild(heading);
  return section;
}

function formatProjectileLine(proj) {
  if (!proj || typeof proj !== 'object' || Array.isArray(proj)) return 'unknown projectile';
  const label = proj.weaponObjectTemplateName || proj.type || 'projectile';
  const pos = proj.position && typeof proj.position === 'object' ? proj.position : { x: 0, y: 0, z: 0 };
  const route = proj.sourceId && proj.targetId && (proj.sourceId !== '0' || proj.targetId !== '0')
    ? ` ${proj.sourceId}->${proj.targetId}`
    : '';
  const remSec = typeof proj.remainingMs === 'number' && Number.isFinite(proj.remainingMs)
    ? `${fmtNum(proj.remainingMs / 1000, 2)}s`
    : '--';
  return `${label}${route} @ (${fmtNum(pos.x, 1)}, ${fmtNum(pos.y, 1)}, ${fmtNum(pos.z, 1)}) | ${fmtPct(proj.progress)} | ${fmtNum(proj.speed, 1)} m/s | rem ${remSec}`;
}

function formatWeaponDamage(weapon) {
  if (!weapon || typeof weapon !== 'object' || Array.isArray(weapon)) return '0-0';
  const hasMin = typeof weapon.minDamage === 'number' && Number.isFinite(weapon.minDamage);
  const hasMax = typeof weapon.maxDamage === 'number' && Number.isFinite(weapon.maxDamage);
  if (hasMin || hasMax) {
    return `${hasMin ? weapon.minDamage : 0}-${hasMax ? weapon.maxDamage : 0}`;
  }
  const elemVal = typeof weapon.elementalValue === 'number' && Number.isFinite(weapon.elementalValue)
    ? weapon.elementalValue
    : 0;
  return `elem +${elemVal}`;
}

function formatEventLine(ev) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return 'unknown event';
  const ts = typeof ev.timestampMs === 'number' && Number.isFinite(ev.timestampMs)
    ? `${Math.round(ev.timestampMs)}ms`
    : '0ms';
  if (ev.kind === 'event-object') {
    const hp = ev.hardpoint ? `:${ev.hardpoint}` : '';
    return `[${ts}] ${ev.eventName || ev.type} -> ${ev.objectId ?? '0'}${hp}`;
  }
  if (ev.kind === 'event-loc') {
    const loc = ev.location && typeof ev.location === 'object' ? ev.location : { x: 0, y: 0, z: 0 };
    const names = [ev.eventSourceName, ev.eventDestName].filter(Boolean).join(' -> ') || ev.type;
    const planet = ev.planet ? ` ${ev.planet}` : '';
    return `[${ts}] ${names}${planet} @ (${fmtNum(loc.x, 1)}, ${fmtNum(loc.y, 1)}, ${fmtNum(loc.z, 1)})`;
  }
  if (ev.kind === 'controller') {
    if (ev.code === 1094) {
      return `[${ts}] ${ev.type} (1094) actor=${ev.actorId ?? '0'} removed=${ev.removedCount ?? 0}`;
    }
    return `[${ts}] ${ev.type} (${ev.code}) actor=${ev.actorId ?? '0'} target=${ev.targetId ?? '0'}`;
  }
  return `[${ts}] ${ev.type || 'event'}`;
}

export function mountProjectilesEventsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountProjectilesEventsPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountProjectilesEventsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountProjectilesEventsPanel requires a runtime instance');
  }

  const listeners = [];
  let destroyed = false;

  function listen(target, event, handler) {
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  const el = doc.createElement('div');
  el.className = 'parity-projectiles-events-panel';
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'projectiles-events');

  // Header bar with summary stats and Clear Log button
  const header = doc.createElement('div');
  header.className = 'parity-proj-header';
  const title = doc.createElement('h2');
  title.className = 'parity-proj-title';
  title.textContent = 'Projectiles & Events';

  const summary = doc.createElement('span');
  summary.className = 'parity-proj-summary';
  setDataAttr(summary, 'role', 'data-role', 'summary');
  summary.textContent = '0 proj | 0 weao | 0 events';

  const clearBtn = doc.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'parity-proj-clear-btn';
  setDataAttr(clearBtn, 'role', 'data-role', 'clear-log');
  clearBtn.textContent = 'Clear Log';

  header.appendChild(title);
  header.appendChild(summary);
  header.appendChild(clearBtn);
  el.appendChild(header);

  listen(clearBtn, 'click', () => {
    if (destroyed || typeof runtime.clearLog !== 'function') return;
    runtime.clearLog();
  });

  // Combat target / slowdown status row
  const statusBar = doc.createElement('div');
  statusBar.className = 'parity-proj-targets';
  setDataAttr(statusBar, 'role', 'data-role', 'targets-summary');
  statusBar.textContent = 'Aim: 0 | Intended: 0 | Slowdowns: 0';
  el.appendChild(statusBar);

  // Active projectiles list
  const projSection = makeSection(
    doc,
    'Active Projectiles',
    'parity-proj-section',
    'projectiles-section',
  );
  const projEmpty = doc.createElement('div');
  projEmpty.className = 'parity-proj-empty';
  projEmpty.textContent = 'No active projectiles';
  const projList = doc.createElement('ul');
  projList.className = 'parity-proj-list';
  setDataAttr(projList, 'role', 'data-role', 'projectile-list');
  projSection.appendChild(projEmpty);
  projSection.appendChild(projList);
  el.appendChild(projSection);

  // WEAO weapon cards
  const weaponsSection = makeSection(
    doc,
    'WEAO Weapons',
    'parity-proj-weapons-section',
    'weapons-section',
  );
  const weaponsEmpty = doc.createElement('div');
  weaponsEmpty.className = 'parity-proj-empty';
  weaponsEmpty.textContent = 'No WEAO weapon profiles';
  const weaponsGrid = doc.createElement('div');
  weaponsGrid.className = 'parity-proj-weapons-grid';
  setDataAttr(weaponsGrid, 'role', 'data-role', 'weapon-cards');
  weaponsSection.appendChild(weaponsEmpty);
  weaponsSection.appendChild(weaponsGrid);
  el.appendChild(weaponsSection);

  // Event timeline log
  const eventsSection = makeSection(
    doc,
    'Event Timeline',
    'parity-proj-events-section',
    'events-section',
  );
  const eventsEmpty = doc.createElement('div');
  eventsEmpty.className = 'parity-proj-empty';
  eventsEmpty.textContent = 'No recorded events';
  const eventsList = doc.createElement('ul');
  eventsList.className = 'parity-proj-events-list';
  setDataAttr(eventsList, 'role', 'data-role', 'event-list');
  eventsSection.appendChild(eventsEmpty);
  eventsSection.appendChild(eventsList);
  el.appendChild(eventsSection);

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;

    const projectiles = (Array.isArray(snapshot.projectiles) ? snapshot.projectiles : []).filter(
      (p) => p && typeof p === 'object' && !Array.isArray(p),
    );
    const weapons = (Array.isArray(snapshot.weapons) ? snapshot.weapons : []).filter(
      (w) => w && typeof w === 'object' && !Array.isArray(w),
    );
    const events = (Array.isArray(snapshot.events) ? snapshot.events : []).filter(
      (e) => e && typeof e === 'object' && !Array.isArray(e),
    );
    const aimTargets = Array.isArray(snapshot.aimTargets) ? snapshot.aimTargets : [];
    const intendedTargets = Array.isArray(snapshot.intendedTargets) ? snapshot.intendedTargets : [];
    const slowDowns = Array.isArray(snapshot.slowDowns) ? snapshot.slowDowns : [];

    summary.textContent = `${projectiles.length} proj | ${weapons.length} weao | ${events.length} events`;
    statusBar.textContent = `Aim: ${aimTargets.length} | Intended: ${intendedTargets.length} | Slowdowns: ${slowDowns.length}`;

    // Projectiles
    clearChildren(projList);
    if (projectiles.length === 0) {
      projEmpty.hidden = false;
    } else {
      projEmpty.hidden = true;
      for (const proj of projectiles) {
        const li = doc.createElement('li');
        li.className = 'parity-proj-item';
        li.textContent = formatProjectileLine(proj);
        projList.appendChild(li);
      }
    }

    // WEAO weapon cards
    clearChildren(weaponsGrid);
    if (weapons.length === 0) {
      weaponsEmpty.hidden = false;
    } else {
      weaponsEmpty.hidden = true;
      for (const weapon of weapons) {
        const card = doc.createElement('article');
        card.className = 'parity-proj-weapon-card';
        setDataAttr(card, 'objectId', 'data-object-id', String(weapon.objectId ?? ''));

        const heading = doc.createElement('h4');
        heading.className = 'parity-proj-weapon-title';
        heading.textContent = weapon.objectName || weapon.appearanceData || `Weapon ${weapon.objectId}`;

        const statsLine = doc.createElement('div');
        statsLine.className = 'parity-proj-weapon-stats';
        statsLine.textContent = `id ${weapon.objectId} | dmg ${formatWeaponDamage(weapon)} | rng ${fmtNum(weapon.minRange, 1)}-${fmtNum(weapon.maxRange, 1)}m | spd ${fmtNum(weapon.speed, 2)} | elem ${weapon.element || 'none'} | acc ${weapon.accuracy ?? 0}`;

        card.appendChild(heading);
        card.appendChild(statsLine);
        weaponsGrid.appendChild(card);
      }
    }

    // Event timeline log
    clearChildren(eventsList);
    if (events.length === 0) {
      eventsEmpty.hidden = false;
    } else {
      eventsEmpty.hidden = true;
      for (const ev of events) {
        const li = doc.createElement('li');
        li.className = 'parity-proj-event-item';
        li.textContent = formatEventLine(ev);
        eventsList.appendChild(li);
      }
    }
  }

  container.appendChild(el);

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe(update)
    : () => {};

  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    for (const entry of listeners) {
      if (entry.target && typeof entry.target.removeEventListener === 'function') {
        entry.target.removeEventListener(entry.event, entry.handler);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
