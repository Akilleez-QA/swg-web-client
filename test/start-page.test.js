// The start page in a small stand-in for the browser: folder window, sign-in and the missing game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Minimal DOM harness for the start page.
function createDomHarness() {
  const elements = new Map();
  const windowListeners = new Map();
  const makeEl = (id = '', tag = 'div') => {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      hidden: false,
      disabled: false,
      readOnly: false,
      required: false,
      open: false,
      inert: false,
      value: '',
      valueAsNumber: 1080,
      textContent: '',
      title: '',
      placeholder: '',
      className: '',
      type: '',
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      dataset: {},
      children: [],
      style: {},
      get childElementCount() { return el.children.length; },
      get firstElementChild() { return el.children[0] ?? null; },
      classList: {
        add: (...xs) => xs.forEach((x) => classes.add(x)),
        remove: (...xs) => xs.forEach((x) => classes.delete(x)),
        toggle: (x, force) => {
          const on = force === undefined ? !classes.has(x) : Boolean(force);
          if (on) classes.add(x); else classes.delete(x);
          return on;
        },
        contains: (x) => classes.has(x),
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
      removeAttribute(k) { attrs.delete(k); },
      setCustomValidity() {},
      reportValidity() { return true; },
      append(...nodes) { el.children.push(...nodes); },
      replaceChildren(...nodes) { el.children = [...nodes]; },
      remove() {},
      reset() { el.value = ''; },
      focus() { doc.activeElement = el; },
      select() {},
      click() { el.onclick?.({ preventDefault() {} }); },
      showModal() { el.open = true; },
      getContext() { return null; },
      contains() { return false; },
      close() {
        const wasOpen = el.open;
        el.open = false;
        if (wasOpen) el.onclose?.();
      },
      querySelector(sel) {
        if (!el._childrenBySel) el._childrenBySel = new Map();
        if (!el._childrenBySel.has(sel)) el._childrenBySel.set(sel, makeEl(id + ':' + sel));
        return el._childrenBySel.get(sel);
      },
      querySelectorAll() { return []; },
      addEventListener(type, fn, opts) {
        if (opts?.signal?.aborted) return;
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
        opts?.signal?.addEventListener('abort', () => {
          const arr = listeners.get(type);
          if (arr) {
            const idx = arr.indexOf(fn);
            if (idx >= 0) arr.splice(idx, 1);
          }
        }, { once: true });
      },
      dispatchEvent(type, event = {}) {
        for (const fn of [...(listeners.get(type) || [])]) fn(event);
      },
    };
    return el;
  };
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };
  const doc = {
    documentElement: makeEl('html'),
    body: makeEl('body'),
    activeElement: null,
    fullscreenEnabled: false,
    fullscreenElement: null,
    getElementById: get,
    querySelector: (sel) => get(sel),
    createElement: (tag) => makeEl('', tag),
    createElementNS: (_ns, tag) => makeEl('', tag),
    createDocumentFragment: () => {
      const nodes = [];
      return {
        append(...items) { nodes.push(...items); },
        childNodes: nodes,
      };
    },
  };
  doc.activeElement = doc.body;
  const win = {
    innerWidth: 0,
    innerHeight: 0,
    devicePixelRatio: NaN,
    scrollTo() {},
    addEventListener(type, fn, opts) {
      if (opts?.signal?.aborted) return;
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
      opts?.signal?.addEventListener('abort', () => {
        const arr = windowListeners.get(type);
        if (arr) {
          const idx = arr.indexOf(fn);
          if (idx >= 0) arr.splice(idx, 1);
        }
      }, { once: true });
    },
    dispatchEvent(type, event = {}) {
      for (const fn of [...(windowListeners.get(type) || [])]) fn(event);
    },
  };
  return { doc, win, get, windowListeners };
}

