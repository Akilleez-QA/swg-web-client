// Zero-dependency, browser-safe WebAudio reverb & footstep surface helper.
// Intended to live at public/native/audio-zones.mjs and be served at /native/native-audio-zones.mjs.
// Incorporates E5-32 verified parity fixes:
//   1. mapEfxToWebAudio() clamps derived ConvolverNode wet/early/dry gains into [0, 1]
//      (prevents clipping on RT_underWater=2.2656, RT_bathRoom=1.0464, RT_sewerPipe=1.0464).
//   2. FOOTSTEP_BUS_HEADROOM = 0.8 scales impact_gain > 1.0 surfaces (grate=1.12, metal=1.05)
//      so peak jittered volume stays <= 0.9856 < 1.0 with full dynamic contrast.
//   3. createFootstepResolver() evaluates match_priority (prefix then token, minus excludes)
//      before falling back to global prefix_lookup (e.g. dirt_sand_cracked.dds -> sand).

export const DEFAULT_PRESET_GAIN = 0.32;
export const DEFAULT_WET_BUS_CAP = 1.0;
export const FOOTSTEP_BUS_HEADROOM = 0.8;

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function readFinite(obj, key, fallback) {
  const v = obj[key];
  return isFiniteNum(v) ? v : fallback;
}

function clamp(v, lo, hi) {
  if (v <= lo) return lo;
  if (v >= hi) return hi;
  return v;
}

function safeString(value) {
  try {
    return String(value ?? '');
  } catch {
    return '';
  }
}

/**
 * Normalize a texture path to its lowercase basename without extension.
 *
 * @param {string} texturePath
 * @returns {string}
 */
export function normalizeTextureBasename(texturePath) {
  let base = safeString(texturePath).toLowerCase().replace(/\\/g, '/');
  const slash = base.lastIndexOf('/');
  if (slash >= 0) base = base.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  if (dot >= 0) base = base.slice(0, dot);
  return base;
}

/**
 * Derive WebAudio ConvolverNode wet/dry/early/filter parameters from OpenAL EFX.
 * OpenAL allows lateReverbGain up to 10.0 (modulated by preset master gain = 0.32).
 * Clamps linear wet/early/dry gains to prevent downstream bus clipping.
 *
 * @param {object} efx
 * @param {number} [presetGain=0.32]
 * @param {number} [wetBusCap=1.0]
 */
export function mapEfxToWebAudio(
  efx,
  presetGain = DEFAULT_PRESET_GAIN,
  wetBusCap = DEFAULT_WET_BUS_CAP
) {
  const src = efx && typeof efx === 'object' ? efx : {};
  const g = isFiniteNum(presetGain) ? clamp(presetGain, 0.0, 1.0) : DEFAULT_PRESET_GAIN;
  const cap = isFiniteNum(wetBusCap) ? Math.max(0.0, wetBusCap) : DEFAULT_WET_BUS_CAP;

  const rawEarly = g * readFinite(src, 'reflectionsGain', 0.0);
  const rawLate = g * readFinite(src, 'lateReverbGain', 0.0);
  const rawTotalWet = rawEarly + rawLate;

  const wetGain = clamp(rawLate, 0.0, cap);
  const earlyGain = clamp(rawEarly, 0.0, cap);
  // Energy-preserving dry attenuation (keeps dry strong for intelligible dialogue/SFX)
  const dryGain = clamp(1.0 - 0.35 * Math.min(Math.max(rawLate, 0.0), 1.0), 0.35, 1.0);
  const hfGain = clamp(readFinite(src, 'gainHF', 1.0), 0.001, 1.0);
  // Map OpenAL gainHF [0.001, 1.0] to a musical lowpass cutoff [800 Hz, 20000 Hz]
  const lowpassHz = 800.0 * Math.pow(20000.0 / 800.0, hfGain);
  const decayTime = clamp(readFinite(src, 'decayTime', 1.0), 0.1, 20.0);

  return {
    decayTime,
    density: clamp(readFinite(src, 'density', 1.0), 0.0, 1.0),
    diffusion: clamp(readFinite(src, 'diffusion', 1.0), 0.0, 1.0),
    earlyGain,
    wetGain,
    dryGain,
    rawEarlyGain: rawEarly,
    rawLateGain: rawLate,
    rawTotalWet,
    clippedLate: rawLate > cap,
    lowpassHz,
    airAbsorptionGainHF: clamp(readFinite(src, 'airAbsorptionGainHF', 0.994), 0.892, 1.0),
    roomRolloffFactor: clamp(readFinite(src, 'roomRolloffFactor', 0.0), 0.0, 10.0),
  };
}

/**
 * Create a footstep surface resolver mirroring footstep_surface_map.json semantics.
 * Checks match_priority (prefix then token, honoring exclude_substrings) before
 * falling back to global prefix_lookup.
 *
 * @param {object} footstepMap
 */
