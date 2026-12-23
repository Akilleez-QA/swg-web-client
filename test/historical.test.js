import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {indexToc} from '../lib/assets.js';

const names=['texture/test.dds','appearance/mesh/entry.msh','shader/test.sht','palette/test.pal',
  'terrain/rori.trn','clientdata/test.cdf','object/test.iff','interiorlayout/test.ilf','snapshot/test.ws',
  'customization/test.iff','misc/example.iff','string/en/test.stf','abstract/slot/arrangement/test.iff'];
const external='texture/missing.dds';
const put=(dir,name,data)=>{
  mkdirSync(dirname(join(dir,name)),{recursive:true});
  writeFileSync(join(dir,name),data);
};
function archive(dir,sku,filename,marker,paths=names) {
  const file=Buffer.from(filename+'\0');
  const header=Buffer.alloc(36);
  header.write(' COT1000');
  const rows=[],labels=[],data=[];
  let pos=1;
  for (const path of paths) {
    const entry=Buffer.alloc(24);
    entry.writeUInt32LE(path.length,8);
    entry.writeUInt32LE(pos,12);
    const bytes=Buffer.from(marker+path);
    entry.writeUInt32LE(bytes.length,16);
    rows.push(entry);labels.push(Buffer.from(path+'\0'));data.push(bytes);pos+=bytes.length;
  }
  const table=Buffer.concat(labels);
  [0,paths.length,24*paths.length,table.length,table.length,1,file.length]
    .forEach((n,i)=>header.writeUInt32LE(n,8+i*4));
  put(dir,'sku'+sku+'_client.toc',Buffer.concat([header,file,...rows,table]));
  put(dir,filename,Buffer.concat([Buffer.alloc(1),...data]));
}
test('the original index leaves out known replacement packs a later SKU names and keeps the earlier copy',t=>{
  const install=mkdtempSync(join(tmpdir(),'historical-index-'));
  t.after(()=>rmSync(install,{recursive:true,force:true}));
  const index=()=>{
    const entries=new Map();
    for (const sku of [0,1]) assert.ok(indexToc(readFileSync(join(install,'sku'+sku+'_client.toc')),entries,sku,true));
    return entries;
  };
  archive(install,0,'older_patch_00.tre','stock ');
  for (const filename of ['Akilleez_HD_core_tex_15.tre','akilleez_hd_wave2_geom_05.tre',
    'AKILLEEZ_hd_compat_source.TRE','akhd_ps_hemi97.tre','AKHD_miner_continuity_v2.tre',
    'ILM_visuals.tre','disable_wayfar_dearic_snow.tre','swgsource_30.tre']) {
    archive(install,1,filename,'replacement ',[...names,external]);
    const entries=index();
    for (const path of names) assert.equal(entries.get(path).archive,'older_patch_00.tre',path);
    assert.equal(entries.has(external),false);
  }
  archive(install,1,'previous_revision_03.tre','later ',[...names,external]);
  const later=index();
  assert.equal(later.get(external).archive,'previous_revision_03.tre');
  assert.equal(later.get(names[0]).archive,'previous_revision_03.tre');
});