for (const system of ['posix', 'win32']) {
  test('the folder dialog offers what the gateway supports on ' + system, async () => {
    const { doc, win, get } = createDomHarness();
    const posix = system === 'posix';
    const root = posix ? '/' : 'C:\\', game = posix ? '/Games' : 'C:\\Games';
    const sent = [];
    const savedGlobals = ['document', 'window', 'location', 'history', 'fetch']
      .map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    globalThis.document = doc;
    globalThis.window = win;
    globalThis.location = { hash: '', pathname: '/' };
    globalThis.history = { replaceState() {} };
    const reply = (body, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    });
    globalThis.fetch = async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : {};
      if (url === '/api/target') return reply({ host: '', port: '' });
      if (url !== '/api/game-files') return reply({ error: 'internal' }, 500);
      if (body.action === 'status') return reply({ ready: false, issue: 'missing' });
      sent.push([body.action, body.folder]);
      if (body.folder === '') return posix ? reply({ error: 'invalid' }, 400) : reply({ folder: '', folders: [root] });
      if (body.folder === root) return reply({ folder: root, parent: '', folders: ['Games'], index: false });
      if (body.folder === game) return reply({ folder: game, parent: root, folders: ['SWG'], index: false });
      return reply({ error: 'invalid' }, 400);
    };
    const settle = () => new Promise((r) => setTimeout(r, 10));
    try {
      await import('../public/client.js?folder-' + system);
      await settle();
      get('choose-folder').click();
      await settle();
      assert.equal(get('folder-home').hidden, posix);
      if (posix) {
        assert.match(get('folder-feedback').textContent, /Paste the full folder path.*Use folder/);
        assert.equal(get('folder-feedback').className, '');
        assert.doesNotMatch(get('folder-list').children[0].textContent, /This PC|drives/);
      } else assert.match(get('folder-feedback').textContent, /^Choose a drive/);

      // Rows and the parent button follow the separator of the listed path.
      get('installation').value = root;
      get('browse-folder').click();
      await settle();
      assert.equal(get('folder-up').disabled, posix, 'only Windows has a drive list above the root');
      get('folder-list').children[0].childNodes[0].click();
      await settle();
      assert.deepEqual(sent.at(-1), ['browse', game]);
      assert.equal(get('folder-up').disabled, false);
      get('folder-list').children[0].childNodes[0].click();
      await settle();
      assert.deepEqual(sent.at(-1), ['browse', game + (posix ? '/' : '\\') + 'SWG']);

      get('installation').value = 'SWG';
      get('folder-form').onsubmit({ preventDefault() {} });
      await settle();
      assert.deepEqual(sent.at(-1), ['use', 'SWG']);
      assert.match(get('folder-feedback').textContent, /not a full folder path/);
    } finally {
      for (const [k, desc] of savedGlobals) {
        if (desc) Object.defineProperty(globalThis, k, desc);
        else delete globalThis[k];
      }
    }
  });
}

for (const accepted of [true, false]) {
  test('Sign in opens the game' + (accepted ? '' : ' only once the server is accepted'), async () => {
    const { doc, win, get } = createDomHarness();
    const opened = [], selects = [];
    const savedGlobals = ['document', 'window', 'location', 'history', 'fetch']
      .map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    const signIns = [];
    globalThis.document = doc;
    globalThis.window = win;
    win.location = { hash: '', pathname: '/', assign: (url) => opened.push(url) };
    globalThis.location = win.location;
    globalThis.history = { replaceState() {} };
    const reply = (body, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    });
    globalThis.fetch = async (url, init = {}) => {
      if (url === '/api/target') return reply({ host: '', port: '', native: '/native/' });
      if (url === '/api/game-files') return reply({ ready: true, folder: '/Games/SWG', archives: 2, edition: 'historical' });
      if (url === '/api/select-server' && init.method === 'POST') {
        selects.push(JSON.parse(init.body));
        return accepted ? reply({ selected: { ip: '203.0.113.5', port: 44453 } }) : reply({ error: 'invalidServer' }, 400);
      }
      if (url === '/api/select-server') return reply({ selected: null });
      if (url === '/api/native-sign-in') { signIns.push(JSON.parse(init.body)); return reply({ ok: true }); }
      assert.fail('unexpected request: ' + url);
    };
    const settle = () => new Promise((r) => setTimeout(r, 20));
    try {
      await import('../public/client.js?sign-in-' + accepted);
      await settle();
      assert.ok(!get('submit').disabled);
      if (accepted) {
        // No address: the client uses login.cfg from the game folder.
        get('credentials').onsubmit({ preventDefault() {} });
        await settle();
        assert.deepEqual(opened.splice(0), ['/native/']);
        assert.equal(selects.length, 0);
      }
      get('login-host').value = '203.0.113.5';
      get('login-port').value = '44453';
      get('account').value = ' Pilot ';
      get('password').value = 'a b';
      get('credentials').onsubmit({ preventDefault() {} });
      await settle();
      assert.equal(selects.length, 1);
      assert.deepEqual(opened, accepted ? ['/native/#sign-in'] : []);
      assert.deepEqual(signIns, accepted ? [{ username: 'Pilot', password: 'a b' }] : []);
    } finally {
      win.dispatchEvent('pagehide');
      for (const [k, desc] of savedGlobals) {
        if (desc) Object.defineProperty(globalThis, k, desc);
        else delete globalThis[k];
      }
    }
  });
}

