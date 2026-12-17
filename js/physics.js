const trackLimitGrace=.55;
import {driveForce} from './powertrain.js';
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const approach=(x,target,rate,dt)=>target+(x-target)*Math.exp(-rate*dt);
const radians=Math.PI/180;
const g=9.81;
const friction={
  raceSoft:[1.43,.76,.77,.62],
  rain:[.99,1.09,.84,.71],
  street:[1.09,.90,.80,.73],
  sport:[1.22,.93,.82,.70],
  race:[1.36,.83,.78,.64],
};
const assists={off:0,sport:.45,normal:1};

// Backward Euler for the sprung body. Angles in radians, frequency in rad/s.
function suspensionRate(angle,rate,target,omega,damping,dt){
  return (rate+dt*omega*omega*(target-angle))/(1+dt*omega*(2*damping+dt*omega));
}
export function brakeAtAxle(demand,limit,slip,speed,absOn,rear=false,turn=0){
  const cornering=clamp(Math.abs(slip)*4,0,1);
  const lockThreshold=limit*(.94-.28*cornering);
  const locked=!absOn&&speed>2&&demand>lockThreshold;
  // Leave more of the tyre's grip available for steering while braking.
  // Release front pressure as soon as steering is requested, before slip builds.
  const reserve=rear ? .50*Math.max(turn,cornering) : Math.max(.46*cornering,.57*turn);
  const absThreshold=limit*((rear?.94:.97)-reserve);
  return {force:absOn?Math.min(demand,absThreshold):locked?Math.min(demand,limit)*.77:demand,
    locked,active:absOn&&speed>2&&demand>absThreshold};
}

