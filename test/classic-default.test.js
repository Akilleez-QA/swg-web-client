// Classic is what a player gets until they choose HD, and HD needs its files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
