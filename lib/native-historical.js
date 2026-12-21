// Historical never serves the install's custom or remaster files. This
// separate input is assembled from the selected stock catalog and validated
// display values. The native parser expands includes and '&' assignments.
const displayKeys = new Map([
  ['ClientGraphics', ['screenWidth', 'screenHeight', 'windowed', 'useHardwareMouseCursor']],
  ['ClientUserInterface', ['uiScalingFactor']],
]);

function displayValue(name, value) {
  if (name === 'screenWidth' || name === 'screenHeight')
    return /^[1-9]\d{1,4}$/.test(value) && Number(value) <= 32768;
  if (name === 'uiScalingFactor')
    return /^\d(?:\.\d{1,8})?$/.test(value) && Number(value) >= 1 && Number(value) <= 3;
  return /^(?:[01]|true|false)$/i.test(value);
}

const header = /^\[([a-z0-9_/]+)\]$/i;
const mount = /^search(TOC|Tree)_(\d\d)_(\d{1,2})\s*=\s*([a-z0-9_.-]+)$/i;
const lines = bytes => bytes?.toString('latin1').split(/\r\n?|\n/).map(s => s.trim())
  .filter(s => s && !/^(?:;|#|\/\/)/.test(s)) ?? [];

// Treat a renderer file as a display source only when every setting is
// unambiguous. In particular, a mixed HD file supplies no display overrides.
function displayFile(bytes, mounts) {
  const values = new Map();
  let section;
  for (const line of lines(bytes)) {
    const group = header.exec(line);
    if (group) {
      section = group[1];
      if (!displayKeys.has(section) && !(mounts && section === 'SharedFile')) return;
      continue;
    }
    if (section === 'SharedFile') {
      if (!mounts.includes(line.replace(/\s*=\s*/, '='))) return;
      continue;
    }
    const pair = /^([a-z]+)\s*=\s*([a-z0-9.]+)$/i.exec(line);
    if (!pair || !displayKeys.get(section)?.includes(pair[1]) || values.has(pair[1]) ||
        !displayValue(pair[1], pair[2])) return;
    values.set(pair[1], pair[2]);
  }
  return values;
}

function stockMounts(pins, inputs) {
  const active = pins.filter(row => row.role === 'stock' && row.priority !== null);
  const declared = new Map();
  for (const file of ['client.cfg', 'live.cfg', 'custom.cfg']) {
    let section;
    for (const line of lines(inputs.get(file))) {
      if (line.startsWith('[')) section = header.exec(line)?.[1];
      const hit = section === 'SharedFile' && mount.exec(line);
      if (!hit) continue;
      const [, method, sku, priority, name] = hit;
      const row = active.find(p => p.name === name.toLowerCase() && p.priority === Number(priority));
      if (!row || (method.toLowerCase() === 'toc') !== row.name.endsWith('.toc')) continue;
      // A numbered retail TOC identifies its own SKU, independent of priority.
      if (Number(sku) > 31 || /^sku\d+(?:_client)?\.toc$/.test(row.name)) continue;
      if (declared.has(row.name) && declared.get(row.name) !== sku) throw Error('Conflicting stock mounts');
      declared.set(row.name, sku);
    }
  }
  const result = [];
  for (const row of active) {
    const sku = /^sku(\d{1,2})(?:_client)?\.toc$/.exec(row.name)?.[1] ?? declared.get(row.name);
    if (sku === undefined) throw Error('No stock SKU mapping for an active archive');
    if (Number(sku) > 31) throw Error('Invalid stock SKU');
    const method = row.name.endsWith('.toc') ? 'TOC' : 'Tree';
    result.push('search' + method + '_' + sku.padStart(2, '0') + '_' + row.priority + '=' + row.name);
  }
  if (result.length) result.unshift('[SharedFile]', 'maxSearchPriority=' + Math.max(...active.map(p => p.priority)));
  return result;
}

export function historicalFiles(inputs, pins = []) {
  const output = new Map();
  const extra = stockMounts(pins, inputs);
  const display = new Map();
  for (const name of ['custom.cfg', 'remaster_gfx.cfg']) {
    const values = displayFile(inputs.get(name), name === 'custom.cfg' ? extra : null);
    if (values) for (const [k, v] of values) display.set(k, v);
  }
  for (const [name, bytes] of inputs) {
    if (!['client.cfg', 'live.cfg', 'login.cfg', 'preload.cfg', 'options.cfg', 'user.cfg'].includes(name)) continue;
    let section, changed = false;
    const selected = [];
    for (const line of lines(bytes)) {
      if (name === 'client.cfg' && /^\.include "(?:login|live|options|preload|user)\.cfg"(?:\s*(?:[#;]|\/\/).*)?$/.test(line)) {
        selected.push(line);
        continue;
      }
      // The native parser stops at the first ']', including in a mixed login file.
      if (line.startsWith('[')) section = /^\[([^\]]*)\]/.exec(line)?.[1];
      // A quoted value can contain an ampersand without assigning another key.
      const chained = line.includes('&') && !/^[a-z0-9_]+\s*=\s*"[^"]*"\s*(?:[#;].*)?$/i.test(line);
      // Keep existing native preferences. The stock mount table is authoritative.
      const key = /^([a-z0-9_]+)\s*=/i.exec(line)?.[1];
      if (/^(?:search(?:Path|Tree|TOC|Absolute|Cache)|maxSearchPriority)/i.test(key) ||
          /^(?:NextGen|Remaster)/i.test(section) ||
          /^(?:[a-z]:|[\\/]|\.\.)/i.test(line.split(/=\s*/)[1] ?? '') ||
          /^(?:sceneGrade|sceneContact|shadowMapTier|cloudHorizon)$/i.test(key) ||
          (displayKeys.get(section)?.includes(key) && display.has(key)) ||
          (section === 'ClientAudio' && /(?:host|dll|uploadBudget)$/i.test(key)) ||
          line.startsWith('.') ||
          chained || line.includes('\0')) {
        changed = true;
        continue;
      }
      selected.push(line);
    }
    output.set(name, changed ? Buffer.from(selected.length ? selected.join('\n') + '\n' : '', 'latin1') : bytes);
  }
  for (const [section, names] of displayKeys) {
    const rows = names.filter(k => display.has(k)).map(k => k + '=' + display.get(k));
    if (rows.length) extra.push('[' + section + ']', ...rows);
  }
  if (extra.length) output.set('historical.cfg', Buffer.from(extra.join('\n') + '\n'));
  return output;
}
