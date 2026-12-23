import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { indexToc } from '../lib/assets.js';
import { GameFiles } from '../lib/game-files.js';
import { VisualMounts } from '../lib/visual-mounts.js';
import { gateway } from '../server.js';

// All paths are inside a disposable fixture. No installed client or game network is needed.
const cat = (...items) => Buffer.concat(items.map(x => Buffer.isBuffer(x) ? x : Buffer.from(x)));
function u32(...values) {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((v,i) => out.writeUInt32LE(v,i*4));
  return out;
}
const ddsPath = 'texture/panel.dds';
const pack = 'akilleez_hd_core_tex_01.tre';
const config = (...lines) => ['[SharedFile]', 'maxSearchPriority=99', ...lines, ''].join('\n');
const hash = value => createHash('sha256').update(value).digest('hex');
function tile(pixel) {
  const data = Buffer.alloc(136);
  data.write('DDS ');
  for (const [off,v] of [[4,124],[12,4],[16,4],[28,1],[76,32],[80,4]]) data.writeUInt32LE(v,off);
  data.write('DXT1',84);
  data.writeUInt16LE(pixel,128);
  return data;
}
const red = tile(0xf800), green = tile(0x07e0), blue = tile(0x001f);
async function put(dir,path,bytes) {
  const file = join(dir,path);
  await mkdir(dirname(file), {recursive:true});
  await writeFile(file,bytes);
}

async function install(dir) {
  const bytes = deflateSync(red), archive = 'base.tre\0', name = ddsPath+'\0';
  await put(dir,'client.cfg','[SharedFile]\nsearchTOC_00_0=sku0_client.toc\nsearchTree_00_1=base.tre\n');
  await put(dir,'sku0_client.toc',cat(' COT1000',u32(0,1,24,name.length,name.length,1,archive.length),archive,
    u32(2,0,ddsPath.length,36,red.length,bytes.length),name));
  await put(dir,'base.tre',cat('EERT5000',Buffer.alloc(28),bytes));
}

// Use independent table flags and a reversed name block so a sequential
// TOC reader cannot accidentally pass TREE 0005 lookup.
function tree(members,{table=2,names=2,method=2,corrupt=false}={}) {
  const entries = Object.entries(members);
  const offsets = new Map(), strings = [], rows = [], payloads = [];
  let begin=0, start=36;
  for (const [name] of entries.slice().reverse()) {
    offsets.set(name,begin);
    strings.push(name+'\0');
    begin += name.length+1;
  }
  for (const [name,raw] of entries) {
    const bytes = !raw ? Buffer.alloc(0) : method===2 ? deflateSync(raw) : raw;
    if (corrupt && bytes.length) bytes[0] ^= 255;
    rows.push(u32(0,raw?.length ?? 0,start,method,method ? bytes.length : 0,offsets.get(name)));
    payloads.push(bytes);
    start += bytes.length;
  }
  const encoded = (data,type) => type===2 ? deflateSync(data) : data;
  const index = encoded(cat(...rows),table), labels = encoded(cat(...strings),names);
  return cat('EERT5000',u32(entries.length,start,table,index.length,names,labels.length,begin),...payloads,index,labels);
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'swg-edition-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const dir = join(root,'Local game'), file=join(root,'folders.json');
  await install(dir);
  await put(root,'folders.json',JSON.stringify({client:dir}));
  const write = (path,bytes) => put(dir,path,bytes);
  return {root,dir,file,write};
}

async function api(t,fixture,pick) {
  const game = new GameFiles({client:'',file:fixture.file,pick});
  const server = gateway(undefined,game);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:'+server.address().port;
  const action = async (body,status=200) => {
    const response=await fetch(base+'/api/game-files',{
      method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(body)
    });
    assert.equal(response.status,status);
    return response.json();
  };
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return {game,action,select:edition=>action({action:'edition',edition})};
}
async function contents(dir) {
  const hashes = {};
  for (const file of await readdir(dir,{recursive:true,withFileTypes:true})) {
    if (file.isFile()) hashes[join(file.parentPath,file.name)] = hash(await readFile(join(file.parentPath,file.name)));
  }
  return hashes;
}

