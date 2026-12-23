import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import * as gameFiles from '../lib/game-files.js';
import { GameFiles, installationFolder, listFolders } from '../lib/game-files.js';
import { gateway } from '../server.js';

const cat = (...parts) => Buffer.concat(parts.map(p => typeof p === 'string' ? Buffer.from(p) : p));
const word = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };

// Tiny synthetic installation: its settings file, a real index and one compressed texture.
async function install(dir, pixel = 33) {
  await mkdir(dir);
  const dds = Buffer.alloc(136, pixel), payload = deflateSync(dds), archive = 'demo.tre\0';
  await writeFile(join(dir, 'sku0_client.toc'), cat(' COT1000', word(0), word(1), Buffer.alloc(16), word(archive.length), archive,
    word(2), word(0), word(0), word(0), word(dds.length), word(payload.length), 'texture/demo.dds\0'));
  await writeFile(join(dir, 'demo.tre'), payload);
  await writeFile(join(dir, 'client.cfg'), '[SharedFile]\nsearchTOC_00_0=sku0_client.toc\n');
  return dir;
}

async function fixture(t, pick) {
  const dir = await mkdtemp(join(tmpdir(), 'swg-files-'));
  const file = join(dir, 'game-folders.json');
  const game = new GameFiles({ file, client: '', pick });
  t.after(async () => {
    game.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, file, game };
}

test('setup verifies the selected archives, persists the folder, and switches to another one without restarting', async t => {
  let next;
  const { dir, file, game } = await fixture(t, () => next);
  await writeFile(file, '\uFEFF' + JSON.stringify({ client: join(dir, 'gone') }));
  assert.equal((await game.status()).ready, false);
  next = await install(join(dir, 'SWG A'));
  assert.deepEqual(await game.choose(), { ready: true, folder: next, archives: 2, edition: 'historical' });
  assert.deepEqual(JSON.parse(await readFile(file)), { client: next });
  next = await install(join(dir, 'SWG B'), 91);
  const second = await game.choose();
  assert.equal(second.ready, true);
  assert.equal(second.folder, next);
  assert.equal((await game.reload()).folder, next);
});

test('retry verifies a repaired selection and saves it only after it passes', async t => {
  const { dir, file, game } = await fixture(t);
  const candidate = join(dir, 'detached');
  assert.equal((await game.choose(undefined, candidate)).issue, 'folder');
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  await install(candidate);
  assert.equal((await game.recheck()).ready, true);
  assert.equal(JSON.parse(await readFile(file)).client, candidate);
});

test('cancel, invalid replacement, and a missing drive never erase a good selection', async t => {
  let next;
  const { dir, file, game } = await fixture(t, () => next);
  const working = next = await install(join(dir, 'working'));
  assert.equal((await game.choose()).ready, true);
  next = '';
  assert.equal((await game.choose()).folder, working);
  next = join(dir, 'incomplete');
  await mkdir(next);
  await writeFile(join(next, 'sku0_client.toc'), ' COT1000');
  await writeFile(join(next, 'client.cfg'), '[SharedFile]\nsearchTree_00_1=gone.tre\n');
  const invalid = await game.choose();
  assert.equal(invalid.issue, 'startup');
  assert.equal(invalid.detail, 'gone.tre');
  assert.equal(invalid.folder, working);
  assert.equal((await game.status()).ready, true);
  assert.equal(JSON.parse(await readFile(file)).client, working);
  await rename(working, join(dir, 'disconnected'));
  assert.equal((await game.status(true)).ready, false);
  await rename(join(dir, 'disconnected'), working);
  assert.equal((await game.reload()).ready, true);
});

test('a folder whose settings file or index is gone is not ready until it is back', async t => {
  const { dir, file, game } = await fixture(t);
  const client = await install(join(dir, 'broken'));
  await writeFile(file, JSON.stringify({ client }));
  for (const name of ['client.cfg', 'sku0_client.toc']) {
    assert.equal((await game.reload()).ready, true);
    await rename(join(client, name), join(dir, name));
    const state = await game.status(true);
    assert.equal(state.ready, false);
    assert.equal(state.issue, 'startup');
    assert.equal(state.detail, name);
    await rename(join(dir, name), join(client, name));
  }
  assert.equal((await game.reload()).ready, true);
});

test('a game folder in a Windows share is accepted', () => {
  const share = '\\\\Game-PC\\Games\\SWG';
  for (const value of [share, '"' + share + '"', share + '\\', '//Game-PC/Games/SWG', share + '\\sku0_client.toc'])
    assert.equal(installationFolder(value, 'win32'), share, value);
  for (const value of ['\\\\?\\C:\\SWG', '\\\\.\\pipe\\SWG', '\\\\Game-PC', '\\\\Game-PC\\', share + '\\..\\x', '\\\\\\Game-PC\\Games'])
    assert.equal(installationFolder(value, 'win32'), undefined, value);
  assert.equal(installationFolder('X:\\SWG', 'win32'), 'X:\\SWG');
  assert.equal(gameFiles.allowedRoot(share, 'win32'), true);
  assert.equal(gameFiles.allowedRoot('\\\\?\\C:\\SWG', 'win32'), false);
  assert.equal(gameFiles.allowedRoot('X:\\SWG', 'win32'), true);
  assert.equal(gameFiles.allowedRoot('//server/share', 'linux'), false);
});

test('paste accepts Explorer paths and rejects relative, device and stream names', () => {
  const client = 'X:\\Test Games\\Install 2';
  assert.equal(installationFolder('  "' + client + '"  '), client);
  assert.equal(installationFolder('X:/Test Games/Install 2/'), client);
  assert.equal(installationFolder('"' + client + '\\SKU0_client.toc"'), client);
  for (const value of [null, {}, [], '', 'SWG', 'X:SWG', '/tmp', '\\\\server', '//server/',
    '\\\\?\\C:\\SWG', '\\\\.\\pipe\\SWG', 'C:\\..\\SWG', 'C:/nul.txt', 'D:/client:meta',
    'C:/Dir\0', 'C:/Dir\n', 'C:/Bad*', 'C:/Bad.', 'C:/' + 'x'.repeat(1024)]) {
    assert.equal(installationFolder(value), undefined, String(value));
  }
});

test('the local API rejects extra path fields and serializes native folder picks', async t => {
  const selected = Promise.withResolvers(), opened = Promise.withResolvers();
  const { dir, game } = await fixture(t, () => { opened.resolve(); return selected.promise; });
  const client = await install(join(dir, 'verified'));
  const server = gateway({ host: '127.0.0.1', port: 49153 }, game);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (endpoint, data, origin = base) => fetch(base + '/api/' + endpoint, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(data),
  });
  const choose = { action: 'choose' };
  assert.equal((await post('game-files', choose, 'https://example.invalid')).status, 403);
  assert.equal((await post('game-files', { ...choose, path: client })).status, 400);
  assert.equal((await (await post('game-files', { action: 'status' })).json()).ready, false);
  const pending = post('game-files', choose);
  await opened.promise;
  assert.equal((await post('game-files', choose)).status, 409);
  selected.resolve(client);
  assert.equal((await (await pending).json()).ready, true);
  assert.equal((await (await post('game-files', { action: 'recheck' })).json()).folder, client);
});

