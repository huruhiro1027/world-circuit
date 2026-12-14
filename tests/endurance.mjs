// node tests/endurance.mjs (Node 22.15+)
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next){
  return id==='three'?{shortCircuit:true,url:new URL('../vendor/three.module.min.js',import.meta.url).href}:next(id,ctx);
}});
const {createTrack,courses}=await import('../js/track.js');
const track=createTrack(courses.find(c=>c.id==='nur_24h'));
const {points,n,h,edge,wrap,project}=track;
let distance=0,minGap=Infinity;
for(let i=0;i<n;i++){
  const p=points[i],q=points[wrap(i+1)];
  distance+=Math.hypot(q.x-p.x,q.z-p.z);
  assert(Math.abs(q.y-p.y)<.48&&Math.abs(q.pitch-p.pitch)<.005,'grade '+i);
  for(const d of [-13.4,-h,0,h,13.4]){
    const a=edge(i,d),b=edge(i+1,d);
    assert((b.x-a.x)*Math.sin(p.heading)+(b.z-a.z)*Math.cos(p.heading)>0,'fold '+i);
    if(Math.abs(d)<=h)assert(Math.abs(project(a.x,a.z,i).y-a.y)<.04,'surface '+i);
  }
  for(let j=i+21;j<Math.min(n,n+i-20);j++){
    const r=points[j];
    if(Math.abs(p.x-r.x)<40)minGap=Math.min(minGap,Math.hypot(p.x-r.x,p.z-r.z));
  }
}
assert(minGap>27);
assert(Math.abs(distance-track.config.length)<2);
console.log({distance,minGap,n});
