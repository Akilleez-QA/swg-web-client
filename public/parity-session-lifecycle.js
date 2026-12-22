// Pure-DOM Login Session Lifecycle & Galaxy Heartbeat panel renderer.
// Zero unsafe markup sinks, zero dynamic code execution, zero imports,
// zero browser globals required at module import time.

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attrName = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attrName, String(value));
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function makeSection(doc, sectionKey, headingText) {
  const section = makeEl(doc, 'section', 'psl-section');
  setData(section, 'section', sectionKey);
  const heading = makeEl(doc, 'h3', 'psl-heading', headingText);
  const body = makeEl(doc, 'div', 'psl-body');
  section.appendChild(heading);
  section.appendChild(body);
  return { section, body };
}

function clampPct(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.round(Math.min(100, Math.max(0, value)));
}

function fmtMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--';
  return `${Math.round(value)} ms`;
}

function fmtDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '--';
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function mountSessionLifecyclePanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountSessionLifecyclePanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountSessionLifecyclePanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountSessionLifecyclePanel requires a runtime instance');
  }

  const bindings = [];
  let destroyed = false;
  let unsubscribe = null;

  function listen(node, event, handler) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bindings.push({ node, event, handler });
    }
  }

  const el = makeEl(doc, 'div', 'parity-session-lifecycle-panel');
  setData(el, 'parityFeature', 'session-lifecycle');

  // 1. Status header
  const header = makeEl(doc, 'header', 'psl-header');
  const title = makeEl(doc, 'h2', 'psl-title', options.title || 'Session Lifecycle');
  const stateBadge = makeEl(doc, 'span', 'psl-state-badge', 'disconnected');
  setData(stateBadge, 'role', 'fsm-state');
  const statusDetail = makeEl(doc, 'span', 'psl-status-detail', 'Idle');
  setData(statusDetail, 'role', 'status-detail');
  header.appendChild(title);
  header.appendChild(stateBadge);
  header.appendChild(statusDetail);
  el.appendChild(header);

  // 2. Action controls
  const actionsBar = makeEl(doc, 'div', 'psl-actions');
  const logoutBtn = makeEl(doc, 'button', 'psl-btn-logout', 'Logout');
  logoutBtn.type = 'button';
  setData(logoutBtn, 'role', 'btn-logout');

  const cancelBtn = makeEl(doc, 'button', 'psl-btn-cancel', 'Cancel');
  cancelBtn.type = 'button';
  setData(cancelBtn, 'role', 'btn-cancel-logout');

  const activityBtn = makeEl(doc, 'button', 'psl-btn-activity', 'Record Activity');
  activityBtn.type = 'button';
  setData(activityBtn, 'role', 'btn-record-activity');

  actionsBar.appendChild(logoutBtn);
  actionsBar.appendChild(cancelBtn);
  actionsBar.appendChild(activityBtn);
  el.appendChild(actionsBar);

  listen(logoutBtn, 'click', () => {
    if (destroyed || typeof runtime.requestLogout !== 'function') return;
    runtime.requestLogout();
  });

  listen(cancelBtn, 'click', () => {
    if (destroyed || typeof runtime.cancelLogout !== 'function') return;
    runtime.cancelLogout();
  });

  listen(activityBtn, 'click', () => {
    if (destroyed || typeof runtime.recordActivity !== 'function') return;
    runtime.recordActivity();
  });

  // 3. Redacted session/token summary
  const sessionSec = makeSection(doc, 'session', 'Session & Token');
  const tokenRow = makeEl(doc, 'p', 'psl-row', 'Token: [NONE]');
  setData(tokenRow, 'role', 'token-summary');
  const keyRow = makeEl(doc, 'p', 'psl-row', 'Session Key: [NONE]');
  setData(keyRow, 'role', 'session-key-summary');
  const accountRow = makeEl(doc, 'p', 'psl-row', 'Account: none');
  setData(accountRow, 'role', 'account-summary');
  const errorBanner = makeEl(doc, 'p', 'psl-error', '');
  setData(errorBanner, 'role', 'client-id-error');
  errorBanner.hidden = true;
  sessionSec.body.appendChild(tokenRow);
  sessionSec.body.appendChild(keyRow);
  sessionSec.body.appendChild(accountRow);
  sessionSec.body.appendChild(errorBanner);
  el.appendChild(sessionSec.section);

  // 4. Inactivity countdown bar
  const inactivitySec = makeSection(doc, 'inactivity', 'Inactivity Timer');
  const inactivityText = makeEl(doc, 'p', 'psl-row', 'Remaining: --');
  setData(inactivityText, 'role', 'inactivity-readout');
  const inactivityTrack = makeEl(doc, 'div', 'psl-bar-track');
  const inactivityBar = makeEl(doc, 'div', 'psl-bar-fill');
  setData(inactivityBar, 'role', 'inactivity-bar');
  inactivityTrack.appendChild(inactivityBar);
  inactivitySec.body.appendChild(inactivityText);
  inactivitySec.body.appendChild(inactivityTrack);
  el.appendChild(inactivitySec.section);

  // 5. Galaxy loop-time meter
  const loopSec = makeSection(doc, 'loop-times', 'Galaxy Heartbeat');
  const loopText = makeEl(doc, 'p', 'psl-row', 'Current: -- | Avg: -- | Max: --');
  setData(loopText, 'role', 'loop-readout');
  const loopTrack = makeEl(doc, 'div', 'psl-bar-track');
  const loopBar = makeEl(doc, 'div', 'psl-bar-fill');
  setData(loopBar, 'role', 'loop-bar');
  loopTrack.appendChild(loopBar);
  loopSec.body.appendChild(loopText);
  loopSec.body.appendChild(loopTrack);
  el.appendChild(loopSec.section);

  // 6. FSM transition log
  const logSec = makeSection(doc, 'transition-log', 'Transition Log');
  const logList = makeEl(doc, 'ul', 'psl-log-list');
  setData(logList, 'role', 'transition-log');
  logSec.body.appendChild(logList);
  el.appendChild(logSec.section);

  container.appendChild(el);

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;

    const state = typeof snapshot.state === 'string' ? snapshot.state : 'disconnected';
    stateBadge.textContent = state;
    setData(stateBadge, 'state', state);

    const logoutPending = Boolean(snapshot.logout?.pending);
    if (logoutPending) {
      statusDetail.textContent = `Logging out (${fmtDuration(snapshot.logout?.remainingMs)})`;
    } else if (snapshot.clientIdMismatch) {
      statusDetail.textContent = `Client ID mismatch (${snapshot.clientIdMismatch.serverId || 'server'})`;
    } else if (snapshot.lastCloseReason) {
      statusDetail.textContent = `Last close: ${snapshot.lastCloseReason}`;
    } else if (snapshot.connected) {
      statusDetail.textContent = 'Connected';
    } else {
      statusDetail.textContent = 'Idle';
    }

    logoutBtn.disabled = state === 'disconnected' || state === 'loggingOut';
    cancelBtn.disabled = state !== 'loggingOut';

    // Redacted session summary (never displays raw secret bytes/keys).
    const sess = snapshot.session && typeof snapshot.session === 'object' && !Array.isArray(snapshot.session)
      ? snapshot.session
      : {};
    const tokenDisplay = typeof sess.tokenDisplay === 'string' ? sess.tokenDisplay : '[NONE]';
    const keyDisplay = typeof sess.sessionKeyDisplay === 'string' ? sess.sessionKeyDisplay : '[NONE]';
    tokenRow.textContent = `Token: ${tokenDisplay}`;
    keyRow.textContent = `Session Key: ${keyDisplay}`;
    const userLabel = sess.username ? sess.username : 'none';
    const stationLabel = sess.stationId !== null && sess.stationId !== undefined ? String(sess.stationId) : '--';
    accountRow.textContent = `Account: ${userLabel} (station ${stationLabel})`;

    if (snapshot.clientIdMismatch && typeof snapshot.clientIdMismatch === 'object') {
      const m = snapshot.clientIdMismatch;
      errorBanner.hidden = false;
      errorBanner.textContent = `Client ID mismatch: server=${m.serverId || '--'} version=${m.serverApplicationVersion || '--'}`;
    } else if (snapshot.lastError && typeof snapshot.lastError === 'object') {
      errorBanner.hidden = false;
      errorBanner.textContent = `Error: ${snapshot.lastError.reason || snapshot.lastError.code || 'unknown'}`;
    } else {
      errorBanner.hidden = true;
      errorBanner.textContent = '';
    }

    // Inactivity countdown bar.
    const inact = snapshot.inactivity && typeof snapshot.inactivity === 'object' && !Array.isArray(snapshot.inactivity)
      ? snapshot.inactivity
      : {};
    const warning = Boolean(inact.warningActive);
    const pctRemaining = clampPct((inact.fractionRemaining ?? 0) * 100);
    setData(inactivityBar, 'warning', warning ? 'true' : 'false');
    setData(inactivityBar, 'percent', String(pctRemaining));
    if (inactivityBar.style) {
      inactivityBar.style.width = `${pctRemaining}%`;
    }
    const warnSuffix = inact.timedOut
      ? ' [TIMED OUT]'
      : (inact.serverReportedInactive ? ' [SERVER INACTIVE]' : (warning ? ' [WARNING]' : ''));
    inactivityText.textContent = `Remaining: ${fmtDuration(inact.remainingMs)} / ${fmtDuration(inact.timeoutMs)} (${pctRemaining}%)${warnSuffix}`;

    // Galaxy loop-time meter.
    const loop = snapshot.loopTimes && typeof snapshot.loopTimes === 'object' && !Array.isArray(snapshot.loopTimes)
      ? snapshot.loopTimes
      : {};
    const critMs = typeof loop.criticalThresholdMs === 'number' && Number.isFinite(loop.criticalThresholdMs) && loop.criticalThresholdMs > 0
      ? loop.criticalThresholdMs
      : 250;
    const loopPct = loop.currentFrameMs === null || loop.currentFrameMs === undefined
      ? 0
      : clampPct((loop.currentFrameMs / critMs) * 100);
    const loopStatus = typeof loop.status === 'string' ? loop.status : 'idle';
    setData(loopBar, 'status', loopStatus);
    setData(loopBar, 'percent', String(loopPct));
    if (loopBar.style) {
      loopBar.style.width = `${loopPct}%`;
    }
    loopText.textContent = `Current: ${fmtMs(loop.currentFrameMs)} | Avg: ${fmtMs(loop.avgFrameMs)} | Max: ${fmtMs(loop.maxFrameMs)} | Samples: ${loop.sampleCount ?? 0} [${loopStatus}]`;

    // FSM transition log (strictly textContent).
    clearChildren(logList);
    const logEntries = (Array.isArray(snapshot.transitionLog) ? snapshot.transitionLog : []).filter(
      (e) => e && typeof e === 'object' && !Array.isArray(e),
    );
    if (logEntries.length === 0) {
      logList.appendChild(makeEl(doc, 'li', 'psl-log-empty', 'No transitions yet.'));
    } else {
      for (let i = 0; i < logEntries.length; i += 1) {
        const entry = logEntries[i];
        const reasonPart = entry.reason ? ` — ${entry.reason}` : '';
        const line = `[${fmtMs(entry.atMs)}] ${entry.from} -> ${entry.to} (${entry.event})${reasonPart}`;
        logList.appendChild(makeEl(doc, 'li', 'psl-log-entry', line));
      }
    }
  }

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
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
    for (let i = 0; i < bindings.length; i += 1) {
      const { node, event, handler } = bindings[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bindings.length = 0;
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
