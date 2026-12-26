import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import vm from 'node:vm';
import { attachUserProfile } from '../public/native/boot.mjs';

for (const edition of ['historical', 'hd']) {
  test(edition + ' supplies its reserved root names before restoring the user profile', async () => {
    const profileNamespace = 'swg-v1-' + edition + '-0123456789ab';
    const inputs = { 'options.cfg': Uint8Array.of(7), 'user.cfg': Uint8Array.of(3) };
    const reserved = edition === 'historical'
      ? ['historical.cfg', 'custom.cfg', 'remaster_gfx.cfg', 'nextgen.cfg', 'hd_environment.cfg', 'display_fit.cfg', 'start_page_sign_in.cfg']
      : ['historical.cfg', 'hd_environment.cfg', 'display_fit.cfg', 'start_page_sign_in.cfg'];
    const calls = [];
    const SWGUSERFS = {
      async attach(options) {
        calls.push('attach');
        assert.equal(options.mountpoint, '/swg');
        assert.equal(options.namespace, profileNamespace);
        assert.equal(options.inputs, inputs);
        assert.deepEqual(options.ignoredRootNames, reserved);
        // No mutation of the launch packet or of the next attachment.
        options.ignoredRootNames.pop();
      },
    };
    const screenshots = { attachToUserFs(fs) { assert.equal(fs, SWGUSERFS); calls.push('screenshots'); } };
    for (let i = 0; i < 2; i++)
      await attachUserProfile({ SWGUSERFS }, { edition, profileNamespace }, inputs, { screenshots });
    assert.deepEqual(calls, ['attach', 'screenshots', 'attach', 'screenshots']);
    assert.deepEqual(Object.keys(inputs), ['options.cfg', 'user.cfg']);
  });
}

test('Historical filters mixed root preferences before restore without modifying the saved row', async () => {
  const { historicalFiles } = await import('../lib/native-historical.js');
  const clean = Buffer.from('[ClientAudio]\r\nmusic=0\r\n[ClientGame]\r\nlabel="saved&#;value\x80\x9f"\r\n', 'latin1');
  const mixed = Buffer.concat([clean, Buffer.from('[SharedFile]\nsearchTOC_00_0=sku2_client.toc\n' +
    'searchAbsolute=0\nsearchCache=0\n[NextGen/PostProcessing] // comment\nwaterMirror=1\n' +
    'waterMirrorSeparateVisibility=1\n.include "nextgen.cfg"\n')]);
  const saved = Uint8Array.from(mixed);
  let restore;
  const SWGUSERFS = { async attach(options) { restore = options.mapRestoredFile; } };
  const attach = edition => attachUserProfile({ SWGUSERFS },
    { edition, profileNamespace: 'swg-v1-' + edition + '-0123456789ab' }, {});
  await attach('historical');
  for (const name of ['client.cfg', 'login.cfg', 'live.cfg', 'preload.cfg', 'options.cfg', 'user.cfg']) {
    const output = restore(name.toUpperCase(), saved);
    assert.ok(output instanceof Uint8Array);
    assert.deepEqual(Buffer.from(output), historicalFiles(new Map([[name, mixed]])).get(name));
    assert.equal(Buffer.from(output).toString('latin1'),
      '[ClientAudio]\nmusic=0\n[ClientGame]\nlabel="saved&#;value\x80\x9f"\n[SharedFile]\n');
    assert.equal(restore(name, clean), clean);
    assert.equal(restore('characters/' + name, saved), saved);
  }
  const large = Buffer.from('label="' + 'c'.repeat(150000) + '"\r\n');
  assert.equal(restore('options.cfg', large), large);
  assert.equal(restore('profile.iff', saved), saved);
  assert.deepEqual(saved, Uint8Array.from(mixed));
  await attach('hd');
  assert.equal(restore, undefined);
});

