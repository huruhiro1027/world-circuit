import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next){if(id==='three'||id.startsWith('three/addons/'))return {shortCircuit:true,url:new URL('../vendor/'+(id==='three'?'three.module.min.js':id.slice(13)),import.meta.url).href};return next(id,ctx)}});
import {ppLimits,suggestTune,ppProfile,performancePoints} from '../scripts/pp.js';
const {cars,specs}=await import('../js/car.js');
for(const car of cars){
  const evaluate=t=>performancePoints(ppProfile(specs(car,t),t));
  for(const cap of ppLimits)for(const style of ['normal','straight','grip']){
    const t=suggestTune({},cap,style,evaluate,car);
    assert(t);assert.equal(evaluate(t),cap,car.name+" "+style);
  }
}
console.log(cars.length*ppLimits.length*3,"presets OK");
