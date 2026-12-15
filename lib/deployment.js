import { readFile } from 'node:fs/promises';
import { destination } from './destination.js';
import { join } from 'node:path';

// Server Manager owns Docker. The local preset still requires the expected
// username-only profile. A standalone client needs no server files.
const deployment = process.env.SWG_DEPLOYMENT;

export async function dockerTarget(directory = deployment) {
  if (!directory) throw new Error('Set SWG_DEPLOYMENT to use a local deployment.');
  const ports = JSON.parse(await readFile(join(directory, 'ports.json'), 'utf8'));
  const port = ports.public_udp?.login?.[0];
  const gamePort = ports.public_udp?.connection?.[0];
  const cfg = await readFile(join(directory, 'runtime.cfg'), 'utf8');
  const login = cfg.split(/^\s*\[/m).find(section => /^LoginServer\]\s*$/im.test(section));
  if (!login || !/^validateStationKey\s*=\s*false\s*$/im.test(login) ||
      !/^doSessionLogin\s*=\s*false\s*$/im.test(login)) {
    throw new Error('Expected a local, password-free LoginServer in the Docker deployment.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Docker login port.');
  if (!Number.isInteger(gamePort) || gamePort < 1 || gamePort > 65535 || gamePort === port) {
    throw new Error('Invalid Docker ConnectionServer port.');
  }
  return { host: '127.0.0.1', port, gamePort };
}

// Set these before the asset worker starts so both threads read the same installation.
export async function loadGameFolders(file = new URL('../game-folders.json', import.meta.url)) {
  let folders;
  try {
    folders = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (typeof folders?.client === 'string' && folders.client) process.env.SWG_CLIENT = folders.client;
  if (typeof folders?.clientdata === 'string' && folders.clientdata) process.env.SWG_CLIENT_DATA = folders.clientdata;
}

export async function clientTarget(directory = deployment, preset = new URL('../server-address.json', import.meta.url)) {
  // A portable copy may include an IP and login port, never credentials.
  try {
    const saved = JSON.parse((await readFile(preset, 'utf8')).replace(/^\uFEFF/, ''));
    return destination(null, saved);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    if (directory) return await dockerTarget(directory);
  } catch (error) {
    // Keep manual server selection available when local Docker is missing or incompatible.
    if (error.code !== 'ENOENT' || process.env.SWG_DEPLOYMENT) {
      console.warn('Local Docker preset unavailable (%s). Enter a login server in the browser.', error.code ?? error.message);
    }
  }
  return { host: '', port: '' };
}
