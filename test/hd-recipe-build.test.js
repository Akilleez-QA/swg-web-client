// HD packs rebuilt from a recipe and the player's own client. Made-up bytes only: no game files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { buildFromRecipe, nameCrc, readRecipe, applyRecipeOps } from '../lib/hd-recipe.js';

const sha = b => createHash('sha256').update(b).digest('hex');
const u32 = (...v) => Buffer.from(new Uint32Array(v).buffer);

// A stock-style archive: members zlib-compressed, tables compressed.
function tre(path, files) {
  const f = files.map(([n, d]) => [nameCrc(n), n, d]).sort((a, b) => a[0] - b[0]);
  const body = [], toc = [], names = [];
  let at = 36, nameAt = 0;
  for (const [c, n, d] of f) {
    const z = deflateSync(d);
    toc.push(u32(c, d.length, at, 2, z.length, nameAt)); body.push(z); names.push(Buffer.from(n + '\0'));
    at += z.length; nameAt += n.length + 1;
  }
  const tz = deflateSync(Buffer.concat(toc)), nz = deflateSync(Buffer.concat(names));
  writeFileSync(path, Buffer.concat([Buffer.from('EERT5000'), u32(f.length, at, 2, tz.length, 2, nz.length, nameAt), ...body, tz, nz]));
}

// The released archive, written independently of the builder: stored members, CRC order, names, MD5 list.
function released(files) {
  const f = files.map(x => ({ ...x, crc: nameCrc(x.path) })).sort((a, b) => a.crc - b.crc);
  let at = 36, nameAt = 0;
  const toc = [], names = [];
  for (const x of f) { toc.push(u32(x.crc, x.data.length, at, 0, x.data.length, nameAt)); names.push(Buffer.from(x.path + '\0')); at += x.data.length; nameAt += x.path.length + 1; }
  const md5 = f.map(x => createHash('md5').update(x.data).digest());
  return Buffer.concat([Buffer.from('EERT5000'), u32(f.length, at, 0, 24 * f.length, 0, nameAt, nameAt), ...f.map(x => x.data), ...toc, ...names, ...md5]);
}

// items: [{ path, data, src: [[name, bytes]], ops: [[...u32]], own }]
function recipe(path, items, { name = 'made_up_built.tre', pack = 'made_up' } = {}) {
  const blocks = [];
  let off = 0;
  const put = b => { const z = deflateSync(b); blocks.push(z); const r = [off, z.length, b.length]; off += z.length; return r; };
  const files = [...items].sort((a, b) => (a.path < b.path ? -1 : 1)).map(x => ({
    path: x.path, size: x.data.length, sha256: sha(x.data), src: x.src.map(([n, b]) => ({ path: n, size: b.length, sha256: sha(b) })),
    ops: put(Buffer.concat(x.ops.map(o => u32(...o)))), own: put(x.own),
  }));
  const archive = released(items);
  const head = Buffer.from(JSON.stringify({ format: 1, pack, output: { name, files: files.length, bytes: archive.length, sha256: sha(archive) }, files }));
  const z = deflateSync(head);
  writeFileSync(path, Buffer.concat([Buffer.from('HDRCP001'), u32(z.length, head.length), z, ...blocks]));
  return archive;
}

