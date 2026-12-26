import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { digest, writeIndex } from '../lib/hd-index.js';
import { createHd } from '../lib/hd-setup.js';
import { released } from './hd-recipe-fixture.mjs';

function download(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hd-chosen-')), cacheDir = join(dir, 'cache');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(cacheDir);
  const data = Buffer.from('synthetic'), pack = released([{ path: 'a.dds', data }]);
  writeFileSync(join(dir, 'list-recipes.bin'), writeIndex({ tag: 'synthetic', packs: [{
    name: 'akilleez_hd_test_01.tre', bytes: pack.length, priority: 60, head: pack.subarray(0, 36),
    table: pack.subarray(pack.readUInt32LE(12), -16), checks: digest(data), deps: Buffer.alloc(0),
  }] }));
  return { cacheDir, load: () => createHd({ dir, cacheDir }).hdStream };
}

test('a failed choice write never turns on a download on the next start', t => {
  const { cacheDir, load } = download(t);
  const stream = load();
  stream.choice('paused');
  const names = readdirSync(cacheDir);
  const write = fs.writeFileSync;
  const fault = t.mock.method(fs, 'writeFileSync', (file, value, options) => {
    if (!String(file).startsWith(cacheDir)) return write(file, value, options);
    write(file, '', options);
    throw Object.assign(Error('no space'), { code: 'ENOSPC' });
  });
  syncBuiltinESMExports();
  try { assert.throws(() => stream.choice('on'), { code: 'ENOSPC' }); }
  finally { fault.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(stream.choice(), 'paused');
  assert.deepEqual(readdirSync(cacheDir), names);
  assert.equal(load().choice(), 'paused');
  stream.choice('on');
  assert.equal(load().choice(), 'on');
  stream.choice('');
  assert.equal(load().choice(), '');
});

test('an incomplete download choice must not opt the player into HD', t => {
  const { cacheDir, load } = download(t);
  for (const value of ['', 'p', 'pause', 'o', 'broken']) {
    writeFileSync(join(cacheDir, 'chosen'), value);
    assert.equal(load().choice(), '');
  }
});
