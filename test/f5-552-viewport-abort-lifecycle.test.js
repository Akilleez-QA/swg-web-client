import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const REPO_ROOT = process.env.F5_552_REPO
  ? resolve(process.env.F5_552_REPO)
  : resolve(fileURLToPath(new URL('..', import.meta.url)));

function makeElement(tag = 'div', id = '', opts = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const classList = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    open: false,
    readOnly: false,
    inert: false,
    checked: false,
    value: '',
    valueAsNumber: 1080,
    textContent: '',
    title: '',
    className: '',
    type: '',
    placeholder: '',
    required: false,
    autocomplete: '',
    maxLength: 0,
    scrollTop: 0,
    scrollHeight: 0,
    clientWidth: 800,
    clientHeight: 600,
    tabIndex: 0,
    isConnected: true,
    dataset: {},
    style: {},
    children: [],
    classList: {
      add: (...c) => c.forEach(x => classList.add(x)),
      remove: (...c) => c.forEach(x => classList.delete(x)),
      toggle: (c, force) => {
        const on = force === undefined ? !classList.has(c) : Boolean(force);
        if (on) classList.add(c); else classList.delete(c);
        return on;
      },
      contains: c => classList.has(c),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    removeAttribute(k) { attrs.delete(k); },
    toggleAttribute(k, force) {
      const on = force === undefined ? !attrs.has(k) : Boolean(force);
      if (on) attrs.set(k, ''); else attrs.delete(k);
      return on;
    },
    setCustomValidity() {},
    reportValidity() { return true; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    add(...nodes) { this.children.push(...nodes); },
    reset() { this.value = ''; },
    remove() {},
    select() {},
    addEventListener(type, fn, o) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
      o?.signal?.addEventListener('abort', () => {
        const arr = listeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      }, { once: true });
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(type, event = {}) {
      const ev = { preventDefault() {}, stopPropagation() {}, target: el, ...event };
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
    focus() { if (el._doc) el._doc.activeElement = el; },
    scrollIntoView() {},
    showModal() { this.open = true; },
    close() { this.open = false; this.onclose?.(); },
    click() {
      if (this.disabled) return;
      if (this.onclick) this.onclick({ detail: 1, target: el, preventDefault() {} });
      this.dispatchEvent('click', { detail: 1 });
    },
    closest() { return null; },
    getBoundingClientRect() { return opts.rect ?? { left: 0, top: 0, width: 800, height: 600 }; },
    getContext(kind) {
      if (kind === '2d') return opts.ctx2d ?? null;
      return opts.webgl ?? null;
    },
    querySelector(sel) {
      if (sel === 'b') return (this._b ??= makeElement('b'));
      if (sel === 'span') return (this._span ??= makeElement('span'));
      if (sel === 'canvas') return this.children.find(c => c.tagName === 'CANVAS') || null;
      if (sel === 'input:checked') return this.children.find(c => c.checked) || null;
      if (sel === '.cancel:not(:disabled)') return this.children.find(c => c.className === 'cancel' && !c.disabled) || null;
      return null;
    },
    querySelectorAll() { return []; },
    contains(node) { return this === node || this.children.some(c => c.contains?.(node)); },
    get childElementCount() { return this.children.length; },
    get firstElementChild() { return this.children[0] || null; },
  };
  return el;
}

function withFakeEnv(fn, opts = {}) {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    fetch: globalThis.fetch,
    location: globalThis.location,
    history: globalThis.history,
    devicePixelRatio: globalThis.devicePixelRatio,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    ResizeObserver: globalThis.ResizeObserver,
  };
  const elements = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  const rafs = new Map();
  let rafSeq = 0;

  const doc = {
    activeElement: null,
    pointerLockElement: null,
    fullscreenEnabled: false,
    body: makeElement('body'),
    documentElement: { dataset: { edition: opts.edition ?? 'historical' } },
    addEventListener(type, fn, o) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
      o?.signal?.addEventListener('abort', () => {
        const arr = docListeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      }, { once: true });
    },
    getElementById(id) {
      if (!elements.has(id)) {
        const isDialog = ['interaction', 'inventory', 'placement', 'panel', 'folder-dialog'].includes(id);
        const el = makeElement(isDialog ? 'dialog' : 'div', id, opts.elements?.[id]);
        if (['radial', 'inspector', 'target-menu', 'target-panel', 'stop-moving'].includes(id)) {
          el.hidden = true;
        }
        el._doc = doc;
        elements.set(id, el);
      }
      return elements.get(id);
    },
    createElement(tag) {
      const el = makeElement(tag, '', tag === 'canvas' ? opts.canvas : undefined);
      el._doc = doc;
      return el;
    },
    createElementNS(_ns, tag) {
      const el = makeElement(tag);
      el._doc = doc;
      return el;
    },
    querySelector(sel) {
      if (sel === '.brand .edition') return doc.getElementById('brand-edition');
      return null;
    },
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    scrollTo() {},
    addEventListener(type, fn, o) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
      o?.signal?.addEventListener('abort', () => {
        const arr = winListeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      }, { once: true });
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(type, event = {}) {
      const ev = { preventDefault() {}, stopPropagation() {}, target: win, ...event };
      for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
    },
    listenerCount(type) {
      return (winListeners.get(type) || []).length;
    },
  };

  globalThis.document = doc;
  globalThis.window = win;
  globalThis.location = { hash: '', pathname: '/' };
  globalThis.history = { replaceState() {} };
  globalThis.devicePixelRatio = 1;
  if (opts.fetch) globalThis.fetch = opts.fetch;
  globalThis.requestAnimationFrame = cb => { const id = ++rafSeq; rafs.set(id, cb); return id; };
  globalThis.cancelAnimationFrame = id => { rafs.delete(id); };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };

  const tickRaf = (ts = 16) => {
    const entries = [...rafs.entries()];
    rafs.clear();
    for (const [, cb] of entries) cb(ts);
  };

  return Promise.resolve()
    .then(() => fn({ doc, win, rafs, tickRaf }))
    .finally(() => {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
    });
}

