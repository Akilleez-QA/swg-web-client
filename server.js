import manifest from './package.json' with { type: 'json' };
import { existsSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { clientTarget } from './lib/deployment.js';
import { destination, resolveDestination } from './lib/destination.js';
import { lookup as dnsLookup } from 'node:dns/promises';
import { validHost, validPort, validServerName } from './public/endpoint.js';
import { fileURLToPath } from 'node:url';
import { LoginError } from './lib/login.js';
import { checkLoginServer } from './lib/login-check.js';
import { attachUdpRelay, parseRelayAllowList, relayPolicy } from './lib/udp-relay.js';
import { createServerNamed } from './lib/server-named.js';
import { DEFAULT_NATIVE_PRESENT, createNativeApp, loadArchiveIdSecret, hasDuplicateHost, nativeHeaders, readConfinedFile } from './lib/native-app.js';
import { GameFiles, installationFolder, listFolders } from './lib/game-files.js';
import { recipes as recipeCatalog, release as hdRelease } from './lib/hd-release.js';
import { libraryRoot } from './lib/hd-library.js';
import { createHdPacks } from './lib/hd-recipe-packs.js';
import { createHd } from './lib/hd-setup.js';

const ROOT_DIR = fileURLToPath(new URL('./', import.meta.url));
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const ROOT_NOTICES = new Map([
  ['/THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-NOTICES.txt'],
  ['/COPYING.LGPLv2.1', 'COPYING.LGPLv2.1'],
]);
const POST_ROUTES = new Set([
  '/api/game-files', '/api/check', '/api/select-server', '/api/allow-server', '/api/native-sign-in',
]);
// One sign-in from the start page waits here, in memory only, until the native client takes it.
const SIGN_IN_WAIT_MS = 300000;
const utf8Fatal = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css']],
  ['/client.js', ['client.js', 'text/javascript']],
  ['/endpoint.js', ['endpoint.js', 'text/javascript']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
  ['/app.webmanifest', ['app.webmanifest', 'application/manifest+json']],
  ['/spaceport.png', ['spaceport.png', 'image/png']],
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function hasForbiddenKey(value, seen = new Set()) {
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (hasForbiddenKey(value[i], seen)) return true;
    }
    return false;
  }
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i += 1) {
    if (FORBIDDEN_KEYS.has(names[i])) return true;
    if (hasForbiddenKey(value[names[i]], seen)) return true;
  }
  return false;
}

function hasDuplicateHeader(req, targetName) {
  const lower = targetName.toLowerCase();
  const raw = req.rawHeaders;
  if (!Array.isArray(raw)) return false;
  let count = 0;
  for (let i = 0; i < raw.length; i += 2) {
    if (typeof raw[i] === 'string' && raw[i].toLowerCase() === lower) {
      count += 1;
      if (count > 1) return true;
    }
  }
  return false;
}

const SELECT_TOKEN_TTL_MS = 10 * 60 * 1000;
const SELECT_TOKEN_MAX = 64;
const SELECT_TOKEN_RE = /^[0-9a-f]{48}$/;

function isRootDocumentNavigation(req, origin) {
  if (hasDuplicateHeader(req, 'sec-fetch-dest') ||
      hasDuplicateHeader(req, 'sec-fetch-mode') ||
      hasDuplicateHeader(req, 'sec-fetch-site') ||
      hasDuplicateHeader(req, 'origin') ||
      hasDuplicateHeader(req, 'referer')) return false;
  const dest = req.headers['sec-fetch-dest'];
  const mode = req.headers['sec-fetch-mode'];
  const site = req.headers['sec-fetch-site'];
  const ref = req.headers.referer;
  if (typeof ref === 'string' && (
      ref === origin + '/native' ||
      ref.startsWith(origin + '/native/') ||
      ref.startsWith(origin + '/native?') ||
      ref.startsWith(origin + '/native#'))) return false;
  if (req.headers.origin !== undefined && req.headers.origin !== origin) return false;
  return dest === 'document' && mode === 'navigate' && (site === 'none' || site === 'same-origin');
}

