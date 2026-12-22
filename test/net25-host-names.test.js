import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { gateway } from '../server.js';
import { destination, resolveDestination } from '../lib/destination.js';
import { validHost, validHostName } from '../public/endpoint.js';

test('NET-25: validHostName accepts conventional DNS names and nothing else', () => {
  for (const ok of ['login.example.org', 'SWG.Example.com', 'a-b.example.net', 'login.example.org.', 'x1.y2.example'])
    assert.equal(validHostName(ok), true, ok);
  for (const bad of ['', 'localhost', '1.2.3.4', 'login', '-bad.example.org', 'bad-.example.org', 'a..b.org',
    'login.example.123', 'login_ex.example.org', 'http://login.example.org', 'login.example.org:44453',
    'a'.repeat(64) + '.org', ('a'.repeat(60) + '.').repeat(5) + 'org', ' login.example.org', null, 7])
    assert.equal(validHostName(bad), false, String(bad));
  // Numeric validation is unchanged.
  assert.equal(validHost('login.example.org'), false);
});

test('NET-25: destination accepts a name; resolveDestination turns it into one acceptable IPv4 address', async () => {
  assert.deepEqual(destination(null, { host: 'login.example.org', port: 44453 }), { host: 'login.example.org', port: 44453 });
  const calls = [];
  const lookup = async (name, opts) => { calls.push([name, opts]); return [{ address: '0.0.0.0' }, { address: '203.0.113.7' }, { address: '203.0.113.8' }]; };
  assert.deepEqual(await resolveDestination({ host: 'Login.Example.org.', port: 44453 }, lookup), { host: '203.0.113.7', port: 44453 });
  assert.deepEqual(calls, [['login.example.org', { family: 4, all: true }]]);
  // Numeric hosts are not looked up.
  assert.deepEqual(await resolveDestination({ host: '203.0.113.9', port: 1 }, () => assert.fail('no lookup')), { host: '203.0.113.9', port: 1 });
  // No acceptable answer, a failed lookup or a slow one all end as invalidServer.
  for (const bad of [
    async () => [{ address: '224.0.0.1' }, { address: '169.254.1.1' }, { address: '203.0.113.255' }],
    async () => { throw Object.assign(Error('ENOTFOUND'), { code: 'ENOTFOUND' }); },
    async () => [],
    () => new Promise(() => {}),
  ]) await assert.rejects(resolveDestination({ host: 'login.example.org', port: 1 }, bad, 50), { code: 'invalidServer' });
  await assert.rejects(resolveDestination({ host: 'not a name', port: 1 }, async () => []), { code: 'invalidServer' });
});

test('NET-25: the gateway resolves a typed host name before the login exchange', async t => {
  const names = [];
  const server = gateway({ host: '', port: '' }, undefined, {
    resolveHost: async name => { names.push(name); return [{ address: '224.0.0.9' }]; },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const r = await fetch(origin + '/api/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
    body: JSON.stringify({ server: { host: 'login.example.org', port: 44453 } }),
  });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { error: 'invalidServer' });
  assert.deepEqual(names, ['login.example.org']);
});
