// The HD pack page behind SWG_HD_RECIPES: made-up packs, recipes served by a fake release (no network, no game files).
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateway } from '../server.js';
import { createHdPacks, releaseBase } from '../lib/hd-recipe-packs.js';
import { rows, summary } from '../public/hd-packs/page.mjs';
import { randomBytes } from 'node:crypto';
import { recipeBytes, sha, simplePack, tre } from './hd-recipe-fixture.mjs';

function world(t) {
  const root = mkdtempSync(join(tmpdir(), 'hd-packs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, 'app'), game = join(root, 'game'), work = join(root, 'work');
  mkdirSync(app); mkdirSync(game);
  writeFileSync(join(app, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
  const toc = Buffer.from('made-up catalog\n'.repeat(4));
  writeFileSync(join(game, 'sku0_client.toc'), toc);
  writeFileSync(join(app, 'indices.json'), JSON.stringify([{ name: 'sku0_client.toc', role: 'stock', priority: 0, bytes: toc.length, head: toc.length, sha256: sha(toc) }]));
  const a = simplePack(game, 'made_up_one.tre', 'akilleez_hd_test_a.tre');
  const b = simplePack(game, 'made_up_two.tre', 'akilleez_hd_test_b.tre', 9000);
  const pack = (p, name) => ({ name, bytes: p.archive.length, sha256: sha(p.archive),
    recipe: { name: name.replace(/\.tre$/, '.recipe'), bytes: p.recipe.length, sha256: sha(p.recipe) } });
  const catalog = { published: true, tag: 'made-up-tag.1', packs: [pack(a, 'akilleez_hd_test_a.tre'), pack(b, 'akilleez_hd_test_b.tre')] };
  const files = new Map([[catalog.packs[0].recipe.name, a.recipe], [catalog.packs[1].recipe.name, b.recipe]]);
  const calls = [];
  // GitHub-like: the release address redirects to the download host, which honours Range.
  const fetcher = async (url, init) => {
    calls.push({ url, range: init.headers.Range });
    const u = new URL(url);
    if (u.hostname === 'github.com') return { status: 302, headers: new Headers({ location: 'https://objects.githubusercontent.com/x/' + u.pathname.split('/').pop() }) };
    const body = files.get(u.pathname.split('/').pop());
    if (!body) return { status: 404, headers: new Headers() };
    const from = init.headers.Range ? Number(/bytes=(\d+)-/.exec(init.headers.Range)[1]) : 0;
    const part = body.subarray(from);
    return { status: from ? 206 : 200, headers: new Headers(from ? { 'content-range': 'bytes ' + from + '-' + (body.length - 1) + '/' + body.length } : {}), body: (async function* () { for (let i = 0; i < part.length; i += 128) { await new Promise(r => setImmediate(r)); yield part.subarray(i, i + 128); } })() };
  };
  return { root, app, game, work, catalog, files, calls, fetcher, built: { [catalog.packs[0].name]: a.archive, [catalog.packs[1].name]: b.archive } };
}

async function serve(t, w, hdPacks) {
  const state = { ready: true, folder: w.game, edition: 'hd' };
  const game = { requireAssets: async () => ({ edition: 'hd' }), status: async () => state };
  const server = gateway({ host: '127.0.0.1', port: 41002 }, game, { native: { appDir: w.app, ...(hdPacks && { hdPacks }) } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = path => fetch(origin + path);
  const post = (path, headers = { 'X-SWG-HD': '1' }) => fetch(origin + path, { method: 'POST', headers });
  return { get, post };
}
const settle = async (packs, folder) => { await packs.idle(); return packs.status(folder); };

test('hd packs: without the switch every response is what it was', async t => {
  const w = world(t), s = await serve(t, w, null);
  const page = await s.get('/native/');
  assert.ok(Buffer.from(await page.arrayBuffer()).equals(readFileSync(new URL('../public/native/index.html', import.meta.url))));
  const control = await s.get('/native/no-such-file.mjs'), controlBody = await control.text();
  for (const path of ['/native/hd-packs.mjs', '/native/hd-packs.css', '/native/hd-packs.json', '/native/?hd=later']) {
    const r = await s.get(path);
    if (path === '/native/?hd=later') { assert.equal(r.status, 200); continue; }
    assert.equal(r.status, control.status, path);
    assert.equal(await r.text(), controlBody, path);
  }
  const p = await s.post('/native/hd-packs/start');
  assert.equal(p.status, 405);
  assert.deepEqual(w.calls, []);
});

test('hd packs: the page comes first, says what is missing, and downloads nothing before Start', async t => {
  const w = world(t);
  const packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40 });
  const s = await serve(t, w, packs);
  assert.match(await (await s.get('/native/')).text(), /<title>SWG native client: HD packs<\/title>/);
  assert.match(await (await s.get('/native/?hd=later')).text(), /native-boot\.mjs/);
  assert.equal((await s.get('/native/hd-packs.mjs')).headers.get('content-type'), 'text/javascript');
  const st = await (await s.get('/native/hd-packs.json')).json();
  assert.equal(st.state, 'missing');
  assert.equal(st.missing, 2);
  const recipes = w.catalog.packs.reduce((n, p) => n + p.recipe.bytes, 0), packsBytes = w.catalog.packs.reduce((n, p) => n + p.bytes, 0);
  assert.equal(st.downloadLeft, recipes);
  assert.equal(st.diskNeed, recipes + packsBytes + 2 ** 30);
  assert.match(summary(st), /^2 HD packs are not built yet\. Start downloads 1 MB of recipes and needs 1\.0 GB of free disk space \(1024 GB free\)\.$/);
  assert.deepEqual(rows(st).map(r => r.state), ['Not built', 'Not built']);
  assert.deepEqual(w.calls, []);
  assert.equal((await s.post('/native/hd-packs/start', {})).status, 403);
  assert.deepEqual(w.calls, []);
});

test('hd packs: Start downloads from our release only, checks, builds each pack and then opens the game', async t => {
  const w = world(t);
  const packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40 });
  const s = await serve(t, w, packs);
  const started = await (await s.post('/native/hd-packs/start')).json();
  assert.equal(started.state, 'working');
  const end = await settle(packs, w.game);
  assert.equal(end.state, 'ready', end.message);
  for (const p of w.catalog.packs) assert.ok(readFileSync(join(w.game, p.name)).equals(w.built[p.name]));
  assert.ok(w.calls.filter(c => new URL(c.url).hostname === 'github.com').every(c => c.url === releaseBase + 'made-up-tag.1/' + c.url.split('/').pop()));
  assert.deepEqual(readdirSync(w.work), []);
  assert.match(await (await s.get('/native/')).text(), /native-boot\.mjs/);
  assert.equal(summary(end), 'All HD packs are built. You can start the game.');
});

test('hd packs: pause keeps the work, Start continues it', async t => {
  const w = world(t);
  const packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40 });
  packs.start(w.game);
  while (!packs.status(w.game).packs[0].download.done) await new Promise(r => setImmediate(r));
  packs.pause(w.game);
  const paused = await settle(packs, w.game);
  assert.equal(paused.state, 'paused');
  assert.match(paused.message, /Paused\. Press Start to continue/);
  packs.start(w.game);
  const end = await settle(packs, w.game);
  assert.equal(end.state, 'ready', end.message);
  assert.ok(w.calls.some(c => c.range), 'the second Start asked only for the rest');
});

