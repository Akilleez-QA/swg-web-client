// Private Chromium control pipe. No debugging port or existing browser session.
export function controller(child) {
  const pending = new Map();
  let id = 0, buffer = '';
  child.stdio[4].setEncoding('utf8').on('data', data => {
    const parts = (buffer + data).split('\0');
    buffer = parts.pop();
    for (const part of parts) {
      const msg = JSON.parse(part);
      pending.get(msg.id)?.(msg);
    }
  });
  function fail(error) {
    for (const finish of pending.values()) finish({ error });
  }
  child.once('error', fail);
  child.stdio[3].on('error', fail);
  child.once('exit', () => fail(Error('Chromium exited')));
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (child.exitCode !== null) throw Error('Chromium exited');
    const n = ++id;
    const timer = setTimeout(() => pending.get(n)({ error: Error('timeout') }), 10000);
    pending.set(n, ({ result, error }) => {
      clearTimeout(timer);
      pending.delete(n);
      if (error) reject(Error(method + ': ' + error.message));
      else resolve(result);
    });
    child.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
  });
}
