// The page's side of "HD models and textures" (public/native/boot.mjs, hdChoice). The gateway here is a stand-in that
// speaks /native/hd-choice.json; the real one has its own tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = process.env.HD_CHOICE_PAGE ?? new URL('../public/native/boot.mjs', import.meta.url);
const code = readFileSync(src, 'utf8');
const hdChoice = new Function('BASE', /^const HD_STATES = .*$/m.exec(code)[0] + '\n' + /^async function askHd\([\s\S]*?^async function hdChoice\([\s\S]*?^\}$/m.exec(code)[0] + '\nreturn hdChoice;')('/native/');

function fake(now) {
  const g = { now: { hd: false, installed: false, state: 'none', bytesDone: 0, bytesTotal: 56.2e9, freeBytes: 200.9e9, enoughSpace: true, ...now }, posts: [], refuse: false };
  g.load = async (path, init) => {
    assert.equal(path, '/native/hd-choice.json');
    if (init.method === 'POST') {
      assert.equal(init.headers['x-swg-hd'], '1');
      const post = JSON.parse(init.body); g.posts.push(post);
      if (g.refuse) return { ok: false, json: async () => ({ ...g.now, reasonCode: 'no_space' }) };
      if ('hd' in post) { g.now.hd = post.hd; if (g.now.state !== 'complete') g.now.state = post.hd ? 'downloading' : 'none'; }
      if ('paused' in post) g.now.state = post.paused ? 'paused' : 'downloading';
    }
    return { ok: true, json: async () => ({ ...g.now }) };
  };
  return g;
}
const sees = c => [c.state, c.percent, c.gigabytes, c.gigabytesFree, c.enoughSpace, c.paused, c.wanted];

test('size and free space are known before the first click', async () => {
  const g = fake(); assert.deepEqual(sees(await hdChoice(false, g.load)), [1, 0, 57, 200, true, false, false]);
  assert.deepEqual(g.posts, []);
});

test('only OK starts the download, and this run keeps its files', async () => {
  const g = fake(), c = await hdChoice(false, g.load);
  c.wanted = true; await c.ask();
  assert.deepEqual([g.posts, c.wanted, c.state], [[], true, 1]);   // news never undoes a click
  await c.save();
  assert.deepEqual([g.posts, c.state, c.inUse, c.wanted], [[{ hd: true }], 2, false, true]);
  await c.save(); assert.equal(g.posts.length, 1);
});

test('progress moves on; 100 % is never said before everything is complete', async () => {
  const g = fake({ hd: true, state: 'downloading' }), c = await hdChoice(false, g.load);
  g.now.bytesDone = 28.1e9; await c.ask(); assert.equal(c.percent, 50);
  g.now.bytesDone = g.now.bytesTotal; await c.ask(); assert.deepEqual([c.percent, c.state], [99, 2]);
  g.now.state = 'complete'; await c.ask(); assert.deepEqual([c.state, c.inUse], [4, false]);
});

test('pause, resume and cancel', async () => {
  const g = fake({ hd: true, state: 'downloading' }), c = await hdChoice(false, g.load);
  await c.pause(false); assert.deepEqual(g.posts, []);
  await c.pause(true); assert.deepEqual([c.paused, c.failed, c.state], [true, false, 3]);
  await c.pause(false); assert.deepEqual([c.paused, c.state], [false, 2]);
  c.wanted = false; await c.save();
  assert.deepEqual([g.posts, c.state], [[{ paused: true }, { paused: false }, { hd: false }], 1]);
});

test('a download that stops by itself shows as paused', async () => {
  const g = fake({ hd: true, state: 'downloading' }), c = await hdChoice(false, g.load);
  Object.assign(g.now, { state: 'paused', reasonCode: 'no_space', enoughSpace: false }); await c.ask();
  assert.deepEqual([c.paused, c.failed, c.state, c.enoughSpace], [true, true, 3, false]);
});

test('a refused change is said until the next click, and the earlier choice stands', async () => {
  const g = fake(), c = await hdChoice(false, g.load);
  g.refuse = true; c.wanted = true; await c.save();
  assert.deepEqual([c.notSaved, c.wanted], [true, false]);
  await c.ask(); assert.equal(c.notSaved, true);
  c.wanted = true; assert.equal(c.notSaved, false);
  g.refuse = false; await c.save(); assert.deepEqual([c.notSaved, c.wanted, c.state], [false, true, 2]);
  g.refuse = true; await c.pause(true); assert.deepEqual([c.paused, c.state], [false, 2]);
});

test('files left out are counted for the row', async () => {
  const c = await hdChoice(true, fake({ hd: true, state: 'complete', leftOut: 1294 }).load); assert.deepEqual([c.leftOut, c.failed], [1294, false]);
});

test('HD in use can be left for the original files', async () => {
  const g = fake({ hd: true, installed: true, state: 'complete' }), c = await hdChoice(true, g.load);
  c.wanted = false; await c.save();
  assert.deepEqual([g.posts, c.inUse, c.wanted, c.state], [[{ hd: false }], true, false, 4]);
});

test('without a proper answer the rows stay hidden', async () => {
  for (const load of [async () => { throw Error('offline'); }, fake({ state: 'other' }).load, fake({ hd: 1 }).load]) {
    const c = await hdChoice(true, load);
    assert.deepEqual([c.state, c.inUse, c.wanted], [0, true, true]);
    c.save(); c.pause(true); c.ask();
  }
});

test('a late failed OK cannot undo a newer OK for the same HD value', async () => {
  const g = fake({ hd: true, state: 'downloading' });
  const first = Promise.withResolvers();
  let writes = 0;
  const c = await hdChoice(true, (path, init) =>
    init.method === 'POST' && ++writes === 1 ? first.promise : g.load(path, init));
  c.wanted = false;
  const old = c.save();
  await Promise.resolve();
  const newer = c.save();
  first.reject(Error('offline'));
  await Promise.all([old, newer]);
  assert.deepEqual([c.wanted, g.now.hd, c.unsaved, c.notSaved], [false, false, false, false]);
  await c.save(); // OK on an unrelated graphics option must not start a download.
  assert.equal(writes, 2);
});

test('a late pause reply does not hide a queued resume or lose the next pause', async () => {
  const g = fake({ hd: true, state: 'downloading' });
  const resume = Promise.withResolvers();
  const c = await hdChoice(true, async (path, init) => {
    if (init.method === 'POST' && JSON.parse(init.body).paused === false) await resume.promise;
    return g.load(path, init);
  });
  const first = c.pause(true);
  const second = c.pause(false);
  await first;
  const final = c.pause(true);
  resume.resolve();
  await Promise.all([second, final]);
  assert.deepEqual(g.posts, [{ paused: true }, { paused: false }, { paused: true }]);
  assert.equal(c.paused, true);
  assert.equal(g.now.state, 'paused');
});

test('retrying a successful HD cancellation also retires a queued pause retry', async () => {
  const g = fake({ hd: true, state: 'downloading' });
  const cancel = Promise.withResolvers(), attempts = [];
  const c = await hdChoice(true, async (path, init) => {
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      attempts.push(body);
      if (attempts.length <= 3 || 'paused' in body) throw Error('offline');
      await cancel.promise;
    }
    return g.load(path, init);
  });
  c.wanted = false; await c.save();
  await c.pause(true);
  c.wanted = false; await c.save();
  c.warn(); c.retry();
  await Promise.resolve();
  assert.deepEqual(attempts[3], { hd: false });
  cancel.resolve();
  await c.saving;
  assert.equal(attempts.length, 4, 'an obsolete pause must not go out after cancellation');
  assert.deepEqual([g.now.hd, c.paused, c.unsaved], [false, false, false]);
});
