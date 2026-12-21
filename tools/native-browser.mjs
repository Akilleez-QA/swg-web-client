// Private Chromium control pipe. No debugging port or existing browser session.
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

export function controller(child) {
  const pending = new Map();
  let id = 0, buffer = '', closed = false;
  function fail(error) {
    for (const finish of [...pending.values()]) finish({ error });
  }
  child.stdio[4].setEncoding('utf8').on('data', data => {
    const next = buffer + data;
    if (Buffer.byteLength(next, 'utf8') > MAX_BUFFER_BYTES) {
      buffer = '';
      fail(Error('Chromium control message exceeded limit'));
      return;
    }
    const parts = next.split('\0');
    buffer = parts.pop();
    for (const part of parts) {
      if (!part) continue;
      let msg;
      try { msg = JSON.parse(part); }
      catch (err) { fail(err); return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
        fail(Error('Malformed Chromium control message'));
        return;
      }
      if (Object.hasOwn(msg, 'id')) pending.get(msg.id)?.(msg);
    }
  });
  child.once('error', error => { closed = true; fail(error); });
  child.stdio[3].on('error', fail);
  child.stdio[4].on('error', fail);
  child.once('exit', () => { closed = true; fail(Error('Chromium exited')); });
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (closed || child.exitCode !== null || (child.signalCode !== null && child.signalCode !== undefined)) throw Error('Chromium exited');
    const n = ++id;
    const timer = setTimeout(() => pending.get(n)?.({ error: Error('timeout') }), 10000);
    timer.unref?.();
    pending.set(n, ({ result, error }) => {
      clearTimeout(timer);
      pending.delete(n);
      if (error) reject(Error(method + ': ' + error.message));
      else resolve(result);
    });
    try {
      child.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
    } catch (err) {
      pending.get(n)?.({ error: err });
    }
  });
}
