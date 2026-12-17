import assert from 'node:assert/strict';
import {loadReplays,applyReplay} from '../scripts/replay.js';
import {passbyAudio} from '../scripts/audio.js';
import {SIREN_VEHICLES} from '../models/catalog.js';
const saved=new Map(),storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
const recorder=loadReplays(storage);
const toggles=[false,true,true,false,true];
for(const on of toggles)recorder.capture(.1,{contact:{i:0},reverse:false,u:30},{},()=>({tune:{sirenOn:false}}),on);
assert(recorder.save().ok);
const clip=loadReplays(storage).clips[0];
const read=t=>applyReplay(clip,t,{}, {project:()=>({})});
assert.deepEqual(toggles.map((_,i)=>read(i/10).sirenOn),toggles);
assert(Math.abs(read(.24).sirenOffset-.14)<1e-6);
clip.frames[0].pop();clip.tune.sirenOn=true;assert(read(0).sirenOn);
const pitch=z=>passbyAudio({x:0,y:0,z},{x:5,y:0,z:0},0,30,0).pitch;
assert(pitch(-30)>1&&pitch(30)<1&&pitch(0)===1);
assert(SIREN_VEHICLES.find(c=>c.name==='日本の救急車').siren.endsWith('ambulance-siren03.mp3'));
assert(SIREN_VEHICLES.find(c=>c.name==='海外の救急車').siren.endsWith('police-siren01.mp3'));

// Lamp frames share the existing replay extension without changing older clips.
recorder.reset();
const lights=[0,1,7,9,0];
for(const flags of lights)recorder.capture(.1,{contact:{i:0},u:30},{},()=>({tune:{}}),undefined,flags);
assert(recorder.save().ok);
const lampClip=loadReplays(storage).clips[0];
assert.deepEqual(lights.map((_,i)=>applyReplay(lampClip,i/10,{}, {project:()=>({})}).lights),lights);
assert.equal(read(0).lights,undefined);
