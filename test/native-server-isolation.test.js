import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateway } from '../server.js';
// MOD-PORT-163: a served client build file (SwgClient.mjs/.wasm, workers) carries a content ETag
// and 'private, no-cache'; every other /native/ response stays 'private, no-store'.
const APP_FILE_LABEL = /SwgClient|\.worker\.js|\bwasm\b|\.m?js\b/;
const nativeCache = (label, etag) => {
  if (etag !== undefined && etag !== null) {
    assert.match(String(label), APP_FILE_LABEL, `${label}: ETag only on client build files`);
    return 'private, no-cache';
  }
  return 'private, no-store';
};


// Resolve symlinks so server.js's `import.meta.url === pathToFileURL(process.argv[1]).href`
// guard matches even when run from a symlinked temp harness.
const SERVER_PATH = realpathSync(fileURLToPath(new URL('../server.js', import.meta.url)));

const SENTINEL_MJS = 'NATIVE_APP_SENTINEL_MJS_77';
const SENTINEL_WASM = 'NATIVE_APP_SENTINEL_WASM_77';
const SENTINEL_JS = 'NATIVE_APP_SENTINEL_JS_77';
const SENTINEL_PIN_NAME = 'sentinel_pin_77.tre';
const SENTINEL_LOOSE = 'LOOSE_SENTINEL_77';
const SENTINEL_SHADOW = 'SHADOW_SENTINEL_77';
const SENTINEL_NOTES = 'NOTES_SENTINEL_77';
const SENTINEL_CFG = 'CFG_SENTINEL_77';

const LEGACY_SENTINELS = [
  SENTINEL_MJS,
  SENTINEL_WASM,
  SENTINEL_JS,
  SENTINEL_PIN_NAME,
  SENTINEL_LOOSE,
  SENTINEL_SHADOW,
  SENTINEL_NOTES,
  SENTINEL_CFG,
  'indices.json',
  'loose.json',
  'bootId',
  'profileNamespace',
];

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function makeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'swg-server-iso-'));
  const app = join(root, 'app');
  const game = join(root, 'game');
  mkdirSync(app);
  mkdirSync(game);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const toc = Buffer.alloc(64, 0x54);
  toc.write('TOCS', 0);
  const pin = {
    name: 'sku0_client.toc',
    role: 'stock',
    priority: null,
    bytes: toc.length,
    head: toc.length,
    sha256: sha256(toc),
  };
  const sentinelTre = {
    name: SENTINEL_PIN_NAME,
    role: 'hd',
    priority: 1,
    bytes: 64,
    head: 64,
    sha256: 'a'.repeat(64),
  };
  const pinsJson = JSON.stringify([pin, sentinelTre]);

  writeFileSync(join(app, 'SwgClient.mjs'), `export default "${SENTINEL_MJS}";\n`);
  writeFileSync(join(app, 'SwgClient.wasm'), Buffer.from(`\0asm\x01\0\0\0${SENTINEL_WASM}`));
  writeFileSync(join(app, 'helper.js'), `export const tag = "${SENTINEL_JS}";\n`);
  writeFileSync(join(app, 'indices.json'), pinsJson);
  writeFileSync(join(app, 'loose.json'), JSON.stringify([{ name: `ui/${SENTINEL_LOOSE}.ui`, bytes: 40, sha256: 'b'.repeat(64) }]));
  writeFileSync(join(app, 'notes.txt'), SENTINEL_NOTES);
  for (const decoy of ['native-boot.mjs', 'native.css', 'config.json', 'status.json', 'udp-stats.json']) {
    writeFileSync(join(app, decoy), SENTINEL_SHADOW);
  }

  writeFileSync(join(game, 'sku0_client.toc'), toc);
  writeFileSync(join(game, 'client.cfg'), `[ClientGame]\nmarker=${SENTINEL_CFG}\n`);

  const settings = join(root, 'preview-settings.json');
  return { root, app, game, settings, pinsJson, toc };
}

function makeGame(folder, edition = 'historical', ready = true) {
  return {
    status: async () => ({ ready, folder, edition }),
    requireAssets: async () => ({ edition }),
    assets: { resource: async () => null },
  };
}

