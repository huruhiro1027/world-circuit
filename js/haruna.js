import * as T from 'three';
import {route} from '../data/haruna.js';

import {route as akagiRoute} from '../data/akagi.js';
import {route as tsubakiRoute} from '../data/tsubaki.js';
export const haruna=stage(route,'haruna_downhill_gps','榛名山','HARUNA',9445,33);
// Last two samples turn back across the finish runoff.
export const akagi=stage(akagiRoute.slice(0,-2),'akagi_downhill','赤城山','AKAGI',5845,34);
// The source takes a side loop and returns over the same section in reverse
// (samples 736–738 repeat at 762–764). Join the main road at the shared point.
const tsubakiMainRoad=[...tsubakiRoute.slice(0,737),...tsubakiRoute.slice(765)];
export const tsubaki=stage(tsubakiMainRoad,'tsubaki_line','椿ライン','TSUBAKI',18572,37,
  {location:'日本 / 湯河原・箱根 · 峠・片道',name:'椿ライン',width:11,railOffset:1.3,verge:7.45,layoutVersion:2,recordKey:'椿ライン (改修後)'});
function stage(route,id,name,banner,length,rankingCourse,labels={}){
  const steep=id==='tsubaki_line';
  const originalWidth=labels.width??14;
  const width=Math.round(originalWidth*6)/10;
  // Keep the shoulders' depth measured from the newly narrowed pavement edge.
  const verge=(labels.verge??12.28)-(originalWidth-width)/2;
  const path=new T.CatmullRomCurve3(route.map(([x,y,z])=>new T.Vector3(x,steep?0:y,z)),false,'centripetal');
  path.arcLengthDivisions=6000;
  const steps=Math.round(path.getLength()/3.5);
  const start=54,finish=start+steps;
  let cached;
  return {id,name:name+'・ダウンヒル',banner,location:'日本 / 群馬県 · 峠下り・片道',
    osm:true,length,stage:true,rankingCourse,start,finish,...labels,width,verge,
    downhill:()=>{
      if(cached)return cached;
      cached=buildLine(path,steps,start,finish,steep?.54:.74);
      if(steep)for(let i=0;i<cached.length;i++){
        const fraction=T.MathUtils.clamp((i-start)/steps,0,1);
        const vertex=path.getUtoTmapping(fraction)*(route.length-1);
        const a=Math.floor(vertex);
        cached[i].y=T.MathUtils.lerp(route[a][1],route[Math.min(a+1,route.length-1)][1],vertex-a);
      }
      return cached;
    }};
}
function buildLine(path,steps,start,finish,curvatureLimit){
  const samples=path.getSpacedPoints(steps);
  // Extend tangentially for rolling grids and braking after the finish.
  const incoming=path.getTangentAt(0).setY(0).normalize();
  const outgoing=path.getTangentAt(1).setY(0).normalize();
  const raw=Array.from({length:finish+31},(_,i)=>{
    if(i<start)return samples[0].clone().addScaledVector(incoming,(i-start)*3.5);
    if(i>finish)return samples[steps].clone().addScaledVector(outgoing,(i-finish)*3.5);
    return samples[i-start];
  });
  const line=raw.map((p,i)=>{
    const q=new T.Vector3();
    let weight=0;
    for(let j=-15;j<=15;j++){
      const w=Math.exp(-.5*(j/1.4)**2);
      const k=i+j;
      const v=raw[k]??p.clone().addScaledVector(k<0?incoming:outgoing,j*3.5);
      q.addScaledVector(v,w);weight+=w;
    }
    return q.divideScalar(weight);
  });
  // Limit curvature without pinching the inside of sparse GPX hairpins.
  const bend=new T.Vector3();
  for(let pass=0;pass<300;pass++){
    for(let i=1;i<line.length-1;i++){
      const a=line[i-1],b=line[i],c=line[i+1];
      bend.addVectors(a,c).addScaledVector(b,-2).setY(0);
      const curvature=bend.length();
      if(curvature>curvatureLimit){
        bend.multiplyScalar((1-curvatureLimit/curvature)/6);
        a.sub(bend);b.addScaledVector(bend,2);c.sub(bend);
      }
    }
    if(pass%15===14){
      const arc=new T.CatmullRomCurve3(line);
      arc.arcLengthDivisions=line.length*3;
      const spaced=arc.getSpacedPoints(line.length-1);
      line.splice(0,line.length,...spaced);
    }
  }
  return line;
}

// Blend heights from nearby sections into a coarse mountain surface.
export function mountainGrid(points,bounds){
  const step=70,x0=bounds.min.x-550,z0=bounds.min.z-550;
  const w=Math.ceil((bounds.max.x-x0+550)/step)+1,h=Math.ceil((bounds.max.z-z0+550)/step)+1;
  const heights=[];
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const x=x0+i*step,z=z0+j*step;
    let total=0,level=0;
    for(let k=0;k<points.length;k+=10){
      const p=points[k],weight=1/(1800+(x-p.x)**2+(z-p.z)**2)**2;
      total+=weight;level+=p.y*weight;
    }
    heights.push(level/total+13*Math.sin(x/103)*Math.cos(z/129)+7*Math.sin(z/65));
  }
  return [x0,z0,w,h,step,heights];
}
