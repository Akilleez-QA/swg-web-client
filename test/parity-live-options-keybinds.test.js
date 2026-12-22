import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAMERA_BOUNDS,
  DEFAULT_STORAGE_KEY,
  GRAPHICS_PRESET_NAMES,
  GRAPHICS_PRESETS,
  OPTION_CATEGORIES,
  OPTION_SCHEMA_VERSION,
  canonicalizeKeyCombo,
  createOptionsKeybindsRuntime,
  isReservedKeyCombo,
} from '../lib/parity/live-options-keybinds.js';
import {
  CAMERA_MAX_PITCH_FABS,
  CAMERA_THIRD_PERSON_MIN_PITCH,
} from '../lib/parity/ground-kinematics.js';
import { mountOptionsKeybindsPanel } from '../public/parity-options-keybinds.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.name = '';
      this.min = '';
      this.max = '';
      this.step = '';
      this.value = '';
      this.checked = false;
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    listenerCount(type) {
      if (type) return this._listeners.get(type)?.size ?? 0;
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      return total;
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  function walk(node, predicate, out = []) {
    if (predicate(node)) out.push(node);
    for (const child of node.children ?? []) walk(child, predicate, out);
    return out;
  }

  return { doc, MockElement, walk };
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('createOptionsKeybindsRuntime exposes frozen API, defaults, and wired parity bounds', () => {
  const rt = createOptionsKeybindsRuntime();
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(OPTION_CATEGORIES, ['graphics', 'audio', 'controls', 'hud', 'network']);
  assert.deepEqual(GRAPHICS_PRESET_NAMES, ['classic', 'remaster', 'ultra']);
  assert.equal(CAMERA_BOUNDS.maxPitchFabs, CAMERA_MAX_PITCH_FABS);
  assert.equal(CAMERA_BOUNDS.thirdPersonMinPitch, CAMERA_THIRD_PERSON_MIN_PITCH);

  assert.equal(rt.getOption('graphics', 'preset'), 'custom');
  assert.equal(rt.getOption('audio', 'masterVolume'), 0.8);
  assert.equal(rt.getOption('controls', 'cameraFov'), 65);
  assert.equal(rt.getOption('hud', 'scale'), 1.0);
  assert.equal(rt.getOption('network', 'bandwidthProfile'), 'balanced');
  assert.equal(rt.getOption('graphics', 'nonexistent'), undefined);
  assert.equal(rt.getOption('__proto__', 'polluted'), undefined);

  const snap = rt.getSnapshot();
  assert.equal(snap.schemaVersion, OPTION_SCHEMA_VERSION);
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.options), true);
  assert.equal(Object.isFrozen(snap.options.graphics), true);
  assert.equal(Object.isFrozen(snap.keybinds), true);
  assert.equal(Object.isFrozen(snap.derived), true);
  assert.equal(Object.isFrozen(snap.derived.flora), true);
  assert.equal(snap.derived.camera.maxPitchFabs, CAMERA_MAX_PITCH_FABS);
  assert.equal(snap.derived.camera.thirdPersonMinPitch, CAMERA_THIRD_PERSON_MIN_PITCH);
  assert.throws(() => {
    snap.options.graphics.shadows = 'ultra';
  });
});

test('graphics presets apply cleanly and historical flora profile pins DeterministicFloraSeeder density to 1', () => {
  const rt = createOptionsKeybindsRuntime();

  for (const name of ['Classic', 'Remaster', 'Ultra']) {
    const res = rt.applyPreset(name);
    assert.equal(res.ok, true);
    assert.equal(res.preset, name.toLowerCase());
    const expected = GRAPHICS_PRESETS[name.toLowerCase()];
    for (const [k, v] of Object.entries(expected)) {
      assert.equal(rt.getOption('graphics', k), v, `${name}.${k}`);
    }
  }

  // Case-insensitive unknown/custom presets fail without mutating state.
  assert.equal(rt.applyPreset('custom').ok, false);
  assert.equal(rt.applyPreset('hyper').ok, false);
  assert.equal(rt.getOption('graphics', 'preset'), 'ultra');

  // Tweaking one graphics field switches preset to 'custom'.
  const tweak = rt.setOption('graphics', 'shadows', 'low');
  assert.equal(tweak.ok, true);
  assert.equal(rt.getOption('graphics', 'preset'), 'custom');

  // Historical flora profile enforces densityMultiplier === 1 even if requested density > 1.
  rt.setOption('graphics', 'floraProfile', 'historical');
  rt.setOption('graphics', 'floraDensity', 3.5);
  assert.equal(rt.getSnapshot().derived.flora.profile, 'historical');
  assert.equal(rt.getSnapshot().derived.flora.requestedDensity, 3.5);
  assert.equal(rt.getSnapshot().derived.flora.densityMultiplier, 1);

  // HD flora profile honors densityMultiplier up to 4.
  rt.setOption('graphics', 'floraProfile', 'hd');
  assert.equal(rt.getSnapshot().derived.flora.densityMultiplier, 3.5);
});

