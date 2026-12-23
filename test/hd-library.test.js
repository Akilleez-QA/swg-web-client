import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { install } from '../tools/hd-library.mjs';
import { earlierRelease, release } from '../lib/hd-release.js';
import { openLibrary, selection, isOrmSheet, verifyArchive } from '../lib/hd-library.js';

const sha = data => createHash('sha256').update(data).digest('hex');
const u32 = (...values) => {
  const data = Buffer.alloc(values.length*4);
  values.forEach((v,i)=>data.writeUInt32LE(v,4*i));
  return data;
};
function tiny(name, data = Buffer.from('local pixels')) {
  const body = deflateSync(data), filename = Buffer.from(name+'\0');
  const table = u32(0,data.length,36,2,body.length,0);
  return Buffer.concat([Buffer.from('EERT5000'),
    u32(1,36+body.length,0,table.length,0,filename.length,filename.length),body,table,filename]);
}
function bc3() {
  // 4x2, 2x1 and 1x1 each fit in a single compressed block.
  const b=Buffer.alloc(128+3*16);
  b.write('DDS ');
  b.write('DXT5',84);
  for (const [pos,value] of [[4,124],[12,2],[16,4],[28,3],[76,32],[80,4]]) b.writeUInt32LE(value,pos);
  return b;
}
const item = 'texture/foo.dds', mask = 'texture/pbr/orm/foo_orm.dds';
const row = (name,data) => ({name,bytes:data.length,files:1,sha256:sha(data)});
async function lab(t, body = tiny(item), maps = tiny(mask,bc3())) {
  const root = await realpath(await mkdtemp(join(tmpdir(),'hd library ')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file = join(root,'selected.json');
  const starter = row('akilleez_hd_web_starter.tre',body);
  const material = row('akilleez_hd_pbr_orm_01.tre',maps);
  const catalog = {tag:'test',starterTag:'try',starter:[starter],core:[starter],materials:[material],
    aliases:{models:{'shader/new.sht':'shader/base.sht'}}};
  const path = join(root,starter.name);
  const run = options => install({root,file,catalog,tier:'starter',log:()=>{},...options});
  return {root,file,catalog,starter,material,path,body,maps,run,open:()=>openLibrary(file,catalog)};
}

test('published library tiers have exact totals and disjoint deployment sets',()=>{
  for (const [tier,count,bytes,files] of [
    ['starter',1,394439898,378],['core',30,56780111505,56187],['full',40,77779705498,74807]
  ]) {
    const s=selection(tier);
    assert.deepEqual([s.rows.length,s.bytes,s.files],[count,bytes,files]);
    for (const r of s.rows) assert(r.bytes<2**31);
  }
  assert.deepEqual(selection('full').rows.slice(0,30),selection('core').rows);
  assert(!selection('full').rows.some(r=>r.name===selection('starter').rows[0].name));
  for (const tier of ['__proto__','toString','beta','',null]) assert.throws(()=>selection(tier));
  // Libraries checked before two packs were replaced: the receipts of that time carry these ids.
  assert.deepEqual(['core','full'].map(tier=>selection(tier,earlierRelease).id),['dea172cab0af294cceb8cf5a4ebcb38ab81e26bb1f28cd9d669da356148eafda','3face4028ca4e790b073435cc3b1dff8a397a81a7bb6821e93a7a33be1ef4fbf']);
  assert.equal(selection('starter',earlierRelease).id,selection('starter').id);
});

test('managed archives are verified locally and read on demand, without network or extraction',async t=>{
  const l=await lab(t);
  await writeFile(l.path,l.body);
  await writeFile(join(l.root,l.material.name),l.maps);
  const status=await l.run({tier:'full'});
  assert.equal(status.companions,1);
  assert.equal(status.project,2);
  const library=l.open();
  assert.deepEqual(library.textureInfo(item),{archive:l.starter.name,length:12});
  assert.deepEqual(library.textureInfo(mask),{archive:l.material.name,length:bc3().length});
  for(const key of ['texture/absent.dds','texture/../foo.dds','shader/new.sht','toString',null])
    assert.equal(library.textureInfo(key),undefined);
  assert.equal(library.alias('shader/new.sht'),'shader/base.sht');
  assert.equal(library.alias('toString'),undefined);
  assert.equal(library.read(item).bytes.toString(),'local pixels');
  assert(library.hasCompanion(mask));
  for (const bad of ['texture/foo.dds','texture/pbr/orm/../foo_orm.dds','missing.dds'])
    assert.equal(library.hasCompanion(bad),false);
  assert.equal(library.read('../selected.json'),undefined);
  assert.equal(library.check(),undefined);
  assert.deepEqual((await readdir(l.root)).sort(),[l.material.name,l.starter.name,basename(l.file)].sort());
  await appendFile(l.path,'!');
  assert.equal(library.check().issue,'invalidRemaster');
  assert.throws(()=>library.read(item));
  assert.throws(()=>library.textureInfo(item));
  assert.throws(l.open);
});

test('a failed upgrade retains the last working library',async t=>{
  const l=await lab(t);
  await writeFile(l.path,l.body);
  await l.run();
  const previous=await readFile(l.file);
  await assert.rejects(l.run({tier:'full'}),/Missing local/);
  await writeFile(join(l.root,l.material.name),Buffer.alloc(l.maps.length));
  await assert.rejects(l.run({tier:'full'}),/Could not verify/);
  assert.deepEqual(await readFile(l.file),previous);
  assert.equal(l.open().read(item).bytes.toString(),'local pixels');
});

test('the check does not replace other settings or activate missing archives',async t=>{
  const l=await lab(t);
  await assert.rejects(l.run(),/Missing local/);
  await writeFile(l.file,'{"client":"protected"}');
  await assert.rejects(l.run(),/Refusing/);
  assert.equal(await readFile(l.file,'utf8'),'{"client":"protected"}');
  await rm(l.file);
  await writeFile(l.path,l.body);
  await l.run();
  const r=JSON.parse(await readFile(l.file));
  for (const change of [{id:'0'.repeat(64)},{tier:'other'},{stamps:[]},{root:'.'}]) {
    await writeFile(l.file,JSON.stringify({...r,...change}));
    assert.throws(l.open);
  }
});

test('symlinks cannot become a managed archive',async t=>{
  const l=await lab(t);
  const original=join(l.root,'source');
  await writeFile(original,l.body);
  try { await symlink(original,l.path,'file'); }
  catch (e) { if(e.code==='EPERM')return t.skip('Symlinks unavailable on this machine'); throw e; }
  await assert.rejects(l.run());
  assert.throws(()=>verifyArchive(l.path,l.starter));
  assert.deepEqual(await readFile(original),l.body);
});

test('catalog rejects unrecognized paths, duplicate virtual members and oversized releases',async t=>{
  const l=await lab(t,tiny(item),tiny(item));
  await writeFile(l.path,l.body);
  await writeFile(join(l.root,l.material.name),l.maps);
  await assert.rejects(l.run({tier:'full'}));
  for (const name of ['texture/../foo.dds','object/example.iff','shader/code.psh','texture/other..dds']) {
    const data=tiny(name);
    await writeFile(l.path,data);
    assert.throws(()=>verifyArchive(l.path,row(l.starter.name,data)));
  }
  for (const change of [{name:'../data.tre'},{bytes:2**31},{files:0},{sha256:'bad'}])
    assert.throws(()=>selection('starter',{...l.catalog,starter:[{...l.starter,...change}]}));
});

test('ORM requires supported single-surface BC3 and the whole authored mip chain',()=>{
  const valid=bc3();
  assert(isOrmSheet(valid));
  for (const [pos,value] of [[4,0],[16,3],[16,8192],[12,0],[24,2],[28,1],[76,0],[80,0],[84,0],[112,512]]) {
    const damaged=Buffer.from(valid);
    damaged.writeUInt32LE(value,pos);
    assert(!isOrmSheet(damaged));
  }
  assert(!isOrmSheet(valid.subarray(0,-1)));
  assert(!isOrmSheet(Buffer.concat([valid,Buffer.alloc(1)])));
});

test('a disjoint Starter stays usable until Core verifies, and Full reuses Core',async t=>{
  const l=await lab(t),core=tiny('texture/core.dds'),map=l.maps;
  const name='akilleez_hd_core_tex_01.tre';
  l.catalog.core=[row(name,core)];
  await writeFile(l.path,l.body);
  await l.run();
  const initial=await readFile(l.file);
  await assert.rejects(l.run({tier:'core'}),/Missing local/);
  assert.deepEqual(initial,await readFile(l.file));
  assert.equal(l.open().status.library,'starter');
  await writeFile(join(l.root,name),core);
  await l.run({tier:'core'});
  assert(!l.open().read(item));
  assert.equal(l.open().status.library,'core');
  await writeFile(join(l.root,l.material.name),map);
  await l.run({tier:'full'});
  assert(l.open().hasCompanion(mask));
  assert.equal(l.open().status.library,'full');
  await l.run();
  assert.equal(l.open().status.library,'starter');
  assert.deepEqual(await readFile(join(l.root,name)),core);
  assert.deepEqual(await readFile(join(l.root,l.material.name)),map);
});
