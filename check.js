import { exchange } from './lib/exchange.js';
import { dockerTarget } from './lib/deployment.js';

const { host, port } = await dockerTarget();
const username = process.argv[2] === '--roster' ? process.argv[3] : undefined;
try {
  const result = await exchange({ host, port }, username ? { username } : null);
  if (username) {
    console.log('Received %d galaxies and %d characters.', result.galaxies.length, result.characters.length);
    for (const galaxy of result.galaxies) console.log('Galaxy %d is %s.', galaxy.id, galaxy.status);
  } else {
    console.log('LoginServer at %s:%d confirmed the handshake in %d ms.', host, port, result.latencyMs);
  }
} catch (error) {
  console.error('LoginServer check failed at %s:%d (%s).', host, port, error.code ?? 'unknown');
  process.exitCode = 1;
}