test('setOption clamps finite numbers, rounds integer fields, rejects non-finite/invalid types, and updates derived audio', () => {
  const rt = createOptionsKeybindsRuntime();

  const overVol = rt.setOption('audio', 'masterVolume', 2.5);
  assert.equal(overVol.ok, true);
  assert.equal(overVol.clamped, true);
  assert.equal(overVol.value, 1);

  const underVol = rt.setOption('audio', 'sfxVolume', -0.4);
  assert.equal(underVol.ok, true);
  assert.equal(underVol.clamped, true);
  assert.equal(underVol.value, 0);

  const fovClamp = rt.setOption('controls', 'cameraFov', 150.7);
  assert.equal(fovClamp.ok, true);
  assert.equal(fovClamp.value, 110);

  const capRound = rt.setOption('graphics', 'frameCap', 143.6);
  assert.equal(capRound.ok, true);
  assert.equal(capRound.value, 144);

  // Derived audio respects master and per-channel mute toggles.
  rt.setOption('audio', 'masterVolume', 0.5);
  rt.setOption('audio', 'musicVolume', 0.8);
  assert.equal(rt.getSnapshot().derived.audio.music, 0.4);
  rt.setOption('audio', 'musicMuted', true);
  assert.equal(rt.getSnapshot().derived.audio.music, 0);
  rt.setOption('audio', 'musicMuted', false);
  rt.setOption('audio', 'masterMuted', true);
  assert.equal(rt.getSnapshot().derived.audio.music, 0);
  assert.equal(rt.getSnapshot().derived.audio.master, 0);

  // Reject NaN, Infinity, wrong types, unknown and prototype keys.
  assert.equal(rt.setOption('audio', 'masterVolume', Number.NaN).reason, 'invalidNumber');
  assert.equal(rt.setOption('audio', 'masterVolume', Number.POSITIVE_INFINITY).reason, 'invalidNumber');
  assert.equal(rt.setOption('audio', 'masterVolume', '0.5').reason, 'invalidNumber');
  assert.equal(rt.setOption('hud', 'tooltips', 1).reason, 'invalidBoolean');
  assert.equal(rt.setOption('network', 'bandwidthProfile', 'warp').reason, 'invalidEnum');
  assert.equal(rt.setOption('bogus', 'x', 1).reason, 'unknownCategory');
  assert.equal(rt.setOption('hud', 'bogus', 1).reason, 'unknownKey');
  assert.equal(rt.setOption('__proto__', 'x', 1).reason, 'forbiddenKey');
  assert.equal(rt.setOption('hud', 'constructor', 1).reason, 'forbiddenKey');
});

