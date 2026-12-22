import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as bootMod from '../public/native/boot.mjs';
import { attachUserProfile, boot } from '../public/native/boot.mjs';

const BOOT_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const NS = 'swg-v1-historical-0123456789ab';

function withBootGlobals(t) {
  const saved = ['crossOriginIsolated', '__swgBootTelemetry', '__swgScreenSnapshot', 'addEventListener', 'removeEventListener']
    .map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, writable: true, value: true });
  Object.defineProperty(globalThis, 'addEventListener', { configurable: true, writable: true, value: () => {} });
  Object.defineProperty(globalThis, 'removeEventListener', { configurable: true, writable: true, value: () => {} });
  t.after(() => {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  });
}

function makeStatus({ withSetAttribute = true } = {}) {
  const attrs = new Map();
  const classes = new Set();
  const status = {
    textContent: '',
    hidden: false,
    attrs,
    classes,
    classList: {
      toggle(name, force) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
    },
  };
  if (withSetAttribute) {
    status.setAttribute = (k, v) => attrs.set(k, v);
  }
  return status;
}

function makeDoc(status) {
  const canvas = { hidden: false, focus() {} };
  const draw = { hidden: false };
  return {
    title: '',
    getElementById(id) {
      if (id === 'status') return status;
      if (id === 'canvas') return canvas;
      if (id === 'draw') return draw;
      return null;
    },
  };
}

function registerClientMock(t, entry, source) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier !== '/native/' + entry) return next(specifier, context);
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
    },
  });
  t.after(() => hooks.deregister());
}

test('W10-1: boot.mjs preserves exactly 13 exports', () => {
  assert.equal(Object.keys(bootMod).length, 13);
});

test('W10-2: confirmSelection sends X-SWG-Boot header on config.json re-checks', async t => {
  withBootGlobals(t);
  t.mock.method(console, 'warn', () => {});
  const entry = 'w10-confirm-header.mjs';
  registerClientMock(t, entry, `
    export default () => ({
      FS: { mkdir() {}, chdir() {}, writeFile() {} },
      callMain() {},
    });
  `);
  const config = {
    ready: true,
    edition: 'historical',
    entry,
    present: 'canvas',
    profileNamespace: NS,
    cfgs: ['client.cfg'],
    args: ['--'],
    bootId: BOOT_ID,
  };
  const configHeaders = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    if (url === '/native/config.json') {
      configHeaders.push(init.headers ?? {});
      return Response.json(config);
    }
    if (url === '/native/cfg/client.cfg') {
      assert.equal(init.headers?.['X-SWG-Boot'], BOOT_ID);
      return new Response('[Client]\n');
    }
    throw new Error('unexpected fetch: ' + url);
  });

  const status = makeStatus();
  await boot(makeDoc(status));
  assert.equal(configHeaders.length, 3);
  assert.equal(configHeaders[0]['X-SWG-Boot'], undefined);
  assert.equal(configHeaders[1]['X-SWG-Boot'], BOOT_ID);
  assert.equal(configHeaders[2]['X-SWG-Boot'], BOOT_ID);
});

test('W10-3: attachUserProfile cleans up IDBFS and calls SWGUSERFS.detach without flush on syncfs error', async t => {
  t.mock.method(console, 'warn', () => {});
  const events = [];
  const syncError = new Error('idbfs sync failed');
  let screenshotDetached = 0;

  const Module = {
    IDBFS: { kind: 'idbfs' },
    SWGUSERFS: {
      async attach() { events.push(['userfs.attach']); },
      detach(mp) { events.push(['userfs.detach', mp]); },
      flush() { events.push(['userfs.flush']); },
    },
    FS: {
      mkdir(dir) { events.push(['mkdir', dir]); },
      mount(_fs, _opts, dir) { events.push(['mount', dir]); },
      symlink(src, dst) { events.push(['symlink', src, dst]); },
      syncfs(populate, cb) {
        events.push(['syncfs', populate]);
        cb(syncError);
      },
      unlink(path) { events.push(['unlink', path]); },
      unmount(dir) { events.push(['unmount', dir]); },
      rmdir(dir) { events.push(['rmdir', dir]); },
    },
  };

  await assert.rejects(
    () => attachUserProfile(Module, { profileNamespace: NS }, {}, {
      screenshots: {
        attachToUserFs() {
          return () => { screenshotDetached++; };
        },
      },
    }),
    err => err === syncError
  );

  assert.equal(screenshotDetached, 1);
  assert.deepEqual(events, [
    ['userfs.attach'],
    ['mkdir', '/profile-' + NS],
    ['mount', '/profile-' + NS],
    ['symlink', '/profile-' + NS, '/profile'],
    ['syncfs', true],
    ['unlink', '/profile'],
    ['unmount', '/profile-' + NS],
    ['rmdir', '/profile-' + NS],
    ['userfs.detach', '/swg'],
  ]);
});

