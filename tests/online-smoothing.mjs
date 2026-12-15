import assert from 'node:assert/strict';
import {sampleRemotePose} from '../scripts/online.js';

const snapshot=(at,x,heading=0,speed=50)=>({at,pose:[x,0,0,heading,0,speed,1]});
for(const relayed of [false,true]){
  const delay=relayed?220:105;
  const samples=[snapshot(0,0,3.1),snapshot(42,2.1,3.12),snapshot(103,5.15,-3.12),snapshot(164,8.2,-3.1)];
  for(let time=0;time<=160;time+=4){
    const pose=sampleRemotePose(samples,delay+time,relayed);
    assert(Math.abs(pose[0]-time*.05)<1e-8);
    assert(Math.abs(pose[3])>3,'heading must interpolate across ±π');
  }
  const coast=sampleRemotePose(samples,delay+240,relayed)[0];
  const stopped=sampleRemotePose(samples,delay+600,relayed)[0];
  assert(coast>8.2&&stopped<12);
  assert.equal(sampleRemotePose(samples,delay+800,relayed)[0],stopped);
  const jump=[snapshot(0,0),snapshot(50,100)];
  assert.equal(sampleRemotePose(jump,delay+60,relayed)[0],100);
}
console.log('Direct and relayed pose interpolation passed');
