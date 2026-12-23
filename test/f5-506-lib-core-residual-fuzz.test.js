import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { GameFiles, installationFolder, listFolders } from '../lib/game-files.js';


/** Wrap a Buffer in a plain Uint8Array view with a non-zero byteOffset and trailing poison bytes. */

/** Fake object mimicking a Buffer/Uint8Array with a buffer property. */

// ---------------------------------------------------------------------------
// 8. lib/game-files.js
// ---------------------------------------------------------------------------
test('game-files: guards oversized/proto-polluted config, non-string paths, DEL char, and close races', async t => {
  assert.equal(installationFolder('C:\\Games\\SWG\x7f'), undefined);

  const dir = mkdtempSync(join(tmpdir(), 'f5-506-gf-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'game-folders.json');

  // Oversized config file rejected as settings error
  writeFileSync(file, JSON.stringify({ client: 'x'.repeat(70000) }));
  const big = new GameFiles({ file, client: '' });
  t.after(() => big.close());
  assert.equal((await big.status()).issue, 'settings');

  // Non-string folder path passed to choose() must return 'folder', not throw TypeError
  writeFileSync(file, JSON.stringify({ edition: 'historical', __proto__: { polluted: true } }));
  const gf = new GameFiles({ file, client: '', pick: () => 12345 });
  t.after(() => gf.close());
  assert.equal((await gf.choose(undefined, 123)).issue, 'folder');
  assert.equal((await gf.choose(undefined, Symbol('p'))).issue, 'folder');
  assert.equal((await gf.choose()).issue, 'picker');
  assert.equal(({}).polluted, undefined);

  // Close race: calling close() before returning from async picker must not resurrect state
  const pickEntered = Promise.withResolvers();
  const pickGate = Promise.withResolvers();
  const raceGf = new GameFiles({
    file,
    client: '',
    pick: () => {
      pickEntered.resolve();
      return pickGate.promise;
    },
  });
  t.after(() => raceGf.close());
  const pending = raceGf.choose();
  await pickEntered.promise;
  raceGf.close();
  pickGate.resolve(dir);
  const res = await pending;
  assert.equal(res.ready, false);
  assert.equal(raceGf.assets, undefined);

  // listFolders rejects missing/Symbol cleanly
  assert.equal((await listFolders(Symbol('d'))).issue, 'folder');
});
