import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { destination } from './destination.js';
import { join } from 'node:path';

// Server Manager owns Docker. The local preset still requires the expected
// username-only profile. A standalone client needs no server files.
const deployment = process.env.SWG_DEPLOYMENT;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const maxConfigBytes = 256 * 1024;
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

async function readRegularText(file, maxBytes = maxConfigBytes) {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.size > BigInt(maxBytes)) throw new Error('Invalid local deployment file.');
    const chunks = [];
    let total = 0;
    const block = Buffer.allocUnsafe(Math.min(16 * 1024, maxBytes + 1));
    while (true) {
      const { bytesRead } = await handle.read(block, 0, Math.min(block.length, maxBytes + 1 - total), null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) throw new Error('Local deployment file exceeds size limit.');
      chunks.push(Buffer.from(block.subarray(0, bytesRead)));
    }
    return utf8.decode(Buffer.concat(chunks, total));
  } finally {
    await handle.close();
  }
}

export async function dockerTarget(directory = deployment) {
  if (typeof directory !== 'string' || !directory || directory.includes('\0')) {
    throw new Error('Set SWG_DEPLOYMENT to use a local deployment.');
  }
  const ports = JSON.parse(await readRegularText(join(directory, 'ports.json')));
  if (!isPlainObject(ports) || !isPlainObject(ports.public_udp) ||
      !Array.isArray(ports.public_udp.login) || !Array.isArray(ports.public_udp.connection)) {
    throw new Error('Invalid Docker ports manifest.');
  }
  const port = ports.public_udp.login[0];
  const gamePort = ports.public_udp.connection[0];
  const cfg = await readRegularText(join(directory, 'runtime.cfg'));
  const loginSections = cfg.split(/^\s*\[/m).filter(section => /^LoginServer\]\s*$/im.test(section.split(/\r?\n/, 1)[0] ?? ''));
  if (loginSections.length !== 1) {
    throw new Error('Expected a local, password-free LoginServer in the Docker deployment.');
  }
  const lines = loginSections[0].split(/\r?\n/).slice(1);
  let sawValidate = false, sawSession = false;
  for (const raw of lines) {
    const match = /^\s*(validateStationKey|doSessionLogin)\s*=\s*(.*?)\s*$/i.exec(raw);
    if (!match) continue;
    const key = match[1].toLowerCase(), val = match[2].toLowerCase();
    if (val !== 'false') {
      throw new Error('Expected a local, password-free LoginServer in the Docker deployment.');
    }
    if (key === 'validatestationkey') sawValidate = true;
    if (key === 'dosessionlogin') sawSession = true;
  }
  if (!sawValidate || !sawSession) {
    throw new Error('Expected a local, password-free LoginServer in the Docker deployment.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Docker login port.');
  if (!Number.isInteger(gamePort) || gamePort < 1 || gamePort > 65535 || gamePort === port) {
    throw new Error('Invalid Docker ConnectionServer port.');
  }
  return { host: '127.0.0.1', port, gamePort };
}

export async function clientTarget(directory = deployment, preset = new URL('../server-address.json', import.meta.url)) {
  // A portable copy may include an IP and login port, never credentials.
  try {
    const saved = JSON.parse((await readRegularText(preset)).replace(/^\uFEFF/, ''));
    if (!isPlainObject(saved)) throw new Error('Invalid server preset.');
    return destination(null, saved);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  try {
    if (directory) return await dockerTarget(directory);
  } catch (error) {
    // Keep manual server selection available when local Docker is missing or incompatible.
    if (error?.code !== 'ENOENT' || process.env.SWG_DEPLOYMENT) {
      console.warn('Local Docker preset unavailable (%s). Enter a login server in the browser.', error?.code ?? 'error');
    }
  }
  return { host: '', port: '' };
}