function parseStrictIpv4IntLocal(ip) {
  if (typeof ip !== 'string' || ip.length < 7 || ip.length > 15) return -1;
  let addr = 0;
  let i = 0;
  for (let octet = 0; octet < 4; octet++) {
    if (i >= ip.length) return -1;
    const c0 = ip.charCodeAt(i);
    if (c0 < 48 || c0 > 57) return -1;
    let val = c0 - 48;
    i++;
    if (c0 !== 48) {
      let digits = 1;
      while (i < ip.length) {
        const c = ip.charCodeAt(i);
        if (c < 48 || c > 57) break;
        if (++digits > 3) return -1;
        val = val * 10 + (c - 48);
        i++;
      }
      if (val > 255) return -1;
    }
    if (octet < 3) {
      if (i >= ip.length || ip.charCodeAt(i) !== 46) return -1;
      i++;
    } else if (i !== ip.length) {
      return -1;
    }
    addr = ((addr << 8) | val) >>> 0;
  }
  return addr;
}

function classifyIpv4Local(ip) {
  const addr = parseStrictIpv4IntLocal(ip);
  if (addr < 0) return 'invalid';
  const a = addr >>> 24;
  const b = (addr >>> 16) & 0xff;
  const d = addr & 0xff;
  if (a === 0) return 'reserved';
  if (addr === 0xffffffff || d === 255) return 'broadcast';
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'private';
  if (a === 169 && b === 254) return 'link-local';
  if (a >= 224 && a <= 239) return 'multicast';
  if (a >= 240) return 'reserved';
  return 'public';
}

function compileExplicitAllow(normalizedList) {
  const rules = normalizedList.map(entry => {
    const slash = entry.indexOf('/');
    const net = parseStrictIpv4IntLocal(entry.slice(0, slash));
    const bits = Number(entry.slice(slash + 1));
    const mask = bits === 32 ? 0xffffffff : (~(0xffffffff >>> bits)) >>> 0;
    return [net, mask];
  });
  if (!rules.length) return () => false;
  return ip => {
    const addr = parseStrictIpv4IntLocal(ip);
    if (addr < 0) return false;
    for (let i = 0; i < rules.length; i++) {
      if (((addr & rules[i][1]) >>> 0) === rules[i][0]) return true;
    }
    return false;
  };
}

// picked: the player chose this server on our own page (same origin, page token), so it may be on their computer or home
// network, as with the native client. Only that one address opens. An operator's SWG_UDP_ALLOW still limits it.
// A public name that points at such an address stays refused: its owner, not the player, chose where it leads.
const LOCAL_NAME = /^(?:[a-z0-9-]+\.)+(?:localhost|local|lan|home|internal|home\.arpa)\.?$|^[^.]+$/i;
const pickedLocally = host => parseStrictIpv4IntLocal(host) >= 0 || LOCAL_NAME.test(host);
function makeServerChoiceChecker(normalizedList) {
  const inAllowList = compileExplicitAllow(normalizedList);
  return (ip, { picked = false } = {}) => {
    const kind = classifyIpv4Local(ip);
    if (kind === 'invalid') return { ok: false, reason: 'invalid', message: 'Invalid IPv4 address.' };
    if (kind === 'reserved' || kind === 'link-local' || kind === 'multicast' || kind === 'broadcast') {
      return { ok: false, reason: kind, message: `Refused ${kind} address (${ip}).` };
    }
    if (normalizedList.length > 0) {
      if (!inAllowList(ip)) {
        return { ok: false, reason: 'not-in-allow-list', message: `Refused address (${ip}): not permitted by SWG_UDP_ALLOW.` };
      }
      return { ok: true, reason: 'allow-list' };
    }
    if (kind === 'public') return { ok: true, reason: 'public' };
    if (picked) return { ok: true, reason: kind };
    return { ok: false, reason: kind, message: `Refused ${kind} address (${ip}). If this is your own server, enter ${ip} as the address.` };
  };
}

function injectSelectToken(htmlBuf, token) {
  const html = htmlBuf.toString('utf8');
  const idx = html.indexOf('</head>');
  if (idx === -1) return htmlBuf;
  const meta = `<meta name="swg-select-token" content="${token}">\n`;
  return Buffer.from(html.slice(0, idx) + meta + html.slice(idx), 'utf8');
}