async function startGateway(t, { defaults = { host: '127.0.0.1', port: 41002 }, game, options } = {}) {
  const server = gateway(defaults, game, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = server.address().port;
  return { server, port, origin: `http://127.0.0.1:${port}` };
}

// Raw HTTP request preserving un-normalized paths (e.g. /native/../api/target).
function rawHttp(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// Raw RFC 6455 upgrade probe so non-101 status codes (404/403/400) are observable.
function probeWsUpgrade(port, path = '/udp', { origin = `http://127.0.0.1:${port}` } = {}) {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: origin,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('upgrade', (res, socket) => {
      // Send a masked WebSocket Close frame so udp-relay.js tears down its udp4 socket immediately.
      socket.end(Buffer.from([0x88, 0x80, 0, 0, 0, 0]));
      socket.destroy();
      resolve({ upgraded: true, status: res.statusCode, headers: res.headers });
    });
    req.on('response', res => {
      res.resume();
      res.on('end', () => resolve({ upgraded: false, status: res.statusCode, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

function assertNativeIsolationHeaders(headers, label) {
  assert.equal(headers['cross-origin-opener-policy'], 'same-origin', `${label}: COOP`);
  assert.equal(headers['cross-origin-embedder-policy'], 'require-corp', `${label}: COEP`);
  assert.equal(headers['cross-origin-resource-policy'], 'same-origin', `${label}: CORP`);
  assert.equal(headers['cache-control'], nativeCache(label, headers['etag']), `${label}: Cache-Control`);
  assert.match(String(headers['content-security-policy']), /'wasm-unsafe-eval'/, `${label}: native CSP`);
}

function assertLegacyHeaders(headers, label) {
  assert.equal(headers['cross-origin-opener-policy'], undefined, `${label}: must not set COOP`);
  assert.equal(headers['cross-origin-embedder-policy'], undefined, `${label}: must not set COEP`);
  assert.equal(headers['cross-origin-resource-policy'], 'same-origin', `${label}: CORP`);
  assert.equal(headers['cache-control'], 'no-store', `${label}: Cache-Control`);
  assert.doesNotMatch(String(headers['content-security-policy']), /wasm-unsafe-eval/, `${label}: legacy CSP`);
  assert.match(String(headers['content-security-policy']), /^default-src 'self'/, `${label}: legacy CSP default-src`);
}

function assertNoSentinels(text, appDir, label, extra = []) {
  for (const s of [...LEGACY_SENTINELS, appDir, ...extra]) {
    assert.equal(text.includes(s), false, `${label} must not leak ${JSON.stringify(s)}`);
  }
}

async function freePort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

async function startCliPreview(t, f, extraArgs = []) {
  const env = { ...process.env };
  delete env.SWG_RORI_STUDY;
  delete env.SWG_RORI_HD_STUDY;
  delete env.SWG_RORI_FIXTURES;
  delete env.SWG_RORI_HD_FIXTURES;
  delete env.SWG_NATIVE_PRESENT;
  env.SWG_NATIVE_APP = f.app;
  env.SWG_PREVIEW_SETTINGS = f.settings;

  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort();
    env.SWG_WEB_PORT = String(port);
    const child = spawn(process.execPath, [SERVER_PATH, '--preview-only', ...extraArgs], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        const killTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        }, 2000);
        killTimer.unref?.();
        await exited;
        clearTimeout(killTimer);
      }
    });

    let stdout = '';
    let stderr = '';
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });

    try {
      await new Promise((resolve, reject) => {
        const onData = d => {
          stdout += d.toString('utf8');
          if (stdout.includes('Press Ctrl+C to stop.')) {
            cleanup();
            resolve();
          }
        };
        const onError = err => { cleanup(); reject(err); };
        const onExit = code => { cleanup(); reject(new Error(`CLI exited early (${code}). stdout=${stdout} stderr=${stderr}`)); };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error(`CLI timed out. stdout=${stdout} stderr=${stderr}`));
        }, 8000);
        const cleanup = () => {
          clearTimeout(timer);
          child.stdout.off('data', onData);
          child.off('error', onError);
          child.off('exit', onExit);
        };
        child.stdout.on('data', onData);
        child.once('error', onError);
        child.once('exit', onExit);
      });
      return { port, origin: `http://127.0.0.1:${port}`, stdout, stderr };
    } catch (err) {
      if (attempt < 2 && stderr.includes('EADDRINUSE')) continue;
      throw err;
    }
  }
}

