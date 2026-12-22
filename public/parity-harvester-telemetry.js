// Pure-DOM Live Harvester Telemetry & Hopper Control UI panel.
// Zero unsafe HTML sinks, zero dynamic code execution, zero Node dependencies.

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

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
  if (el && el.dataset) {
    el.dataset[key] = String(value);
  }
  if (el && typeof el.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    el.setAttribute(attr, String(value));
  }
}

function clampRatio(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function formatNumber(value, decimals = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals);
}

function formatPct(ratio) {
  return `${(clampRatio(ratio) * 100).toFixed(1)}%`;
}

function formatDuration(ms) {
  if (ms === null || ms === undefined) return 'Indefinite';
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
  if (ms <= 0) return '0m (DEPLETED)';
  const totalMinutes = Math.max(1, Math.round(ms / MINUTE_MS));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours >= 48) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `${days}d ${remHours}h`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function gaugeLevel(ratio, { inverted = false, depleted = false } = {}) {
  if (depleted) return 'depleted';
  const r = clampRatio(ratio);
  if (inverted) {
    if (r >= 0.95) return 'critical';
    if (r >= 0.85) return 'warn';
    return 'ok';
  }
  if (r <= 0.1) return 'critical';
  if (r <= 0.25) return 'warn';
  return 'ok';
}

function makeGauge(doc, label, valueText, ratio, role, level) {
  const wrap = makeEl(doc, 'div', 'parity-ht-gauge');
  setData(wrap, 'role', role);
  setData(wrap, 'level', level);

  const head = makeEl(doc, 'div', 'parity-ht-gauge-head');
  head.appendChild(makeEl(doc, 'span', 'parity-ht-gauge-label', label));
  head.appendChild(makeEl(doc, 'span', 'parity-ht-gauge-value', valueText));
  wrap.appendChild(head);

  const track = makeEl(doc, 'div', 'parity-ht-gauge-track');
  const fill = makeEl(doc, 'div', 'parity-ht-gauge-fill');
  setData(fill, 'role', `${role}-fill`);
  setData(fill, 'level', level);
  if (fill.style) {
    fill.style.width = `${Math.round(clampRatio(ratio) * 100)}%`;
  }
  track.appendChild(fill);
  wrap.appendChild(track);
  return wrap;
}