async function readBody(req, limit, signal) {
  const declared = req.headers['content-length'];
  if (declared !== undefined) {
    if (typeof declared !== 'string' || !/^\d+$/.test(declared)) {
      const err = new LoginError('invalid');
      err.closeConnection = true;
      throw err;
    }
    const declaredLen = Number(declared);
    if (!Number.isSafeInteger(declaredLen) || declaredLen > limit) {
      const err = new LoginError('invalid');
      err.closeConnection = true;
      throw err;
    }
  }
  const abortError = () => {
    const err = new Error('Client aborted request body');
    err.name = 'AbortError';
    return err;
  };
  if (req.aborted || signal?.aborted) throw abortError();
  let first;
  let chunks;
  let length = 0;
  try {
    for await (const chunk of req) {
      if (req.aborted || signal?.aborted) throw abortError();
      if (chunk.length === 0) continue;
      length += chunk.length;
      if (length > limit) {
        const err = new LoginError('invalid');
        err.closeConnection = true;
        throw err;
      }
      if (first === undefined) first = chunk;
      else {
        chunks ??= [first];
        chunks.push(chunk);
      }
    }
  } catch (err) {
    if (err instanceof LoginError) throw err;
    if (req.aborted || signal?.aborted || err?.name === 'AbortError' ||
        err?.code === 'ECONNRESET' || err?.code === 'ERR_STREAM_PREMATURE_CLOSE') {
      throw abortError();
    }
    throw err;
  }
  if (req.aborted || signal?.aborted) throw abortError();
  try {
    const body = chunks ? Buffer.concat(chunks, length) : (first ?? Buffer.alloc(0));
    const data = JSON.parse(utf8Fatal.decode(body));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new LoginError('invalid');
  }
}

const ERROR_STATUS = new Map([
  ['invalid', 400], ['invalidServer', 400], ['nameNotFound', 400], ['offline', 504], ['internal', 500],
]);