test('COOP and COEP headers appear strictly on /native and /native/*, never on legacy routes', async t => {
  const f = makeFixture(t);
  const { port, origin } = await startGateway(t, {
    game: makeGame(f.game),
    options: { native: { appDir: f.app } },
  });

  const nativeCases = [
    ['/native', 308],
    ['/native/', 200],
    ['/native/native-boot.mjs', 200],
    ['/native/SwgClient.mjs', 200],
    ['/native/SwgClient.wasm', 200],
    ['/native/config.json', 200],
    ['/native/status.json', 200],
    ['/native/udp-stats.json', 200],
    ['/native/cfg/client.cfg', 200],
    ['/native/indices.json', 404],
    ['/native/loose.json', 404],
    ['/native/does-not-exist', 404],
  ];
  for (const [path, expected] of nativeCases) {
    const res = await rawHttp(port, path);
    assert.equal(res.status, expected, path);
    assertNativeIsolationHeaders(res.headers, path);
  }

  const archiveManifest = await rawHttp(port, '/native/archive/manifest', {
    headers: { 'X-SWG-Archive': 'range-v1' },
  });
  assert.equal(archiveManifest.status, 200);
  assertNativeIsolationHeaders(archiveManifest.headers, '/native/archive/manifest');

  const nativeMethodErr = await rawHttp(port, '/native/config.json', { method: 'POST' });
  assert.equal(nativeMethodErr.status, 405);
  assertNativeIsolationHeaders(nativeMethodErr.headers, 'POST /native/config.json');

  const nativeOriginErr = await rawHttp(port, '/native/', { headers: { Origin: 'http://evil.example' } });
  assert.equal(nativeOriginErr.status, 403);
  assertNativeIsolationHeaders(nativeOriginErr.headers, 'foreign Origin /native/');

  const legacyCases = [
    { path: '/', expected: 200 },
    { path: '/client.js', expected: 200 },
    { path: '/style.css', expected: 200 },
    { path: '/api/target', expected: 200 },
    { path: '/preview', expected: 404 },
    { path: '/native2', expected: 404 },
    { path: '/native-preview', expected: 404 },
    { path: '/nonexistent', expected: 404 },
    {
      path: '/api/preview',
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: 'unknown' }),
      expected: 400,
    },
    {
      path: '/api/enter',
      method: 'POST',
      headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' },
      body: '{}',
      expected: 403,
    },
    {
      path: '/api/enter',
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{invalid-json',
      expected: 400,
    },
    {
      path: '/api/enter',
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'bad-id', galaxyId: 1 }),
      expected: 403,
    },
    {
      path: '/api/game-files',
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
      expected: 200,
    },
    {
      path: '/api/visual',
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'missing' }),
      expected: 404,
    },
  ];
  for (const c of legacyCases) {
    const res = await rawHttp(port, c.path, c);
    assert.equal(res.status, c.expected, `${c.method ?? 'GET'} ${c.path}`);
    assertLegacyHeaders(res.headers, `${c.method ?? 'GET'} ${c.path}`);
  }
});

