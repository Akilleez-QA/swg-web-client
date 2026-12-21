import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createNativeApp } from '../lib/native-app.js';
import { environmentPreset, ENVIRONMENT_TAIL } from '../lib/native-environment.js';

const names = [
  'ClientTerrain', 'distanceFogPercent', 'outdoorSkyFillPercent', 'outdoorKeySeparationPercent',
  'materialRepeat', 'keepMaterialVariants', 'terrainFanNormals', 'cloudHorizon', 'terrainHexBlend',
  'terrainLandscape', 'terrainFlightResponse', 'terrainReliefFilter', 'terrainDetailContinuity',
  'terrainPreserveVariance', 'NextGen/Renderer', 'anisotropyLevel',
  'NextGen/Materials', 'groundIrradiance', 'groundFilter', 'groundFilterMode',
];
const terrain = 'vec2 tileOffset() {}\nvec4 terrainValue() {}';
const make = (list = names, shader = terrain) => Buffer.from([...list, shader, ''].join('\0'));
const bytes = make();

test('terrain settings stay together and require a matching shader', () => {
  for (const key of names) assert.equal(environmentPreset(make(names.filter(k => k !== key))), null);
  for (const shader of ['', terrain.split('\n')[0], terrain.replace('\n', '\0')])
    assert.equal(environmentPreset(make(names, shader)), null);
  assert.equal(environmentPreset(Buffer.concat([Buffer.alloc(ENVIRONMENT_TAIL), bytes])), null);
  const lines = environmentPreset(bytes).trim().split(/\n+/);
  assert.deepEqual(lines.map(l => l.split('=')[0].replace(/^\[|\]$/g, '')), names);
  assert.deepEqual(lines.filter(l => l.includes('=')).map(l => Number(l.split('=')[1])),
    [85, 1, 90, ...Array(10).fill(1), 16, 1, 1, 4]);
});

// A real shared-memory import and an optional, inert custom section.
function fixture(flags = 7, extra = bytes) {
  const header = [0, 97, 115, 109, 1, 0, 0, 0];
  const memory = [3, ...Buffer.from('env'), 6, ...Buffer.from('memory'), 2, flags, 1, 8];
  const size = extra.length + 1;
  assert.ok(size >= 128 && size < 16384);
  return Buffer.from([...header, 2, memory.length + 1, 1, ...memory, 0, (size & 127) | 128, size >> 7, 0, ...extra]);
}

function gateway(t, { stockOnly = false, flags = 7, extra } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'terrain-option-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const wasm = join(folder, 'SwgClient.wasm');
  writeFileSync(join(folder, 'SwgClient.mjs'), '');
  writeFileSync(wasm, fixture(flags, extra));
  writeFileSync(join(folder, 'terrain.cfg'), 'foreign');
  writeFileSync(join(folder, 'client.cfg'), '[SharedFile]\nsearchTree_00_0=stock.tre\n');
  const file = Buffer.alloc(64);
  const pins = (stockOnly ? ['stock'] : ['stock', 'hd']).map((role, priority) => {
    const name = role + '.tre';
    writeFileSync(join(folder, name), file);
    return { name, role, priority, bytes: file.length, head: file.length,
      sha256: createHash('sha256').update(file).digest('hex') };
  });
  const state = { ready: true, edition: 'hd', folder };
  const route = createNativeApp({ appDir: folder, game: { status: async () => state }, pins: JSON.stringify(pins) });
  async function get(path, id) {
    const headers = { host: '127.0.0.1:41121', 'x-swg-archive': 'range-v1', 'x-swg-boot': id };
    const req = { method: 'GET', headers, url: '/native/' + path,
      socket: { localPort: 41121, remoteAddress: '127.0.0.1', localAddress: '127.0.0.1' } };
    const response = {};
    await route(req, { writeHead(status) { response.status = status; }, end(body) { response.body = String(body); } });
    return response;
  }
  const launch = async () => JSON.parse((await get('config.json')).body);
  return { launch, get, wasm, state };
}

test('the HD terrain option requires the current Memory64 build and a loaded remaster catalog', async t => {
  const { launch, get, wasm, state } = gateway(t);
  const config = await launch();
  const id = config.bootId;
  assert.equal((await get('terrain.cfg', id)).status, 404);
  assert.equal((await get('archive/manifest', id)).status, 200);
  assert.equal((await get('terrain.cfg')).status, 409);
  assert.equal((await get('terrain.cfg', '0'.repeat(32))).status, 409);
  assert.equal((await get('cfg/terrain.cfg', id)).status, 404);
  for (const response of await Promise.all([get('terrain.cfg', id), get('terrain.cfg', id)]))
    assert.deepEqual(response, { status: 200, body: environmentPreset(bytes) });
  assert.deepEqual(await launch(), config);
  writeFileSync(wasm, fixture(7, make(names, 'unavailable')));
  assert.equal((await get('terrain.cfg', id)).status, 409);
  const replacement = await launch();
  assert.notEqual(replacement.bootId, id);
  assert.equal((await get('terrain.cfg', replacement.bootId)).status, 404);
  writeFileSync(wasm, fixture());
  state.edition = 'historical';
  const stock = await launch();
  assert.equal((await get('archive/manifest', stock.bootId)).status, 200);
  assert.equal((await get('terrain.cfg', stock.bootId)).status, 404);
});

test('an older client and a stock-only install never advertise enhanced terrain', async t => {
  for (const options of [{ stockOnly: true }, { flags: 3 }]) {
    const { launch, get } = gateway(t, options);
    const { bootId } = await launch();
    assert.equal((await get('archive/manifest', bootId)).status, 200);
    assert.equal((await get('terrain.cfg', bootId)).status, 404);
  }
});
