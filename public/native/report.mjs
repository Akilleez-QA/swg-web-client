// "Save problem report": one text file on the player's own computer. Nothing is sent anywhere.
//
// It says which build, browser, graphics card, picture size and settings, and what the client last wrote. It must never
// hold an account or character name, a password, a session key, chat, a server address or a folder path. Client messages
// are free text, so removing the bad parts is not enough. A line is kept only when the whole line was made from a message
// that stands in the client program or in the page's scripts ("Could not open %s"); what was filled in becomes "...",
// except small numbers and files of the game. A line no message fits is left out.
// Works from the page alone, so also after the game thread has stopped.
//
// Exports: createReportLog, cleanLine, createProblemReport, reportWords, saveProblemReport

const MAX_LINES = 150, MAX_ERRORS = 30, MAX_LINE = 400;

// The last lines and errors, with seconds since the start. Kept in memory only.
export function createReportLog(now = Date.now, start = now()) {
  const lines = [], errors = [];
  const add = (list, max) => (text, when = now()) => {
    try {
      const t = typeof text === 'string' ? text : String(text?.message ?? text);
      for (const part of t.slice(0, 4000).split(/[\r\n]+/).slice(0, 20)) {
        if (!part.trim()) continue;
        const last = list[list.length - 1], line = part.slice(0, MAX_LINE);
        if (last?.line === line) { last.times++; continue; }
        list.push({ at: Math.max(0, Math.round((when - start) / 1000)), line, times: 1 });
        if (list.length > max) list.shift();
      }
    } catch {}
  };
  return { line: add(lines, MAX_LINES), error: add(errors, MAX_ERRORS), lines, errors };
}

const BROWSER_WORDS = [
  'RuntimeError: memory access out of bounds', 'RuntimeError: unreachable', 'RuntimeError: table index is out of bounds',
  'RuntimeError: null function or function signature mismatch', 'RuntimeError: divide by zero', 'RuntimeError: integer overflow',
  'RuntimeError: Aborted', 'RangeError: Maximum call stack size exceeded', 'RangeError: WebAssembly.Memory(): could not allocate memory',
  'RangeError: Array buffer allocation failed', 'Out of memory', 'QuotaExceededError', 'InvalidStateError', 'AbortError', 'NetworkError', 'NotAllowedError',
  'CONTEXT_LOST_WEBGL', 'WebGL: INVALID_OPERATION', 'WebGL: INVALID_VALUE', 'WebGL: INVALID_ENUM', 'TypeError: Failed to fetch',
  'TypeError: Cannot read properties of undefined', 'TypeError: Cannot read properties of null', 'Uncaught RuntimeError',
];

// Lines about what people say or who they are: left out whole.
const PRIVATE_LINE = /chat|\bsa(?:y|ys|id)\b|\btells?\b|spatial|\bmails?\b|whisper|message (?:from|to)|\blog(?:ged)?[ -]?in\b|account|password|session|station ?id|avatar|character name|player name|cookie|token/i;
// Filled-in values that may stay: places in the program, small numbers, files of the game by their fixed folders.
const PLACE = /wasm-function\[\d{1,7}\](?::0x[0-9a-f]{1,8})?/gi;
const NUMBER = /^(?:0x[0-9a-f]{1,8}|[0-9a-f]{8}|-?\d{1,5}(?:\.\d{1,6})?)$/i;
const GAME_FILE = /^(?:appearance|clientdata|loading|texture|shader|effect|object|terrain|datatables|sound|music|player_music|interiorlayout|snapshot|clienteffect|footprint|creation|abstract|string|ui|fonts|vertex_program|pixel_program)\/[a-z0-9_/]{1,120}\.[a-z0-9]{2,5}$/;
// Messages about places in the network or about people: nothing filled in stays.
const NO_VALUES = /server|connect|address|\bport\b|\bhost|player|\bname|\buser|character|\bip\b/i;