// Exercise the production restoration loop. Only MEMFS and IndexedDB are
// replaced, so the actual input digest and name precedence determine the result.
function userStore() {
  const path = new URL('../native/platform/wasm/userfs/library_swg_userfs.js', import.meta.url);
  const code = readFileSync(path, 'utf8')
    .replaceAll('{{{ cDefs.ENOTEMPTY }}}', '39')
    .replaceAll('{{{ cDefs.EPERM }}}', '1');
  const files = new Map();
  const FS = {
    mkdirTree() {},
    lookupPath() { return { node: {} }; },
    mount(store, { namespace }, mountpoint) {
      files.clear();
      store.mounts.push({ namespace, mountpoint, inputs: new Map(), keys: new Set(), stats: { skipped: 0 } });
    },
    writeFile(key, bytes) { files.set(key.toLowerCase(), [...bytes]); },
  };
  const context = {
    FS, indexedDB: {}, Uint8Array, navigator: {}, setTimeout, clearTimeout, PATH: { join2: posix.join, dirname: posix.dirname },
    addToLibrary(lib) { context.SWGUSERFS = lib.$SWGUSERFS; },
  };
  vm.runInNewContext(code, context);
  const { SWGUSERFS } = context;
  const saved = new Map();
  SWGUSERFS.openDb = async () => saved;
  SWGUSERFS.readAll = async db => [...db.values()];
  SWGUSERFS.dropRows = async (db, keys) => keys.forEach(key => db.delete(key));
  SWGUSERFS.bump = () => {};
  // the restoration also tells other tabs and takes in what they stored; neither exists here
  SWGUSERFS.share = () => {};
  SWGUSERFS.takeIn = () => {};
  const save = (path, value, original) => saved.set(path.toLowerCase(), {
    kind: 'file', path, contents: Uint8Array.of(value),
    base: original === undefined ? undefined : SWGUSERFS.digest(Uint8Array.of(original)),
  });
  async function reload(inputs) {
    await attachUserProfile({ SWGUSERFS }, {
      edition: 'hd', profileNamespace: 'swg-v1-hd-0123456789ab', cfgs: Object.keys(inputs),
    }, inputs);
    return files;
  }
  return { reload, save, saved, SWGUSERFS, context };
}

for (const root of ['custom.cfg', 'remaster_gfx.cfg']) {
  test('HD refresh respects a removed ' + root + ' while retaining user settings', async () => {
    const { reload, save, saved } = userStore();
    save(root.toUpperCase(), 9, 1);
    save('profiles/example/options.iff', 3);
    save('nextgen.cfg', 5, 4);
    const inputs = { 'nextgen.cfg': Uint8Array.of(4) };
    const staged = { ...inputs, [root]: Uint8Array.of(1) };
    assert.deepEqual((await reload(staged)).get('/swg/' + root), [9], 'same base keeps native edits');
    const after = await reload(inputs);
    assert.equal(after.has('/swg/' + root), false, 'a removed startup file must stay absent after refresh');
    assert.deepEqual(after.get('/swg/nextgen.cfg'), [5]);
    assert.deepEqual(after.get('/swg/profiles/example/options.iff'), [3]);
    assert.ok(saved.has(root), 'omission is temporary and does not erase an existing save');
    assert.deepEqual((await reload(staged)).get('/swg/' + root), [9]);
    const changed = await reload({ ...inputs, [root]: Uint8Array.of(2) });
    assert.deepEqual(changed.get('/swg/' + root), [2], 'updated install wins over an earlier edit');
    assert.equal(saved.has(root), false);
  });
}

test('a newly created native nextgen.cfg survives HD refresh without a folder copy', async () => {
  const { reload, save } = userStore();
  save('nextgen.cfg', 8);
  const files = await reload({ 'remaster_gfx.cfg': Uint8Array.of(2) });
  assert.deepEqual(files.get('/swg/nextgen.cfg'), [8]);
  assert.deepEqual(files.get('/swg/remaster_gfx.cfg'), [2]);
});

const signIn = 'start_page_sign_in.cfg';

test('only the root sign-in and its legacy chunks are purged before restore', async () => {
  const { reload, saved, save } = userStore();
  save(signIn.toUpperCase(), 9);
  save('profiles/example/' + signIn, 3);
  save(signIn + '.bak', 4);
  save('custom.cfg', 2);
  assert.equal((await reload({})).has('/swg/' + signIn), false);
  assert.equal(saved.has(signIn), false);
  saved.set(signIn, { kind: 'file', path: signIn.toUpperCase(), size: 1, chunks: 1 });
  for (const index of [0, 9]) saved.set(signIn + '\0' + index,
    { kind: 'chunk', path: signIn, index, bytes: Uint8Array.of(9) });
  const files = await reload({ [signIn]: Uint8Array.of(1) });
  assert.deepEqual(files.get('/swg/' + signIn), [1]);
  assert.deepEqual([...saved.keys()], ['profiles/example/' + signIn, signIn + '.bak', 'custom.cfg']);
});