export function gateway(defaults = { host: '', port: '' }, game = new GameFiles(), { native, udpAllow, relayLog, resolveHost = dnsLookup, namedGraceMs } = {}) {
  // Operator allow-list of extra relay destinations (default deny outside loopback/RFC 1918).
  const udpAllowList = parseRelayAllowList(udpAllow);
  const baseRelayPolicy = relayPolicy(udpAllowList);
  const manual = defaults.host === '' && defaults.port === '' && defaults.gamePort == null;
  if (!manual && (!validHost(defaults.host) || !validPort(defaults.port) ||
      (defaults.gamePort != null && !validPort(defaults.gamePort)))) throw new Error('Invalid SWG login target.');
  const checkServerIp = makeServerChoiceChecker(udpAllowList);
  const selectTokens = new Map();
  let selectedServer = null;
  let lastBlocked = null;
  let lastRefused = null;   // a game server address the player cannot approve (a private one, or outside SWG_UDP_ALLOW)
  let selectionEpoch = 0;
  // addresses the picked server itself names (its ConnectionServers), read from its own
  // replies by the relay; allowed without a click only for the relay session that saw them.
  let relay;
  const serverNamed = createServerNamed({
    allowList: udpAllowList,
    resolveHost,
    ...(namedGraceMs !== undefined && { graceMs: namedGraceMs }),
    onChange: () => { relay?.policyChanged?.(); },
  });
  const mintSelectToken = () => {
    const now = Date.now();
    for (const [k, exp] of selectTokens) {
      if (exp < now) selectTokens.delete(k);
    }
    while (selectTokens.size >= SELECT_TOKEN_MAX) {
      selectTokens.delete(selectTokens.keys().next().value);
    }
    const token = randomBytes(24).toString('hex');
    selectTokens.set(token, now + SELECT_TOKEN_TTL_MS);
    return token;
  };
  const consumeSelectToken = candidate => {
    if (typeof candidate !== 'string' || !SELECT_TOKEN_RE.test(candidate)) return false;
    const candBuf = Buffer.from(candidate, 'ascii');
    let matchedKey = null;
    let matchedExp = 0;
    for (const [k, exp] of selectTokens) {
      const keyBuf = Buffer.from(k, 'ascii');
      if (keyBuf.length === candBuf.length && timingSafeEqual(keyBuf, candBuf)) {
        matchedKey = k;
        matchedExp = exp;
      }
    }
    if (matchedKey === null) return false;
    selectTokens.delete(matchedKey);
    return matchedExp >= Date.now();
  };
  const recordBlocked = (ip, port) => {
    if (!selectedServer || typeof ip !== 'string') return;
    if (ip === selectedServer.ip || ip === selectedServer.connectionIp || serverNamed.has(ip)) return;
    if (!validHost(ip)) return;
    const validP = Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
    const verdict = checkServerIp(ip);
    if (!verdict.ok) { lastRefused = { ip, port: validP, reason: verdict.reason }; return; }
    const nextPort = validP || (lastBlocked?.ip === ip ? lastBlocked.port : 0);
    lastBlocked = { ip, port: nextPort, at: Date.now() };
  };
  const effectiveRelayAllow = ip => {
    if (!selectedServer) return baseRelayPolicy(ip);
    if (ip === selectedServer.ip) {
      return checkServerIp(ip, { picked: true }).ok;
    }
    if (ip === selectedServer.connectionIp) {
      return checkServerIp(ip).ok;
    }
    return serverNamed.has(ip);
  };
  const activeRelaySessions = () => {
    const n = relay?.stats?.()?.activeSessions;
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  };
  const inGame = () => activeRelaySessions() > 0;
  let nativeSignIn;
  const nativeRoute = native
    ? createNativeApp({
        ...native,
        game,
        udpAllow: udpAllowList,
        udpStats: Object.assign(() => relay?.stats?.() ?? null, { health: () => relay?.health?.() ?? null }),
        resolveHost: native.resolveHost ?? resolveHost,
        selectedServer: () => selectedServer,
        relayAllow: effectiveRelayAllow,
        onBlockedResolve: ip => recordBlocked(ip, 0),
      })
    : null;
  let pending;
  let choosing = false;
  let cachedPort = -1, cachedLocal = '', cachedOrigin = '', cachedNativeEntries = null;
  let closing = false;
  const requestTimeout = 15000;
  const server = createServer({
    requestTimeout,
    connectionsCheckingInterval: Math.min(requestTimeout, 5000),
  }, async (req, res) => {
    const localPort = req.socket?.localPort ?? server.address()?.port;
    if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) { res.destroy(); return; }
    if (localPort !== cachedPort) {
      cachedPort = localPort;
      cachedLocal = '127.0.0.1:' + localPort;
      cachedOrigin = 'http://' + cachedLocal;
      cachedNativeEntries = null;
    }
    const local = cachedLocal;
    const origin = cachedOrigin;
    if (closing) res.setHeader('Connection', 'close');
    const rawUrl = req.url ?? '';
    const qIdx = rawUrl.indexOf('?');
    const reqPath = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
    const isNativePath = Boolean(nativeRoute && (reqPath === '/native' || reqPath.startsWith('/native/')));
    let baselineApplied = false;
    const applyBaselineHeaders = () => {
      if (baselineApplied) return;
      baselineApplied = true;
      res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('Cache-Control', 'no-store');
    };
    if (!isNativePath) applyBaselineHeaders();
    const json = (status, data) => {
      if (res.destroyed || res.headersSent || res.writableEnded) return;
      if (status >= 400 && !req.complete &&
          (req.headers['transfer-encoding'] !== undefined ||
           (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0'))) {
        res.setHeader('Connection', 'close');
      }
      const body = Buffer.from(JSON.stringify(data));
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': body.length });
      res.end(body);
    };
    const applyNativeHeaders = () => {
      if (isNativePath) {
        cachedNativeEntries ??= Object.entries(nativeHeaders(localPort));
        for (const [k, v] of cachedNativeEntries) res.setHeader(k, v);
      }
    };
    if (req.socket?.remoteAddress !== '127.0.0.1' ||
        (req.socket?.localAddress !== undefined && req.socket.localAddress !== '127.0.0.1')) {
      applyNativeHeaders();
      return json(403, { error: 'origin' });
    }
    if (hasDuplicateHost(req)) {
      applyNativeHeaders();
      return json(400, { error: 'invalid' });
    }
    if (req.headers.host !== local) {
      applyNativeHeaders();
      return json(403, { error: 'origin' });
    }
    const controller = new AbortController();
    res.once('close', () => {
      if (!res.writableEnded) controller.abort();
      else if (closing) server.closeIdleConnections?.();
    });
    try {
      if (nativeRoute && await nativeRoute(req, res, controller.signal)) return;
      applyBaselineHeaders();
      const staticEntry = req.method === 'GET' ? files.get(req.url) : undefined;
      if (staticEntry) {
        const [file, type] = staticEntry;
        let data = await readConfinedFile(PUBLIC_DIR, file);
        if (res.destroyed || res.headersSent || res.writableEnded) return;
        if (req.url === '/' && isRootDocumentNavigation(req, origin)) {
          data = injectSelectToken(data, mintSelectToken());
        }
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length });
        return res.end(data);
      }
      const noticeFile = req.method === 'GET' ? ROOT_NOTICES.get(req.url) : undefined;
      if (noticeFile) {
        let data;
        try { data = await readConfinedFile(ROOT_DIR, noticeFile); }
        catch { return json(404, { error: 'missing' }); }
        if (res.destroyed || res.headersSent || res.writableEnded) return;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': data.length });
        return res.end(data);
      }
      if (req.method === 'GET' && req.url === '/api/target') return json(200,
        nativeRoute ? { ...defaults, native: '/native/' } : defaults);
      if (req.method === 'GET' && req.url === '/api/select-server') {
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin') return json(403, { error: 'origin' });
        const blocked = lastBlocked ? { ip: lastBlocked.ip, port: lastBlocked.port } : null;
        return json(200, {
          selected: selectedServer ? {
            host: selectedServer.host,
            ip: selectedServer.ip,
            port: selectedServer.port,
            ...(selectedServer.connectionIp && { connectionIp: selectedServer.connectionIp }),
            ...(serverNamed.list().length && { named: serverNamed.list() }),
          } : null,
          blocked,
          ...(selectedServer && (lastRefused || serverNamed.refused()) && { refused: { ...(lastRefused ?? serverNamed.refused()) } }),
        });
      }
      if (req.method !== 'POST' || !POST_ROUTES.has(req.url)) {
        return json(404, { error: 'missing' });
      }
      const site = req.headers['sec-fetch-site'];
      if (hasDuplicateHeader(req, 'content-type')) return json(400, { error: 'invalid' });
      if (req.headers.origin !== origin ||
          (site !== undefined && site !== 'same-origin') ||
          typeof req.headers['content-type'] !== 'string' ||
          req.headers['content-type'].split(';')[0] !== 'application/json') {
        return json(403, { error: 'origin' });
      }
      const data = await readBody(req, 2048, controller.signal);
      if (req.url === '/api/select-server' || req.url === '/api/allow-server') {
        if (hasDuplicateHeader(req, 'origin') || hasDuplicateHeader(req, 'sec-fetch-site')) {
          return json(403, { error: 'origin' });
        }
        if (hasForbiddenKey(data) || !consumeSelectToken(data.token)) {
          return json(403, { error: 'token', message: 'Invalid or expired page token. Reload the page.' });
        }
        const nextToken = () => mintSelectToken();
        const keys = Object.keys(data);
        if (req.url === '/api/allow-server') {
          if (keys.length !== 2 || !Object.hasOwn(data, 'host') || typeof data.host !== 'string' || !validHost(data.host)) {
            return json(400, { error: 'invalid', message: 'Invalid server approval request.', nextToken: nextToken() });
          }
          if (pending === '/api/select-server') return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
          if (!selectedServer || !lastBlocked || data.host !== lastBlocked.ip) {
            return json(409, { error: 'noBlockedServer', message: 'No matching blocked game server to allow.', nextToken: nextToken() });
          }
          const verdict = checkServerIp(data.host);
          if (!verdict.ok) {
            return json(403, { error: 'blockedAddress', reason: verdict.reason, message: verdict.message, nextToken: nextToken() });
          }
          selectedServer = Object.freeze({ ...selectedServer, connectionIp: data.host });
          lastBlocked = null;
          lastRefused = null;
          relay?.clearLastBlocked?.();
          nativeRoute?.invalidateSelection?.();
          relay?.policyChanged?.();
          return json(200, {
            selected: {
              host: selectedServer.host,
              ip: selectedServer.ip,
              port: selectedServer.port,
              connectionIp: selectedServer.connectionIp,
            },
            allowedHosts: [selectedServer.ip, selectedServer.connectionIp],
            blocked: null,
            nextToken: nextToken(),
          });
        }
        // POST /api/select-server
        if (keys.length === 2 && Object.hasOwn(data, 'clear') && data.clear === true) {
          if (inGame()) return json(409, { error: 'inWorld', message: 'Leave the game first', nextToken: nextToken() });
          if (pending || choosing) return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
          selectionEpoch += 1;
          selectedServer = null;
          serverNamed.reset(null);
          lastBlocked = null;
          lastRefused = null;
          relay?.clearLastBlocked?.();
          nativeRoute?.invalidateSelection?.();
          relay?.policyChanged?.();
          return json(200, { selected: null, blocked: null, nextToken: nextToken() });
        }
        if (keys.length !== 2 || !Object.hasOwn(data, 'target')) {
          return json(400, { error: 'invalid', message: 'Enter an IPv4 address or host name and a UDP port from 1 to 65535.', nextToken: nextToken() });
        }
        if (inGame()) return json(409, { error: 'inWorld', message: 'Leave the game first', nextToken: nextToken() });
        if (pending || choosing) return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
        const rawTarget = data.target?.host === 'localhost' ? { ...data.target, host: '127.0.0.1' } : data.target;
        if (rawTarget && typeof rawTarget === 'object' && !Array.isArray(rawTarget) &&
            Object.keys(rawTarget).length === 2 && Object.hasOwn(rawTarget, 'host') && Object.hasOwn(rawTarget, 'port') &&
            typeof rawTarget.host === 'string' && validPort(rawTarget.port) &&
            parseStrictIpv4IntLocal(rawTarget.host) >= 0) {
          const directVerdict = checkServerIp(rawTarget.host, { picked: true });
          if (!directVerdict.ok) {
            return json(403, { error: 'blockedAddress', reason: directVerdict.reason, message: directVerdict.message, nextToken: nextToken() });
          }
        }
        let named;
        try { named = destination(null, rawTarget, validServerName); }
        catch {
          return json(400, { error: 'invalidServer', message: 'Enter an IPv4 address or host name and a UDP port from 1 to 65535.', nextToken: nextToken() });
        }
        const myEpoch = ++selectionEpoch;
        pending = req.url;
        let blockedVerdict = null;
        let resolved;
        try {
          resolved = await resolveDestination(named, resolveHost, 3000, ip => {
            const verdict = checkServerIp(ip, { picked: pickedLocally(named.host) });
            if (!verdict.ok && verdict.reason !== 'invalid' && !blockedVerdict) blockedVerdict = verdict;
            return verdict.ok;
          }, validServerName);
        } catch (error) {
          if (controller.signal.aborted || res.destroyed) return;
          if (blockedVerdict) {
            return json(403, { error: 'blockedAddress', reason: blockedVerdict.reason, message: blockedVerdict.message, nextToken: nextToken() });
          }
          if (error?.code === 'nameNotFound') return json(400, { error: 'nameNotFound', message: 'This server name was not found.', nextToken: nextToken() });
          return json(400, { error: 'invalidServer', message: 'Could not resolve that server address to an IPv4 address.', nextToken: nextToken() });
        } finally {
          pending = undefined;
        }
        if (controller.signal.aborted || res.destroyed) return;
        if (inGame()) return json(409, { error: 'inWorld', message: 'Leave the game first', nextToken: nextToken() });
        if (myEpoch !== selectionEpoch) return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
        selectedServer = Object.freeze({ host: named.host, ip: resolved.host, port: resolved.port, connectionIp: null });
        serverNamed.reset(selectedServer);
        lastBlocked = null;
        lastRefused = null;
        relay?.clearLastBlocked?.();
        nativeRoute?.invalidateSelection?.();
        relay?.policyChanged?.();
        return json(200, {
          selected: { host: selectedServer.host, ip: selectedServer.ip, port: selectedServer.port },
          allowedHosts: [selectedServer.ip],
          blocked: null,
          nextToken: nextToken(),
        });
      }
      if (req.url === '/api/native-sign-in') {
        if (!nativeRoute) return json(404, { error: 'missing' });
        const keys = Object.keys(data).sort().join();
        if (keys === 'take' && data.take === true) {
          const signIn = Date.now() < nativeSignIn?.until ? nativeSignIn : null;
          nativeSignIn = undefined;
          return json(200, signIn ? { username: signIn.username, password: signIn.password } : {});
        }
        if (keys !== 'password,username' || typeof data.username !== 'string' || typeof data.password !== 'string' ||
            !data.username || data.username.length > 64 || data.password.length > 128 ||
            /[\x00-\x1f\x7f]/.test(data.username + data.password)) throw new LoginError('invalid');
        nativeSignIn = { username: data.username, password: data.password, until: Date.now() + SIGN_IN_WAIT_MS };
        return json(200, { ok: true });
      }
      if (req.url === '/api/game-files') {
        let folder;
        if (data.action === 'edition') {
          if (!['historical','hd'].includes(data.edition) || Object.keys(data).length !== 2)
            throw new LoginError('invalid');
        } else if (data.action === 'use' || data.action === 'browse') {
          const drives = data.action === 'browse' && data.folder === '';
          folder = drives ? '' : installationFolder(data.folder, process.platform);
          // Only Windows has a drive list to start from.
          if (folder === undefined || Object.keys(data).length !== 2 || (drives && process.platform !== 'win32')) {
            throw new LoginError('invalid');
          }
        } else if (Object.keys(data).length !== 1 || !['status', 'choose', 'recheck'].includes(data.action)) {
          throw new LoginError('invalid');
        }
        if (data.action === 'status') return json(200, await game.status(!pending));
        if (choosing || (pending && pending !== '/api/check')) return json(409, { error: 'busy' });
        if (data.action === 'browse') {
          const listing = await listFolders(folder, controller.signal);
          if (!res.destroyed) json(200, listing);
          return;
        }
        choosing = true;
        try {
          let result;
          if (data.action === 'edition') result = await game.selectEdition(data.edition, controller.signal);
          else if (data.action === 'recheck') result = await game.recheck(controller.signal);
          else result = await game.choose(controller.signal, folder);
          if (!res.destroyed) json(200, result);
          return;
        } finally { choosing = false; }
      }
      // POST /api/check
      if (pending) return json(409, { error: 'busy' });
      if (Object.keys(data).some(key => key !== 'target')) throw new LoginError('invalid');
      const named = destination(defaults, data.target);
      pending = req.url;
      try {
        const target = await resolveDestination(named, resolveHost);
        json(200, await checkLoginServer(target, { signal: controller.signal }));
      } finally {
        pending = undefined;
      }
    } catch (error) {
      if (!(error instanceof LoginError) && (req.aborted || res.destroyed || controller.signal.aborted || error?.name === 'AbortError')) return;
      const code = error instanceof LoginError ? error.code : 'internal';
      const status = ERROR_STATUS.get(code) ?? 502;
      if (!res.destroyed && !res.headersSent && !res.writableEnded) {
        if (error?.closeConnection) res.setHeader('Connection', 'close');
        applyNativeHeaders();
        json(status, { error: code });
      }
    }
  });
  relay = attachUdpRelay(server, {
    allow: effectiveRelayAllow,
    log: relayLog,
    observe: () => serverNamed.observer(),
    onBlocked: (ip, port) => recordBlocked(ip, port),
  });
  const nativeClose = server.close.bind(server);
  server.close = callback => {
    if (!closing) {
      closing = true;
      try { relay?.close?.(); } catch {}
      try { nativeRoute?.close?.()?.catch?.(() => {}); } catch {}
      server.closeIdleConnections?.();
    }
    return nativeClose(callback);
  };
  server.on('close', () => game.close?.());
  return server;
}