export function createFootstepResolver(footstepMap) {
  const fm = footstepMap && typeof footstepMap === 'object' ? footstepMap : {};
  const priority = Array.isArray(fm.match_priority) ? fm.match_priority : [];
  const classes = fm.surface_classes && typeof fm.surface_classes === 'object' ? fm.surface_classes : {};
  const fallback = typeof fm.fallback_surface === 'string' ? fm.fallback_surface : 'stone';
  const aliases = fm.interior_iff_surface_aliases && typeof fm.interior_iff_surface_aliases === 'object'
    ? fm.interior_iff_surface_aliases
    : {};
  const prefixLookup = fm.prefix_lookup && typeof fm.prefix_lookup === 'object' && !Array.isArray(fm.prefix_lookup)
    ? fm.prefix_lookup
    : {};
  const prefixEntries = Object.entries(prefixLookup).sort(
    (a, b) => b[0].length - a[0].length
  );

  function resolveTexture(texturePath) {
    const base = normalizeTextureBasename(texturePath);
    if (!base) return { surface: fallback, matchedBy: 'empty-fallback' };

    // 1. Priority-ordered match: per class in match_priority, skip excluded, check prefix then token.
    for (const clsName of priority) {
      if (typeof clsName !== 'string' || !Object.hasOwn(classes, clsName)) continue;
      const cls = classes[clsName];
      if (!cls || typeof cls !== 'object') continue;
      const excludes = Array.isArray(cls.exclude_substrings) ? cls.exclude_substrings : [];
      if (excludes.some((ex) => typeof ex === 'string' && base.includes(ex))) continue;
      const prefixes = Array.isArray(cls.texture_prefixes) ? cls.texture_prefixes : [];
      for (const pfx of prefixes) {
        if (typeof pfx === 'string' && base.startsWith(pfx)) return { surface: clsName, matchedBy: `prefix:${pfx}` };
      }
      const tokens = Array.isArray(cls.token_patterns) ? cls.token_patterns : [];
      for (const tok of tokens) {
        if (typeof tok === 'string' && base.includes(tok)) return { surface: clsName, matchedBy: `token:${tok}` };
      }
    }

    // 2. Fallback scan of global prefix_lookup for prefixes outside texture_prefixes.
    for (const [pfx, clsName] of prefixEntries) {
      if (base.startsWith(pfx)) {
        const cls = typeof clsName === 'string' && Object.hasOwn(classes, clsName) ? classes[clsName] : null;
        const excludes = cls && Array.isArray(cls.exclude_substrings) ? cls.exclude_substrings : [];
        const excluded = excludes.some((ex) => typeof ex === 'string' && base.includes(ex));
        if (!excluded) return { surface: clsName, matchedBy: `prefix-fallback:${pfx}` };
      }
    }

    return { surface: fallback, matchedBy: 'fallback' };
  }

  function resolveInteriorAlias(alias) {
    const key = safeString(alias).toLowerCase().trim();
    if (Object.hasOwn(aliases, key)) return { surface: aliases[key], matchedBy: `alias:${key}` };
    if (Object.hasOwn(classes, key)) return { surface: key, matchedBy: `direct:${key}` };
    return { surface: fallback, matchedBy: 'alias-fallback' };
  }

  function sampleFootstep(
    surfaceName,
    rng = Math.random,
    velocityNorm = 1.0,
    busHeadroom = FOOTSTEP_BUS_HEADROOM
  ) {
    const cls = typeof surfaceName === 'string' && Object.hasOwn(classes, surfaceName) ? classes[surfaceName]
      : (Object.hasOwn(classes, fallback) ? classes[fallback] : null);
    if (!cls || typeof cls !== 'object' || !cls.acoustic_material || typeof cls.acoustic_material !== 'object') {
      throw new Error(`Unknown footstep surface class: ${safeString(surfaceName)}`);
    }
    const mat = cls.acoustic_material;
    const v = isFiniteNum(velocityNorm) ? clamp(velocityNorm, 0.0, 1.0) : 0.0;
    const headroom = isFiniteNum(busHeadroom) ? Math.max(0.0, busHeadroom) : FOOTSTEP_BUS_HEADROOM;

    const unitRng = () => {
      if (typeof rng !== 'function') return 0.5;
      let raw;
      try { raw = rng(); } catch { return 0.5; }
      return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.5;
    };

    const pitchJitter = readFinite(mat, 'pitch_jitter', 0.0);
    const impactGain = readFinite(mat, 'impact_gain', 1.0);
    const lowpassHz = readFinite(mat, 'lowpass_hz', 20000.0);
    const pitch = 1.0 + (unitRng() * 2.0 - 1.0) * pitchJitter;
    const volJitter = 0.9 + unitRng() * 0.2;
    const rawVolume = impactGain * v * volJitter;
    const scaledVolume = headroom === 0.0 ? 0.0 : rawVolume * headroom;
    const volume = clamp(scaledVolume, 0.0, 1.0);
    const rawWavCount = cls.swg_sample_wav_count;
    const wavCountNum = typeof rawWavCount === 'number' && Number.isFinite(rawWavCount) ? rawWavCount : 1;
    const wavCount = Math.max(1, wavCountNum | 0);
    const variantIndex = 1 + Math.min(Math.max(0, Math.floor(unitRng() * wavCount)), wavCount - 1);

    return {
      surface: cls.acoustic_class,
      sampleToken: cls.swg_sample_token,
      steamAudioMaterial: cls.steam_audio_material,
      variantIndex,
      pitch,
      volume,
      rawVolume,
      lowpassHz,
      unscaledWouldClip: rawVolume > 1.0,
      clipped: scaledVolume > 1.0,
    };
  }

  return {
    resolveTexture,
    resolveInteriorAlias,
    sampleFootstep,
    classes,
    fallback,
  };
}
