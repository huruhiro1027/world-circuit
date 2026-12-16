// node tests/haruna.mjs (Node 22.15+)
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
