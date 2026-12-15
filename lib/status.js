// WhiteNGold CreatureObject packages 1, 3 and 6. AutoDeltaVector counts
// SETALL and every replacement entry as separate sequence positions.
export function readPool(r,delta) {
  const count=r.u32(), revision=r.u32();
  const read=n=>{
    if (n>32) throw Error('attribute count');
    return Array.from({length:n},()=>r.int());
  };
  if (!delta) return {revision,values:read(count)};
  if (count>128) throw Error('attribute changes');
  const changes=[];
  for (let i=0;i<count;i++) {
    const code=r.byte();
    if (code>4) throw Error('attribute operation');
    const index=code===4 ? 0 : r.u16();
    const change={code,index,at:i};
    if (code===1 || code===2) change.value=r.int();
    if (code===3) {
      i+=index;
      if (i>=count) throw Error('attribute replacement');
      change.values=read(index);
    }
    changes.push(change);
  }
  return {revision,count,changes};
}

export function mergePool(current,update) {
  if (update.values) return update;
  const {revision,count,changes}=update;
  const ahead=(revision-(current?.revision ?? 0))>>>0;
  if (current && (!ahead || ahead>0x7fffffff)) return current;
  // A missing delta invalidates individual indices until a complete
  // replacement arrives. Never splice an unknown list or duplicate an insert.
  let values=ahead<=count ? current?.values?.slice() : undefined;
  for (const change of changes) {
    const {at,code,index,value}=change;
    if (at<count-ahead && current) continue;
    if (code===3) values=change.values.slice();
    else if (code===4) values=[];
    else if (!values || index>values.length || (code!==1 && index===values.length)) values=undefined;
    else if (code===0) values.splice(index,1);
    else if (code===1 && values.length<32) values.splice(index,0,value);
    else if (code===2) values[index]=value;
    else values=undefined;
  }
  return {revision,values};
}

const postures=['Upright','Crouched','Prone','Sneaking','Blocking','Climbing','Flying','Lying down',
  'Sitting','Performing a skill','Driving','Riding','Knocked down','Incapacitated','Dead'];
const effects={0:'In cover',1:'In combat',4:'Meditating',12:'Stunned',13:'Blinded',14:'Dizzy',15:'Intimidated',
  16:'Immobilized',17:'Frozen',18:'Swimming',20:'Crafting',23:'Poisoned',24:'Bleeding',25:'Diseased',
  26:'On fire',27:'Riding',29:'Piloting',35:'Disguised'};

export function statusOf(actor={}) {
  const states=BigInt(actor.states ?? 0);
  const active=Object.entries(effects).filter(([index])=>(states & (1n<<BigInt(index)))!==0n)
    .map(([,name])=>name);
  if (actor.inCombat && !active.includes('In combat')) active.push('In combat');
  const pools=['Health','Action','Mind'].map((name,i)=>({name,
    current:actor.attributes?.values?.[2*i], maximum:actor.maxAttributes?.values?.[2*i]}));
  return {posture:postures[actor.posture],level:actor.level>0 ? actor.level : undefined,
    cash:actor.cash,bank:actor.bank,pools,active};
}
