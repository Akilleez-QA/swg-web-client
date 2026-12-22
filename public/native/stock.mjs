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

const leadingInvisible = /^(?:[^\S\r\n]|\xef\xbb\xbf|[\u200b-\u200d\u2060\x85])+/;
const stripInvisibleEdges = s => stripFilterTrailing(s.replace(leadingInvisible, ''), false);
const leadingFilterInvisible = /^(?:[^\S\r\n]|\xef\xbb\xbf|[\u200b-\u200d\u2060\x85]|\xe2\x80[\x8b-\x8d]|\xe2\x81\xa0|\xc2[\x85\xa0])+/;
function stripFilterTrailing(s, rawUtf8 = true, keyPunct = false, trailingDot = false) {
  let end = s.length;
  while (end > 0) {
    const c = s.charCodeAt(end - 1);
    if ((keyPunct && (c === 0x22 || c === 0x27 || c === 0x2e)) || (trailingDot && c === 0x2e)) {
      end--;
    } else if (c === 0x20 || c === 0x09 || c === 0x0b || c === 0x0c || c === 0x85 || c === 0xa0 ||
        c === 0xfeff || c === 0x200b || c === 0x200c || c === 0x200d || c === 0x2060) {
      if (rawUtf8 && end >= 2 && (c === 0x85 || c === 0xa0) && s.charCodeAt(end - 2) === 0xc2) end -= 2;
      else if (rawUtf8 && end >= 3 && c === 0xa0 && s.charCodeAt(end - 2) === 0x81 && s.charCodeAt(end - 3) === 0xe2) end -= 3;
      else end--;
    } else if (end >= 3 && s.charCodeAt(end - 3) === 0xef && s.charCodeAt(end - 2) === 0xbb && c === 0xbf) {
      end -= 3;
    } else if (rawUtf8 && end >= 3 && s.charCodeAt(end - 3) === 0xe2 && s.charCodeAt(end - 2) === 0x80 && c >= 0x8b && c <= 0x8d) {
      end -= 3;
    } else if (c >= 0x1680 && /[^\S\r\n]/.test(s[end - 1])) {
      end--;
    } else {
      break;
    }
  }
  return end === s.length ? s : s.slice(0, end);
}
const stripFilterEdges = s => stripFilterTrailing(s.replace(leadingFilterInvisible, ''));
const rawUtf8Invisible = /\xe2\x80[\x8b-\x8d]|\xe2\x81\xa0|\xc2[\x85\xa0]/;
const stripInvisibleAll = s => s
  .replaceAll('\xef\xbb\xbf', '')
  .replaceAll('\xe2\x80\x8b', '')
  .replaceAll('\xe2\x80\x8c', '')
  .replaceAll('\xe2\x80\x8d', '')
  .replaceAll('\xe2\x81\xa0', '')
  .replaceAll('\xc2\x85', '')
  .replaceAll('\xc2\xa0', '')
  .replaceAll('\ufeff', '')
  .replaceAll('\u200b', '')
  .replaceAll('\u200c', '')
  .replaceAll('\u200d', '')
  .replaceAll('\u2060', '')
  .replaceAll('\x85', '');
const rawUtf8SpaceToAscii = s => s
  .replaceAll('\xc2\x85', ' ')
  .replaceAll('\xc2\xa0', ' ')
  .replaceAll('\x85', ' ');

