// Web Gamepad dual-rumble bridge (Layer A) for the native SwgClient page.
// Served at /native/native-haptics.mjs and attached to Module.SWGHAPTICS before callMain().
// Safe to import in Node tests and browsers without Gamepad API support.

export const MAX_HAPTIC_DURATION_MS = 5000;

function clamp(value, min, max) {
  const n = Number(value);
  if (Number.isNaN(n)) return min;
  if (n <= min) return min;
  if (n >= max) return max;
  return n;
}

function defaultGetGamepads() {
  try {
    const fn = globalThis.navigator?.getGamepads;
    return typeof fn === 'function' ? fn.call(globalThis.navigator) : [];
  } catch {
    return [];
  }
}

function hasDualRumble(actuator) {
  if (!actuator || typeof actuator.playEffect !== 'function') return false;
  // Modern spec exposes actuator.effects[]; legacy Chrome exposes actuator.type.
  const fx = Array.isArray(actuator.effects)
    ? actuator.effects
    : (typeof actuator.type === 'string' && actuator.type ? [actuator.type] : []);
  return fx.includes('dual-rumble');
}

function swallowPromise(result) {
  if (result && typeof result.catch === 'function') {
    result.catch(() => {});
  }
}

function isConnectedPad(pad) {
  return Boolean(pad && pad.connected !== false);
}

/**
 * Create a Web Gamepad dual-rumble haptics controller.
 *
 * @param {object} [options]
 * @param {() => ArrayLike<Gamepad | null | undefined>} [options.getGamepads]
 * @param {() => number} [options.now]
 */
export function createHapticsController({ getGamepads = defaultGetGamepads, now = () => Date.now() } = {}) {
  /** @type {Map<number, number>} padIndex -> expiry timestamp (ms) */
  const activePads = new Map();

  function readPads() {
    try {
      const pads = getGamepads();
      if (!pads || typeof pads !== 'object' || typeof pads.length !== 'number') return [];
      return pads;
    } catch {
      return [];
    }
  }

  function readNow() {
    try {
      const value = Number(now());
      return Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }

  function pruneExpired(currentNow) {
    for (const [idx, expiresAt] of activePads) {
      if (expiresAt <= currentNow) activePads.delete(idx);
    }
  }

  function isSupported(index) {
    const pads = readPads();
    if (index !== undefined && index !== null) {
      if (!Number.isInteger(index) || index < 0) return false;
      const pad = pads[index];
      return isConnectedPad(pad) && hasDualRumble(pad.vibrationActuator);
    }
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (isConnectedPad(pad) && hasDualRumble(pad.vibrationActuator)) return true;
    }
    return false;
  }

  function rumble(indexOrOptions, weakArg, strongArg, durationArg) {
    let weakMagnitude = 0;
    let strongMagnitude = 0;
    let durationMs = 0;
    let index;

    if (indexOrOptions !== null && typeof indexOrOptions === 'object' && !Array.isArray(indexOrOptions)) {
      ({ weakMagnitude = 0, strongMagnitude = 0, durationMs = 0, index } = indexOrOptions);
    } else if (arguments.length > 1 || (indexOrOptions !== undefined && indexOrOptions !== null)) {
      // Positional form (E5-07 library_swg_haptics.js): rumble(index, weakMagnitude, strongMagnitude, durationMs)
      index = indexOrOptions;
      weakMagnitude = weakArg ?? 0;
      strongMagnitude = strongArg ?? 0;
      durationMs = durationArg ?? 0;
    }

    const pads = readPads();
    let padIndex = index;

    if (padIndex !== undefined && padIndex !== null) {
      if (!Number.isInteger(padIndex) || padIndex < 0) {
        return { ok: false, reason: 'invalid-index' };
      }
      const pad = pads[padIndex];
      if (!isConnectedPad(pad)) return { ok: false, reason: 'no-gamepad' };
      if (!pad.vibrationActuator || typeof pad.vibrationActuator.playEffect !== 'function') {
        return { ok: false, reason: 'no-actuator' };
      }
      if (!hasDualRumble(pad.vibrationActuator)) {
        return { ok: false, reason: 'unsupported' };
      }
    } else {
      let hasConnected = false;
      let hasActuator = false;
      padIndex = -1;
      for (let i = 0; i < pads.length; i++) {
        const pad = pads[i];
        if (!isConnectedPad(pad)) continue;
        hasConnected = true;
        const act = pad.vibrationActuator;
        if (act && typeof act.playEffect === 'function') {
          hasActuator = true;
          if (hasDualRumble(act)) {
            padIndex = i;
            break;
          }
        }
      }
      if (padIndex < 0) {
        if (!hasConnected) return { ok: false, reason: 'no-gamepad' };
        if (!hasActuator) return { ok: false, reason: 'no-actuator' };
        return { ok: false, reason: 'unsupported' };
      }
    }

    const strong = clamp(strongMagnitude, 0, 1);
    const weak = clamp(weakMagnitude, 0, 1);
    const duration = Math.round(clamp(durationMs, 0, MAX_HAPTIC_DURATION_MS));
    const actuator = pads[padIndex].vibrationActuator;

    try {
      const result = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration,
        strongMagnitude: strong,
        weakMagnitude: weak,
      });
      swallowPromise(result);
    } catch {
      return { ok: false, reason: 'play-error' };
    }

    const currentNow = readNow();
    if (currentNow !== null) {
      pruneExpired(currentNow);
      if (duration > 0 && (strong > 0 || weak > 0)) {
        activePads.set(padIndex, currentNow + duration);
      } else {
        activePads.delete(padIndex);
      }
    } else if (duration > 0 && (strong > 0 || weak > 0)) {
      activePads.set(padIndex, Infinity);
    } else {
      activePads.delete(padIndex);
    }

    return { ok: true, reason: 'ok' };
  }

  function stopAll() {
    const currentNow = readNow();
    if (currentNow !== null) pruneExpired(currentNow);
    const targets = [...activePads.keys()];
    activePads.clear();

    if (targets.length === 0) return { ok: true, stopped: 0 };

    const pads = readPads();
    let stopped = 0;
    for (const idx of targets) {
      const pad = pads[idx];
      if (!isConnectedPad(pad)) continue;
      const actuator = pad.vibrationActuator;
      if (!actuator) continue;

      try {
        if (typeof actuator.reset === 'function') {
          swallowPromise(actuator.reset());
          stopped++;
        } else if (hasDualRumble(actuator)) {
          swallowPromise(actuator.playEffect('dual-rumble', {
            startDelay: 0,
            duration: 0,
            strongMagnitude: 0,
            weakMagnitude: 0,
          }));
          stopped++;
        }
      } catch {
        // Best-effort stop; never throw during shutdown or pagehide.
      }
    }

    return { ok: true, stopped };
  }

  function bindModuleHaptics(Module) {
    if (!Module || typeof Module !== 'object') return null;
    Module.SWGHAPTICS = { rumble, stopAll, isSupported };
    return Module.SWGHAPTICS;
  }

  return { rumble, stopAll, isSupported, bindModuleHaptics };
}
