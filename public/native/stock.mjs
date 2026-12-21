// Shared by the gateway and Historical profile restore. Apply the same policy
// before native config includes are evaluated, regardless of the file source.
const startup = new Set(['client.cfg', 'live.cfg', 'login.cfg', 'preload.cfg', 'options.cfg', 'user.cfg']);

// These enhanced controls live alongside original terrain preferences.
// Keep stock draw distances, camera and flora visibility settings intact.
const enhancedTerrain = new Set([
  'outdoorSkyFillPercent', 'outdoorKeySeparationPercent', 'distanceFogPercent', 'layeredHazePercent',
  'previewCyclePercent', 'previewClearWeather', 'farTerrainDetailPercent', 'farTerrainRadius',
  'marshUnderstoryMeters', 'marshUnderstoryLimit', 'rememberFloraRanges', 'materialRepeat',
  'materialWarpPercent', 'terrainFanNormals', 'terrainCavityPercent', 'keepMaterialVariants',
  'terrainHexBlend', 'terrainLandscape', 'terrainFlightResponse', 'terrainReliefFilter',
  'terrainDetailContinuity', 'terrainPreserveVariance', 'terrainBatchPacking', 'terrainPackTrace',
  'farTreeProfile', 'stableFloraPlacement', 'groundCoverBakedRootPercent', 'groundCoverBatch',
  'groundCoverContinuity', 'groundCoverCrossMeters', 'groundCoverDepthSort', 'groundCoverDrawCache',
  'groundCoverHorizon', 'groundCoverHorizonTrace', 'groundCoverLighting', 'groundCoverNormalPercent',
  'groundCoverRootShadePercent', 'groundCoverRootTrace', 'groundCoverSingleShade',
  'groundCoverSpacingPercent', 'groundCoverTrimZero', 'groundCoverVaried',
].map(k => k.toLowerCase()));

export function stockLines(text) {
  return text.split(/\r\n?|\n/).map(s => s.trim())
    .filter(s => s && !/^(?:;|#|\/\/)/.test(s));
}

export function filterStockConfig(name, text, overridden) {
  const lines = stockLines(text);
  // Unlike '#' and ';', a leading '//' does not suppress assignments in
  // the native parser. A skipped line must not survive via the fast path.
  let section, changed = /^[^\S\r\n]*\/\/[^\r\n]*=/m.test(text);
  const selected = [];
  for (const line of lines) {
    const include = name === 'client.cfg' &&
      /^(\.include "(?:login|live|options|preload|user)\.cfg")(?:\s*(?:[#;]|\/\/).*)?$/.exec(line);
    if (include) {
      // The native include reader ignores a comment after the closing quote.
      if (line.includes('&')) changed = true;
      selected.push(include[1]);
      continue;
    }
    // The native parser stops at the first ']', including in a mixed login file.
    const header = /^\[([^\]\0]*)\]/.exec(line);
    if (header) section = header[1].trim();
    // Keep the original bloom and PostProcessingEffectsManager sections.
    // This separate group configures the enhanced tone mapper and camera.
    if (/^(?:NextGen|Remaster|ClientGraphics\/PostProcessing$)/i.test(section)) {
      changed = true;
      continue;
    }
    if (header) {
      if (header[0] !== line) changed = true;
      selected.push(header[0]);
      continue;
    }
    // A quoted value can contain an ampersand without assigning another key.
    const chained = line.includes('&') && !/^[a-z0-9_]+\s*=\s*"[^"]*"\s*(?:[#;].*)?$/i.test(line);
    // Keep existing native preferences. The stock mount table is authoritative.
    const key = /^([a-z0-9_]+)\s*=/i.exec(line)?.[1];
    if (/^(?:search(?:Path|Tree|TOC|Absolute|Cache)|maxSearchPriority)/i.test(key) ||
        (section === 'SharedFile' && /^TOCTreePath$/i.test(key)) ||
        (section === 'ClientGraphics' && /^squarePixelWorldCamera$/i.test(key)) ||
        /^(?:[a-z]:|[\\/]|\.\.)/i.test((line.split(/=\s*/)[1] ?? '').replace(/^"/, '')) ||
        /^(?:sceneGrade|sceneContact|shadowMapTier|cloudHorizon)$/i.test(key) ||
        (section?.toLowerCase() === 'clientterrain' && enhancedTerrain.has(key?.toLowerCase())) ||
        overridden?.(section, key) ||
        (section === 'ClientAudio' && /(?:host|dll|uploadBudget)$/i.test(key)) ||
        line.startsWith('.') ||
        chained || line.includes('\0')) {
      changed = true;
      continue;
    }
    selected.push(line);
  }
  return changed ? (selected.length ? selected.join('\n') + '\n' : '') : text;
}

// Preserve every byte of an unchanged save. Decode Latin-1 directly because
// browser TextDecoder aliases it to Windows-1252 and remaps bytes 80..9f.
export function mapStockRestore(path, bytes) {
  const name = path.toLowerCase();
  if (!startup.has(name)) return bytes;
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const clean = filterStockConfig(name, text);
  if (clean === text) return bytes;
  const mapped = new Uint8Array(clean.length);
  for (let i = 0; i < clean.length; i++) mapped[i] = clean.charCodeAt(i);
  return mapped;
}
