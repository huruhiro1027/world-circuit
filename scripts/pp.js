export const ppLimits=[400,500,600,700,800,1000,1200];
export const ppRules=Object.fromEntries(ppLimits.map(pp=>['pp'+pp,pp]));
export const tirePoints={street:0,sport:33,race:66,raceSoft:82,rain:20};
const bounded=(value,min,max,fallback)=>Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback;

export function performancePoints(car){
  const hp=bounded(car.hp,0,30000,0),kg=bounded(car.kg,250,10000,1500);
  const drive={FF:0,FR:9,MR:14,RR:9,AWD:13}[car.drive]??0;
  const aero=bounded(car.aero,-.2,3.4,0),drag=bounded(car.drag,.18,.8,.33);
  const brakes=bounded(car.brakes,.5,1.5,1),grip=bounded(car.grip,.65,4,1);
  const speed=bounded(car.speed,60,440,260);
  return Math.round(188+158*Math.log2(1+hp*10/kg)+(tirePoints[car.tire]??33)+drive+
    38*aero+50*(.34-drag)+38*(brakes-1)+80*Math.log2(grip)+.18*(speed-200));
}

export function ppProfile(car,tune){
  return {hp:car.hp,kg:car.kg,drive:car.drive,tire:tune.tires,
    aero:(car.downforce??0)+(tune.wing?.29:0),drag:(car.cd??.33)+(tune.wing?.038:0),
    brakes:car.brakeForce??1,grip:car.tireGrip??1,speed:car.speedLimiter?car.top:320};
}

export function suggestTune(tune,target,style,evaluate,vehicle){
  const preferences={
    grip:{tires:['raceSoft','race','sport','street'],weight:2,wing:!vehicle.lockedAppearance,
      performance:{brakeForce:130,finalDrive:3.65,aeroFront:vehicle.drive==='RR'?45:vehicle.drive==='MR'?47:52,
        cgHeight:vehicle.shape==='wagon'?48:39,maxSteer:39,yawResponse:vehicle.drive==='RR'?104:110,
        ...(vehicle.drive==='AWD'?{frontSplit:38}:null)}},
    normal:{tires:['sport','street','race'],weight:0,wing:false,
      performance:{brakeForce:100,finalDrive:3.65}},
    straight:{tires:['street','sport'],weight:0,wing:false,
      performance:{brakeForce:95,finalDrive:2.80}},
  };
  const preset=preferences[style];
  if(!preset||!Number.isFinite(target))return null;
  const {transmission,gearbox}=tune.performance??{};
  const performance={transmission,gearbox,...preset.performance};
  const candidate={...tune,performance,engine:style==='straight'?2:0,weight:preset.weight,wing:preset.wing,
    assist:'normal',abs:true,tcs:true};
  const key=vehicle.secret?'yarisTorque':'torque';
  const min=vehicle.secret?1000:50,max=vehicle.secret?2800:1400;
  const base=vehicle.secret?{yarisGrip:style==='grip'?195:100,yarisAero:style==='grip'?1.65:.2,yarisGuard:style==='grip'?80:130}:
    {tireGrip:{grip:120,normal:100,straight:95}[style],downforce:{grip:1.2,normal:.25,straight:0}[style]};
  const packages=[{}, {intake:'turbo',limit:10500,peakRpm:9400},
    {intake:'turbo',limit:16000,peakRpm:14800,displacement:10},
    {intake:'turbo',limit:20000,peakRpm:19800,displacement:22,kg:900},
    {intake:'na',limit:4500,peakRpm:3200,displacement:.6,kg:2400}];
  if(vehicle.secret)for(const displacement of [1.5,1,.75,.6])packages.push({intake:'na',displacement,limit:6500,peakRpm:5400,yarisGrip:style==='grip'?110:100,yarisAero:style==='grip'?.2:0},{intake:'na',displacement,limit:4500,peakRpm:3200,kg:2400,yarisGrip:100,yarisAero:0});
  if(style==='grip'&&!vehicle.secret)packages.push(
    {intake:'na',limit:4500,peakRpm:3200,displacement:.6,kg:2400,downforce:.35,tireGrip:105});
  let best=null,score=-Infinity;
  for(const tires of preset.tires)for(const pack of packages){
    const spec={...performance,...base,...pack,ballast:0};
    const setup={...candidate,tires,performance:spec};
    // Find the first torque step at or above the cap, then fine-tune with ballast.
    let lo=min/5,hi=max/5;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      spec[key]=mid*5;
      if(evaluate(setup)<target)lo=mid+1;else hi=mid;
    }
    for(const torque of [lo*5,lo*5-5]){
      if(torque<min)continue;
      spec[key]=torque;spec.ballast=0;
      if(evaluate(setup)>target){
        let a=1,b=300;
        while(a<b){
          spec.ballast=(a+b)>>1;
          if(evaluate(setup)>target)a=spec.ballast+1;else b=spec.ballast;
        }
        spec.ballast=a;
      }
      const pp=evaluate(setup);
      if(pp===target)return setup;
      if(pp<=target&&pp>score){score=pp;best={...setup,performance:{...spec}};}
    }
  }
  return best;
}
