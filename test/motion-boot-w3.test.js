import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { attachUserProfile, boot } from '../public/native/boot.mjs';

// These tests boot a stub client without archives; the page refuses that unless a test asks for it.
globalThis.SWG_TEST_BOOT_WITHOUT_ARCHIVES = true;

let seq = 0;

function makeDom() {
  const classes = new Set();
  const status = {
    textContent: '',
    hidden: false,
    classList: {
      toggle(name, force) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
    },
  };
  const canvas = { focus() {}, style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {} } };
  const draw = { hidden: false };
  const doc = {
    title: 'SWG native client',
    getElementById: id => ({ status, canvas, draw })[id] ?? null,
    createElement: () => ({ href: '', download: '', rel: '', hidden: false, style: {}, click() {} }),
  };
  return { doc, status, canvas, draw, classes };
}

function installBootEnv(t, doc, { storage = null } = {}) {
  const saved = {
    crossOriginIsolated: Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
    addEventListener: Object.getOwnPropertyDescriptor(globalThis, 'addEventListener'),
    removeEventListener: Object.getOwnPropertyDescriptor(globalThis, 'removeEventListener'),
    __swgBootTelemetry: Object.getOwnPropertyDescriptor(globalThis, '__swgBootTelemetry'),
    __swgScreenSnapshot: Object.getOwnPropertyDescriptor(globalThis, '__swgScreenSnapshot'),
  };
  const listeners = new Map();
  t.after(() => {
    for (const [key, desc] of Object.entries(saved)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });
  Object.defineProperty(globalThis, 'crossOriginIsolated', { value: true, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', {
    value: { getGamepads: () => [], ...(storage ? { storage } : {}) },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'addEventListener', {
    value(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'removeEventListener', {
    value(type, fn) { listeners.get(type)?.delete(fn); },
    configurable: true,
    writable: true,
  });
  return { listeners };
}

function makeConfig(overrides = {}) {
  return {
    ready: true,
    bootId: 'a'.repeat(32),
    edition: 'hd',
    memory64: false,
    entry: `w3-client-${++seq}.mjs`,
    present: 'canvas',
    cfgs: ['client.cfg', 'custom.cfg', 'remaster_gfx.cfg'],
    args: ['--', '@custom.cfg', '@remaster_gfx.cfg'],
    profileNamespace: 'swg-v1-hd-0123456789ab',
    udp: 'ws://127.0.0.1:41002/udp',
    archives: false,
    ...overrides,
  };
}

function makeFakeModule(state, { userFs = null, withArchives = false, withOpfs = false, onCallMain = null } = {}) {
  const heap = new Uint8Array(4096);
  const mod = {
    HEAPU8: heap,
    FS: {
      mkdir() {},
      mount() {},
      symlink() {},
      writeFile() {},
      readFile: () => new Uint8Array(0),
      chdir() {},
      syncfs(_pop, cb) { cb(null); },
    },
    callMain(args) {
      state.callMainArgs = args;
      onCallMain?.();
    },
  };
  if (userFs) mod.SWGUSERFS = userFs;
  if (withArchives) {
    let count = 0;
    mod._malloc = () => 16;
    mod._free = () => {};
    mod._swg_archive_count = () => count;
    mod._swg_archive_add = () => { count += 1; return 1; };
    mod._swg_archive_seal = () => count;
  }
  if (withOpfs) {
    mod._swg_archive_opfs_pin = () => 1;
    mod._swg_archive_opfs_enable = () => 1;
  }
  return mod;
}

// ---------------------------------------------------------------------------
// public/motion.js edge cases
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// public/native/boot.mjs RT-12-09 & RT-12-11
// ---------------------------------------------------------------------------

test('boot() passes revokeDelayMs: 60_000 to createScreenshotExporter', async t => {
  const { doc } = makeDom();
  installBootEnv(t, doc);
  const cfg = makeConfig();
  const state = {};
  const clientKey = `__w3_client_${++seq}`;
  const ssKey = `__w3_ss_${++seq}`;
  const calls = [];
  globalThis[clientKey] = () => makeFakeModule(state, { userFs: { attach: async () => {}, flush: async () => {} } });
  globalThis[ssKey] = opts => {
    calls.push(opts);
    return { attachToUserFs: () => () => {} };
  };
  t.after(() => { delete globalThis[clientKey]; delete globalThis[ssKey]; });

  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '/native/' + cfg.entry) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export default opts => globalThis[${JSON.stringify(clientKey)}](opts);`) };
      }
      if (specifier === '/native/native-screenshots.mjs') {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export const createScreenshotExporter = opts => globalThis[${JSON.stringify(ssKey)}](opts);`) };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());

  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/native/config.json') return Response.json(cfg);
    return new Response('[ClientGame]\n', { headers: { 'content-type': 'text/plain' } });
  });

  await boot(doc);
  assert.deepEqual(calls, [{ revokeDelayMs: 60_000 }]);
});

