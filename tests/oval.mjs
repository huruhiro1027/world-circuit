// node tests/haruna.mjs (Node 22.15+)
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next){
  return id==='three'?{shortCircuit:true,url:new URL('../vendor/three.module.min.js',import.meta.url).href}:next(id,ctx);
}});
const {createTrack,courses}=await import('../js/track.js');

const circle=createTrack(courses.find(c=>c.circle));
const length=circle.distanceAtProgress(1);
assert(Math.abs(length-12000)<.01);
const points=circle.points;
assert(points.every(p=>Math.abs(p.bank+Math.tan(Math.PI/9))<1e-12&&p.y===0));
const daytona=createTrack(courses.find(c=>c.id==='daytona_oval'));
let maxGrade=0,maxChange=0,previous;
for(const side of [-daytona.h,daytona.h]){
  previous=undefined;
  for(let i=0;i<=daytona.n;i++){
    const a=daytona.edge(i,side),b=daytona.edge(i+1,side);
    const grade=(b.y-a.y)/Math.hypot(b.x-a.x,b.z-a.z);
    maxGrade=Math.max(maxGrade,Math.abs(grade));
    if(previous!==undefined)maxChange=Math.max(maxChange,Math.abs(grade-previous));
    previous=grade;
  }
}
console.log({length,maxGrade,maxChange,maxBank:Math.max(...daytona.points.map(p=>Math.abs(p.bank)))});
assert(maxGrade<.14&&maxChange<.009);
