// Pure-DOM Medic Triage Queue, Wounds/Battle-Fatigue & Stimpack Inventory panel.
// Safe node creation and textContent assignment only; zero external dependencies.

const TABS = Object.freeze([
  Object.freeze({ id: 'triage', label: 'Triage Queue' }),
  Object.freeze({ id: 'stims', label: 'Stimpacks & Cures' }),
  Object.freeze({ id: 'log', label: 'Treatment Log' }),
]);

const POOL_ORDER = Object.freeze(['health', 'action', 'mind']);

function getDoc(container, opts) {
  if (opts && opts.document) return opts.document;
  if (container && container.ownerDocument) return container.ownerDocument;
  return globalThis.document;
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node) return;
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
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

function formatSeconds(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0.0s';
  return `${(ms / 1000).toFixed(1)}s`;
}

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return Math.round(value * 10) / 10;
}

function pickWorstWoundPool(patient) {
  let worstPool = 'health';
  let worstWounds = -1;
  for (const name of POOL_ORDER) {
    const w = Number(patient?.pools?.[name]?.wounds ?? 0);
    if (Number.isFinite(w) && w > worstWounds) {
      worstWounds = w;
      worstPool = name;
    }
  }
  return worstPool;
}

function findStimByKind(stims, kind) {
  if (!Array.isArray(stims)) return null;
  let fallback = null;
  for (const s of stims) {
    if (!s || s.kind !== kind) continue;
    const hasCharges =
      kind === 'poison_cure'
        ? s.poisonCureCharges > 0 || s.charges > 0
        : kind === 'disease_cure'
          ? s.diseaseCureCharges > 0 || s.charges > 0
          : s.charges > 0;
    if (!hasCharges) continue;
    if (s.ready) return s;
    if (!fallback) fallback = s;
  }
  return fallback;
}