const FORMAT = /%(%|[-+ #0]*[\d*]*(?:\.[\d*]+)?(?:hh|h|ll|l|z|j|t|I64|w)?([diouxXpeEfFgGcsS]))/g;
const escaped = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "Could not open %s" -> its fixed parts and its kinds of values. null when too little of it is fixed to know it again.
function message(text, open = false) {
  const fixed = [], kinds = [];
  let at = 0, part = '';
  for (const m of text.matchAll(FORMAT)) {
    part += text.slice(at, m.index);
    at = m.index + m[0].length;
    if (m[1] === '%') { part += '%'; continue; }
    fixed.push(part); kinds.push(/[sS]/.test(m[2]) ? 's' : m[2] === 'c' ? 'c' : 'n'); part = '';
  }
  fixed.push(part + text.slice(at));
  if (open) { fixed.push(''); kinds.push('s'); }
  const own = fixed.join(' '), letters = own.replace(/[^A-Za-z]/g, '').length;
  if (letters < 10 || (own.match(/[A-Za-z]{2,}/g) ?? []).length < 2) return null;
  const key = fixed.reduce((a, b) => (b.length > a.length ? b : a));
  return key.trim().length < 4 ? null : { fixed, kinds, letters, key, hide: NO_VALUES.test(own), page: open ? text : null, re: undefined };
}
function fit(m, line) {
  m.re ??= new RegExp('^' + m.fixed.map((f, i) => escaped(f) + (m.kinds[i] ? { s: '([^]*?)', c: '([^])', n: '\\s*([-+]?[0-9a-fA-F.x]+)' }[m.kinds[i]] : '')).join('') + '$');
  return m.re.exec(line);
}
// Written before a message on its own: the kind and the number of a warning (the same number finds it in the source).
const HEAD = /^(?:(?:FATAL|WARNING|REPORT)(?:\([A-Z_]{1,20}\))?(?: [0-9a-f]{8})?:? *)?/;
const secretIn = (text, secrets) => { const low = text.toLowerCase(); return secrets.some(x => low.includes(x)); };

function rebuild(line, messages, secrets, depth) {
  let best = null, found = null;
  for (const m of messages) {
    if ((best && m.letters <= best.letters) || !line.includes(m.key)) continue;
    const hit = fit(m, line);
    if (hit) { best = m; found = hit; }
  }
  const places = () => (line.match(PLACE) ?? []).slice(0, 12).join(' ');
  if (!best) return places();
  let out = '';
  best.fixed.forEach((f, i) => {
    out += f;
    if (i >= best.kinds.length) return;
    const value = found[i + 1].trim(), bare = value.replace(/^[("'<[]+|[)"'>\],.;:]+$/g, '');
    if (!value) return;
    const keep = !secretIn(value, secrets) && (GAME_FILE.test(bare) || (!best.hide && NUMBER.test(best.kinds[i] === 'n' ? value : bare)));
    out += keep ? value : (depth < 3 && best.kinds[i] === 's' && !best.hide && rebuild(value, messages, secrets, depth + 1)) || '...';
  });
  return secretIn(out, secrets) ? places() : out;
}
// messages: from reportWords; secrets: lower-case values that must not appear even inside a known message.
export function cleanLine(line, messages, secrets = []) {
  if (typeof line !== 'string') return '';
  // A sentence of the page itself, word for word, may speak of an account or a login: nothing is filled in.
  if (PRIVATE_LINE.test(line) && !messages.some(m => m.page === line.trim())) return '';
  const text = line.slice(0, MAX_LINE).trim(), head = HEAD.exec(text)[0];
  const rest = rebuild(text.slice(head.length), messages, secrets, 0);
  return (rest || /^(?:FATAL|WARNING)/.test(head) ? head + (rest || '...') : '').replace(/\s+/g, ' ').trim();
}

// The program's own text: the data part of the client (its messages stand there) and the page's scripts.
function dataSection(bytes) {
  const out = [], latin = new TextDecoder('latin1');
  let at = 8;
  const number = () => { let r = 0, s = 0, b; do { b = bytes[at++]; r += (b & 127) * 2 ** s; s += 7; } while (b & 128 && s < 35); return r; };
  while (at < bytes.length) {
    const id = bytes[at++], size = number();
    if (id === 11) out.push(latin.decode(bytes.subarray(at, at + size)));
    at += size;
  }
  return out.join('\0');
}
const list = (texts, open) => [...new Set(texts)].filter(t => t.length < 400).map(t => message(t.trim(), open)).filter(Boolean);
const browserMessages = list(BROWSER_WORDS, true);
export async function reportWords({ program, scripts = [], load = fetch } = {}) {
  const get = async url => {
    const r = await load(url, { credentials: 'same-origin', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Error('not available');
    return r;
  };
  let messages = browserMessages, build = '', whole = true;
  try {
    const r = await get(program);
    build = /^(?:W\/)?"([\w+-]{12})/.exec(r.headers.get('etag') ?? '')?.[1] ?? '';
    messages = messages.concat(list(dataSection(new Uint8Array(await r.arrayBuffer())).split(/[^\x20-\x7e\t]+/), false));
  } catch { whole = false; }
  for (const url of scripts) try {
    const text = await (await get(url)).text();
    messages = messages.concat(list(Array.from(text.matchAll(/'((?:[^'\\\n]|\\.){12,300})'|"((?:[^"\\\n]|\\.){12,300})"/g), m => m[1] ?? m[2]), true));
  } catch {}
  return { messages, build, whole };
}

// Only numbers and on/off values, only in sections about the picture, the world and the sound.
const SECTION = /^(?:Client(?:Graphics|Terrain|Object|SkeletalAnimation|TextureRenderer|ProceduralTerrain\w*|Particle|Audio|UserInterface)|Direct3d9|NextGen|SharedUtility)(?:\/\w{1,40})?$/;
const PRIVATE_KEY = /log.?in|pass|user|name|account|address|port|session|avatar|character|token|path|file/i;
function settings(text) {
  const out = new Map();
  let section = '';
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim(), head = /^\[([^\]]{1,80})\]/.exec(line);
    if (head) { section = SECTION.test(head[1]) ? head[1] : ''; continue; }
    const m = section && /^([A-Za-z]\w{0,60})\s*=\s*(-?\d{1,6}(?:\.\d{1,6})?|true|false)\s*(?:[#;].*)?$/i.exec(line);
    if (m && !PRIVATE_KEY.test(m[1])) out.set(section + ' ' + m[1], m[2]);
  }
  return out;
}
function changed(before, after) {
  const a = settings(before), b = settings(after), out = [];
  for (const [k, v] of b) if (a.get(k) !== v) out.push(`${k} = ${v}` + (a.has(k) ? ` (shipped: ${a.get(k)})` : ' (not in the shipped file)'));
  for (const k of a.keys()) if (!b.has(k)) out.push(`${k}: removed (shipped: ${a.get(k)})`);
  return out;
}

function numbers(value, out = [], at = '', depth = 0) {
  if (!value || typeof value !== 'object' || depth > 3) return out;
  for (const [k, v] of Object.entries(value).slice(0, 80)) {
    if (!/^[A-Za-z]\w{0,40}$/.test(k)) continue;
    if (Number.isFinite(v)) { if (v !== 0) out.push(`${at}${k} ${v}`); } else numbers(v, out, at + k + '.', depth + 1);
  }
  return out;
}
// The gateway counts from its own side (udp-stats.json: "in" is what comes in from the page, "out" what goes out to it).
// A reader of the report thinks of the game, so the report says where the data went.
const DIRECTION = { packetsIn: 'packetsToServer', bytesIn: 'bytesToServer', packetsOut: 'packetsFromServer', bytesOut: 'bytesFromServer' };
const directed = counts => Object.fromEntries(Object.entries(counts ?? {}).map(([k, v]) => [Object.hasOwn(DIRECTION, k) ? DIRECTION[k] : k, v]));
const system = nav => {
  const s = String(nav?.userAgentData?.platform || nav?.userAgent || '');
  return /Windows/.exec(s)?.[0] ?? /macOS|Mac OS|Macintosh/.exec(s)?.[0] ?? /CrOS|Android|Linux/.exec(s)?.[0] ?? 'unknown';
};
const short = v => (typeof v === 'string' && /^[\w .,()/+:-]{1,160}$/.test(v) ? v : 'unknown');

// What the page knows -> the text of the file. Every field is optional: a stopped or half started client has fewer.
export function createProblemReport({ log, words, facts = {}, config = {}, shipped = {}, current = {}, frames, gateway, stages, module, doc, nav = globalThis.navigator, screen = globalThis.screen, dpr = globalThis.devicePixelRatio, secrets = [], date = new Date() } = {}) {
  const hide = [...new Set(secrets.filter(s => typeof s === 'string').map(s => s.trim().toLowerCase()).filter(s => s.length >= 3))];
  const out = ['SWG web client: problem report', 'Saved on this computer only. It holds no names, chat, addresses or folders. Please read it before you give it to anyone.', ''];
  const row = (k, v) => out.push(k.padEnd(22) + (v ?? 'unknown'));
  const part = (title, list, none) => { out.push('', title); out.push(...(list.length ? list : [none]).map(x => '  ' + x)); };
  row('Date', date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
  row('Build', words?.build || 'unknown');
  row('Edition', /^(?:hd|source|historical)$/.test(config.edition) ? config.edition : 'unknown');
  row('Server', facts.server === 'local' || facts.server === 'other' ? facts.server : 'unknown');
  row('State', /^(?:starting|running|stopped|ended|failed)$/.test(facts.state) ? facts.state : 'unknown');
  row('Browser', short(facts.browser));
  row('System', system(nav));
  row('Graphics card', short(facts.renderer));
  row('Processor threads', Number(nav?.hardwareConcurrency) || 'unknown');
  try { row('Client threads', module?.PThread ? `${module.PThread.runningWorkers?.length ?? '?'} running, ${module.PThread.unusedWorkers?.length ?? '?'} waiting` : undefined); } catch { row('Client threads'); }
  row('Computer memory', Number(nav?.deviceMemory) ? `${nav.deviceMemory} GB or more` : 'unknown');
  let heap; try { heap = (module?.wasmMemory?.buffer ?? module?.HEAPU8?.buffer)?.byteLength; } catch {}
  row('Client memory', heap ? Math.round(heap / 1048576) + ' MB' : 'unknown');
  const canvas = doc?.getElementById?.('canvas');
  row('Picture', canvas?.width ? `${canvas.width | 0}x${canvas.height | 0}` : 'unknown');
  row('Screen', `${screen?.width | 0}x${screen?.height | 0}, scale ${Math.round((Number(dpr) || 1) * 100) / 100}, ${doc?.fullscreenElement ? 'full screen' : 'window'}`);
  row('Tab', doc?.visibilityState === 'hidden' ? 'hidden' : 'visible');
  part('Start (ms)', numbers(stages), 'not known');
  part('Last frames', frames ? [`${frames.frames} frames: median ${frames.med} ms, 99 of 100 under ${frames.p99} ms, longest ${frames.max} ms`, `over 33 ms: ${frames.over33}, over 100 ms: ${frames.over100}`] : [], 'not known');
  part('Settings changed from the shipped files', Object.keys(current).flatMap(name => changed(shipped[name], current[name])).slice(0, 200), 'none (choices kept in the game\'s own options file are not listed)');
  part('Network counts since the web client was started', numbers(directed(gateway)), 'not known');
  const text = list => (list ?? []).flatMap(({ at, line, times }) => {
    const clean = cleanLine(line, words?.messages ?? browserMessages, hide);
    return clean ? [`${String(at).padStart(5)} s  ${clean}${times > 1 ? ` (${times} times)` : ''}`] : [];
  });
  part('Last errors', text(log?.errors), 'none');
  part('Last messages of the client ("..." stands for left out text)', text(log?.lines), 'none');
  if (words && !words.whole) part('Note', ['The client program could not be read again, so most messages are left out.'], '');
  // Last check over the whole file, for values known to be private.
  let all = out.join('\r\n') + '\r\n';
  for (const s of hide) all = all.replace(new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '...');
  return all;
}

export async function saveProblemReport(collect, { doc = globalThis.document, url = globalThis.URL } = {}) {
  const text = createProblemReport(await collect());
  const href = url.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), a = doc.createElement('a');
  a.href = href;
  a.download = 'swg-problem-report.txt';
  a.click();
  setTimeout(() => url.revokeObjectURL(href), 60000)?.unref?.();
  return text;
}
