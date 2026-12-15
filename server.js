import manifest from './package.json' with { type: 'json' };
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dockerTarget } from './lib/deployment.js';
import { pathToFileURL } from 'node:url';
import { LoginError } from './lib/login.js';
import { exchange } from './lib/exchange.js';
import { World } from './lib/world.js';
import { VisualAssets } from './lib/visual-assets.js';
import { previewScene } from './lib/scene.js';
import { validHost, validPort } from './public/endpoint.js';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css']],
  ['/client.js', ['client.js', 'text/javascript']],
  ['/endpoint.js', ['endpoint.js', 'text/javascript']],
  ['/world.js', ['world.js', 'text/javascript']],
  ['/world.css', ['world.css', 'text/css']],
  ['/inventory.css', ['inventory.css', 'text/css']],
  ['/inventory.js', ['inventory.js', 'text/javascript']],
  ['/packing.js', ['packing.js', 'text/javascript']],
  ['/portrait.js', ['portrait.js', 'text/javascript']],
  ['/panels.js', ['panels.js', 'text/javascript']],
  ['/conversation.js', ['conversation.js', 'text/javascript']],
  ['/preview-dialogues.js', ['preview-dialogues.js', 'text/javascript']],
  ['/panels.css', ['panels.css', 'text/css']],
  ['/targeting.js', ['targeting.js', 'text/javascript']],
  ['/examine.js', ['examine.js', 'text/javascript']],
  ['/controls.js', ['controls.js', 'text/javascript']],
  ['/radial.js', ['radial.js', 'text/javascript']],
  ['/interactions.css', ['interactions.css', 'text/css']],
  ['/viewport.js', ['viewport.js', 'text/javascript']],
  ['/rig.js', ['rig.js', 'text/javascript']],
  ['/motion.js', ['motion.js', 'text/javascript']],
  ['/navigation.js', ['navigation.js', 'text/javascript']],
  ['/visual-loader.js', ['visual-loader.js', 'text/javascript']],
  ['/dds.js', ['dds.js', 'text/javascript']],
  ['/three.module.js', ['../node_modules/three/build/three.module.js', 'text/javascript']],
  ['/three.core.js', ['../node_modules/three/build/three.core.js', 'text/javascript']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
  ['/spaceport.png', ['spaceport.png', 'image/png']],
]);

async function readBody(req, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw new LoginError('invalid');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new LoginError('invalid');
  }
}

function streamWorld(res, ticket, target, release, assets) {
  const key = randomUUID();
  let heartbeat;
  function emit(event) {
    if (res.destroyed || res.writableEnded) return;
    if (res.writableLength > 1024 * 1024) return res.destroy();
    res.write(JSON.stringify(event) + '\n');
  }
  const world = new World(ticket, emit, reason => {
    clearInterval(heartbeat);
    release();
    emit({ type: 'end', reason });
    res.end();
  }, assets);
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'X-World-Session': key,
    'X-Accel-Buffering': 'no',
  });
  res.on('close', () => world.close());
  heartbeat = setInterval(() => emit({ type: 'heartbeat' }), 10000);
  try { world.start(target); }
  catch { world.close('gameOffline'); return; }
  return { key, world };
}

function loginTarget(selected, preset) {
  if (selected === undefined && preset) return preset;
  if (!selected || Object.keys(selected).length !== 2 || !validHost(selected.host) || !validPort(selected.port)) {
    throw new LoginError('invalidServer');
  }
  const { host, port } = selected;
  // Preserve the local deployment's game port check even for a manually typed address.
  return host === preset?.host && port === preset.port ? preset : { host, port };
}

