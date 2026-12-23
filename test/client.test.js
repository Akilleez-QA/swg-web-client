import test from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { gateway } from '../server.js';
import { clientTarget, dockerTarget } from '../lib/deployment.js';
import { destination } from '../lib/destination.js';
import { checkLoginServer } from '../lib/login-check.js';
import { LoginChannel, confirmation, connect, decode, encode } from '../lib/udp.js';

const hex = text => Buffer.from(text.replaceAll(' ', ''), 'hex');
const cat = (...parts) => Buffer.concat(parts);
const le = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const text = s => cat(Buffer.of(Buffer.byteLength(s), 0), Buffer.from(s));
const loginBytes = hex('0400 961f1341 0500 50696c6f74 0000 0e00 32303130303232352d31373a3433');
const alex = 'Álex 漢字';
const avatars = cat(hex('0200 7445ea65'), le(1), le(alex.length), Buffer.from(alex, 'utf16le'),
  le(0x060e51d5), hex('0100000000002000'), le(7), le(1));
const reply = hex('0002 12345678 abcd0123 02 0104 000001f0');
const session = confirmation(reply, 0x12345678);
const local = '127.0.0.1';

test('browser controls have unique IDs, distinct from their SVG symbols', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, id] of html.matchAll(/<use href="#([^"]+)"/g)) {
    assert.ok(html.includes('<symbol id="' + id + '"'), id);
  }
  for (const file of ['client.js']) {
    const js = await readFile(new URL('../public/' + file, import.meta.url), 'utf8');
    for (const [, id] of js.matchAll(/(?:\$|listen)\('([^']+)'[,)]/g)) assert.ok(ids.includes(id), id);
  }
});

test('only password-free local LoginServer settings enable the Docker preset', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'swg-client-test-'));
  const manifest = join(dir, 'ports.json');
  const runtime = join(dir, 'runtime.cfg');
  t.after(async () => {
    await Promise.all([unlink(manifest), unlink(runtime)]);
    await rmdir(dir);
  });
  const ports = { public_udp: { login: [49153], connection: [49154] } };
  await writeFile(manifest, JSON.stringify(ports));
  const config = async (station, session) => {
    await writeFile(runtime, [
      '[LoginServer]', 'validateStationKey=' + station, 'doSessionLogin=' + session,
      '[ConnectionServer]', 'validateStationKey=false', 'doSessionLogin=false',
    ].join('\r\n'));
    return dockerTarget(dir);
  };
  assert.deepEqual(await config(false, false), { host: local, port: 49153, gamePort: 49154 });
  for (const [station, session] of [[true, false], [false, true], [true, true], [false, '']]) {
    await assert.rejects(config(station, session), /password-free LoginServer/);
  }
  ports.public_udp.connection[0] = 49153;
  await writeFile(manifest, JSON.stringify(ports));
  await assert.rejects(config(false, false), /ConnectionServer port/);
});

test('portable startup needs no Docker files or local accounts and rejects a malformed preset', async t=>{
  const dir = await mkdtemp(join(tmpdir(), 'swg-preset-'));
  const preset=join(dir,'server-address.json');
  t.after(async()=>{ await unlink(preset); await rmdir(dir); });
  if (!process.env.SWG_DEPLOYMENT) assert.deepEqual(await clientTarget(dir,preset), {host:'',port:''});
  const remote={host:'192.0.2.10',port:49153};
  await writeFile(preset,'\uFEFF' + JSON.stringify(remote));
  assert.deepEqual(await clientTarget(dir,preset),remote);
  await writeFile(preset,JSON.stringify({...remote,username:'unknown'}));
  await assert.rejects(clientTarget(dir,preset),{code:'invalidServer'});
});

test('select a server independently of the local deployment, retaining the local game port check',()=>{
  const localTarget={host:local,port:49153,gamePort:49154};
  assert.equal(destination(localTarget,{host:local,port:49153}),localTarget);
  for (const host of ['192.0.2.10','198.51.100.10','203.0.113.9']) {
    const requested={host,port:55888};
    assert.deepEqual(destination(localTarget,requested),requested);
    assert.equal(destination(localTarget,requested).gamePort,undefined);
  }
  assert.equal(localTarget.gamePort,49154);
});

