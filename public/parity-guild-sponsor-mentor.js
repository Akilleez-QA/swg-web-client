// Pure-DOM Guild Sponsorship, Mentor/Apprentice Pairings & MOTD History panel.
// Zero unsafe markup sinks, zero dynamic code execution, pure browser-safe ESM,
// XSS-safe textContent rendering only.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'sponsorship', label: 'Sponsorship Queue' }),
  Object.freeze({ id: 'mentorship', label: 'Mentorship' }),
  Object.freeze({ id: 'motd', label: 'MOTD & History' }),
]);

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setDataAttr(el, key, attrName, value) {
  if (!el.dataset) el.dataset = {};
  el.dataset[key] = String(value);
  if (typeof el.setAttribute === 'function') {
    el.setAttribute(attrName, String(value));
  }
}

function formatDuration(ms) {
  const safeMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function formatNumber(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0;
  return String(n);
}

export function mountGuildSponsorMentorPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountGuildSponsorMentorPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountGuildSponsorMentorPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountGuildSponsorMentorPanel requires a runtime instance');
  }

  const staticListeners = [];
  let rowListeners = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'sponsorship';
  let lastSnapshot = null;

  function listen(target, event, handler, bucket = staticListeners) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    bucket.push({ target, event, handler });
  }

  function releaseListeners(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { target, event, handler } = bucket[i];
      if (typeof target?.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  function makeEl(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showStatus(text, isError = false) {
    statusEl.textContent = String(text ?? '');
    setDataAttr(statusEl, 'kind', 'data-kind', isError ? 'error' : 'ok');
  }

  function reportResult(res, okLabel) {
    if (!res || typeof res !== 'object') {
      showStatus(okLabel, false);
      return;
    }
    if (res.ok === false) {
      showStatus(res.error || res.code || 'Action rejected', true);
    } else {
      showStatus(okLabel, false);
    }
  }

  const el = makeEl('div', 'parity-guild-sponsor-mentor-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'guild-sponsor-mentor');

  // Header
  const header = makeEl('header', 'pgsm-header');
  const titleEl = makeEl('h2', 'pgsm-title', options.title || 'Guild Sponsorship & Mentorship');
  const badgeRow = makeEl('div', 'pgsm-badges');
  const rosterBadge = makeEl('span', 'pgsm-badge', '0 members');
  setDataAttr(rosterBadge, 'role', 'data-role', 'roster-badge');
  const pendingBadge = makeEl('span', 'pgsm-badge', '0 pending');
  setDataAttr(pendingBadge, 'role', 'data-role', 'pending-badge');
  const activePairsBadge = makeEl('span', 'pgsm-badge', '0 pairings');
  setDataAttr(activePairsBadge, 'role', 'data-role', 'pairings-badge');
  badgeRow.appendChild(rosterBadge);
  badgeRow.appendChild(pendingBadge);
  badgeRow.appendChild(activePairsBadge);
  header.appendChild(titleEl);
  header.appendChild(badgeRow);
  el.appendChild(header);

  const statusEl = makeEl('p', 'pgsm-status', 'Ready');
  setDataAttr(statusEl, 'role', 'data-role', 'status-message');
  setDataAttr(statusEl, 'kind', 'data-kind', 'ok');
  el.appendChild(statusEl);

  // Tab bar
  const tabBar = makeEl('div', 'pgsm-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = makeEl('button', 'pgsm-tab', def.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      syncTabs();
    });
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);

    const panel = makeEl('section', 'pgsm-panel');
    panel.setAttribute('role', 'tabpanel');
    setDataAttr(panel, 'panel', 'data-panel', def.id);
    tabPanels.set(def.id, panel);
  }
  el.appendChild(tabBar);

  function syncTabs() {
    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      setDataAttr(btn, 'active', 'data-active', selected ? 'true' : 'false');
    }
    for (const [id, panel] of tabPanels) {
      const selected = id === activeTab;
      panel.hidden = !selected;
      setDataAttr(panel, 'active', 'data-active', selected ? 'true' : 'false');
    }
  }

  // --- Tab 1: Sponsorship Queue ---
  const sponsorPanel = tabPanels.get('sponsorship');
  const appControls = makeEl('div', 'pgsm-controls');

  const appIdInput = makeEl('input', 'pgsm-input');
  appIdInput.setAttribute('type', 'text');
  appIdInput.setAttribute('placeholder', 'Applicant ID');
  setDataAttr(appIdInput, 'role', 'data-role', 'applicant-id-input');

  const appNameInput = makeEl('input', 'pgsm-input');
  appNameInput.setAttribute('type', 'text');
  appNameInput.setAttribute('placeholder', 'Display name');
  setDataAttr(appNameInput, 'role', 'data-role', 'applicant-name-input');

  const appProfInput = makeEl('input', 'pgsm-input');
  appProfInput.setAttribute('type', 'text');
  appProfInput.setAttribute('placeholder', 'Profession');
  setDataAttr(appProfInput, 'role', 'data-role', 'applicant-profession-input');

  const appNoteInput = makeEl('input', 'pgsm-input');
  appNoteInput.setAttribute('type', 'text');
  appNoteInput.setAttribute('placeholder', 'Sponsor note');
  setDataAttr(appNoteInput, 'role', 'data-role', 'applicant-note-input');

  const submitAppBtn = makeEl('button', 'pgsm-btn', 'Submit Application');
  submitAppBtn.setAttribute('type', 'button');
  setDataAttr(submitAppBtn, 'role', 'data-role', 'submit-application-btn');

  listen(submitAppBtn, 'click', () => {
    if (destroyed || typeof runtime.submitApplication !== 'function') return;
    const applicantId = String(appIdInput.value ?? '').trim();
    const applicantName = String(appNameInput.value ?? '').trim();
    const profession = String(appProfInput.value ?? '').trim();
    const note = String(appNoteInput.value ?? '').trim();
    const res = runtime.submitApplication({
      applicantId,
      applicantName: applicantName || applicantId,
      profession,
      note,
    });
    reportResult(res, `Application submitted for ${applicantId}`);
    if (res?.ok) {
      appIdInput.value = '';
      appNameInput.value = '';
      appProfInput.value = '';
      appNoteInput.value = '';
    }
  });

  appControls.appendChild(appIdInput);
  appControls.appendChild(appNameInput);
  appControls.appendChild(appProfInput);
  appControls.appendChild(appNoteInput);
  appControls.appendChild(submitAppBtn);

  const voterRow = makeEl('div', 'pgsm-controls');
  const voterLabel = makeEl('label', 'pgsm-label', 'Voter ID');
  const voterIdInput = makeEl('input', 'pgsm-input');
  voterIdInput.setAttribute('type', 'text');
  voterIdInput.setAttribute('placeholder', 'voter_id');
  voterIdInput.value = typeof options.defaultVoterId === 'string' ? options.defaultVoterId : '';
  setDataAttr(voterIdInput, 'role', 'data-role', 'voter-id-input');
  voterRow.appendChild(voterLabel);
  voterRow.appendChild(voterIdInput);

  const appListEl = makeEl('div', 'pgsm-list');
  setDataAttr(appListEl, 'role', 'data-role', 'application-list');

  sponsorPanel.appendChild(appControls);
  sponsorPanel.appendChild(voterRow);
  sponsorPanel.appendChild(appListEl);

  // --- Tab 2: Mentorship ---
  const mentorPanel = tabPanels.get('mentorship');
  const pairControls = makeEl('div', 'pgsm-controls');

  const mentorIdInput = makeEl('input', 'pgsm-input');
  mentorIdInput.setAttribute('type', 'text');
  mentorIdInput.setAttribute('placeholder', 'Mentor ID');
  setDataAttr(mentorIdInput, 'role', 'data-role', 'mentor-id-input');

  const apprenticeIdInput = makeEl('input', 'pgsm-input');
  apprenticeIdInput.setAttribute('type', 'text');
  apprenticeIdInput.setAttribute('placeholder', 'Apprentice ID');
  setDataAttr(apprenticeIdInput, 'role', 'data-role', 'apprentice-id-input');

  const pairBtn = makeEl('button', 'pgsm-btn', 'Pair Mentor');
  pairBtn.setAttribute('type', 'button');
  setDataAttr(pairBtn, 'role', 'data-role', 'pair-mentor-btn');

  listen(pairBtn, 'click', () => {
    if (destroyed || typeof runtime.pairMentor !== 'function') return;
    const mentorId = String(mentorIdInput.value ?? '').trim();
    const apprenticeId = String(apprenticeIdInput.value ?? '').trim();
    const res = runtime.pairMentor(mentorId, apprenticeId);
    reportResult(res, `Paired ${mentorId} with ${apprenticeId}`);
    if (res?.ok) {
      mentorIdInput.value = '';
      apprenticeIdInput.value = '';
    }
  });

  pairControls.appendChild(mentorIdInput);
  pairControls.appendChild(apprenticeIdInput);
  pairControls.appendChild(pairBtn);

  const pairListEl = makeEl('div', 'pgsm-list');
  setDataAttr(pairListEl, 'role', 'data-role', 'pairing-list');

  mentorPanel.appendChild(pairControls);
  mentorPanel.appendChild(pairListEl);

  // --- Tab 3: MOTD & History ---
  const motdPanel = tabPanels.get('motd');
  const currentMotdCard = makeEl('div', 'pgsm-motd-current');
  setDataAttr(currentMotdCard, 'role', 'data-role', 'current-motd');

  const motdControls = makeEl('div', 'pgsm-controls');
  const motdAuthorInput = makeEl('input', 'pgsm-input');
  motdAuthorInput.setAttribute('type', 'text');
  motdAuthorInput.setAttribute('placeholder', 'Author');
  setDataAttr(motdAuthorInput, 'role', 'data-role', 'motd-author-input');

  const motdTextInput = makeEl('input', 'pgsm-input');
  motdTextInput.setAttribute('type', 'text');
  motdTextInput.setAttribute('placeholder', 'Message of the Day');
  setDataAttr(motdTextInput, 'role', 'data-role', 'motd-text-input');

  const postMotdBtn = makeEl('button', 'pgsm-btn', 'Post MOTD');
  postMotdBtn.setAttribute('type', 'button');
  setDataAttr(postMotdBtn, 'role', 'data-role', 'post-motd-btn');

  listen(postMotdBtn, 'click', () => {
    if (destroyed || typeof runtime.postMotd !== 'function') return;
    const author = String(motdAuthorInput.value ?? '').trim();
    const text = String(motdTextInput.value ?? '').trim();
    const res = runtime.postMotd(author, text);
    reportResult(res, 'MOTD posted');
    if (res?.ok) {
      motdTextInput.value = '';
    }
  });

  motdControls.appendChild(motdAuthorInput);
  motdControls.appendChild(motdTextInput);
  motdControls.appendChild(postMotdBtn);

  const motdHistoryEl = makeEl('div', 'pgsm-list');
  setDataAttr(motdHistoryEl, 'role', 'data-role', 'motd-history-list');

  motdPanel.appendChild(currentMotdCard);
  motdPanel.appendChild(motdControls);
  motdPanel.appendChild(motdHistoryEl);

  for (const def of TAB_DEFS) {
    el.appendChild(tabPanels.get(def.id));
  }

  function renderApplications(applications) {
    clearChildren(appListEl);
    if (!Array.isArray(applications) || applications.length === 0) {
      appListEl.appendChild(makeEl('p', 'pgsm-empty', 'No sponsorship applications.'));
      return;
    }

    for (let i = 0; i < applications.length; i += 1) {
      const app = applications[i];
      if (!app || typeof app !== 'object') continue;
      const row = makeEl('article', 'pgsm-row');
      setDataAttr(row, 'appId', 'data-app-id', app.appId);
      setDataAttr(row, 'status', 'data-status', app.status);

      const heading = makeEl(
        'div',
        'pgsm-row-title',
        `${app.applicantName} (${app.applicantId})`,
      );
      const meta = makeEl(
        'div',
        'pgsm-row-meta',
        `${app.status} | Votes: ${app.approveCount}/${app.quorum} approve, ${app.rejectCount} reject | ${formatDuration(app.remainingMs)} left`,
      );
      row.appendChild(heading);
      row.appendChild(meta);

      if (app.profession) {
        row.appendChild(makeEl('div', 'pgsm-row-sub', `Profession: ${app.profession}`));
      }
      if (app.note) {
        row.appendChild(makeEl('div', 'pgsm-row-note', app.note));
      }

      if (app.status === 'pending') {
        const actions = makeEl('div', 'pgsm-row-actions');
        const approveBtn = makeEl('button', 'pgsm-btn', 'Approve');
        approveBtn.setAttribute('type', 'button');
        setDataAttr(approveBtn, 'action', 'data-action', 'vote-approve');
        setDataAttr(approveBtn, 'appId', 'data-app-id', app.appId);

        const rejectBtn = makeEl('button', 'pgsm-btn', 'Reject');
        rejectBtn.setAttribute('type', 'button');
        setDataAttr(rejectBtn, 'action', 'data-action', 'vote-reject');
        setDataAttr(rejectBtn, 'appId', 'data-app-id', app.appId);

        listen(
          approveBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.voteApplication !== 'function') return;
            const voterId = String(voterIdInput.value ?? '').trim();
            const res = runtime.voteApplication(app.appId, voterId, true);
            reportResult(res, `Approved ballot cast for ${app.appId}`);
          },
          rowListeners,
        );
        listen(
          rejectBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.voteApplication !== 'function') return;
            const voterId = String(voterIdInput.value ?? '').trim();
            const res = runtime.voteApplication(app.appId, voterId, false);
            reportResult(res, `Reject ballot cast for ${app.appId}`);
          },
          rowListeners,
        );

        actions.appendChild(approveBtn);
        actions.appendChild(rejectBtn);
        row.appendChild(actions);
      }

      appListEl.appendChild(row);
    }
  }

  function renderPairings(pairings) {
    clearChildren(pairListEl);
    if (!Array.isArray(pairings) || pairings.length === 0) {
      pairListEl.appendChild(makeEl('p', 'pgsm-empty', 'No mentor/apprentice pairings.'));
      return;
    }

    for (let i = 0; i < pairings.length; i += 1) {
      const pair = pairings[i];
      if (!pair || typeof pair !== 'object') continue;
      const row = makeEl('article', 'pgsm-row');
      setDataAttr(row, 'pairId', 'data-pair-id', pair.pairId);
      setDataAttr(row, 'status', 'data-status', pair.status);

      const heading = makeEl(
        'div',
        'pgsm-row-title',
        `${pair.mentorId} -> ${pair.apprenticeId}`,
      );
      const pct = Math.max(0, Math.min(100, Math.round((pair.progressRatio || 0) * 100)));
      const meta = makeEl(
        'div',
        'pgsm-row-meta',
        `${pair.status} | ${formatNumber(pair.totalXp)}/${formatNumber(pair.graduationXp)} XP (${pct}%) | Bonus +${formatNumber(pair.bonusXp)} XP (${pair.xpBonusMultiplier}x)`,
      );

      const bar = makeEl('div', 'pgsm-progress');
      const fill = makeEl('div', 'pgsm-progress-fill');
      if (fill.style) fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      row.appendChild(heading);
      row.appendChild(meta);
      row.appendChild(bar);

      if (pair.status === 'active') {
        const actions = makeEl('div', 'pgsm-row-actions');
        const xpInput = makeEl('input', 'pgsm-input pgsm-input-sm');
        xpInput.setAttribute('type', 'number');
        xpInput.setAttribute('placeholder', 'XP');
        xpInput.value = '200';
        setDataAttr(xpInput, 'role', 'data-role', 'session-xp-input');

        const sessionBtn = makeEl('button', 'pgsm-btn', 'Log Session');
        sessionBtn.setAttribute('type', 'button');
        setDataAttr(sessionBtn, 'action', 'data-action', 'log-session');
        setDataAttr(sessionBtn, 'pairId', 'data-pair-id', pair.pairId);

        const unpairBtn = makeEl('button', 'pgsm-btn', 'Unpair');
        unpairBtn.setAttribute('type', 'button');
        setDataAttr(unpairBtn, 'action', 'data-action', 'unpair-mentor');
        setDataAttr(unpairBtn, 'pairId', 'data-pair-id', pair.pairId);

        listen(
          sessionBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.recordMentorSession !== 'function') return;
            const xp = Number(xpInput.value);
            const res = runtime.recordMentorSession(pair.pairId, xp);
            reportResult(
              res,
              res?.graduated
                ? `${pair.apprenticeId} graduated!`
                : `Logged session for ${pair.pairId}`,
            );
          },
          rowListeners,
        );
        listen(
          unpairBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.unpairMentor !== 'function') return;
            const res = runtime.unpairMentor(pair.pairId);
            reportResult(res, `Unpaired ${pair.pairId}`);
          },
          rowListeners,
        );

        actions.appendChild(xpInput);
        actions.appendChild(sessionBtn);
        actions.appendChild(unpairBtn);
        row.appendChild(actions);
      }

      pairListEl.appendChild(row);
    }
  }

  function renderMotd(currentMotd, motdHistory) {
    clearChildren(currentMotdCard);
    if (currentMotd && typeof currentMotd === 'object') {
      currentMotdCard.appendChild(makeEl('div', 'pgsm-motd-label', 'Current MOTD'));
      currentMotdCard.appendChild(makeEl('div', 'pgsm-motd-text', currentMotd.text));
      currentMotdCard.appendChild(
        makeEl('div', 'pgsm-row-meta', `By ${currentMotd.author} at ${currentMotd.postedAtMs} ms`),
      );
    } else {
      currentMotdCard.appendChild(makeEl('p', 'pgsm-empty', 'No active MOTD.'));
    }

    clearChildren(motdHistoryEl);
    if (!Array.isArray(motdHistory) || motdHistory.length === 0) {
      motdHistoryEl.appendChild(makeEl('p', 'pgsm-empty', 'No MOTD history entries.'));
      return;
    }

    for (let i = 0; i < motdHistory.length; i += 1) {
      const entry = motdHistory[i];
      if (!entry || typeof entry !== 'object') continue;
      const row = makeEl('article', 'pgsm-row');
      setDataAttr(row, 'motdId', 'data-motd-id', entry.id);
      row.appendChild(makeEl('div', 'pgsm-row-title', entry.text));
      row.appendChild(
        makeEl('div', 'pgsm-row-meta', `${entry.author} | ${entry.postedAtMs} ms`),
      );
      motdHistoryEl.appendChild(row);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    releaseListeners(rowListeners);

    const stats = snapshot.stats && typeof snapshot.stats === 'object' ? snapshot.stats : {};
    rosterBadge.textContent = `${stats.rosterCount ?? 0} members`;
    pendingBadge.textContent = `${stats.pendingApplications ?? 0} pending`;
    activePairsBadge.textContent = `${stats.activePairings ?? 0} pairings`;

    renderApplications(snapshot.applications);
    renderPairings(snapshot.pairings);
    renderMotd(snapshot.currentMotd ?? null, snapshot.motdHistory);
    syncTabs();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    releaseListeners(rowListeners);
    releaseListeners(staticListeners);
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    } else if (typeof container.removeChild === 'function') {
      try {
        container.removeChild(el);
      } catch {
        // Ignore if already detached.
      }
    }
    lastSnapshot = null;
  }

  syncTabs();
  container.appendChild(el);

  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
