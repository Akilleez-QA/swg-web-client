import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  DEFAULT_AUDIO_MIXER,
  createAudioFxRuntime,
} from '../lib/parity/live-audio-fx.js';
import {
  DEFAULT_PRESET_GAIN,
  DEFAULT_WET_BUS_CAP,
  FOOTSTEP_BUS_HEADROOM,
  mapEfxToWebAudio,
} from '../public/native/audio-zones.mjs';
import { mountAudioFxPanel } from '../public/parity-audio-fx.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class WireWriter {
  parts = [];
  u8(v) { this.parts.push(Buffer.from([v & 0xff])); return this; }
  bool(v) { return this.u8(v ? 1 : 0); }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  f32(v) { const b = Buffer.alloc(4); b.writeFloatLE(v); this.parts.push(b); return this; }
  id(v) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); this.parts.push(b); return this; }
  text(s = '') {
    const raw = Buffer.from(s, 'utf8');
    this.u16(raw.length);
    this.parts.push(raw);
    return this;
  }
  vec3(v) { return this.f32(v.x).f32(v.y).f32(v.z); }
  build() { return Buffer.concat(this.parts); }
}

function wireMessage(name, memberCount, writeBody) {
  const w = new WireWriter().u16(memberCount).u32(opcode(name));
  writeBody(w);
  return w.build();
}