test('local navigation only returns subfolders, flags the game index and handles a disconnected directory', async t => {
  const { dir } = await fixture(t);
  await mkdir(join(dir, 'Install 10'));
  await mkdir(join(dir, 'Install 2'));
  await writeFile(join(dir, 'private.txt'), 'not shown');
  const result = await listFolders(dir);
  assert.deepEqual(result.folders, ['Install 2', 'Install 10']);
  assert.equal(result.index, false);
  assert.equal((await listFolders(join(dir, 'missing'))).issue, 'folder');
  const installation = await install(join(dir, 'game'));
  assert.equal((await listFolders(installation)).index, true);
});

test('cancelling a legacy picker releases setup and the in-app picker runs without Windows dialogs', { timeout: 15000 }, async t => {
  const opened = Promise.withResolvers(), stopped = Promise.withResolvers();
  let calls = 0;
  const { dir, file, game } = await fixture(t, signal => {
    calls++;
    if (calls !== 1) return client;
    opened.resolve();
    return new Promise(resolve => signal.addEventListener('abort', () => {
      resolve('');
      stopped.resolve();
    }, { once: true }));
  });
  const client = await install(join(dir, 'SWG Files'));
  const server = gateway({ host: '127.0.0.1', port: 49153 }, game);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (data, signal, origin = base) => fetch(base + '/api/game-files', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(data), signal,
  });
  const browse = { action: 'choose' };
  const use = { action: 'use', folder: 'D:\\Games\\SWG' };
  assert.equal((await post(use, undefined, 'https://example.invalid')).status, 403);
  for (const data of [{ ...browse, folder: use.folder }, { ...use, path: 'extra' }, { action: 'use' },
    { ...use, folder: '../bad' }, { ...use, folder: '\\\\server' }]) {
    assert.equal((await post(data)).status, 400);
  }
  const controller = new AbortController();
  const pending = post(browse, controller.signal);
  await opened.promise;
  assert.equal((await post({ action: 'recheck' })).status, 409);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await stopped.promise;
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  if (process.platform === 'win32') {
    const listing = { action: 'browse', folder: dir };
    assert.equal((await post(listing, undefined, 'https://example.invalid')).status, 403);
    assert.equal((await post({ ...listing, folder: '//server' })).status, 400);
    assert.equal((await post({ ...listing, path: dir })).status, 400);
    const drives = await (await post({ ...listing, folder: '' })).json();
    assert.ok(drives.folders.includes(client.slice(0, 3)));
    assert.deepEqual((await (await post(listing)).json()).folders, ['SWG Files']);
    const view = await (await post({ ...listing, folder: client })).json();
    assert.deepEqual(view, { folder: client, parent: dir, index: true, folders: [] });
    await assert.rejects(readFile(file), { code: 'ENOENT' });
    const folder = '"' + join(client, 'sku0_client.toc') + '"';
    const result = await (await post({ action: 'use', folder })).json();
    assert.equal(result.ready, true);
    assert.equal(result.folder, client);
    await mkdir(join(dir, 'empty', 'deeper'), { recursive: true });
    const bad = await (await post({ action: 'use', folder: join(dir, 'empty', 'deeper') })).json();
    assert.equal(bad.issue, 'startup');
    assert.equal(bad.folder, client);
    assert.equal(JSON.parse(await readFile(file)).client, client);
    assert.equal(calls, 1);
  }
});

