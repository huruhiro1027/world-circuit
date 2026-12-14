// node tests/haruna.mjs (Node 22.15+)
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next){
  return id==='three'?{shortCircuit:true,url:new URL('../vendor/three.module.min.js',import.meta.url).href}:next(id,ctx);
}});
const {createTrack,courses}=await import('../js/track.js');
for(const config of courses.filter(c=>c.stage)){
 const t=createTrack(config);
 let max=0,grade=0,jump=0;
 for(const d of [-6,0,6]){
 let prev;
 for(let i=config.start;i<config.finish;i++){
 const a=t.edge(i,d),b=t.edge(i+1,d);
 grade=Math.max(grade,Math.abs(b.y-a.y)/Math.hypot(a.x-b.x,a.z-b.z));
 for(let k=0;k<10;k++){
 const p=a.clone().lerp(b,k/10),c=t.project(p.x,p.z,i);
 if(prev){max=Math.max(max,Math.abs(c.pitch-prev.pitch));jump=Math.max(jump,Math.abs(c.y-prev.y));}
 prev=c;
 }
 }
 }
 assert(max<.002&&grade<.27&&jump<.07);
 console.log(config.name,{max,grade,jump});
}