// Linear-time stripper for bidi controls and Unicode format invisibles (UTF-16 and
// Latin-1-decoded UTF-8). Applied only during security and policy normalization so
// safe-line edge trimming preserves existing byte-identity contracts.
function isBidiFormatUnit(c) {
  return c === 0x00ad || c === 0x034f || c === 0x061c || c === 0x180e ||
    c === 0x200e || c === 0x200f || (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2061 && c <= 0x2064) || (c >= 0x2066 && c <= 0x206f);
}
function stripBidiFormat(s) {
  let out = null;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    let skip = 0;
    if (isBidiFormatUnit(c)) {
      skip = 1;
    } else if (i + 1 < s.length) {
      const c1 = s.charCodeAt(i + 1);
      if ((c === 0xc2 && c1 === 0xad) || (c === 0xcd && c1 === 0x8f) || (c === 0xd8 && c1 === 0x9c)) {
        skip = 2;
      } else if (i + 2 < s.length) {
        const c2 = s.charCodeAt(i + 2);
        if ((c === 0xe1 && c1 === 0xa0 && c2 === 0x8e) ||
            (c === 0xe2 && c1 === 0x80 && (c2 === 0x8e || c2 === 0x8f || (c2 >= 0xaa && c2 <= 0xae))) ||
            (c === 0xe2 && c1 === 0x81 && ((c2 >= 0xa1 && c2 <= 0xa4) || (c2 >= 0xa6 && c2 <= 0xaf)))) {
          skip = 3;
        }
      }
    }
    if (skip) {
      if (out === null) out = s.slice(0, i);
      else if (i > last) out += s.slice(last, i);
      i += skip - 1;
      last = i + 1;
    }
  }
  if (out === null) return s;
  return last < s.length ? out + s.slice(last) : out;
}
function stripFilterLeading(s, keyPunct = false, leadingDot = false) {
  let start = 0;
  const len = s.length;
  while (start < len) {
    const c = s.charCodeAt(start);
    if ((keyPunct && (c === 0x22 || c === 0x27)) || (leadingDot && c === 0x2e)) {
      start++;
    } else if (c === 0x20 || c === 0x09 || c === 0x0b || c === 0x0c || c === 0x85 || c === 0xa0 ||
        c === 0xfeff || c === 0x200b || c === 0x200c || c === 0x200d || c === 0x2060) {
      start++;
    } else if (start + 1 < len && c === 0xc2 && (s.charCodeAt(start + 1) === 0x85 || s.charCodeAt(start + 1) === 0xa0)) {
      start += 2;
    } else if (start + 2 < len && c === 0xef && s.charCodeAt(start + 1) === 0xbb && s.charCodeAt(start + 2) === 0xbf) {
      start += 3;
    } else if (start + 2 < len && c === 0xe2 && s.charCodeAt(start + 1) === 0x80 &&
        s.charCodeAt(start + 2) >= 0x8b && s.charCodeAt(start + 2) <= 0x8d) {
      start += 3;
    } else if (start + 2 < len && c === 0xe2 && s.charCodeAt(start + 1) === 0x81 && s.charCodeAt(start + 2) === 0xa0) {
      start += 3;
    } else if (c >= 0x1680 && /[^\S\r\n]/.test(s[start])) {
      start++;
    } else {
      break;
    }
  }
  return start === 0 ? s : s.slice(start);
}
const unsafePathValue = /^(?:[a-z]:|[\\/]|\.\.)/i;
const parentSegment = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
const isUnsafePath = value => unsafePathValue.test(value) || parentSegment.test(value);
const blockedSection = /^(?:NextGen|Remaster|ClientGraphics\s*[\\/]+\s*PostProcessing(?:\s*$|[\s\\/;#&=]))/i;
const forbiddenKey = /^(?:search(?:Path|Tree|TOC|Absolute|Cache)|maxSearchPriority|sceneGrade$|sceneContact$|shadowMapTier$|cloudHorizon$)/i;

export function stockLines(text) {
  return text.replace(leadingInvisible, '').split(/\r\n?|\n/)
    .map(stripInvisibleEdges)
    .filter(s => s && !/^(?:;|#|\/\/)/.test(s));
}

function isForbiddenKey(sectionKey, candidate) {
  if (!candidate) return false;
  return forbiddenKey.test(candidate) ||
    (sectionKey === 'sharedfile' && /^TOCTreePath$/i.test(candidate)) ||
    (sectionKey === 'clientgraphics' && /^squarePixelWorldCamera$/i.test(candidate)) ||
    (sectionKey === 'clientterrain' && enhancedTerrain.has(candidate.toLowerCase())) ||
    (sectionKey === 'clientaudio' && /(?:host|dll|uploadBudget)$/i.test(candidate));
}

function hasUnsafePathValue(line) {
  for (const rawPart of line.split('=').slice(1)) {
    const part = stripBidiFormat(rawPart);
    let i = 0;
    while (i < part.length) {
      while (i < part.length && /\s/.test(part[i])) i++;
      if (i >= part.length || part[i] === '#' || part[i] === ';') break;
      let value;
      if (part[i] === '"') {
        const start = ++i;
        let end = part.indexOf('"', start);
        let sawEscapedQuote = false;
        while (end >= start) {
          let backslashes = 0;
          for (let k = end - 1; k >= start && part[k] === '\\'; k--) backslashes++;
          if (backslashes % 2 === 0) break;
          sawEscapedQuote = true;
          end = part.indexOf('"', end + 1);
        }
        const raw = part.slice(start, end < 0 ? part.length : end);
        value = raw;
        i = end < 0 ? part.length : end + 1;
        if (sawEscapedQuote) {
          for (const piece of raw.split('\\"')) {
            const cleaned = stripInvisibleAll(piece)
              .replace(leadingFilterInvisible, '').replace(/^[#;']+/, '')
              .replace(leadingFilterInvisible, '');
            if (isUnsafePath(cleaned)) return true;
          }
        }
      } else {
        const start = i;
        while (i < part.length && !/[\s"#;]/.test(part[i])) i++;
        value = part.slice(start, i);
        if (value === '//') continue;
      }
      const normalized = stripInvisibleAll(value).replace(leadingFilterInvisible, '').replace(/^'+/, '').replace(leadingFilterInvisible, '');
      if (isUnsafePath(normalized)) return true;
    }
  }
  return false;
}

function hasUnsafeSlashTrailer(line) {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === '\\' && i + 1 < line.length) i++;
      else if (ch === '"') inQuote = false;
    } else if (ch === '"') {
      inQuote = true;
    } else if (ch === '#' || ch === ';') {
      return false;
    } else if (ch === '/' && line[i + 1] === '/') {
      const rest = line.slice(i + 2);
      return rest.includes('=') || rest.includes('&');
    }
  }
  return false;
}

function trimBomEdge(value) {
  return stripFilterEdges(value);
}

export function filterStockConfig(name, text, overridden) {
  // Strip UTF-16 BOM, raw UTF-8 BOM bytes decoded as Latin-1, and invisible whitespace.
  const body = text.replace(/^(?:\ufeff|\xef\xbb\xbf)+/, '');
  let section, sectionSpaced, corruptSection = false, changed = false;
  const selected = [];
  for (const rawLine of body.split(/\r\n?|\n/)) {
    const trimmed = rawLine.trim();
    const line = stripFilterEdges(rawLine);
    const policyLine = stripBidiFormat(line);
    if (line !== trimmed) changed = true;
    if (!policyLine || /^[;#]/.test(policyLine)) continue;
    // Unlike '#' and ';', a leading '//' does not suppress directives, headers,
    // or assignments in the native parser. Track slash-prefixed headers and
    // trigger filtering on dangerous slash lines without breaking plain notes.
    if (/^\/\//.test(policyLine)) {
      const rest = policyLine.slice(2).replace(leadingFilterInvisible, '');
      const slashHeader = /^\[([^\]\0]*)\]/.exec(rest);
      if (slashHeader) {
        const cleanHeader = trimBomEdge(slashHeader[1]);
        section = stripInvisibleAll(cleanHeader).trim();
        sectionSpaced = stripInvisibleAll(rawUtf8SpaceToAscii(cleanHeader)).trim();
        corruptSection = false;
        changed = true;
      } else if (/^[[.]/.test(rest) || policyLine !== line || line.includes('=') || line.includes('&') || line.includes('\0') || line.includes('\ufeff') || line.includes('\xef\xbb\xbf') || rawUtf8Invisible.test(line)) {
        if (/^\[/.test(rest)) {
          section = '';
          sectionSpaced = '';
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
      if (include[1] !== line || line.includes('&') || line.includes('\0')) changed = true;
      selected.push(include[1]);
      continue;
    }
    // The native parser stops at the first ']', including in a mixed login file.
    const header = /^\[([^\]\0]*)\]/.exec(policyLine);
    if (header) {
      const rawSection = header[1].trim();
      const cleanHeader = trimBomEdge(header[1]);
      section = stripInvisibleAll(cleanHeader).trim();
      sectionSpaced = stripInvisibleAll(rawUtf8SpaceToAscii(cleanHeader)).trim();
      if (section !== rawSection || policyLine !== line) changed = true;
      corruptSection = false;
    } else if (policyLine.startsWith('[')) {
      // Never leave the previous section active after a malformed or unclosed header.
      section = '';
      sectionSpaced = '';
      corruptSection = true;
      changed = true;
      continue;
    }
    // Keep the original bloom and PostProcessingEffectsManager sections.
    // This separate group configures the enhanced tone mapper and camera.
    if (corruptSection || (section && blockedSection.test(section)) || (sectionSpaced && sectionSpaced !== section && blockedSection.test(sectionSpaced))) {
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
    const chained = (line.includes('&') && !/^[a-z0-9_]+\s*=\s*"[^"]*"\s*(?:[#;].*|\/\/[^=&]*)?$/i.test(line)) ||
      hasUnsafeSlashTrailer(policyLine);
    // Keep existing native preferences. The stock mount table is authoritative.
    const key = /^([a-z0-9_]+)\s*=/i.exec(line)?.[1];
    const suspectMatch = !key ? /^([^=]+)=/.exec(policyLine)?.[1] : undefined;
    const suspectKey = suspectMatch
      ? stripFilterTrailing(stripFilterLeading(suspectMatch, true), true, true)
      : undefined;
    const normalizedSuspect = suspectKey ? stripInvisibleAll(suspectKey).trim() : undefined;
    const matchKey = key ?? (normalizedSuspect && /^[a-z0-9_]+$/i.test(normalizedSuspect) ? normalizedSuspect : undefined);
    const altSuspect = !matchKey && suspectKey ? stripInvisibleAll(stripFilterLeading(suspectKey, true, true)).trim() : undefined;
    const altKey = altSuspect && /^[a-z0-9_]+$/i.test(altSuspect) ? altSuspect : undefined;
    const sectionKey = section?.toLowerCase().split(/[\s\\/;#&=]/, 1)[0];
    const sectionKeySpaced = sectionSpaced && sectionSpaced !== section
      ? sectionSpaced.toLowerCase().split(/[\s\\/;#&=]/, 1)[0]
      : undefined;
    const hasUnsafePath = hasUnsafePathValue(line);
    if (isForbiddenKey(sectionKey, matchKey) ||
        (altKey && isForbiddenKey(sectionKey, altKey)) ||
        (sectionKeySpaced && sectionKeySpaced !== sectionKey && (isForbiddenKey(sectionKeySpaced, matchKey) || (altKey && isForbiddenKey(sectionKeySpaced, altKey)))) ||
        hasUnsafePath ||
        overridden?.(section, matchKey) ||
        policyLine.startsWith('.') ||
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
  const parts = [];
  let escaped = false;
  for (const rawSeg of path.replaceAll('\\', '/').split('/')) {
    let seg = stripFilterEdges(stripBidiFormat(rawSeg));
    if (seg && seg !== '.' && seg !== '..' && /[^.]/.test(seg)) seg = stripFilterTrailing(seg, true, false, true);
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length) parts.pop();
      else escaped = true;
      continue;
    }
    parts.push(seg);
  }
  const name = (escaped ? '../' : '') + parts.join('/').toLowerCase();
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
