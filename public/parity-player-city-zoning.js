// Pure-DOM Player City Governance, Zoning, Elections & Tax Ledger tabbed panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero node:* imports,
// zero Buffer usage, zero browser globals required at module import time.

const TAB_DEFS = Object.freeze([
  Object.freeze({ id: 'overview-taxes', label: 'Overview & Taxes' }),
  Object.freeze({ id: 'citizens-militia', label: 'Citizens & Militia' }),
  Object.freeze({ id: 'elections', label: 'Elections' }),
  Object.freeze({ id: 'treasury', label: 'Treasury' }),
]);

const SPECIALIZATION_OPTIONS = Object.freeze([
  Object.freeze({ value: 'none', label: 'None' }),
  Object.freeze({ value: 'clone_lab', label: 'Clone Lab' }),
  Object.freeze({ value: 'entertainment_district', label: 'Entertainment District' }),
  Object.freeze({ value: 'improved_job_market', label: 'Improved Job Market' }),
  Object.freeze({ value: 'manufacturing_center', label: 'Manufacturing Center' }),
  Object.freeze({ value: 'medical_center', label: 'Medical Center' }),
  Object.freeze({ value: 'research_center', label: 'Research Center' }),
  Object.freeze({ value: 'sample_rich', label: 'Sample Rich' }),
  Object.freeze({ value: 'stronghold', label: 'Stronghold' }),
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
  return `${days}d ${hours}h ${minutes}m ${seconds}s`;
}

function formatCredits(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return `${n} cr`;
}

export function mountPlayerCityZoningPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountPlayerCityZoningPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountPlayerCityZoningPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountPlayerCityZoningPanel requires a runtime instance');
  }

  const listeners = [];
  let destroyed = false;
  let activeTab = TAB_DEFS.some((t) => t.id === options.initialTab)
    ? options.initialTab
    : 'overview-taxes';
  let lastSnapshot = null;

  function listen(target, event, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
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

  const el = makeEl('div', 'parity-player-city-zoning-panel');
  setDataAttr(el, 'parityFeature', 'data-parity-feature', 'player-city-zoning');

  // Header
  const header = makeEl('div', 'ppcz-header');
  const title = makeEl('h2', 'ppcz-title', 'Player City Governance');
  const cityBadge = makeEl('span', 'ppcz-city-badge', 'New Haven');
  setDataAttr(cityBadge, 'role', 'data-role', 'city-badge');
  const rankBadge = makeEl('span', 'ppcz-rank-badge', 'Rank 1 Outpost');
  setDataAttr(rankBadge, 'role', 'data-role', 'rank-badge');
  header.appendChild(title);
  header.appendChild(cityBadge);
  header.appendChild(rankBadge);
  el.appendChild(header);

  const statusEl = makeEl('p', 'ppcz-status', 'Ready');
  setDataAttr(statusEl, 'role', 'data-role', 'status-message');
  el.appendChild(statusEl);

  // Tab bar
  const tabBar = makeEl('div', 'ppcz-tabs');
  if (typeof tabBar.setAttribute === 'function') tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  const tabPanels = new Map();

  function applyTabState() {
    for (const def of TAB_DEFS) {
      const btn = tabButtons.get(def.id);
      const panel = tabPanels.get(def.id);
      const isSelected = def.id === activeTab;
      if (btn) {
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        }
        setDataAttr(btn, 'active', 'data-active', isSelected ? 'true' : 'false');
      }
      if (panel) {
        panel.hidden = !isSelected;
      }
    }
  }

  for (const def of TAB_DEFS) {
    const btn = makeEl('button', 'ppcz-tab-btn', def.label);
    btn.type = 'button';
    setDataAttr(btn, 'tab', 'data-tab', def.id);
    if (typeof btn.setAttribute === 'function') btn.setAttribute('role', 'tab');
    listen(btn, 'click', () => {
      if (destroyed) return;
      activeTab = def.id;
      applyTabState();
    });
    tabBar.appendChild(btn);
    tabButtons.set(def.id, btn);
  }
  el.appendChild(tabBar);

  // ---- Tab 1: Overview & Taxes ----
  const overviewPanel = makeEl('section', 'ppcz-tab-panel');
  setDataAttr(overviewPanel, 'tabPanel', 'data-tab-panel', 'overview-taxes');

  const overviewSummary = makeEl('p', 'ppcz-summary', '');
  setDataAttr(overviewSummary, 'role', 'data-role', 'overview-summary');
  overviewPanel.appendChild(overviewSummary);

  const mayorEl = makeEl('p', 'ppcz-mayor', 'Mayor: Vacant');
  setDataAttr(mayorEl, 'role', 'data-role', 'mayor-summary');
  overviewPanel.appendChild(mayorEl);

  const taxForm = makeEl('div', 'ppcz-tax-form');
  const taxInputs = {};
  for (const [key, labelText] of [
    ['property', 'Property Tax (%)'],
    ['sales', 'Sales Tax (%)'],
    ['income', 'Income Tax (cr)'],
    ['travel', 'Travel Tax (cr)'],
  ]) {
    const label = makeEl('label', 'ppcz-field', labelText);
    const input = makeEl('input', 'ppcz-input');
    input.type = 'number';
    input.value = '0';
    setDataAttr(input, 'role', 'data-role', `tax-input-${key}`);
    label.appendChild(input);
    taxForm.appendChild(label);
    taxInputs[key] = input;
  }

  const applyTaxesBtn = makeEl('button', 'ppcz-btn', 'Apply Taxes');
  applyTaxesBtn.type = 'button';
  setDataAttr(applyTaxesBtn, 'role', 'data-role', 'apply-taxes');
  listen(applyTaxesBtn, 'click', () => {
    if (destroyed || typeof runtime.setTaxRates !== 'function') return;
    const payload = {
      property: Number(taxInputs.property.value),
      sales: Number(taxInputs.sales.value),
      income: Number(taxInputs.income.value),
      travel: Number(taxInputs.travel.value),
    };
    const res = runtime.setTaxRates(payload);
    reportResult(res, 'Tax rates updated');
  });
  taxForm.appendChild(applyTaxesBtn);
  overviewPanel.appendChild(taxForm);

  const governanceRow = makeEl('div', 'ppcz-governance-row');
  const zoningBtn = makeEl('button', 'ppcz-btn', 'Enable Zoning');
  zoningBtn.type = 'button';
  setDataAttr(zoningBtn, 'role', 'data-role', 'toggle-zoning');
  listen(zoningBtn, 'click', () => {
    if (destroyed || typeof runtime.toggleZoning !== 'function') return;
    const next = !(lastSnapshot?.city?.zoningEnabled === true);
    const res = runtime.toggleZoning(next);
    reportResult(res, next ? 'Zoning enabled' : 'Zoning disabled');
  });
  governanceRow.appendChild(zoningBtn);

  const specSelect = makeEl('select', 'ppcz-select');
  setDataAttr(specSelect, 'role', 'data-role', 'spec-select');
  for (const spec of SPECIALIZATION_OPTIONS) {
    const opt = makeEl('option', '', spec.label);
    opt.value = spec.value;
    specSelect.appendChild(opt);
  }
  governanceRow.appendChild(specSelect);

  const applySpecBtn = makeEl('button', 'ppcz-btn', 'Set Specialization');
  applySpecBtn.type = 'button';
  setDataAttr(applySpecBtn, 'role', 'data-role', 'apply-spec');
  listen(applySpecBtn, 'click', () => {
    if (destroyed || typeof runtime.setSpecialization !== 'function') return;
    const res = runtime.setSpecialization(specSelect.value);
    reportResult(res, `Specialization set to ${specSelect.value}`);
  });
  governanceRow.appendChild(applySpecBtn);
  overviewPanel.appendChild(governanceRow);

  el.appendChild(overviewPanel);
  tabPanels.set('overview-taxes', overviewPanel);

  // ---- Tab 2: Citizens & Militia ----
  const citizensPanel = makeEl('section', 'ppcz-tab-panel');
  setDataAttr(citizensPanel, 'tabPanel', 'data-tab-panel', 'citizens-militia');

  const citizensSummary = makeEl('p', 'ppcz-summary', '0 citizens | 0 militia');
  setDataAttr(citizensSummary, 'role', 'data-role', 'citizens-summary');
  citizensPanel.appendChild(citizensSummary);

  const addCitizenRow = makeEl('div', 'ppcz-form-row');
  const citizenIdInput = makeEl('input', 'ppcz-input');
  citizenIdInput.type = 'text';
  setDataAttr(citizenIdInput, 'role', 'data-role', 'citizen-id-input');
  const citizenNameInput = makeEl('input', 'ppcz-input');
  citizenNameInput.type = 'text';
  setDataAttr(citizenNameInput, 'role', 'data-role', 'citizen-name-input');
  const militiaCheck = makeEl('input', 'ppcz-check');
  militiaCheck.type = 'checkbox';
  setDataAttr(militiaCheck, 'role', 'data-role', 'citizen-militia-check');
  const addCitizenBtn = makeEl('button', 'ppcz-btn', 'Add Citizen');
  addCitizenBtn.type = 'button';
  setDataAttr(addCitizenBtn, 'role', 'data-role', 'add-citizen');
  listen(addCitizenBtn, 'click', () => {
    if (destroyed || typeof runtime.upsertCitizen !== 'function') return;
    const res = runtime.upsertCitizen({
      id: citizenIdInput.value,
      name: citizenNameInput.value || citizenIdInput.value,
      isMilitia: Boolean(militiaCheck.checked),
    });
    reportResult(res, 'Citizen saved');
  });
  addCitizenRow.appendChild(citizenIdInput);
  addCitizenRow.appendChild(citizenNameInput);
  addCitizenRow.appendChild(militiaCheck);
  addCitizenRow.appendChild(addCitizenBtn);
  citizensPanel.appendChild(addCitizenRow);

  const citizensList = makeEl('ul', 'ppcz-list');
  setDataAttr(citizensList, 'role', 'data-role', 'citizens-list');
  citizensPanel.appendChild(citizensList);

  el.appendChild(citizensPanel);
  tabPanels.set('citizens-militia', citizensPanel);

  // ---- Tab 3: Elections ----
  const electionsPanel = makeEl('section', 'ppcz-tab-panel');
  setDataAttr(electionsPanel, 'tabPanel', 'data-tab-panel', 'elections');

  const electionSummary = makeEl('p', 'ppcz-summary', 'Cycle 1 | 0 votes');
  setDataAttr(electionSummary, 'role', 'data-role', 'election-summary');
  electionsPanel.appendChild(electionSummary);

  const lastWinnerEl = makeEl('p', 'ppcz-last-winner', 'Last winner: None');
  setDataAttr(lastWinnerEl, 'role', 'data-role', 'last-winner');
  electionsPanel.appendChild(lastWinnerEl);

  const nominateRow = makeEl('div', 'ppcz-form-row');
  const nominateInput = makeEl('input', 'ppcz-input');
  nominateInput.type = 'text';
  setDataAttr(nominateInput, 'role', 'data-role', 'nominate-input');
  const nominateBtn = makeEl('button', 'ppcz-btn', 'Nominate');
  nominateBtn.type = 'button';
  setDataAttr(nominateBtn, 'role', 'data-role', 'nominate-btn');
  listen(nominateBtn, 'click', () => {
    if (destroyed || typeof runtime.nominateCandidate !== 'function') return;
    const res = runtime.nominateCandidate(nominateInput.value);
    reportResult(res, 'Candidate nominated');
  });
  nominateRow.appendChild(nominateInput);
  nominateRow.appendChild(nominateBtn);
  electionsPanel.appendChild(nominateRow);

  const voterRow = makeEl('div', 'ppcz-form-row');
  const voterInput = makeEl('input', 'ppcz-input');
  voterInput.type = 'text';
  setDataAttr(voterInput, 'role', 'data-role', 'voter-id-input');
  voterRow.appendChild(makeEl('span', 'ppcz-label', 'Voter ID:'));
  voterRow.appendChild(voterInput);
  electionsPanel.appendChild(voterRow);

  const candidateList = makeEl('ul', 'ppcz-list');
  setDataAttr(candidateList, 'role', 'data-role', 'candidate-list');
  electionsPanel.appendChild(candidateList);

  el.appendChild(electionsPanel);
  tabPanels.set('elections', electionsPanel);

  // ---- Tab 4: Treasury ----
  const treasuryPanel = makeEl('section', 'ppcz-tab-panel');
  setDataAttr(treasuryPanel, 'tabPanel', 'data-tab-panel', 'treasury');

  const treasurySummary = makeEl('p', 'ppcz-summary', 'Balance: 0 cr');
  setDataAttr(treasurySummary, 'role', 'data-role', 'treasury-summary');
  treasuryPanel.appendChild(treasurySummary);

  const treasuryRow = makeEl('div', 'ppcz-form-row');
  const amountInput = makeEl('input', 'ppcz-input');
  amountInput.type = 'number';
  amountInput.value = '1000';
  setDataAttr(amountInput, 'role', 'data-role', 'treasury-amount-input');
  const reasonInput = makeEl('input', 'ppcz-input');
  reasonInput.type = 'text';
  reasonInput.value = 'Citizen donation';
  setDataAttr(reasonInput, 'role', 'data-role', 'treasury-reason-input');

  const depositBtn = makeEl('button', 'ppcz-btn', 'Deposit');
  depositBtn.type = 'button';
  setDataAttr(depositBtn, 'role', 'data-role', 'treasury-deposit');
  listen(depositBtn, 'click', () => {
    if (destroyed || typeof runtime.adjustTreasury !== 'function') return;
    const amt = Math.abs(Number(amountInput.value));
    const res = runtime.adjustTreasury(amt, reasonInput.value);
    reportResult(res, 'Treasury deposit recorded');
  });

  const withdrawBtn = makeEl('button', 'ppcz-btn', 'Withdraw');
  withdrawBtn.type = 'button';
  setDataAttr(withdrawBtn, 'role', 'data-role', 'treasury-withdraw');
  listen(withdrawBtn, 'click', () => {
    if (destroyed || typeof runtime.adjustTreasury !== 'function') return;
    const amt = -Math.abs(Number(amountInput.value));
    const res = runtime.adjustTreasury(amt, reasonInput.value);
    reportResult(res, 'Treasury withdrawal recorded');
  });

  treasuryRow.appendChild(amountInput);
  treasuryRow.appendChild(reasonInput);
  treasuryRow.appendChild(depositBtn);
  treasuryRow.appendChild(withdrawBtn);
  treasuryPanel.appendChild(treasuryRow);

  const ledgerList = makeEl('ul', 'ppcz-list');
  setDataAttr(ledgerList, 'role', 'data-role', 'ledger-list');
  treasuryPanel.appendChild(ledgerList);

  el.appendChild(treasuryPanel);
  tabPanels.set('treasury', treasuryPanel);

  function renderCitizens(citizens) {
    clearChildren(citizensList);
    if (!Array.isArray(citizens)) return;
    for (const c of citizens) {
      if (!c || typeof c !== 'object') continue;
      const li = makeEl('li', 'ppcz-list-item');
      setDataAttr(li, 'citizenId', 'data-citizen-id', c.id);
      const label = makeEl(
        'span',
        'ppcz-citizen-label',
        `${c.name} (${c.id}) [${c.role}]`,
      );
      setDataAttr(label, 'role', 'data-role', 'citizen-name');
      li.appendChild(label);

      const militiaBtn = makeEl('button', 'ppcz-btn-sm', c.isMilitia ? 'Demote Militia' : 'Make Militia');
      militiaBtn.type = 'button';
      setDataAttr(militiaBtn, 'role', 'data-role', 'toggle-militia');
      setDataAttr(militiaBtn, 'citizenId', 'data-citizen-id', c.id);
      listen(militiaBtn, 'click', () => {
        if (destroyed || typeof runtime.upsertCitizen !== 'function') return;
        const res = runtime.upsertCitizen({ id: c.id, isMilitia: !c.isMilitia });
        reportResult(res, 'Militia status updated');
      });
      li.appendChild(militiaBtn);

      const nomBtn = makeEl('button', 'ppcz-btn-sm', 'Nominate');
      nomBtn.type = 'button';
      setDataAttr(nomBtn, 'role', 'data-role', 'nominate-citizen');
      setDataAttr(nomBtn, 'citizenId', 'data-citizen-id', c.id);
      listen(nomBtn, 'click', () => {
        if (destroyed || typeof runtime.nominateCandidate !== 'function') return;
        const res = runtime.nominateCandidate(c.id);
        reportResult(res, `Nominated ${c.name}`);
      });
      li.appendChild(nomBtn);

      const removeBtn = makeEl('button', 'ppcz-btn-sm', 'Remove');
      removeBtn.type = 'button';
      setDataAttr(removeBtn, 'role', 'data-role', 'remove-citizen');
      setDataAttr(removeBtn, 'citizenId', 'data-citizen-id', c.id);
      listen(removeBtn, 'click', () => {
        if (destroyed || typeof runtime.removeCitizen !== 'function') return;
        const res = runtime.removeCitizen(c.id);
        reportResult(res, `Removed ${c.name}`);
      });
      li.appendChild(removeBtn);

      citizensList.appendChild(li);
    }
  }

  function renderCandidates(candidates) {
    clearChildren(candidateList);
    if (!Array.isArray(candidates)) return;
    for (const cand of candidates) {
      if (!cand || typeof cand !== 'object') continue;
      const li = makeEl('li', 'ppcz-list-item');
      setDataAttr(li, 'candidateId', 'data-candidate-id', cand.id);
      const label = makeEl(
        'span',
        'ppcz-candidate-label',
        `${cand.name} (${cand.id}) - ${cand.votes} votes (${cand.sharePct}%)`,
      );
      setDataAttr(label, 'role', 'data-role', 'candidate-label');
      li.appendChild(label);

      const voteBtn = makeEl('button', 'ppcz-btn-sm', 'Cast Vote');
      voteBtn.type = 'button';
      setDataAttr(voteBtn, 'role', 'data-role', 'cast-vote');
      setDataAttr(voteBtn, 'candidateId', 'data-candidate-id', cand.id);
      listen(voteBtn, 'click', () => {
        if (destroyed || typeof runtime.castVote !== 'function') return;
        const res = runtime.castVote(voterInput.value, cand.id);
        reportResult(res, `Vote cast for ${cand.name}`);
      });
      li.appendChild(voteBtn);
      candidateList.appendChild(li);
    }
  }

  function renderLedger(entries) {
    clearChildren(ledgerList);
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const sign = entry.delta >= 0 ? '+' : '';
      const li = makeEl(
        'li',
        'ppcz-list-item',
        `#${entry.seq} | ${sign}${entry.delta} cr | Bal: ${entry.balanceAfter} cr | ${entry.reason}`,
      );
      setDataAttr(li, 'ledgerSeq', 'data-ledger-seq', entry.seq);
      ledgerList.appendChild(li);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    const city = snapshot.city && typeof snapshot.city === 'object' ? snapshot.city : {};
    const taxes = snapshot.taxes && typeof snapshot.taxes === 'object' ? snapshot.taxes : {};
    const election = snapshot.election && typeof snapshot.election === 'object' ? snapshot.election : {};
    const treasury = snapshot.treasury && typeof snapshot.treasury === 'object' ? snapshot.treasury : {};
    const citizens = Array.isArray(snapshot.citizens) ? snapshot.citizens : [];
    const candidates = Array.isArray(election.candidates) ? election.candidates : [];
    const ledger = Array.isArray(treasury.ledger) ? treasury.ledger : [];

    cityBadge.textContent = `${city.name ?? 'City'} (${city.planet ?? 'unknown'})`;
    rankBadge.textContent = `Rank ${city.rank ?? 1} ${city.rankLabel ?? 'Outpost'}`;
    overviewSummary.textContent =
      `Citizens: ${city.citizenCount ?? 0} | Radius: ${city.radius ?? 150}m | ` +
      `Zoning: ${city.zoningEnabled ? 'Enabled' : 'Disabled'} | Spec: ${city.specialization ?? 'none'} | ` +
      `Upkeep: ${formatCredits(city.upkeepCredits)}`;
    mayorEl.textContent = city.mayorName
      ? `Mayor: ${city.mayorName} (${city.mayorId})`
      : 'Mayor: Vacant';

    taxInputs.property.value = String(taxes.property ?? 0);
    taxInputs.sales.value = String(taxes.sales ?? 0);
    taxInputs.income.value = String(taxes.income ?? 0);
    taxInputs.travel.value = String(taxes.travel ?? 0);

    zoningBtn.textContent = city.zoningEnabled ? 'Disable Zoning' : 'Enable Zoning';
    specSelect.value = city.specialization ?? 'none';

    citizensSummary.textContent =
      `${city.citizenCount ?? citizens.length} citizens | ${city.militiaCount ?? 0} militia`;
    renderCitizens(citizens);

    electionSummary.textContent =
      `Cycle ${election.cycleNumber ?? 1} | ${election.totalVotes ?? 0} votes | ` +
      `Remaining: ${formatDuration(election.remainingMs)}`;
    lastWinnerEl.textContent = election.lastResult?.winnerId
      ? `Last winner: ${election.lastResult.winnerName} (${election.lastResult.winnerId})`
      : 'Last winner: None';
    renderCandidates(candidates);

    treasurySummary.textContent =
      `Balance: ${formatCredits(treasury.balance)} | Upkeep: ${formatCredits(city.upkeepCredits)} | ` +
      `Entries: ${ledger.length}`;
    renderLedger(ledger);
  }

  const unsubscribe =
    typeof runtime.subscribe === 'function' ? runtime.subscribe((snap) => update(snap)) : null;

  applyTabState();
  container.appendChild(el);
  if (typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    for (const { target, event, handler } of listeners) {
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(event, handler);
      }
    }
    listeners.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  return Object.freeze({ el, update, destroy });
}
