import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { registerHooks } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';

import { openLibrary, selection, verifyArchive } from '../lib/hd-library.js';
import { MAX_RANGE, parseRange } from '../lib/native-app.js';
import { gateway } from '../server.js';
import { install } from '../tools/hd-library.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');

const u32 = (...values) => {
  const buf = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => buf.writeUInt32LE(v >>> 0, 4 * i));
  return buf;
};

function makeTre(name, payload = Buffer.from('local pixels')) {
  const body = deflateSync(payload);
  const filename = Buffer.from(name + '\0');
  const table = u32(0, payload.length, 36, 2, body.length, 0);
  return Buffer.concat([
    Buffer.from('EERT5000'),
    u32(1, 36 + body.length, 0, table.length, 0, filename.length, filename.length),
    body,
    table,
    filename,
  ]);
}

function makeBc3Orm() {
  const buf = Buffer.alloc(128 + 3 * 16);
  buf.write('DDS ');
  buf.write('DXT5', 84);
  for (const [at, val] of [[4, 124], [12, 2], [16, 4], [28, 3], [76, 32], [80, 4]]) {
    buf.writeUInt32LE(val, at);
  }
  return buf;
}

const TEX = 'texture/panel.dds';
const ORM = 'texture/pbr/orm/panel_orm.dds';
const rowFor = (name, data) => ({ name, bytes: data.length, files: 1, sha256: sha(data) });

