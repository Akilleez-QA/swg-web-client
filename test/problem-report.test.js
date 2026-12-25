import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { attachUdpRelay } from '../lib/udp-relay.js';
import { gateway } from '../server.js';
import { cleanLine, createProblemReport, createReportLog, reportWords, saveProblemReport } from '../public/native/report.mjs';
import { boot } from '../public/native/boot.mjs';

// Planted private values: none may appear in a report.
const PRIVATE = ['Testaccount77', 'hunter2secret', 'Bobafan', 'Kettemoor', '203.0.113.9', '44453', '9182736455', 'a3f09c77d1e24b5588aa', 'C:\\Users\\Somebody', '/home/somebody', 'meet me at the cantina', 'play.example.org'];
const size = n => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return out; };
function program(text) {   // a client file with only a data part
  const data = new TextEncoder().encode(text);
  return new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 0, 2, 1, 65, 11, ...size(data.length), ...data]);
}
const DATA = 'Could not open %s for reading\0Object template missing %s\0connected to server %s:%d\0texture %s has no mip levels\0%s enters the area\0';
const load = async url => url.endsWith('.wasm')
  ? new Response(program(DATA), { headers: { etag: '"0123456789abcdef0123456789abcdef"' } })
  : new Response("console.warn('native client: profile save did not complete')");

const LOG = [
  'Could not open texture/ui_cursor.dds for reading',
  'Could not open C:\\Users\\Somebody\\swg\\user.cfg for reading',
  'Could not open /home/somebody/swg/x.cfg for reading',
  'FATAL 5b2c91aa: Object template missing object/tangible/loot/shared_x.iff',
  'connected to server 203.0.113.9:44453 as Bobafan on Kettemoor',
  'connected to server play.example.org:44453',
  'Bobafan enters the area', 'Station id 9182736455', 'login Testaccount77 hunter2secret', 'key a3f09c77d1e24b5588aa',
  'spatial chat Bobafan: meet me at the cantina', 'Bobafan whispers meet me at the cantina', 'meet me at the cantina',
  'native client: profile save did not complete', 'WARNING: texture Bobafan has no mip levels',
];

async function sample(more = {}) {
  const log = createReportLog(() => 5000, 0);
  for (const l of LOG) { log.line(l); log.error(l); }
  log.error('RuntimeError: memory access out of bounds at wasm-function[1234]:0x1abc');
  return { log, words: await reportWords({ program: '/native/SwgClient.wasm', scripts: ['/native/native-boot.mjs'], load }),
    config: { edition: 'hd', selectedServer: { ip: '203.0.113.9' }, account: 'Testaccount77' },
    facts: { server: 'other', state: 'stopped', browser: 'Chrome 140', renderer: 'ANGLE (NVIDIA, Vulkan 1.4.0)' },
    shipped: { 'nextgen.cfg': '[ClientGraphics]\nscreenWidth=1920\nshadows=true\n' },
    current: { 'nextgen.cfg': '[ClientGraphics]\nscreenWidth=2560\nshadows=true\nuserName=12345\n[ClientGame]\nloginClientID="Testaccount77"\nloginServerPort0=44453\n[Station]\nsubscriptionFeatures=1\n' },
    gateway: { packetsIn: 7, losses: { toPageFull: 3, 'peer 203.0.113.9': 2 } }, frames: { frames: 600, med: 16.7, p99: 24, max: 90, over33: 4, over100: 0 },
    module: { PThread: { runningWorkers: [1, 2], unusedWorkers: [] }, wasmMemory: { buffer: new ArrayBuffer(1048576) } },
    doc: { getElementById: () => ({ width: 2560, height: 1440 }) }, nav: { hardwareConcurrency: 16, userAgent: 'X (Windows NT 10.0)' }, screen: { width: 2560, height: 1440 }, dpr: 1, ...more };
}