export class DrivingState {
  constructor(track) {
    this.track=track;
    this.reset();
  }
  reset() {
    const track=this.track,gap=track.config?.startGap,i=track.config.stage?track.config.start-8:track.config.straight?4:track.n-(gap?1:8),p=track.points[i];
    this.x=p.x;this.z=p.z;this.y=p.y;this.heading=p.heading;
    this.u=0;this.v=0;this.yawRate=0;this.steer=0;this.acceleration=0;this.lateralG=0;
    if(gap){
      const start=track.points[0],length=Math.hypot(start.x-p.x,start.z-p.z);
      const f=clamp(1-gap/length,0,1);
      this.x+=(start.x-p.x)*f;this.z+=(start.z-p.z)*f;this.y+=(start.y-p.y)*f;
      this.heading=start.heading;
    }
    this.contact=track.project(this.x,this.z,i);
    this.rollRate=0;this.diveRate=0;this.roll=0;this.dive=0;this.stageDone=false;this.endOfStraight=false;this.off=false;this.slip=0;this.rearSlip=0;
    this.gear=1;this.reverse=false;this.frontTemp=null;this.rearTemp=null;this.rpm=0;this.revCut=false;this.speedLimitActive=false;this.shiftTime=0;this.tcs=false;this.abs=false;this.esc=false;this.launch=false;this.launchBlend=0;this.frontLocked=false;this.rearLocked=false;
    this.lap=1;this.elapsed=0;this.best=Infinity;this.progress=0;this.timing=false;this.lapInvalid=false;this.trackLimitTime=0;
  }
  step(dt,input,car,setup,wet) {
    if(this.stageDone)return null;
    const {throttle,brake,steer,handbrake}=input;
    const {track}=this,old=this.contact,u=this.u,v=this.v;
    const speed=Math.hypot(u,v), length=car.length*.66;
    const isFront=car.drive==='FF',isAll=car.drive==='AWD';
    const frontShare=car.frontWeight??(isFront?.62:isAll?.55:.52);
    const a=length*(1-frontShare),b=length*frontShare;
    const cg=(car.cgHeight??.53)+setup.ride/1000;
    const mass=car.kg,top=car.speedLimiter===false?Infinity:car.top/3.6;
    const assist=assists[setup.assist]??1;
    const help=handbrake?0:assist;
    const spinGuard=handbrake?0:car.spinGuard??0;
    const maxSteer=(car.maxSteer??34)*Math.PI/180;
    const steeringLimit=spinGuard>0?Math.atan(length*(22+8*spinGuard)/Math.max(90,speed**2)):maxSteer;
    const steerAngle=steer*Math.min(steeringLimit,maxSteer/(1+speed*(.048+.016*help)));
    this.steer=approach(this.steer,steerAngle,steer?9:12,dt);
    const delta=this.steer,cos=Math.cos(delta),sin=Math.sin(delta);
    const [dryGrip,rainGrip,shoulderGrip,gravelGrip]=friction[setup.tires]??friction.sport;
    const shoulder=clamp((old.d-track.h+.24)/1.18,0,1);
    const gravel=clamp((old.d-track.h-1.25)/1.7,0,1);
    const asphaltGrip=dryGrip+(rainGrip-dryGrip)*Number(wet);
    const grip=((asphaltGrip+(shoulderGrip*(1-.11*Number(wet))-asphaltGrip)*shoulder)*(1-gravel)+gravelGrip*gravel)*(car.tireGrip??1);
    const area=car.width*car.roof*.82;
    const pressure=.5*1.225*speed**2;
    const wing=setup.wing?.29:0;
    const aeroLoad=pressure*area*((car.downforce??0)+wing);
    const dragForce=pressure*area*((car.cd??.33)+(setup.wing?.038:0)+.14*Math.abs(v)/Math.max(1,speed));
    const ambient=29-10*Number(wet);
    this.frontTemp??=ambient;this.rearTemp??=ambient;
    const heatTarget={street:63,sport:77,race:91,raceSoft:94,rain:57}[setup.tires]??77;
    const thermal=temp=>1.055-.16*clamp((heatTarget-temp)/66,0,1)-.22*clamp((temp-heatTarget-7)/43,0,1);
    const springFront=car.springFront??1,springRear=car.springRear??1;
    const df=car.damperFront??1,dr=car.damperRear??1;
    const pitchDamper=df*frontShare+dr*(1-frontShare);
    const transient=clamp(Math.abs(this.rollRate)*6,0,1);
    const springBias=clamp(springFront/(springFront+springRear)+transient*(df-dr)*.28,.1,.9);
    const short=clamp((2.75-length)/.65,0,1);
    const lateralLoad=clamp(Math.abs(this.yawRate*u)*cg/(g*car.width),0,.27);
    // Preserve rear contact in the simplified two-axle model on short cars.
    const transfer=-this.acceleration*cg/(length*g);
    const staticFront=mass*g*clamp(frontShare+transfer*(transfer>0?1-.35*short:1),.27,
      Math.max(frontShare,.77-.07*short));
    const aeroFront=car.aeroFront??(setup.wing?.27:.45);
    const frontLoad=staticFront+aeroLoad*aeroFront;
    const rearLoad=mass*g-staticFront+aeroLoad*(1-aeroFront);
    const camber=1-Math.abs(setup.camber)*.007;
    const frontLimit=frontLoad*grip*thermal(this.frontTemp)*camber*(1-lateralLoad*(.43+.36*springBias));
    const rearLimit=rearLoad*grip*thermal(this.rearTemp)*(car.rearGrip??1)*camber*(1-lateralLoad*(.55+.38*(1-springBias)))*(handbrake?.50:1);
    const staging=!this.reverse&&brake>0&&speed<.55&&throttle>0&&this.gear===1;
    if(staging){this.launch=!handbrake;this.launchBlend=0;}
    else if(!throttle||brake||speed>12||this.gear!==1){this.launch=false;this.launchBlend=0;}
    else if(this.launch)this.launchBlend+=dt;
    const launching=this.launch&&!staging;
    const power=driveForce(this,dt,car,throttle,staging,this.launch?(.59-.11*Number(wet)):0);
    const stop=brake>0;
    const pedal=stop?brake*mass*g*1.45*(car.brakeForce??1):0;
    const direction=Math.sign(u||1);
    const reverse=this.reverse&&!brake?-throttle*mass*2.8*clamp((8+u)/2,0,1):0;
    const split=isFront?1:isAll?(car.frontSplit??.41):0;
    const frontSlip=Math.atan2(v+a*this.yawRate,Math.max(2.8,Math.abs(u)))-delta*Math.sign(u||1);
    const rearSlip=Math.atan2(v-b*this.yawRate,Math.max(2.8,Math.abs(u)));
    const sideSlip=Math.abs(Math.atan2(v,Math.max(3,Math.abs(u))));
    const tractionHelp=handbrake||setup.tcs===false?0:setup.tcs===true?assist||1:help;
    const reserve=(slip)=>clamp(.96-tractionHelp*(.13+.37*Math.tanh(Math.abs(slip)*5)+.18*Math.tanh(sideSlip*5)),.32,.96);
    const launchGrip=slip=>(.95-.05*Number(wet))-.3*Math.min(1,Math.abs(slip)*3);
    const cornerReserve=1-clamp((Math.abs(delta)*2+sideSlip)*spinGuard,0,.5);
    const frontCapacity=cornerReserve*frontLimit*(launching?launchGrip(frontSlip):reserve(frontSlip));
    // Preserve some cornering force on the Supra's rear axle under full throttle.
    const rearCapacity=cornerReserve*rearLimit*(launching?launchGrip(rearSlip):reserve(rearSlip))*(car.rearGrip?1-.13*Math.tanh(sideSlip*5+Math.abs(delta)*2):1);
    const frontRequest=power*split,rearRequest=power*(1-split);
    const frontPower=Math.min(frontCapacity,frontRequest+(isAll?.58*Math.max(0,rearRequest-rearCapacity):0));
    const rearPower=Math.min(rearCapacity,rearRequest+(isAll?.58*Math.max(0,frontRequest-frontCapacity):0));
    this.tcs=(tractionHelp>0||launching)&&power-frontPower-rearPower>180;
    // Short cars react sharply to rear-axle grip loss under trail braking.
    const brakeTurn=help*clamp((2.65-length)/.65,0,1)*clamp((speed-3)/7,0,1)*
      brake*clamp(Math.max(Math.abs(steer),Math.abs(frontSlip)*3,sideSlip*4),0,1);
    // Follow available grip under load transfer, preserving driver bias trim.
    const base=clamp(frontShare+.14,.56,.76);
    const turn=clamp(Math.max(Math.abs(delta)*5,sideSlip*6,Math.abs(rearSlip)*7),0,1);
    const share=frontLimit/Math.max(1,frontLimit+rearLimit);
    const brakeBalance=clamp(.25*base+.75*share+((car.brakeBalance??base)-base)*.65+.035*brakeTurn,.38,.86);
    const absOn=setup.abs!==false;
    const frontBraking=brakeAtAxle(pedal*brakeBalance,frontLimit,frontSlip,speed,absOn,false,clamp(Math.abs(delta)*6,0,1));
    const rearBraking=brakeAtAxle(pedal*(1-brakeBalance),rearLimit,rearSlip,speed,absOn,true,turn);
    this.abs=frontBraking.active||rearBraking.active;
    this.frontLocked=frontBraking.locked;this.rearLocked=rearBraking.locked;
    const frontBrake=frontBraking.force,rearBrake=rearBraking.force;
    // Locked tyres slide against the contact velocity, even when travelling sideways.
    const frontSlide=Math.atan2(v+a*this.yawRate,Math.max(.01,Math.abs(u)))-delta*Math.sign(u||1);
    const rearSlide=Math.atan2(v-b*this.yawRate,Math.max(.01,Math.abs(u)));
    const frontLong=clamp(frontPower+reverse*split-frontBrake*direction*(this.frontLocked?Math.cos(frontSlide):1),-frontLimit,frontLimit);
    const rearLong=clamp(rearPower+reverse*(1-split)-rearBrake*direction*(this.rearLocked?Math.cos(rearSlide):1)-(handbrake&&u>1?mass*4.9:0),-rearLimit,rearLimit);
    // Extra lateral assistance for combined pedal/steering input in normal mode.
    const cornerHelp=absOn&&!handbrake&&u>0?help*brake*clamp(Math.abs(delta)*9,0,1)*clamp((speed-4)/6,0,1)*(1-gravel):0;
    const lateralScale=1+.28*cornerHelp;
    const frontRoom=lateralScale*Math.sqrt(Math.max(0,frontLimit**2-frontLong**2));
    const rearRoom=lateralScale*Math.sqrt(Math.max(0,rearLimit**2-rearLong**2));
    const frontPeak=1-(isFront?.21:.13)*clamp((Math.abs(frontSlip)-.14)/.58,0,1);
    const rearPeak=1-(isFront||car.rearGrip?.12:isAll?.16:.23)*clamp((Math.abs(rearSlip)-.15)/.48,0,1);
    // Give the driver's steering priority over braking within the friction circle.
    const trail=handbrake||this.frontLocked||u<=0?0:brake*clamp((speed-2)/5,0,1);
    const brakeSlip=trail*clamp((sideSlip-.19+.05*short)/.16,0,1);
    let fyf=this.frontLocked ? -frontBrake*Math.sin(frontSlide)
      : -frontRoom*Math.tanh(frontSlip*(8.5+trail*4))*frontPeak*(1-brakeSlip*.55);
    let fyr=this.rearLocked ? -rearBrake*Math.sin(rearSlide) : -rearRoom*Math.tanh(rearSlip*(8+trail*8))*rearPeak;
    // Standard assist: build lateral force as the driver turns in, rather
    // than waiting for rear slip. Scale by remaining grip at each axle.
    const turnAssist=trail*help*clamp(Math.abs(delta)*14,0,1);
    if(turnAssist>0&&!this.rearLocked){
      const demand=clamp(u*u*Math.tan(delta)/(length*grip*g),-1,1);
      const frontGoal=clamp((demand*frontRoom-frontLong*sin)/cos,-frontRoom,frontRoom);
      fyf+=(frontGoal-fyf)*turnAssist*.80;
      fyr+=(demand*rearRoom-fyr)*turnAssist*.68;
    }
    const bankGravity=g*old.bank*Math.cos(this.heading-(old.heading??track.points[old.i].heading));
    const grade=g*Math.sin(old.pitch)*Math.cos(this.heading-(old.heading??track.points[old.i].heading));
    const rolling=mass*g*(.014+.012*shoulder+.019*gravel);
    const drag=rolling*Math.tanh(u*.44)+dragForce*u/Math.max(1,speed);
    const forward=(frontLong*cos-fyf*sin+rearLong-drag)/mass-grade;
    const stability=help*clamp((speed-4)/8,0,1)*clamp((sideSlip-.045)/.16,0,1);

    const toeFront=car.toeFront??0,toeRear=car.toeRear??0;
    const steerDamping=clamp(1+toeRear*.23+toeFront*.09,.46,1.55);
    const heating=(temp,slip,load,locked,toe)=>{
      const moving=clamp(speed/4,0,1);
      const work=Math.abs(slip)*speed*.08+Math.abs(load)*.00005+(locked?1:0)+Math.abs(toe)*speed*.006;
      const generated=moving*Math.min(1.55,speed*.011+work*.24);
      const cooling=.008+clamp(speed/75,0,1)*.009+Number(wet)*.009;
      return clamp(temp+dt*(generated-(temp-ambient)*cooling),ambient,138);
    };
    this.frontTemp=heating(this.frontTemp,frontSlip,frontLong,this.frontLocked,toeFront);
    this.rearTemp=heating(this.rearTemp,rearSlip,rearLong,this.rearLocked||handbrake,toeRear);
    const lateral=(fyf*cos+frontLong*sin+fyr)/mass-bankGravity-clamp(v*1.65,-2.6,2.6)*stability-clamp(v*spinGuard,-9,9);
    const parkedOnBank=track.config.circle&&speed<.35&&throttle<.01&&Math.abs(steer)<.02;
    const held=parkedOnBank||(stop&&speed<.35);
    this.lateralG=approach(this.lateralG,held?0:lateral/g,9,dt);
    const effectiveForward=held?0:forward;
    this.acceleration=approach(this.acceleration,effectiveForward,8*(.65+.35*pitchDamper),dt);
    this.u=clamp(u+(forward+v*this.yawRate)*dt,-top,top);
    if(stop&&(Math.abs(u)<.35||u*this.u<=0)){this.u=0;if(Math.abs(this.v)<.6)this.v=0;}
    const lowSpeed=clamp((speed-1.2)/5,0,1);
    this.v=(v+(lateral-u*this.yawRate)*dt)*Math.exp(-dt*(1-lowSpeed)*11);
    const moment=a*(fyf*cos+frontLong*sin)-b*fyr;
    const alignedYaw=u*Math.tan(delta)/length;
    const yawLimit=grip*g*lateralScale/Math.max(6,speed);
    const yawTarget=clamp(alignedYaw,-yawLimit,yawLimit);
    const correction=clamp((yawTarget-this.yawRate)*2.8,-2.1,2.1)*stability
      +clamp((yawTarget-this.yawRate)*spinGuard*2.3,-7,7);
    const inertia=mass*(length*.49)**2;
    const yawAccel=moment*(car.yawResponse??1)*(car.layout==='mid'?1.10:car.layout==='rear'?.94:1)/inertia
      -this.yawRate*(.49*steerDamping+(!steer?.19:0))+correction;
    // Track a cornering rate within available grip while braking. Do not
    // command a return to zero yaw just because lateral velocity builds up.
    const steerDemand=clamp(Math.abs(delta)*10,0,1);
    const recovery=clamp((sideSlip-.13+.04*short)/(.18-.06*short),0,1);
    const desired=clamp(yawTarget,-1.8,1.8)*(.93+.09*turnAssist-(.50+.13*short)*recovery);
    const support=help*clamp(trail*3.5,0,1)*Math.max(steerDemand,clamp(sideSlip*10,0,1));
    const brakeCorrection=clamp((desired-this.yawRate)*9-yawAccel,-12,12)*support;
    this.esc=turnAssist>.08||stability>.08||Math.abs(brakeCorrection)>.08;
    const inertialYaw=this.yawRate+(yawAccel+brakeCorrection)*dt;
    const parkingYaw=this.u*Math.tan(delta)/length;
    this.yawRate=clamp(approach(inertialYaw,parkingYaw,(1-lowSpeed)*13,dt),-2.9,2.9);
    if(speed<.37&&!throttle&&!brake&&Math.abs(grade)<1.2){this.u=0;this.v=0;this.yawRate=0;}
    if(staging||held){this.u=0;this.v=0;this.yawRate=0;}
    const pace=car.formationSpeed;
    if(pace){
      const magnitude=Math.hypot(this.u,this.v);
      if(magnitude>pace){this.u*=pace/magnitude;this.v*=pace/magnitude;}
    }
    this.heading=(this.heading+this.yawRate*dt)%(2*Math.PI);
    const sx=Math.sin(this.heading),cx=Math.cos(this.heading);
    this.x+=(sx*this.u+cx*this.v)*dt;
    this.z+=(cx*this.u-sx*this.v)*dt;
    if(track.config.straight){
      const end=track.points.at(-1).z;
      this.endOfStraight=this.z>=end-1;
      if(this.endOfStraight){this.z=end-1;this.u=0;this.v=0;}
    }
    let contact=track.project(this.x,this.z,old.i);
    const outside=track.h+(track.config.railOffset!=null?track.config.railOffset-.45:track.config.stage?2.25:4.45);
    if(contact.d>outside){
      const nx=(this.x-contact.x)/contact.d,nz=(this.z-contact.z)/contact.d;
      this.x=contact.x+nx*outside;this.z=contact.z+nz*outside;
      let vx=sx*this.u+cx*this.v,vz=cx*this.u-sx*this.v;
      const impact=Math.max(0,vx*nx+vz*nz);
      const scrape=1-.25*clamp(impact/8,0,1);
      const impulse=impact*(track.config.stage?1:1.18);
      vx=(vx-impulse*nx)*scrape;vz=(vz-impulse*nz)*scrape;
      this.u=vx*sx+vz*cx;this.v=vx*cx-vz*sx;
      this.yawRate*=.6;
      contact=track.project(this.x,this.z,contact.i);
    }
    this.y=contact.y;
    this.off=contact.d>track.h+.65;
    this.slip=Math.atan2(this.v,Math.max(2,Math.abs(this.u)))/radians;
    this.rearSlip=Math.max(Math.abs(rearSlip),handbrake&&speed>6?.27:0);
    const rollSpring=(springFront+springRear)/2;
    const pitchSpring=effectiveForward<0?springFront:springRear;
    const rollTarget=clamp(lateral/g*cg/car.width*.112/rollSpring,-.049,.049);
    const diveTarget=clamp(-effectiveForward/g*cg/length*.115/pitchSpring,-.041,.041);
    this.rollRate=suspensionRate(this.roll,this.rollRate,rollTarget,11*Math.sqrt(rollSpring),.82*(df+dr)/2,dt);
    this.diveRate=suspensionRate(this.dive,this.diveRate,diveTarget,13*Math.sqrt(pitchSpring),.84*pitchDamper,dt);
    this.roll+=this.rollRate*dt;
    this.dive+=this.diveRate*dt;
    const n=track.n;
    let advance=contact.i-old.i;
    if(advance>n/2)advance-=n;
    if(advance< -n/2)advance+=n;
    // Ranking tolerates the kerb and paved shoulder independently of surface grip.
    const excursion=contact.d-track.h;
    this.trackLimitTime=excursion>2?this.trackLimitTime+dt:0;
    const exceeded=excursion>3.5||this.trackLimitTime+1e-9>=trackLimitGrace;
    let finished=null;
    if(this.timing){
      this.elapsed+=dt;
      if(exceeded)this.lapInvalid=true;
    }
    if(track.config.stage){
      const {start,finish}=track.config;
      if(!this.timing&&old.i<start&&contact.i>=start){
        this.timing=true;this.lapInvalid=exceeded;
      }
      if(this.timing){
        this.progress=contact.i-start;
        if(contact.i>=finish){
          finished={seconds:this.elapsed,valid:!this.lapInvalid};
          if(finished.valid)this.best=this.elapsed;
          this.timing=false;this.stageDone=true;
          this.u=this.v=this.yawRate=0;
        }
      }
      this.contact=contact;
      return finished;
    }
    if(!track.config.straight&&advance>0&&contact.i<old.i){
      if(!this.timing){
        this.timing=true;this.progress=0;this.elapsed=0;this.lapInvalid=exceeded;
      }else if(this.progress>n*.91){
        finished={seconds:this.elapsed,valid:!this.lapInvalid};
        if(finished.valid)this.best=Math.min(this.best,this.elapsed);
        this.lap++;this.elapsed=0;this.progress=0;this.lapInvalid=exceeded;
      }
    }
    if(this.timing)this.progress+=advance;
    this.contact=contact;
    return finished;
  }
}
