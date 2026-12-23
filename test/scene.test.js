import assert from 'node:assert/strict';
import test from 'node:test';
import { indexToc } from '../lib/assets.js';

const cat = (...parts) => Buffer.concat(parts.map(p => typeof p==='string'?Buffer.from(p):p));
const u32 = n => { const b=Buffer.alloc(4); b.writeUInt32LE(n>>>0); return b; };

test('local TOC index rejects paths outside the installation and keeps exact asset offsets',()=>{
  const entries=new Map();
  const files=Buffer.from('demo.tre\0../escape.tre\0');
  const header=cat(' COT1000',u32(0),u32(2),Buffer.alloc(16),u32(files.length));
  const rec=index=>cat(Buffer.of(2,0,index,0),u32(123),u32(21),u32(45678),u32(128),u32(56));
  indexToc(cat(header,files,rec(0),rec(1),'appearance/mesh/a.msh\0appearance/mesh/b.msh\0'),entries);
  assert.equal(entries.size,1);
  assert.deepEqual(entries.get('appearance/mesh/a.msh'),{archive:'demo.tre',method:2,offset:45678,length:128,packed:56});
});