function asOffsetView(bytes, pad = 5) {
  const backing = new Uint8Array(bytes.byteLength + pad + 4);
  backing.fill(0xcc);
  backing.set(bytes, pad);
  return backing.subarray(pad, pad + bytes.byteLength);
}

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
      this.hidden = false;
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
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
    queryByClass(cls) {
      const out = [];
      const walk = (node) => {
        if (node.className === cls) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    queryByName(name) {
      const out = [];
      const walk = (node) => {
        if (node.name === name) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    queryByData(key, value) {
      const out = [];
      const walk = (node) => {
        if (node.dataset?.[key] === value) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    collectText() {
      const out = [];
      const walk = (node) => {
        if (node.textContent) out.push(node.textContent);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out.join('\n');
    }
  }

  const document = {
    createElement: (tag) => new MockElement(tag),
  };
  const container = new MockElement('div');
  container.ownerDocument = document;
  return { document, container };
}

test('DEFAULT_AUDIO_MIXER exposes frozen buses and reuses audio-zones constants', () => {
  assert.equal(Object.isFrozen(DEFAULT_AUDIO_MIXER), true);
  assert.equal(Object.isFrozen(DEFAULT_AUDIO_MIXER.buses), true);
  assert.deepEqual(Object.keys(DEFAULT_AUDIO_MIXER.buses), ['master', 'music', 'sfx', 'ambient', 'ui']);
  assert.equal(DEFAULT_AUDIO_MIXER.muted, false);
  assert.equal(DEFAULT_AUDIO_MIXER.presetGain, DEFAULT_PRESET_GAIN);
  assert.equal(DEFAULT_AUDIO_MIXER.wetBusCap, DEFAULT_WET_BUS_CAP);
  assert.equal(DEFAULT_AUDIO_MIXER.footstepHeadroom, FOOTSTEP_BUS_HEADROOM);
});

test('real binary music, effect, loc, stop-by-label, and slowdown packets round-trip', () => {
  const runtime = createAudioFxRuntime({ maxSfx: 3, maxPlaylist: 2 });
  const snapshots = [];
  const unsub = runtime.subscribe((snap) => snapshots.push(snap));

  const music1 = wireMessage('PlayMusicMessage', 5, (w) => {
    w.text('sound/music_tatooine_day.snd').id('1001').u32(0).bool(true);
  });
  const music2 = wireMessage('PlayMusicMessage', 5, (w) => {
    w.text('sound/music_cantina_band.snd').id('2002').u32(1).bool(true);
  });
  const music3 = wireMessage('PlayMusicMessage', 5, (w) => {
    w.text('sound/music_combat.snd').id('3003').u32(2).bool(false);
  });

  assert.equal(runtime.applyPacket(asOffsetView(music1)).applied, true);
  assert.equal(runtime.applyPacket(asOffsetView(music2)).applied, true);

  let snap = runtime.getSnapshot();
  assert.equal(snap.music.currentTrack.musicName, 'sound/music_cantina_band.snd');
  assert.equal(snap.music.previousTrack.musicName, 'sound/music_tatooine_day.snd');
  assert.equal(snap.music.crossfading, true);
  assert.equal(snap.music.crossfadeProgress, 0);
  assert.equal(snap.music.playlist.length, 2);

  // Playlist cap evicts oldest track.
  assert.equal(runtime.applyPacket(music3).applied, true);
  snap = runtime.getSnapshot();
  assert.deepEqual(
    snap.music.playlist.map((t) => t.musicName),
    ['sound/music_cantina_band.snd', 'sound/music_combat.snd'],
  );

  // Object & location effects + bounded SFX cap (maxSfx=3).
  const fxObj1 = wireMessage('PlayClientEffectObjectMessage', 5, (w) => {
    w.text('clienteffect/heal.cef').text('root').id('1001').text('heal_lbl');
  });
  const fxLoc1 = wireMessage('PlayClientEffectLocMessage', 9, (w) => {
    w.text('clienteffect/explosion.cef').text('tatooine').vec3({ x: 20, y: 0, z: 0 }).id('0').f32(0).text('boom_lbl');
  });
  const fxObj2 = wireMessage('PlayClientEffectObjectMessage', 5, (w) => {
    w.text('clienteffect/shield.cef').text('chest').id('1001').text('shield_lbl');
  });
  const fxObj3 = wireMessage('PlayClientEffectObjectMessage', 5, (w) => {
    w.text('clienteffect/buff.cef').text('head').id('1001').text('buff_lbl');
  });

  assert.equal(runtime.applyPacket(asOffsetView(fxObj1)).applied, true);
  assert.equal(runtime.applyPacket(asOffsetView(fxLoc1)).applied, true);
  assert.equal(runtime.applyPacket(asOffsetView(fxObj2)).applied, true);
  snap = runtime.getSnapshot();
  assert.equal(snap.sfx.length, 3);
  assert.equal(snap.sfx[1].kind, 'loc');
  assert.equal(snap.sfx[1].distance, 20);
  assert.ok(snap.sfx[1].spatialGain > 0 && snap.sfx[1].spatialGain < 1);

  // Fourth effect evicts oldest (heal_lbl).
  assert.equal(runtime.applyPacket(fxObj3).applied, true);
  snap = runtime.getSnapshot();
  assert.deepEqual(snap.sfx.map((s) => s.label), ['boom_lbl', 'shield_lbl', 'buff_lbl']);

  // Stop by label via binary wire packet.
  const stopShield = wireMessage('StopClientEffectObjectByLabelMessage', 4, (w) => {
    w.id('1001').text('shield_lbl').bool(true);
  });
  const stopRes = runtime.applyPacket(asOffsetView(stopShield));
  assert.equal(stopRes.applied, true);
  assert.equal(stopRes.stopped, 1);
  assert.equal(stopRes.softTerminate, true);

  // Stop by label via shortened applyMessage alias.
  const aliasRes = runtime.applyMessage({
    type: 'StopClientEffectObjectByLabel',
    objectId: '1001',
    label: 'buff_lbl',
    softTerminate: false,
  });
  assert.equal(aliasRes.applied, true);
  assert.equal(aliasRes.stopped, 1);
  assert.deepEqual(runtime.getSnapshot().sfx.map((s) => s.label), ['boom_lbl']);

  // SlowDownEffectMessage drops low-pass filter cutoff.
  const baseCutoff = runtime.getSnapshot().slowdown.lowpassHz;
  const slowPkt = wireMessage('SlowDownEffectMessage', 7, (w) => {
    w.id('500').id('1001').f32(10).f32(0.5).f32(0.25).u32(3000);
  });
  assert.equal(runtime.applyPacket(asOffsetView(slowPkt)).applied, true);
  snap = runtime.getSnapshot();
  assert.equal(snap.slowdown.active, true);
  assert.equal(snap.slowdown.count, 1);
  assert.equal(snap.slowdown.entries[0].coneLength, 10);
  assert.equal(snap.slowdown.entries[0].expireTime, 3000);
  assert.ok(snap.slowdown.lowpassHz < baseCutoff);

  // Clear music via empty string.
  assert.equal(
    runtime.applyPacket(wireMessage('PlayMusicMessage', 5, (w) => {
      w.text('').id('0').u32(0).bool(false);
    })).applied,
    true,
  );
  assert.equal(runtime.getSnapshot().music.currentTrack, null);
  assert.ok(snapshots.length > 0);

  unsub();
  const countBefore = snapshots.length;
  runtime.setMuted(true);
  assert.equal(snapshots.length, countBefore);
});

test('spatial distance attenuation, listener updates, and NaN guards stay finite', () => {
  const runtime = createAudioFxRuntime({
    refDistance: 5,
    maxDistance: 50,
    rolloffFactor: 1,
    listenerPos: { x: 0, y: 0, z: 0 },
  });

  assert.equal(runtime.getSpatialGain({ x: 0, y: 0, z: 0 }), 1.0);
  assert.equal(runtime.getSpatialGain({ x: 5, y: 0, z: 0 }), 1.0);

  const mid = runtime.getSpatialGain({ x: 10, y: 0, z: 0 });
  const far = runtime.getSpatialGain({ x: 30, y: 0, z: 0 });
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
  assert.ok(far > 0 && far < mid);
  assert.equal(runtime.getSpatialGain({ x: 50, y: 0, z: 0 }), 0.0);
  assert.equal(runtime.getSpatialGain({ x: 500, y: 0, z: 0 }), 0.0);

  // NaN / Infinity / malformed source guards.
  for (const bad of [
    null,
    undefined,
    {},
    { x: Number.NaN, y: 0, z: 0 },
    { x: Infinity, y: 0, z: 0 },
    { x: 0, y: -Infinity, z: 0 },
    [Number.NaN, 1, 2],
  ]) {
    assert.equal(runtime.getSpatialGain(bad), 0);
  }

  // Register a loc SFX at (20, 0, 0), then move listener next to it.
  runtime.applyMessage({
    type: 'PlayClientEffectLocMessage',
    effectName: 'clienteffect/spark.cef',
    planet: 'naboo',
    location: { x: 20, y: 0, z: 0 },
    cell: '0',
    terrainDelta: 0,
    label: 'spark_1',
  });
  const beforeMove = runtime.getSnapshot().sfx[0];
  assert.equal(beforeMove.distance, 20);
  assert.equal(beforeMove.spatialGain, 0.25);

  // Invalid listener updates are ignored cleanly.
  runtime.setListener({ x: Number.NaN, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  assert.deepEqual(runtime.getSnapshot().listener.position, { x: 0, y: 0, z: 0 });
  assert.deepEqual(runtime.getSnapshot().listener.forward, { x: 0, y: 0, z: 1 });

  runtime.setListener({ x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: -10 });
  const afterMove = runtime.getSnapshot().sfx[0];
  assert.equal(afterMove.distance, 0);
  assert.equal(afterMove.spatialGain, 1.0);
  assert.deepEqual(runtime.getSnapshot().listener.forward, { x: 0, y: 0, z: -1 });
});

test('volume clamping, mute toggle, unknown buses, snapshot isolation, and reset', () => {
  const runtime = createAudioFxRuntime();

  assert.equal(runtime.setVolume('master', 1.75), 1.0);
  assert.equal(runtime.setVolume('sfx', -0.4), 0.0);
  assert.equal(runtime.setVolume('music', Infinity), 1.0);
  assert.equal(runtime.setVolume('ambient', -Infinity), 0.0);
  assert.equal(runtime.setVolume('ui', 0.45), 0.45);
  assert.equal(runtime.setVolume('ui', Number.NaN), 0.45);

  // Unknown and prototype keys ignored.
  assert.equal(runtime.setVolume('voice', 0.5), undefined);
  assert.equal(runtime.setVolume('__proto__', 0.5), undefined);
  assert.equal(runtime.setVolume('constructor', 0.5), undefined);

  runtime.setVolume('sfx', 0.5);
  runtime.setMuted(true);
  let snap = runtime.getSnapshot();
  assert.equal(snap.muted, true);
  assert.equal(snap.buses.sfx, 0.5);
  assert.equal(snap.effectiveGains.master, 0);
  assert.equal(snap.effectiveGains.sfx, 0);

  runtime.setMuted(false);
  snap = runtime.getSnapshot();
  assert.equal(snap.effectiveGains.sfx, 0.5);

  // Snapshot immutability & isolation.
  assert.throws(() => { snap.buses.music = 0.01; }, TypeError);
  assert.throws(() => { snap.listener.position.x = 999; }, TypeError);
  assert.throws(() => { snap.zone.efx.wetGain = 99; }, TypeError);
  const fresh = runtime.getSnapshot();
  assert.equal(fresh.buses.music, 1.0);
  assert.equal(fresh.listener.position.x, 0);
  assert.notEqual(fresh.zone.efx.wetGain, 99);

  // Reject malformed packets safely.
  assert.equal(runtime.applyPacket(null).applied, false);
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2])).applied, false);
  assert.equal(runtime.applyPacket(new Uint8Array(16)).applied, false);

  const resetSnap = runtime.reset();
  assert.equal(resetSnap.muted, false);
  assert.deepEqual(resetSnap.buses, DEFAULT_AUDIO_MIXER.buses);
  assert.equal(resetSnap.sfx.length, 0);
  assert.equal(resetSnap.music.currentTrack, null);
  assert.equal(resetSnap.slowdown.active, false);
  assert.equal(resetSnap.stats.packetsApplied, 0);
});

test('audio zone integration reuses audio-zones.mjs mapEfxToWebAudio and handles slowdown interaction', () => {
  const runtime = createAudioFxRuntime();
  const expectedUnderwater = mapEfxToWebAudio({
    density: 0.36,
    diffusion: 1.0,
    gainHF: 0.01,
    decayTime: 1.49,
    reflectionsGain: 0.59,
    lateReverbGain: 7.08,
    airAbsorptionGainHF: 0.994,
    roomRolloffFactor: 0.0,
  });

  const uw = runtime.setZone('UnderWater');
  assert.equal(uw.name, 'underwater');
  assert.equal(uw.matched, true);
  assert.equal(uw.efx.clippedLate, true);
  assert.equal(uw.efx.wetGain, 1.0);
  assert.equal(uw.efx.dryGain, 0.65);
  assert.ok(Math.abs(uw.efx.rawLateGain - 2.2656) < 1e-4);
  assert.deepEqual(uw.efx, expectedUnderwater);

  // Slowdown cutoff never raises an already-muffled underwater lowpass cutoff.
  runtime.applyMessage({
    type: 'SlowDownEffectMessage',
    source: '1',
    target: '2',
    coneLength: 8,
    coneAngle: 0.5,
    slopeAngle: 0.1,
    expireTime: 2000,
  });
  const slowedUnderwater = runtime.getSnapshot();
  assert.equal(slowedUnderwater.slowdown.active, true);
  assert.ok(slowedUnderwater.slowdown.lowpassHz <= uw.efx.lowpassHz);

  // Unknown and prototype keys fall back to exterior.
  for (const name of ['unknown_zone', '__proto__', 'constructor', '']) {
    const res = runtime.setZone(name);
    assert.equal(res.name, 'exterior');
    assert.equal(res.matched, false);
  }
});

test('mountAudioFxPanel renders pure DOM, handles controls, escapes text, and destroys cleanly', () => {
  assert.equal(globalThis.document, undefined);

  const { container } = createMockDom();
  const runtime = createAudioFxRuntime();
  const panel = mountAudioFxPanel(container, runtime);

  assert.equal(panel.el.dataset.parityFeature, 'audio-fx');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'audio-fx');
  assert.equal(container.children.length, 1);

  runtime.setZone('cave');
  runtime.applyMessage({
    type: 'PlayMusicMessage',
    musicName: '<script>alert(1)</script>.snd',
    sourceObjId: '7',
    playType: 0,
    loop: true,
  });
  runtime.applyMessage({
    type: 'PlayClientEffectLocMessage',
    effectName: 'clienteffect/boom.cef',
    planet: 'tatooine',
    location: { x: 10, y: 0, z: 0 },
    cell: '0',
    terrainDelta: 0,
    label: 'boom_ui',
  });
  runtime.applyMessage({
    type: 'SlowDownEffectMessage',
    source: '10',
    target: '20',
    coneLength: 12,
    coneAngle: 0.5,
    slopeAngle: 0.2,
    expireTime: 4000,
  });

  const text = panel.el.collectText();
  assert.match(text, /<script>alert\(1\)<\/script>\.snd \(loop\)/);
  assert.match(text, /cave/);
  assert.match(text, /clienteffect\/boom\.cef \[boom_ui\]/);
  const indicator = panel.el.queryByData('role', 'slowdown-indicator')[0];
  assert.equal(indicator.dataset.active, 'true');
  assert.match(indicator.textContent, /Active \(1\)/);

  // Mute toggle button.
  const muteBtn = panel.el.queryByData('role', 'mute-toggle')[0];
  muteBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().muted, true);
  assert.equal(muteBtn.textContent, 'Unmute');

  // Bus volume slider.
  const musicSlider = panel.el.queryByName('music')[0];
  musicSlider.value = '0.25';
  musicSlider.dispatchEvent('input');
  assert.equal(runtime.getSnapshot().buses.music, 0.25);

  // Destroy detaches and unsubscribes idempotently.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  runtime.setZone('space');
  assert.match(panel.el.collectText(), /cave/);
});

test('static hygiene: zero unsafe sinks, zero external UI imports, zero Math.random', () => {
  const rtSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-audio-fx.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-audio-fx.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-audio-fx.test.js'), 'utf8');
  const forbiddenSinks = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write\s*\(|eval\s*\(|new\s+Function\b)/;

  assert.equal(forbiddenSinks.test(rtSrc), false, 'live-audio-fx.js contains unsafe sink');
  assert.equal(forbiddenSinks.test(uiSrc), false, 'parity-audio-fx.js contains unsafe sink');
  assert.equal(/^\s*import\s+/m.test(uiSrc), false, 'parity-audio-fx.js must have zero imports');
  assert.match(rtSrc, /\.\.\/\.\.\/public\/native\/audio-zones\.mjs/);
  assert.match(rtSrc, /\.\/combat-messages\.js/);
  assert.match(rtSrc, /\.\/index\.js/);
  assert.equal(/\bMath\.random\s*\(/.test(rtSrc), false, 'live-audio-fx.js uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(uiSrc), false, 'parity-audio-fx.js uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test uses Math.random');
});