test('nothing private reaches the report, with or without the known values', async () => {
  for (const secrets of [[], ['Testaccount77', 'hunter2secret', 'Bobafan', 'Kettemoor', '203.0.113.9']]) {
    const text = createProblemReport(await sample({ secrets }));
    for (const p of PRIVATE) assert.equal(text.toLowerCase().includes(p.toLowerCase()), false, p + '\n' + text);
  }
});

test('what helps to find a fault stays', async () => {
  const text = createProblemReport(await sample());
  for (const want of ['0123456789ab', 'Chrome 140', 'ANGLE (NVIDIA, Vulkan 1.4.0)', 'Windows', '2560x1440', '2 running', '1 MB', 'median 16.7 ms', 'screenWidth = 2560 (shipped: 1920)',
    'losses.toPageFull 3', 'Could not open', 'texture/ui_cursor.dds', 'object/tangible/loot/shared_x.iff', 'RuntimeError: memory access out of bounds', 'wasm-function[1234]:0x1abc', 'native client: profile save did not complete', 'other'])
    assert.ok(text.includes(want), want + '\n' + text);
  assert.doesNotMatch(text, /shadows =|userName/);
});

test('a line is kept only when a whole message of the program fits; what was filled in is not', async () => {
  const { messages } = await reportWords({ program: '/x.wasm', load });
  assert.equal(cleanLine('Could not open Bobafan for reading', messages), 'Could not open ... for reading');
  assert.equal(cleanLine('do you want to open the door for reading', messages), '', 'parts of a message do not count');
  assert.equal(cleanLine('meet at 3450 -4810', messages), '');
  assert.equal(cleanLine('WARNING 860d2942: Bobafan left Kettemoor', messages), 'WARNING 860d2942: ...');
  assert.equal(cleanLine('Could not open texture/a.dds for reading', messages, ['texture/a']), 'Could not open ... for reading');
  assert.equal(cleanLine('Could not open x for reading', messages, ['open']), '');
});

test('without the client file and with an empty page it still gives a report', async () => {
  const words = await reportWords({ program: '/x.wasm', load: async () => { throw Error('gone'); } });
  assert.equal(words.whole, false);
  const text = createProblemReport(await sample({ words }));
  assert.match(text, /RuntimeError: memory access out of bounds/);
  for (const p of PRIVATE) assert.equal(text.includes(p), false, p);
  assert.match(createProblemReport({ nav: {}, screen: undefined }), /problem report/);
  assert.match(createProblemReport({ nav: {}, module: { get PThread() { throw Error('dead'); }, get wasmMemory() { throw Error('dead'); } } }), /Client threads +unknown/);
});

test('the messages of the start page stay readable in a report', async () => {
  const code = readFileSync(new URL('../public/client.js', import.meta.url), 'utf8');
  const { messages } = await reportWords({ program: '/x.wasm', scripts: ['/client.js'], load: async url => url === '/client.js' ? new Response(code) : load(url) });
  for (const line of ['No reply from LoginServer. Check the server IP, UDP login port and server status.', 'This server name was not found. Check the spelling and your network connection, or enter the IPv4 address of the server.'])
    { assert.ok(code.includes(line)); assert.equal(cleanLine(line, messages), line); }
  // Only word for word: with anything added it is left out, and a known private value still counts.
  assert.equal(cleanLine('Enter an account name of up to 64 characters. Bobafan', messages), '');
  assert.equal(cleanLine('Enter an account name of up to 64 characters.', messages), 'Enter an account name of up to 64 characters.');
  assert.equal(cleanLine('Enter an account name of up to 64 characters.', messages, ['account']), '');
});

test('one file, by a local link', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = { click() { a.clicked = true; } };
  let blob;
  const text = await saveProblemReport(sample, { doc: { createElement: () => a }, url: { createObjectURL: b => { blob = b; return 'blob:1'; }, revokeObjectURL() {} } });
  assert.equal(a.clicked && a.href, 'blob:1');
  assert.equal(a.download, 'swg-problem-report.txt');
  assert.equal(await blob.text(), text);
});