// Runs one block as if the gateway were on another system. Only this package's own
// process.platform checks see it; Node's fs keeps the real platform.
async function onPlatform(platform, run) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: platform });
  try { return await run(); }
  finally { Object.defineProperty(process, 'platform', real); }
}

async function folderApi(t, game) {
  const server = gateway({ host: '127.0.0.1', port: 49153 }, game);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  return (data, origin = base) => fetch(base + '/api/game-files', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(data),
  });
}

test('POSIX paste accepts absolute paths and rejects relative, traversal, network and control forms', () => {
  const posix = value => installationFolder(value, 'linux');
  for (const [value, expected] of [
    ['/games/SWG', '/games/SWG'], ['  "/games/My SWG/"  ', '/games/My SWG'], ["'/games/My SWG'", '/games/My SWG'],
    ['/games//SWG///', '/games/SWG'], ['/games/SWG/SKU0_client.toc', '/games/SWG'], ['/', '/'],
    ['/games/SWG: old?', '/games/SWG: old?'],
  ]) {
    assert.equal(posix(value), expected, value);
    assert.equal(installationFolder(value, 'darwin'), expected, value);
    assert.equal(installationFolder(value, 'win32'), undefined, value);
    assert.equal(installationFolder(value), undefined, value);
  }
  for (const value of [undefined, null, {}, [], 7, '', ' ', 'SWG', './SWG', '~/SWG', '../SWG', '/games/../etc', '/games/..',
    '/games/./SWG', '"/games/../etc"', '//server/share', '///server/share', '\\\\server\\share', 'smb://server/share',
    'file:///games/SWG', 'C:\\SWG', 'C:/SWG', '/games\\..\\etc', '/games/SWG\0', '/games/SWG\n', '/games/\x7f',
    '/' + 'x'.repeat(1024)]) {
    assert.equal(posix(value), undefined, String(value));
  }
});

