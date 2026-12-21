// Opt-in headless browser test. A tiny Memory64 module and generated assets
// exercise the real gateway and page boot code, without player files.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createNativeApp } from '../lib/native-app.js';
import { controller } from './native-browser.mjs';
import { stageArtwork, clearArtwork } from './native-artwork.mjs';

const [, , flag, executable] = process.argv;
if (flag !== '--chromium' || !executable || !isAbsolute(executable) || process.argv.length !== 4)
  throw Error('Supply --chromium and an absolute path to Chromium.');

const tmp = await mkdtemp(join(tmpdir(), 'native-art-test-'));
const app = join(tmp, 'app'), folder = join(tmp, 'game'), from = join(tmp, 'source');
const state = { edition: 'hd', ready: true, folder };
let route, browser, send;
const server = createServer(async (req, res) => {
  try { if (!await route(req, res)) res.writeHead(404).end(); }
  catch { res.destroy(); }
});

async function publish(value) {
  const dds = Buffer.alloc(132);
  dds.write('DDS ');
  for (const [o, n] of [[4, 124], [12, 1], [16, 1], [76, 32], [128, value]]) dds.writeUInt32LE(n, o);
  const msh = Buffer.alloc(64);
  msh.write('FORM'); msh.writeUInt32BE(msh.length - 8, 4); msh.write('MESH', 8);
  msh[63] = value + 1;
  await writeFile(join(from, 'texture', 'sample.dds'), dds);
  await writeFile(join(from, 'appearance', 'sample.msh'), msh);
  stageArtwork({ app, from });
}

async function open() {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (cmd, args) => send(cmd, args, sessionId);
  async function evaluate(expression) {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  let last = 0;
  async function check(expected) {
    for (let i = 0; i < 200; i++) {
      await wait(50);
      const value = await evaluate('globalThis.probe ? probe().then(data => [performance.timeOrigin, data]) : null')
        .catch(error => { if (!/context.*(destroyed|found)/i.test(error.message)) throw error; });
      if (!value || value[0] === last) continue;
      assert.deepEqual(value[1], expected);
      last = value[0];
      return;
    }
    throw Error('Browser boot timed out. ' + await evaluate('document.querySelector("#status")?.textContent'));
  }
  await call('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/native/' });
  return { check, read: () => evaluate('probe()'), reload: () => call('Page.reload', {}) };
}

try {
  for (const path of [app, folder, join(from, 'texture'), join(from, 'appearance')])
    await mkdir(path, { recursive: true });
  const archive = Buffer.alloc(64);
  await writeFile(join(folder, 'stock.tre'), archive);
  await writeFile(join(folder, 'client.cfg'), '[SharedFile]\nsearchTree_00_0=stock.tre\n');
  const pins = JSON.stringify([{ name: 'stock.tre', bytes: archive.length, head: archive.length,
    sha256: createHash('sha256').update(archive).digest('hex'), priority: 0, role: 'stock' }]);
  const memory = [3, ...Buffer.from('env'), 6, ...Buffer.from('memory'), 2, 7, 1, 8];
  await writeFile(join(app, 'SwgClient.wasm'), Buffer.from([
    0, 97, 115, 109, 1, 0, 0, 0, 2, memory.length + 1, 1, ...memory,
  ]));
  await writeFile(join(app, 'SwgClient.mjs'), `
    export default async () => {
      const memory = new WebAssembly.Memory({ initial: 1n, maximum: 8n, shared: true, address: 'i64' });
      await WebAssembly.instantiateStreaming(fetch('/native/SwgClient.wasm'), { env: { memory } });
      const heap = new Uint8Array(memory.buffer), files = new Map();
      const string = ptr => {
        const i = Number(ptr);
        return new TextDecoder().decode(heap.slice(i, heap.indexOf(0, i)));
      };
      async function read(name, offset) {
        if (!files.has(name)) return null;
        const r = await fetch('/native/archive/' + files.get(name), {
          headers: { 'X-SWG-Archive': 'range-v1', Range: 'bytes=' + offset + '-' + offset },
        });
        if (r.status !== 206) throw Error('Bad range status ' + r.status);
        return new Uint8Array(await r.arrayBuffer())[0];
      }
      return {
        FS: { mkdir() {}, writeFile() {}, chdir() {} }, HEAPU8: heap,
        _malloc: () => 256n, _free() {}, _swg_archive_count: () => files.size,
        _swg_archive_add(n, id) { files.set(string(n), string(id)); return 1; },
        _swg_archive_seal: () => files.size,
        callMain() {
          globalThis.probe = () => Promise.all([read('stock.tre', 0),
            read('texture/sample.dds', 128), read('appearance/sample.msh', 63)]);
        },
      };
    };
  `);
  route = createNativeApp({ appDir: app, game: { status: async () => state }, pins });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  browser = spawn(executable, ['--headless', '--remote-debugging-pipe', '--user-data-dir=' + join(tmp, 'browser'),
    '--mute-audio', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    '--no-first-run', '--no-default-browser-check', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
  send = controller(browser);
  console.log((await send('Browser.getVersion')).product);
  const stock = [0, null, null];
  const tab = await open();
  await tab.check(stock);
  await publish(70);
  await tab.reload();
  await tab.check([0, 70, 71]);
  const retained = await open();
  await retained.check([0, 70, 71]);
  await publish(80);
  await tab.reload();
  await tab.check([0, 80, 81]);
  assert.deepEqual(await retained.read(), [0, 70, 71]);
  clearArtwork({ app });
  await tab.reload();
  await tab.check(stock);
  assert.deepEqual(await retained.read(), [0, 70, 71]);
  await publish(90);
  state.edition = 'historical';
  await tab.reload();
  await tab.check(stock);
  console.log('PASS one gateway, two tabs, four refreshes, retained ranges, rollback and Historical');
} finally {
  if (browser?.pid && browser.exitCode === null) {
    const closed = once(browser, 'exit');
    const timer = setTimeout(() => browser.kill(), 5000);
    await send('Browser.close').catch(() => {});
    await closed;
    clearTimeout(timer);
  }
  server.closeAllConnections();
  server.close();
  await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
}