test('hd packs: plain messages for a missing original, too little space, a damaged download and a foreign redirect', async t => {
  const w = world(t);
  // too little space: nothing is downloaded
  let packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 20 });
  let st = packs.start(w.game);
  assert.equal(st.state, 'stopped');
  assert.match(st.message, /^There is not enough free disk space: the HD packs need 1\.0 GB \(including 1 GB spare\) and 0\.0 GB is free\./);
  assert.deepEqual(w.calls, []);
  // damaged download: removed, said plainly
  const good = w.files.get(w.catalog.packs[0].recipe.name);
  w.files.set(w.catalog.packs[0].recipe.name, Buffer.from(good).fill(1, 50, 60));
  packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40 });
  packs.start(w.game);
  st = await settle(packs, w.game);
  assert.equal(st.message, 'The downloaded recipe for akilleez_hd_test_a.tre was damaged and has been removed. Press Start to download it again.');
  assert.deepEqual(readdirSync(w.work), []);
  w.files.set(w.catalog.packs[0].recipe.name, good);
  // missing original: named
  rmSync(join(w.game, 'made_up_one.tre'));
  packs.start(w.game);
  st = await settle(packs, w.game);
  assert.match(st.message, /^1 original game file is not in your game folder: test\/akilleez_hd_test_a\.msh\./);
  // a redirect to someone else's address (a fresh folder, so nothing is downloaded yet)
  const w2 = world(t);
  const evil = async () => ({ status: 302, headers: new Headers({ location: 'https://example.com/x.recipe' }) });
  packs = createHdPacks({ catalog: w2.catalog, workDir: w2.work, fetcher: evil, freeBytes: () => 2 ** 40 });
  packs.start(w2.game);
  st = await settle(packs, w2.game);
  assert.equal(st.message, 'The download of akilleez_hd_test_a.tre was sent to an address that is not ours, so it was stopped.');
});

