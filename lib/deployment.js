import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Server Manager owns Docker. Offer its preset only for a verified local profile.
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