test('boot() and attachUserProfile() log warnings with safeErrorText on swallowed failure paths', async t => {
  const warnings = [];
  let failSaveWarn = false, writes = 0;
  t.mock.method(console, 'warn', (...args) => {
    const msg = args.join(' ');
    if (failSaveWarn && msg.includes('profile save did not complete')) {
      failSaveWarn = false;
      throw new Error('flush-boom');
    }
    warnings.push(msg);
  });

  // 1. attachUserProfile detachScreenshots throw
  const badFs = {
    mkdir() {}, mount() {}, symlink() {},
    syncfs(_pop, cb) { cb(new Error('idbfs-sync-boom')); },
  };
  await assert.rejects(
    () => attachUserProfile(
      { SWGUSERFS: { attach: async () => {}, flush: async () => {} }, IDBFS: {}, FS: badFs },
      { edition: 'hd', profileNamespace: 'swg-v1-hd-0123456789ab' },
      {},
      { screenshots: { attachToUserFs: () => () => { throw new Error('detach-ss-boom'); } } },
    ),
    /idbfs-sync-boom/,
  );
  assert.ok(warnings.some(w => w.includes('screenshot detach failed') && w.includes('detach-ss-boom')));

  // 2. screenshots dynamic import fail + flush throw + stopAll throw + detach throw on reboot
  const { doc } = makeDom();
  installBootEnv(t, doc);
  const cfg = makeConfig();
  const clientKey = `__w3_warn_${++seq}`;
  const hapticsKey = `__w3_hap_${++seq}`;
  let capturedOpts;
  globalThis[clientKey] = opts => {
    capturedOpts = opts;
    return makeFakeModule({}, {
      userFs: {
        attach: async () => {},
        flush() { if (++writes === 1) throw new Error('flush-boom'); },
      },
    });
  };
  globalThis[hapticsKey] = () => ({
    bindModuleHaptics() {},
    stopAll() { throw new Error('haptics-boom'); },
  });
  t.after(() => { delete globalThis[clientKey]; delete globalThis[hapticsKey]; });

  const hooks1 = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '/native/' + cfg.entry) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export default opts => globalThis[${JSON.stringify(clientKey)}](opts);`) };
      }
      if (specifier === '/native/native-screenshots.mjs') {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`throw new Error('ss-import-boom');`) };
      }
      if (specifier === './haptics.mjs' || specifier === '/native/native-haptics.mjs') {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export const createHapticsController = () => globalThis[${JSON.stringify(hapticsKey)}]();`) };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks1.deregister());
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/native/config.json') return Response.json(cfg);
    return new Response('[ClientGame]\n', { headers: { 'content-type': 'text/plain' } });
  });

  await boot(doc);
  assert.ok(warnings.some(w => w.includes('screenshot exporter unavailable') && w.includes('ss-import-boom')));

  failSaveWarn = true;
  capturedOpts.onExit(1);
  assert.ok(warnings.some(w => w.includes('haptics stop failed') && w.includes('haptics-boom')));
  assert.ok(warnings.some(w => w.includes('profile flush failed') && w.includes('flush-boom')));
  // A new boot must first let the failed write settle, then retry it.
  await assert.rejects(boot(doc), /Settings could not be saved/);
  hooks1.deregister();

  // 3. screenshot detach throw inside attachUserProfile() inner catch when boot() fails after attachUserProfile
  const cfg2 = makeConfig();
  const clientKey2 = `__w3_detach_${++seq}`;
  const ssKey2 = `__w3_ss2_${++seq}`;
  globalThis[clientKey2] = () => makeFakeModule({}, {
    userFs: { attach: async () => {}, flush: async () => {} },
    onCallMain() { throw new Error('main-boom'); },
  });
  globalThis[ssKey2] = () => ({
    attachToUserFs: () => () => { throw new Error('profile-detach-boom'); },
  });
  t.after(() => { delete globalThis[clientKey2]; delete globalThis[ssKey2]; });

  const hooks2 = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '/native/' + cfg2.entry) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export default opts => globalThis[${JSON.stringify(clientKey2)}](opts);`) };
      }
      if (specifier === '/native/native-screenshots.mjs') {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export const createScreenshotExporter = () => globalThis[${JSON.stringify(ssKey2)}]();`) };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks2.deregister());
  globalThis.fetch.mock.restore();
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/native/config.json') return Response.json(cfg2);
    return new Response('[ClientGame]\n', { headers: { 'content-type': 'text/plain' } });
  });
  await assert.rejects(() => boot(doc), /main-boom/);
  assert.equal(writes, 2);
  assert.ok(warnings.some(w => w.includes('screenshot detach failed') && w.includes('profile-detach-boom')));
  hooks2.deregister();
});