test('legacy routes never leak SWG_NATIVE_APP files, indices.json, loose.json, or appDir paths', async t => {
  const f = makeFixture(t);
  const { port, origin } = await startGateway(t, {
    game: makeGame(f.game),
    options: { native: { appDir: f.app } },
  });

  // Core legacy responses stay free of native markers and /native/ links.
  const root = await rawHttp(port, '/');
  assert.equal(root.status, 200);
  const rootText = root.body.toString('utf8');
  assertNoSentinels(rootText, f.app, 'GET /', ['/native/']);

  const clientJs = await rawHttp(port, '/client.js');
  assert.equal(clientJs.status, 200);
  assertNoSentinels(clientJs.body.toString('utf8'), f.app, 'GET /client.js', ['/native/']);

  const target = await rawHttp(port, '/api/target');
  assert.equal(target.status, 200);
  assert.deepEqual(JSON.parse(target.body.toString('utf8')), { host: '127.0.0.1', port: 41002 });
  assertNoSentinels(target.body.toString('utf8'), f.app, 'GET /api/target', ['/native/', 'native', 'appDir']);

  const previewGet = await rawHttp(port, '/preview');
  assert.equal(previewGet.status, 404);
  assertNoSentinels(previewGet.body.toString('utf8'), f.app, 'GET /preview');

  const previewPost = await rawHttp(port, '/api/preview', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scene: 'unknown' }),
  });
  assert.equal(previewPost.status, 400);
  assertNoSentinels(previewPost.body.toString('utf8'), f.app, 'POST /api/preview');

  const enterPost = await rawHttp(port, '/api/enter', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'invalid', galaxyId: 1 }),
  });
  assert.equal(enterPost.status, 403);
  assertNoSentinels(enterPost.body.toString('utf8'), f.app, 'POST /api/enter');

  // Direct legacy paths and traversal probes must never expose appDir files or sidecars.
  const blockedLegacyPaths = [
    '/SwgClient.mjs',
    '/SwgClient.wasm',
    '/helper.js',
    '/indices.json',
    '/loose.json',
    '/notes.txt',
    '/native-boot.mjs',
    '/native.css',
    '/config.json',
    '/status.json',
    '/udp-stats.json',
    '/public/native/index.html',
    '/../indices.json',
    '/%2e%2e/indices.json',
    '/../app/SwgClient.mjs',
    '/api/../native/config.json',
  ];
  for (const path of blockedLegacyPaths) {
    const res = await rawHttp(port, path);
    assert.equal(res.status, 404, path);
    assertLegacyHeaders(res.headers, path);
    assertNoSentinels(res.body.toString('utf8'), f.app, path);
  }

  // Traversal starting with /native/ stays trapped in nativeRoute and never reaches /api/target.
  for (const path of ['/native/../api/target', '/native/%2e%2e/api/target', '/native/index.html', '/native/indices.json', '/native/loose.json']) {
    const res = await rawHttp(port, path, { headers: { 'X-SWG-Archive': 'range-v1' } });
    assert.equal(res.status, 404, path);
    assertNativeIsolationHeaders(res.headers, path);
    assertNoSentinels(res.body.toString('utf8'), f.app, path, ['41002']);
  }

  // /api/visual must not expose SWG_NATIVE_APP files or indices.json.
  for (const key of ['indices.json', 'loose.json', 'SwgClient.mjs', '../indices.json', 'config.json']) {
    const res = await rawHttp(port, '/api/visual', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    assert.equal(res.status, 404, `POST /api/visual ${key}`);
    assertLegacyHeaders(res.headers, `POST /api/visual ${key}`);
    assertNoSentinels(res.body.toString('utf8'), f.app, `POST /api/visual ${key}`);
  }

  // Normal mode (previewOnly: false) still enables /udp relay for loopback datagrams.
  const echo = createSocket('udp4');
  await new Promise(r => echo.bind(0, '127.0.0.1', r));
  t.after(() => echo.close());
  echo.on('message', (msg, rinfo) => echo.send(Buffer.concat([Buffer.from('ok:'), msg]), rinfo.port, rinfo.address));

  const ws = new WebSocket(`ws://127.0.0.1:${port}/udp`, { headers: { origin } });
  ws.binaryType = 'arraybuffer';
  t.after(() => ws.close());
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const reply = new Promise(resolve => { ws.onmessage = e => resolve(Buffer.from(e.data)); });
  const head = Buffer.from([127, 0, 0, 1, 0, 0]);
  head.writeUInt16BE(echo.address().port, 4);
  ws.send(Buffer.concat([head, Buffer.from('ping')]));
  const got = await reply;
  assert.equal(got.subarray(6).toString('utf8'), 'ok:ping');
});

test('previewOnly disables /native/ routes, connection endpoints, and skips appDir validation', async t => {
  const f = makeFixture(t);
  const { port, origin } = await startGateway(t, {
    game: makeGame(f.game),
    options: { previewOnly: true, native: { appDir: f.app } },
  });

  const target = await rawHttp(port, '/api/target');
  assert.equal(target.status, 200);
  assertLegacyHeaders(target.headers, 'previewOnly GET /api/target');
  assert.deepEqual(JSON.parse(target.body.toString('utf8')), {
    host: '',
    port: '',
    previewOnly: true,
    survey: false,
  });

  const root = await rawHttp(port, '/');
  assert.equal(root.status, 200);
  assertLegacyHeaders(root.headers, 'previewOnly GET /');
  assertNoSentinels(root.body.toString('utf8'), f.app, 'previewOnly GET /', ['/native/']);

  const previewGet = await rawHttp(port, '/preview');
  assert.equal(previewGet.status, 404);
  assertLegacyHeaders(previewGet.headers, 'previewOnly GET /preview');

  for (const route of ['/api/enter', '/api/check', '/api/login', '/api/action']) {
    const res = await rawHttp(port, route, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ server: { host: '127.0.0.1', port: 41002 } }),
    });
    assert.equal(res.status, 404, `previewOnly POST ${route}`);
    assertLegacyHeaders(res.headers, `previewOnly POST ${route}`);
    assert.deepEqual(JSON.parse(res.body.toString('utf8')), { error: 'missing' });
  }

  for (const path of [
    '/native',
    '/native/',
    '/native/SwgClient.mjs',
    '/native/SwgClient.wasm',
    '/native/native-boot.mjs',
    '/native/config.json',
    '/native/status.json',
    '/native/udp-stats.json',
    '/native/cfg/client.cfg',
    '/native/archive/manifest',
    '/native/indices.json',
  ]) {
    const res = await rawHttp(port, path, { headers: { 'X-SWG-Archive': 'range-v1' } });
    assert.equal(res.status, 404, `previewOnly GET ${path}`);
    assertLegacyHeaders(res.headers, `previewOnly GET ${path}`);
    assert.deepEqual(JSON.parse(res.body.toString('utf8')), { error: 'missing' });
    assertNoSentinels(res.body.toString('utf8'), f.app, `previewOnly GET ${path}`);
  }

  // With previewOnly: true, createNativeApp is never called even for a missing/invalid appDir.
  const broken = await startGateway(t, {
    game: makeGame(f.game),
    options: { previewOnly: true, native: { appDir: join(f.root, 'does-not-exist') } },
  });
  const brokenRes = await rawHttp(broken.port, '/native/');
  assert.equal(brokenRes.status, 404);
  assertLegacyHeaders(brokenRes.headers, 'previewOnly broken appDir GET /native/');
});

