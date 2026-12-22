// Web Gamepad dual-rumble bridge (Layer A) for the native SwgClient page.
// Served at /native/native-haptics.mjs and attached to Module.SWGHAPTICS before callMain().
// Safe to import in Node tests and browsers without Gamepad API support.

export const MAX_HAPTIC_DURATION_MS = 5000;
const MAX_GAMEPADS = 64;

function clamp(value, min, max) {
  let n;
  try {
    n = Number(value);
  } catch {
    return min;
  }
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
  try {
    if (!actuator || typeof actuator.playEffect !== 'function') return false;
    // Modern spec exposes actuator.effects[]; legacy Chrome exposes actuator.type.
    if (Array.isArray(actuator.effects)) return actuator.effects.includes('dual-rumble');
    return actuator.type === 'dual-rumble';
  } catch {
    return false;
  }
}

function swallowPromise(result) {
  try {
    if (result && typeof result.catch === 'function') {
      result.catch(() => {});
    }
  } catch {}
}

function isConnectedPad(pad) {
  try {
    return Boolean(pad && pad.connected !== false);
  } catch {
    return false;
  }
}

function readPad(pads, index) {
  try {
    return pads[index];
  } catch {
    return undefined;
  }
}

function readActuator(pad) {
  try {
    return pad ? pad.vibrationActuator : undefined;
  } catch {
    return undefined;
  }
}

function readPadsLength(pads) {
  try {
    const len = pads.length;
    if (!Number.isFinite(len) || len <= 0) return 0;
    return Math.min(Math.floor(len), MAX_GAMEPADS);
  } catch {
    return 0;
  }
}

function readProp(obj, key, fallback) {
  try {
    const val = obj[key];
    return val === undefined ? fallback : val;
  } catch {
    return fallback;
  }
}

