// Classic is what a player gets until they choose HD, and HD needs its files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { createNativeApp } from '../lib/native-app.js';

// A complete HD library cannot be made here (62 GB, pinned), so the one import that opens it is replaced.
let library;
globalThis.classicDefaultLibrary = () => library;
registerHooks({ load(url, context, next) {
  return url.endsWith('/lib/hd-library.js?fake') ? { format: 'module', shortCircuit: true, source: 'export const openLibrary = () => globalThis.classicDefaultLibrary();' } : next(url, context);
}, resolve(name, context, next) {
  const found = next(name, context);
  return name === './hd-library.js' && context.parentURL?.endsWith('/lib/game-files.js') ? { ...found, url: found.url + '?fake' } : found;
} });
const { GameFiles } = await import('../lib/game-files.js');
const installed = { status: { visuals: 1, loose: 0 }, check() {} };

function player(t, saved) {
  const d = mkdtempSync(join(tmpdir(), 'classic-')), client = join(d, 'game'), file = join(d, 'settings.json');
  t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(client);
  const head = Buffer.alloc(36); head.write('EERT5000', 'latin1');
  writeFileSync(join(client, 'stock.tre'), head);
  writeFileSync(join(client, 'client.cfg'), '[SharedFile]\n\tsearchTree_00_1=stock.tre\n');
  writeFileSync(file, JSON.stringify({ client, ...saved }));
  return new GameFiles({ file, client: '' });
}

test('installed HD files are not a choice: the first start is Classic', async t => {
  library = installed;
  const state = await player(t).status();
  assert.equal(state.ready, true); assert.equal(state.edition, 'historical');
});
test('a player who chose HD and has the files gets HD', async t => {
  library = installed;
  assert.equal((await player(t, { edition: 'hd' }).status()).edition, 'hd');
});
test('HD without its files starts Classic, and choosing it is refused', async t => {
  library = undefined;
  const state = await player(t, { edition: 'hd' }).status();
  assert.deepEqual([state.ready, state.edition, state.issue], [true, 'historical', 'noRemaster']);
  const fresh = player(t); await fresh.status();
  const refused = await fresh.selectEdition('hd');
  assert.deepEqual([refused.edition, refused.issue], ['historical', 'noRemaster']);
});

// Call the native route without opening a socket. A directory in place of the settings file
// makes the save fail even when the test runner has permission to write anywhere.
async function choices(t, edition, hdStream, available = installed) {
  library = available;
  const game = player(t, { edition }), { folder } = await game.status();
  const appDir = dirname(folder), file = join(appDir, 'settings.json'), name = 'akilleez_hd_test_01.tre';
  writeFileSync(join(appDir, 'SwgClient.mjs'), '');
  if (!hdStream) writeFileSync(join(folder, name), Buffer.alloc(36));
  const pins = JSON.stringify([{ name, role: 'hd', priority: 60, bytes: 36, head: 36, sha256: '0'.repeat(64) }]);
  const app = createNativeApp({ appDir, game, pins, hdStream });
  t.after(() => app.close());
  const post = async hd => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ hd }))]), {
      method: 'POST', url: '/native/hd-choice.json', headers: { host: '127.0.0.1:8080', 'x-swg-hd': '1', 'content-type': 'application/json' },
      socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1', localPort: 8080 },
    });
    const res = { writeHead(status) { this.status = status; }, end(bytes) { this.body = JSON.parse(bytes); } };
    await app(req, res);
    return [res.status, res.body.hd];
  };
  renameSync(file, file + '.saved'); mkdirSync(file);
  return { game, post, repair() { rmSync(file, { recursive: true }); renameSync(file + '.saved', file); } };
}

test('a failed native choice leaves the edition alone and the same request saves after repair', async t => {
  for (const old of ['hd', 'historical']) {
    const { game, post, repair } = await choices(t, old);
    const hd = old !== 'hd';
    assert.deepEqual(await post(hd), [500, undefined]);
    assert.equal(game.status().edition, old);
    repair();
    assert.deepEqual(await post(hd), [200, hd]);
    assert.equal((await game.reload()).edition, hd ? 'hd' : 'historical');
  }
});

test('a session-only choice still needs a successful native save, even for the same edition', async t => {
  const { game, post, repair } = await choices(t, 'hd');
  assert.equal((await game.selectEdition('historical')).edition, 'historical');
  assert.deepEqual(await post(false), [500, undefined]);
  repair();
  assert.deepEqual(await post(false), [200, false]);
  assert.equal((await game.reload()).edition, 'historical');
});

test('a failed Classic save leaves the download choice intact', async t => {
  let choice = 'on', stops = 0, cacheWritable = true;
  const { game, post, repair } = await choices(t, 'hd', {
    packs: [{ name: 'hd.tre', checks: Buffer.alloc(16), files: [] }],
    choice(value) {
      if (value !== undefined) {
        if (!cacheWritable) throw Error('cache');
        choice = value;
      }
      return choice;
    },
    stop() { stops++; }, progress() { return { state: 'downloading' }; },
  });
  assert.deepEqual(await post(false), [500, undefined]);
  assert.deepEqual([choice, stops], ['on', 0]);
  repair();
  cacheWritable = false;
  assert.deepEqual(await post(false), [500, undefined]);
  assert.deepEqual([game.status().edition, choice, stops], ['hd', 'on', 0]);
  cacheWritable = true;
  assert.deepEqual(await post(false), [200, false]);
  assert.deepEqual([choice, stops], ['', 1]);
});

test('Classic still has to replace a saved HD choice when HD packs are absent or the legacy change was temporary', async t => {
  for (const absent of [false, true]) {
    let choice = 'paused', stops = 0;
    const { game, post, repair } = await choices(t, 'hd', {
      packs: [{ name: 'hd.tre', checks: Buffer.alloc(16), files: [] }],
      choice(value) { if (value !== undefined) choice = value; return choice; },
      stop() { stops++; }, progress() { return { state: 'paused' }; },
    }, absent ? null : installed);
    if (!absent) await game.selectEdition('historical');
    assert.equal(game.status().edition, 'historical');
    assert.deepEqual(await post(false), [500, undefined]);
    assert.deepEqual([choice, stops], ['paused', 0]);
    repair();
    assert.deepEqual(await post(false), [200, false]);
    assert.deepEqual([choice, stops], ['', 1]);
    library = installed;
    assert.equal((await game.reload()).edition, 'historical');
  }
});
