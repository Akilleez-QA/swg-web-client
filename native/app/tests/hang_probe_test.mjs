// hang_probe_test.mjs (online-connect lane): offline check of app/online/dbg-loading/hang-probe.mjs in chromium-automation.
// A page starts two workers: one spins in spinForever(), one blocks in Atomics.wait. The probe must report the
// first paused in spinForever and the second paused in blockedWait (V8 services the pause inside Atomics.wait, so
// blocked threads report their stacks too). Exit 0 = pass.
import {chromium} from '${SWG_LAB}/evidence/cekis-web/node_modules/playwright-core/index.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {probeWorkers} from '../online/dbg-loading/hang-probe.mjs';
const spin = 'function spinForever(){let x=0;for(;;){x=(x+1)|0;}} onmessage=()=>spinForever();';
const block = 'onmessage=e=>{const a=new Int32Array(e.data);function blockedWait(){Atomics.wait(a,0,0);} blockedWait();};';
const html = `<script>const s=new SharedArrayBuffer(4);
const w1=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(spin)}]))); w1.postMessage(0);
const w2=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(block)}]))); w2.postMessage(s);</script>`;
const srv = createServer((q, r) => { r.writeHead(200, {'content-type': 'text/html', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp'}); r.end(html); });
srv.listen(0, '127.0.0.1'); await once(srv, 'listening');
const browser = await chromium.launch({headless: true, executablePath: '${HOME}/.local/bin/chromium-automation', env: {...process.env, CHROMIUM_AUTOMATION_GPU: '0'}});
let ok = false;
try {
  const page = await (await browser.newContext()).newPage();
  await page.goto('http://127.0.0.1:' + srv.address().port + '/');
  await new Promise(r => setTimeout(r, 1500));
  const w = await probeWorkers(page, {timeoutMs: 4000});
  console.log(JSON.stringify(w));
  const spun = w.find(x => x.state === 'paused' && (x.stack || []).includes('spinForever'));
  const blocked = w.find(x => x.state === 'paused' && (x.stack || []).includes('blockedWait'));
  ok = w.length === 2 && !!spun && !!blocked;
} finally { await browser.close(); srv.close(); }
console.log('hang_probe_test: ' + (ok ? 'PASS' : 'FAIL'));
process.exit(ok ? 0 : 1);
