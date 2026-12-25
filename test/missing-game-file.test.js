// A game folder in which an archive is missing, without which the game stops: the start page names the file and does not
// let anyone sign in, and the game page names it too. A folder that the game can start from has nothing to remark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { deflateSync } from 'node:zlib';
import { gateway } from '../server.js';
import { GameFiles } from '../lib/game-files.js';
import { START_TABLE, folderNames, playerArchives, playerSettings } from '../lib/player-archives.js';

const source = readFileSync('public/client.js', 'utf8');
const start = source.indexOf('function fileIssue(');
const fileIssue = runInNewContext('const errors = {};' + source.slice(start, source.indexOf('\n}\n', start) + 3) + 'fileIssue');

const list = names => Buffer.from(names.map(n => n + '\0').join(''), 'latin1');
function tre(names = []) {
  const head = Buffer.alloc(36), text = list(names), table = Buffer.alloc(24 * names.length);
  head.write('EERT5000', 0, 'latin1');
  [names.length, 36, 0, table.length, 0, text.length, text.length].forEach((v, i) => head.writeUInt32LE(v, 8 + 4 * i));
  return Buffer.concat([head, table, text]);
}
// packed: the list of file names compressed, as the format allows.
function toc(archives, names = [], packed = false) {
  const head = Buffer.alloc(36), members = list(archives), text = list(names), table = Buffer.alloc(24 * names.length);
  const stored = packed ? deflateSync(text) : text;
  head.write(' COT1000', 0, 'latin1');
  head[9] = packed ? 2 : 0;
  [names.length, table.length, stored.length, text.length, archives.length, members.length].forEach((v, i) => head.writeUInt32LE(v, 12 + 4 * i));
  return Buffer.concat([head, members, table, stored]);
}
const cfg = (...lines) => '[SharedFile]\n' + lines.join('\n') + '\n';
// Two indexes, as the usual game has: only the first lists the table that the game starts with.
const whole = () => ({
  'client.cfg': cfg('searchTOC_00_0=sku0_client.toc', 'searchTOC_01_1=sku1_client.toc', 'searchTree_00_8=server.tre'),
  'sku0_client.toc': toc(['data_00.tre'], ['appearance/a.apt', START_TABLE]), 'data_00.tre': tre(['appearance/a.apt', START_TABLE]),
  'sku1_client.toc': toc(['data_01.tre'], ['appearance/b.apt']), 'data_01.tre': tre(['appearance/b.apt']),
  'server.tre': tre(['datatables/own.iff']),
});
function folder(t, files) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'swg-missing-file-'))), dir = join(root, 'game');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(dir);
  for (const [name, data] of Object.entries(files)) {
    if (name.includes('/')) mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), data);
  }
  return { root, dir };
}
function missing(t, files) {
  const { dir } = folder(t, files), names = folderNames(dir);
  return playerArchives(dir, names, playerSettings(dir, names).files).missing;
}
const without = (files, ...names) => Object.fromEntries(Object.entries(files).filter(([name]) => !names.includes(name)));

test('a whole folder has nothing missing: the usual indexes, or one archive for everything', t => {
  assert.deepEqual(missing(t, whole()), []);
  assert.deepEqual(missing(t, { 'client.cfg': cfg('searchTree_00_1=all.tre'), 'all.tre': tre([START_TABLE]) }), []);
});

test('the main index is named when it is not there, also with other upper and lower case', t => {
  assert.deepEqual(missing(t, without(whole(), 'sku0_client.toc')), ['sku0_client.toc']);
  assert.deepEqual(missing(t, { ...without(whole(), 'sku0_client.toc', 'client.cfg'), 'Client.CFG': cfg('searchTOC_00_0=SKU0_Client.TOC', 'searchTree_00_8=Server.TRE') }), ['sku0_client.toc']);
  assert.deepEqual(missing(t, { ...without(whole(), 'sku0_client.toc'), 'SKU0_Client.TOC': whole()['sku0_client.toc'] }), []);
});

test('a server with its own name for the index', t => {
  const files = { ...without(whole(), 'sku0_client.toc'), 'client.cfg': cfg('searchTOC_00_0=ourserver.toc', 'searchTOC_01_1=sku1_client.toc') };
  assert.deepEqual(missing(t, files), ['ourserver.toc']);
  assert.deepEqual(missing(t, { ...files, 'ourserver.toc': whole()['sku0_client.toc'] }), []);
});