test('boot() warns on archive cache failure and keeps assertCurrent() first when superseded', async t => {
  const warnings = [];
  let failSaveWarn = false;
  t.mock.method(console, 'warn', (...args) => {
    const msg = args.join(' ');
    if (failSaveWarn && msg.includes('profile save did not complete')) {
      failSaveWarn = false;
      throw new Error('flush-boom');
    }
    warnings.push(msg);
  });
  const { doc } = makeDom();
  const env = installBootEnv(t, doc, { storage: { getDirectory: async () => ({}) } });
  void env;

  const savedLoc = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: { search: '?opfs=1' }, configurable: true });
  t.after(() => {
    if (savedLoc) Object.defineProperty(globalThis, 'location', savedLoc);
    else delete globalThis.location;
  });

  const cfg = makeConfig({ archives: true });
  const manifest = {
    version: 1,
    edition: 'hd',
    files: [{ name: 'patch_00.tre', id: '0'.repeat(32), bytes: 1024, priority: 0, sha256: 'a'.repeat(64) }],
  };
  const clientKey = `__w3_opfs_${++seq}`;
  globalThis[clientKey] = () => makeFakeModule({}, { withArchives: true, withOpfs: true });
  t.after(() => { delete globalThis[clientKey]; });

  let opfsError = new Error('opfs-boom');
  let triggerSupersede = null;
  const opfsKey = `__w3_opfs_mod_${++seq}`;
  globalThis[opfsKey] = async () => {
    if (triggerSupersede) triggerSupersede();
    throw opfsError;
  };
  t.after(() => { delete globalThis[opfsKey]; });

  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '/native/' + cfg.entry) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export default opts => globalThis[${JSON.stringify(clientKey)}](opts);`) };
      }
      if (specifier === './opfs-import.mjs' || specifier === '/native/native-opfs-import.mjs') {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`export const attachArchiveCache = (...a) => globalThis[${JSON.stringify(opfsKey)}](...a);`) };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());

  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/native/config.json') return Response.json(cfg);
    if (url === '/native/archive/manifest') return Response.json(manifest);
    return new Response('[ClientGame]\n', { headers: { 'content-type': 'text/plain' } });
  });

  await boot(doc);
  assert.ok(warnings.some(w => w.includes('browser archive cache unavailable') && w.includes('opfs-boom')));

  // When superseded before attachArchiveCache rejects, assertCurrent() runs first and no warning is logged.
  warnings.length = 0;
  opfsError = new Error('superseded-opfs-boom');
  const firstBoot = boot(doc);
  triggerSupersede = () => {
    triggerSupersede = null;
    // Start a second boot that immediately fails config fetch, advancing screenReaderEpoch.
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('second-boot-stop'); };
    boot(doc).catch(() => {});
    globalThis.fetch = origFetch;
  };
  const firstResult = await firstBoot;
  assert.equal(firstResult, null);
  assert.equal(warnings.filter(w => w.includes('superseded-opfs-boom')).length, 0);
});