test('keybind canonicalization, reserved rejection, conflict detection, swap/steal, unbind, and resolveAction', () => {
  assert.equal(canonicalizeKeyCombo('shift + control + f1'), 'Ctrl+Shift+F1');
  assert.equal(canonicalizeKeyCombo('option+spacebar'), 'Alt+Space');
  assert.equal(canonicalizeKeyCombo('cmd+k'), 'Meta+K');
  assert.equal(canonicalizeKeyCombo('  esc '), 'Escape');
  assert.equal(canonicalizeKeyCombo('Ctrl+Ctrl+A'), null);
  assert.equal(canonicalizeKeyCombo('Ctrl+Shift'), null);
  assert.equal(canonicalizeKeyCombo('A+B'), null);
  assert.equal(canonicalizeKeyCombo(''), null);
  assert.equal(isReservedKeyCombo('ctrl+w'), true);
  assert.equal(isReservedKeyCombo('F12'), true);
  assert.equal(isReservedKeyCombo('Shift+F1'), false);

  const rt = createOptionsKeybindsRuntime();
  assert.equal(rt.resolveAction('shift+f1'), 'toolbar.paneNext');
  assert.equal(rt.resolveAction('invalid+++combo'), null);

  // Reserved browser combo rejected.
  const reserved = rt.bindKey('hud.options', 'control+r');
  assert.equal(reserved.ok, false);
  assert.equal(reserved.reason, 'reservedCombo');

  // Unknown / forbidden actionId rejected.
  assert.equal(rt.bindKey('unknown.action', 'G').reason, 'unknownAction');
  assert.equal(rt.bindKey('__proto__', 'G').reason, 'invalidActionId');

  // Conflict rejected by default and exposed via snapshot.lastConflict.
  const clash = rt.bindKey('hud.inventory', 'shift + f1');
  assert.equal(clash.ok, false);
  assert.equal(clash.reason, 'conflict');
  assert.equal(clash.conflictWith, 'toolbar.paneNext');
  assert.equal(rt.getSnapshot().lastConflict.actionId, 'hud.inventory');
  assert.equal(rt.getSnapshot().lastConflict.combo, 'Shift+F1');
  assert.equal(rt.resolveAction('I'), 'hud.inventory');

  // Swap resolves conflict cleanly and clears lastConflict.
  const swapped = rt.bindKey('hud.inventory', 'Shift+F1', { onConflict: 'swap' });
  assert.equal(swapped.ok, true);
  assert.equal(swapped.resolvedConflictWith, 'toolbar.paneNext');
  assert.equal(rt.resolveAction('Shift+F1'), 'hud.inventory');
  assert.equal(rt.resolveAction('I'), 'toolbar.paneNext');
  assert.equal(rt.getSnapshot().lastConflict, null);

  // Steal unbinds previous owner.
  const stolen = rt.bindKey('hud.map', 'I', { onConflict: 'steal' });
  assert.equal(stolen.ok, true);
  assert.equal(rt.resolveAction('I'), 'hud.map');
  assert.equal(rt.getSnapshot().keybinds['toolbar.paneNext'], null);

  // Unbind clears binding.
  const unbound = rt.unbindKey('hud.map');
  assert.equal(unbound.ok, true);
  assert.equal(unbound.previousCombo, 'I');
  assert.equal(rt.resolveAction('I'), null);
});

test('exportConfig / importConfig round-trip and strict schema + prototype-pollution rejection', () => {
  const rt = createOptionsKeybindsRuntime();
  rt.applyPreset('remaster');
  rt.setOption('audio', 'ambientVolume', 0.35);
  rt.setOption('controls', 'invertY', true);
  rt.setOption('hud', 'chatTimestamps', true);
  rt.setOption('network', 'debugOverlay', true);
  rt.bindKey('combat.peace', 'Shift+F9');

  const exported = rt.exportConfig();
  assert.equal(typeof exported, 'string');

  const rt2 = createOptionsKeybindsRuntime();
  const imported = rt2.importConfig(exported);
  assert.equal(imported.ok, true);
  assert.equal(rt2.getOption('graphics', 'preset'), 'remaster');
  assert.equal(rt2.getOption('audio', 'ambientVolume'), 0.35);
  assert.equal(rt2.getOption('controls', 'invertY'), true);
  assert.equal(rt2.getOption('hud', 'chatTimestamps'), true);
  assert.equal(rt2.getOption('network', 'debugOverlay'), true);
  assert.equal(rt2.resolveAction('Shift+F9'), 'combat.peace');

  // Prototype-pollution payloads rejected atomically without mutating state or Object.prototype.
  const before = rt2.exportConfig();
  assert.equal(rt2.importConfig('{"__proto__":{"polluted":true}}').reason, 'forbiddenKey');
  assert.equal(rt2.importConfig('{"options":{"constructor":{"x":1}}}').reason, 'forbiddenKey');
  assert.equal(({}).polluted, undefined);

  const nonEnumProto = {};
  Object.defineProperty(nonEnumProto, '__proto__', { value: { x: 1 }, enumerable: false });
  assert.equal(rt2.importConfig(nonEnumProto).reason, 'forbiddenKey');

  // Unknown keys, out-of-range numbers, non-finite numbers, invalid JSON, duplicate/reserved keybinds rejected.
  assert.equal(rt2.importConfig('not-json').reason, 'invalidJson');
  assert.equal(rt2.importConfig([]).reason, 'invalidConfigType');
  assert.equal(rt2.importConfig({ extraTop: 1 }).reason, 'unknownTopLevelKey');
  assert.equal(rt2.importConfig({ schemaVersion: 99 }).reason, 'unsupportedSchemaVersion');
  assert.equal(rt2.importConfig({ options: { bogusCat: {} } }).reason, 'unknownCategory');
  assert.equal(rt2.importConfig({ options: { hud: { bogusKey: true } } }).reason, 'unknownKey');
  assert.equal(rt2.importConfig({ options: { audio: { masterVolume: 1.5 } } }).reason, 'outOfRange');
  assert.equal(rt2.importConfig({ options: { audio: { masterVolume: Number.NaN } } }).reason, 'invalidNumber');
  assert.equal(rt2.importConfig({ options: { audio: { masterVolume: Number.POSITIVE_INFINITY } } }).reason, 'invalidNumber');
  assert.equal(rt2.importConfig({ options: { graphics: { frameCap: 60.5 } } }).reason, 'nonInteger');
  assert.equal(rt2.importConfig({ keybinds: { 'bad.action': 'G' } }).reason, 'unknownAction');
  assert.equal(rt2.importConfig({ keybinds: { 'hud.map': 'Ctrl+W' } }).reason, 'reservedCombo');
  assert.equal(rt2.importConfig({ keybinds: { 'hud.map': 'W', 'move.forward': 'W' } }).reason, 'duplicateKeybind');

  // State remains unchanged after all rejected imports.
  assert.equal(rt2.exportConfig(), before);
});

