import assert from 'node:assert/strict';
import {DrivingState} from '../js/physics.js';
import {CUSTOM_VEHICLES} from '../models/catalog.js';

const point={i:4,d:0,x:0,y:0,z:0,heading:0,pitch:0,bank:0};
const track={config:{straight:true},n:80,h:500,points:Array(80).fill(point),project:()=>point};
track.points[79]={...point,z:10000};
const tune={abs:true,assist:'normal',ride:0,camber:0,tires:'sport'};
for(const id of ['glb-mol','glb-moko','glb-gtr','glb-rz34']){
  const car={...CUSTOM_VEHICLES.find(v=>v.id===id),engineSetup:{},transmission:'AT'};
  for(const steer of [-1,0,1]){
    const s=new DrivingState(track);
    s.u=100/3.6;
    for(let i=0;i<120;i++){
      s.step(1/120,{steer:i<24?0:steer,brake:Math.min(1,i/36),throttle:0,handbrake:false},car,tune,0);
      assert.equal(s.y,point.y);
    }
    if(steer)assert(steer*s.x>2.4,id);
    else assert(Math.abs(s.x)<1e-6);
    assert(s.u<23);
  }
}