test('W10-4: attachUserProfile fallback stops matching SWGUSERFS.mounts timers/ops without flushing', async t => {
  t.mock.method(console, 'warn', () => {});
  const cleared = [];
  const origClearTimeout = globalThis.clearTimeout;
  globalThis.clearTimeout = id => cleared.push(id);
  t.after(() => { globalThis.clearTimeout = origClearTimeout; });

  const swgMount = { mountpoint: '/swg', tracking: true, timer: 42, ops: [['put', 'a'], ['del', 'b']] };
  const otherMount = { mountpoint: '/other', tracking: true, timer: 99, ops: [['put', 'c']] };
  let flushes = 0;
  const syncError = new Error('sync boom');

  const Module = {
    IDBFS: {},
    SWGUSERFS: {
      async attach() {},
      flush() { flushes++; },
      mounts: [otherMount, swgMount],
    },
    FS: {
      mkdir() {},
      mount() {},
      syncfs(_populate, cb) { cb(syncError); },
      unmount() {},
      rmdir() {},
    },
  };

  await assert.rejects(
    () => attachUserProfile(Module, { profileNamespace: NS }, {}),
    err => err === syncError
  );

  assert.equal(flushes, 0);
  assert.equal(swgMount.tracking, false);
  assert.equal(swgMount.timer, 0);
  assert.deepEqual(swgMount.ops, []);
  assert.deepEqual(cleared, [42]);
  assert.equal(otherMount.tracking, true);
  assert.equal(otherMount.timer, 99);
  assert.deepEqual(otherMount.ops, [['put', 'c']]);
});

test('W10-5: attachUserProfile only reverses FS steps that succeeded and tolerates cleanup throws', async t => {
  t.mock.method(console, 'warn', () => {});
  const events = [];
  const mountErr = new Error('mount failed');

  await assert.rejects(
    () => attachUserProfile({
      IDBFS: {},
      FS: {
        mkdir(dir) { events.push(['mkdir', dir]); },
        mount() { throw mountErr; },
        symlink(src, dst) { events.push(['symlink', src, dst]); },
        unlink(p) { events.push(['unlink', p]); },
        unmount(d) { events.push(['unmount', d]); },
        rmdir(d) { events.push(['rmdir', d]); },
        syncfs(_p, cb) { cb(null); },
      },
    }, { profileNamespace: NS }, {}),
    err => err === mountErr
  );
  assert.deepEqual(events, [
    ['mkdir', '/profile-' + NS],
    ['rmdir', '/profile-' + NS],
  ]);

  const symlinkErr = new Error('symlink failed');
  events.length = 0;
  await assert.rejects(
    () => attachUserProfile({
      IDBFS: {},
      SWGUSERFS: {
        async attach() {},
        detach() { throw new Error('detach threw'); },
      },
      FS: {
        mkdir(dir) { events.push(['mkdir', dir]); },
        mount(_f, _o, dir) { events.push(['mount', dir]); },
        symlink() { throw symlinkErr; },
        unlink(p) { events.push(['unlink', p]); },
        unmount(d) { events.push(['unmount', d]); throw new Error('unmount threw'); },
        rmdir(d) { events.push(['rmdir', d]); throw new Error('rmdir threw'); },
        syncfs(_p, cb) { cb(null); },
      },
    }, { profileNamespace: NS }, {}),
    err => err === symlinkErr
  );
  assert.deepEqual(events, [
    ['mkdir', '/profile-' + NS],
    ['mount', '/profile-' + NS],
    ['unmount', '/profile-' + NS],
    ['rmdir', '/profile-' + NS],
  ]);
});

