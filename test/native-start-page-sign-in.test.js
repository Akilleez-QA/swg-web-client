// The start page hands one sign-in to the native client through the gateway's memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateway } from '../server.js';
import { launchText } from '../public/native/boot.mjs';

async function start(t, native = true) {
  const appDir = mkdtempSync(join(tmpdir(), 'swg-sign-in-'));
  writeFileSync(join(appDir, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
  const srv = gateway({ host: '', port: '' }, { status: async () => ({ ready: false }) }, native ? { native: { appDir, present: 'canvas' } } : {});
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  t.after(() => { srv.closeAllConnections(); srv.close(); rmSync(appDir, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + srv.address().port;
  const post = async (body, from = origin) => {
    const r = await fetch(origin + '/api/native-sign-in', { method: 'POST', body: JSON.stringify(body),
      headers: { Origin: from, 'Content-Type': 'application/json' } });
    return { status: r.status, body: await r.json() };
  };
  return { origin, post };
}

test('a sign-in is handed over once and only to this page', async t => {
  const { origin, post } = await start(t);
  assert.equal((await (await fetch(origin + '/api/target')).json()).native, '/native/');
  assert.deepEqual((await post({ take: true })).body, {});
  assert.equal((await post({ username: 'Pilot', password: 'a b' })).status, 200);
  assert.equal((await post({ take: true }, 'http://example.invalid')).status, 403);
  assert.deepEqual((await post({ take: true })).body, { username: 'Pilot', password: 'a b' });
  assert.deepEqual((await post({ take: true })).body, {});
  for (const bad of [{ username: '', password: '' }, { username: 'a\nb', password: '' }, { username: 'a' }, { username: 'a', password: 'x'.repeat(129) }])
    assert.equal((await post(bad)).status, 400);
  assert.deepEqual((await post({ take: true })).body, {});
});

test('without the native client there is no hand-over', async t => {
  const { origin, post } = await start(t, false);
  assert.equal((await (await fetch(origin + '/api/target')).json()).native, undefined);
  assert.equal((await post({ take: true })).status, 404);
});

test('the client signs in by itself only when the settings file can hold the values exactly', () => {
  const { signInCfg } = launchText;
  assert.equal(signInCfg({ username: 'Pilot', password: 'a #;&b' }),
    '[ClientGame]\n\tloginClientID="Pilot"\n\tloginClientPassword="a #;&b"\n\tautoConnectToLoginServer=true\n');
  assert.match(signInCfg({ username: 'Pilot', password: '' }), /loginClientPassword=""\n\tautoConnectToLoginServer=true/);
  // A quote cannot be written: the game's own sign-in screen opens with the name filled in.
  for (const password of ['a"b', 'a\nb', 'caf\u00e9', undefined])
    assert.equal(signInCfg({ username: 'Pilot', password }), '[ClientGame]\n\tloginClientID="Pilot"\n');
  assert.equal(signInCfg({ username: 'a"\n[X]', password: '' }), null);
  assert.equal(signInCfg({}), null);
});
