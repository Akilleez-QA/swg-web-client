// The game takes a start for HD if remaster_gfx.cfg is named on its command line, and for Classic if it is not
// (ConfigFileEdition::isHd in the engine). What is new in HD is switched on by that, so the word has to be right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNativeApp } from '../lib/native-app.js';
import { checkLaunch } from '../public/native/boot.mjs';

const WORD = '@remaster_gfx.cfg', PACK = 'akilleez_hd_test_01.tre';
const tre = Buffer.concat([Buffer.from('EERT5000'), Buffer.alloc(56)]);
const OWN = { 'remaster_gfx.cfg': '[NextGen/Renderer]\nanisotropyLevel=8\n', 'custom.cfg': '[SharedFile]\nsearchTree_00_60=' + PACK + '\n', 'nextgen.cfg': '', [PACK]: tre };
// HD on demand: what the gateway asks of it before a start.
const stream = ({ complete, choice }) => ({ packs: [{ name: PACK, bytes: tre.length, priority: 60, files: [], checks: '' }], complete: () => complete, choice: () => choice,
  mount: () => [{ bytes: tre.length }], leftOut: () => 0, prepare() {}, start() {}, progress: () => ({ state: 'paused' }) });

// The start as the game page gets it, for a made-up game folder.
async function launch(t, { files = {}, state = {}, app: options = {} }) {
  const d = mkdtempSync(join(tmpdir(), 'edition-word-')), folder = join(d, 'game');
  for (const x of ['game', 'app']) mkdirSync(join(d, x));
  for (const [name, data] of Object.entries({ 'client.cfg': '[SharedFile]\nsearchTree_00_1=stock.tre\n', 'stock.tre': tre, ...files })) writeFileSync(join(folder, name), data);
  writeFileSync(join(d, 'app/SwgClient.mjs'), '');
  const row = (name, role, priority) => ({ name, role, priority, bytes: tre.length, head: 36, sha256: createHash('sha256').update(tre.subarray(0, 36)).digest('hex') });
  writeFileSync(join(d, 'app/indices.json'), JSON.stringify([row('stock.tre', 'stock', 1), row(PACK, 'hd', 60)]));
  const app = createNativeApp({ appDir: join(d, 'app'), followGame: true, ...options, game: { status: async () => ({ ready: true, folder, ...state }) } });
  const srv = createServer(async (q, r) => { if (!await app(q, r)) { r.writeHead(404); r.end(); } });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  t.after(async () => { srv.closeAllConnections(); srv.close(); await app.close?.(); rmSync(d, { recursive: true, force: true }); });
  const config = await (await fetch(`http://127.0.0.1:${srv.address().port}/native/config.json`)).json();
  assert.equal(config.ready, true);
  checkLaunch(config);
  return config;
}
const named = config => config.args.filter(arg => arg.toLowerCase() === WORD).length;

const hd = { state: { edition: 'hd' } }, classic = { state: { edition: 'historical' } }, both = { editionButton: true };
const settings = Buffer.from('[ClientGraphics]\ngamma=1\n');
for (const [what, setup] of Object.entries({
  'own packs and an own settings file': { ...hd, files: OWN },
  'own packs, our settings file': { ...hd, files: { [PACK]: tre }, app: { hdSettings: settings } },
  'own packs, no settings file at all': { ...hd, files: { [PACK]: tre } },
  'both editions, HD first': { ...hd, files: OWN, app: both },
  'both editions, Classic first': { ...classic, files: OWN, app: both },
  'the downloaded files, chosen': { ...hd, app: { ...both, hdSettings: settings, hdStream: stream({ complete: true, choice: 'on' }) } },
  'the downloaded files, Classic first': { ...classic, app: { ...both, hdSettings: settings, hdStream: stream({ complete: true, choice: null }) } },
})) test('a start with HD names the file: ' + what, async t => {
  const config = await launch(t, setup);
  assert.equal(config.edition, 'hd');
  assert.equal(named(config), 1);
});

for (const [what, setup] of Object.entries({
  'no HD files': classic,
  'no HD files, both editions possible': { ...classic, app: both },
  'HD files and settings in the folder, Classic chosen': { ...classic, files: OWN },
  'the choice of an earlier version': { state: { edition: 'historical', savedEdition: 'historical' }, files: OWN },
  'the download is not complete': { ...classic, app: { ...both, hdSettings: settings, hdStream: stream({ complete: false, choice: 'on' }) } },
  'HD was chosen earlier, its files are not there': { ...hd, app: { hdSettings: settings, hdStream: stream({ complete: false, choice: null }) } },
  'HD was chosen earlier, an own settings file, the packs are not there': { ...hd, files: { 'remaster_gfx.cfg': OWN['remaster_gfx.cfg'], 'custom.cfg': OWN['custom.cfg'] }, app: { hdSettings: settings, hdStream: stream({ complete: false, choice: null }) } },
  'the historical edition': { ...classic, files: OWN, app: { followGame: false } },
})) test('a start without HD does not name it: ' + what, async t => {
  const config = await launch(t, setup);
  assert.equal(config.edition, setup.app?.followGame === false ? 'historical' : 'source');
  assert.equal(named(config), 0);
  assert.equal(config.cfgs.includes('remaster_gfx.cfg'), false);
});

test('the game page starts nothing whose edition and command line differ', async t => {
  const h = await launch(t, { ...hd, files: OWN }), c = await launch(t, classic);
  assert.throws(() => checkLaunch({ ...h, args: h.args.filter(arg => arg !== WORD) }), /Invalid native selection/);
  assert.throws(() => checkLaunch({ ...c, args: [...c.args, WORD] }), /Invalid native selection/);
});