test('the userfs writer excludes a sign-in even if a previous page queues it after attach', async () => {
  const { SWGUSERFS, context } = userStore(), writes = [], notices = [];
  const nodes = [signIn.toUpperCase(), 'nextgen.cfg', 'custom.cfg'].map(path => ({ path: '/swg/' + path }));
  Object.assign(context.FS, { getPath: n => n.path, lookupPath: p => ({ node: nodes.find(n => n.path === p) }),
    isFile: () => true, isDir: () => false });
  context.MEMFS = { getFileDataAsTypedArray: () => Uint8Array.of(1) };
  const db = { transaction() {
    const tx = { objectStore: () => ({ put: (_, key) => writes.push(key) }), commit: () => tx.oncomplete() };
    return tx;
  } };
  SWGUSERFS.onFileWritten = path => notices.push(path);
  await SWGUSERFS.flushState({ db, mountpoint: '/swg', keys: new Set(), inputs: new Map(), stats: {},
    ignored: new Set([signIn, 'custom.cfg']), ops: nodes.flatMap(n => [['sync', n], ['write', n]]) });
  assert.deepEqual(writes, ['nextgen.cfg', 'custom.cfg']);
  assert.deepEqual(notices, writes);
});

test('an older bundle cleans only the launching namespace, even without a fresh sign-in', async t => {
  const config = { edition: 'hd', profileNamespace: 'swg-v1-hd-0123456789ab' };
  const keys = [signIn, signIn + '\0' + 12, signIn + '.bak', 'profiles/a/' + signIn, 'nextgen.cfg'];
  const stores = new Map([[config.profileNamespace, new Set(keys)], ['another', new Set(keys)]]);
  const saved = ['indexedDB', 'IDBKeyRange'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  t.after(() => { for (const [name, d] of saved) d ? Object.defineProperty(globalThis, name, d) : delete globalThis[name]; });
  Object.defineProperty(globalThis, 'indexedDB', { value: {}, configurable: true });
  Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true,
    value: { bound: (lo, hi, leftOpen, rightOpen) => k => (leftOpen ? lo < k : lo <= k) && (rightOpen ? k < hi : k <= hi) } });
  let closed = false;
  const SWGUSERFS = {
    openDb: async ns => ({ rows: stores.get(ns), close() { closed = true; } }),
    async dropRows({ rows }, ranges) { for (const k of rows) if (ranges.some(match => match(k))) rows.delete(k); },
    async attach({ namespace }) { assert.ok(closed); assert.deepEqual([...stores.get(namespace)], keys.slice(2)); },
  };
  await attachUserProfile({ SWGUSERFS }, config, {});
  assert.deepEqual([...stores.get('another')], keys);
});

for (const edition of ['hd', 'source']) {
  test(edition + ' clears only this folder’s retired sign-in without waiting for a blocked open', async t => {
    const ns = 'swg-v1-hd-0123456789ab', old = 'swg-userfs:swg-v1-source-0123456789ab';
    const saved = ['indexedDB', 'IDBKeyRange'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
    t.after(() => { for (const [name, d] of saved) d ? Object.defineProperty(globalThis, name, d) : delete globalThis[name]; });
    const stores = [{ name: 'swg-userfs:swg-v1-source-111111111111', version: 1 }];
    const request = {}, rows = new Set([signIn, signIn + '\0' + 27, signIn + '.bak', 'profiles/a/' + signIn, 'nextgen.cfg']);
    const opened = [], done = Promise.withResolvers();
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
      databases: async () => stores, open(name, version) { opened.push([name, version]); return request; },
    } });
    Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true,
      value: { bound: (lo, hi, leftOpen, rightOpen) => k => (leftOpen ? lo < k : lo <= k) && (rightOpen ? k < hi : k <= hi) } });
    let selected = 0, closed = 0;
    const SWGUSERFS = {
      ...(edition === 'hd' && { MEMORY_ONLY_CFG: signIn }),
      async openDb(namespace) { assert.equal(namespace, ns); selected++; return { close() { closed++; } }; },
      async dropRows() {},
      async attach({ namespace }) { assert.equal(namespace, ns); assert.equal(selected, closed); },
    };
    const launch = () => attachUserProfile({ SWGUSERFS }, { edition, profileNamespace: ns }, {});
    await launch();
    assert.deepEqual(opened, []);
    stores.push({ name: old, version: 1 });
    await launch();
    request.onblocked?.();
    await launch();
    assert.deepEqual(opened, [[old, 1]]);
    assert.equal(selected, edition === 'hd' ? 0 : 3);
    const tx = { objectStore() { return { delete(match) { for (const k of rows) if (match(k)) rows.delete(k); } }; } };
    request.result = {
      transaction(store, mode) { assert.deepEqual([store, mode], ['files', 'readwrite']); return tx; },
      close() { done.resolve(); },
    };
    request.onsuccess();
    await done.promise;
    tx.oncomplete();
    assert.deepEqual([...rows], [signIn + '.bak', 'profiles/a/' + signIn, 'nextgen.cfg']);
  });
}