function readPadId(pad) {
  try {
    const id = pad?.id;
    return typeof id === 'string' && id.length > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

function isSamePad(entry, pad) {
  const curId = readPadId(pad);
  if (entry.padId !== undefined || curId !== undefined) {
    return entry.padId === curId;
  }
  return true;
}

function defaultNow() {
  const perf = globalThis.performance;
  if (perf && typeof perf.now === 'function') return { value: perf.now(), domain: 'perf' };
  return { value: Date.now(), domain: 'date' };
}

/**
 * Create a Web Gamepad dual-rumble haptics controller.
 *
 * @param {object} [options]
 * @param {() => ArrayLike<Gamepad | null | undefined>} [options.getGamepads]
 * @param {() => number} [options.now]
 */
export function createHapticsController(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const getGamepads = typeof opts.getGamepads === 'function' ? opts.getGamepads : defaultGetGamepads;
  const hasCustomNow = typeof opts.now === 'function';
  const now = hasCustomNow ? opts.now : defaultNow;
  /** @type {Map<number, { startedAt: number | null, duration: number, domain: string | null, padId: string | undefined }>} */
  const activePads = new Map();
  let stopEpoch = 0;

  function trackPad(idx, entry) {
    if (!activePads.has(idx) && activePads.size >= MAX_GAMEPADS) {
      const oldest = activePads.keys().next().value;
      activePads.delete(oldest);
    }
    activePads.set(idx, entry);
  }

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
      if (hasCustomNow) {
        const value = Number(now());
        return Number.isFinite(value) ? { value, domain: 'custom' } : null;
      }
      const sample = defaultNow();
      const value = Number(sample.value);
      return Number.isFinite(value) ? { value, domain: sample.domain } : null;
    } catch {
      return null;
    }
  }

  function pruneExpired(currentNow) {
    for (const [idx, entry] of activePads) {
      if (entry.domain === currentNow.domain &&
          Number.isFinite(entry.duration) &&
          currentNow.value - entry.startedAt >= entry.duration) {
        activePads.delete(idx);
      }
    }
  }

  function isSupported(index) {
    const pads = readPads();
    if (index !== undefined && index !== null) {
      if (!Number.isInteger(index) || index < 0 || index >= MAX_GAMEPADS) return false;
      const pad = readPad(pads, index);
      return isConnectedPad(pad) && hasDualRumble(readActuator(pad));
    }
    const len = readPadsLength(pads);
    for (let i = 0; i < len; i++) {
      const pad = readPad(pads, i);
      if (isConnectedPad(pad) && hasDualRumble(readActuator(pad))) return true;
    }
    return false;
  }

  function rumble(indexOrOptions, weakArg, strongArg, durationArg) {
    let weakMagnitude = 0;
    let strongMagnitude = 0;
    let durationMs = 0;
    let index;

    if (indexOrOptions !== null && typeof indexOrOptions === 'object' && !Array.isArray(indexOrOptions)) {
      weakMagnitude = readProp(indexOrOptions, 'weakMagnitude', 0);
      strongMagnitude = readProp(indexOrOptions, 'strongMagnitude', 0);
      durationMs = readProp(indexOrOptions, 'durationMs', 0);
      index = readProp(indexOrOptions, 'index', undefined);
    } else if (arguments.length > 1 || (indexOrOptions !== undefined && indexOrOptions !== null)) {
      // Positional form (E5-07 library_swg_haptics.js): rumble(index, weakMagnitude, strongMagnitude, durationMs)
      index = indexOrOptions;
      weakMagnitude = weakArg ?? 0;
      strongMagnitude = strongArg ?? 0;
      durationMs = durationArg ?? 0;
    }

    const pads = readPads();
    let padIndex = index;
    let activePadId;
    let actuator;

    if (padIndex !== undefined && padIndex !== null) {
      if (!Number.isInteger(padIndex) || padIndex < 0 || padIndex >= MAX_GAMEPADS) {
        return { ok: false, reason: 'invalid-index' };
      }
      const pad = readPad(pads, padIndex);
      if (!isConnectedPad(pad)) return { ok: false, reason: 'no-gamepad' };
      activePadId = readPadId(pad);
      actuator = readActuator(pad);
      let hasPlay = false;
      try {
        hasPlay = Boolean(actuator && typeof actuator.playEffect === 'function');
      } catch {
        hasPlay = false;
      }
      if (!hasPlay) {
        return { ok: false, reason: 'no-actuator' };
      }
      if (!hasDualRumble(actuator)) {
        return { ok: false, reason: 'unsupported' };
      }
    } else {
      let hasConnected = false;
      let hasActuator = false;
      padIndex = -1;
      const len = readPadsLength(pads);
      for (let i = 0; i < len; i++) {
        const pad = readPad(pads, i);
        if (!isConnectedPad(pad)) continue;
        hasConnected = true;
        const act = readActuator(pad);
        let hasPlay = false;
        try {
          hasPlay = Boolean(act && typeof act.playEffect === 'function');
        } catch {
          hasPlay = false;
        }
        if (hasPlay) {
          hasActuator = true;
          if (hasDualRumble(act)) {
            padIndex = i;
            activePadId = readPadId(pad);
            actuator = act;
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
    const epoch = stopEpoch;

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

    if (epoch !== stopEpoch) {
      return { ok: true, reason: 'ok' };
    }

    const currentNow = readNow();
    if (currentNow !== null) {
      pruneExpired(currentNow);
      if (duration > 0 && (strong > 0 || weak > 0)) {
        trackPad(padIndex, {
          startedAt: currentNow.value,
          duration,
          domain: currentNow.domain,
          padId: activePadId,
        });
      } else {
        activePads.delete(padIndex);
      }
    } else if (duration > 0 && (strong > 0 || weak > 0)) {
      trackPad(padIndex, {
        startedAt: null,
        duration: Infinity,
        domain: null,
        padId: activePadId,
      });
    } else {
      activePads.delete(padIndex);
    }

    return { ok: true, reason: 'ok' };
  }

  function stopAll() {
    stopEpoch++;
    if (activePads.size === 0) return { ok: true, stopped: 0 };
    const currentNow = readNow();
    if (currentNow !== null) pruneExpired(currentNow);
    if (activePads.size === 0) return { ok: true, stopped: 0 };
    const targets = [...activePads.entries()];
    activePads.clear();

    const pads = readPads();
    let stopped = 0;
    for (const [idx, entry] of targets) {
      const pad = readPad(pads, idx);
      if (!isConnectedPad(pad) || !isSamePad(entry, pad)) continue;
      const actuator = readActuator(pad);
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
