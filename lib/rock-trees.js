// Private, opt-in HD operator media. This index never joins VisualMounts or
// Assets.file(), including when the same basename exists in another family.
import {constants,openSync,closeSync,fstatSync,readSync,realpathSync,lstatSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {readTree} from './visual-mounts.js';
import {parseUniqueJson} from './native-artwork.js';
import {sameRealPath} from './native-cfg-includes.js';

const hash=b=>createHash('sha256').update(b).digest('hex');
const pins=[
  ['pbr_orm_sidecar_manifest.json','f370e214183cf77eb0a43f7c01d7716a5bd02ef94b439fe45ae589d3ebc4c457'],
  ['pbr_orm_manifest.json','62b97864ab2a50ae7a4581469a9a6283abd3653c9105ef0559cfe2140afa31e4'],
  ['pbr_eye_manifest.json','fff6f3e9f2d8ce13c269d6d90f3ee2e4747c9d4327805550cb5a42bec5b0f9fa'],
  ['pbr_materials_measured_w11.json','ab3d0935183d2771b7c90e3c2c49b6a3b90a596244b793c2d892330d31e6d939']
];
const release='7f1e8f516ecc676cdf575e646a2b7326dd5546e56283e27b3518612cb8320c5f';
const stamp=s=>`${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
const requireValid=ok=>{if(!ok)throw Error('Unverified optional HD rock package');};

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const openReadFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const plainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (o, keys) => plainObject(o) && Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
function readExact(fd, length, offset = 0) {
  const out = Buffer.alloc(length);
  for (let pos = 0; pos < length;) {
    const n = readSync(fd, out, pos, length - pos, offset + pos);
    requireValid(n > 0);
    pos += n;
  }
  return out;
}
function opened(path,limit,body){
  requireValid(typeof path==='string'&&path.length>0&&!path.includes('\0')&&Number.isSafeInteger(limit)&&limit>0);
  requireValid(isAbsolute(path)&&sameRealPath(path,realpathSync.native(path)));
  const before=lstatSync(path,{bigint:true});
  requireValid(before.isFile()&&before.nlink===1n&&before.size>0n&&before.size<=BigInt(limit));
  const fd=openSync(path,openReadFlags);
  let failed=false;
  try{
    const id=stamp(before);
    const info=fstatSync(fd,{bigint:true});
    requireValid(info.isFile()&&info.nlink===1n&&id===stamp(info));
    const result=body(fd,id,Number(before.size));
    const afterFd=fstatSync(fd,{bigint:true});
    const afterPath=lstatSync(path,{bigint:true});
    requireValid(afterFd.isFile()&&afterFd.nlink===1n&&id===stamp(afterFd)&&
      afterPath.isFile()&&afterPath.nlink===1n&&id===stamp(afterPath)&&
      sameRealPath(path,realpathSync.native(path)));
    return result;
  }catch(error){failed=true;throw error;}finally{try{closeSync(fd);}catch(closeErr){if(!failed)throw closeErr;}}
}

function mount(root,seal,records){
  // The offline verifier hashes all 19.56 GiB. Bind each local file to that
  // operator receipt and independently rehash every selected member here.
  requireValid(typeof root==='string'&&root.length>0&&!root.includes('\0')&&isAbsolute(root)&&sameRealPath(root,realpathSync.native(root)));
  const checked=opened(seal,16384,(fd,_,size)=>parseUniqueJson(utf8.decode(readExact(fd,size))));
  requireValid(exact(checked,['version','root','files'])&&checked.version===1&&sameRealPath(root,checked.root)&&
    plainObject(checked.files)&&Object.keys(checked.files).length===10);
  const [pack,orm,eyes,families]=pins.map(([name,sha])=>opened(join(root,name),16*1024*1024,(fd,_,size)=>{
    const bytes=readExact(fd,size);
    requireValid(hash(bytes)===sha);
    const parsed=parseUniqueJson(utf8.decode(bytes));
    requireValid(plainObject(parsed));
    return parsed;
  }));
  requireValid(Array.isArray(pack.shards)&&pack.shards.length===10&&Array.isArray(orm.items)&&Array.isArray(eyes.items));
  const inventory=[...pins,...pack.shards.map(s=>[s?.filename,s?.sha256])];
  requireValid(hash(inventory.map(([name,sha])=>sha+'  '+name+'\n').join(''))===release);
  requireValid(pack.format==='EERT5000'&&orm.format==='DXT5'&&
    orm.items.length===18468&&families.total_orm_textures===18468&&eyes.dds_count===152);
  const entries=new Map();
  const wanted=new Map();
  const targets=new Map();
  for(const {stem,orm:sha} of records){
    targets.set('texture/pbr/orm/'+stem+'_d_orm.dds',{stem,sha});
  }
  requireValid(targets.size===4);
  for(const x of orm.items){
    entries.set(x.orm_vpath,x.dds_bytes);
    const target=targets.get(x.orm_vpath);
    if(target){
      requireValid(x?.family==='stone'&&x.vpath==='texture/'+target.stem+'_d.dds'&&
        x.width===2048&&x.height===2048&&x.mips===12&&x.dds_bytes===5592560);
      wanted.set(x.orm_vpath,target);
    }
  }
  for(const e of eyes.items){
    entries.set(e.iris_nh_vpath,e.iris_nh_bytes);
    entries.set(e.normal_vpath,e.normal_bytes);
  }
  requireValid(entries.size===18620&&wanted.size===4);
  const sheets=new Map();
  for(const shard of pack.shards){
    requireValid(plainObject(shard));
    const {filename,bytes,files,sha256}=shard;
    requireValid(typeof filename==='string'&&Object.hasOwn(checked.files,filename)&&Number.isSafeInteger(bytes)&&bytes>0);
    const pin=checked.files[filename];
    requireValid(shard.verify_tre?.ok===true&&exact(pin,['stamp','sha'])&&typeof pin.stamp==='string'&&pin.sha===sha256);
    opened(join(root,filename),bytes,(fd,id,size)=>{
      requireValid(id===pin.stamp&&size===bytes);
      const rows=readTree(fd,filename,size,0,16*1024*1024);
      requireValid(rows.size===files);
      for(const [name,row] of rows){
        requireValid(!row.deleted&&entries.get(name)===row.length&&entries.delete(name));
        const record=wanted.get(name);
        if(!record)continue;
        requireValid(row.length===5592560&&Number.isSafeInteger(row.packed)&&row.packed>0&&
          row.packed<=size&&Number.isSafeInteger(row.offset)&&row.offset>=0&&row.offset+row.packed<=size);
        const data=readExact(fd,row.packed,row.offset);
        let dds=data;
        if(row.method===2){
          const inflated=inflateSync(data,{maxOutputLength:5592560,info:true});
          requireValid(inflated.engine.bytesWritten===row.packed);
          dds=inflated.buffer;
        }
        requireValid(dds.length===5592560&&hash(dds)===record.sha);
        sheets.set(record.stem,dds);
      }
    });
  }
  requireValid(!entries.size&&sheets.size===4);
  return sheets;
}

// Read once in the existing decoding worker, only after the first exact
// material match. Failure disables the entire cohort for this reader.
export function rockArchiveReader(root,seal,records){
  let checked=false,sheets;
  return stem=>{
    if(typeof stem!=='string'||!stem)return;
    if(!checked){
      checked=true;
      try{sheets=mount(root,seal,records);}catch{return;}
    }
    return sheets?.get(stem);
  };
}