test('a denied database inventory does not prevent the selected profile from attaching', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  t.after(() => descriptor ? Object.defineProperty(globalThis, 'indexedDB', descriptor) : delete globalThis.indexedDB);
  const warning = t.mock.method(console, 'warn', () => {});
  const SWGUSERFS = { MEMORY_ONLY_CFG: signIn, async attach() {}, async openDb() {}, async dropRows() {} };
  for (const mode of ['denied', 'getter']) {
    const refuse = () => { throw Error('synthetic-private-input'); };
    const value = mode === 'denied' ? { databases: async () => refuse() } : { get databases() { return refuse(); } };
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value });
    const profile = await attachUserProfile({ SWGUSERFS }, { edition: 'hd', profileNamespace: 'swg-v1-hd-0123456789ab' }, {});
    assert.equal(profile.mode, 'userfs');
  }
  assert.equal(warning.mock.callCount(), 2);
  for (const c of warning.mock.calls) assert(!String(c.arguments).includes('synthetic-private-input'));
});

test('a superseded launch cannot restore stale inputs after sign-in cleanup', async t => {
  const saved = ['indexedDB', 'IDBKeyRange'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  t.after(() => { for (const [name, d] of saved) d ? Object.defineProperty(globalThis, name, d) : delete globalThis[name]; });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
  Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: { bound() {} } });
  const finished = Promise.withResolvers(), delayed = Promise.withResolvers();
  const controller = new AbortController();
  let closed = false, restored = false;
  const SWGUSERFS = {
    async openDb() { return { close() { closed = true; } }; },
    async dropRows() { delayed.resolve(); await finished.promise; },
    async attach() { restored = true; },
  };
  const result = attachUserProfile({ SWGUSERFS }, { edition: 'source', profileNamespace: 'swg-v1-hd-0123456789ab' },
    {}, { signal: controller.signal });
  await delayed.promise;
  controller.abort(Error('superseded'));
  finished.resolve();
  await assert.rejects(result, /superseded/);
  assert.equal(closed, true);
  assert.equal(restored, false);
});

test('an abandoned restore cannot discard newer settings during a delayed read', async () => {
  const { SWGUSERFS, save, saved } = userStore();
  save('nextgen.cfg', 9, 1);
  const delayed = Promise.withResolvers(), finished = Promise.withResolvers();
  const read = SWGUSERFS.readAll, controller = new AbortController();
  SWGUSERFS.readAll = async db => { delayed.resolve(); await finished.promise; return read(db); };
  const config = { edition: 'hd', profileNamespace: 'swg-v1-hd-0123456789ab' };
  const launched = attachUserProfile({ SWGUSERFS }, config, { 'nextgen.cfg': Uint8Array.of(2) },
    { signal: controller.signal });
  await delayed.promise;
  controller.abort(Error('superseded'));
  const replacement = { namespace: config.profileNamespace, mountpoint: '/swg', tracking: true, ops: [1] };
  SWGUSERFS.mounts.push(replacement);
  finished.resolve();
  await assert.rejects(launched, /superseded/);
  assert.deepEqual(saved.get('nextgen.cfg').contents, Uint8Array.of(9));
  assert.equal(SWGUSERFS.mounts[0].tracking, false);
  assert.equal(replacement.tracking, true);
  assert.deepEqual(replacement.ops, [1]);
});
