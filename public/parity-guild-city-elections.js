// Pure-DOM Player City Mayoral Election, Ballot Tally & Term Governance panel.
// Zero unsafe markup sinks, zero dynamic code execution, pure browser-safe ESM,
// XSS-safe textContent rendering only.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'ballot-box', label: 'Ballot Box' }),
  Object.freeze({ id: 'citizens-candidates', label: 'Citizens & Candidates' }),
  Object.freeze({ id: 'term-history', label: 'Term History' }),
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

function formatPercent(ratio) {
  const r = typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : 0;
  const clamped = Math.max(0, Math.min(1, r));
  return `${Math.round(clamped * 100)}%`;
}

export function mountGuildCityElectionsPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountGuildCityElectionsPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountGuildCityElectionsPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountGuildCityElectionsPanel requires a runtime instance');
  }

  const staticListeners = [];
  let rowListeners = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'ballot-box';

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

  const el = makeEl('div', 'parity-guild-city-elections-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'guild-city-elections');

  // Header
  const header = makeEl('header', 'pgce-header');
  const titleEl = makeEl('h2', 'pgce-title', options.title || 'City Mayoral Elections');
  const badgeRow = makeEl('div', 'pgce-badges');

  const phaseBadge = makeEl('span', 'pgce-badge', 'open');
  setDataAttr(phaseBadge, 'role', 'data-role', 'phase-badge');
  const countdownBadge = makeEl('span', 'pgce-badge', '21d 0h');
  setDataAttr(countdownBadge, 'role', 'data-role', 'countdown-badge');
  const quorumBadge = makeEl('span', 'pgce-badge', '0/1 quorum');
  setDataAttr(quorumBadge, 'role', 'data-role', 'quorum-badge');
  const rankBadge = makeEl('span', 'pgce-badge', 'Rank 1 Outpost');
  setDataAttr(rankBadge, 'role', 'data-role', 'rank-badge');

  badgeRow.appendChild(phaseBadge);
  badgeRow.appendChild(countdownBadge);
  badgeRow.appendChild(quorumBadge);
  badgeRow.appendChild(rankBadge);
  header.appendChild(titleEl);
  header.appendChild(badgeRow);
  el.appendChild(header);

  // Status bar
  const statusEl = makeEl('div', 'pgce-status', '');
  setDataAttr(statusEl, 'role', 'data-role', 'status');
  el.appendChild(statusEl);

  // Tabs
  const tabBar = makeEl('nav', 'pgce-tabs');
  setDataAttr(tabBar, 'role', 'data-role', 'tablist');
  const tabButtons = new Map();

  for (let i = 0; i < TAB_DEFS.length; i += 1) {
    const def = TAB_DEFS[i];
    const btn = makeEl('button', 'pgce-tab', def.label);
    btn.type = 'button';
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      syncTabs();
    });
    tabButtons.set(def.id, btn);
    tabBar.appendChild(btn);
  }
  el.appendChild(tabBar);

  // Panels
  const ballotPanel = makeEl('section', 'pgce-panel');
  setDataAttr(ballotPanel, 'panel', 'data-panel', 'ballot-box');
  const rosterPanel = makeEl('section', 'pgce-panel');
  setDataAttr(rosterPanel, 'panel', 'data-panel', 'citizens-candidates');
  const historyPanel = makeEl('section', 'pgce-panel');
  setDataAttr(historyPanel, 'panel', 'data-panel', 'term-history');

  const panelMap = new Map([
    ['ballot-box', ballotPanel],
    ['citizens-candidates', rosterPanel],
    ['term-history', historyPanel],
  ]);

  function syncTabs() {
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      setDataAttr(btn, 'active', 'data-active', selected ? 'true' : 'false');
    }
    for (const [id, panel] of panelMap.entries()) {
      panel.hidden = id !== activeTab;
    }
  }

  // --- Tab 1: Ballot Box ---
  const summaryCard = makeEl('div', 'pgce-summary');
  setDataAttr(summaryCard, 'role', 'data-role', 'election-summary');
  ballotPanel.appendChild(summaryCard);

  const ballotControls = makeEl('div', 'pgce-controls');
  const voterInput = makeEl('input', 'pgce-input');
  voterInput.type = 'text';
  voterInput.placeholder = 'Voter citizen ID';
  setDataAttr(voterInput, 'role', 'data-role', 'voter-id-input');

  const closeBtn = makeEl('button', 'pgce-btn', 'Close Election');
  closeBtn.type = 'button';
  setDataAttr(closeBtn, 'role', 'data-role', 'close-election-btn');

  const certifyBtn = makeEl('button', 'pgce-btn', 'Certify Winner');
  certifyBtn.type = 'button';
  setDataAttr(certifyBtn, 'role', 'data-role', 'certify-winner-btn');

  listen(closeBtn, 'click', () => {
    if (destroyed || typeof runtime.closeElection !== 'function') return;
    const res = runtime.closeElection();
    reportResult(res, 'Election closed');
  });

  listen(certifyBtn, 'click', () => {
    if (destroyed || typeof runtime.certifyWinner !== 'function') return;
    const res = runtime.certifyWinner();
    reportResult(res, res?.term?.mayorName ? `Certified ${res.term.mayorName}` : 'Term certified');
  });

  ballotControls.appendChild(voterInput);
  ballotControls.appendChild(closeBtn);
  ballotControls.appendChild(certifyBtn);
  ballotPanel.appendChild(ballotControls);

  const standingsListEl = makeEl('div', 'pgce-list');
  setDataAttr(standingsListEl, 'role', 'data-role', 'standings-list');
  ballotPanel.appendChild(standingsListEl);

  // --- Tab 2: Citizens & Candidates ---
  const citizenForm = makeEl('div', 'pgce-controls');
  const citizenIdInput = makeEl('input', 'pgce-input');
  citizenIdInput.type = 'text';
  citizenIdInput.placeholder = 'Citizen ID';
  setDataAttr(citizenIdInput, 'role', 'data-role', 'citizen-id-input');

  const citizenNameInput = makeEl('input', 'pgce-input');
  citizenNameInput.type = 'text';
  citizenNameInput.placeholder = 'Display name';
  setDataAttr(citizenNameInput, 'role', 'data-role', 'citizen-name-input');

  const manifestoInput = makeEl('input', 'pgce-input');
  manifestoInput.type = 'text';
  manifestoInput.placeholder = 'Candidate manifesto';
  setDataAttr(manifestoInput, 'role', 'data-role', 'manifesto-input');

  const militiaInput = makeEl('input', 'pgce-checkbox');
  militiaInput.type = 'checkbox';
  setDataAttr(militiaInput, 'role', 'data-role', 'militia-checkbox');

  const registerBtn = makeEl('button', 'pgce-btn', 'Register Citizen');
  registerBtn.type = 'button';
  setDataAttr(registerBtn, 'role', 'data-role', 'register-citizen-btn');

  listen(registerBtn, 'click', () => {
    if (destroyed || typeof runtime.registerCitizen !== 'function') return;
    const id = String(citizenIdInput.value ?? '').trim();
    const name = String(citizenNameInput.value ?? '').trim();
    const militia = Boolean(militiaInput.checked);
    const res = runtime.registerCitizen(id, {
      name: name || id,
      militia,
      eligible: true,
    });
    reportResult(res, `Registered ${id}`);
  });

  citizenForm.appendChild(citizenIdInput);
  citizenForm.appendChild(citizenNameInput);
  citizenForm.appendChild(militiaInput);
  citizenForm.appendChild(manifestoInput);
  citizenForm.appendChild(registerBtn);
  rosterPanel.appendChild(citizenForm);

  const citizenListEl = makeEl('div', 'pgce-list');
  setDataAttr(citizenListEl, 'role', 'data-role', 'citizen-list');
  rosterPanel.appendChild(citizenListEl);

  // --- Tab 3: Term History ---
  const historyListEl = makeEl('div', 'pgce-list');
  setDataAttr(historyListEl, 'role', 'data-role', 'term-history-list');
  historyPanel.appendChild(historyListEl);

  el.appendChild(ballotPanel);
  el.appendChild(rosterPanel);
  el.appendChild(historyPanel);

  function renderBallotBox(snapshot) {
    clearChildren(summaryCard);
    const cycle = snapshot.cycle && typeof snapshot.cycle === 'object' ? snapshot.cycle : {};
    const quorum = snapshot.quorum && typeof snapshot.quorum === 'object' ? snapshot.quorum : {};
    const upkeep = snapshot.upkeep && typeof snapshot.upkeep === 'object' ? snapshot.upkeep : {};

    summaryCard.appendChild(
      makeEl(
        'div',
        'pgce-row-title',
        `${snapshot.cityName ?? 'City'} (${snapshot.planet ?? 'tatooine'}) - Term #${snapshot.termNumber ?? 1}`,
      ),
    );
    summaryCard.appendChild(
      makeEl(
        'div',
        'pgce-row-meta',
        `Incumbent: ${snapshot.incumbentId ?? 'None'} | Phase: ${snapshot.phase ?? 'open'} | Remaining: ${formatDuration(cycle.remainingMs)}`,
      ),
    );
    summaryCard.appendChild(
      makeEl(
        'div',
        'pgce-row-meta',
        `Quorum: ${quorum.totalBallots ?? 0}/${quorum.requiredQuorum ?? 1} (${quorum.met ? 'MET' : 'PENDING'}, turnout ${formatPercent(quorum.turnoutRatio)})`,
      ),
    );
    summaryCard.appendChild(
      makeEl(
        'div',
        'pgce-row-meta',
        `Upkeep: Rank ${upkeep.cityRank ?? 1} ${upkeep.rankName ?? 'Outpost'} | Citizens ${upkeep.totalCitizens ?? 0}/${upkeep.minCitizens ?? 0} | Treasury ${upkeep.treasuryCredits ?? 0}/${upkeep.minUpkeepCredits ?? 0} (${upkeep.allMet ? 'OK' : 'AT RISK'})`,
      ),
    );

    if (snapshot.tieBreakReason && snapshot.tieBreakReason !== 'none') {
      summaryCard.appendChild(
        makeEl('div', 'pgce-row-meta', `Tie-breaker active: ${snapshot.tieBreakReason}`),
      );
    }

    if (snapshot.electionResult && typeof snapshot.electionResult === 'object') {
      const r = snapshot.electionResult;
      summaryCard.appendChild(
        makeEl(
          'div',
          'pgce-row-meta',
          `Closed result: ${r.winnerName ?? 'No winner'} (${r.winnerVotes ?? 0} votes, quorum ${r.quorumMet ? 'met' : 'not met'}, reason: ${r.reason ?? 'manual'})`,
        ),
      );
    }

    clearChildren(standingsListEl);
    const candidates = Array.isArray(snapshot.candidates) ? snapshot.candidates : [];
    if (candidates.length === 0) {
      standingsListEl.appendChild(makeEl('p', 'pgce-empty', 'No candidates declared for this term.'));
      return;
    }

    for (let i = 0; i < candidates.length; i += 1) {
      const cand = candidates[i];
      if (!cand || typeof cand !== 'object') continue;
      const row = makeEl('article', 'pgce-row');
      setDataAttr(row, 'candidateId', 'data-candidate-id', cand.candidateId);

      const label = `#${cand.rank ?? i + 1} ${cand.name ?? cand.candidateId}${cand.isIncumbent ? ' [Incumbent]' : ''}`;
      row.appendChild(makeEl('div', 'pgce-row-title', label));
      row.appendChild(
        makeEl(
          'div',
          'pgce-row-meta',
          `Votes: ${cand.votes ?? 0} (${formatPercent(cand.voteShare)}) | Declared: ${cand.declaredAtMs ?? 0} ms`,
        ),
      );
      if (cand.manifesto) {
        row.appendChild(makeEl('div', 'pgce-row-body', cand.manifesto));
      }

      if (snapshot.phase === 'open') {
        const voteBtn = makeEl('button', 'pgce-btn', 'Vote');
        voteBtn.type = 'button';
        setDataAttr(voteBtn, 'action', 'data-action', 'cast-ballot');
        setDataAttr(voteBtn, 'candidateId', 'data-candidate-id', cand.candidateId);
        listen(
          voteBtn,
          'click',
          () => {
            if (destroyed || typeof runtime.castBallot !== 'function') return;
            const voterId = String(voterInput.value ?? '').trim();
            const res = runtime.castBallot(voterId, cand.candidateId);
            reportResult(res, `${voterId} voted for ${cand.name ?? cand.candidateId}`);
          },
          rowListeners,
        );
        row.appendChild(voteBtn);
      }

      standingsListEl.appendChild(row);
    }
  }

  function renderCitizens(snapshot) {
    clearChildren(citizenListEl);
    const citizens = Array.isArray(snapshot.citizens) ? snapshot.citizens : [];
    if (citizens.length === 0) {
      citizenListEl.appendChild(makeEl('p', 'pgce-empty', 'No citizens registered.'));
      return;
    }

    for (let i = 0; i < citizens.length; i += 1) {
      const c = citizens[i];
      if (!c || typeof c !== 'object') continue;
      const row = makeEl('article', 'pgce-row');
      setDataAttr(row, 'citizenId', 'data-citizen-id', c.citizenId);

      const tags = [];
      tags.push(c.eligible ? 'Eligible' : 'Ineligible');
      if (c.militia) tags.push('Militia');
      if (c.isIncumbent) tags.push('Incumbent');
      if (c.isCandidate) tags.push('Candidate');
      if (c.hasVoted) tags.push(`Voted: ${c.votedCandidateId}`);

      row.appendChild(makeEl('div', 'pgce-row-title', `${c.name ?? c.citizenId} (${c.citizenId})`));
      row.appendChild(makeEl('div', 'pgce-row-meta', tags.join(' | ')));

      const actions = makeEl('div', 'pgce-row-actions');
      if (snapshot.phase === 'open' && c.eligible) {
        if (!c.isCandidate) {
          const declareBtn = makeEl('button', 'pgce-btn', 'Declare Candidate');
          declareBtn.type = 'button';
          setDataAttr(declareBtn, 'action', 'data-action', 'declare-candidate');
          setDataAttr(declareBtn, 'citizenId', 'data-citizen-id', c.citizenId);
          listen(
            declareBtn,
            'click',
            () => {
              if (destroyed || typeof runtime.declareCandidate !== 'function') return;
              const manifesto = String(manifestoInput.value ?? '').trim();
              const res = runtime.declareCandidate(c.citizenId, { manifesto });
              reportResult(res, `${c.name ?? c.citizenId} declared candidacy`);
            },
            rowListeners,
          );
          actions.appendChild(declareBtn);
        } else {
          const withdrawBtn = makeEl('button', 'pgce-btn', 'Withdraw');
          withdrawBtn.type = 'button';
          setDataAttr(withdrawBtn, 'action', 'data-action', 'withdraw-candidate');
          setDataAttr(withdrawBtn, 'citizenId', 'data-citizen-id', c.citizenId);
          listen(
            withdrawBtn,
            'click',
            () => {
              if (destroyed || typeof runtime.withdrawCandidate !== 'function') return;
              const res = runtime.withdrawCandidate(c.citizenId);
              reportResult(res, `${c.name ?? c.citizenId} withdrew`);
            },
            rowListeners,
          );
          actions.appendChild(withdrawBtn);
        }
      }

      const removeBtn = makeEl('button', 'pgce-btn', 'Unregister');
      removeBtn.type = 'button';
      setDataAttr(removeBtn, 'action', 'data-action', 'unregister-citizen');
      setDataAttr(removeBtn, 'citizenId', 'data-citizen-id', c.citizenId);
      listen(
        removeBtn,
        'click',
        () => {
          if (destroyed || typeof runtime.unregisterCitizen !== 'function') return;
          const res = runtime.unregisterCitizen(c.citizenId);
          reportResult(res, `Unregistered ${c.citizenId}`);
        },
        rowListeners,
      );
      actions.appendChild(removeBtn);

      row.appendChild(actions);
      citizenListEl.appendChild(row);
    }
  }

  function renderHistory(snapshot) {
    clearChildren(historyListEl);
    const history = Array.isArray(snapshot.termHistory) ? snapshot.termHistory : [];
    if (history.length === 0) {
      historyListEl.appendChild(makeEl('p', 'pgce-empty', 'No certified terms archived yet.'));
      return;
    }

    for (let i = 0; i < history.length; i += 1) {
      const term = history[i];
      if (!term || typeof term !== 'object') continue;
      const row = makeEl('article', 'pgce-row');
      setDataAttr(row, 'termNumber', 'data-term-number', term.termNumber);

      row.appendChild(
        makeEl(
          'div',
          'pgce-row-title',
          `Term #${term.termNumber ?? i + 1}: ${term.mayorName ?? term.mayorId ?? 'Vacant'} (${term.outcome ?? 'certified'})`,
        ),
      );
      row.appendChild(
        makeEl(
          'div',
          'pgce-row-meta',
          `Votes: ${term.votes ?? 0}/${term.totalBallots ?? 0} | Quorum: ${term.quorumMet ? 'met' : 'not met'} | Tie-break: ${term.tieBreakReason ?? 'none'} | Rank ${term.cityRank ?? 1} upkeep ${term.upkeepMet ? 'OK' : 'AT RISK'} | Certified: ${term.certifiedAtMs ?? 0} ms`,
        ),
      );
      historyListEl.appendChild(row);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    releaseListeners(rowListeners);

    const cycle = snapshot.cycle && typeof snapshot.cycle === 'object' ? snapshot.cycle : {};
    const quorum = snapshot.quorum && typeof snapshot.quorum === 'object' ? snapshot.quorum : {};
    const upkeep = snapshot.upkeep && typeof snapshot.upkeep === 'object' ? snapshot.upkeep : {};

    phaseBadge.textContent = String(snapshot.phase ?? 'open');
    countdownBadge.textContent = formatDuration(cycle.remainingMs);
    quorumBadge.textContent = `${quorum.totalBallots ?? 0}/${quorum.requiredQuorum ?? 1} quorum`;
    rankBadge.textContent = `Rank ${upkeep.cityRank ?? 1} ${upkeep.rankName ?? 'Outpost'}`;

    renderBallotBox(snapshot);
    renderCitizens(snapshot);
    renderHistory(snapshot);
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
