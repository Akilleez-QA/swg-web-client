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
  return text.replace(/^(?:\ufeff|\xef\xbb\xbf)/, '').split(/\r\n?|\n/).map(s => s.trim())
    .filter(s => s && !/^(?:;|#|\/\/)/.test(s));
}

export function filterStockConfig(name, text, overridden) {
  // Strip UTF-16 BOM or raw UTF-8 BOM bytes decoded as Latin-1 before first-line rules.
  const body = text.replace(/^(?:\ufeff|\xef\xbb\xbf)/, '');
  let section, corruptSection = false, changed = false;
  const selected = [];
  for (const rawLine of body.split(/\r\n?|\n/)) {
    const line = rawLine.trim();
    if (!line || /^[;#]/.test(line)) continue;
    // Unlike '#' and ';', a leading '//' does not suppress directives, headers,
    // or assignments in the native parser. Track slash-prefixed headers and
    // trigger filtering on dangerous slash lines without breaking plain notes.
    if (/^\/\//.test(line)) {
      const slashHeader = /^\/\/[^\S\r\n]*\[([^\]\0]*)\]/.exec(line);
      if (slashHeader) {
        section = slashHeader[1].trim();
        corruptSection = false;
        changed = true;
      } else if (/^\/\/[^\S\r\n]*[[.]/.test(line) || line.includes('=') || line.includes('\0')) {
        if (/^\/\/[^\S\r\n]*\[/.test(line)) {
          section = '';
          corruptSection = true;
        }
        changed = true;
      }
      continue;
    }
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
    if (header) {
      section = header[1].trim();
      corruptSection = false;
    } else if (line.startsWith('[') && line.includes('\0')) {
      // Never leave the previous section active after a NUL-corrupted header.
      section = '';
      corruptSection = true;
      changed = true;
      continue;
    }
    // Keep the original bloom and PostProcessingEffectsManager sections.
    // This separate group configures the enhanced tone mapper and camera.
    if (corruptSection || (section && /^(?:NextGen|Remaster|ClientGraphics\s*\/\s*PostProcessing(?:\s*$|[\s/;#&]))/i.test(section))) {
      changed = true;
      continue;
    }
    if (header) {
      if (header[0] !== line) changed = true;
      selected.push(header[0]);
      continue;
    }
    // A quoted value can contain an ampersand without assigning another key.
    // Trailing '//' comments are only allowed when they carry no '=' or '&'.
    const chained = line.includes('&') && !/^[a-z0-9_]+\s*=\s*"[^"]*"\s*(?:[#;].*|\/\/[^=&]*)?$/i.test(line);
    // Keep existing native preferences. The stock mount table is authoritative.
    const key = /^([a-z0-9_]+)\s*=/i.exec(line)?.[1];
    const sectionKey = section?.toLowerCase();
    const hasUnsafePath = line.split('=').slice(1)
      .some(part => /^(?:[a-z]:|[\\/]|\.\.)/i.test(part.trimStart().replace(/^"/, '').trimStart()));
    if (/^(?:search(?:Path|Tree|TOC|Absolute|Cache)|maxSearchPriority)/i.test(key) ||
        (sectionKey === 'sharedfile' && /^TOCTreePath$/i.test(key)) ||
        (sectionKey === 'clientgraphics' && /^squarePixelWorldCamera$/i.test(key)) ||
        hasUnsafePath ||
        /^(?:sceneGrade|sceneContact|shadowMapTier|cloudHorizon)$/i.test(key) ||
        (sectionKey === 'clientterrain' && enhancedTerrain.has(key?.toLowerCase())) ||
        overridden?.(section, key) ||
        (sectionKey === 'clientaudio' && /(?:host|dll|uploadBudget)$/i.test(key)) ||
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
