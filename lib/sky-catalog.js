import {chunks} from './iff.js';

const u8Proto=Object.getPrototypeOf(Uint8Array.prototype);
const u8Tag=Object.getOwnPropertyDescriptor(u8Proto,Symbol.toStringTag).get;
const u8Buf=Object.getOwnPropertyDescriptor(u8Proto,'buffer').get;
const u8Off=Object.getOwnPropertyDescriptor(u8Proto,'byteOffset').get;
const u8Len=Object.getOwnPropertyDescriptor(u8Proto,'byteLength').get;
const asBuffer=v=>{
  if(!ArrayBuffer.isView(v)||u8Tag.call(v)!=='Uint8Array')return undefined;
  try{return Buffer.isBuffer(v)?v:Buffer.from(u8Buf.call(v),u8Off.call(v),u8Len.call(v));}
  catch{return undefined;}
};

// Extract only the named Rori star parameters from the original environment.
// The night points are driven by a 1-row artist palette and count, not the
// remaster sky shader or a synthetic noise field.
export function starPalette(assets) {
  if(typeof assets?.file!=='function')return undefined;
  try {
    const env=asBuffer(assets.file('terrain/environment/rori.iff'));
    if(!env)return undefined;
    let count;
    chunks(env, (tag, data, parents)=>{
      if(tag!=='STAR'||parents.join('/')!=='ENVM/0000')return;
      const stop=data.indexOf(0);
      if(stop<1 || data.length!==stop+5 || data.toString('ascii',0,stop)!=='terrain/colorramp/stars_tato.tga')return;
      count=data.readInt32LE(stop+1);
    });
    if(!Number.isInteger(count)||count<1||count>65536)return;
    const data=asBuffer(assets.file('terrain/colorramp/stars_tato.tga'));
    if(!data||data.length<18)return;
    const width=data.readUInt16LE(12);
    if(!width||width>256||data.readUInt16LE(14)!==1||data[1]!==0||data[2]!==2||data[16]!==32||
        (data[17]&16)||data.length<18+data[0]+width*4)return;
    const palette=[];
    for(let i=0;i<width;i++){
      const at=18+data[0]+4*i;
      palette.push([data[at+2],data[at+1],data[at],data[at+3]]);
    }
    return {count,palette};
  }catch{ return undefined; }
}