test('the folder API takes the path form of its own platform and only Windows lists drives', async t => {
  const chosen = [];
  const post = await folderApi(t, {
    close() {},
    choose: async (_signal, folder) => { chosen.push(folder); return { ready: false, issue: 'folder' }; },
  });
  const windows = 'C:/Games/SWG', posix = '/games/SWG';
  for (const [platform, good, saved, foreign] of [
    ['win32', windows, 'C:\\Games\\SWG', posix], ['darwin', posix, posix, windows], ['linux', posix, posix, windows],
  ]) await onPlatform(platform, async () => {
    chosen.length = 0;
    assert.equal((await post({ action: 'use', folder: good })).status, 200, platform);
    assert.deepEqual(chosen, [saved], platform);
    assert.equal((await post({ action: 'use', folder: good }, 'https://example.invalid')).status, 403);
    for (const action of ['use', 'browse']) {
      for (const data of [{ action, folder: foreign }, { action, folder: good + '/../x' }, { action, folder: '//server' },
        { action, folder: good + '\0' }, { action, folder: good, path: 'extra' }, { action }]) {
        const res = await post(data);
        assert.equal(res.status, 400, platform + ' ' + JSON.stringify(data));
        assert.deepEqual(await res.json(), { error: 'invalid' });
      }
    }
    assert.equal((await post({ action: 'use', folder: '' })).status, 400);
    // Windows answers with its drives (or, off Windows, an honest failure to list them).
    assert.equal((await post({ action: 'browse', folder: '' })).status, platform === 'win32' ? 200 : 400, platform);
    assert.deepEqual(chosen, [saved], platform);
  });
});

test('a pasted path is browsed, verified and saved on Mac and Linux',
  { skip: process.platform === 'win32' && 'needs POSIX paths on disk' }, async t => {
    const { dir, file, game } = await fixture(t, () => assert.fail('no native picker'));
    const client = await install(join(dir, 'SWG Files'));
    await symlink(client, join(dir, 'link'));
    const post = await folderApi(t, game);
    const send = async data => (await post(data)).json();
    assert.deepEqual((await send({ action: 'browse', folder: dir })).folders, ['link', 'SWG Files']);
    assert.equal((await send({ action: 'browse', folder: join(dir, 'link') })).folder, client);
    assert.deepEqual(await send({ action: 'browse', folder: client }), { folder: client, parent: dir, folders: [], index: true });
    for (const name of ['missing', 'game-folders.json', 'SWG Files/demo.tre']) {
      assert.deepEqual(await send({ action: 'browse', folder: join(dir, name) }),
        { issue: 'folder' }, name);
      const res = await send({ action: 'use', folder: join(dir, name) });
      assert.equal(res.ready, false, name);
      assert.equal(res.issue, 'folder', name);
    }
    await assert.rejects(readFile(file), { code: 'ENOENT' });
    const result = await send({ action: 'use', folder: '"' + join(client, 'sku0_client.toc') + '"' });
    assert.equal(result.ready, true);
    assert.equal(result.folder, client);
    assert.equal(JSON.parse(await readFile(file)).client, client);
    await mkdir(join(dir, 'empty', 'deeper'), { recursive: true });
    const bad = await send({ action: 'use', folder: join(dir, 'empty', 'deeper') });
    assert.equal(bad.issue, 'startup');
    assert.equal(bad.folder, client);
    assert.equal(JSON.parse(await readFile(file)).client, client);
  });