test('an edition choice is saved, kept over a restart and leaves the installation intact',async t=>{
  const f=await fixture(t);
  await f.write(pack,tree({[ddsPath]:green}));
  const before=await contents(f.dir);
  const app=await api(t,f);
  const initial=await app.action({action:'status'});
  assert.equal(initial.ready,true);
  assert.equal(initial.edition,'historical');
  const selected=await app.select('hd');
  assert.equal(selected.edition,'hd');
  assert.equal(selected.overlay.project,1);
  assert.equal(selected.ready,true);
  assert.deepEqual(JSON.parse(await readFile(f.file)),{client:f.dir,edition:'hd'});
  assert.equal((await app.select('hd')).edition,'hd');
  assert.equal((await app.action({action:'recheck'})).edition,'hd');
  assert.equal((await app.select('historical')).ready,true);
  assert.equal(JSON.parse(await readFile(f.file)).edition,'historical');
  const restarted=new GameFiles({file:f.file,client:''});
  t.after(()=>restarted.close());
  assert.equal((await restarted.status()).edition,'historical');
  assert.deepEqual(await contents(f.dir),before);
});

test('unavailable pack and invalid edition actions preserve working state and preferences',async t=>{
  const f=await fixture(t);
  await f.write('client.cfg',config('searchTree_00_8=swgsource_3.0.tre'));
  await f.write('swgsource_3.0.tre',tree({[ddsPath]:blue}));
  const app=await api(t,f);
  await app.action({action:'status'});
  const saved=await readFile(f.file);
  const denied=await app.select('hd');
  assert.equal(denied.ready,true);
  assert.equal(denied.edition,'historical');
  assert.equal(denied.issue,'noRemaster');
  for(const body of [{action:'edition'},{action:'edition',edition:'HD'},{action:'edition',edition:null},
    {action:'edition',edition:'hd',folder:f.dir}]) {
    assert.deepEqual(await app.action(body,400),{error:'invalid'});
  }
  assert.equal((await app.action({action:'status'})).edition,'historical');
  assert.deepEqual(await readFile(f.file),saved);
});

test('configured loose visual alone enables HD and an empty folder alone does not',async t=>{
  const f=await fixture(t);
  await mkdir(join(f.dir,'ref1612'));
  await f.write('custom.cfg',config('searchPath_00_95=ref1612'));
  const app=await api(t,f);
  assert.equal((await app.select('hd')).issue,'noRemaster');
  await f.write('ref1612/'+ddsPath,blue);
  assert.equal((await app.select('hd')).edition,'hd');
});

// Which file the player's own packs give for a name, over the copy the game's index names.
async function reader(f) {
  const entries=new Map();
  assert.ok(indexToc(await readFile(join(f.dir,'sku0_client.toc')),entries,0));
  const mounts=new VisualMounts(f.dir,32*1024*1024);
  return {overlay:mounts.status,file:async name=>{
    const stock=entries.get(name.toLowerCase()), hit=mounts.resolve(name,stock) ?? stock;
    if(!hit || hit.deleted) return;
    if(hit.loose) return {archive:hit.archive,bytes:await readFile(hit.loose)};
    const raw=(await readFile(join(f.dir,hit.archive))).subarray(hit.offset,hit.offset+hit.packed);
    return {archive:hit.archive,bytes:hit.method===2 ? inflateSync(raw) : raw};
  }};
}
async function expectAsset(packs,name,bytes,archive) {
  assert.deepEqual(await packs.file(name),bytes && {archive,bytes},name);
}

test('direct archives accept all eight raw/deflated combinations, arbitrary name offsets and normalized keys',async t=>{
  const f=await fixture(t);
  await f.write('custom.cfg',config('searchTree_00_66="Mixed V3.0.tre" # comment'));
  for(const table of [0,2]) for(const names of [0,2]) for(const method of [0,2]) {
    await f.write('Mixed V3.0.tre',tree({'TEXTURE\\PANEL.DDS':green,'texture/b.dds':blue},{table,names,method}));
    const hd=await reader(f);
    await expectAsset(hd,'Texture/Panel.Dds',green,'Mixed V3.0.tre');
    await expectAsset(hd,'texture/b.dds',blue,'Mixed V3.0.tre');
  }
});

