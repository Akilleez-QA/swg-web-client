import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseReleaseIndex } from '../lib/native-release-artwork.js';
import { releaseScenario, checkReleaseArtwork } from '../tools/check-release-artwork.mjs';

test('Theed trial reuses the Starter texture even though Core uses another archive', () => {
  const { starter, core } = releaseScenario();
  assert.equal(parseReleaseIndex(starter).ranges.size, 1);
  assert.equal(parseReleaseIndex(core).ranges.size, 3);
  const arch = starter.files[0];
  const reused = core.files.find(row => row.name === arch.name);
  assert.equal(reused.sha256, arch.sha256);
  assert.notEqual(reused.archive, arch.archive);
  const fresh = core.files.filter(row => row.sha256 !== arch.sha256);
  assert.equal(fresh.reduce((n, row) => n + row.packed, arch.packed), 2117262);
  starter.files.length = 0;
  assert.equal(releaseScenario().starter.files.length, 1);
});

test('the published Theed example selects only the verified column and no mesh dependencies', () => {
  const { core } = releaseScenario();
  const payload = readFileSync(new URL('../examples/theed/active.json', import.meta.url), 'utf8');
  const sample = JSON.parse(payload);
  const name = 'texture/thed_column_2tone.dds';
  assert.deepEqual(sample, { ...core, files: [core.files.find(row => row.name === name)] });
  const { ranges } = parseReleaseIndex(sample);
  assert.equal(ranges.size, 1);
  const entry = ranges.get(name);
  assert.equal(entry.packed, 546012);
  assert.equal(entry.bytes, 699192);
});

test('Theed trial requires explicit network opt-in', () => {
  const run = spawnSync(process.execPath, ['tools/check-release-artwork.mjs'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /--github/);
});

test('Theed trial fails if a server ignores byte ranges', async () => {
  let calls = 0;
  await assert.rejects(checkReleaseArtwork(async (_url, options) => {
    calls++;
    assert.equal(options.headers.Range, 'bytes=44933329-45446707');
    return new Response(null, { status: 200 });
  }, () => {}));
  assert.equal(calls, 1);
});