async function makeHdLab(t, body = makeTre(TEX), maps = makeTre(ORM, makeBc3Orm())) {
  const root = await realpathSync.native(mkdtempSync(join(tmpdir(), 'f5-548-hd-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'selected.json');
  const starter = rowFor('akilleez_hd_web_starter.tre', body);
  const material = rowFor('akilleez_hd_pbr_orm_01.tre', maps);
  const catalog = {
    tag: 'test',
    starterTag: 'try',
    starter: [starter],
    core: [starter],
    materials: [material],
    aliases: { models: { 'shader/a.sht': { path: 'shader/b.sht', sha256: 'a'.repeat(64) } } },
  };
  const path = join(root, starter.name);
  const events = [];
  const run = (options = {}) => install({
    root,
    file,
    catalog,
    tier: 'starter',
    log: msg => events.push(msg),
    ...options,
  });
  return { root, file, starter, material, catalog, path, body, maps, events, run };
}

function makeArchiveFixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'f5-548-arch-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, 'app');
  const game = join(root, 'game');
  mkdirSync(app);
  mkdirSync(game);

  writeFileSync(join(app, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
  writeFileSync(join(app, 'SwgClient.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));

  const toc = Buffer.alloc(4096);
  for (let i = 0; i < toc.length; i++) toc[i] = (i * 37 + 11) & 0xff;
  const tre = Buffer.alloc(MAX_RANGE + 1024);
  for (let i = 0; i < tre.length; i++) tre[i] = (i * 19 + 7) & 0xff;
  tre.writeUInt32LE(512, 12);
  tre.writeUInt32LE(64, 20);
  tre.writeUInt32LE(64, 28);

  writeFileSync(join(game, 'sku0_client.toc'), toc);
  writeFileSync(join(game, 'data_548_00.tre'), tre);
  writeFileSync(join(game, 'client.cfg'), '[SharedFile]\nsearchTOC_00_0=sku0_client.toc\n');
  writeFileSync(join(app, 'indices.json'), JSON.stringify([
    { name: 'sku0_client.toc', role: 'stock', priority: 0, bytes: toc.length, head: toc.length, sha256: sha(toc) },
    {
      name: 'data_548_00.tre',
      role: 'stock',
      priority: null,
      bytes: tre.length,
      head: 36,
      sha256: sha(tre.subarray(0, 36)),
      indexHash: sha(tre.subarray(512, 640)),
    },
  ]));
  return { root, app, game, toc, tre };
}

async function startGateway(t, { appDir, folder, edition = 'historical', ready = true, createApp = null }) {
  const state = { ready, folder, edition };
  const game = { status: async () => state };
  const server = gateway({ host: '127.0.0.1', port: 41002 }, game, { native: { appDir } });
  if (createApp) {
    // Route directly when testing hooked module imports.
    const route = createApp({ appDir, game });
    server.removeAllListeners('request');
    server.on('request', async (req, res) => {
      if (!await route(req, res)) {
        res.writeHead(404);
        res.end();
      }
    });
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = server.address().port;
  return { state, port };
}

function rawGet(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: 'GET', headers: { Host: `127.0.0.1:${port}`, ...headers } },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function rawSocketGet(port, path, headerLines) {
  return new Promise((resolve, reject) => {
    const sock = connect(port, '127.0.0.1', () => {
      sock.write(Buffer.from([
        `GET ${path} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        ...headerLines,
        'Connection: close',
        '',
        '',
      ].join('\r\n'), 'utf8'));
    });
    const chunks = [];
    sock.on('data', c => chunks.push(c));
    sock.on('end', () => {
      const text = Buffer.concat(chunks).toString('latin1');
      const status = Number(/^HTTP\/1\.1 (\d{3}) /.exec(text)?.[1]);
      resolve({ status, raw: text });
    });
    sock.on('error', reject);
  });
}

test('F5-548 hd-library: selection rejects non-plain aliases and hasCompanion re-verifies archive identity after caching', async t => {
  const lab = await makeHdLab(t);
  for (const badAliases of ['abc', ['shader/x.sht'], 42, { models: 'abc' }, { models: ['shader/x.sht'] }, { models: 123 }]) {
    assert.throws(() => selection('full', { ...lab.catalog, aliases: badAliases }));
  }

  await writeFile(lab.path, lab.body);
  await writeFile(join(lab.root, lab.material.name), lab.maps);
  await lab.run({ tier: 'full' });

  const lib = openLibrary(lab.file, lab.catalog);
  assert.equal(lib.hasCompanion(ORM), true);

  // Tamper with the material archive AFTER hasCompanion cached true.
  const matPath = join(lab.root, lab.material.name);
  appendFileSync(matPath, 'X');
  assert.throws(() => lib.hasCompanion(ORM), /HD library changed or incomplete/);

  // Replacing with a symlink must also throw.
  const copy = join(lab.root, 'copy.tre');
  writeFileSync(copy, lab.maps);
  unlinkSync(matPath);
  try {
    symlinkSync(copy, matPath);
  } catch (e) {
    if (e.code === 'EPERM') return t.skip('Symlinks unavailable');
    throw e;
  }
  assert.throws(() => lib.hasCompanion(ORM), /HD library changed or incomplete/);
});

test('F5-548 hd-library: openLibrary reads receipt with a bounded read loop instead of unbounded readFileSync', async t => {
  const lab = await makeHdLab(t);
  await writeFile(lab.path, lab.body);
  await lab.run({ tier: 'starter' });

  const hookId = 'f5-548-hd-bound';
  const mockFsUrl = 'data:text/javascript,' + encodeURIComponent(`
    import * as real from 'node:fs';
    export const { constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } = real;
    export function readFileSync(...args) {
      globalThis.__f5548ReadFileSyncCalls = (globalThis.__f5548ReadFileSyncCalls ?? 0) + 1;
      return real.readFileSync(...args);
    }
  `);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'node:fs' && context.parentURL?.includes(hookId)) {
        return { shortCircuit: true, url: mockFsUrl };
      }
      return next(specifier, context);
    },
  });
  globalThis.__f5548ReadFileSyncCalls = 0;
  t.after(() => {
    delete globalThis.__f5548ReadFileSyncCalls;
    hooks.deregister();
  });

  const { openLibrary: hookedOpen } = await import(`../lib/hd-library.js?${hookId}=1`);
  const lib = hookedOpen(lab.file, lab.catalog);
  assert.equal(lib.status.library, 'starter');
  assert.equal(globalThis.__f5548ReadFileSyncCalls, 0, 'openLibrary must not use unbounded readFileSync(fd)');
});

test('F5-548 hd-library tool: readRegularFile rejects mid-read modification of settings receipt', async t => {
  const lab = await makeHdLab(t);
  await writeFile(lab.path, lab.body);
  await lab.run({ tier: 'starter' });
  const original = await readFile(lab.file);

  const hookId = 'f5-548-settings-toctou';
  const mockFsUrl = 'data:text/javascript,' + encodeURIComponent(`
    import * as real from 'node:fs/promises';
    export const { lstat, realpath, rename, unlink, writeFile } = real;
    export async function open(path, flags, mode) {
      const fh = await real.open(path, flags, mode);
      const hook = globalThis.__f5548SettingsHook;
      if (!hook || !String(path).endsWith(hook.suffix)) return fh;
      return {
        stat: (...args) => fh.stat(...args),
        async read(...args) {
          const out = await fh.read(...args);
          if (!hook.fired) {
            hook.fired = true;
            await real.writeFile(path, hook.replacement);
          }
          return out;
        },
        write: (...args) => fh.write(...args),
        truncate: (...args) => fh.truncate(...args),
        sync: (...args) => fh.sync(...args),
        close: () => fh.close(),
      };
    }
  `);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'node:fs/promises' && context.parentURL?.includes(hookId)) {
        return { shortCircuit: true, url: mockFsUrl };
      }
      return next(specifier, context);
    },
  });
  globalThis.__f5548SettingsHook = {
    suffix: 'selected.json',
    fired: false,
    replacement: Buffer.concat([original, Buffer.from('\n')]),
  };
  t.after(() => {
    delete globalThis.__f5548SettingsHook;
    hooks.deregister();
  });

  const { install: hookedInstall } = await import(`../tools/hd-library.mjs?${hookId}=1`);
  await assert.rejects(
    () => hookedInstall({
      root: lab.root, file: lab.file, catalog: lab.catalog, tier: 'starter',
      log: () => {},
    }),
    /Unexpected file at HD settings path/,
  );
  assert.equal(globalThis.__f5548SettingsHook.fired, true);
});

test('F5-548 hd-library tool: keeps the active receipt intact on a duplicate virtual path', async t => {
  const dup = makeTre(TEX);
  const lab = await makeHdLab(t, dup, dup);
  await writeFile(lab.path, lab.body);
  await lab.run({ tier: 'starter' });
  const prevReceipt = await readFile(lab.file);

  // Full upgrade with same archive contents (duplicate virtual member path across starter/core & materials).
  await writeFile(join(lab.root, lab.material.name), lab.maps);
  await assert.rejects(() => lab.run({ tier: 'full' }), /Could not verify/);
  assert.deepEqual(await readFile(lab.file), prevReceipt);
  assert.equal(openLibrary(lab.file, lab.catalog).read(TEX).bytes.toString(), 'local pixels');
});

test('F5-548 native-app: /native/archive/<id> duplicate headers, Unicode digits, If-Range/If-None-Match, and status ordering', async t => {
  const f = makeArchiveFixture(t);
  const { state, port } = await startGateway(t, { appDir: f.app, folder: f.game, edition: 'historical' });
  const manifestRes = await rawGet(port, '/native/archive/manifest', { 'X-SWG-Archive': 'range-v1' });
  const manifest = JSON.parse(manifestRes.body.toString('utf8'));
  const treId = manifest.files.find(x => x.name === 'data_548_00.tre').id;
  const size = f.tre.length;

  // Raw duplicate Range headers (Node joins with ", ") and duplicate X-SWG-Archive must fail closed.
  const dupRange = await rawSocketGet(port, `/native/archive/${treId}`, [
    'X-SWG-Archive: range-v1',
    'Range: bytes=0-1',
    'Range: bytes=2-3',
  ]);
  assert.equal(dupRange.status, 400);

  const dupEmptyRange = await rawSocketGet(port, `/native/archive/${treId}`, [
    'X-SWG-Archive: range-v1',
    'Range: bytes=0-1',
    'Range: ',
  ]);
  assert.equal(dupEmptyRange.status, 400);

  const dupGate = await rawSocketGet(port, `/native/archive/${treId}`, [
    'X-SWG-Archive: range-v1',
    'X-SWG-Archive: range-v1',
    'Range: bytes=0-0',
  ]);
  assert.equal(dupGate.status, 400);

  // Non-ASCII digits (Arabic-Indic, Fullwidth, Devanagari) over raw socket (UTF-8 bytes) and parseRange -> 416 / null.
  for (const [label, range] of [
    ['multi', 'bytes=0-0,1-1'],
    ['suffix', 'bytes=-500'],
    ['open-ended', 'bytes=0-'],
    ['b-eq-size', `bytes=0-${size}`],
    ['b-gt-size', `bytes=${size - 2}-${size + 10}`],
  ]) {
    const res = await rawGet(port, `/native/archive/${treId}`, { 'X-SWG-Archive': 'range-v1', Range: range });
    assert.equal(res.status, 416, `${label}: status`);
    assert.equal(res.headers['content-range'], `bytes */${size}`, `${label}: content-range`);
  }
  for (const [label, range] of [
    ['arabic-indic', 'bytes=\u0660-\u0661'],
    ['fullwidth', 'bytes=\uff10-\uff11'],
    ['devanagari', 'bytes=\u0966-\u0967'],
  ]) {
    const rawRes = await rawSocketGet(port, `/native/archive/${treId}`, [
      'X-SWG-Archive: range-v1',
      `Range: ${range}`,
    ]);
    assert.equal(rawRes.status, 416, `${label}: raw socket status`);
    assert.equal(parseRange(range, size), null, `${label}: parseRange`);
  }

  // Valid bytes=0-0 and canonicalized 10-digit leading zeros -> 206.
  for (const range of ['bytes=0-0', 'bytes=0000000000-0000000000']) {
    const res = await rawGet(port, `/native/archive/${treId}`, { 'X-SWG-Archive': 'range-v1', Range: range });
    assert.equal(res.status, 206, range);
    assert.equal(res.headers['content-range'], `bytes 0-0/${size}`);
    assert.deepEqual(res.body, f.tre.subarray(0, 1));
  }

  // If-Range / If-None-Match never expand a ranged archive read to 200 or short-circuit to 304.
  for (const cond of [
    { 'If-Range': '"deadbeef"' },
    { 'If-Range': 'Mon, 01 Jan 1990 00:00:00 GMT' },
    { 'If-None-Match': '*' },
    { 'If-None-Match': '"deadbeef"' },
  ]) {
    const res = await rawGet(port, `/native/archive/${treId}`, {
      'X-SWG-Archive': 'range-v1',
      Range: 'bytes=0-15',
      ...cond,
    });
    assert.equal(res.status, 206, JSON.stringify(cond));
    assert.equal(res.headers['etag'], undefined);
    assert.equal(res.body.length, 16);
  }

  // Status ordering: 403 (gate) beats 409 (unready) beats 404 (bad id) beats 416 (bad range).
  state.ready = false;
  assert.equal((await rawGet(port, '/native/archive/bad-id', { Range: 'bad' })).status, 403);
  assert.equal((await rawGet(port, '/native/archive/bad-id', { 'X-SWG-Archive': 'range-v1', Range: 'bad' })).status, 409);
  state.ready = true;
  assert.equal((await rawGet(port, '/native/archive/bad-id', { 'X-SWG-Archive': 'range-v1', Range: 'bad' })).status, 404);
  // R2-FILES-08: retired valid treId stays recognized after ready toggle, so bad Range returns 416.
  assert.equal((await rawGet(port, `/native/archive/${treId}`, { 'X-SWG-Archive': 'range-v1', Range: 'bad' })).status, 416);
  const manifest2 = JSON.parse((await rawGet(port, '/native/archive/manifest', { 'X-SWG-Archive': 'range-v1' })).body.toString('utf8'));
  const treId2 = manifest2.files.find(x => x.name === 'data_548_00.tre').id;
  assert.equal((await rawGet(port, `/native/archive/${treId2}`, { 'X-SWG-Archive': 'range-v1', Range: 'bad' })).status, 416);

  // parseRange must not trigger attacker toString() on non-string headers.
  let invoked = false;
  assert.equal(parseRange({ toString() { invoked = true; return 'bytes=0-1'; } }, 100), null);
  assert.equal(invoked, false);
});

test('F5-548 native-app: /native/archive/<id> returns 409 if selection switches during async readAt', async t => {
  const hookId = 'f5-548-sel-race';
  const mockFsUrl = 'data:text/javascript,' + encodeURIComponent(`
    import { lstat, open as realOpen, realpath } from 'node:fs/promises';
    export { lstat, realpath };
    export async function open(path, flags) {
      const fh = await realOpen(path, flags);
      const hook = globalThis.__f5548SelRace;
      if (!hook || !String(path).endsWith(hook.suffix)) return fh;
      return {
        stat: (...args) => fh.stat(...args),
        async read(...args) {
          const out = await fh.read(...args);
          if (!hook.fired) {
            hook.fired = true;
            hook.onRead();
          }
          return out;
        },
        close: () => fh.close(),
      };
    }
  `);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'node:fs/promises' && context.parentURL?.includes(hookId)) {
        return { shortCircuit: true, url: mockFsUrl };
      }
      return next(specifier, context);
    },
  });
  t.after(() => {
    delete globalThis.__f5548SelRace;
    hooks.deregister();
  });

  const { createNativeApp: createHookedApp } = await import(`../lib/native-app.js?${hookId}=1`);
  const f = makeArchiveFixture(t);
  const { state, port } = await startGateway(t, { appDir: f.app, folder: f.game, edition: 'historical', createApp: createHookedApp });
  const manifestRes = await rawGet(port, '/native/archive/manifest', { 'X-SWG-Archive': 'range-v1' });
  const treId = JSON.parse(manifestRes.body.toString('utf8')).files.find(x => x.name === 'data_548_00.tre').id;

  globalThis.__f5548SelRace = {
    suffix: 'data_548_00.tre',
    fired: false,
    onRead: () => { state.ready = false; },
  };
  const res = await rawGet(port, `/native/archive/${treId}`, { 'X-SWG-Archive': 'range-v1', Range: 'bytes=0-31' });
  assert.equal(globalThis.__f5548SelRace.fired, true);
  assert.equal(res.status, 409, 'must return 409 when selection becomes unready mid-read');
  assert.equal(res.headers['content-type'], 'application/octet-stream');
  assert.equal(res.body.length, 0);
});