async function importFromRepo(relPath, tag = '') {
  const target = pathToFileURL(resolve(REPO_ROOT, relPath)).href + (tag ? `?t=${tag}` : '');
  return import(target);
}

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };

test('client.js aborts in-flight checkConnection() when the page is left and ignores stale result', async () => {
  let checkCalls = [];
  await withFakeEnv(async ({ doc, win }) => {
    doc.getElementById('login-host').value = '127.0.0.1';
    doc.getElementById('login-port').value = '44453';
    doc.getElementById('account').value = 'pilot';
    await importFromRepo('public/client.js', 'f5-552');
    await flush();
    await flush();

    // Open server dialog and start checkConnection().
    doc.getElementById('server').click();
    doc.getElementById('check').click();
    await flush();
    assert.equal(checkCalls.length, 1);

    // Leave the page while /api/check is pending.
    win.dispatchEvent('pagehide');
    assert.equal(checkCalls[0].signal?.aborted, true, 'reset() must abort in-flight /api/check request');

    // Simulate user changing target on login screen; late resolution must not flip label to Server online.
    doc.getElementById('server').classList.remove('online');
    doc.getElementById('server-label').textContent = 'Check server';
    checkCalls[0].resolve(new Response(JSON.stringify({ latencyMs: 12 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    await flush();
    await flush();
    assert.equal(doc.getElementById('server').classList.contains('online'), false);
    assert.equal(doc.getElementById('server-label').textContent, 'Check server');
    assert.equal(doc.getElementById('check').textContent, 'Check connection');
  }, {
    fetch: (url, init) => {
      if (url === '/api/target') {
        return Promise.resolve(new Response(JSON.stringify({ host: '', port: '', native: '/native/' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }));
      }
      if (url === '/api/game-files') {
        return Promise.resolve(new Response(JSON.stringify({ ready: true, folder: 'SWG', archives: 1, edition: 'historical' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }));
      }
      if (url === '/api/check') {
        return new Promise((resolveP, rejectP) => {
          checkCalls.push({ resolve: resolveP, reject: rejectP, signal: init?.signal });
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    },
  });
});

test('the start page does not leak raw error.stack or unguarded error.message to DOM text', async () => {
  for (const rel of ['public/client.js']) {
    const src = await readFile(resolve(REPO_ROOT, rel), 'utf8');
    assert.doesNotMatch(src, /innerHTML\s*=/, `${rel} must not assign innerHTML`);
    assert.doesNotMatch(src, /textContent\s*=\s*[^;\n]*\.stack\b/, `${rel} must not write error.stack to DOM text`);
    assert.doesNotMatch(src, /textContent\s*=\s*(?:err|error)\??\.message\b/, `${rel} must not write raw error.message to DOM text`);
    assert.doesNotMatch(src, /\bnotice\(\s*(?:err|error)\??\.message\b/, `${rel} must not pass raw error.message to notice()`);
    assert.doesNotMatch(src, /\bstatus\(\s*(?:err|error)\??\.message\b/, `${rel} must not pass raw error.message to status()`);
  }
});