const isMain = import.meta.main ?? (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isMain) {
  let game;
  try {
  // package.json holds the oldest supported Node.js major version.
  const needed = Number(/\d+/.exec(manifest.engines.node)[0]);
  if (parseInt(process.versions.node) < needed)
    throw new Error(`This client needs Node.js ${needed} or newer. This is Node.js ${process.versions.node}. Install a newer version from https://nodejs.org/ and start again.`);
  const target = await clientTarget();
  const webPort = Number(process.env.SWG_WEB_PORT || manifest.config.webPort);
  if (!validPort(webPort)) throw new Error('Invalid SWG_WEB_PORT.');
  game = new GameFiles();
  // The built game: --native-app <dir>, SWG_NATIVE_APP, or the folder native-app next to this file.
  // Without it only the start page works, and it says what is missing.
  const flag = process.argv.indexOf('--native-app');
  if (flag > 0 && flag !== process.argv.lastIndexOf('--native-app')) {
    throw Error('Duplicate --native-app flag. Give it only once.');
  }
  const ownApp = join(ROOT_DIR, 'native-app');
  const nativeApp = flag > 0 ? process.argv[flag + 1] : process.env.SWG_NATIVE_APP ||
    (['SwgClient.mjs', 'SwgClient.wasm'].every(name => existsSync(join(ownApp, name))) ? ownApp : undefined);
  if (nativeApp) {
    let resolvedApp;
    try {
      resolvedApp = realpathSync.native(nativeApp);
      if (!statSync(resolvedApp).isDirectory()) {
        throw Object.assign(new Error('ENOTDIR: --native-app path is not a directory.'), { code: 'ENOTDIR' });
      }
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'ERROR';
      throw Object.assign(new Error(`Invalid --native-app directory (${code}). Check --native-app or SWG_NATIVE_APP: it must be the folder that contains SwgClient.mjs and SwgClient.wasm.`), { code });
    }
  }
  // HD on demand: only the list, our option rows and the graphics settings ship with the app. SWG_HD_STREAM=0 turns it off.
  const hd = nativeApp && process.env.SWG_HD_STREAM !== '0'
    ? createHd({ cacheDir: process.env.SWG_HD_CACHE || fileURLToPath(new URL('./runtime/hd-files/', import.meta.url)) }) : {};
  const native = nativeApp ? {
    ...hd, editionButton: process.env.SWG_EDITION_BUTTON === '1',   // Classic <-> HD in the game's options while playing; off by default, a test setting
    followGame: true, appDir: nativeApp, present: process.env.SWG_NATIVE_PRESENT || DEFAULT_NATIVE_PRESENT,
    artworkUrl: process.env.SWG_NATIVE_ARTWORK_URL,
    // Archive ids stay valid across gateway restarts while their files are unchanged.
    archiveIdSecret: loadArchiveIdSecret(process.env.SWG_NATIVE_ID_KEY ||
      fileURLToPath(new URL('./runtime/native-archive-id.key', import.meta.url))),
    // ?perf=1 frame records stay on this machine, in a folder git never tracks.
    perfDir: process.env.SWG_NATIVE_PERF_DIR || fileURLToPath(new URL('./runtime/perf/', import.meta.url)),
    // HD packs built from recipes: only with SWG_HD_RECIPES=1 and a published catalog. Otherwise nothing changes.
    hdPacks: process.env.SWG_HD_RECIPES === '1' && recipeCatalog?.published && recipeCatalog.packs?.length
      // Our own folders only: the player's game installation is read, never written.
      ? createHdPacks({ catalog: recipeCatalog, workDir: process.env.SWG_HD_RECIPE_DIR ||
          fileURLToPath(new URL('./runtime/hd-recipes/', import.meta.url)),
        packDir: process.env.SWG_HD_PACK_DIR || fileURLToPath(new URL('./runtime/hd-packs/', import.meta.url)) })
      : null,
    // HD packs from the installer this client once had: the folder it noted, or its usual one when it never finished.
    hdLibrary: () => libraryRoot() ?? join(homedir(), '.swg-web-client', hdRelease.tag),
  } : undefined;
  // Without indices.json the client uses what the player's settings files name; only the HD packs need the list.
  if (native && !existsSync(join(native.appDir, 'indices.json')))
    console.error('Native client: the native app folder has no indices.json. HD packs already on this computer are not used where they are; the HD download in the game works and takes files from them.');
  const watch = process.argv.indexOf('--native-coverage');
  if (watch > 0) {
    if (!native || watch !== process.argv.lastIndexOf('--native-coverage'))
      throw Error('--native-coverage requires a native app and one watch list.');
    const { coverageCLI } = await import('./lib/native-coverage.js');
    native.coverage = coverageCLI(process.argv[watch + 1]);
  }
  const server = gateway(target,game,{native,udpAllow:process.env.SWG_UDP_ALLOW,relayLog:m=>console.log(m)});
  const hasCoverage = Boolean(native?.coverage);
  let shuttingDown = false;
  const shutdown = sig => {
    if (shuttingDown) return;
    shuttingDown = true;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(force);
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      if (hasCoverage) process.exit(0);
      process.kill(process.pid, sig);
    };
    const force = setTimeout(() => {
      server.closeAllConnections?.();
      finish();
    }, 1000);
    force.unref?.();
    if (!server.listening) {
      game.close?.();
      finish();
      return;
    }
    server.close(finish);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.on('error', error => {
    console.error('Cannot open the local web client on port %d (%s).', webPort, error.code);
    if (error.code === 'EADDRINUSE')
      console.error('Another program, or another copy of this client, is using that port. Close it, or set SWG_WEB_PORT to another number.');
    game.close?.();
    process.exitCode = 1;
  });
  server.listen(webPort, '127.0.0.1', () => {
    console.log('SWG Web Client   http://127.0.0.1:%d/', webPort);
    if (native) console.log('Native client   http://127.0.0.1:%d/native/', webPort);
    if (target.host) console.log('LoginServer      %s:%d   (UDP)', target.host, target.port);
    if (target.gamePort) console.log('ConnectionServer %s:%d   (UDP)', target.host, target.gamePort);
    if (!native) console.error('The built game is missing. Put it in a folder named native-app next to server.js, then start again.');
    console.log('Press Ctrl+C to stop.');
  });
  } catch (error) {
    try { game?.close?.(); } catch {}
    console.error(error?.code === 'invalidServer' ? 'The server in server-address.json is not valid. ' +
      'Correct it, or delete the file and enter the server in the browser.' : error?.message || String(error));
    process.exitCode = 1;
  }
}