test('mock storage persistence guards errors, survives reload, and notifies subscribers on resetCategory/reset', () => {
  const storage = createMemoryStorage();
  const rt1 = createOptionsKeybindsRuntime({ storage });
  const seen = [];
  const unsub = rt1.subscribe((snap) => seen.push(snap.revision));

  rt1.applyPreset('ultra');
  rt1.setOption('hud', 'damageNumbers', false);
  rt1.bindKey('camera.toggleChase', 'Shift+Y');
  assert.ok(storage.map.has(DEFAULT_STORAGE_KEY));
  assert.deepEqual(seen, [1, 2, 3]);

  // Reload into fresh runtime from same storage.
  const rt2 = createOptionsKeybindsRuntime({ storage });
  assert.equal(rt2.getOption('graphics', 'preset'), 'ultra');
  assert.equal(rt2.getOption('hud', 'damageNumbers'), false);
  assert.equal(rt2.resolveAction('Shift+Y'), 'camera.toggleChase');

  // Unsubscribe stops notifications.
  unsub();
  unsub(); // idempotent
  rt1.resetCategory('hud');
  assert.equal(rt1.getOption('hud', 'damageNumbers'), true);
  assert.equal(rt1.getOption('graphics', 'preset'), 'ultra');
  assert.equal(seen.length, 3);

  rt1.reset();
  assert.equal(rt1.getOption('graphics', 'preset'), 'custom');
  assert.equal(rt1.resolveAction('Y'), 'camera.toggleChase');

  // Corrupted storage falls back safely to defaults.
  const badStorage = createMemoryStorage({ [DEFAULT_STORAGE_KEY]: '{"__proto__":{"evil":1}}' });
  const rtBad = createOptionsKeybindsRuntime({ storage: badStorage });
  assert.equal(rtBad.getOption('graphics', 'preset'), 'custom');

  // Throwing storage never crashes runtime and records lastError.
  const throwingStorage = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('quota');
    },
  };
  const rtThrow = createOptionsKeybindsRuntime({ storage: throwingStorage });
  assert.equal(rtThrow.getSnapshot().persistence.lastError, 'denied');
  assert.equal(rtThrow.setOption('audio', 'masterVolume', 0.4).ok, true);
  assert.equal(rtThrow.getSnapshot().persistence.lastError, 'quota');
});