test('native overlay precedence uses highest priority, then SKU and path/tree/TOC order',async t=>{
  const f=await fixture(t);
  await f.write('one.tre',tree({[ddsPath]:green}));
  await f.write('two.tre',tree({[ddsPath]:blue}));
  await f.write('lab/'+ddsPath,tile(11));
  await f.write('lab2/'+ddsPath,tile(12));
  const cases=[
    [['searchTree_00_80=one.tre','searchTree_00_70=two.tre'],green,'one.tre'],
    [['searchTree_00_80=one.tre','searchTree_00_80=two.tre'],blue,'two.tre'],
    [['searchTree_01_80=one.tre','searchTree_00_80=two.tre'],green,'one.tre'],
    [['searchTree_00_80=two.tre','searchPath_00_80=lab'],blue,'two.tre'],
    [['searchTree_00_80=two.tre','searchPath_01_80=lab'],tile(11),'lab'],
    [['searchTree_00_80=two.tre','searchPath_00_95=lab'],tile(11),'lab'],
    [['searchPath_00_95=lab','searchPath_00_95=lab2'],tile(12),'lab2'],
    [['searchTree_00_8=two.tre','searchTOC_00_8=sku0_client.toc'],red,'base.tre'],
    [['searchPath_00_8=lab','searchTOC_00_8=sku0_client.toc'],red,'base.tre'],
    [['searchTree_00_70=one.tre','maxSearchPriority=60'],red,'base.tre'],
    [['[Other]','searchTree_00_80=two.tre'],red,'base.tre'],
  ];
  for(const [rows,bytes,source]of cases) {
    await f.write('custom.cfg',config(...rows));
    await expectAsset(await reader(f),ddsPath,bytes,source);
  }
});

test('drop-in release layouts mount late textures and preserve the four current geometry levels',async t=>{
  const f=await fixture(t);
  const extra='akilleez_hd_core_tex_23.tre', last='akilleez_hd_core_tex_24.tre';
  const current='akilleez_hd_wave2_geom_04.tre', stale='akilleez_hd_wave2_geom_05.tre';
  await f.write(extra,tree({[ddsPath]:green}));
  await f.write('akilleez_hd_core_tex_25.tre',tree({[ddsPath]:blue}));
  await expectAsset(await reader(f),ddsPath,green,extra);
  await f.write(last,tree({[ddsPath]:tile(13)}));
  await expectAsset(await reader(f),ddsPath,tile(13),last);
  await f.write(stale,tree({[ddsPath]:green}));
  await f.write(current,tree({[ddsPath]:blue}));
  const hd=await reader(f);
  assert.equal(hd.overlay.project,3);
  await expectAsset(hd,ddsPath,blue,current);
  await f.write('custom.cfg',config('searchTree_00_60='+stale));
  await expectAsset(await reader(f),ddsPath,green,stale);
});

test('explicit project configuration wins over discovery, including partial sets',async t=>{
  const f=await fixture(t);
  await f.write(pack,tree({[ddsPath]:green}));
  const high='akilleez_hd_wave2_geom_05.tre';
  await f.write(high,tree({[ddsPath]:blue}));
  await f.write('akilleez_hd_wave2_geom_06.tre',tree({[ddsPath]:tile(7)}));
  await expectAsset(await reader(f),ddsPath,blue,high);
  await f.write('custom.cfg',config('searchTree_00_60='+pack));
  const hd=await reader(f);
  assert.equal(hd.overlay.project,1);
  await expectAsset(hd,ddsPath,green,pack);
});

test('a direct TRE tombstone hides lower sources but a higher loose mount revives the name',async t=>{
  const f=await fixture(t);
  await f.write('deleted.tre',tree({[ddsPath]:null}));
  await f.write('below/'+ddsPath,green);
  await f.write('above/'+ddsPath,blue);
  const lower=['searchTree_00_90=deleted.tre','searchPath_00_89=below'];
  await f.write('custom.cfg',config(...lower));
  await expectAsset(await reader(f),ddsPath,undefined);
  await f.write('custom.cfg',config(...lower,'searchPath_00_95=above'));
  await expectAsset(await reader(f),ddsPath,blue,'above');
});

