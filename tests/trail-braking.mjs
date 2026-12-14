// Run with node tests/trail-braking.mjs. Flat, wide surface isolates steering
// response from banking, track limits, and collisions.
import assert from 'node:assert/strict';
import {DrivingState} from '../js/physics.js';
import {CUSTOM_VEHICLES,SIREN_VEHICLES} from '../models/catalog.js';

const point={i:4,d:0,x:0,y:0,z:0,heading:0,pitch:0,bank:0};
const track={config:{straight:true},n:80,h:500,points:Array(80).fill(point),project:()=>point};
track.points[79]={...point,z:10000};
for(const id of ['police-21','glb-mol','glb-gtr','glb-rz34']){
  const vehicle=[...SIREN_VEHICLES,...CUSTOM_VEHICLES].find(v=>v.id===id);
  const car={hp:293,...vehicle,engineSetup:{},transmission:'AT'};
  const tune={abs:true,assist:'normal',ride:0,camber:0,tires:'sport'};
  for(const wet of [0,1])for(const steer of [-1,-.25,0,.25,1]){
    const s=new DrivingState(track);
    s.u=100/3.6;
    let abs=false;
    for(let i=0;i<240;i++){
      const brake=Math.max(0,Math.min(1,(i-120)/36));
      s.step(1/120,{steer,throttle:0,brake,handbrake:false},car,tune,wet);
      abs||=s.abs;
      if(i<=120)continue;
      const label=[id,wet,steer,i].join('/');
      if(steer)assert(s.yawRate*Math.sign(steer)>.02,label);
      else assert(Math.abs(s.x)<1e-5,label);
      assert(Math.abs(s.slip)<25,label);
    }
    assert(abs&&s.u<24,id);
  }
}
