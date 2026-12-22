// Pure-DOM Audio, Music, Spatial SFX & Audio-Zone control panel.
// Zero unsafe markup sinks, zero dynamic code execution, zero external deps,
// zero browser globals required at module import time.

const BUS_ORDER = ['master', 'music', 'sfx', 'ambient', 'ui'];
const BUS_LABELS = {
  master: 'Master',
  music: 'Music',
  sfx: 'SFX',
  ambient: 'Ambient',
  ui: 'UI',
};

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function fmtNum(v, digits = 2) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '0.00';
}

function fmtPct(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '0%';
  return `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`;
}

function makeSection(doc, titleText, className) {
  const section = doc.createElement('section');
  section.className = className;
  const heading = doc.createElement('h3');
  heading.textContent = titleText;
  section.appendChild(heading);
  return section;
}

function makeLabeledRow(doc, labelText) {
  const row = doc.createElement('div');
  row.className = 'parity-audio-fx-row';
  const label = doc.createElement('span');
  label.className = 'parity-audio-fx-label';
  label.textContent = labelText;
  const value = doc.createElement('span');
  value.className = 'parity-audio-fx-value';
  value.textContent = '';
  row.appendChild(label);
  row.appendChild(value);
  return { row, value };
}

function formatSfxItem(item) {
  if (!item || typeof item !== 'object') return 'unknown sfx';
  const name = item.effectName || item.type || 'sfx';
  const label = item.label ? ` [${item.label}]` : '';
  const gainText = `gain ${fmtNum(item.spatialGain, 2)}`;
  if (item.kind === 'loc' && item.location) {
    const dist = item.distance == null ? '--' : `${fmtNum(item.distance, 1)}m`;
    return `${name}${label} @ (${fmtNum(item.location.x, 1)}, ${fmtNum(item.location.y, 1)}, ${fmtNum(item.location.z, 1)}) | ${dist} | ${gainText}`;
  }
  const target = item.objectId ? ` -> ${item.objectId}` : '';
  const hp = item.hardpoint ? `:${item.hardpoint}` : '';
  return `${name}${label}${target}${hp} | ${gainText}`;
}