// Two made-up client archives: 'new' holds a later a.msh, 'old' the earlier one plus b.sht and c.dds.
function made(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hd-recipe-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const client = join(dir, 'client'), out = join(dir, 'out');
  mkdirSync(client); mkdirSync(out);
  const aOld = randomBytes(900), aNew = randomBytes(960), b = randomBytes(400), c = randomBytes(5000);
  tre(join(client, 'made_up_old.tre'), [['test/a.msh', aOld], ['test/b.sht', b], ['test/c.dds', c]]);
  tre(join(client, 'made_up_new.tre'), [['test/a.msh', aNew]]);
  const own1 = randomBytes(5 + 25 * 16), own2 = randomBytes(9);
  const items = [
    { path: 'test/a.msh', src: [['test/a.msh', aOld]], ops: [[0, 0, 0, 100], [1, 5], [2, 0, 100, 32, 25, 16]], own: own1,   // needs the older copy
      data: Buffer.concat([aOld.subarray(0, 100), own1.subarray(0, 5), ...Array.from({ length: 25 }, (_, j) => Buffer.concat([aOld.subarray(100 + 32 * j, 132 + 32 * j), own1.subarray(5 + 16 * j, 21 + 16 * j)]))]) },
    { path: 'test/w2_b.sht', src: [['test/b.sht', b], ['test/a.msh', aNew]], ops: [[0, 0, 0, 200], [1, 9], [0, 1, 64, 128], [0, 0, 200, 200]], own: own2,
      data: Buffer.concat([b.subarray(0, 200), own2, aNew.subarray(64, 192), b.subarray(200, 400)]) },
    { path: 'test/c_hd.dds', src: [['test/c.dds', c]], ops: [[0, 0, 128, 4872]], own: Buffer.alloc(0), data: c.subarray(128) },
    { path: 'test/ours.dds', src: [], ops: [[1, 3000]], own: randomBytes(3000) },
  ];
  items[3].data = items[3].own;
  const recipePath = join(dir, 'made_up.recipe');
  const expected = recipe(recipePath, items);
  const originals = () => readdirSync(client).map(n => n + ':' + sha(readFileSync(join(client, n)))).join(' ');
  return { dir, client, out, recipe: recipePath, expected, items, originals, aOld, b, c };
}
const run = (w, extra = {}) => buildFromRecipe({ recipe: w.recipe, client: w.client, out: w.out, enabled: true, freeBytes: () => 2 ** 40, ...extra });

test('recipe: rebuilds the released archive byte for byte from the older copy, and never writes an original', async t => {
  const w = made(t), before = w.originals(), seen = [];
  const r = await run(w, { progress: p => seen.push(p) });
  assert.equal(r.state, 'built');
  assert.ok(readFileSync(join(w.out, 'made_up_built.tre')).equals(w.expected));
  assert.deepEqual(readdirSync(w.out), ['made_up_built.tre']);
  assert.equal(w.originals(), before);
  assert.deepEqual(seen.map(p => p.phase), ['building', 'building', 'building', 'building', 'checking', 'done']);
  assert.ok(seen.every(p => p.total === w.expected.length && p.files === 4));
  assert.equal((await run(w)).state, 'present');
});

test('recipe: switched off unless asked for', async t => {
  const w = made(t);
  await assert.rejects(buildFromRecipe({ recipe: w.recipe, client: w.client, out: w.out, enabled: false }), e => e.code === 'off');
  await assert.rejects(buildFromRecipe({ recipe: w.recipe, client: w.client, out: w.out }), e => e.code === 'off' && /SWG_HD_RECIPES=1/.test(e.message));
  assert.deepEqual(readdirSync(w.out), []);
});

test('recipe: a missing or different original is named before anything is written', async t => {
  const w = made(t);
  tre(join(w.client, 'made_up_old.tre'), [['test/a.msh', w.aOld], ['test/b.sht', w.b]]);
  await assert.rejects(run(w), e => e.code === 'missing' && /test\/c\.dds/.test(e.message) && e.files.join() === 'test/c.dds');
  assert.deepEqual(readdirSync(w.out), []);
  tre(join(w.client, 'made_up_old.tre'), [['test/a.msh', w.aOld], ['test/b.sht', w.b], ['test/c.dds', randomBytes(10)]]);
  await assert.rejects(run(w), e => e.code === 'different' && /test\/c\.dds/.test(e.message));
  const c2 = Buffer.from(w.c); c2[4000] ^= 1;   // same size, other bytes
  tre(join(w.client, 'made_up_old.tre'), [['test/a.msh', w.aOld], ['test/b.sht', w.b], ['test/c.dds', c2]]);
  await assert.rejects(run(w), e => e.code === 'different' && /original game file test\/c\.dds differs/.test(e.message));
  assert.ok(!existsSync(join(w.out, 'made_up_built.tre')));
});