test('mountOptionsKeybindsPanel mounts tabs, handles presets/controls/keybind conflicts/IO, and destroys idempotently', () => {
  const { doc, walk } = createMockDom();
  const container = doc.createElement('div');
  const rt = createOptionsKeybindsRuntime();
  const panel = mountOptionsKeybindsPanel(container, rt, { document: doc });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'options-keybinds');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'options-keybinds');
  assert.equal(container.children.length, 1);

  // Verify all 6 tabs exist with expected labels.
  const tabs = walk(panel.el, (n) => n.getAttribute?.('role') === 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Graphics', 'Audio', 'Controls', 'HUD', 'Keybinds', 'Import/Export'],
  );

  // Clicking Ultra preset updates runtime and pressed state.
  const ultraBtn = walk(panel.el, (n) => n.dataset?.preset === 'ultra')[0];
  ultraBtn.dispatchEvent('click');
  assert.equal(rt.getOption('graphics', 'preset'), 'ultra');
  assert.equal(ultraBtn.getAttribute('aria-pressed'), 'true');

  // Tab switch reveals Audio panel.
  const audioTab = tabs.find((t) => t.dataset.tab === 'audio');
  const audioPanel = walk(panel.el, (n) => n.dataset?.panel === 'audio')[0];
  audioTab.dispatchEvent('click');
  assert.equal(audioPanel.hidden, false);

  // Range & checkbox controls propagate to runtime.
  const masterSlider = walk(panel.el, (n) => n.name === 'audio.masterVolume')[0];
  masterSlider.value = '0.25';
  masterSlider.dispatchEvent('input');
  assert.equal(rt.getOption('audio', 'masterVolume'), 0.25);

  const bloomCheck = walk(panel.el, (n) => n.name === 'graphics.bloom')[0];
  bloomCheck.checked = false;
  bloomCheck.dispatchEvent('change');
  assert.equal(rt.getOption('graphics', 'bloom'), false);

  // Reset Category button restores graphics defaults.
  const resetGraphicsBtn = walk(
    panel.el,
    (n) => n.dataset?.role === 'reset-category' && n.dataset?.category === 'graphics',
  )[0];
  resetGraphicsBtn.dispatchEvent('click');
  assert.equal(rt.getOption('graphics', 'preset'), 'custom');

  // Keybind conflict displays badge via textContent.
  const invInput = walk(
    panel.el,
    (n) => n.dataset?.role === 'keybind-input' && n.dataset?.action === 'hud.inventory',
  )[0];
  const invBindBtn = walk(
    panel.el,
    (n) => n.dataset?.role === 'bind-key' && n.dataset?.action === 'hud.inventory',
  )[0];
  invInput.value = 'Shift+F1';
  invBindBtn.dispatchEvent('click');

  const conflictBadge = walk(panel.el, (n) => n.dataset?.role === 'conflict-badge')[0];
  assert.equal(conflictBadge.hidden, false);
  assert.match(conflictBadge.textContent, /Conflict: Shift\+F1/);
  assert.match(conflictBadge.textContent, /toolbar\.paneNext/);

  // Export & invalid Import in IO tab.
  const exportBtn = walk(panel.el, (n) => n.dataset?.role === 'export-config')[0];
  const importBtn = walk(panel.el, (n) => n.dataset?.role === 'import-config')[0];
  const textarea = walk(panel.el, (n) => n.dataset?.role === 'config-textarea')[0];
  const ioStatus = walk(panel.el, (n) => n.dataset?.role === 'io-status')[0];

  exportBtn.dispatchEvent('click');
  assert.equal(JSON.parse(textarea.value).schemaVersion, OPTION_SCHEMA_VERSION);
  assert.equal(ioStatus.dataset.state, 'ok');

  textarea.value = '{"__proto__":{"x":1}}';
  importBtn.dispatchEvent('click');
  assert.equal(ioStatus.dataset.state, 'error');
  assert.match(ioStatus.textContent, /forbiddenKey/);

  // XSS-safe: script-like payload in import stays raw text, never parsed HTML.
  textarea.value = '<img src=x onerror=alert(1)>';
  importBtn.dispatchEvent('click');
  assert.equal(ioStatus.dataset.state, 'error');
  assert.match(ioStatus.textContent, /invalidJson/);

  // Destroy removes element and listeners idempotently.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  const listenersAfter = walk(panel.el, () => true).reduce((sum, n) => sum + n.listenerCount(), 0);
  assert.equal(listenersAfter, 0);

  // Calling update() after destroy is a safe no-op.
  panel.update(rt.getSnapshot());
});

test('public/parity-options-keybinds.js contains zero unsafe sinks or node-only globals', () => {
  const src = readFileSync(join(REPO_ROOT, 'public/parity-options-keybinds.js'), 'utf8');
  const forbidden = [
    ['innerHTML', /\binnerHTML\b/],
    ['outerHTML', /\bouterHTML\b/],
    ['insertAdjacentHTML', /\binsertAdjacentHTML\b/],
    ['document.write', /\bdocument\.write\b/],
    ['eval()', /\beval\s*\(/],
    ['new Function', /\bnew\s+Function\b/],
    ['process.', /\bprocess\./],
    ['node:', /['"]node:/],
  ];
  for (const [label, re] of forbidden) {
    assert.equal(re.test(src), false, `Found forbidden pattern ${label}`);
  }
});