test('archive-only effect, program, terrain and animation table names are inspectable offline',async t=>{
  const f=await fixture(t);
  const keys=['pixel_program/test.psh','vertex_program/test.vsh','terrain/test.trn','effect/test.eft','appearance/lat/test.lat'];
  const members=Object.fromEntries(keys.map(name=>[name,Buffer.from('fixture '+name)]));
  await f.write(pack,tree(members));
  const hd=await reader(f);
  for (const name of keys) {
    await expectAsset(hd,name,members[name],pack);
  }
});

test('reopening a saved HD choice without its pack recovers historical and can retry after reinstall',async t=>{
  const f=await fixture(t);
  await f.write(pack,tree({[ddsPath]:green}));
  const app=await api(t,f);
  assert.equal((await app.select('hd')).edition,'hd');
  await rename(join(f.dir,pack),join(f.root,'away'));
  const cold=await app.action({action:'recheck'});
  assert.equal(cold.ready,true);
  assert.equal(cold.edition,'historical');
  assert.equal(cold.issue,'noRemaster');
  await rename(join(f.root,'away'),join(f.dir,pack));
  assert.equal((await app.select('hd')).edition,'hd');
});

test('a second edition switch during folder selection is rejected without changing the edition',async t=>{
  const f=await fixture(t);
  const opened=Promise.withResolvers(),picked=Promise.withResolvers();
  const app=await api(t,f,()=>{opened.resolve();return picked.promise;});
  await app.action({action:'status'});
  const pending=app.action({action:'choose'});
  try {
    await opened.promise;
    assert.deepEqual(await app.action({action:'edition',edition:'hd'},409),{error:'busy'});
  } finally {
    picked.resolve('');
    await pending;
  }
  assert.equal((await app.action({action:'status'})).edition,'historical');
});

test('an aborted selection changes nothing and a failed save keeps the choice until the gateway closes',async t=>{
  const f=await fixture(t);
  await f.write(pack,tree({[ddsPath]:green}));
  const app=await api(t,f);
  await app.action({action:'status'});
  const saved=await readFile(f.file);
  await app.game.selectEdition('hd',AbortSignal.abort());
  assert.equal(app.game.status().edition,'historical');
  assert.deepEqual(await readFile(f.file),saved);
  // Make the target a directory. This remains deterministic even under privileged CI.
  await rename(f.file,f.file+'.original');
  await mkdir(f.file);
  const response=await app.select('hd');
  assert.equal(response.ready,true);
  assert.equal(response.edition,'hd');
  assert.equal((await app.action({action:'status'})).edition,'hd');
  assert.deepEqual(await readFile(f.file+'.original'),saved);
  assert.equal((await readdir(f.root)).filter(name=>name.endsWith('.tmp')).length,0);
});

test('the API cannot select HD before choosing a folder, and an invalid saved selector is recoverable',async t=>{
  const f=await fixture(t);
  await rm(f.file);
  const app=await api(t,f,()=>f.dir);
  const missing=await app.select('hd');
  assert.equal(missing.ready,false);
  assert.equal(missing.issue,'missing');
  await assert.rejects(readFile(f.file),{code:'ENOENT'});
  await put(f.root,'folders.json',JSON.stringify({client:f.dir,edition:'other'}));
  const bad=await app.action({action:'recheck'});
  assert.equal(bad.issue,'settings');
  // Restore ordinary historical settings. Unknown values are never treated as a pack.
  await put(f.root,'folders.json',JSON.stringify({client:f.dir}));
  assert.equal((await app.action({action:'recheck'})).ready,true);
});

test('a changed HD pack is read again on the next status, and a folder without game archives is refused',async t=>{
  const f=await fixture(t);
  await f.write(pack,tree({[ddsPath]:green}));
  const app=await api(t,f);
  assert.equal((await app.select('hd')).overlay.visuals,1);
  await rename(join(f.dir,pack),join(f.root,'old-pack'));
  await f.write(pack,tree({[ddsPath]:blue,'texture/new.dds':red}));
  assert.equal((await app.action({action:'status'})).overlay.visuals,2);
  await rename(join(f.dir,'base.tre'),join(f.root,'base.tre'));
  await rename(join(f.dir,'sku0_client.toc'),join(f.root,'sku0_client.toc'));
  const without=await app.action({action:'status'});
  assert.equal(without.ready,false);
  assert.equal(without.issue,'startup');
});
