import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gateway } from '../server.js';

function startGateway(opts = {}) {
  const srv = gateway(opts.defaults ?? { host: '', port: '' }, undefined, { previewOnly: Boolean(opts.previewOnly) });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({
        server: srv,
        port: addr.port,
        origin: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => srv.close(() => r())),
      });
    });
  });
}

function rawRequest(port, method, path, headers = {}, body = undefined) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('GET and POST /api/parity return 404 in previewOnly mode', async () => {
  const gw = await startGateway({ previewOnly: true });
  try {
    const getRes = await rawRequest(gw.port, 'GET', '/api/parity');
    assert.equal(getRes.status, 404);
    assert.deepEqual(JSON.parse(getRes.body), { error: 'missing' });

    const postRes = await rawRequest(
      gw.port,
      'POST',
      '/api/parity',
      { Origin: gw.origin, 'Content-Type': 'application/json' },
      JSON.stringify({ kind: 'snapshot' }),
    );
    assert.equal(postRes.status, 404);
    assert.deepEqual(JSON.parse(postRes.body), { error: 'missing' });
  } finally {
    await gw.close();
  }
});

test('/api/parity enforces session auth, origin, fetch-site, duplicate header, and method guards', async () => {
  const gw = await startGateway({ previewOnly: false });
  try {
    const unauth = await rawRequest(gw.port, 'GET', '/api/parity');
    assert.equal(unauth.status, 403);
    assert.deepEqual(JSON.parse(unauth.body), { error: 'session' });

    const crossSite = await rawRequest(gw.port, 'GET', '/api/parity', { 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    assert.deepEqual(JSON.parse(crossSite.body), { error: 'origin' });

    const badOrigin = await rawRequest(
      gw.port,
      'POST',
      '/api/parity',
      { Origin: 'http://evil.invalid', 'Content-Type': 'application/json' },
      JSON.stringify({ kind: 'snapshot' }),
    );
    assert.equal(badOrigin.status, 403);
    assert.deepEqual(JSON.parse(badOrigin.body), { error: 'origin' });

    const dupHeader = await rawRequest(
      gw.port,
      'GET',
      '/api/parity',
      { 'X-World-Session': ['a', 'b'] },
    );
    assert.equal(dupHeader.status, 400);
    assert.deepEqual(JSON.parse(dupHeader.body), { error: 'invalid' });

    const badMethod = await rawRequest(gw.port, 'DELETE', '/api/parity');
    assert.equal(badMethod.status, 404);
    assert.deepEqual(JSON.parse(badMethod.body), { error: 'missing' });
  } finally {
    await gw.close();
  }
});

test('server serves all 42 tracked /parity-*.js static routes as text/javascript', async () => {
  const routes = [
    '/parity-audio-fx.js',
    '/parity-avatar-create.js',
    '/parity-bazaar-vendor.js',
    '/parity-buff-cooldown-hud.js',
    '/parity-character.js',
    '/parity-chat-tabs.js',
    '/parity-collections-badges.js',
    '/parity-combat.js',
    '/parity-crafting-bench.js',
    '/parity-droid-pet.js',
    '/parity-economy.js',
    '/parity-entertainer-medic.js',
    '/parity-examine-tooltip.js',
    '/parity-expertise-builder.js',
    '/parity-galaxy.js',
    '/parity-group-loot.js',
    '/parity-guild-city-gcw.js',
    '/parity-harvester-factory.js',
    '/parity-holocron-tutorial.js',
    '/parity-housing-structures.js',
    '/parity-hud.js',
    '/parity-incubator-beast.js',
    '/parity-interaction.js',
    '/parity-inventory-paperdoll.js',
    '/parity-jtl-shipyard.js',
    '/parity-macros-hotbars.js',
    '/parity-mail-browser.js',
    '/parity-minimap-canvas.js',
    '/parity-mount.js',
    '/parity-npc-conversation.js',
    '/parity-options-keybinds.js',
    '/parity-projectiles-events.js',
    '/parity-quest-tracker.js',
    '/parity-radial-context.js',
    '/parity-session-lifecycle.js',
    '/parity-shell.js',
    '/parity-shortcuts.js',
    '/parity-space.js',
    '/parity-sui-forms-engine.js',
    '/parity-ticket-travel-map.js',
    '/parity-waypoints-pathing.js',
    '/parity-world-env.js',
  ];
  const gw = await startGateway({ previewOnly: true });
  try {
    for (const route of routes) {
      const res = await rawRequest(gw.port, 'GET', route);
      assert.equal(res.status, 200, `${route} expected 200, got ${res.status}`);
      assert.equal(res.headers['content-type'], 'text/javascript', `${route} content-type`);
      assert.ok(res.body.length > 0, `${route} body empty`);
    }
  } finally {
    await gw.close();
  }
});