export function mountAudioFxPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountAudioFxPanel requires a valid DOM document');
  }
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountAudioFxPanel requires a valid container element');
  }
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('mountAudioFxPanel requires a runtime instance');
  }

  const listeners = [];
  let destroyed = false;
  let currentMuted = false;

  function listen(target, event, handler) {
    target.addEventListener(event, handler);
    listeners.push({ target, event, handler });
  }

  const el = doc.createElement('div');
  el.className = 'parity-audio-fx-panel';
  if (el.dataset) {
    el.dataset.parityFeature = 'audio-fx';
  }
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('data-parity-feature', 'audio-fx');
  }

  // Header & mute toggle
  const headerBar = doc.createElement('div');
  headerBar.className = 'parity-audio-fx-header';
  const title = doc.createElement('h2');
  title.className = 'parity-audio-fx-title';
  title.textContent = 'Audio & Spatial SFX';

  const muteBtn = doc.createElement('button');
  muteBtn.type = 'button';
  muteBtn.className = 'parity-audio-fx-mute-btn';
  if (muteBtn.dataset) muteBtn.dataset.role = 'mute-toggle';
  if (typeof muteBtn.setAttribute === 'function') {
    muteBtn.setAttribute('data-role', 'mute-toggle');
    muteBtn.setAttribute('aria-pressed', 'false');
  }
  muteBtn.textContent = 'Mute';

  headerBar.appendChild(title);
  headerBar.appendChild(muteBtn);
  el.appendChild(headerBar);

  listen(muteBtn, 'click', () => {
    if (destroyed || typeof runtime.setMuted !== 'function') return;
    runtime.setMuted(!currentMuted);
  });

  // Mixer bus volume sliders
  const mixerSection = makeSection(doc, 'Mixer Buses', 'parity-audio-fx-mixer');
  const busControls = new Map();

  for (const bus of BUS_ORDER) {
    const row = doc.createElement('label');
    row.className = 'parity-audio-fx-bus-row';
    const caption = doc.createElement('span');
    caption.className = 'parity-audio-fx-bus-label';
    caption.textContent = BUS_LABELS[bus];

    const slider = doc.createElement('input');
    slider.type = 'range';
    slider.name = bus;
    slider.min = '0';
    slider.max = '1';
    slider.step = '0.01';
    slider.value = '1';
    slider.className = 'parity-audio-fx-slider';

    const readout = doc.createElement('span');
    readout.className = 'parity-audio-fx-bus-value';
    readout.textContent = '100%';

    row.appendChild(caption);
    row.appendChild(slider);
    row.appendChild(readout);
    mixerSection.appendChild(row);
    busControls.set(bus, { slider, readout });

    const onChange = () => {
      if (destroyed || typeof runtime.setVolume !== 'function') return;
      const val = Number(slider.value);
      if (Number.isFinite(val)) {
        runtime.setVolume(bus, val);
      }
    };
    listen(slider, 'input', onChange);
    listen(slider, 'change', onChange);
  }
  el.appendChild(mixerSection);

  // Music & Audio Zone readout
  const musicSection = makeSection(doc, 'Music & Zone', 'parity-audio-fx-music');
  const trackRow = makeLabeledRow(doc, 'Track');
  const zoneRow = makeLabeledRow(doc, 'Zone');
  const efxRow = makeLabeledRow(doc, 'EFX');
  musicSection.appendChild(trackRow.row);
  musicSection.appendChild(zoneRow.row);
  musicSection.appendChild(efxRow.row);
  el.appendChild(musicSection);

  // Slowdown low-pass filter indicator
  const filterSection = makeSection(doc, 'Slowdown Filter', 'parity-audio-fx-filter');
  const slowdownBadge = doc.createElement('div');
  slowdownBadge.className = 'parity-audio-fx-slowdown';
  if (slowdownBadge.dataset) slowdownBadge.dataset.role = 'slowdown-indicator';
  if (typeof slowdownBadge.setAttribute === 'function') {
    slowdownBadge.setAttribute('data-role', 'slowdown-indicator');
    slowdownBadge.setAttribute('data-active', 'false');
  }
  slowdownBadge.textContent = 'Inactive | LP 20000 Hz';
  filterSection.appendChild(slowdownBadge);
  el.appendChild(filterSection);

  // Active spatial SFX list
  const sfxSection = makeSection(doc, 'Active Spatial SFX', 'parity-audio-fx-sfx');
  const sfxEmpty = doc.createElement('div');
  sfxEmpty.className = 'parity-audio-fx-empty';
  sfxEmpty.textContent = 'No active spatial SFX';
  const sfxList = doc.createElement('ul');
  sfxList.className = 'parity-audio-fx-sfx-list';
  sfxSection.appendChild(sfxEmpty);
  sfxSection.appendChild(sfxList);
  el.appendChild(sfxSection);

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;

    // Mute state
    currentMuted = Boolean(snapshot.muted);
    muteBtn.textContent = currentMuted ? 'Unmute' : 'Mute';
    if (typeof muteBtn.setAttribute === 'function') {
      muteBtn.setAttribute('aria-pressed', currentMuted ? 'true' : 'false');
    }

    // Bus sliders
    const buses = snapshot.buses ?? {};
    for (const [bus, ctrl] of busControls.entries()) {
      const level = Object.hasOwn(buses, bus) ? buses[bus] : 0;
      const safe = typeof level === 'number' && Number.isFinite(level)
        ? Math.min(1, Math.max(0, level))
        : 0;
      ctrl.slider.value = String(safe);
      ctrl.readout.textContent = currentMuted ? `${fmtPct(safe)} (muted)` : fmtPct(safe);
    }

    // Music track + crossfade
    const music = snapshot.music ?? {};
    const cur = music.currentTrack;
    if (cur && cur.musicName) {
      const mode = cur.loop ? 'loop' : 'once';
      const fade = music.crossfading ? ' | crossfade' : '';
      trackRow.value.textContent = `${cur.musicName} (${mode}${fade})`;
    } else if (music.crossfading && music.previousTrack?.musicName) {
      trackRow.value.textContent = `Fading out: ${music.previousTrack.musicName}`;
    } else {
      trackRow.value.textContent = 'None';
    }

    // Zone & EFX
    const zone = snapshot.zone ?? {};
    const efx = zone.efx ?? {};
    zoneRow.value.textContent = zone.name || 'exterior';
    efxRow.value.textContent = `wet ${fmtNum(efx.wetGain, 2)} | dry ${fmtNum(efx.dryGain, 2)} | LP ${Math.round(Number.isFinite(efx.lowpassHz) ? efx.lowpassHz : 20000)} Hz`;

    // Slowdown filter indicator
    const sd = snapshot.slowdown ?? {};
    const sdActive = Boolean(sd.active);
    const lpHz = Math.round(Number.isFinite(sd.lowpassHz) ? sd.lowpassHz : 20000);
    if (typeof slowdownBadge.setAttribute === 'function') {
      slowdownBadge.setAttribute('data-active', sdActive ? 'true' : 'false');
    }
    if (slowdownBadge.dataset) {
      slowdownBadge.dataset.active = sdActive ? 'true' : 'false';
    }
    slowdownBadge.textContent = sdActive
      ? `Active (${sd.count ?? 1}) | LP ${lpHz} Hz`
      : `Inactive | LP ${lpHz} Hz`;

    // Active spatial SFX queue
    const items = Array.isArray(snapshot.sfx) ? snapshot.sfx : [];
    clearChildren(sfxList);
    if (items.length === 0) {
      sfxEmpty.hidden = false;
    } else {
      sfxEmpty.hidden = true;
      for (const item of items) {
        const li = doc.createElement('li');
        li.className = 'parity-audio-fx-sfx-item';
        li.textContent = formatSfxItem(item);
        sfxList.appendChild(li);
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

  return {
    el,
    update,
    destroy,
  };
}
