import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateway } from '../server.js';
import { CFG_NAMES } from '../lib/native-app.js';

const SERVER_PATH = realpathSync(fileURLToPath(new URL('../server.js', import.meta.url)));
const PUBLIC_NATIVE_DIR = fileURLToPath(new URL('../public/native', import.meta.url));

// Keep in sync with OWN in lib/native-app.js; asserted against public/native/ below.
const OWN_NATIVE_ROUTES = [
  'native-audio-zones.mjs',
  'native-boot.mjs',
  'native-frustum-hiz-cull.mjs',
  'native-haptics.mjs',
  'native-opfs-import.mjs',
  'native-pbr-profile.mjs',
  'native-perf.mjs',
  'native-profile-import.mjs',
  'native-render-graph-slots.mjs',
  'native-render-graph-v3.mjs',
  'native-render-graph-v4.mjs',
  'native-screenshots.mjs',
  'native-stock.mjs',
  'native-user-files.mjs',
  'native.css',
];

const HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'];
const CONNECTION_ROUTES = ['/api/check', '/api/login', '/api/enter', '/api/action', '/api/parity'];

const SENTINELS = {
  mjs: 'MATRIX_SENTINEL_MJS_211',
  wasm: 'MATRIX_SENTINEL_WASM_211',
  js: 'MATRIX_SENTINEL_JS_211',
  pin: 'matrix_sentinel_pin_211.tre',
  loose: 'MATRIX_LOOSE_211',
  shadow: 'MATRIX_SHADOW_211',
  notes: 'MATRIX_NOTES_211',
  cfg: 'MATRIX_CFG_211',
  historicalCfg: 'MATRIX_HIST_CFG_211',
  present: 'invalid_present_211',
  pinsErr: 'invalid_pins_211',
  deployMarker: 'DEPLOY_SECRET_211',
};

const BASE_LEAK_TOKENS = [
  ...Object.values(SENTINELS),
  'indices.json',
  'loose.json',
  'bootId',
  'profileNamespace',
  'udp://',
  'ws://',
  '/native/',
  'wasm-unsafe-eval',
];

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function makeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'swg-preview-matrix-'));
  const app = join(root, 'app');
  const game = join(root, 'game');
  const deploy = join(root, 'deploy');
  mkdirSync(app);
  mkdirSync(game);
  mkdirSync(deploy);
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
    name: SENTINELS.pin,
    role: 'hd',
    priority: 1,
    bytes: 64,
    head: 64,
    sha256: 'a'.repeat(64),
  };
  const pinsJson = JSON.stringify([pin, sentinelTre]);

  writeFileSync(join(app, 'SwgClient.mjs'), `export default "${SENTINELS.mjs}";\n`);
  writeFileSync(join(app, 'SwgClient.wasm'), Buffer.from(`\0asm\x01\0\0\0${SENTINELS.wasm}`));
  writeFileSync(join(app, 'helper.js'), `export const tag = "${SENTINELS.js}";\n`);
  writeFileSync(join(app, 'indices.json'), pinsJson);
  writeFileSync(join(app, 'loose.json'), JSON.stringify([{ name: `ui/${SENTINELS.loose}.ui`, bytes: 40, sha256: 'b'.repeat(64) }]));
  writeFileSync(join(app, 'notes.txt'), SENTINELS.notes);
  for (const decoy of [...OWN_NATIVE_ROUTES, 'config.json', 'status.json', 'udp-stats.json']) {
    writeFileSync(join(app, decoy), SENTINELS.shadow);
  }

  writeFileSync(join(game, 'sku0_client.toc'), toc);
  for (const cfg of CFG_NAMES) {
    writeFileSync(join(game, cfg), `[ClientGame]\nmarker=${SENTINELS.cfg}_${cfg}\n`);
  }
  writeFileSync(join(game, 'historical.cfg'), `[ClientGame]\nmarker=${SENTINELS.historicalCfg}\n`);

  const settings = join(root, 'preview-settings.json');
  return { root, app, game, deploy, settings, pinsJson, toc };
}

