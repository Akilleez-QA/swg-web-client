import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { boot } from '../public/native/boot.mjs';

test('the graphics link stages a one-launch profile after all installed configs', async t => {
  const saved = ['crossOriginIsolated', '__swgBootTelemetry', '__terrainModule']
    .map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  globalThis.crossOriginIsolated = true;
  const hook = registerHooks({ resolve(s, ctx, next) {
    if (s !== '/native/terrain-test.mjs') return next(s, ctx);
    return { shortCircuit: true, url: 'data:text/javascript,export default () => globalThis.__terrainModule' };
  } });
  t.after(() => hook.deregister());
  const preset = '[ClientTerrain]\nmaterialRepeat=1\n[NextGen/Renderer]\nanisotropyLevel=16\n';
  const installed = '[NextGen/Renderer]\nanisotropyLevel=4\n';
  const decoder = new TextDecoder();
  let config, calls, staged, invoked, corrupted, available;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const name = url.slice('/native/'.length);
    calls.push(name);
    if (name === 'config.json') return Response.json(config);
    assert.equal(options.headers['X-SWG-Boot'], config.bootId);
    if (name === 'archive/manifest') return Response.json({ version: 1, edition: config.edition, files: [
      { name: 'sku0_client.toc', id: 'a'.repeat(32), bytes: 48, priority: 0 },
    ] });
    if (name === 'terrain.cfg') return available ? new Response(preset) : new Response(null, { status: 404 });
    if (name === 'cfg/nextgen.cfg') return new Response(installed);
    throw Error('unexpected request ' + name);
  });
  async function run({ hash = '#graphics', hd = true, memory64 = true, choice = 'terrain', missing, changed } = {}) {
    const edition = hd ? 'hd' : 'historical';
    config = { ready: true, edition, memory64, bootId: 'b'.repeat(32), entry: 'terrain-test.mjs',
      profileNamespace: 'swg-v1-' + edition + '-123456789abc', cfgs: hd ? ['nextgen.cfg'] : [],
      args: Object.freeze(hd ? ['--', '@custom.cfg', '@remaster_gfx.cfg', '@nextgen.cfg'] : ['--']),
      archives: true, present: 'canvas', udp: 'ws://127.0.0.1:41121/udp' };
    calls = [];
    invoked = null;
    staged = new Map();
    corrupted = changed;
    available = !missing;
    globalThis.__terrainModule = {
      FS: { mkdir() {}, chdir() {}, writeFile(name, data) { staged.set(name, data); },
        readFile(name) { return corrupted ? Uint8Array.of(1) : staged.get(name); } },
      callMain(args) { invoked = args; },
      HEAPU8: new Uint8Array(512), _malloc: () => 64, _free() {},
      _swg_archive_count: () => 0, _swg_archive_seal: () => 1, _swg_archive_add: () => 1,
    };
    const controls = { status: { classList: { toggle() {} } }, 'graphics-note': {},
      'terrain-current': {}, 'terrain-hd': {},
      graphics: {
        addEventListener(name, fn) { assert.equal(name, 'close'); this.finish = fn; },
        showModal() {
          const active = hd && memory64 && available;
          assert.equal(controls['terrain-hd'].disabled, !active);
          if (choice === 'escape') this.finish();
          else controls[choice === 'terrain' && active ? 'terrain-hd' : 'terrain-current'].onclick();
        },
        close(value) { this.returnValue = value; this.finish(); },
      } };
    await boot({ location: { hash }, getElementById: id => controls[id] ?? { focus() {} } });
  }
  await run();
  assert.deepEqual(invoked, [...config.args, '@hd_environment.cfg']);
  assert.equal(decoder.decode(staged.get('/swg/hd_environment.cfg')), preset);
  assert.equal(decoder.decode(staged.get('/swg/nextgen.cfg')), installed);
  for (const args of [{ hash: '' }, { hash: '#graphics=terrain' }, { hd: false }, { memory64: false },
    { choice: 'escape' }, { choice: 'installed' }, { missing: true }]) {
    await run(args);
    assert.deepEqual(invoked, config.args);
    assert.equal(staged.has('/swg/hd_environment.cfg'), false);
    if (args.hd === false) {
      assert.equal(staged.has('/swg/nextgen.cfg'), false);
      assert.equal(invoked.includes('@nextgen.cfg'), false);
    } else {
      assert.equal(invoked.at(-1), '@nextgen.cfg');
      assert.equal(decoder.decode(staged.get('/swg/nextgen.cfg')), installed);
    }
    if (args.hd === false || args.memory64 === false || 'hash' in args)
      assert.equal(calls.includes('terrain.cfg'), false);
  }
  await assert.rejects(run({ changed: true }), /mounted terrain/);
  assert.equal(invoked, null);
});
