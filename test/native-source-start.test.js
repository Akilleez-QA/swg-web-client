// Starting the native client without HD packs: original files plus the server archives (source), a clear message
// for a missing archive before launch, the reason after a stop, and the reason for a blocked game server address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateway } from '../server.js';
import { NATIVE_REQUIRED_ARCHIVES } from '../lib/native-app.js';
import { checkLaunch, launchText } from '../public/native/boot.mjs';

const { blockedServerText, fatalLine, stopReason, watchBlockedServer } = launchText;

const NEEDED = 'swgsource_3.0.tre';
const sha = b => createHash('sha256').update(b).digest('hex');
const tre = (fill, size = 4096) => {
  const b = Buffer.alloc(size, fill);
  b.write('EERT5000', 0, 'latin1');
  [1, 100, 0, 20, 0, 20, 40].forEach((v, i) => b.writeUInt32LE(v, 8 + 4 * i));
  return b;
};

async function start(t, { edition = 'historical', savedEdition, inFolder = true, listed = true, change } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'swg-source-start-'));
  const app = join(root, 'app'), folder = join(root, 'game');
  mkdirSync(app); mkdirSync(folder);
  writeFileSync(join(app, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
  const toc = Buffer.alloc(64, 'TOC '), server = tre(1), hd = tre(2);
  writeFileSync(join(folder, 'sku0_client.toc'), toc);
  if (inFolder) writeFileSync(join(folder, NEEDED), server);
  writeFileSync(join(folder, 'client.cfg'), '[SharedFile]\nsearchTOC_00_0=sku0_client.toc\nsearchTree_00_8=' + NEEDED + '\n');
  for (const name of ['custom.cfg', 'remaster_gfx.cfg', 'nextgen.cfg']) writeFileSync(join(folder, name), '[X]\na=1\n');
  const row = (name, role, priority, b, head = 36) => ({ name, role, priority, bytes: b.length, head, sha256: sha(b.subarray(0, head)) });
  writeFileSync(join(app, 'indices.json'), JSON.stringify([row('sku0_client.toc', 'stock', 0, toc, toc.length),
    ...(listed ? [row(NEEDED, 'source', 8, server)] : []), row('hd_sample_00.tre', 'hd', 60, hd)]));
  change?.(folder);
  const state = { ready: true, folder, edition, ...(savedEdition && { savedEdition }) };
  const srv = gateway({ host: '127.0.0.1', port: 41002 }, { status: async () => state, requireAssets: async () => ({ edition }) },
    { native: { appDir: app, present: 'canvas', requiredArchives: NATIVE_REQUIRED_ARCHIVES } });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  t.after(() => { srv.closeAllConnections(); srv.close(); rmSync(root, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + srv.address().port;
  return async path => {
    const r = await fetch(origin + path, { headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-SWG-Archive': 'range-v1' } });
    return { status: r.status, body: await r.json(), altered: r.headers.get('X-SWG-Game-Files') };
  };
}

test('without HD packs the client gets the original files plus the server archives, and no remaster settings', async t => {
  const get = await start(t);
  const { body: config } = await get('/native/config.json');
  assert.equal(config.edition, 'source');
  assert.deepEqual(config.args, ['--']);
  assert.deepEqual(config.cfgs, ['client.cfg']);
  assert.equal(config.historicalNotUsed, undefined);
  checkLaunch(config);
  const { status, body } = await get('/native/archive/manifest');
  assert.equal(status, 200);
  assert.deepEqual(body.files.map(f => f.name).sort(), ['sku0_client.toc', NEEDED].sort());
});

test('a saved Historical choice does not reach the client, and the page is told', async t => {
  const get = await start(t, { savedEdition: 'historical' });
  const { body: config } = await get('/native/config.json');
  assert.equal(config.edition, 'source');
  assert.equal(config.historicalNotUsed, true);
  checkLaunch(config);
});

test('a missing or unlisted required archive is named before the game starts', async t => {
  const gone = await (await start(t, { inFolder: false }))('/native/archive/manifest');
  assert.equal(gone.status, 409);
  assert.deepEqual(gone.body, { error: 'archives', missing: [NEEDED] });
  const unlisted = await (await start(t, { listed: false }))('/native/archive/manifest');
  assert.equal(unlisted.status, 409);
  assert.deepEqual(unlisted.body, { error: 'unlisted', missing: [NEEDED] });
});

test('another game version starts with its own archives, and they are named', async t => {
  const get = await start(t, { change: folder => {
    writeFileSync(join(folder, NEEDED), tre(3, 5000));
    writeFileSync(join(folder, 'myserver_01.tre'), tre(4, 6000));
    writeFileSync(join(folder, 'broken_01.tre'), 'not an archive, but long enough to be read as one');
    writeFileSync(join(folder, 'client.cfg'), '[SharedFile]\nsearchTOC_00_0=sku0_client.toc\nsearchTree_00_8=' + NEEDED +
      '\nsearchTree_00_9=myserver_01.tre\nsearchTree_00_10=broken_01.tre\nsearchTree_00_11=../outside.tre\nsearchTree_00_60=akilleez_hd_x.tre\n');
  } });
  await get('/native/config.json');
  const { status, body, altered } = await get('/native/archive/manifest');
  assert.equal(status, 200);
  assert.deepEqual(body.files.map(f => [f.name, f.bytes, f.priority]), [['sku0_client.toc', 64, 0], [NEEDED, 5000, 8], ['myserver_01.tre', 6000, 9]]);
  assert.equal(altered, 'altered=myserver_01.tre,' + NEEDED + ';of=2');
});

test('a damaged archive still stops before the game starts', async t => {
  const get = await start(t, { change: folder => writeFileSync(join(folder, NEEDED), Buffer.alloc(4096, 7)) });
  const { status, body } = await get('/native/archive/manifest');
  assert.equal(status, 409);
  assert.deepEqual(body, { error: 'damaged', missing: [NEEDED] });
});

test('source launches are checked as strictly as the others', () => {
  const base = { ready: true, bootId: '1'.repeat(32), edition: 'source', profileNamespace: 'swg-v1-source-123456789abc',
    cfgs: ['client.cfg'], args: ['--'], entry: 'client.mjs', present: 'canvas' };
  checkLaunch(base);
  for (const change of [{ profileNamespace: 'swg-v1-historical-123456789abc' }, { cfgs: ['historical.cfg'] }, { cfgs: ['custom.cfg'] },
    { args: ['--', '@custom.cfg'] }]) assert.throws(() => checkLaunch({ ...base, ...change }), /selection/);
});

test('a stopped client gives its reason', () => {
  const line = 'unknown(0x000B21D9) : FATAL 9ac80da4: datatables/x.iff, row 1953: invalid game object type (beastmaster_misc)\n  unknown(0x1) : caller 1';
  const cause = 'datatables/x.iff, row 1953: invalid game object type (beastmaster_misc)';
  assert.equal(fatalLine(line), cause);
  assert.equal(fatalLine('unknown(0x0082715B) : FATAL be5fbc55: ExceptionHandler invoked'), '');
  assert.equal(fatalLine('WARNING f7d861fd: something'), '');
  assert.equal(stopReason(undefined, cause), cause);
  assert.equal(stopReason('unreachable', cause), cause);
  assert.equal(stopReason('out of memory', ''), 'out of memory');
  assert.match(stopReason('', ''), /no reason was given.*console/);
});

test('a blocked game server address is explained once', async () => {
  const selected = { ip: '10.0.0.3', port: 44453 };
  assert.equal(blockedServerText({ selected, blocked: null }), '');
  assert.equal(blockedServerText({ selected: null, refused: { ip: '127.0.0.2', port: 44462, reason: 'loopback' } }), '');
  assert.match(blockedServerText({ selected, refused: { ip: '127.0.0.2', port: 44462, reason: 'loopback' } }), /127\.0\.0\.2:44462.*loopback.*SWG_UDP_ALLOW/);
  assert.match(blockedServerText({ selected, blocked: { ip: '198.51.100.20', port: 44463 } }), /198\.51\.100\.20:44463.*start page/);
  assert.equal(blockedServerText({ selected, blocked: { ip: '<b>', port: 1 } }), '');
  const told = [];
  let n = 0;
  await watchBlockedServer(() => n < 4, text => told.push(text),
    { every: 1, get: async () => { n++; return { selected, blocked: { ip: '198.51.100.20', port: 44463 } }; } });
  assert.equal(told.length, 1);
});
