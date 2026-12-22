// Pure-DOM Live Cloning Facilities, Insurance Policies & Death Recovery panel.
// Zero external dependencies; zero imports; zero unsafe HTML sinks.
// Strictly uses safe DOM APIs and textContent.

const TABS = Object.freeze([
  Object.freeze({ id: 'facilities', label: 'Cloning Facilities' }),
  Object.freeze({ id: 'insurance', label: 'Insurance Policies' }),
  Object.freeze({ id: 'deaths', label: 'Death Log' }),
]);

function clearChildren(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node) return;
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
  const attrName = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(attrName, String(value));
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatDurationMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDistance(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'off-planet';
  return `${Math.round(value)}m`;
}

function formatPercent(progress) {
  if (typeof progress !== 'number' || !Number.isFinite(progress)) return 0;
  return Math.round(Math.max(0, Math.min(1, progress)) * 100);
}

export function mountCloningInsuranceRegistryPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountCloningInsuranceRegistryPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const staticBindings = [];
  let dynamicBindings = [];
  let destroyed = false;
  let unsubscribe = null;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'facilities';
  let lastSnapshot = null;

  function onStatic(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    staticBindings.push({ target, eventName, handler });
  }

  function onDynamic(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    dynamicBindings.push({ target, eventName, handler });
  }

  function clearDynamicBindings() {
    for (let i = 0; i < dynamicBindings.length; i += 1) {
      const b = dynamicBindings[i];
      if (b.target && typeof b.target.removeEventListener === 'function') {
        b.target.removeEventListener(b.eventName, b.handler);
      }
    }
    dynamicBindings = [];
  }

  const el = makeEl(doc, 'section', 'parity-cloning-insurance-registry');
  setData(el, 'parityFeature', 'cloning-insurance-registry');

  // Header & status summary
  const header = makeEl(doc, 'header', 'pcir-header');
  const titleEl = makeEl(doc, 'h2', 'pcir-title', options.title ?? 'Cloning & Insurance Registry');
  const stateBadge = makeEl(doc, 'span', 'pcir-state-badge', 'alive');
  setData(stateBadge, 'role', 'life-state');
  const creditsEl = makeEl(doc, 'span', 'pcir-credits', 'Credits: 0');
  setData(creditsEl, 'role', 'credits');
  header.appendChild(titleEl);
  header.appendChild(stateBadge);
  header.appendChild(creditsEl);
  el.appendChild(header);

  // Clone sickness countdown bar & respawn action
  const sicknessWrap = makeEl(doc, 'div', 'pcir-sickness-wrap');
  const sicknessMeta = makeEl(doc, 'div', 'pcir-sickness-meta');
  const sicknessLabel = makeEl(doc, 'span', 'pcir-sickness-label', 'Clone Sickness: None');
  setData(sicknessLabel, 'role', 'sickness-label');
  const woundsLabel = makeEl(doc, 'span', 'pcir-wounds-label', 'Wounds: H 0 / A 0 / M 0');
  setData(woundsLabel, 'role', 'wounds-label');
  sicknessMeta.appendChild(sicknessLabel);
  sicknessMeta.appendChild(woundsLabel);
  sicknessWrap.appendChild(sicknessMeta);

  const sicknessBar = makeEl(doc, 'div', 'pcir-sickness-bar');
  setData(sicknessBar, 'role', 'sickness-bar');
  sicknessBar.setAttribute('role', 'progressbar');
  sicknessBar.setAttribute('aria-valuemin', '0');
  sicknessBar.setAttribute('aria-valuemax', '100');
  sicknessBar.setAttribute('aria-valuenow', '0');
  const sicknessFill = makeEl(doc, 'div', 'pcir-sickness-fill');
  setData(sicknessFill, 'role', 'sickness-fill');
  if (sicknessFill.style) sicknessFill.style.width = '0%';
  sicknessBar.appendChild(sicknessFill);
  sicknessWrap.appendChild(sicknessBar);

  const respawnRow = makeEl(doc, 'div', 'pcir-respawn-row');
  const respawnBtn = makeEl(doc, 'button', 'pcir-btn pcir-btn-respawn', 'Respawn');
  respawnBtn.type = 'button';
  respawnBtn.disabled = true;
  setData(respawnBtn, 'role', 'btn-respawn');
  respawnRow.appendChild(respawnBtn);
  const feedbackEl = makeEl(doc, 'span', 'pcir-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  respawnRow.appendChild(feedbackEl);
  sicknessWrap.appendChild(respawnRow);
  el.appendChild(sicknessWrap);

  // Tab bar
  const tabBar = makeEl(doc, 'nav', 'pcir-tabs');
  tabBar.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'pcir-tab', tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    setData(btn, 'role', `tab-${tab.id}`);
    setData(btn, 'tabId', tab.id);
    onStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      if (lastSnapshot) render(lastSnapshot);
      else syncTabs();
    });
    tabBar.appendChild(btn);
    tabButtons.set(tab.id, btn);
  }
  el.appendChild(tabBar);

  // Tab panels container
  const bodyEl = makeEl(doc, 'div', 'pcir-body');
  setData(bodyEl, 'role', 'tab-body');
  el.appendChild(bodyEl);

  function setFeedback(text, tone = 'info') {
    feedbackEl.textContent = String(text ?? '');
    setData(feedbackEl, 'tone', tone);
  }

  function currentNow() {
    return typeof options.getNow === 'function' ? options.getNow() : undefined;
  }

  function syncTabs() {
    for (const [id, btn] of tabButtons) {
      const selected = id === activeTab;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      setData(btn, 'active', selected ? 'true' : 'false');
    }
  }

  onStatic(respawnBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.completeRespawn !== 'function') return;
    const res = runtime.completeRespawn(currentNow());
    if (res && res.ok) {
      setFeedback(`Respawned (${res.facilityId ?? 'bound facility'})`, 'ok');
    } else {
      setFeedback(`Respawn failed: ${res?.reason ?? 'unavailable'}`, 'error');
    }
    if (typeof runtime.getSnapshot === 'function') render(runtime.getSnapshot(currentNow()));
  });

  function renderFacilitiesTab(snap) {
    const panel = makeEl(doc, 'div', 'pcir-panel pcir-panel-facilities');
    setData(panel, 'role', 'panel-facilities');

    const boundText = snap.boundFacility
      ? `Bound: ${snap.boundFacility.name} (${snap.boundFacility.planet})`
      : 'Bound: none';
    const boundBanner = makeEl(doc, 'div', 'pcir-bound-banner', boundText);
    setData(boundBanner, 'role', 'bound-facility');
    panel.appendChild(boundBanner);

    const list = makeEl(doc, 'div', 'pcir-facility-list');
    setData(list, 'role', 'facility-list');

    const facilities = Array.isArray(snap.facilities) ? snap.facilities : [];
    const pendingSet = new Set(Array.isArray(snap.pendingFacilityOptions) ? snap.pendingFacilityOptions : []);
    const canSelectRespawn = snap.lifeState === 'choosingClone';

    if (facilities.length === 0) {
      list.appendChild(makeEl(doc, 'p', 'pcir-empty', 'No cloning facilities registered.'));
    } else {
      for (let i = 0; i < facilities.length; i += 1) {
        const fac = facilities[i];
        const row = makeEl(doc, 'div', 'pcir-facility-row');
        setData(row, 'facilityId', fac.id);
        setData(row, 'bound', fac.isBound ? 'true' : 'false');

        const info = makeEl(doc, 'div', 'pcir-facility-info');
        const label = fac.isBound ? `${fac.name} [Bound]` : fac.name;
        info.appendChild(makeEl(doc, 'div', 'pcir-facility-name', label));
        const meta = `${fac.planet}${fac.city ? ` / ${fac.city}` : ''} — ${formatDistance(fac.distance)}`;
        info.appendChild(makeEl(doc, 'div', 'pcir-facility-meta', meta));
        row.appendChild(info);

        const actions = makeEl(doc, 'div', 'pcir-facility-actions');
        const bindBtn = makeEl(doc, 'button', 'pcir-btn pcir-btn-bind', fac.isBound ? 'Bound' : 'Bind');
        bindBtn.type = 'button';
        bindBtn.disabled = Boolean(fac.isBound);
        setData(bindBtn, 'role', 'btn-bind');
        setData(bindBtn, 'facilityId', fac.id);
        onDynamic(bindBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.bindCloneFacility !== 'function') return;
          const res = runtime.bindCloneFacility(fac.id);
          if (res && res.ok) setFeedback(`Bound to ${fac.name}`, 'ok');
          else setFeedback(`Bind failed: ${res?.reason ?? 'error'}`, 'error');
          if (typeof runtime.getSnapshot === 'function') render(runtime.getSnapshot(currentNow()));
        });
        actions.appendChild(bindBtn);

        if (canSelectRespawn && pendingSet.has(fac.id)) {
          const selectBtn = makeEl(doc, 'button', 'pcir-btn pcir-btn-select-respawn', 'Select Respawn');
          selectBtn.type = 'button';
          setData(selectBtn, 'role', 'btn-select-respawn');
          setData(selectBtn, 'facilityId', fac.id);
          onDynamic(selectBtn, 'click', () => {
            if (destroyed || !runtime || typeof runtime.selectRespawnFacility !== 'function') return;
            const res = runtime.selectRespawnFacility(fac.id);
            if (res && res.ok) setFeedback(`Selected respawn: ${fac.name}`, 'ok');
            else setFeedback(`Selection failed: ${res?.reason ?? 'error'}`, 'error');
            if (typeof runtime.getSnapshot === 'function') render(runtime.getSnapshot(currentNow()));
          });
          actions.appendChild(selectBtn);
        }

        row.appendChild(actions);
        list.appendChild(row);
      }
    }

    panel.appendChild(list);
    return panel;
  }

  function renderInsuranceTab(snap) {
    const panel = makeEl(doc, 'div', 'pcir-panel pcir-panel-insurance');
    setData(panel, 'role', 'panel-insurance');

    const toolbar = makeEl(doc, 'div', 'pcir-insurance-toolbar');
    const summaryText = `Insured: ${snap.insuredCount ?? 0} | Uninsured: ${snap.uninsuredCount ?? 0} | Quote All: ${snap.totalInsureAllQuote ?? 0} cr`;
    const summaryEl = makeEl(doc, 'span', 'pcir-insurance-summary', summaryText);
    setData(summaryEl, 'role', 'insurance-summary');
    toolbar.appendChild(summaryEl);

    const insureAllBtn = makeEl(doc, 'button', 'pcir-btn pcir-btn-insure-all', 'Insure All');
    insureAllBtn.type = 'button';
    insureAllBtn.disabled = (snap.uninsuredCount ?? 0) === 0;
    setData(insureAllBtn, 'role', 'btn-insure-all');
    onDynamic(insureAllBtn, 'click', () => {
      if (destroyed || !runtime || typeof runtime.insureAll !== 'function') return;
      const res = runtime.insureAll();
      if (res && res.ok) {
        setFeedback(`Insured ${res.count ?? 0} items (${res.totalFee ?? 0} cr)`, 'ok');
      } else {
        setFeedback(`Insure all failed: ${res?.reason ?? 'error'}`, 'error');
      }
      if (typeof runtime.getSnapshot === 'function') render(runtime.getSnapshot(currentNow()));
    });
    toolbar.appendChild(insureAllBtn);
    panel.appendChild(toolbar);

    const list = makeEl(doc, 'div', 'pcir-item-list');
    setData(list, 'role', 'item-list');
    const items = Array.isArray(snap.items) ? snap.items : [];

    if (items.length === 0) {
      list.appendChild(makeEl(doc, 'p', 'pcir-empty', 'No insurable items tracked.'));
    } else {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const row = makeEl(doc, 'div', 'pcir-item-row');
        setData(row, 'itemId', item.id);
        setData(row, 'insured', item.insured ? 'true' : 'false');

        const info = makeEl(doc, 'div', 'pcir-item-info');
        info.appendChild(makeEl(doc, 'div', 'pcir-item-name', item.name));
        const status = item.insured ? 'Insured' : `Uninsured (Fee: ${item.quoteFee ?? 0} cr)`;
        const detail = `${status} | Cond: ${item.condition}/${item.maxCondition} | Decay: ${item.insuredDecayPreview ?? 0}/${item.uninsuredDecayPreview ?? 0}`;
        info.appendChild(makeEl(doc, 'div', 'pcir-item-meta', detail));
        row.appendChild(info);

        const insureBtn = makeEl(doc, 'button', 'pcir-btn pcir-btn-insure', item.insured ? 'Insured' : 'Insure');
        insureBtn.type = 'button';
        insureBtn.disabled = Boolean(item.insured);
        setData(insureBtn, 'role', 'btn-insure');
        setData(insureBtn, 'itemId', item.id);
        onDynamic(insureBtn, 'click', () => {
          if (destroyed || !runtime || typeof runtime.insureItem !== 'function') return;
          const res = runtime.insureItem(item, item.quoteFee);
          if (res && res.ok) setFeedback(`Insured ${item.name} (${res.fee ?? 0} cr)`, 'ok');
          else setFeedback(`Insure failed: ${res?.reason ?? 'error'}`, 'error');
          if (typeof runtime.getSnapshot === 'function') render(runtime.getSnapshot(currentNow()));
        });
        row.appendChild(insureBtn);
        list.appendChild(row);
      }
    }

    panel.appendChild(list);
    return panel;
  }

  function renderDeathLogTab(snap) {
    const panel = makeEl(doc, 'div', 'pcir-panel pcir-panel-deaths');
    setData(panel, 'role', 'panel-deaths');

    const log = Array.isArray(snap.deathLog) ? snap.deathLog : [];
    const list = makeEl(doc, 'div', 'pcir-death-list');
    setData(list, 'role', 'death-list');

    if (log.length === 0) {
      list.appendChild(makeEl(doc, 'p', 'pcir-empty', 'No deaths recorded.'));
    } else {
      for (let i = log.length - 1; i >= 0; i -= 1) {
        const entry = log[i];
        const row = makeEl(doc, 'div', 'pcir-death-row');
        setData(row, 'deathId', entry.id);

        const headline = `Death #${entry.id} on ${entry.planet} at ${Math.round(entry.diedAtMs ?? 0)}ms`;
        row.appendChild(makeEl(doc, 'div', 'pcir-death-headline', headline));
        const stats = `Insured: ${entry.insuredCount ?? 0} | Uninsured: ${entry.uninsuredCount ?? 0} | Condition Lost: ${entry.totalConditionLost ?? 0} | Respawn: ${entry.respawnFacilityId ?? 'pending'}`;
        row.appendChild(makeEl(doc, 'div', 'pcir-death-meta', stats));
        list.appendChild(row);
      }
    }

    panel.appendChild(list);
    return panel;
  }

  function render(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    lastSnapshot = snapshot;
    clearDynamicBindings();
    syncTabs();

    stateBadge.textContent = String(snapshot.lifeState ?? 'alive');
    creditsEl.textContent = `Credits: ${snapshot.credits ?? 0}`;

    const wounds = snapshot.wounds ?? {};
    woundsLabel.textContent = `Wounds: H ${wounds.health ?? 0} / A ${wounds.action ?? 0} / M ${wounds.mind ?? 0}`;

    const sickness = snapshot.cloneSickness ?? {};
    const pct = formatPercent(sickness.progress ?? 0);
    sicknessBar.setAttribute('aria-valuenow', String(pct));
    setData(sicknessBar, 'active', sickness.active ? 'true' : 'false');
    setData(sicknessBar, 'progress', String(pct));
    if (sicknessFill.style) sicknessFill.style.width = `${pct}%`;
    sicknessLabel.textContent = sickness.active
      ? `Clone Sickness: ${formatDurationMs(sickness.remainingMs)} (-${sickness.debuffPercent ?? 0}%)`
      : 'Clone Sickness: None';

    const canRespawn = snapshot.lifeState === 'choosingInsurance' || snapshot.lifeState === 'awaitingRespawn';
    respawnBtn.disabled = !canRespawn;

    clearChildren(bodyEl);
    if (activeTab === 'insurance') {
      bodyEl.appendChild(renderInsuranceTab(snapshot));
    } else if (activeTab === 'deaths') {
      bodyEl.appendChild(renderDeathLogTab(snapshot));
    } else {
      bodyEl.appendChild(renderFacilitiesTab(snapshot));
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicBindings();
    for (let i = 0; i < staticBindings.length; i += 1) {
      const b = staticBindings[i];
      if (b.target && typeof b.target.removeEventListener === 'function') {
        b.target.removeEventListener(b.eventName, b.handler);
      }
    }
    staticBindings.length = 0;
    if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
  }

  container.appendChild(el);

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => render(snap));
  }
  if (runtime && typeof runtime.getSnapshot === 'function') {
    render(runtime.getSnapshot(currentNow()));
  } else {
    syncTabs();
  }

  return Object.freeze({
    el,
    update: render,
    destroy,
  });
}
