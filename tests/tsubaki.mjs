// node tests/tsubaki.mjs (Node 22.15+)
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next){
  return id==='three'?{shortCircuit:true,url:new URL('../vendor/three.module.min.js',import.meta.url).href}:next(id,ctx);
}});
const {createTrack,courses}=await import('../js/track.js');
const t=createTrack(courses[34]),{start,finish}=t.config;
let worst=Infinity,inv=0,maxSlope=0;
for(let i=0;i<t.n-1;i++){
 const p=t.points[i];
 for(const side of [-10.8,-7,0,7,10.8]){
  const a=t.edge(i,side),b=t.edge(i+1,side);
  const projection=(b.x-a.x)*Math.sin(p.heading)+(b.z-a.z)*Math.cos(p.heading);
  if(projection<=0)inv++;
  worst=Math.min(worst,projection);
  if(Math.abs(side)<=7)maxSlope=Math.max(maxSlope,Math.abs(a.y-b.y)/Math.hypot(a.x-b.x,a.z-b.z));
 }
}
console.log({distance:t.distanceAtProgress(1),worst,inv,maxSlope,drop:t.points[start].y-t.points[finish].y});
assert.equal(inv,0);
assert(maxSlope<.30&&t.config.stage);
assert(Math.abs(t.distanceAtProgress(1)-t.config.length)<1);
assert(t.points[finish].y-t.points[start].y>470);

// Compare full paved-and-verge ribbons across separate stretches. Checking
// each stretch in isolation misses overlapping hairpins and out-and-back loops.
const extent=t.config.verge;
const edges=t.points.map((_,i)=>[t.edge(i,-extent),t.edge(i,extent)]);
function overlaps(a,b){
  for(const polygon of [a,b])for(let i=0;i<4;i++){
    const p=polygon[i],q=polygon[(i+1)%4],x=q.z-p.z,z=p.x-q.x;
    const lhs=a.map(v=>v.x*x+v.z*z),rhs=b.map(v=>v.x*x+v.z*z);
    if(Math.max(...lhs)<=Math.min(...rhs)||Math.max(...rhs)<=Math.min(...lhs))return false;
  }
  return true;
}
const cells=new Map();
for(let i=0;i<t.n-1;i++){
  const {x,z}=t.points[i],ix=Math.floor(x/24),iz=Math.floor(z/24);
  const ribbon=[edges[i][0],edges[i][1],edges[i+1][1],edges[i+1][0]];
  for(let u=-1;u<=1;u++)for(let v=-1;v<=1;v++){
    for(const {index,other} of cells.get((ix+u)+','+(iz+v))??[]){
      if(i-index<12||!overlaps(ribbon,other))continue;
      const a=ribbon.map(p=>p.y),b=other.map(p=>p.y);
      const clearance=Math.max(Math.min(...a)-Math.max(...b),Math.min(...b)-Math.max(...a));
      assert(clearance>3.2,'separate road stretches intersect at '+index+' and '+i);
    }
  }
  const key=ix+','+iz;
  if(!cells.has(key))cells.set(key,[]);
  cells.get(key).push({index:i,other:ribbon});
}
