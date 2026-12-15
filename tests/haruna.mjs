// node tests/haruna.mjs (Node 22.15+)
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next){
  return id==='three'?{shortCircuit:true,url:new URL('../vendor/three.module.min.js',import.meta.url).href}:next(id,ctx);
}});
const {createTrack,courses}=await import('../js/track.js');
import {DrivingState} from '../js/physics.js';
import {buildAIGhost} from '../scripts/ghost.js';
import {CUSTOM_VEHICLES} from '../models/catalog.js';
for(const index of [31,32]){
const t=createTrack(courses[index]),{points,n,config,edge}=t;
const {start,finish}=config;
assert.equal(config.rankingCourse,index+2);
assert(start>49&&finish<n-1&&points[start].y-points[finish].y>(index===31?529:401));
let distance=0;
for(let i=0;i<n-1;i++){
  const p=points[i];
  if(i>=start&&i<finish)distance+=edge(i).distanceTo(edge(i+1));
  for(const side of [-12.28,0,12.28]){
    if(Math.abs(side)>0){
      const q=edge(i,Math.sign(side)*9);
      assert(Math.abs(t.project(q.x,q.z,i).y-q.y)<.001,"shoulder height "+i);
    }
    const step=edge(i+1,side).sub(edge(i,side));
    assert(step.x*Math.sin(p.heading)+step.z*Math.cos(p.heading)>0,'inverted verge '+i);
  }
}
assert(Math.abs(distance-config.length)<1);
const run=buildAIGhost(t,700,0);
const end=run.frames.at(-1);
assert(Math.hypot(end[0]-points[finish].x,end[2]-points[finish].z)<7);
const car={...CUSTOM_VEHICLES[0],transmission:'AT',engineSetup:{}};
const setup={abs:true,tcs:true,assist:'normal',tires:'sport',camber:0,ride:0};
const input={steer:0,throttle:0,brake:0,handbrake:false};
const state=new DrivingState(t);
const tick=()=>state.step(1/120,input,car,setup,0);
assert(!state.timing&&state.contact.i<start);
// Sweep centreline samples through the real contact and timer logic.
let results=[];
for(let i=start-7;i<=finish+1;i++){
  const a=edge(i).lerp(edge(i+1),.4);
  Object.assign(state,{x:a.x,z:a.z,heading:points[i].heading,u:14,v:0,yawRate:0});
  const result=tick();
  if(result)results.push(result);
  assert.equal(state.timing,i>=start&&i<finish);
}
assert.equal(results.length,1);
assert(results[0].valid&&state.stageDone);
state.reset();assert(!state.stageDone&&!state.timing&&state.elapsed===0);
console.log({distance,drop:points[start].y-points[finish].y,ghost:run.seconds});
}

// The HUD uses centreline distance, including the distance before the start and lap crossings.
for(const config of [courses[0],...courses.filter(course=>course.stage)]){
  const t=createTrack(config),metres=t.distanceAtProgress;
  const n=config.stage?config.finish-config.start:t.n;
  const start=config.stage?config.start:0;
  const segment=t.edge(start).distanceTo(t.edge(start+1));
  assert(Math.abs(metres(1/n)-segment)<1e-6);
  assert(Math.abs(metres(1+1/n)-metres(1)-segment)<1e-6);
  assert(metres(-1/n)<0&&metres(0)===0&&metres(1)>1000);
  assert(metres(1)-metres(.9999)<5);
}