test('wrong confirmation codes are ignored and unsupported profiles fail closed', () => {
  assert.deepEqual(connect(0x12345678), hex('0001 00000002 12345678 000001f0'));
  assert.equal(confirmation(reply, 3), undefined);
  assert.equal(confirmation(reply.subarray(0, 15), 0x12345678), undefined);
  const invalid = Buffer.from(reply);
  invalid[11] = 3;
  assert.throws(() => confirmation(invalid, 0x12345678), { code: 'protocol' });
});

test('all negotiated CRC widths and both server encodings work, bad CRCs are dropped', () => {
  for (const method of [0, 0x0104]) {
    for (let i = 0; i <= 4; i++) {
      const ack = Buffer.from(reply);
      ack[10] = i;
      ack.writeUInt16BE(method, 11);
      const config = confirmation(ack, 0x12345678);
      for (const payload of [hex('00150000'), cat(hex('00090000'), loginBytes)]) {
        const wire = encode(payload, config);
        assert.deepEqual(decode(wire, config), payload);
        if (i) {
          wire[2] ^= 1;
          assert.equal(decode(wire, config), undefined);
        }
      }
    }
  }
});

// Independent server-side encoding. XOR little-endian words byte by byte,
// then checksum the seed and datagram together instead of using the client codec.
function serverPacket(raw, compress = false) {
  const seed = hex('2301cdab');
  const payload = raw.subarray(2);
  const encoded = cat(raw.subarray(0, 2), compress ? deflateSync(payload) : payload, Buffer.of(+compress));
  let pos = 2;
  while (pos + 4 <= encoded.length) {
    for (let i = 0; i < 4; i++) seed[i] = encoded[pos + i] ^= seed[i];
    pos += 4;
  }
  while (pos < encoded.length) encoded[pos++] ^= seed[0];
  const crc = crc32(cat(hex('2301cdab'), encoded));
  return cat(encoded, Buffer.of(crc >>> 8, crc));
}

test('independent zlib and XOR frames decode, corrupt and oversized frames fail', () => {
  const raw = cat(hex('00090000'), Buffer.alloc(320, 4));
  assert.deepEqual(decode(serverPacket(raw, true), session), raw);
  assert.throws(() => decode(serverPacket(cat(hex('00090000'), Buffer.alloc(800)), true), session));
  assert.deepEqual(encode(cat(hex('00090000'), loginBytes), session), serverPacket(cat(hex('00090000'), loginBytes)));
});

test('reordered fragments, duplicates, one-byte multi and extended group sizes', () => {
  const received = [];
  const sent = [];
  const channel = new LoginChannel(b => sent.push(b.toString('hex')), b => received.push(b));
  const message = cat(hex('00090000 0019 ff0100'), Buffer.alloc(256, 3));
  channel.process(message);
  const last = cat(hex('000d0002'), avatars.subarray(4));
  channel.process(last);
  channel.process(cat(hex('000d0001 000000'), Buffer.of(avatars.length), avatars.subarray(0, 4)));
  channel.process(last);
  channel.process(hex('0003 04 00150000 04 00110000'));
  assert.deepEqual(sent, ['00150000', '00110002', '00150002', '00150002']);
  assert.deepEqual(received, [Buffer.alloc(256, 3), avatars]);
  assert.equal(channel.acknowledged, true);
});

test('rejects invalid packet nesting and excessive reassembly lengths', () => {
  for (const data of ['0003 05 0001', '0019 00', '000d0000 ffffffff 01', '00090000 00090000 0102']) {
    const channel = new LoginChannel(() => {}, () => {});
    assert.throws(() => channel.process(hex(data)), { code: 'protocol' });
  }
});

async function fixture(t) {
  const peer = createSocket('udp4');
  peer.bind(0, local);
  await once(peer, 'listening');
  t.after(() => peer.close());
  return { peer, target: { host: local, port: peer.address().port } };
}