test('recipe: an interrupted build resumes from its journal and ends identical', async t => {
  const w = made(t);
  let calls = 0;
  await assert.rejects(run(w, { journalEvery: { files: 1, bytes: 2 ** 30 }, progress: p => { if (p.phase === 'building' && ++calls === 2) throw Error('power cut'); } }), /power cut/);
  assert.ok(existsSync(join(w.out, 'made_up_built.tre.part')) && existsSync(join(w.out, 'made_up_built.tre.part.json')));
  const again = [];
  const r = await run(w, { progress: p => again.push(p) });
  assert.equal(r.state, 'built');
  assert.equal(again.filter(p => p.phase === 'building').length, 2);
  assert.ok(readFileSync(join(w.out, 'made_up_built.tre')).equals(w.expected));
  assert.deepEqual(readdirSync(w.out), ['made_up_built.tre']);
});

test('recipe: an original that changes during the build stops it', async t => {
  const w = made(t);
  const old = join(w.client, 'made_up_old.tre');
  await assert.rejects(run(w, { progress: p => { if (p.done === 1) utimesSync(old, new Date(), new Date(Date.now() + 5000)); } }),
    e => e.code === 'changed' && /made_up_old\.tre/.test(e.message));
  assert.ok(!existsSync(join(w.out, 'made_up_built.tre')));
});

test('recipe: disk space is checked first, with 1 GiB spare', async t => {
  const w = made(t);
  await assert.rejects(run(w, { freeBytes: () => 2 ** 30 }), e => e.code === 'space' && /made_up_built\.tre/.test(e.message));
  assert.deepEqual(readdirSync(w.out), []);
  assert.equal((await run(w, { freeBytes: () => 2 ** 30 + w.expected.length })).state, 'built');
});

test('recipe: a different file of the same name in the output folder is never replaced', async t => {
  const w = made(t);
  writeFileSync(join(w.out, 'made_up_built.tre'), 'not ours');
  await assert.rejects(run(w), e => e.code === 'exists');
  assert.equal(readFileSync(join(w.out, 'made_up_built.tre'), 'utf8'), 'not ours');
});

test('recipe: damaged or unknown recipes are refused', async t => {
  const w = made(t);
  const bytes = readFileSync(w.recipe), { head, data } = readRecipe(bytes);
  assert.equal(head.files.length, 4);
  const f = head.files.find(x => x.path === 'test/c_hd.dds');
  const ops = o => { const z = deflateSync(Buffer.concat(o.map(x => u32(...x)))); return [Buffer.concat([data, z]), { ...f, ops: [data.length, z.length, 4 * o.flat().length] }]; };
  const src = [w.c];
  const ok = ops([[0, 0, 128, 4872]]);
  assert.ok(applyRecipeOps(ok[1], ok[0], src).equals(w.c.subarray(128)));
  for (const bad of [[[0, 0, 128, 4873]], [[0, 0, 4294967295, 10]], [[0, 1, 0, 10]], [[9, 0]], [[2, 0, 0, 4294967295, 2, 0]], [[0, 0, 128, 4000]], [[1, 1]]]) {
    const [d, file] = ops(bad);
    assert.throws(() => applyRecipeOps(file, d, src), e => e.code === 'recipe', JSON.stringify(bad));
  }
  const reheader = h => { const j = Buffer.from(JSON.stringify(h)), z = deflateSync(j); return Buffer.concat([Buffer.from('HDRCP001'), u32(z.length, j.length), z, data]); };
  assert.throws(() => readRecipe(reheader({ ...head, format: 2 })), e => e.code === 'recipe');
  assert.throws(() => readRecipe(reheader({ ...head, output: { ...head.output, bytes: head.output.bytes + 1 } })), e => e.code === 'recipe');
  assert.throws(() => readRecipe(reheader({ ...head, files: head.files.map(x => ({ ...x, path: '../' + x.path })) })), e => e.code === 'recipe');
  assert.throws(() => readRecipe(Buffer.concat([Buffer.from('HDRCP001'), u32(17 * 2 ** 20, 10)])), e => e.code === 'recipe');
  assert.throws(() => readRecipe(Buffer.from('HDRCP002')), e => e.code === 'recipe');
});

test('recipe: a recipe cut short is refused without touching the output folder', async t => {
  const w = made(t);
  const bytes = readFileSync(w.recipe);
  writeFileSync(w.recipe, bytes.subarray(0, bytes.length - 10));
  await assert.rejects(run(w), e => e.code === 'recipe');
  assert.deepEqual(readdirSync(w.out), []);
});