test('hd packs: an interrupted build is shown and continues on Start', async t => {
  const w = world(t);
  let stop = 0;
  const build = async options => (await import('../lib/hd-recipe.js')).buildFromRecipe({ ...options, journalEvery: { files: 1, bytes: 1 },
    progress: x => { options.progress(x); if (x.phase === 'building' && !stop++) throw Error('power cut'); } });
  let packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40, build });
  packs.start(w.game);
  let st = await settle(packs, w.game);
  assert.equal(st.state, 'stopped');
  packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40 });
  st = packs.status(w.game);
  assert.equal(st.packs[0].state, 'interrupted');
  assert.equal(rows(st)[0].state, 'Stopped part way');
  packs.start(w.game);
  st = await settle(packs, w.game);
  assert.equal(st.state, 'ready', st.message);
  assert.ok(readFileSync(join(w.game, 'akilleez_hd_test_a.tre')).equals(w.built['akilleez_hd_test_a.tre']));
  assert.ok(!existsSync(join(w.game, 'akilleez_hd_test_a.tre.part')));
});

test('hd packs: a modded original costs only its own file; the pack is built and counts as built', async t => {
  const w = world(t);
  rmSync(join(w.game, 'made_up_two.tre'));
  // pack b now has no usable file at all; give it a second file of our own so the rest can be built
  const packs = createHdPacks({ catalog: w.catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40, packDir: () => join(w.root, 'packs') });
  packs.start(w.game);
  const st = await settle(packs, w.game);
  assert.equal(st.packs[0].state, 'ready');
  assert.equal(st.packs[1].state, 'missing');
  assert.match(st.message, /^1 original game file is not in your game folder: test\/akilleez_hd_test_b\.msh\./);
  assert.ok(existsSync(join(w.root, 'packs', 'akilleez_hd_test_a.tre')) && !existsSync(join(w.game, 'akilleez_hd_test_a.tre')));
});

test('hd packs: a pack built without some files is shown as built, with the files named', async t => {
  const w = world(t);
  const keep = randomBytes(3000), lost = randomBytes(2000);
  tre(join(w.game, 'made_up_three.tre'), [['test/keep.msh', keep]]);  // test/lost.msh is not in the client
  const items = [
    { path: 'test/keep_hd.msh', src: [['test/keep.msh', keep]], ops: [[0, 0, 0, 3000]], own: Buffer.alloc(0), data: keep },
    { path: 'test/lost_hd.msh', src: [['test/lost.msh', lost]], ops: [[0, 0, 0, 2000]], own: Buffer.alloc(0), data: lost },
  ];
  const { recipe, archive } = recipeBytes(items, { name: 'akilleez_hd_test_c.tre', pack: 'akilleez_hd_test_c' });
  const catalog = { published: true, tag: 'made-up-tag.1', packs: [{ name: 'akilleez_hd_test_c.tre', bytes: archive.length, sha256: sha(archive),
    recipe: { name: 'akilleez_hd_test_c.recipe', bytes: recipe.length, sha256: sha(recipe) } }] };
  w.files.set('akilleez_hd_test_c.recipe', recipe);
  const packs = createHdPacks({ catalog, workDir: w.work, fetcher: w.fetcher, freeBytes: () => 2 ** 40 });
  packs.start(w.game);
  const st = await settle(packs, w.game);
  assert.equal(st.state, 'ready');
  assert.equal(st.packs[0].state, 'partial');
  assert.equal(st.message, 'All HD packs are built. akilleez_hd_test_c.tre was built without 1 file whose original game file is missing in your game folder: test/lost_hd.msh.');
  assert.equal(rows(st)[0].state, 'Built without some files (1 file left out: test/lost_hd.msh)');
  assert.equal(packs.needed(w.game), false);
  assert.deepEqual(readdirSync(w.work), []);
});

test('hd packs: built packs go to the HD library folder when one is installed, never the game folder', async t => {
  const { packFolder } = await import('../lib/hd-recipe-packs.js');
  const w = world(t);
  const file = join(w.root, 'hd-library.json'), lib = join(w.root, 'library'), fallback = join(w.root, 'fallback');
  assert.equal(packFolder(file, fallback)(), fallback);
  writeFileSync(file, JSON.stringify({ version: 1, root: lib, tier: 'core', id: 'x', stamps: [] }));
  assert.equal(packFolder(file, fallback)(), lib);
  writeFileSync(file, JSON.stringify({ root: 'relative/path' }));
  assert.equal(packFolder(file, fallback)(), fallback);
});