async function httpFixture(t, target) {
  // Isolate transport tests from the playing PC's game installation.
  const server = gateway(target, { status: () => ({ ready: true }) });
  server.listen(0, local);
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (data, origin = base, path = 'check') => fetch(base + '/api/' + path, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return { base, post };
}

test('connection check sends only a handshake and disconnect, no account', async t => {
  const { peer, target } = await fixture(t);
  const seen = [];
  const stopped = Promise.withResolvers();
  peer.on('message', (wire, info) => {
    seen.push(wire[1]);
    if (wire[1] === 1) peer.send(cat(hex('0002'), wire.subarray(6, 10), reply.subarray(6)), info.port, info.address);
    if (wire[1] === 5) stopped.resolve();
  });
  const response = await checkLoginServer(target);
  assert.ok(response.latencyMs >= 0);
  await Promise.race([stopped.promise, delay(1000, null, { ref: false })]);
  assert.deepEqual(seen, [1, 5]);
});

test('custom checks stay on the selected UDP service without changing the preset', async t => {
  const preset = await fixture(t);
  const { peer, target } = await fixture(t);
  let presetUsed = false;
  preset.peer.on('message', () => { presetUsed = true; });
  const { base, post } = await httpFixture(t, preset.target);
  const seen = [];
  peer.on('message', (wire, info) => {
    seen.push(wire[1]);
    if (wire[1] === 1) peer.send(cat(hex('0002'), wire.subarray(6, 10), reply.subarray(6)), info.port, info.address);
  });
  const response = await post({ target });
  assert.equal(response.status, 200);
  assert.ok((await response.json()).latencyMs >= 0);
  assert.equal(seen[0], 1);
  assert.equal(presetUsed, false);
  assert.deepEqual(await (await fetch(base + '/api/target')).json(), preset.target);
});

test('manual mode requires an explicit, valid IPv4 login server for all connection requests', async t => {
  const { base, post } = await httpFixture(t);
  assert.deepEqual(await (await fetch(base + '/api/target')).json(), { host: '', port: '' });
  const invalid = [
    undefined, null, {}, { host: local, port: 49153, gamePort: 49154 },
    ...['', 'localhost', '127.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '1.2.3.256', '10.00.0.1',
      '127.0.0.1:49153', 'https://127.0.0.1', ['127.0.0.1']].map(host => ({ host, port: 49153 })),
    ...[0, -1, 65536, '123', 1.5, null].map(port => ({ host: local, port })),
  ];
  for (const target of invalid) {
    const response = await post({ target });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalidServer' });
  }
});

test('local API rejects cross-origin requests, excessive data, account details and invalid server selections', async t => {
  const { peer, target } = await fixture(t);
  let sent = false;
  peer.on('message', () => { sent = true; });
  const { base, post } = await httpFixture(t, target);
  assert.equal((await post({ target }, 'https://example.invalid')).status, 403);
  for (const extra of [{ note: 'a'.repeat(2100) }, { password: 'unused' }, { username: 'Pilot' }, { port: 1 }, { server: target }]) {
    assert.equal((await post({ target, ...extra })).status, 400);
  }
  for (const server of [null, {}, {host:local,port:target.port,gamePort:1},
    ...['localhost','http://127.0.0.1','0.0.0.0','224.0.0.1','169.254.1.1','255.255.255.255','::1'].map(host=>({host,port:49153})),
    ...[0,-1,1.5,65536,'49153'].map(port=>({host:local,port}))]) {
    assert.equal((await post({target:server})).status,400);
  }
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const path of ['/server.js', '/world.js', '/three.module.js']) assert.equal((await fetch(base + path)).status, 404);
  for (const path of ['login', 'enter', 'action', 'visual', 'preview']) assert.equal((await post({ target }, base, path)).status, 404);
  assert.equal(sent, false);
});

test('silent peers and cancelled requests release the socket', async t => {
  const { target } = await fixture(t);
  await assert.rejects(checkLoginServer(target, { timeoutMs: 80 }), { code: 'offline' });
  const controller = new AbortController();
  const operation = checkLoginServer(target, { signal: controller.signal });
  controller.abort();
  await assert.rejects(operation, { code: 'cancelled' });
});