test('known private values come from the sign-in, the profile folders and the server; the place of a server is all that is told', () => {
  const files = { '/swg/start_page_sign_in.cfg': '[ClientGame]\n\tloginClientID="Testaccount77"\n\tloginClientPassword="hunter2secret"\n' };
  const dirs = { '/swg/profiles': ['.', '..', 'Testaccount77'], '/swg/profiles/Testaccount77': ['Kettemoor'], '/swg/profiles/Testaccount77/Kettemoor': ['9182736455.uis'] };
  const got = boot.page.privateValues({ readFile: p => new TextEncoder().encode(files[p]), readdir: p => { if (!dirs[p]) throw Error('none'); return dirs[p]; } },
    { 'login.cfg': new TextEncoder().encode('[ClientGame]\nloginServerAddress0=203.0.113.9\n') }, { selectedServer: { ip: '203.0.113.10' } });
  for (const v of ['Testaccount77', 'hunter2secret', 'Kettemoor', '9182736455', '203.0.113.9', '203.0.113.10']) assert.ok(got.includes(v), v);
  assert.deepEqual(['127.0.0.1', '192.168.1.4', 'play.example.org', '203.0.113.9', ''].map(boot.page.serverPlace), ['local', 'local', 'other', 'other', 'unknown']);
});

