const clamp=(n,min,max)=>Math.max(min,Math.min(n,max));
const mix=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3];

function rotate(a,b,t) {
  // Equivalent orientations q and -q must take the same short arc.
  const q=mix(a,dot(a,b)<0 ? b.map(x=>-x) : b,t);
  const length=Math.hypot(...q)||1;
  return q.map(x=>x/length);
}

const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const quat4=q=>Array.isArray(q)&&q.length===4&&q.every(Number.isFinite);

// sampleAt uses gateway time. Each track learns the offset to the browser
// clock, and plays just behind the arriving stream to absorb uneven delivery.
export class MotionTrack {
  samples=[];
  interval=280;
  speed=0;
  push(input,now){
    if(!input||typeof input!=='object'||!Number.isFinite(now))return;
    const {position,rotation=[0,0,0,1],sampleAt,speed}=input;
    const at=sampleAt??now;
    if(!vec3(position)||!quat4(rotation)||!Number.isFinite(at))return;
    const last=this.samples.at(-1);
    if(last && at<=last.at)return;
    const gap=last?at-last.at:0;
    const delta=last?distance(position,last.position):0;
    // Long-range actors can go several seconds between samples. Treat a
    // displacement as a warp only when it exceeds a plausible travel range.
    if(!last || delta>clamp(gap*0.008,10,28)){
      this.samples=[];
      this.position=position;
      this.rotation=rotation;
      this.offset=now-at;
      this.speed=0;
      this.rate=2;
      this.interval=280;
    }else{
      this.offset=Math.min(this.offset+0.5,now-at);
      if(gap>=30 && gap<1100)this.interval+=0.35*(gap-this.interval);
      if(delta>0 && gap>24){
        const observed=delta*1000/gap;
        const estimate=speed>0?speed:observed;
        this.rate=clamp(estimate,1,9);
      }
      // Restart from the last rendered position after a pause. The rate
      // cap below spreads sparse packets over the actor's travel time.
      if(gap>Math.max(650,this.interval*3) && delta>0){
        this.samples=[{...last,position:this.position,rotation:this.rotation,at:at-this.interval}];
      }
    }
    this.samples.push({position,rotation,at,speed});
    if(this.samples.length>24)this.samples.shift();
  }
  sample(now,dt){
    const queue=this.samples;
    if(!queue.length||!Number.isFinite(now)||!Number.isFinite(dt)||dt<0)return this;
    const delay=clamp(this.interval*1.15,115,420);
    const time=now-this.offset-delay;
    while(queue.length>2 && queue[1].at<=time)queue.shift();
    const a=queue[0],b=queue[1]||a;
    const duration=Math.max(1,b.at-a.at);
    const fraction=clamp((time-a.at)/duration,0,1);
    let p=mix(a.position,b.position,fraction);
    // Coast briefly for one late packet. Ease back to the last authoritative
    // point when updates cease. Explicit stops and rotations never overshoot.
    const late=time-b.at;
    if(late>0 && late<330 && duration>25 && b.speed>0){
      const extra=Math.min(60,late)*clamp((330-late)/250,0,1);
      const f=Math.min(extra/duration,0.6/Math.max(0.001,distance(a.position,b.position)));
      p=mix(a.position,b.position,1+f);
    }
    const orientation=rotate(a.rotation,b.rotation,fraction);
    const remaining=distance(p,this.position);
    const limit=this.rate*(remaining>1?1.22:1.45);
    const alpha=Math.min(1-Math.exp(-dt*16),dt*limit/Math.max(remaining,0.00001));
    this.position=mix(this.position,p,alpha);
    this.rotation=rotate(this.rotation,orientation,1-Math.exp(-dt*16));
    this.speed+=(remaining*alpha/Math.max(dt,0.001)-this.speed)*(1-Math.exp(-dt*10));
    return this;
  }
}
