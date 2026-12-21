// Opt-in browser regression. No game installation, native binary, or player data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createNativeApp } from '../lib/native-app.js';

const [, , flag, executable] = process.argv;
if (flag !== '--chromium' || !executable || !isAbsolute(executable) || process.argv.length !== 4)
  throw Error('Supply --chromium and the absolute path to a headless Chromium executable.');

// Private Chromium control pipe. No debugging port or existing browser session.
function controller(child) {
  const pending = new Map();
  let id = 0, buffer = '';
  child.stdio[4].setEncoding('utf8').on('data', data => {
    const parts = (buffer + data).split('\0');
    buffer = parts.pop();
    for (const part of parts) {
      const msg = JSON.parse(part);
      pending.get(msg.id)?.(msg);
    }
  });
  function fail(error) {
    for (const finish of pending.values()) finish({ error });
  }
  child.once('error', fail);
  child.stdio[3].on('error', fail);
  child.once('exit', () => fail(Error('Chromium exited')));
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (child.exitCode !== null) throw Error('Chromium exited');
    const n = ++id;
    const timer = setTimeout(() => pending.get(n)({ error: Error('timeout') }), 10000);
    pending.set(n, ({ result, error }) => {
      clearTimeout(timer);
      pending.delete(n);
      if (error) reject(Error(method + ': ' + error.message));
      else resolve(result);
    });
    child.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
  });
}

const tmp = await mkdtemp(join(tmpdir(), 'native-viewport-'));
const appDir = join(tmp, 'app'), folder = join(tmp, 'empty');
const game = { status: async () => ({ ready: true, edition: 'historical', folder }) };
let browser, send, route;
const server = createServer(async (req, res) => {
  if (req.url === '/favicon.ico') return res.writeHead(204).end();
  try {
    if (!await route(req, res)) res.writeHead(404).end();
  } catch { res.destroy(); }
});

async function check(present, dpr) {
  route = createNativeApp({ appDir, game, present });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (cmd, args) => send(cmd, args, sessionId);
  const evaluate = async expression => {
    const reply = await call('Runtime.evaluate', { expression, returnByValue: true });
    assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.text);
    return reply.result.value;
  };
  async function until(expression) {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return;
      await wait(50);
    }
    throw Error('No response to ' + expression);
  }
  const width = 3840 / dpr, height = 2160 / dpr;
  const resize = (w, h) => call('Emulation.setDeviceMetricsOverride',
    { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  async function verify(active, w = width, h = height) {
    const size = await evaluate('window.measure()');
    assert.deepEqual(size.viewport, [w, h, dpr]);
    assert.deepEqual(size.scroll, [0, 0, 0, 0]);
    assert.equal(size.draw, 0);
    assert.equal(size.canvas[1] + size.status, h);
    if (active) {
      assert.deepEqual(size.canvas, [w, h]);
      assert.equal(size.focus, 'canvas');
      assert.ok(size.hits);
    } else assert.ok(size.status > 0);
  }
  await resize(width, height);
  await call('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/native/' });
  await until('typeof window.startTest === "function"');
  await verify(false);
  await evaluate('window.startTest()');
  await until('window.started');
  assert.equal(await evaluate('window.bound'), present);
  await verify(true);
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 40, y: 40, deltaX: 0, deltaY: 600 });
  for (const type of ['rawKeyDown', 'keyUp'])
    await call('Input.dispatchKeyEvent', { type, key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
  await wait(400);
  await verify(true);
  await resize(width - 128, height - 72);
  await verify(true, width - 128, height - 72);
  await resize(width, height);
  await verify(true);
  await evaluate('window.finish(0)');
  await verify(false);
  await send('Target.closeTarget', { targetId });
  console.log('PASS', present, width, height, 'DPR', dpr);
}

try {
  await mkdir(folder);
  await mkdir(appDir);
  // Pause at module load to inspect the launch message. Never draw a frame.
  await writeFile(join(appDir, 'SwgClient.mjs'), `
    window.measure = () => {
      const canvas = document.getElementById('canvas'), root = document.scrollingElement;
      return {
        viewport: [innerWidth, innerHeight, devicePixelRatio],
        scroll: [scrollX, scrollY, root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight],
        canvas: [canvas.clientWidth, canvas.clientHeight],
        status: document.getElementById('status').offsetHeight, draw: document.getElementById('draw').offsetHeight,
        focus: document.activeElement.id,
        hits: [1, innerWidth-1].every(x => [1, innerHeight-1].every(y => document.elementFromPoint(x,y) === canvas))
      };
    };
    await new Promise(resolve => { window.startTest = resolve; });
    export default async options => {
      window.bound = options.canvas.id;
      window.finish = options.onExit;
      return { FS: { mkdir() {}, chdir() {} }, callMain() { window.started = true; } };
    };
  `);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  browser = spawn(executable, ['--headless', '--remote-debugging-pipe', '--user-data-dir=' + join(tmp, 'browser'),
    '--mute-audio', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    '--no-first-run', '--no-default-browser-check', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
  send = controller(browser);
  console.log((await send('Browser.getVersion')).product);
  for (const dpr of [1, 1.25, 1.5, 2])
    for (const present of ['canvas', 'draw']) await check(present, dpr);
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