export function gateway(preset, assets) {
  if (preset && (preset.host !== '127.0.0.1' || !validPort(preset.port))) throw new Error('Invalid SWG login target.');
  let busy = false;
  let active;
  const server = createServer(async (req, res) => {
    const local = '127.0.0.1:' + server.address().port;
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.host !== local) return json(403, { error: 'origin' });
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    try {
      if (req.method === 'GET' && files.has(req.url)) {
        const [file, type] = files.get(req.url);
        const data = await readFile(new URL('./public/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': type });
        return res.end(data);
      }
      if (req.method === 'GET' && req.url === '/api/target') return json(200, preset ?? { host: '', port: '' });
      if (req.method !== 'POST' || !['/api/check', '/api/login', '/api/enter', '/api/action', '/api/visual', '/api/preview'].includes(req.url)) {
        return json(404, { error: 'missing' });
      }
      if (req.headers.origin !== 'http://' + local ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return json(403, { error: 'origin' });
      }
      const data = await readBody(req, req.url === '/api/action' ? 12288 : 2048);
      if (req.url === '/api/preview') {
        if (!assets) throw new LoginError('noScene');
        return json(200, previewScene(assets, data.room));
      }
      if (req.url === '/api/visual') {
        const resource = await assets?.resource(data.key);
        if (res.destroyed) return;
        if (!resource) return json(404, { error: 'missing' });
        if (resource.encoding) res.setHeader('Content-Encoding', resource.encoding);
        res.writeHead(200, { 'Content-Type': resource.type, 'Content-Length': resource.bytes.length });
        return res.end(resource.bytes);
      }
      if (req.url === '/api/action') {
        if (!active || req.headers['x-world-session'] !== active.key) return json(403, { error: 'session' });
        return json(200, await active.world.action(data));
      }
      if (active && req.url !== '/api/check') return json(409, { error: 'inWorld' });
      if (busy) return json(409, { error: 'busy' });
      const { target: selected, ...params } = data;
      const target = loginTarget(selected, preset);
      if (req.url === '/api/check' && Object.keys(params).length) throw new LoginError('invalid');
      busy = true;
      try {
        if (req.url === '/api/enter') {
          const { id, galaxyId, ...credentials } = params;
          if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) || !Number.isInteger(galaxyId)) {
            throw new LoginError('character');
          }
          const ticket = await exchange(target, credentials, { signal: controller.signal, selection: { id, galaxyId } });
          if (controller.signal.aborted) return ticket.token.fill(0);
          active = streamWorld(res, ticket, { ...target, gamePort: ticket.gamePort }, () => { active = undefined; }, assets);
          return;
        }
        const result = await exchange(target, req.url === '/api/login' ? params : null,
          { signal: controller.signal });
        json(200, result);
      } finally {
        busy = false;
      }
    } catch (error) {
      const code = error instanceof LoginError ? error.code : 'internal';
      const status = { invalid: 400, invalidServer: 400, invalidMessage: 400, recipient: 400, letter: 400, notReady: 409,
        target: 409, invalidResponse: 400, range: 409, expired: 409, cooldown: 409, direction: 400, clock: 409, noFloor: 409, busy: 409, character: 403, rejected: 401,
        offline: 504, incomplete: 504, internal: 500 }[code] ?? 502;
      if (!res.destroyed) json(status, { error: code });
    }
  });
  server.requestTimeout = 15000;
  server.on('close', () => assets?.close?.());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = await dockerTarget().catch(error => {
    console.warn('Local Docker preset unavailable (%s). Enter a login server in the browser.', error.code ?? error.message);
  });
  const webPort = Number(process.env.SWG_WEB_PORT || manifest.config.webPort);
  if (!validPort(webPort)) throw new Error('Invalid SWG_WEB_PORT.');
  const server = gateway(target, new VisualAssets());
  server.on('error', error => {
    console.error('Cannot open the local web client on port %d (%s).', webPort, error.code);
    process.exitCode = 1;
  });
  server.listen(webPort, '127.0.0.1', () => {
    console.log('SWG Web Client   http://127.0.0.1:%d/', webPort);
    if (target) {
      console.log('LoginServer      %s:%d   (UDP)', target.host, target.port);
      console.log('ConnectionServer %s:%d   (UDP)', target.host, target.gamePort);
    }
    console.log('Press Ctrl+C to stop.');
  });
}