function makeSpyGame(folder) {
  const counts = {
    status: 0,
    requireAssets: 0,
    resource: 0,
    choose: 0,
    selectEdition: 0,
    recheck: 0,
  };
  const game = {
    status: async () => { counts.status++; return { ready: true, folder, edition: 'hd' }; },
    requireAssets: async () => { counts.requireAssets++; return { edition: 'hd' }; },
    assets: { resource: async () => { counts.resource++; return null; } },
    choose: async () => { counts.choose++; return { ready: true, folder, edition: 'hd' }; },
    selectEdition: async () => { counts.selectEdition++; return { ready: true, folder, edition: 'hd' }; },
    recheck: async () => { counts.recheck++; return { ready: true, folder, edition: 'hd' }; },
  };
  return { game, counts };
}

async function bindUdpSentinel(t) {
  const sock = createSocket('udp4');
  const received = [];
  sock.on('message', (msg, rinfo) => received.push({ bytes: msg.length, port: rinfo.port }));
  await new Promise(resolve => sock.bind(0, '127.0.0.1', resolve));
  t.after(() => sock.close());
  return { port: sock.address().port, received };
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

function writeDeploymentFixture(deployDir, loginPort, gamePort) {
  writeFileSync(join(deployDir, 'ports.json'), JSON.stringify({
    public_udp: { login: [loginPort], connection: [gamePort] },
    marker: SENTINELS.deployMarker,
  }));
  writeFileSync(join(deployDir, 'runtime.cfg'), [
    '[LoginServer]',
    'validateStationKey = false',
    'doSessionLogin = false',
    `# ${SENTINELS.deployMarker}`,
    '',
  ].join('\n'));
}

async function startGateway(t, { defaults, game, options }) {
  const server = gateway(defaults, game, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = server.address().port;
  return { server, port, origin: `http://127.0.0.1:${port}` };
}

async function startCliPreview(t, f, { args = [], envOverrides = {} } = {}) {
  const env = { ...process.env };
  for (const key of [
    'SWG_RORI_STUDY',
    'SWG_RORI_HD_STUDY',
    'SWG_RORI_FIXTURES',
    'SWG_RORI_HD_FIXTURES',
    'SWG_NATIVE_APP',
    'SWG_NATIVE_PRESENT',
    'SWG_DEPLOYMENT',
  ]) {
    delete env[key];
  }
  env.SWG_PREVIEW_SETTINGS = f.settings;
  Object.assign(env, envOverrides);

  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort();
    env.SWG_WEB_PORT = String(port);
    const child = spawn(process.execPath, [SERVER_PATH, '--preview-only', ...args], {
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
      return { port, origin: `http://127.0.0.1:${port}`, getStdout: () => stdout, getStderr: () => stderr };
    } catch (err) {
      if (attempt < 2 && stderr.includes('EADDRINUSE')) continue;
      throw err;
    }
  }
}

function rawHttp(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      method,
      agent: false,
      headers: { Host: `127.0.0.1:${port}`, ...headers },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function probeWsUpgrade(port, path, { origin } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {
      Host: `127.0.0.1:${port}`,
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
      'Sec-WebSocket-Version': '13',
    };
    if (origin !== undefined) headers.Origin = origin;
    const req = httpRequest({ host: '127.0.0.1', port, path, agent: false, headers });
    req.on('upgrade', (res, socket) => {
      // Send a masked Close frame so normal-mode relay tears down immediately.
      socket.end(Buffer.from([0x88, 0x80, 0, 0, 0, 0]));
      socket.destroy();
      resolve({ upgraded: true, status: res.statusCode, headers: res.headers, body: '' });
    });
    req.on('response', res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        upgraded: false,
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

function assertNoLeaks(text, extraSecrets, label) {
  for (const token of [...BASE_LEAK_TOKENS, ...extraSecrets]) {
    if (!token) continue;
    assert.equal(text.includes(token), false, `${label} must not leak ${JSON.stringify(token)}`);
  }
}

function assertLockedHeaders(headers, label, extraSecrets = []) {
  assert.equal(headers['cross-origin-opener-policy'], undefined, `${label}: no COOP`);
  assert.equal(headers['cross-origin-embedder-policy'], undefined, `${label}: no COEP`);
  assert.equal(headers['cross-origin-resource-policy'], 'same-origin', `${label}: CORP`);
  assert.equal(headers['x-content-type-options'], 'nosniff', `${label}: nosniff`);
  assert.equal(headers['referrer-policy'], 'no-referrer', `${label}: referrer-policy`);
  assert.equal(headers['cache-control'], 'no-store', `${label}: Cache-Control`);
  assert.equal(headers['location'], undefined, `${label}: no Location`);
  assert.equal(headers['set-cookie'], undefined, `${label}: no Set-Cookie`);
  assert.equal(headers['x-world-session'], undefined, `${label}: no X-World-Session`);
  assert.equal(headers['access-control-allow-origin'], undefined, `${label}: no CORS`);
  assert.equal(headers['sec-websocket-accept'], undefined, `${label}: no Sec-WebSocket-Accept`);
  assert.equal(headers['upgrade'], undefined, `${label}: no Upgrade`);
  assert.match(String(headers['content-security-policy']), /^default-src 'self'/);
  assert.doesNotMatch(String(headers['content-security-policy']), /wasm-unsafe-eval/, `${label}: legacy CSP`);
  assertNoLeaks(JSON.stringify(headers), extraSecrets, `${label} headers`);
}

function assertMissing404(res, label, extraSecrets, { head = false } = {}) {
  assert.equal(res.status, 404, `${label}: expected 404, got ${res.status}`);
  assertLockedHeaders(res.headers, label, extraSecrets);
  const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body ?? '');
  assertNoLeaks(text, extraSecrets, `${label} body`);
  if (head) {
    assert.equal(text, '', `${label}: HEAD body must be empty`);
  } else {
    assert.deepEqual(JSON.parse(text), { error: 'missing' }, `${label}: body`);
  }
}

function buildNativePaths() {
  const archiveHeaders = {
    'X-SWG-Archive': 'range-v1',
    Range: 'bytes=0-63',
    'X-SWG-Boot': 'f'.repeat(32),
  };
  const paths = [
    '/native',
    '/native/',
    '/native?probe=1',
    '/native/?probe=1',
    ...OWN_NATIVE_ROUTES.map(name => `/native/${name}`),
    '/native/config.json',
    '/native/config.json?commit=1',
    '/native/status.json',
    '/native/status.json?probe=1',
    '/native/udp-stats.json',
    '/native/SwgClient.mjs',
    '/native/SwgClient.wasm',
    '/native/helper.js',
    '/native/indices.json',
    '/native/loose.json',
    '/native/notes.txt',
    '/native/index.html',
    '/native/SwgClient.worker.js',
    '/native/SwgClient.data',
    '/native/udp',
    '/native/does-not-exist',
    ...CFG_NAMES.map(cfg => `/native/cfg/${cfg}`),
    '/native/cfg/historical.cfg',
    '/native/cfg/secret.cfg',
    '/native/cfg/../client.cfg',
    '/native/cfg/%2e%2e/client.cfg',
    '/native/archive',
    '/native/archive/',
    '/native/archive/manifest',
    '/native/archive/manifest?v=1',
    `/native/archive/${'0'.repeat(32)}`,
    `/native/archive/${'a'.repeat(32)}`,
    '/native/archive/sku0_client.toc',
    '/native/archive/../config.json',
    '/native/../api/target',
    '/native/%2e%2e/api/target',
    '/native/..%2fapi/target',
    '/native//config.json',
    '/NATIVE/',
    '/Native/config.json',
  ];
  return { paths, archiveHeaders };
}

function buildUpgradePaths(loginPort) {
  return [
    '/udp',
    '/udp/',
    '/udp?token=1',
    `/udp?host=127.0.0.1&port=${loginPort}`,
    '/UDP',
    '/./udp',
    '/udp/../udp',
    '/udp%2f',
    '/native/udp',
    '/native/',
    '/native/config.json',
    '/native/archive/manifest',
    '/api/check',
    '/api/login',
    '/api/enter',
    '/api/action',
    '/api/target',
    '/',
    '/ws',
  ];
}

async function runNativeMatrix(port, extraSecrets, modeLabel) {
  const { paths, archiveHeaders } = buildNativePaths();
  for (const path of paths) {
    const isArchive = path.startsWith('/native/archive');
    const res = await rawHttp(port, path, isArchive ? { headers: archiveHeaders } : {});
    assertMissing404(res, `${modeLabel} GET ${path}`, extraSecrets);
    if (isArchive) {
      // Also verify without X-SWG-Archive (must still be 404, never nativeRoute 403).
      const plain = await rawHttp(port, path);
      assertMissing404(plain, `${modeLabel} GET (no archive hdr) ${path}`, extraSecrets);
    }
  }
}

async function runMethodAndConnectionMatrix(port, origin, loginPort, extraSecrets, modeLabel) {
  const methodPaths = [
    '/native',
    '/native/',
    '/native/config.json',
    '/native/status.json',
    '/native/udp-stats.json',
    '/native/archive/manifest',
    '/native/cfg/client.cfg',
    '/udp',
    ...CONNECTION_ROUTES,
    '/api/target',
  ];
  for (const path of methodPaths) {
    for (const method of HTTP_METHODS) {
      if (path === '/api/target' && method === 'GET') continue;
      const headers = method === 'POST' || method === 'PUT' || method === 'PATCH'
        ? { Origin: origin, 'Content-Type': 'application/json' }
        : { Origin: origin };
      const body = method === 'POST' || method === 'PUT' || method === 'PATCH' ? '{}' : undefined;
      const res = await rawHttp(port, path, { method, headers, body });
      assertMissing404(res, `${modeLabel} ${method} ${path}`, extraSecrets, { head: method === 'HEAD' });
    }
  }

  const routeVariants = [
    ...CONNECTION_ROUTES,
    ...CONNECTION_ROUTES.map(r => `${r}?x=1`),
    ...CONNECTION_ROUTES.map(r => `${r}/`),
    ...CONNECTION_ROUTES.map(r => r.replace('/api/', '/api//')),
    ...CONNECTION_ROUTES.map(r => r.replace('/api/', '/api/./')),
    '/API/ENTER',
    '/API/LOGIN',
  ];
  const payloads = [
    JSON.stringify({}),
    JSON.stringify({ server: { host: '127.0.0.1', port: loginPort } }),
    JSON.stringify({ target: { host: '127.0.0.1', port: loginPort } }),
    JSON.stringify({ id: '1', galaxyId: 1, server: { host: '127.0.0.1', port: loginPort } }),
    '{bad-json',
  ];
  for (const path of routeVariants) {
    for (const body of payloads) {
      const res = await rawHttp(port, path, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'X-World-Session': 'fake-session-211',
          'X-Visual-Edition': 'hd',
        },
        body,
      });
      assertMissing404(res, `${modeLabel} POST ${path}`, extraSecrets);
    }
    const foreign = await rawHttp(port, path, {
      method: 'POST',
      headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assertMissing404(foreign, `${modeLabel} foreign-Origin POST ${path}`, extraSecrets);
  }

  for (const path of ['/native/', '/native/config.json', '/api/enter', '/udp']) {
    const badHost = await rawHttp(port, path, { headers: { Host: 'evil.example' } });
    assert.equal(badHost.status, 403, `${modeLabel} bad Host ${path}`);
    assertLockedHeaders(badHost.headers, `${modeLabel} bad Host ${path}`, extraSecrets);
    assert.deepEqual(JSON.parse(badHost.body.toString('utf8')), { error: 'origin' });
  }
}

async function runUpgradeMatrix(port, origin, loginPort, extraSecrets, modeLabel) {
  for (const path of buildUpgradePaths(loginPort)) {
    const res = await probeWsUpgrade(port, path, { origin });
    assert.equal(res.upgraded, false, `${modeLabel} WS ${path} must not upgrade`);
    if (path === '/api/target') {
      assert.equal(res.status, 200, `${modeLabel} WS /api/target falls back to offline HTTP 200`);
      assertLockedHeaders(res.headers, `${modeLabel} WS /api/target`, extraSecrets);
      assertNoLeaks(res.body, extraSecrets, `${modeLabel} WS /api/target body`);
      assert.deepEqual(JSON.parse(res.body), { host: '', port: '', previewOnly: true, survey: false });
    } else if (path === '/') {
      assert.equal(res.status, 200, `${modeLabel} WS / falls back to HTTP 200`);
      assertLockedHeaders(res.headers, `${modeLabel} WS /`, extraSecrets);
      assertNoLeaks(res.body, extraSecrets, `${modeLabel} WS / body`);
    } else {
      assertMissing404(res, `${modeLabel} WS ${path}`, extraSecrets);
    }
  }
  for (const path of ['/udp', '/api/enter', '/native/']) {
    for (const probeOrigin of ['http://evil.example', undefined]) {
      const res = await probeWsUpgrade(port, path, { origin: probeOrigin });
      assert.equal(res.upgraded, false, `${modeLabel} WS (${probeOrigin ?? 'no-origin'}) ${path} must not upgrade`);
      assertMissing404(res, `${modeLabel} WS (${probeOrigin ?? 'no-origin'}) ${path}`, extraSecrets);
    }
  }
}

test('OWN_NATIVE_ROUTES covers every shipped asset in public/native/', () => {
  const shipped = readdirSync(PUBLIC_NATIVE_DIR).filter(name => name !== 'index.html');
  const expectedRoutes = shipped
    .map(name => (name.startsWith('native') ? name : `native-${name}`))
    .sort();
  assert.deepEqual([...OWN_NATIVE_ROUTES].sort(), expectedRoutes);
});

test('gateway({ previewOnly: true }) locks down every /native/* route, connection endpoint, method, and /udp upgrade with zero leaks', async t => {
  const f = makeFixture(t);
  const loginUdp = await bindUdpSentinel(t);
  const gameUdp = await bindUdpSentinel(t);
  const { game, counts } = makeSpyGame(f.game);
  const extraSecrets = [f.root, f.app, f.game, String(loginUdp.port), String(gameUdp.port)];

  const { server, port, origin } = await startGateway(t, {
    defaults: { host: '127.0.0.1', port: loginUdp.port, gamePort: gameUdp.port },
    game,
    options: { previewOnly: true, native: { appDir: f.app } },
  });

  assert.equal(server.listenerCount('upgrade'), 0, 'previewOnly must not attach any upgrade listener');

  const targetRes = await rawHttp(port, '/api/target');
  assert.equal(targetRes.status, 200);
  assertLockedHeaders(targetRes.headers, 'gateway GET /api/target', extraSecrets);
  assert.deepEqual(JSON.parse(targetRes.body.toString('utf8')), {
    host: '',
    port: '',
    previewOnly: true,
    survey: false,
  });
  assertNoLeaks(targetRes.body.toString('utf8'), extraSecrets, 'gateway GET /api/target body');

  await runNativeMatrix(port, extraSecrets, 'gateway');
  await runMethodAndConnectionMatrix(port, origin, loginUdp.port, extraSecrets, 'gateway');
  await runUpgradeMatrix(port, origin, loginUdp.port, extraSecrets, 'gateway');

  assert.deepEqual(counts, {
    status: 0,
    requireAssets: 0,
    resource: 0,
    choose: 0,
    selectEdition: 0,
    recheck: 0,
  }, 'previewOnly matrix must never invoke game provider methods');
  assert.equal(loginUdp.received.length, 0, 'no datagrams may reach login UDP port');
  assert.equal(gameUdp.received.length, 0, 'no datagrams may reach game UDP port');
});

test('gateway({ previewOnly: true }) skips createNativeApp even with broken native options', async t => {
  const f = makeFixture(t);
  const loginUdp = await bindUdpSentinel(t);
  const missingDir = join(f.root, 'nonexistent-native-app');
  const { game, counts } = makeSpyGame(f.game);
  const extraSecrets = [f.root, missingDir, SENTINELS.present, SENTINELS.pinsErr, String(loginUdp.port)];
  let coverageTouched = false;

  const { server, port, origin } = await startGateway(t, {
    defaults: { host: '127.0.0.1', port: loginUdp.port },
    game,
    options: {
      previewOnly: true,
      native: {
        appDir: missingDir,
        present: SENTINELS.present,
        pins: SENTINELS.pinsErr,
        coverage: {
          start() { coverageTouched = true; throw new Error('coverage.start must not run'); },
          read() { coverageTouched = true; throw new Error('coverage.read must not run'); },
        },
      },
    },
  });

  assert.equal(server.listenerCount('upgrade'), 0);
  for (const path of ['/native/', '/native/config.json', '/native/archive/manifest', '/api/enter']) {
    assertMissing404(await rawHttp(port, path), `broken-native GET ${path}`, extraSecrets);
  }
  const up = await probeWsUpgrade(port, '/udp', { origin });
  assert.equal(up.upgraded, false);
  assertMissing404(up, 'broken-native WS /udp', extraSecrets);
  assert.equal(coverageTouched, false);
  assert.equal(counts.status, 0);
  assert.equal(counts.requireAssets, 0);
  assert.equal(loginUdp.received.length, 0);
});

test('previewOnly: false control still exposes /udp upgrade listener (proves probe detects upgrades)', async t => {
  const f = makeFixture(t);
  const { game } = makeSpyGame(f.game);
  const { server, port, origin } = await startGateway(t, {
    defaults: { host: '127.0.0.1', port: 41002 },
    game,
    options: { previewOnly: false, native: { appDir: f.app } },
  });
  assert.ok(server.listenerCount('upgrade') >= 1, 'non-preview gateway attaches /udp upgrade handler');
  const up = await probeWsUpgrade(port, '/udp', { origin });
  assert.equal(up.upgraded, true);
  assert.equal(up.status, 101);
});

test('CLI --preview-only enforces the full lockdown matrix even with SWG_DEPLOYMENT, --native-app, and SWG_NATIVE_APP', async t => {
  const f = makeFixture(t);
  const loginUdp = await bindUdpSentinel(t);
  const gameUdp = await bindUdpSentinel(t);
  writeDeploymentFixture(f.deploy, loginUdp.port, gameUdp.port);
  const extraSecrets = [
    f.root,
    f.app,
    f.game,
    f.deploy,
    String(loginUdp.port),
    String(gameUdp.port),
    SENTINELS.present,
    SENTINELS.deployMarker,
  ];

  const cli = await startCliPreview(t, f, {
    args: ['--native-app', f.app],
    envOverrides: {
      SWG_NATIVE_APP: f.app,
      SWG_NATIVE_PRESENT: SENTINELS.present,
      SWG_DEPLOYMENT: f.deploy,
    },
  });

  const banner = cli.getStdout();
  assert.match(banner, /Offline preview only\. Login and server connections are disabled\./);
  assert.doesNotMatch(banner, /Native client|LoginServer|ConnectionServer/);
  assertNoLeaks(banner, extraSecrets, 'CLI stdout');
  assert.equal(cli.getStderr(), '', 'CLI stderr must be empty');

  const targetRes = await rawHttp(cli.port, '/api/target');
  assert.equal(targetRes.status, 200);
  assertLockedHeaders(targetRes.headers, 'CLI GET /api/target', extraSecrets);
  assert.deepEqual(JSON.parse(targetRes.body.toString('utf8')), {
    host: '',
    port: '',
    previewOnly: true,
    survey: false,
  });

  await runNativeMatrix(cli.port, extraSecrets, 'CLI');
  await runMethodAndConnectionMatrix(cli.port, cli.origin, loginUdp.port, extraSecrets, 'CLI');
  await runUpgradeMatrix(cli.port, cli.origin, loginUdp.port, extraSecrets, 'CLI');

  assert.equal(cli.getStderr(), '', 'CLI stderr must remain empty after full matrix');
  assertNoLeaks(cli.getStdout(), extraSecrets, 'CLI stdout after matrix');
  assert.equal(loginUdp.received.length, 0, 'CLI matrix must send zero datagrams to deployment login port');
  assert.equal(gameUdp.received.length, 0, 'CLI matrix must send zero datagrams to deployment game port');
});

test('CLI --preview-only with env-only SWG_NATIVE_APP pointing at a missing directory still starts locked down', async t => {
  const f = makeFixture(t);
  const missingDir = join(f.root, 'env-missing-native-app');
  const extraSecrets = [f.root, missingDir, SENTINELS.present];

  const cli = await startCliPreview(t, f, {
    envOverrides: {
      SWG_NATIVE_APP: missingDir,
      SWG_NATIVE_PRESENT: SENTINELS.present,
    },
  });

  assert.match(cli.getStdout(), /Offline preview only\. Login and server connections are disabled\./);
  assert.doesNotMatch(cli.getStdout(), /Native client/);
  assertNoLeaks(cli.getStdout(), extraSecrets, 'CLI env-only stdout');
  assert.equal(cli.getStderr(), '');

  for (const path of ['/native/', '/native/config.json', '/native/archive/manifest', '/api/enter']) {
    assertMissing404(await rawHttp(cli.port, path), `CLI env-only GET ${path}`, extraSecrets);
  }
  const up = await probeWsUpgrade(cli.port, '/udp', { origin: cli.origin });
  assert.equal(up.upgraded, false);
  assertMissing404(up, 'CLI env-only WS /udp', extraSecrets);
});
