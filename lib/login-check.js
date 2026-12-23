import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { LoginError } from './login.js';
import { validHost, validPort } from '../public/endpoint.js';
import { confirmation, connect, encode, terminate } from './udp.js';

const MAX_TIMEOUT_MS = 2_147_483_647;

// Shake hands with a LoginServer and disconnect at once. No account name is sent and the database is never touched.
export async function checkLoginServer(target, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new LoginError('invalid');
  const { signal, timeoutMs = 3500 } = options;
  if (signal?.aborted) throw new LoginError('cancelled');
  if (!target || typeof target !== 'object' || !validHost(target.host) || !validPort(target.port)) {
    throw new LoginError('offline');
  }
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new LoginError('invalid');
  }
  const code = randomBytes(4).readUInt32BE();
  const hello = connect(code);
  const socket = createSocket('udp4');

  return new Promise((resolve, reject) => {
    const started = performance.now();
    let retry;
    let done = false;
    const timeout = setTimeout(() => finish(new LoginError('offline')), timeoutMs);
    const cancel = () => finish(new LoginError('cancelled'));
    const safeClose = () => { try { socket.close(); } catch { /* already closed */ } };
    const sayHello = () => {
      if (done) return;
      try { socket.send(hello); } catch { finish(new LoginError('offline')); }
    };

    function finish(error, session) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      clearInterval(retry);
      signal?.removeEventListener('abort', cancel);
      if (error) {
        safeClose();
        reject(error);
        return;
      }
      try { socket.send(encode(terminate(code), session), safeClose); }
      catch { safeClose(); }
      resolve({ latencyMs: Math.round(performance.now() - started) });
    }

    socket.on('error', () => finish(new LoginError('offline')));
    socket.on('message', packet => {
      if (done) return;
      try {
        const session = confirmation(packet, code);
        if (session) finish(null, session);
      } catch (error) {
        finish(error instanceof LoginError ? error : new LoginError('protocol'));
      }
    });
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      socket.connect(target.port, target.host, () => {
        sayHello();
        if (!done) retry = setInterval(sayHello, 1000);
      });
    } catch {
      finish(new LoginError('offline'));
    }
  });
}
