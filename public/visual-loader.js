// The world stream holds one HTTP/1.1 connection for the entire session.
// Leave capacity for input and logout even when the scene has many objects.
const concurrency = 3;
export const priority = { room: 0, player: 1, adjacent: 2, actor: 3, prop: 4 };

export function visualLoader(signal, request = fetch) {
  const waiting = [];
  let active = 0;
  if (!signal.aborted) {
    signal.addEventListener('abort', () => {
      for (const job of waiting.splice(0)) job.reject(signal.reason);
    }, { once: true });
  }

  async function read({ key, format }) {
    // Start the deadline when dispatched, and keep the slot until the body
    // has arrived. A model releases its slot before requesting its textures.
    const response = await request('/api/visual', {
      method: 'POST',
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    if (!response.ok || (response.status !== undefined && response.status !== 200)) {
      try { await response.body?.cancel?.(); } catch {}
      throw Error('Asset unavailable');
    }
    if (format !== 'texture') {
      const rawType = response.headers?.get?.('content-type');
      if (typeof rawType === 'string' && rawType.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        try { await response.body?.cancel?.(); } catch {}
        throw Error('Asset unavailable');
      }
    }
    return format === 'texture' ? response.arrayBuffer() : response.json();
  }

  function pump() {
    while (!signal.aborted && active < concurrency && waiting.length) {
      const job = waiting.shift();
      active++;
      read(job).then(job.resolve, job.reject).finally(() => {
        active--;
        pump();
      });
    }
  }

  return (key, format, rank) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    waiting.push({ key, format, rank, resolve, reject });
    waiting.sort((a, b) => a.rank - b.rank);
    pump();
  });
}

// Offline HD interiors can become walkable before nearby models are present.
// Count each scene node independently, even when two guards share one asset.
export function previewSubjects(signal, anchor, player, actors) {
  if (signal.aborted) return { refresh() {}, start: () => () => {} };
  const note = anchor.ownerDocument.createElement('span');
  note.setAttribute('role', 'status');
  anchor.after(note);
  const states = new WeakMap();
  let visible = false;
  function refresh(show = visible) {
    if (signal.aborted) return;
    visible = show;
    let pending = 0, unavailable = 0;
    function count(node) {
      if (!node || (typeof node !== 'object' && typeof node !== 'function')) return;
      const state = states.get(node);
      if (state?.pending) pending++;
      else if (state?.failed) unavailable++;
    }
    if (show) {
      count(player);
      if (actors?.values) {
        for (const actor of actors.values()) count(actor);
      }
    }
    const parts = [];
    if (pending) parts.push('Loading ' + pending + ' nearby model' + (pending === 1 ? '' : 's') + '…');
    if (unavailable) parts.push(unavailable + ' model' + (unavailable === 1 ? '' : 's') + ' unavailable');
    const text = parts.join(' · ');
    if (note.textContent !== text) note.textContent = text;
  }
  signal.addEventListener('abort', () => note.remove(), { once: true });
  return {
    refresh,
    start(node) {
      if (!node || (typeof node !== 'object' && typeof node !== 'function')) return () => {};
      const state = { pending: true };
      states.set(node, state);
      refresh();
      return success => {
        if (signal.aborted || states.get(node) !== state || !state.pending) return;
        state.pending = false;
        state.failed = !success;
        refresh();
      };
    },
  };
}