test('an index that the game can do without is skipped, as the game does', t => {
  assert.deepEqual(missing(t, without(whole(), 'sku1_client.toc')), []);
  const files = without(whole(), 'sku0_client.toc'), names = ['datatables/own.iff', START_TABLE];
  assert.deepEqual(missing(t, { ...files, 'server.tre': tre(names) }), [], 'an archive has the table');
  assert.deepEqual(missing(t, { ...files, 'sku1_client.toc': toc(['data_01.tre'], names) }), [], 'another index has it');
  assert.deepEqual(missing(t, { ...files, 'sku1_client.toc': toc(['data_01.tre'], names, true) }), [], 'another index has it, compressed');
  assert.deepEqual(missing(t, { ...files, ['Datatables/Manifest/skufree.iff']: 'x' }), [], 'it lies unpacked in the folder');
  assert.deepEqual(missing(t, { ...files, 'client.cfg': files['client.cfg'] + 'searchPath_00_9=own\n', ['own/' + START_TABLE]: 'x' }), [], 'it lies unpacked in a named folder');
  assert.deepEqual(missing(t, { ...files, 'client.cfg': cfg('maxSearchPriority=5', 'searchTOC_00_9=sku0_client.toc', 'searchTree_00_1=server.tre') }), [], 'the game never looks at that line');
});

test('an archive that cannot be read leaves the decision to the game', t => {
  const files = without(whole(), 'sku0_client.toc');
  assert.deepEqual(missing(t, { ...files, 'server.tre': 'damaged' }), []);
  assert.deepEqual(missing(t, { ...files, 'sku1_client.toc': 'damaged' }), []);
});

for (const [what, name] of [['index', 'sku0_client.toc'], ['archive', 'data_00.tre']]) {
  test(`the start page names a missing ${what} and lets nobody sign in`, async t => {
    const { root, dir } = folder(t, whole());
    const files = new GameFiles({ file: join(root, 'game-folders.json'), client: '', native: true });
    t.after(() => files.close());
    symlinkSync(dir, join(root, 'link'), 'junction');
    renameSync(join(dir, name), join(root, name));
    for (const path of [dir, join(root, 'link')]) {
      const bad = await files.choose(undefined, path);
      assert.deepEqual([bad.ready, bad.issue, bad.detail, bad.folder], [false, 'files', name, dir]);
      assert.equal(fileIssue(bad), `This game file is missing from the folder: ${name}. Add it, or choose the folder that has it.`);
    }
    renameSync(join(root, name), join(dir, name));
    assert.equal((await files.recheck()).ready, true, '"Check again" after the file is back');
    renameSync(join(dir, name), join(root, name));
    const later = await files.status(true);
    assert.deepEqual([later.ready, later.issue, later.detail], [false, 'files', name], 'a file that goes away later');
  });
}

test('several missing files', async t => {
  const names = [1, 2, 3, 4, 5, 6, 7].map(n => `data_0${n}.tre`);
  const { root, dir } = folder(t, { 'client.cfg': cfg('searchTOC_00_0=sku0_client.toc'), 'sku0_client.toc': toc(names, [START_TABLE]) });
  const files = new GameFiles({ file: join(root, 'game-folders.json'), client: '', native: true });
  t.after(() => files.close());
  assert.equal(fileIssue(await files.choose(undefined, dir)), 'These game files are missing from the folder: data_01.tre, data_02.tre, ' +
    'data_03.tre, data_04.tre, data_05.tre and 2 more. Add them, or choose the folder that has them.');
});

