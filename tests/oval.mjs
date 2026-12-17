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

// The fictional ring is dry, and its start stripe must lie on the full bank.
const {makeTrackScene,trackMaterials}=await import('../js/track.js');
const {DrivingState}=await import('../js/physics.js');
const {CUSTOM_VEHICLES}=await import('../models/catalog.js');
const T=await import('three');
const ctx=new Proxy({createImageData:(w,h)=>({data:new Uint8Array(w*h*4)})},{get:(obj,key)=>obj[key]??(()=>ctx)});
globalThis.document={createElement:()=>({getContext:()=>ctx})};
const scene=makeTrackScene(circle,trackMaterials());
assert(!scene.group.children.some(mesh=>mesh.material?.color?.getHex()===0x17485d));
const stripe=scene.group.children.find(mesh=>mesh.geometry?.type==='PlaneGeometry'&&mesh.geometry.parameters.height===1&&mesh.geometry.parameters.width>20);
assert(stripe,'start stripe exists');
const half=stripe.geometry.parameters.width/2;
for(const sign of [-1,1]){
  const p=new T.Vector3(sign*half,0,0).applyQuaternion(stripe.quaternion).add(stripe.position);
  assert(Math.abs(p.y-circle.project(p.x,p.z,0).y-.036)<.001);
}
const drive=new DrivingState(circle);
const spawn=[drive.x,drive.y,drive.z];
for(let i=0;i<3600;i++)drive.step(1/120,{steer:0,brake:0,throttle:0,handbrake:false},
  CUSTOM_VEHICLES[0],{abs:true,tcs:true,assist:'normal',tires:'sport',ride:0,camber:0},0);
assert.deepEqual([drive.x,drive.y,drive.z],spawn,'car stays on the grid while waiting');