test('without the built game the page says so, asks for a game folder all the same and never signs in', async () => {
  const { doc, win, get } = createDomHarness();
  const requests = [];
  const savedGlobals = ['document', 'window', 'location', 'history', 'fetch']
    .map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  globalThis.document = doc;
  globalThis.window = win;
  win.location = { hash: '', pathname: '/', assign: () => assert.fail('nothing to open') };
  globalThis.location = win.location;
  globalThis.history = { replaceState() {} };
  get('no-game').hidden = true;
  globalThis.fetch = async (url) => {
    requests.push(url);
    const body = url === '/api/target' ? { host: '203.0.113.5', port: '44453' }
      : url === '/api/game-files' ? { ready: true, folder: '/Games/SWG', archives: 2, edition: 'historical' } : { selected: null };
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  try {
    await import('../public/client.js?no-game');
    await settle();
    assert.equal(get('no-game').hidden, false);
    assert.equal(get('submit').disabled, true);
    get('account').value = 'Pilot';
    get('credentials').onsubmit({ preventDefault() {} });
    await settle();
    assert.ok(!requests.includes('/api/native-sign-in'));
    assert.match(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'),
      /<p id="no-game" role="alert" hidden>The game itself is missing here, .*native-app.*server\.js/);
  } finally {
    win.dispatchEvent('pagehide');
    for (const [k, desc] of savedGlobals) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }
});

for (const [name, now, offered] of [
  ['HD is saved and complete', { hd: true, installed: true, state: 'complete' }, true],
  ['HD is saved but still downloading, so the next start is Classic anyway', { hd: true, installed: false, state: 'downloading' }, false],
  ['Classic is saved', { hd: false, installed: true, state: 'complete' }, false],
  ['the choice cannot be read', null, false]])
  test('Start in Classic on the start page: ' + name, async () => {
    const { doc, win, get } = createDomHarness();
    const saved = ['document', 'window', 'location', 'history', 'fetch'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    const opened = [], posts = [];
    let refuse = true;
    globalThis.document = doc;
    globalThis.window = win;
    win.location = globalThis.location = { hash: '', pathname: '/', assign: (url) => opened.push(url) };
    globalThis.history = { replaceState() {} };
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    globalThis.fetch = async (url, init = {}) => {
      if (url === '/api/target') return reply({ host: '', port: '', native: '/native/' });
      if (url === '/api/game-files') return reply({ ready: true, folder: '/Games/SWG', count: 10, archives: 2, edition: 'historical' });
      if (url === '/api/select-server') return reply({ selected: null });
      if (url === '/native/hd-choice.json' && init.method === 'POST') {
        posts.push([init.headers['X-SWG-HD'], JSON.parse(init.body)]);
        return refuse ? reply({ error: 'selection' }, 500) : reply({ ...now, hd: false });
      }
      if (url === '/native/hd-choice.json') return now ? reply(now) : reply({ error: 'selection' }, 409);
      assert.fail('unexpected request: ' + url);
    };
    const settle = () => new Promise((r) => setTimeout(r, 20));
    get('start-classic').hidden = true;
    try {
      await import('../public/client.js?classic-' + encodeURIComponent(name));
      await settle();
      assert.equal(get('start-classic').hidden, !offered);
      if (!offered) return;
      // Not saved: the player hears it and the game does not open in HD after all.
      get('start-classic').click();
      await settle();
      assert.deepEqual(opened, []);
      assert.match(get('notice').textContent, /Classic could not be saved/);
      assert.equal(get('notice').hidden, false);
      refuse = false;
      get('start-classic').click();
      await settle();
      assert.deepEqual(posts, [['1', { hd: false }], ['1', { hd: false }]]);
      assert.deepEqual(opened, ['/native/']);
      assert.equal(get('start-classic').hidden, true);
      assert.equal(get('notice').hidden, true);
    } finally {
      win.dispatchEvent('pagehide');
      for (const [k, desc] of saved) desc ? Object.defineProperty(globalThis, k, desc) : delete globalThis[k];
    }
  });

for (const [where, act, message] of [
  ['No reply from LoginServer', async ({ get }) => { get('server').onclick(); get('check').onclick(); }, ['status', /^No reply from LoginServer/]],
  ['a server name that is not found', async ({ get }) => { get('select-server').onclick(); }, ['server-selected-note', /name was not found/]],
  ['a folder that cannot be used', async ({ get }) => { get('recheck-folder').onclick(); }, ['folder-error', /could not be opened/]],
  ['a sign-in that is refused', async ({ get }) => { get('credentials').onsubmit({ preventDefault() {} }); }, ['notice', /gateway is unavailable/]],
  ['nothing is wrong', async ({ get }) => { get('server').onclick(); }, null]])
  test('Save problem report stands beside the message: ' + where, async () => {
    const { doc, win, get } = createDomHarness();
    const names = ['document', 'window', 'location', 'history', 'fetch', 'MutationObserver'];
    const saved = names.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    const watched = [];
    globalThis.document = doc;
    globalThis.window = win;
    globalThis.MutationObserver = class { constructor(f) { this.f = f; } observe(e) { watched.push([e, this.f]); } };
    win.location = globalThis.location = { hash: '', pathname: '/', assign() {} };
    globalThis.history = { replaceState() {} };
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    globalThis.fetch = async (url, init = {}) => {
      if (url === '/api/target') return reply({ host: '', port: '', native: '/native/' });
      if (url === '/api/game-files') return JSON.parse(init.body).action === 'recheck' ? reply({ ready: false, issue: 'folder' }) : reply({ ready: true, folder: '/Games/SWG', archives: 2 });
      if (url === '/api/check') return reply({ error: 'offline' }, 504);
      if (url === '/api/select-server') return init.method === 'POST' ? reply({ error: 'nameNotFound' }, 400) : reply({ selected: null });
      return reply({ error: 'internal' }, 500);
    };
    const settle = () => new Promise((r) => setTimeout(r, 20));
    get('folder-error').hidden = get('notice').hidden = get('server-selected-note').hidden = true;
    try {
      await import('../public/client.js?report-' + encodeURIComponent(where));
      await settle();
      if (where.startsWith('a server')) { get('login-host').value = 'no-such-name.example.org'; get('login-port').value = '44453'; }
      if (where.startsWith('a sign-in')) get('account').value = 'Pilot';
      await act({ get });
      await settle();
      for (const [, f] of watched) f([{ type: 'attributes' }]);
      const holders = watched.filter(([e]) => e.children.some((c) => c?.textContent === 'Save problem report')).map(([e]) => e);
      assert.deepEqual(holders.map((e) => e.id), message ? [message[0]] : []);
      if (message) { assert.equal(holders[0].hidden, false); assert.match(holders[0].textContent, message[1]); }
    } finally {
      win.dispatchEvent('pagehide');
      for (const [k, desc] of saved) desc ? Object.defineProperty(globalThis, k, desc) : delete globalThis[k];
    }
  });

for (const at of [null, 'login-port', 'account']) {
  test('letters go into the account field as soon as it is there' + (at ? ', but never out of the field in use: ' + at : ''), async () => {
    const { doc, win, get } = createDomHarness();
    const saved = ['document', 'window', 'location', 'history', 'fetch'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    let answer, sent;
    const reply = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    Object.assign(globalThis, { document: doc, window: win, history: { replaceState() {} } });
    win.location = globalThis.location = { hash: '', pathname: '/', assign() {} };
    globalThis.fetch = async (url, init = {}) => {
      if (url === '/api/target') return reply({ host: '', port: '', native: '/native/' });
      if (url === '/api/game-files') return new Promise((r) => { answer = () => r(reply({ ready: true, folder: '/Games/SWG', archives: 2 })); });
      if (url === '/api/select-server') return reply({ selected: null });
      if (url === '/api/native-sign-in') { sent = JSON.parse(init.body); return reply({ ok: true }); }
      assert.fail('unexpected request: ' + url);
    };
    const settle = () => new Promise((r) => setTimeout(r, 20));
    try {
      const loaded = import('../public/client.js?letters-' + at);
      while (!answer) await settle();
      if (at) { doc.activeElement = get(at); doc.activeElement.tagName = 'INPUT'; }
      answer();
      await loaded;
      assert.equal(doc.activeElement, get(at ?? 'account'));
      get('account').value = ' Pilot ';
      get('credentials').onsubmit({ preventDefault() {} });
      assert.equal(get('account').value, 'Pilot');
      assert.equal(get('account').readOnly, true);
      await settle();
      assert.equal(sent.username, get('account').value);
    } finally {
      win.dispatchEvent('pagehide');
      for (const [k, d] of saved) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
    }
  });
}

test('an error about the server stays while the page looks at the server choice again', async () => {
  const { doc, win, get } = createDomHarness();
  const saved = ['document', 'window', 'location', 'history', 'fetch', 'setInterval'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  let look, back, answer = [{ error: 'nameNotFound' }, 400], blocked = null;
  doc.addEventListener = (type, f) => { if (type === 'visibilitychange') back = f; };
  globalThis.document = doc;
  globalThis.window = win;
  win.location = globalThis.location = { hash: '', pathname: '/', assign() {} };
  globalThis.history = { replaceState() {} };
  globalThis.setInterval = (f) => { look = f; return 1; };
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const first = { ip: '203.0.113.5', port: 44453 };
  globalThis.fetch = async (url, init = {}) => {
    if (url === '/api/target') return reply({ host: '', port: '', native: '/native/' });
    if (url === '/api/game-files') return reply({ ready: true, folder: '/Games/SWG', count: 10, archives: 2, edition: 'historical' });
    if (url === '/api/allow-server') return reply(...answer);
    if (url === '/api/select-server') return init.method === 'POST' ? reply(...answer) : reply({ selected: first, blocked });
    return reply({ error: 'internal' }, 500);
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const note = get('server-selected-note');
  const stays = async (words) => {
    assert.match(note.textContent, words);
    await look();
    assert.match(note.textContent, words, 'the look every three seconds');
    back();
    await settle();
    assert.match(note.textContent, words, 'back from another tab');
    assert.equal(note.hidden, false);
  };
  try {
    await import('../public/client.js?message-stays');
    await settle();
    assert.equal(note.textContent, 'Selected: 203.0.113.5:44453');
    get('login-host').value = 'no-such-name.example.org';
    get('login-port').value = '44453';
    get('select-server').onclick();
    await settle();
    await stays(/name was not found/);
    get('login-host').value = '';
    get('select-server').onclick();
    await settle();
    await stays(/^Enter an IPv4 address/);
    // The looks go on: a blocked address is still told, and a refusal to allow it stays as well.
    blocked = { ip: '203.0.113.9' };
    await look();
    assert.match(get('blocked-server-text').textContent, /203\.0\.113\.9/);
    answer = [{ error: 'busy' }, 409];
    get('allow-blocked-server').onclick();
    await settle();
    await stays(/^Another check is in progress/);
    // A server that is accepted takes the message away.
    blocked = null;
    answer = [{ selected: first }];
    get('login-host').value = '203.0.113.5';
    get('select-server').onclick();
    await settle();
    assert.equal(note.textContent, 'Selected: 203.0.113.5:44453');
  } finally {
    win.dispatchEvent('pagehide');
    for (const [k, desc] of saved) desc ? Object.defineProperty(globalThis, k, desc) : delete globalThis[k];
  }
});

test('two error messages at once: the newest has the button, and the page comes to rest', async () => {
  const { doc, win, get } = createDomHarness();
  const saved = ['document', 'window', 'location', 'history', 'fetch', 'MutationObserver'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  // As in a browser: a node stands in one place only, and every change is told to whoever watches that place.
  const watchers = new Map(), told = [], home = new Map();
  let deliveries = 0;
  const tell = (el, record) => {
    if (!watchers.has(el)) return;
    if (!told.some(([e]) => e === el)) told.push([el, []]);
    told.find(([e]) => e === el)[1].push(record);
  };
  const real = (el) => {
    let nodes = [], hidden = true, className = '';
    const drop = (n) => { nodes = nodes.filter((x) => x !== n); home.delete(n); tell(el, { type: 'childList', addedNodes: [], removedNodes: [n] }); };
    const put = (...xs) => { for (const x of xs) {
      const n = typeof x === 'string' ? { data: x } : x;
      home.get(n)?.(n);
      nodes.push(n); home.set(n, drop); tell(el, { type: 'childList', addedNodes: [n], removedNodes: [] });
    } };
    Object.defineProperties(el, {
      textContent: { get: () => nodes.map((n) => n.data ?? n.textContent).join(''), set: (t) => { for (const n of [...nodes]) drop(n); if (t) put(String(t)); } },
      hidden: { get: () => hidden, set: (v) => { if (hidden !== Boolean(v)) { hidden = Boolean(v); tell(el, { type: 'attributes' }); } } },
      className: { get: () => className, set: (v) => { className = v; tell(el, { type: 'attributes' }); } },
    });
    el.append = put;
    el.contains = (n) => nodes.includes(n);
    el.replaceChildren = (...xs) => { for (const n of [...nodes]) drop(n); put(...xs); };
  };
  const rest = () => { while (told.length && deliveries < 200) { deliveries++; const [el, records] = told.shift(); watchers.get(el)(records); } return !told.length; };
  globalThis.document = doc;
  globalThis.window = win;
  globalThis.MutationObserver = class { constructor(f) { this.f = f; } observe(e) { watchers.set(e, this.f); } };
  win.location = globalThis.location = { hash: '', pathname: '/', assign() {} };
  globalThis.history = { replaceState() {} };
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (url, init = {}) => {
    if (url === '/api/target') return reply({ host: '', port: '', native: '/native/' });
    if (url === '/api/game-files') return reply({ ready: true, folder: '/Games/SWG', archives: 2 });
    if (url === '/api/select-server') return init.method === 'POST' ? reply({ error: 'nameNotFound' }, 400) : reply({ selected: null });
    return reply({ error: 'internal' }, 500);
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const places = ['notice', 'folder-error', 'status', 'folder-feedback', 'server-selected-note'];
  const holders = () => places.filter((id) => get(id).textContent.includes('Save problem report'));
  places.forEach((id) => real(get(id)));
  try {
    await import('../public/client.js?two-messages');
    await settle();
    assert.ok(rest());
    assert.deepEqual(holders(), []);
    get('login-host').value = 'no-such-name.example.org';
    get('login-port').value = '44453';
    get('select-server').onclick();
    await settle();
    assert.ok(rest());
    assert.deepEqual(holders(), ['server-selected-note']);
    get('notice').textContent = 'The second message.';
    get('notice').hidden = false;
    assert.ok(rest(), 'the two messages take the button from each other for ever');
    assert.deepEqual(holders(), ['notice']);
    // The first one is written again, as after another try: it is the newest now.
    get('select-server').onclick();
    await settle();
    assert.ok(rest());
    assert.deepEqual(holders(), ['server-selected-note']);
    assert.match(get('notice').textContent, /^The second message\./);
    // Both in the same moment.
    get('notice').textContent = 'A third message.';
    get('server-selected-note').textContent = 'And a fourth.';
    assert.ok(rest());
    assert.equal(holders().length, 1);
  } finally {
    win.dispatchEvent('pagehide');
    for (const [k, desc] of saved) desc ? Object.defineProperty(globalThis, k, desc) : delete globalThis[k];
  }
});