test('the game page, opened by its own address, hears which file is missing', async t => {
  const { root, dir } = folder(t, whole()), app = join(root, 'app');
  mkdirSync(app);
  writeFileSync(join(app, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
  const files = new GameFiles({ file: join(root, 'game-folders.json'), client: dir, native: true });
  const srv = gateway({ host: '127.0.0.1', port: 41002 }, files, { native: { appDir: app, present: 'canvas', followGame: true } });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  t.after(() => { srv.closeAllConnections(); srv.close(); files.close(); });
  const config = async () => (await fetch(`http://127.0.0.1:${srv.address().port}/native/config.json`)).json();
  const good = await config();
  assert.deepEqual([good.ready, 'missing' in good], [true, false]);
  renameSync(join(dir, 'sku0_client.toc'), join(root, 'sku0_client.toc'));
  await files.status(true);
  const bad = await config();
  assert.deepEqual([bad.ready, bad.missing], [false, 'sku0_client.toc']);
});

// The start page may refuse only what the game page refuses: a folder that plays is never refused.
const cases = () => {
  const all = whole(), own = { 'client.cfg': cfg('searchTree_00_3=OurServer_main.tre', 'searchTree_00_2=ourserver_maps.tre', 'searchTree_00_1=not_shipped.tre'),
    'ourserver_main.tre': tre([START_TABLE]), 'OurServer_Maps.tre': tre(['terrain/x.trn']) };
  return {
    whole: all, 'no main index': without(all, 'sku0_client.toc'), 'no second index': without(all, 'sku1_client.toc'),
    'no archive of the main index': without(all, 'data_00.tre'), 'no archive of the second index': without(all, 'data_01.tre'),
    'no server archive': without(all, 'server.tre'), 'only the settings and the server archive': without(all, 'sku0_client.toc', 'sku1_client.toc'),
    "a server's own archives": own, "a server's own archives, one absent": without(own, 'OurServer_Maps.tre'),
    "a server's own index": { ...own, 'client.cfg': cfg('searchTOC_00_0=ourserver.toc'), 'ourserver.toc': toc(['ourserver_main.tre'], [START_TABLE]) },
    "a server's own index, its archive absent": { 'client.cfg': cfg('searchTOC_00_0=ourserver.toc'), 'ourserver.toc': toc(['ourserver_main.tre'], [START_TABLE]) },
    'an unreadable index': { ...all, 'sku1_client.toc': 'damaged' },
  };
};
test('the start page refuses exactly the folders that the game page refuses', async t => {
  const refused = [];
  for (const [what, list] of Object.entries(cases())) {
    const { root, dir } = folder(t, list), app = join(root, 'app');
    mkdirSync(app);
    writeFileSync(join(app, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
    const files = new GameFiles({ file: join(root, 'game-folders.json'), client: dir, native: true });
    const state = await files.status();
    // The game page is asked about the folder as if the start page had no objection.
    const srv = gateway({ host: '127.0.0.1', port: 41002 }, { status: async () => ({ ready: true, folder: dir, edition: 'historical' }) },
      { native: { appDir: app, present: 'canvas', followGame: true } });
    srv.listen(0, '127.0.0.1');
    await once(srv, 'listening');
    const origin = 'http://127.0.0.1:' + srv.address().port, get = path => fetch(origin + '/native/' + path, { headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-SWG-Archive': 'range-v1' } });
    await get('config.json');
    const r = await get('archive/manifest'), body = await r.json();
    srv.closeAllConnections(); srv.close(); files.close();
    const named = body.error === 'archives' && body.missing ? body.missing.join(', ') : '';
    assert.equal(state.issue === 'files' ? state.detail : '', named, what);
    if (named) refused.push(what);
  }
  assert.deepEqual(refused, ['no main index', 'no archive of the main index', 'no archive of the second index',
    'only the settings and the server archive', "a server's own index, its archive absent"]);
});

test('a file that only HD misses, or only Classic, does not keep a folder from starting', async t => {
  for (const [custom, client] of [
    [cfg('searchTree_00_9=extra.tre'), cfg('searchTOC_00_0=sku0_client.toc')],                 // the table comes with custom.cfg
    [cfg('searchTOC_00_9=extra.toc'), cfg('searchTree_00_1=server.tre')]]) {                   // custom.cfg needs a file that is not there
    const { root, dir } = folder(t, { 'client.cfg': client, 'custom.cfg': custom, 'server.tre': tre([START_TABLE]),
      'extra.tre': tre([START_TABLE]), 'extra.toc': toc(['gone.tre']), 'sku1_client.toc': toc([]) });
    if (client.includes('sku0')) writeFileSync(join(dir, 'client.cfg'), client + 'searchTOC_01_1=sku1_client.toc\n');
    for (const edition of ['historical', 'hd']) {
      writeFileSync(join(root, 'game-folders.json'), JSON.stringify({ client: dir, edition }));
      const files = new GameFiles({ file: join(root, 'game-folders.json'), client: '' });
      assert.equal((await files.status(true)).ready, true);
      files.close();
    }
  }
});