test('W10-6: superseded boot after attachUserProfile cleans up SWGUSERFS without flush', async t => {
  withBootGlobals(t);
  t.mock.method(console, 'warn', () => {});
  const entry = 'w10-superseded-attach.mjs';
  registerClientMock(t, entry, `
    export const events = [];
    export let releaseAttach;
    export const attachStarted = new Promise(resolve => { globalThis.__w10AttachStarted = resolve; });
    export default () => ({
      FS: { mkdir() {}, chdir() {}, writeFile() {} },
      SWGUSERFS: {
        async attach({ namespace }) {
          events.push(['attach', namespace]);
          globalThis.__w10AttachStarted?.();
          await new Promise(resolve => { releaseAttach = resolve; });
        },
        detach(mp) { events.push(['detach', mp]); },
        flush() { events.push(['flush']); },
      },
      callMain() { events.push(['callMain']); },
    });
  `);

  const configA = {
    ready: true,
    edition: 'historical',
    entry,
    present: 'canvas',
    profileNamespace: NS,
    cfgs: ['client.cfg'],
    args: ['--'],
    bootId: BOOT_ID,
  };
  let fetchCalls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/native/config.json') {
      fetchCalls++;
      return Response.json(configA);
    }
    if (url === '/native/cfg/client.cfg') return new Response('[Client]\n');
    if (url === '/native/native-screenshots.mjs') throw new Error('no screenshots');
    throw new Error('unexpected fetch: ' + url);
  });

  const mod = await import('/native/' + entry);
  const status = makeStatus();
  const doc = makeDoc(status);

  const firstBoot = boot(doc);
  await mod.attachStarted;

  // Trigger a second boot while the first is awaiting SWGUSERFS.attach().
  // Make the second boot abort quickly right after superseding boot 1.
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (fetchCalls >= 3 && url === '/native/config.json') {
      return new Response(JSON.stringify({ error: 'superseded-stop' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    }
    return origFetch(url, init);
  };
  await assert.rejects(() => boot(doc), /superseded-stop/);

  // Now let the first boot's attachUserProfile resolve.
  mod.releaseAttach();
  const firstResult = await firstBoot;
  assert.equal(firstResult, null);
  assert.deepEqual(mod.events, [
    ['attach', NS],
    ['detach', '/swg'],
  ]);
  delete globalThis.__w10AttachStarted;
});

test('W10-7: setNativeStatus sets ARIA role alert on error and status otherwise, safely when setAttribute missing', async t => {
  withBootGlobals(t);
  t.mock.method(console, 'warn', () => {});
  const entry = 'w10-aria-role.mjs';
  registerClientMock(t, entry, `
    export let opts;
    export default o => {
      opts = o;
      return {
        FS: { mkdir() {}, chdir() {}, writeFile() {} },
        callMain() {},
      };
    };
  `);
  const config = {
    ready: true,
    edition: 'historical',
    entry,
    present: 'canvas',
    profileNamespace: NS,
    cfgs: [],
    args: ['--'],
    bootId: BOOT_ID,
  };
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/native/config.json') return Response.json(config);
    throw new Error('unexpected fetch: ' + url);
  });

  const status = makeStatus({ withSetAttribute: true });
  await boot(makeDoc(status));
  assert.equal(status.attrs.get('role'), 'status');
  assert.equal(status.hidden, true);

  const mod = await import('/native/' + entry);
  mod.opts.onAbort('boom');
  assert.equal(status.attrs.get('role'), 'alert');
  assert.equal(status.classes.has('error'), true);
  assert.equal(status.hidden, false);

  mod.opts.onExit(0);
  assert.equal(status.attrs.get('role'), 'status');
  assert.equal(status.classes.has('error'), false);

  // Mock without setAttribute must not throw.
  const noAttrStatus = makeStatus({ withSetAttribute: false });
  await boot(makeDoc(noAttrStatus));
  assert.doesNotThrow(() => mod.opts.onAbort('boom'));
  assert.doesNotThrow(() => mod.opts.onExit(0));
});