export function mountMedicTriageStimsPanel(container, runtime, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountMedicTriageStimsPanel requires a container element');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountMedicTriageStimsPanel requires a medic triage runtime');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = getDoc(container, options);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountMedicTriageStimsPanel requires a DOM document');
  }
  const tendAmount =
    typeof options.tendAmount === 'number' && Number.isFinite(options.tendAmount) && options.tendAmount > 0
      ? options.tendAmount
      : 100;

  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'triage';
  let lastSnapshot = null;
  let destroyed = false;
  let unsubscribe = null;

  const listeners = [];
  function trackListener(scope, node, type, fn) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, fn);
    listeners.push({ scope, node, type, fn });
  }
  function clearScope(scope) {
    for (let i = listeners.length - 1; i >= 0; i -= 1) {
      const entry = listeners[i];
      if (entry.scope === scope) {
        if (entry.node && typeof entry.node.removeEventListener === 'function') {
          entry.node.removeEventListener(entry.type, entry.fn);
        }
        listeners.splice(i, 1);
      }
    }
  }

  const el = makeEl(doc, 'section', 'parity-medic-triage-stims-panel');
  setData(el, 'parityFeature', 'medic-triage-stims');
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('data-parity-feature', 'medic-triage-stims');
    el.setAttribute('aria-label', options.title || 'Medic Triage & Stimpacks');
  }

  // --- Header & KPI strip ---
  const header = makeEl(doc, 'header', 'pmts-header');
  header.appendChild(makeEl(doc, 'h2', 'pmts-title', options.title || 'Medic Triage & Stimpacks'));
  const summaryEl = makeEl(doc, 'div', 'pmts-summary', '');
  setData(summaryEl, 'role', 'summary');
  const feedbackEl = makeEl(doc, 'div', 'pmts-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  header.appendChild(summaryEl);
  header.appendChild(feedbackEl);
  el.appendChild(header);

  // --- Tab bar ---
  const tabBar = makeEl(doc, 'nav', 'pmts-tabs');
  setData(tabBar, 'role', 'tab-bar');
  const tabButtons = new Map();
  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pmts-tab-btn', tab.label);
    btn.type = 'button';
    setData(btn, 'tab', tab.id);
    trackListener('static', btn, 'click', () => {
      if (destroyed || activeTab === tab.id) return;
      activeTab = tab.id;
      syncTabVisibility();
      if (lastSnapshot) renderBody(lastSnapshot);
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // --- Tab panels ---
  const body = makeEl(doc, 'div', 'pmts-body');
  setData(body, 'role', 'tab-body');
  el.appendChild(body);

  function setFeedback(label, result) {
    if (!result) return;
    feedbackEl.textContent = result.ok
      ? `${label}: ok`
      : `${label}: ${result.error || result.code || 'failed'}`;
  }

  function syncTabVisibility() {
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      if (!btn) continue;
      const isActive = tab.id === activeTab;
      btn.className = isActive ? 'pmts-tab-btn is-active' : 'pmts-tab-btn';
      setData(btn, 'active', isActive ? 'true' : 'false');
    }
    setData(el, 'activeTab', activeTab);
  }

  function renderTriageTab(snap) {
    const queue = Array.isArray(snap?.triageQueue) ? snap.triageQueue : [];
    const stims = Array.isArray(snap?.stimpacks) ? snap.stimpacks : [];
    const list = makeEl(doc, 'div', 'pmts-triage-list');
    setData(list, 'role', 'triage-list');

    if (queue.length === 0) {
      list.appendChild(makeEl(doc, 'p', 'pmts-empty', 'No patients in triage queue.'));
      body.appendChild(list);
      return;
    }

    const healStim = findStimByKind(stims, 'heal');
    const poisonStim = findStimByKind(stims, 'poison_cure');
    const diseaseStim = findStimByKind(stims, 'disease_cure');

    for (const p of queue) {
      const isSelected = snap.selectedPatientId === p.id;
      const card = makeEl(
        doc,
        'article',
        `pmts-patient-card pmts-tier-${p.severityTier}${isSelected ? ' is-selected' : ''}`,
      );
      setData(card, 'patientId', p.id);
      setData(card, 'severityTier', p.severityTier);
      setData(card, 'selected', isSelected ? 'true' : 'false');

      const top = makeEl(doc, 'div', 'pmts-patient-top');
      top.appendChild(makeEl(doc, 'strong', 'pmts-patient-name', p.name));
      top.appendChild(
        makeEl(
          doc,
          'span',
          `pmts-badge pmts-badge-${p.severityTier}`,
          `${p.severityTier.toUpperCase()} (${p.severityScore})`,
        ),
      );
      card.appendChild(top);

      // Severity progress bar
      const sevTrack = makeEl(doc, 'div', 'pmts-severity-track');
      const sevFill = makeEl(doc, 'div', `pmts-severity-fill pmts-tier-${p.severityTier}`);
      const sevPct = clampPercent((Number(p.severityScore) || 0) / 1.5);
      if (sevFill.style) sevFill.style.width = `${sevPct}%`;
      setData(sevFill, 'percent', String(sevPct));
      sevTrack.appendChild(sevFill);
      card.appendChild(sevTrack);

      // HAM pools + wounds readout
      const poolsRow = makeEl(doc, 'div', 'pmts-pools');
      for (const poolName of POOL_ORDER) {
        const pool = p.pools?.[poolName];
        if (!pool) continue;
        const label = poolName.charAt(0).toUpperCase() + poolName.slice(1);
        poolsRow.appendChild(
          makeEl(
            doc,
            'span',
            'pmts-pool-pill',
            `${label}: ${pool.clampedCurrent}/${pool.effectiveMax} (W:${pool.wounds})`,
          ),
        );
      }
      card.appendChild(poolsRow);

      // Shock / Battle Fatigue & status tags
      const metaRow = makeEl(doc, 'div', 'pmts-meta');
      metaRow.appendChild(
        makeEl(
          doc,
          'span',
          'pmts-meta-item',
          `BF: ${p.battleFatigue} | Shock: ${p.shock} | Eff: ${Math.round((p.healEfficiency ?? 1) * 100)}%`,
        ),
      );
      if (p.incapacitated) {
        metaRow.appendChild(makeEl(doc, 'span', 'pmts-pill pmts-pill-incap', 'Incapacitated'));
      }
      if (p.dead) {
        metaRow.appendChild(makeEl(doc, 'span', 'pmts-pill pmts-pill-dead', 'Dead'));
      }
      if (p.poisoned) {
        metaRow.appendChild(
          makeEl(doc, 'span', 'pmts-pill pmts-pill-poison', `Poison x${p.poisonStacks}`),
        );
      }
      if (p.diseased) {
        metaRow.appendChild(
          makeEl(doc, 'span', 'pmts-pill pmts-pill-disease', `Disease x${p.diseaseStacks}`),
        );
      }
      if (p.reviveSicknessActive) {
        metaRow.appendChild(
          makeEl(
            doc,
            'span',
            'pmts-pill pmts-pill-sickness',
            `Revive Sickness (${formatSeconds(p.reviveSicknessRemainingMs)})`,
          ),
        );
      }
      card.appendChild(metaRow);

      // Action buttons
      const actions = makeEl(doc, 'div', 'pmts-actions');

      const selectBtn = makeEl(doc, 'button', 'pmts-btn', isSelected ? 'Selected' : 'Select');
      selectBtn.type = 'button';
      setData(selectBtn, 'action', 'select');
      setData(selectBtn, 'patientId', p.id);
      trackListener('body', selectBtn, 'click', () => {
        if (destroyed || typeof runtime.selectPatient !== 'function') return;
        setFeedback(`Select ${p.id}`, runtime.selectPatient(p.id));
      });
      actions.appendChild(selectBtn);

      const healBtn = makeEl(doc, 'button', 'pmts-btn pmts-btn-heal', 'Heal');
      healBtn.type = 'button';
      setData(healBtn, 'action', 'heal');
      setData(healBtn, 'patientId', p.id);
      trackListener('body', healBtn, 'click', () => {
        if (destroyed || typeof runtime.applyStim !== 'function') return;
        const targetStim = healStim ?? findStimByKind(lastSnapshot?.stimpacks, 'heal');
        if (!targetStim) {
          setFeedback(`Heal ${p.id}`, { ok: false, error: 'no heal stimpack available' });
          return;
        }
        setFeedback(`Heal ${p.id}`, runtime.applyStim(p.id, targetStim.id));
      });
      actions.appendChild(healBtn);

      const tendPool = pickWorstWoundPool(p);
      const tendBtn = makeEl(doc, 'button', 'pmts-btn pmts-btn-tend', 'Tend');
      tendBtn.type = 'button';
      setData(tendBtn, 'action', 'tend');
      setData(tendBtn, 'patientId', p.id);
      setData(tendBtn, 'pool', tendPool);
      trackListener('body', tendBtn, 'click', () => {
        if (destroyed || typeof runtime.tendWound !== 'function') return;
        setFeedback(`Tend ${p.id}`, runtime.tendWound(p.id, tendPool, tendAmount));
      });
      actions.appendChild(tendBtn);

      const reviveBtn = makeEl(doc, 'button', 'pmts-btn pmts-btn-revive', 'Revive');
      reviveBtn.type = 'button';
      reviveBtn.disabled = !p.incapacitated;
      setData(reviveBtn, 'action', 'revive');
      setData(reviveBtn, 'patientId', p.id);
      trackListener('body', reviveBtn, 'click', () => {
        if (destroyed || typeof runtime.applyRevive !== 'function') return;
        setFeedback(`Revive ${p.id}`, runtime.applyRevive(p.id));
      });
      actions.appendChild(reviveBtn);

      if (p.poisoned && poisonStim) {
        const curePBtn = makeEl(doc, 'button', 'pmts-btn pmts-btn-cure', 'Cure Poison');
        curePBtn.type = 'button';
        setData(curePBtn, 'action', 'cure-poison');
        setData(curePBtn, 'patientId', p.id);
        trackListener('body', curePBtn, 'click', () => {
          if (destroyed || typeof runtime.applyStim !== 'function') return;
          setFeedback(`Cure Poison ${p.id}`, runtime.applyStim(p.id, poisonStim.id));
        });
        actions.appendChild(curePBtn);
      }

      if (p.diseased && diseaseStim) {
        const cureDBtn = makeEl(doc, 'button', 'pmts-btn pmts-btn-cure', 'Cure Disease');
        cureDBtn.type = 'button';
        setData(cureDBtn, 'action', 'cure-disease');
        setData(cureDBtn, 'patientId', p.id);
        trackListener('body', cureDBtn, 'click', () => {
          if (destroyed || typeof runtime.applyStim !== 'function') return;
          setFeedback(`Cure Disease ${p.id}`, runtime.applyStim(p.id, diseaseStim.id));
        });
        actions.appendChild(cureDBtn);
      }

      card.appendChild(actions);
      list.appendChild(card);
    }

    body.appendChild(list);
  }

  function renderStimsTab(snap) {
    const stims = Array.isArray(snap?.stimpacks) ? snap.stimpacks : [];
    const list = makeEl(doc, 'div', 'pmts-stim-list');
    setData(list, 'role', 'stim-list');

    if (stims.length === 0) {
      list.appendChild(makeEl(doc, 'p', 'pmts-empty', 'No stimpacks or cures in inventory.'));
      body.appendChild(list);
      return;
    }

    for (const s of stims) {
      const row = makeEl(doc, 'div', `pmts-stim-row${s.ready ? ' is-ready' : ' is-cooldown'}`);
      setData(row, 'stimId', s.id);
      setData(row, 'kind', s.kind);
      setData(row, 'ready', s.ready ? 'true' : 'false');

      const info = makeEl(doc, 'div', 'pmts-stim-info');
      info.appendChild(makeEl(doc, 'strong', 'pmts-stim-name', s.name));
      info.appendChild(
        makeEl(
          doc,
          'span',
          'pmts-stim-meta',
          `[${s.kind}] pool:${s.pool} pwr:${s.power} charges:${s.charges}/${s.maxCharges}` +
            (s.poisonCureCharges > 0 ? ` poisonCure:${s.poisonCureCharges}` : '') +
            (s.diseaseCureCharges > 0 ? ` diseaseCure:${s.diseaseCureCharges}` : ''),
        ),
      );
      const cdText = s.ready
        ? 'Ready'
        : `CD ${formatSeconds(s.remainingCooldownMs)}${s.blockedByGlobal ? ' [GCD]' : ''}`;
      info.appendChild(makeEl(doc, 'span', 'pmts-stim-cd', cdText));
      row.appendChild(info);

      const barTrack = makeEl(doc, 'div', 'pmts-cd-track');
      const barFill = makeEl(doc, 'div', 'pmts-cd-fill');
      const pct = clampPercent((Number(s.remainingFraction) || 0) * 100);
      if (barFill.style) barFill.style.width = `${pct}%`;
      barTrack.appendChild(barFill);
      row.appendChild(barTrack);

      const applyBtn = makeEl(doc, 'button', 'pmts-btn pmts-btn-apply', 'Apply');
      applyBtn.type = 'button';
      setData(applyBtn, 'action', 'apply-stim');
      setData(applyBtn, 'stimId', s.id);
      trackListener('body', applyBtn, 'click', () => {
        if (destroyed || typeof runtime.applyStim !== 'function') return;
        const pid = lastSnapshot?.selectedPatientId ?? lastSnapshot?.triageQueue?.[0]?.id;
        if (!pid) {
          setFeedback(`Apply ${s.id}`, { ok: false, error: 'no patient selected' });
          return;
        }
        setFeedback(`Apply ${s.id}`, runtime.applyStim(pid, s.id));
      });
      row.appendChild(applyBtn);

      list.appendChild(row);
    }

    body.appendChild(list);
  }

  function renderLogTab(snap) {
    const entries = Array.isArray(snap?.treatmentLog) ? snap.treatmentLog : [];
    const list = makeEl(doc, 'ul', 'pmts-log-list');
    setData(list, 'role', 'treatment-log');

    if (entries.length === 0) {
      body.appendChild(makeEl(doc, 'p', 'pmts-empty', 'No treatments recorded yet.'));
      return;
    }

    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      const item = makeEl(
        doc,
        'li',
        'pmts-log-item',
        `[${formatSeconds(entry.nowMs)}] ${entry.action}: ${entry.summary}`,
      );
      setData(item, 'logId', entry.id);
      setData(item, 'action', entry.action);
      list.appendChild(item);
    }
    body.appendChild(list);
  }

  function renderBody(snap) {
    clearScope('body');
    clearNode(body);
    if (activeTab === 'stims') {
      renderStimsTab(snap);
    } else if (activeTab === 'log') {
      renderLogTab(snap);
    } else {
      renderTriageTab(snap);
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    const t = snapshot.totals ?? {};
    const gcd = snapshot.globalCooldown ?? {};
    const gcdLabel = gcd.active ? `GCD ${formatSeconds(gcd.remainingMs)}` : 'GCD Ready';
    summaryEl.textContent =
      `Patients: ${t.patients ?? 0} | Critical: ${t.criticalPatients ?? 0} | ` +
      `Revive Sick: ${t.reviveSickPatients ?? 0} | Stims: ${t.totalCharges ?? 0} chg | ${gcdLabel}`;
    syncTabVisibility();
    renderBody(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearScope('body');
    clearScope('static');
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);
  if (typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }
  update(runtime.getSnapshot());

  return Object.freeze({
    el,
    update,
    destroy,
  });
}