test('after the client has stopped, the button beside the message saves the file from the page alone', async t => {
  const saved = ['crossOriginIsolated', 'addEventListener', 'removeEventListener', 'document', '__swgBootTelemetry', '__swgScreenSnapshot', 'swgProblemReport'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  t.after(() => { for (const [k, d] of saved) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; });
  const set = (k, value) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  set('crossOriginIsolated', true); set('addEventListener', () => {}); set('removeEventListener', () => {});
  for (const m of ['log', 'warn', 'error']) t.mock.method(console, m, () => {});
  const entry = 'report-client.mjs';
  const files = { '/swg/start_page_sign_in.cfg': 'loginClientID="Testaccount77"\n', '/swg/user.cfg': '[ClientGraphics]\nscreenWidth=2560\n' };
  const hooks = registerHooks({ resolve: (s, c, next) => s !== '/native/' + entry ? next(s, c) : { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export default o => globalThis.reportClient(o)') } });
  t.after(() => { hooks.deregister(); delete globalThis.reportClient; });
  const was = globalThis.SWG_TEST_BOOT_WITHOUT_ARCHIVES;
  globalThis.SWG_TEST_BOOT_WITHOUT_ARCHIVES = true;
  t.after(() => { globalThis.SWG_TEST_BOOT_WITHOUT_ARCHIVES = was; });
  let options;
  globalThis.reportClient = o => { options = o; return {
    FS: { mkdir() {}, chdir() {}, writeFile() {}, readdir: d => d === '/swg/profiles' ? ['.', '..', 'Testaccount77'] : [], readFile: p => { if (!(p in files)) throw Error('none'); return new TextEncoder().encode(files[p]); } },
    callMain() { for (const l of LOG) o.printErr(l); } }; };
  const config = { ready: true, edition: 'historical', entry, present: 'canvas', profileNamespace: 'swg-v1-historical-0123456789ab', cfgs: ['client.cfg'], args: ['--'], bootId: 'a'.repeat(32) };
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/native/config.json') return Response.json(config);
    if (url === '/native/cfg/client.cfg') return new Response('[Client]\n');
    if (url.endsWith('.wasm') || url.endsWith('.mjs')) return load(url);
    if (url === '/native/udp-health.json') return Response.json({ losses: { toPageFull: 3 } });
    throw Error('not served');
  });
  const make = () => ({ children: [], setAttribute() {}, append(...c) { this.children.push(...c); }, click() { this.clicked = true; }, classList: { toggle() {} } });
  const status = make(), made = [];
  const doc = { title: '', createElement: () => { const e = make(); made.push(e); return e; }, getElementById: id => id === 'status' ? status : id === 'canvas' ? { focus() {}, width: 2560, height: 1440 } : id === 'draw' ? {} : null };
  set('document', doc);
  let blob;
  t.mock.method(URL, 'createObjectURL', b => { blob = b; return 'blob:1'; });
  await boot(doc);
  options.onExit(3);
  const button = made.find(e => e.textContent === 'Save problem report');
  assert.ok(button && status.children.includes(button));
  await button.onclick();
  assert.equal(button.textContent, 'Saved as swg-problem-report.txt');
  const text = await blob.text();
  for (const want of ['State                 ended', 'Edition               historical', '0123456789ab', 'losses.toPageFull 3', 'screenWidth = 2560', 'texture/ui_cursor.dds']) assert.ok(text.includes(want), want + '\n' + text);
  for (const p of PRIVATE) assert.equal(text.toLowerCase().includes(p.toLowerCase()), false, p + '\n' + text);
});

test('the network counts say which way the data went, measured through the real relay', async t => {
  const game = createSocket('udp4'), web = createServer();
  t.after(() => { game.close(); web.closeAllConnections(); web.close(); });
  // Two packets of 5 bytes go to the server, each is answered by three of 40 bytes.
  game.on('message', (m, from) => { for (let i = 0; i < 3; i++) game.send(Buffer.alloc(40), from.port, from.address); });
  game.bind(0, '127.0.0.1'); await once(game, 'listening');
  const relay = attachUdpRelay(web);
  web.listen(0, '127.0.0.1'); await once(web, 'listening');
  const origin = 'http://127.0.0.1:' + web.address().port, ws = new WebSocket(origin.replace('http', 'ws') + '/udp', { headers: { origin } });
  await once(ws, 'open');
  const head = Buffer.from([127, 0, 0, 1, 0, 0]); head.writeUInt16BE(game.address().port, 4);
  for (let i = 0; i < 2; i++) ws.send(Buffer.concat([head, Buffer.alloc(5)]));
  for (let i = 0; i < 200 && relay.stats().packetsOut < 6; i++) await new Promise(r => setTimeout(r, 10));
  const text = createProblemReport(await sample({ gateway: relay.stats() }));
  const closed = once(ws, 'close'); ws.close(); await closed;
  for (const want of ['packetsToServer 2', 'bytesToServer 10', 'packetsFromServer 6', 'bytesFromServer 240']) assert.ok(text.includes('  ' + want + '\r\n'), want + '\n' + text);
  assert.doesNotMatch(text, /(?:packets|bytes)(?:In|Out)/);
});

test('the gateway tells loss counts as numbers only, and nothing when the relay has none', async t => {
  const root = mkdtempSync(join(tmpdir(), 'swg-report-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const d of ['app', 'game']) mkdirSync(join(root, d));
  writeFileSync(join(root, 'app/SwgClient.mjs'), 'export default async function SwgClient(){}\n');
  writeFileSync(join(root, 'app/SwgClient.wasm'), program(DATA));
  writeFileSync(join(root, 'game/client.cfg'), '.include "login.cfg"\n');
  const server = gateway({ host: '127.0.0.1', port: 41002 }, { status: async () => ({ ready: true, folder: join(root, 'game'), edition: 'historical' }) }, { native: { appDir: join(root, 'app') } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const at = 'http://127.0.0.1:' + server.address().port;
  const r = await fetch(at + '/native/udp-health.json');
  assert.equal(r.status, 200);
  for (const group of Object.values(await r.json())) for (const n of Object.values(group)) assert.equal(typeof n, 'number');
  // The files the report needs are served, the client with the build id.
  assert.equal((await fetch(at + '/native/native-report.mjs')).status, 200);
  assert.match((await reportWords({ program: at + '/native/SwgClient.wasm' })).build, /^[\w+-]{12}$/);
});