test('CLI --preview-only with SWG_NATIVE_APP set disables /native/ and omits native banner', async t => {
  const f = makeFixture(t);
  // Test both SWG_NATIVE_APP env var and explicit --native-app CLI flag with --preview-only.
  const cli = await startCliPreview(t, f, ['--native-app', f.app]);

  assert.match(cli.stdout, /Offline preview only\. Login and server connections are disabled\./);
  assert.doesNotMatch(cli.stdout, /Native client/);

  const target = await rawHttp(cli.port, '/api/target');
  assert.equal(target.status, 200);
  assertLegacyHeaders(target.headers, 'CLI --preview-only GET /api/target');
  assert.deepEqual(JSON.parse(target.body.toString('utf8')), {
    host: '',
    port: '',
    previewOnly: true,
    survey: false,
  });

  for (const path of ['/native', '/native/', '/native/config.json', '/native/SwgClient.mjs', '/native/indices.json']) {
    const res = await rawHttp(cli.port, path);
    assert.equal(res.status, 404, `CLI --preview-only GET ${path}`);
    assertLegacyHeaders(res.headers, `CLI --preview-only GET ${path}`);
    assertNoSentinels(res.body.toString('utf8'), f.app, `CLI --preview-only GET ${path}`);
  }

  const enter = await rawHttp(cli.port, '/api/enter', {
    method: 'POST',
    headers: { Origin: cli.origin, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(enter.status, 404);
  assertLegacyHeaders(enter.headers, 'CLI --preview-only POST /api/enter');
});

test('previewOnly and CLI --preview-only disable the /udp WebSocket relay', async t => {
  const f = makeFixture(t);
  const { port } = await startGateway(t, {
    game: makeGame(f.game),
    options: { previewOnly: true, native: { appDir: f.app } },
  });
  const gwUpgrade = await probeWsUpgrade(port, '/udp');
  assert.equal(gwUpgrade.upgraded, false, `gateway previewOnly must not upgrade /udp (got HTTP ${gwUpgrade.status})`);
  assert.equal(gwUpgrade.status, 404, `gateway previewOnly /udp status (got HTTP ${gwUpgrade.status})`);

  const cli = await startCliPreview(t, f);
  const cliUpgrade = await probeWsUpgrade(cli.port, '/udp');
  assert.equal(cliUpgrade.upgraded, false, `CLI --preview-only must not upgrade /udp (got HTTP ${cliUpgrade.status})`);
  assert.equal(cliUpgrade.status, 404, `CLI --preview-only /udp status (got HTTP ${cliUpgrade.status})`);

  // Normal mode (previewOnly: false) still upgrades /udp to HTTP 101.
  const normal = await startGateway(t, {
    game: makeGame(f.game),
    options: { previewOnly: false, native: { appDir: f.app } },
  });
  const normalUpgrade = await probeWsUpgrade(normal.port, '/udp');
  assert.equal(normalUpgrade.upgraded, true, `normal mode must still upgrade /udp (got HTTP ${normalUpgrade.status})`);
  assert.equal(normalUpgrade.status, 101, `normal mode /udp status (got HTTP ${normalUpgrade.status})`);
});
