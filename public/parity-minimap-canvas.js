// Pure-DOM + optional Canvas2D Live PlanetMap & Space Radar panel.
// Zero external dependencies; strictly uses safe DOM element/text/attribute APIs.

const MODE_LABELS = Object.freeze([
  Object.freeze({ id: 'planet', label: 'Planet' }),
  Object.freeze({ id: 'groundRadar', label: 'Radar' }),
  Object.freeze({ id: 'spaceRadar', label: 'Space' }),
]);

const LEGEND_ITEMS = Object.freeze([
  Object.freeze({ category: 'player', label: 'Player', color: '#ffffff' }),
  Object.freeze({ category: 'city', label: 'City', color: '#f5d061' }),
  Object.freeze({ category: 'starport', label: 'Starport', color: '#00d2d3' }),
  Object.freeze({ category: 'gcw', label: 'GCW', color: '#ee5253' }),
  Object.freeze({ category: 'hostile', label: 'Hostile', color: '#ff4757' }),
  Object.freeze({ category: 'friendly', label: 'Friendly', color: '#2ed573' }),
  Object.freeze({ category: 'neutral', label: 'Neutral', color: '#ced6e0' }),
  Object.freeze({ category: 'missile', label: 'Missile', color: '#ff3838' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatNum(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
}

function drawCanvas(ctx, snapshot, selectedId) {
  if (!ctx || !snapshot) return;
  const view = snapshot.view ?? {};
  const width = Number.isFinite(view.width) && view.width > 0 ? view.width : 256;
  const height = Number.isFinite(view.height) && view.height > 0 ? view.height : 256;
  const mode = snapshot.mode ?? 'planet';
  const cx = width * 0.5;
  const cy = height * 0.5;
  const radius = Math.min(cx, cy) - 4;

  // Background
  ctx.clearRect?.(0, 0, width, height);
  ctx.fillStyle = mode === 'spaceRadar' ? '#070b14' : '#0f1722';
  ctx.fillRect?.(0, 0, width, height);

  // Grid or radar rings
  ctx.strokeStyle = mode === 'spaceRadar' ? 'rgba(90, 180, 255, 0.28)' : 'rgba(200, 220, 240, 0.16)';
  ctx.lineWidth = 1;

  if (mode === 'planet') {
    const steps = 4;
    for (let i = 1; i < steps; i += 1) {
      const gx = (width / steps) * i;
      const gy = (height / steps) * i;
      ctx.beginPath?.();
      ctx.moveTo?.(gx, 0);
      ctx.lineTo?.(gx, height);
      ctx.stroke?.();
      ctx.beginPath?.();
      ctx.moveTo?.(0, gy);
      ctx.lineTo?.(width, gy);
      ctx.stroke?.();
    }
  } else {
    for (const frac of [0.33, 0.66, 1.0]) {
      ctx.beginPath?.();
      ctx.arc?.(cx, cy, Math.max(1, radius * frac), 0, Math.PI * 2);
      ctx.stroke?.();
    }
    ctx.beginPath?.();
    ctx.moveTo?.(cx - radius, cy);
    ctx.lineTo?.(cx + radius, cy);
    ctx.moveTo?.(cx, cy - radius);
    ctx.lineTo?.(cx, cy + radius);
    ctx.stroke?.();

    if (mode === 'groundRadar') {
      ctx.fillStyle = 'rgba(110, 210, 255, 0.10)';
      ctx.beginPath?.();
      ctx.moveTo?.(cx, cy);
      ctx.arc?.(cx, cy, Math.max(1, radius), -Math.PI * 0.65, -Math.PI * 0.35);
      ctx.closePath?.();
      ctx.fill?.();
    }
  }

  // Markers
  const list = Array.isArray(snapshot.renderList) ? snapshot.renderList : [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || !Number.isFinite(item.px) || !Number.isFinite(item.py)) continue;

    // GCW / region circle
    if (item.radiusPx > 2 && mode === 'planet') {
      ctx.strokeStyle = item.color || '#ee5253';
      ctx.beginPath?.();
      ctx.arc?.(item.px, item.py, item.radiusPx, 0, Math.PI * 2);
      ctx.stroke?.();
    }

    // Space radar vertical elevation stem
    if (mode === 'spaceRadar' && Number.isFinite(item.stemPy) && Math.abs(item.stemPy - item.py) > 1) {
      ctx.strokeStyle = item.outOfRange ? 'rgba(160, 175, 195, 0.35)' : (item.color || '#ced6e0');
      ctx.beginPath?.();
      ctx.moveTo?.(item.px, item.stemPy);
      ctx.lineTo?.(item.px, item.py);
      ctx.stroke?.();
    }

    ctx.fillStyle = item.outOfRange ? '#6c7a89' : (item.color || '#dfe4ea');
    const dotSize = item.kind === 'player' ? 4.5 : (item.kind === 'missile' ? 3.5 : 3);
    ctx.beginPath?.();
    if (item.kind === 'missile') {
      ctx.moveTo?.(item.px, item.py - dotSize - 1);
      ctx.lineTo?.(item.px + dotSize, item.py + dotSize);
      ctx.lineTo?.(item.px - dotSize, item.py + dotSize);
      ctx.closePath?.();
    } else {
      ctx.arc?.(item.px, item.py, dotSize, 0, Math.PI * 2);
    }
    ctx.fill?.();

    if (selectedId && item.id === selectedId) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath?.();
      ctx.arc?.(item.px, item.py, dotSize + 4, 0, Math.PI * 2);
      ctx.stroke?.();
      ctx.lineWidth = 1;
    }
  }
}

export function mountMinimapPanel(container, runtime, opts = {}) {
  const doc = container?.ownerDocument ?? globalThis.document;
  if (!container || !doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountMinimapPanel requires a DOM container element.');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const width = Number.isFinite(options.width) && options.width > 0 ? options.width : 256;
  const height = Number.isFinite(options.height) && options.height > 0 ? options.height : 256;
  const hitRadiusPx = Number.isFinite(options.hitRadiusPx) && options.hitRadiusPx >= 0 ? options.hitRadiusPx : 10;
  const onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;

  const listeners = [];
  function on(target, eventName, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler);
    listeners.push({ target, eventName, handler });
  }

  const el = makeEl(doc, 'section', 'parity-minimap-panel');
  el.dataset.parityFeature = 'minimap-canvas';
  el.setAttribute('data-parity-panel', 'minimap-canvas');

  // Header
  const header = makeEl(doc, 'header', 'parity-minimap-header');
  const titleEl = makeEl(doc, 'h2', 'parity-minimap-title', options.title ?? 'Minimap & Radar');
  const statusEl = makeEl(doc, 'div', 'parity-minimap-status', 'planet · 1.0x');
  statusEl.setAttribute('data-minimap-status', 'true');
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  el.appendChild(header);

  // Mode tabs
  const tabsWrap = makeEl(doc, 'div', 'parity-minimap-tabs');
  tabsWrap.setAttribute('data-minimap-tabs', 'true');
  const modeButtons = new Map();
  for (const modeInfo of MODE_LABELS) {
    const btn = makeEl(doc, 'button', 'parity-minimap-tab', modeInfo.label);
    btn.type = 'button';
    btn.setAttribute('data-minimap-mode', modeInfo.id);
    btn.setAttribute('aria-pressed', 'false');
    on(btn, 'click', () => {
      if (destroyed) return;
      runtime?.setMode?.(modeInfo.id);
    });
    modeButtons.set(modeInfo.id, btn);
    tabsWrap.appendChild(btn);
  }
  el.appendChild(tabsWrap);

  // Zoom controls
  const controlsWrap = makeEl(doc, 'div', 'parity-minimap-controls');
  controlsWrap.setAttribute('data-minimap-controls', 'true');

  const zoomInBtn = makeEl(doc, 'button', 'parity-minimap-btn', '+');
  zoomInBtn.type = 'button';
  zoomInBtn.setAttribute('data-minimap-action', 'zoom-in');
  on(zoomInBtn, 'click', () => {
    if (destroyed || !runtime) return;
    const snap = runtime.getSnapshot?.();
    const curZoom = Number.isFinite(snap?.view?.zoom) ? snap.view.zoom : 1;
    runtime.setZoom?.(curZoom * 2);
  });

  const zoomOutBtn = makeEl(doc, 'button', 'parity-minimap-btn', '-');
  zoomOutBtn.type = 'button';
  zoomOutBtn.setAttribute('data-minimap-action', 'zoom-out');
  on(zoomOutBtn, 'click', () => {
    if (destroyed || !runtime) return;
    const snap = runtime.getSnapshot?.();
    const curZoom = Number.isFinite(snap?.view?.zoom) ? snap.view.zoom : 1;
    runtime.setZoom?.(curZoom * 0.5);
  });

  const resetBtn = makeEl(doc, 'button', 'parity-minimap-btn', 'Reset');
  resetBtn.type = 'button';
  resetBtn.setAttribute('data-minimap-action', 'reset');
  on(resetBtn, 'click', () => {
    if (destroyed || !runtime) return;
    runtime.setCenter?.(0, 0);
    runtime.setZoom?.(1);
    lastSelected = null;
    updateSelectionReadout(null);
  });

  controlsWrap.appendChild(zoomInBtn);
  controlsWrap.appendChild(zoomOutBtn);
  controlsWrap.appendChild(resetBtn);
  el.appendChild(controlsWrap);

  // Canvas (Canvas2D optional and guarded for mock DOMs)
  const canvasWrap = makeEl(doc, 'div', 'parity-minimap-canvas-wrap');
  const canvas = makeEl(doc, 'canvas', 'parity-minimap-canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('width', String(width));
  canvas.setAttribute('height', String(height));
  canvas.setAttribute('data-minimap-canvas', 'true');
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  canvasWrap.appendChild(canvas);
  el.appendChild(canvasWrap);

  // Marker legend
  const legendEl = makeEl(doc, 'ul', 'parity-minimap-legend');
  legendEl.setAttribute('data-minimap-legend', 'true');
  for (const entry of LEGEND_ITEMS) {
    const li = makeEl(doc, 'li', 'parity-minimap-legend-item', entry.label);
    li.setAttribute('data-legend-category', entry.category);
    const swatch = makeEl(doc, 'span', 'parity-minimap-swatch');
    if (swatch.style) swatch.style.backgroundColor = entry.color;
    li.appendChild(swatch);
    legendEl.appendChild(li);
  }
  el.appendChild(legendEl);

  // Selection readout
  const selectionEl = makeEl(doc, 'div', 'parity-minimap-selection', 'Selected: none');
  selectionEl.setAttribute('data-minimap-selection', 'true');
  el.appendChild(selectionEl);

  // Accessible marker summary list
  const markerSummaryEl = makeEl(doc, 'div', 'parity-minimap-count', 'Markers: 0');
  markerSummaryEl.setAttribute('data-minimap-count', 'true');
  el.appendChild(markerSummaryEl);

  let destroyed = false;
  let lastSelected = null;

  function updateSelectionReadout(hit) {
    if (!hit) {
      selectionEl.textContent = 'Selected: none';
      selectionEl.setAttribute('data-selected-id', '');
      return;
    }
    const label = hit.label || hit.id;
    const cat = hit.blipClass || hit.category || hit.kind || 'other';
    selectionEl.textContent =
      `Selected: ${label} [${cat}] (${formatNum(hit.x)}, ${formatNum(hit.z)})`;
    selectionEl.setAttribute('data-selected-id', String(hit.id ?? ''));
  }

  on(canvas, 'click', (event) => {
    if (destroyed || !runtime || typeof runtime.hitTest !== 'function') return;
    let px = event?.offsetX;
    let py = event?.offsetY;
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      if (Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)) {
        const rect = typeof canvas.getBoundingClientRect === 'function'
          ? canvas.getBoundingClientRect()
          : { left: 0, top: 0 };
        px = event.clientX - (Number.isFinite(rect?.left) ? rect.left : 0);
        py = event.clientY - (Number.isFinite(rect?.top) ? rect.top : 0);
      }
    }
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    const hit = runtime.hitTest(px, py, hitRadiusPx);
    lastSelected = hit;
    updateSelectionReadout(hit);
    if (onSelect) onSelect(hit);
  });

  function update(snapshot) {
    if (destroyed) return;
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : null;
    if (!snap) return;

    const mode = snap.mode ?? 'planet';
    const zoom = Number.isFinite(snap.view?.zoom) ? snap.view.zoom : 1;
    const place = mode === 'spaceRadar' ? (snap.scene || 'space') : (snap.planet || 'tatooine');
    const renderList = Array.isArray(snap.renderList) ? snap.renderList : [];

    statusEl.textContent = `${place} · ${mode} · ${formatNum(zoom, 1)}x`;
    el.setAttribute('data-minimap-mode', mode);
    markerSummaryEl.textContent = `Markers: ${renderList.length} visible / ${snap.markerCount ?? renderList.length} total`;

    for (const [modeId, btn] of modeButtons.entries()) {
      const active = modeId === mode;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    if (snap.selectedId) {
      const found = renderList.find((m) => m.id === snap.selectedId) ?? lastSelected;
      if (found && found.id === snap.selectedId) {
        updateSelectionReadout(found);
      }
    } else if (lastSelected && !snap.selectedId) {
      lastSelected = null;
      updateSelectionReadout(null);
    }

    // Keep legend clean without rebuilding static items unless custom categories arrive.
    if (ctx) {
      drawCanvas(ctx, snap, snap.selectedId ?? lastSelected?.id ?? null);
    }
  }

  container.appendChild(el);
  const unsub = runtime && typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => update(snap))
    : null;

  const initialSnap = options.snapshot ??
    (runtime && typeof runtime.getSnapshot === 'function' ? runtime.getSnapshot() : null);
  if (initialSnap) update(initialSnap);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsub === 'function') unsub();
    for (const { target, eventName, handler } of listeners) {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    listeners.length = 0;
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof container.removeChild === 'function' && el.parentNode === container) {
      container.removeChild(el);
    }
  }

  return { el, update, destroy };
}