export function mountHarvesterTelemetryPanel(container, runtime, opts = {}) {
  const doc = getDoc(container, opts);
  const onSendPacket = typeof opts.onSendPacket === 'function' ? opts.onSendPacket : null;
  const onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
  const defaultPowerDeposit = Number.isInteger(opts.defaultPowerDeposit) && opts.defaultPowerDeposit > 0
    ? opts.defaultPowerDeposit
    : 1000;
  const defaultMaintenancePayment = Number.isInteger(opts.defaultMaintenancePayment) && opts.defaultMaintenancePayment > 0
    ? opts.defaultMaintenancePayment
    : 5000;

  let destroyed = false;
  let lastSnapshot = null;
  let feedbackText = '';
  let feedbackKind = 'info';
  const staticCleanups = [];
  let dynamicCleanups = [];

  function bindListener(el, type, fn) {
    if (!el || typeof el.addEventListener !== 'function') return null;
    el.addEventListener(type, fn);
    return () => {
      if (typeof el.removeEventListener === 'function') {
        el.removeEventListener(type, fn);
      }
    };
  }

  function bindStatic(el, type, fn) {
    const off = bindListener(el, type, fn);
    if (off) staticCleanups.push(off);
  }

  function bindDynamic(el, type, fn) {
    const off = bindListener(el, type, fn);
    if (off) dynamicCleanups.push(off);
  }

  function clearDynamicCleanups() {
    while (dynamicCleanups.length > 0) {
      const off = dynamicCleanups.pop();
      off();
    }
  }

  function setFeedback(text, kind = 'info') {
    feedbackText = String(text ?? '');
    feedbackKind = kind;
    feedbackEl.textContent = feedbackText;
    setData(feedbackEl, 'kind', feedbackKind);
  }

  const root = makeEl(doc, 'section', 'parity-ht-panel');
  setData(root, 'parityFeature', 'harvester-telemetry');

  // Header
  const header = makeEl(doc, 'header', 'parity-ht-header');
  header.appendChild(makeEl(doc, 'h2', 'parity-ht-title', 'Harvester Telemetry & Hopper Control'));
  const summaryEl = makeEl(doc, 'div', 'parity-ht-summary');
  setData(summaryEl, 'role', 'summary-bar');
  header.appendChild(summaryEl);
  root.appendChild(header);

  // Alert banner
  const alertsEl = makeEl(doc, 'div', 'parity-ht-alerts');
  setData(alertsEl, 'role', 'alerts-list');
  root.appendChild(alertsEl);

  // Feedback bar
  const feedbackEl = makeEl(doc, 'div', 'parity-ht-feedback');
  setData(feedbackEl, 'role', 'feedback');
  setData(feedbackEl, 'kind', 'info');
  root.appendChild(feedbackEl);

  // Body layout
  const body = makeEl(doc, 'div', 'parity-ht-body');

  const cardsWrap = makeEl(doc, 'div', 'parity-ht-cards');
  setData(cardsWrap, 'role', 'telemetry-cards');
  body.appendChild(cardsWrap);

  const detailWrap = makeEl(doc, 'div', 'parity-ht-detail');
  setData(detailWrap, 'role', 'harvester-detail');
  body.appendChild(detailWrap);

  root.appendChild(body);

  // Persistent controls bar inside detail section
  const controlsWrap = makeEl(doc, 'div', 'parity-ht-controls');
  setData(controlsWrap, 'role', 'controls');

  const hopperRow = makeEl(doc, 'div', 'parity-ht-control-row');
  const destInput = makeEl(doc, 'input', 'parity-ht-input');
  destInput.type = 'text';
  destInput.placeholder = 'Destination ID (optional)';
  setData(destInput, 'role', 'dest-id-input');

  const emptyBtn = makeEl(doc, 'button', 'parity-ht-btn', 'Empty Hopper');
  emptyBtn.type = 'button';
  setData(emptyBtn, 'role', 'empty-hopper-btn');

  const discardBtn = makeEl(doc, 'button', 'parity-ht-btn parity-ht-btn-danger', 'Discard Hopper');
  discardBtn.type = 'button';
  setData(discardBtn, 'role', 'discard-hopper-btn');

  hopperRow.appendChild(destInput);
  hopperRow.appendChild(emptyBtn);
  hopperRow.appendChild(discardBtn);
  controlsWrap.appendChild(hopperRow);

  const powerRow = makeEl(doc, 'div', 'parity-ht-control-row');
  const powerInput = makeEl(doc, 'input', 'parity-ht-input');
  powerInput.type = 'number';
  powerInput.value = String(defaultPowerDeposit);
  setData(powerInput, 'role', 'power-amount-input');

  const powerBtn = makeEl(doc, 'button', 'parity-ht-btn', 'Deposit Power');
  powerBtn.type = 'button';
  setData(powerBtn, 'role', 'deposit-power-btn');

  powerRow.appendChild(powerInput);
  powerRow.appendChild(powerBtn);
  controlsWrap.appendChild(powerRow);

  const maintRow = makeEl(doc, 'div', 'parity-ht-control-row');
  const maintInput = makeEl(doc, 'input', 'parity-ht-input');
  maintInput.type = 'number';
  maintInput.value = String(defaultMaintenancePayment);
  setData(maintInput, 'role', 'maint-amount-input');

  const maintBtn = makeEl(doc, 'button', 'parity-ht-btn', 'Pay Maintenance');
  maintBtn.type = 'button';
  setData(maintBtn, 'role', 'pay-maint-btn');

  maintRow.appendChild(maintInput);
  maintRow.appendChild(maintBtn);
  controlsWrap.appendChild(maintRow);

  root.appendChild(controlsWrap);

  // Recent events footer
  const eventsWrap = makeEl(doc, 'div', 'parity-ht-events');
  setData(eventsWrap, 'role', 'recent-events');
  root.appendChild(eventsWrap);

  function selectedId() {
    return lastSnapshot?.selected?.id ?? null;
  }

  bindStatic(emptyBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.buildEmptyHopper !== 'function') return;
    const id = selectedId();
    if (!id) {
      setFeedback('Select a harvester first.', 'error');
      return;
    }
    const rawDest = typeof destInput.value === 'string' ? destInput.value.trim() : '';
    const res = rawDest ? runtime.buildEmptyHopper(id, rawDest) : runtime.buildEmptyHopper(id);
    if (!res.ok) {
      setFeedback(res.error || res.code || 'Unable to build empty hopper command.', 'error');
      return;
    }
    if (onSendPacket && res.packet) onSendPacket(res.packet, res);
    if (onAction) onAction(res);
    setFeedback(`Prepared Empty Hopper for ${res.amount} units (seq ${res.sequenceId}).`, 'ok');
  });

  bindStatic(discardBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.buildDiscardHopper !== 'function') return;
    const id = selectedId();
    if (!id) {
      setFeedback('Select a harvester first.', 'error');
      return;
    }
    const res = runtime.buildDiscardHopper(id);
    if (!res.ok) {
      setFeedback(res.error || res.code || 'Unable to build discard hopper command.', 'error');
      return;
    }
    if (onSendPacket && res.packet) onSendPacket(res.packet, res);
    if (onAction) onAction(res);
    setFeedback(`Prepared Discard Hopper for ${res.amount} units (seq ${res.sequenceId}).`, 'ok');
  });

  bindStatic(powerBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.buildDepositPower !== 'function') return;
    const id = selectedId();
    if (!id) {
      setFeedback('Select a harvester first.', 'error');
      return;
    }
    const units = Number(powerInput.value);
    const res = runtime.buildDepositPower(id, units);
    if (!res.ok) {
      setFeedback(res.error || res.code || 'Invalid power amount.', 'error');
      return;
    }
    if (onAction) onAction(res);
    setFeedback(`Prepared Power Deposit: +${res.units} (projected ${formatNumber(res.projectedPower)}).`, 'ok');
  });

  bindStatic(maintBtn, 'click', () => {
    if (destroyed || !runtime || typeof runtime.buildPayMaintenance !== 'function') return;
    const id = selectedId();
    if (!id) {
      setFeedback('Select a harvester first.', 'error');
      return;
    }
    const credits = Number(maintInput.value);
    const res = runtime.buildPayMaintenance(id, credits);
    if (!res.ok) {
      setFeedback(res.error || res.code || 'Invalid maintenance amount.', 'error');
      return;
    }
    if (onAction) onAction(res);
    setFeedback(
      `Prepared Maintenance Payment: +${res.credits} credits (projected ${formatNumber(res.projectedMaintenance)}).`,
      'ok',
    );
  });

  function renderSummary(snap) {
    clearNode(summaryEl);
    const s = snap?.summary && typeof snap.summary === 'object' ? snap.summary : {};
    const items = [
      `Harvesters: ${s.harvesterCount ?? 0}`,
      `Active: ${s.activeCount ?? 0}`,
      `Rate: ${formatNumber(s.totalExtractionRatePerMin ?? 0)}/min`,
      `Hopper: ${formatNumber(s.totalHopperCurrent ?? 0)}/${formatNumber(s.totalHopperMax ?? 0)}`,
      `Alerts: ${s.alertCount ?? 0}`,
    ];
    for (let i = 0; i < items.length; i += 1) {
      summaryEl.appendChild(makeEl(doc, 'span', 'parity-ht-summary-pill', items[i]));
    }
  }

  function renderAlerts(snap) {
    clearNode(alertsEl);
    const alerts = Array.isArray(snap?.alerts) ? snap.alerts : [];
    if (alerts.length === 0) return;
    for (let i = 0; i < alerts.length; i += 1) {
      const a = alerts[i];
      if (!a || typeof a !== 'object') continue;
      const badge = makeEl(
        doc,
        'div',
        'parity-ht-alert',
        `[${String(a.severity ?? '').toUpperCase()}] ${a.harvesterName}: ${a.message}`,
      );
      setData(badge, 'severity', a.severity);
      setData(badge, 'code', a.code);
      alertsEl.appendChild(badge);
    }
  }

  function renderCards(snap) {
    clearNode(cardsWrap);
    const list = Array.isArray(snap?.harvesters) ? snap.harvesters : [];
    if (list.length === 0) {
      cardsWrap.appendChild(makeEl(doc, 'div', 'parity-ht-empty', 'No harvesters discovered.'));
      return;
    }
    const selId = snap?.selectedHarvesterId ?? null;
    for (let i = 0; i < list.length; i += 1) {
      const h = list[i];
      if (!h || typeof h !== 'object') continue;
      const est = h.estimate && typeof h.estimate === 'object' ? h.estimate : {};
      const card = makeEl(doc, 'button', 'parity-ht-card');
      card.type = 'button';
      setData(card, 'role', 'telemetry-card');
      setData(card, 'harvesterId', h.id);
      setData(card, 'selected', h.id === selId ? 'true' : 'false');

      const title = makeEl(doc, 'div', 'parity-ht-card-title', `${h.name} (${h.id})`);
      const stateText = h.active ? 'ACTIVE' : 'IDLE';
      const status = makeEl(
        doc,
        'div',
        'parity-ht-card-status',
        `${stateText}${h.listening ? ' • TELEMETRY' : ''} • ${formatNumber(est.effectiveRatePerMin ?? h.extractionRate)}/min`,
      );
      const resLine = makeEl(
        doc,
        'div',
        'parity-ht-card-resource',
        h.resourceName ? `Resource: ${h.resourceName}` : 'Resource: none',
      );
      const hopperLine = makeEl(
        doc,
        'div',
        'parity-ht-card-hopper',
        `Hopper: ${formatNumber(h.hopperCurrent)}/${formatNumber(h.hopperMax)} (${formatPct(h.hopperFillRatio)})`,
      );

      card.appendChild(title);
      card.appendChild(status);
      card.appendChild(resLine);
      card.appendChild(hopperLine);

      bindDynamic(card, 'click', () => {
        if (destroyed || !runtime || typeof runtime.selectHarvester !== 'function') return;
        const res = runtime.selectHarvester(h.id);
        if (res && res.ok && onSendPacket && Array.isArray(res.packets)) {
          for (let j = 0; j < res.packets.length; j += 1) {
            onSendPacket(res.packets[j].packet, res.packets[j]);
          }
        }
      });

      cardsWrap.appendChild(card);
    }
  }

  function renderDetail(snap) {
    clearNode(detailWrap);
    const h = snap?.selected && typeof snap.selected === 'object' ? snap.selected : null;
    const hasSelection = Boolean(h);
    emptyBtn.disabled = !hasSelection || (h.hopperCurrent <= 0);
    discardBtn.disabled = !hasSelection || (h.hopperCurrent <= 0);
    powerBtn.disabled = !hasSelection;
    maintBtn.disabled = !hasSelection;

    if (!h) {
      detailWrap.appendChild(makeEl(doc, 'div', 'parity-ht-empty', 'Select a harvester to inspect telemetry.'));
      return;
    }

    const est = h.estimate && typeof h.estimate === 'object' ? h.estimate : {};
    const title = makeEl(doc, 'h3', 'parity-ht-detail-title', `${h.name} — ${h.id}`);
    setData(title, 'role', 'detail-title');
    detailWrap.appendChild(title);

    const rateLine = makeEl(
      doc,
      'div',
      'parity-ht-rate',
      `Rate: ${formatNumber(est.effectiveRatePerMin ?? 0)}/min (${formatNumber(est.effectiveRatePerHour ?? 0)}/hr) | Reported: ${formatNumber(est.reportedRatePerMin ?? 0)}/min | Observed: ${est.observedRatePerMin !== null && est.observedRatePerMin !== undefined ? `${formatNumber(est.observedRatePerMin)}/min` : '—'}`,
    );
    setData(rateLine, 'role', 'rate-readout');
    detailWrap.appendChild(rateLine);

    const etaText = est.hopperFull
      ? 'Full'
      : (est.msToHopperFull !== null && est.msToHopperFull !== undefined
          ? `Full in ${formatDuration(est.msToHopperFull)}`
          : 'Not filling');
    detailWrap.appendChild(
      makeGauge(
        doc,
        'Hopper Fill',
        `${formatNumber(h.hopperCurrent)} / ${formatNumber(h.hopperMax)} (${formatPct(h.hopperFillRatio)}) • ${etaText}`,
        h.hopperFillRatio,
        'hopper-gauge',
        gaugeLevel(h.hopperFillRatio, { inverted: true, depleted: est.hopperFull }),
      ),
    );

    const powerRatio = h.powerMax > 0
      ? h.powerRatio
      : (est.powerRunwayMs !== null && est.powerRunwayMs !== undefined ? clampRatio(est.powerRunwayMs / (48 * HOUR_MS)) : (h.power > 0 ? 1 : 0));
    detailWrap.appendChild(
      makeGauge(
        doc,
        'Power Runway',
        `${formatNumber(h.power)} units (${formatNumber(h.powerRate)}/hr) • ${formatDuration(est.powerRunwayMs)}`,
        powerRatio,
        'power-gauge',
        gaugeLevel(powerRatio, { depleted: h.power <= 0 }),
      ),
    );

    const maintRatio = h.maintenanceMax > 0
      ? h.maintenanceRatio
      : (est.maintenanceRunwayMs !== null && est.maintenanceRunwayMs !== undefined
          ? clampRatio(est.maintenanceRunwayMs / (72 * HOUR_MS))
          : (h.maintenance > 0 ? 1 : 0));
    detailWrap.appendChild(
      makeGauge(
        doc,
        'Maintenance Runway',
        `${formatNumber(h.maintenance)} cr (${formatNumber(h.maintenanceRate)}/hr) • ${formatDuration(est.maintenanceRunwayMs)}`,
        maintRatio,
        'maintenance-gauge',
        gaugeLevel(maintRatio, { depleted: h.maintenance <= 0 }),
      ),
    );

    detailWrap.appendChild(
      makeGauge(
        doc,
        'Condition',
        `${formatNumber(h.condition)} / ${formatNumber(h.maxCondition)} (${formatPct(h.conditionRatio)})`,
        h.conditionRatio,
        'condition-gauge',
        gaugeLevel(h.conditionRatio, { depleted: h.maxCondition > 0 && h.condition <= 0 }),
      ),
    );

    const proj = makeEl(
      doc,
      'div',
      'parity-ht-projection',
      `Limiting Factor: ${est.limitingFactor ?? 'idle'} | Runway: ${formatDuration(est.minRunwayMs)} | Projected Hopper at Stop: ${formatNumber(est.projectedHopperAtStop ?? h.hopperCurrent)} | Samples: ${est.sampleCount ?? 0}`,
    );
    setData(proj, 'role', 'projection-readout');
    detailWrap.appendChild(proj);

    if (Array.isArray(h.resources) && h.resources.length > 0) {
      const resWrap = makeEl(doc, 'div', 'parity-ht-resources');
      resWrap.appendChild(makeEl(doc, 'div', 'parity-ht-subtitle', 'Available Resources'));
      for (let i = 0; i < h.resources.length; i += 1) {
        const r = h.resources[i];
        if (!r || typeof r !== 'object') continue;
        resWrap.appendChild(
          makeEl(doc, 'div', 'parity-ht-resource-row', `${r.name} (${r.parentName || 'resource'}) — ${formatNumber(r.efficiency)}%`),
        );
      }
      detailWrap.appendChild(resWrap);
    }
  }

  function renderEvents(snap) {
    clearNode(eventsWrap);
    const events = Array.isArray(snap?.recentEvents) ? snap.recentEvents : [];
    if (events.length === 0) return;
    eventsWrap.appendChild(makeEl(doc, 'div', 'parity-ht-subtitle', 'Recent Telemetry Events'));
    const start = Math.max(0, events.length - 6);
    for (let i = events.length - 1; i >= start; i -= 1) {
      const ev = events[i];
      if (!ev || typeof ev !== 'object') continue;
      eventsWrap.appendChild(
        makeEl(doc, 'div', 'parity-ht-event-row', `[${ev.kind}] ${ev.harvesterId ?? '—'}: ${ev.detail}`),
      );
    }
  }

  function update(snapshot) {
    if (destroyed) return;
    const raw = snapshot ?? (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
    if (!raw || typeof raw !== 'object') return;
    lastSnapshot = raw;
    clearDynamicCleanups();
    renderSummary(lastSnapshot);
    renderAlerts(lastSnapshot);
    renderCards(lastSnapshot);
    renderDetail(lastSnapshot);
    renderEvents(lastSnapshot);
  }

  let unsubscribe = null;
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => {
      update(snap);
    });
  }

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  update(runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicCleanups();
    while (staticCleanups.length > 0) {
      const off = staticCleanups.pop();
      off();
    }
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
