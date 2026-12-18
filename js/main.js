import {conditionKey,splitCondition,conditionName} from '../scripts/conditions.js';
import {createDrivingView,lamps} from './driving-view.js';
import {recordVideo} from '../scripts/video.js';
import {performancePoints,ppProfile,ppLimits,ppRules,suggestTune} from '../scripts/pp.js';
import {buildAIGhost,ghostPose,loadGhosts} from '../scripts/ghost.js';
import {contactBetween,raceEligibility} from '../scripts/race-rules.js';
import {createOnlineRace,onlineRequest,sampleRemotePose} from '../scripts/online.js';
import {loadReplays,applyReplay} from '../scripts/replay.js';
import {setupTouch} from '../scripts/mobile.js';
import {createGamepad} from '../scripts/gamepad.js';
import {regulations,eligible,loadRanking,lapOutbox,formatLap} from '../scripts/ranking.js';
import {configureControls,rampPedal} from '../scripts/controls.js';
import {createEngineAudio,passbyAudio} from '../scripts/audio.js';
import {setupTuning} from '../scripts/tuning.js';
import {engineProfile,shiftManual} from './powertrain.js';
import {makeGauges} from './gauges.js';
import * as T from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {cars,specs,makeCar,loadCarUrl,loadCarFile,wheelStyles} from './car.js';
import {courses,createTrack,makeTrackScene,trackMaterials} from './track.js';
import {DrivingState} from './physics.js';
import {conditions,sunDirection,makeWeatherEnvironments,TrackEffects} from './effects.js';

const $=id=>document.getElementById(id);
const storageKey='wc-garage-v3';
const unlockKeys={yaris:'wc-unlock-yaris',safe:'wc-unlock-safe'};
const unlocked=new Set();
for(const [command,key] of Object.entries(unlockKeys)){
  try{if(localStorage.getItem(key)==='1')unlocked.add(command);}catch{}
}
const unlockCommand=car=>car.secret?'yaris':car.unlock;
const vehicleUnlocked=car=>car&&(!unlockCommand(car)||unlocked.has(unlockCommand(car)));
try {
  await start();
} catch(error) {
  console.error(error);
  $('error').hidden=false;
  $('error').textContent='起動できませんでした。Chrome / Edge のハードウェア アクセラレーションと WebGL 2 を確認してください。 '+error.message;
}

async function start(){
  const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(1.6,devicePixelRatio));
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.18;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.domElement.tabIndex=-1;
  $('viewport').append(renderer.domElement);
  const world=new T.Scene(),garageScene=new T.Scene();
  const drivingView=createDrivingView(world);
  const cameraNames=['CHASE','FAR CHASE','BONNET','COCKPIT'];
  let headlights=false,floodFog=false,pointerPassing=false;
  const cockpitOverlay=$('cockpitOverlay');
  function toggleHeadlights(){
    headlights=!headlights;
    $('headlights').setAttribute('aria-pressed',String(headlights));
  }
  $('headlights').onclick=e=>{toggleHeadlights();e.currentTarget.blur();};
  $('passing').onpointerdown=e=>{
    e.currentTarget.setPointerCapture(e.pointerId);pointerPassing=true;e.preventDefault();
  };
  for(const event of ['pointerup','pointercancel','lostpointercapture'])$('passing').addEventListener(event,()=>{pointerPassing=false;});
  addEventListener('blur',()=>{pointerPassing=false;});
  const camera=new T.PerspectiveCamera(64,1,.07,2100);
  const garageCam=new T.PerspectiveCamera(40,1,.05,80);
  const environment=makeWeatherEnvironments(renderer);
  const materials=trackMaterials();
  const hemi=new T.HemisphereLight(0xc4def4,0x62705a,1.55);
  const sun=new T.DirectionalLight(0xffefd6,3.2);
  sun.castShadow=true;
  sun.shadow.autoUpdate=false;
  const lightRight=new T.Vector3().crossVectors(sun.up,sunDirection).normalize();
  const lightUp=new T.Vector3().crossVectors(sunDirection,lightRight);
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-34,right:34,top:34,bottom:-34,near:2,far:175});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias=-.00027;sun.shadow.normalBias=.046;
  world.add(hemi,sun,sun.target);
  // Keep the static shadow map in world space. Contact shadows travel with
  // the player independently, so cached scenery never shows an old car.
  const shade=document.createElement('canvas');
  shade.width=shade.height=128;
  const shadeCtx=shade.getContext('2d');
  for(let i=0;i<18;i++){
    shadeCtx.fillStyle='rgba(0,0,0,.052)';
    shadeCtx.beginPath();
    shadeCtx.roundRect(i,i,128-i*2,23-i*.5);
    shadeCtx.fill();
  }
  const contactShadow=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({
    map:new T.CanvasTexture(shade),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2
  }));
  contactShadow.rotation.x=-Math.PI/2;
  contactShadow.position.y=.008;
  const effects=new TrackEffects(world);
  effects.puffMesh.layers.set(1);camera.layers.enable(1);
  prepareGarage(garageScene,renderer);

  let track,trackScene,drive,roadCar,displayCar,cameraMode=0,carSpec;
  let frameMode='',weather='sun',wet=0,weatherBlend=0;
  let routeIndex=0,playback=null,recordFingerprint='';
  const replays=loadReplays(localStorage),lapReplay=loadReplays({});
  const savedGhosts=loadGhosts(localStorage);
  const ghostMenu=$('ghostLevel');
  const ghostLabels={easy:'イージー',normal:'ノーマル',hard:'ハード'};
  try{
    const saved=localStorage.getItem('wc-ghost-level');
    ghostMenu.value=Object.hasOwn(ghostLabels,saved)?saved:'normal';
  }catch{ghostMenu.value='normal';}
  ghostMenu.onchange=()=>{
    try{localStorage.setItem('wc-ghost-level',ghostMenu.value);}catch{}
    refreshGhost();
  };
  let referenceGhost,referenceRun,referenceKey,referenceLoading,ghostResult='';
  const safetyCarIndex=cars.findIndex(car=>car.unlock==='safe');
  function makeGhost(car,asset){
    const ghost=makeCar(car,defaults(cars.indexOf(car)),asset);
    const materials=new Map();
    const ghostMaterial=material=>{
      if(!materials.has(material)){
        const copy=material.clone();
        copy.transparent=true;copy.opacity=.56;copy.depthWrite=false;
        if(copy.emissive){copy.emissive.setHex(0x25567c);copy.emissiveIntensity=.55;}
        materials.set(material,copy);
      }
      return materials.get(material);
    };
    ghost.root.traverse(obj=>{
      obj.castShadow=false;obj.receiveShadow=false;
      if(obj.isMesh)obj.material=Array.isArray(obj.material)?obj.material.map(ghostMaterial):ghostMaterial(obj.material);
    });
    ghost.root.visible=false;
    world.add(ghost.root);
    ghost.release=()=>{
      world.remove(ghost.root);
      for(const material of materials.values())material.dispose();
      ghost.dispose();
    };
    return ghost;
  }
  function updateGhostStatus(){
    const status=$('ghostStatus');
    status.hidden=online.active||Boolean(playback)||!track;
    if(status.hidden)return;
    if(!referenceRun){status.textContent='ゴーストなし · 直線コース';return;}
    const saved=savedGhosts.get(referenceKey);
    const label=referenceRun.ai?'AI基準ゴースト'+(race.rule==='open'?'（700 PP相当）':''):'自己ベストゴースト';
    status.textContent=label+' · '+ghostLabels[ghostMenu.value]+' '+timeText(referenceRun.seconds)+' · '+(ghostResult||
      (saved?'自己ベスト保存済み':'有効ラップでAIを更新すると保存'));
  }
  function refreshGhost(){
    if(referenceGhost)referenceGhost.root.visible=false;
    if(!track||track.config.straight||online.active||playback){
      referenceRun=null;updateGhostStatus();return;
    }
    const level=ghostMenu.value;
    const name=track.config.recordKey??track.config.name;
    const id=JSON.stringify(level==='hard'?[name,weather,race.rule]:[name,weather,race.rule,level]);
    if(referenceKey!==id)ghostResult='';
    if(referenceKey!==id||!referenceRun){
      referenceKey=id;
      const ai=buildAIGhost(track,ppRules[race.rule]??700,wet,level);
      const saved=savedGhosts.get(id);
      referenceRun=saved?.seconds<ai.seconds?saved:ai;
    }
    if(!referenceGhost)referenceGhost=makeGhost(cars[safetyCarIndex]);
    if(!referenceLoading){
      referenceLoading=loadCarUrl('./models/ghost-vantage.gltf').catch(()=>loadCatalogAsset(safetyCarIndex)).then(asset=>{
        const replacement=makeGhost(cars[safetyCarIndex],asset);
        referenceGhost.release();referenceGhost=replacement;
      }).catch(error=>console.warn('ゴースト車両の代替モデルを使用します。',error));
    }
    updateGhostStatus();
  }
  const touch=setupTouch($('touchDrive'));
  let modelSequence=0,source=null,sourceLabel='';
  const temporary=new Map(),catalog=new Map(),assetLoads=new Map();
  function loadCatalogAsset(index){
    if(catalog.has(index))return Promise.resolve(catalog.get(index));
    if(!assetLoads.has(index)){
      assetLoads.set(index,loadCarUrl(cars[index].url).then(asset=>{
        catalog.set(index,asset);
        return asset;
      }).finally(()=>assetLoads.delete(index)));
    }
    return assetLoads.get(index);
  }
  const keys=new Set();
  const gamepad=createGamepad($('padStatus'),$('padBindings'),$('padReset'));
  const ranking=loadRanking(localStorage);
  const race=ranking.data;
  let service=false,connectionMessage='対戦サーバーを確認中です。',rankingView=0,completedLaps=0,soloResult=null,lobbyGarage=false,lobbyHome=false,lobbyBusy=false;
  const ghosts=new Map();
  const progressHistory=new Map();
  function leaderGap(leader,progress,now){
    const samples=progressHistory.get(leader.id)??[];
    if(!samples.length||progress<samples[0].progress||progress>samples.at(-1).progress)return null;
    let lo=0,hi=samples.length-1;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(samples[mid].progress<progress)lo=mid+1;else hi=mid;
    }
    const end=samples[lo],begin=samples[Math.max(0,lo-1)];
    const fraction=end.progress===begin.progress?1:(progress-begin.progress)/(end.progress-begin.progress);
    return Math.max(0,(now-(begin.time+(end.time-begin.time)*fraction))/1000);
  }
  const nameplates=$('raceNameplates'),labelPoint=new T.Vector3();
  let localName='',selfId;
  const selfLabel=document.createElement('span');
  selfLabel.hidden=true;nameplates.append(selfLabel);
  function showNameplate(label,position,height,visible){
    label.hidden=true;
    if(!visible)return;
    labelPoint.copy(position);labelPoint.y+=height+.35;
    labelPoint.project(camera);
    if(labelPoint.z< -1||labelPoint.z>1||Math.abs(labelPoint.x)>1||Math.abs(labelPoint.y)>1)return;
    label.style.transform='translate('+((labelPoint.x*.5+.5)*viewport.width)+'px,'+
      ((.5-labelPoint.y*.5)*viewport.height)+'px) translate(-50%,-100%)';
    label.hidden=false;
  }
  const scope=()=>({course:courses[routeIndex].rankingCourse??routeIndex,weather,rule:race.rule});
  const home=$('homeScreen'),roomDialog=$('roomDialog');
  let canPrepare=false,hostCanStart=false;
  function refreshReadyButton(){
    const ready=$('roomReady').dataset.prepared==='true';
    $('roomReady').disabled=lobbyBusy;
    $('roomStart').disabled=lobbyBusy||!hostCanStart;
    $('roomPlayerName').disabled=ready;$('roomPlayerWeather').disabled=ready;$('roomPlayerTime').disabled=ready;$('roomStartMode').disabled=ready;
  }
  function lockRaceControls(locked){document.body.classList.toggle('online-racing',locked);}
  const online=createOnlineRace({
    status(message){
      if($('onlineHud').textContent!==message)$('onlineHud').textContent=message;
      $('onlineHud').hidden=!message||!online.active;
      $('roomStatus').textContent=message;
      $('onlineMatch').textContent=online.active?'対戦を退出':'オンライン対戦';
    },
    update(room,order){
      const {members,settings,phase,self}=room;
      $('roomChoices').hidden=true;$('roomLobby').hidden=false;
      const rules=settings.rules;
      $('roomSummary').textContent='部屋コード '+online.code+' · '+members.length+' / '+settings.capacity+'人 · '+courses[settings.course].name+
        ' · '+conditionName(settings.weather)+' · '+(courses[settings.course].stage?'片道1本':settings.laps+'周')+' · 上限 '+(rules.maxPP?rules.maxPP+' PP':'なし')+' · 規定'+(rules.enabled?
          'あり / 車重 '+(rules.minWeight||'自由')+' / 速度 '+(rules.maxSpeed||'自由')+
          ' / '+rules.drive+' / '+rules.tires.join(', ')+' / アシスト '+(rules.noAssists?'禁止':'自由')+
          ' / 脱輪 '+(rules.trackLimits?'判定あり':'自由'):'なし');
      $('roomStart').hidden=phase!=='lobby'||!room.host;
      const lobby=phase==='lobby';
      $('roomPPForm').hidden=!lobby||!room.host;
      if(lobby)renderRoomVote(room.myVote);
      if(lobby&&room.host&&($('roomLobbyPP').dataset.current!==String(rules.maxPP??0))){
        $('roomLobbyPP').value=String(rules.maxPP??0);
        $('roomLobbyPP').dataset.current=$('roomLobbyPP').value;
      }
      const me=members.find(member=>member.id===self);
      selfId=self;localName=me?.name??'';selfLabel.textContent=localName;
      $('roomVote').hidden=!lobby;
      const votes=room.tally??[];
      const own=room.myVote==null?'未投票':courses[room.myVote].name;
      $('roomVoteResult').textContent=lobby?'自分の投票：'+own+' ／ '+(votes.length?
        votes.map(([id,count])=>courses[id].name+' '+count+'票').join('、'):'まだ投票がありません。'):
        '決定コース：'+courses[settings.course].name;
      $('roomGarage').hidden=!lobby;$('roomReady').hidden=!lobby;
      $('roomReady').textContent=me?.prepared?'準備を取り消す':'準備OK';
      $('roomReady').dataset.prepared=String(Boolean(me?.prepared));
      canPrepare=room.myVote!=null;refreshReadyButton();
      hostCanStart=lobby&&room.host&&members.length>=2&&members.every(member=>member.prepared);
      $('roomStart').disabled=lobbyBusy||!hostCanStart;
      $('roomStart').textContent=hostCanStart?'レーススタート！':'対戦開始';
      $('roomStart').classList.toggle('hostReady',hostCanStart);
      $('hostStartNotice').hidden=!hostCanStart;
      if(phase==='lobby')$('roomRoster').replaceChildren(...members.map(member=>{
        const li=document.createElement('li');
        const car=member.car;
        li.textContent=member.name+(member.prepared?' · 準備OK ｜ '+(cars[car.model]?.name??'車両')+
          ' ['+(car.assetId??cars[car.model]?.id??'—')+'] ｜ '+performancePoints(car)+' PP / '+car.hp+' PS / '+car.kg+' kg / '+car.drive+' / '+car.tire:' · 準備中');
        return li;
      }));
      else if(phase==='race'||phase==='done'){
        $('roomSummary').textContent+=' · '+(settings.startMode==='rolling'?'ローリング':'スタンディング');
        $('racePositions').hidden=false;
        $('positionsTitle').textContent=phase==='done'?'最終順位':'走行順位';
        const now=performance.now(),leader=order[0];
        for(const member of order){
          const progress=member.finish!=null?settings.laps:online.progress(member.id);
          if(!Number.isFinite(progress)||member.dnf)continue;
          if(!progressHistory.has(member.id))progressHistory.set(member.id,[]);
          const history=progressHistory.get(member.id),last=history.at(-1);
          if(!last||progress>last.progress){
            if(history.length>1&&now-history.at(-2).time<500)history.pop();
            history.push({progress,time:now});
          }
        }
        $('positionRows').replaceChildren(...order.map(member=>{
          const li=document.createElement('li');
          const name=document.createElement('span');name.className='racePositionName';name.textContent=member.name;li.append(name);
          const ghost=ghosts.get(member.id),fresh=ghost&&performance.now()-ghost.seen<1250;
          const ownProgress=online.progress(self);
          const otherProgress=member.finish!=null?settings.laps:ghost?.pose?.[4];
          const distance=member.id===self?0:(fresh||member.finish!=null)&&Number.isFinite(ownProgress)&&Number.isFinite(otherProgress)
            ?Math.round(Math.abs(track.distanceAtProgress(otherProgress)-track.distanceAtProgress(ownProgress))):null;
          const gap=document.createElement('span');
          gap.className='raceDistance';gap.textContent=distance===null?' —':' '+distance+' m';
          const delta=document.createElement('span');delta.className='raceDelta';
          const seconds=member.id===leader.id?0:member.finish!=null&&leader.finish!=null
            ?Math.max(0,(member.finish-leader.finish)/1000)
            :(fresh||member.id===self)&&Number.isFinite(online.progress(member.id))?leaderGap(leader,online.progress(member.id),now):null;
          delta.textContent=member.dnf?'DNF':member.id===leader.id?(member.finish!=null?formatLap(member.finish):'先頭')
            :seconds==null?'—':(member.finish==null?'≈ ':'')+'+'+seconds.toFixed(2)+' 秒';
          li.append(delta,gap);li.classList.toggle('self',member.id===self);return li;
        }));
      }
      for(const member of members)if(member.dnf&&ghosts.has(member.id)){
        const ghost=ghosts.get(member.id);
        world.remove(ghost.car.root);ghost.car.dispose();ghost.label.remove();ghosts.delete(member.id);
      }
    },
    started(settings,slot){
      lockRaceControls(true);
      if(settings.course!==routeIndex)changeCourse(settings.course,true);
      if(settings.weather!==weather)changeWeather(settings.weather,true);
      $('track').value=routeIndex;
      restart();completedLaps=0;progressHistory.clear();
      $('spectatorStatus').hidden=true;
      const rolling=settings.startMode==='rolling';
      const gridIndex=track.wrap((track.config.start??track.n)-(rolling?34:8)-Math.floor(slot/2)*(rolling?5:3));
      $('rollingStatus').hidden=!rolling;
      const p=track.points[gridIndex];
      const lateral=(slot%2?1:-1)*Math.min(2.1,track.h*.48);
      const position=track.edge(gridIndex,lateral,0);
      drive.x=position.x;drive.z=position.z;drive.y=position.y;
      drive.heading=p.heading;drive.contact=track.project(drive.x,drive.z,gridIndex);
      home.hidden=true;roomDialog.close();keys.clear();renderer.domElement.focus({preventScroll:true});
    },
    opponent(member,pose,sampleTime,relayed){
      let ghost=ghosts.get(member.id);
      const data=member.car.assetId?cars.find(car=>car.id===member.car.assetId):cars[member.car.model];
      if(!ghost&&data){
        const appearance=defaults(cars.indexOf(data));
        if(/^#[0-9a-f]{6}$/i.test(member.car.paint))appearance.paint=member.car.paint;
        if(wheelStyles.includes(member.car.wheels))appearance.wheels=member.car.wheels;
        for(const field of ['brakeShape','brakeX','brakeY','brakeZ','brakeSize','fogColor'])appearance[field]=member.car[field];
        const {width,length,height}=member.car;
        const build=asset=>{
          const car=makeCar(data,appearance,asset);
          car.root.scale.set(width/car.width,height/car.height,length/car.length);
          car.root.traverse(object=>{object.castShadow=false;});
          return car;
        };
        const cached=catalog.get(cars.indexOf(data));
        const car=build(cached);
        car.root.position.set(...pose.slice(0,3));
        world.add(car.root);
        const label=document.createElement('span');
        label.hidden=true;label.textContent=member.name;nameplates.append(label);
        const entry=ghost={car,label,dimensions:member.car};ghosts.set(member.id,entry);
        if(data.url&&!cached){
          void loadCatalogAsset(cars.indexOf(data)).then(asset=>{
            if(ghosts.get(member.id)!==entry)return;
            const replacement=build(asset);
            replacement.root.position.copy(entry.car.root.position);
            replacement.root.rotation.copy(entry.car.root.rotation);
            replacement.root.visible=entry.car.root.visible;
            world.remove(entry.car.root);entry.car.dispose();
            entry.car=replacement;world.add(replacement.root);
          }).catch(()=>{});
        }
      }
      if(ghost){
        const now=performance.now();
        if(!ghost.samples||now-ghost.seen>600||ghost.relayed!==relayed){
          ghost.samples=[];ghost.jitter=0;ghost.renderDelay=relayed?180:95;
        }else{
          const cadence=relayed?105:50;
          const variation=Math.min(cadence,Math.abs(now-ghost.seen-cadence));
          ghost.jitter+=(variation-ghost.jitter)*.2;
        }
        ghost.relayed=relayed;
        const samples=ghost.samples;
        if(!samples.length||samples.at(-1).at<sampleTime)samples.push({pose,at:sampleTime});
        if(samples.length>12)samples.shift();
        ghost.pose=pose;ghost.seen=now;
      }
    },
    returned(){
      $('roomPlayerWeather').value='';
      if(!roomDialog.open)roomDialog.showModal();
    },
    left(){
      for(const {car,label} of ghosts.values()){world.remove(car.root);car.dispose();label.remove();}
      selfLabel.hidden=true;delete $('roomLobbyPP').dataset.current;
      ghosts.clear();$('racePositions').hidden=true;$('spectatorStatus').hidden=true;lockRaceControls(false);
      $('roomChoices').hidden=false;$('roomLobby').hidden=true;
      $('roomVote').open=false;clearReadyWarning();
    }
  });
  let rankingAccount=null;
  async function refreshRankingAccount(){
    try{rankingAccount=(await onlineRequest('ranking-session',undefined,AbortSignal.timeout(5000))).player;}
    catch{return;}
    $('rankingLogout').hidden=!rankingAccount;
    $('rankingCreate').hidden=Boolean(rankingAccount);
    $('rankingLogin').hidden=Boolean(rankingAccount);
    $('rankingAccountStatus').textContent=rankingAccount?'ログイン中 · 有効ラップをアカウントに保存':'ゲスト · キーでログインできます';
    void outbox.flush();
  }
  async function changeRankingAccount(action,key){
    const panel=$('rankingAccount'),controls=panel.querySelectorAll('button');
    controls.forEach(button=>button.disabled=true);
    try{
      const result=await onlineRequest('ranking-session',{action,key},AbortSignal.timeout(8000));
      await refreshRankingAccount();
      $('rankingKey').value='';
      if(result.key)$('rankingAccountStatus').textContent='ログイン中 · このキーを控えてください '+result.key;
      showRanking();
    }catch(error){$('rankingAccountStatus').textContent=error.message;}
    finally{controls.forEach(button=>button.disabled=false);}
  }
  $('rankingCreate').onclick=()=>void changeRankingAccount('create');
  $('rankingLogout').onclick=()=>void changeRankingAccount('logout');
  $('rankingLogin').onsubmit=e=>{e.preventDefault();void changeRankingAccount('login',$('rankingKey').value.trim().toLowerCase());};
  const outbox=lapOutbox(localStorage,
    value=>onlineRequest('rankings',value,AbortSignal.timeout(8000)),
    count=>{
      $('syncStatus').textContent=count?'ランキング送信待ち '+count+'件 · 自動再試行':'';
      if(!count&&$('rankingDialog').open&&$('rankingOnline').checked)showRanking();
    });
  addEventListener('online',()=>void checkOnline());
  setInterval(()=>{if(service)void outbox.flush();},30000);
  async function checkOnline(){
    try{
      const status=await onlineRequest('status',undefined,AbortSignal.timeout(3000));
      service=status.rooms===true;
      if(service)void refreshRankingAccount();
      connectionMessage=service?'部屋を作成するか、招待コードで参加できます。':
        status.mode==='solo'?'ソロ版で起動中です。Windowsでは START_ONLINE_WINDOWS.bat を起動し、http://127.0.0.1:8787/ を開いてください。':
        'このサーバーは対戦ルームに未対応です。最新版のWorkers版を起動してください。';
    }catch{
      service=false;
      connectionMessage='対戦サーバーに接続できません。起動ウィンドウを確認し、ページを再読み込みしてください。';
    }
    $('onlineMatch').hidden=!service;
    $('rankingOnlineLabel').hidden=!service;
    if(service){$('rankingOnline').checked=true;void outbox.flush();}
    if($('rankingDialog').open)showRanking();
    if(roomDialog.open&&!online.active)$('roomStatus').textContent=connectionMessage;
  }
  void checkOnline();
  function openRoom(){
    if(online.active){online.stop();return;}
    if(!$('garage').hidden)setGarage(false);
    $('roomTrack').value=track.config.straight?'0':String(routeIndex);
    previewRoomCourse('roomTrack','roomCreateMap');
    const initial=splitCondition(weather);
    $('roomWeather').value=initial.weather;$('roomTime').value=initial.time;
    $('roomStatus').textContent=connectionMessage;
    if(!service)void checkOnline();
    roomDialog.showModal();
  }
  const currentProfile=()=>({
    name:race.players.find(p=>p.id===race.player)?.name.slice(0,32)||'プレイヤー',
    car:{...ppProfile(carSpec,tune),model:tune.index,assetId:carSpec.id,width:roadCar.width,height:roadCar.height,length:roadCar.length,
      paint:tune.paint,wheels:tune.wheels,brakeShape:tune.brakeShape,brakeX:tune.brakeX,brakeY:tune.brakeY,brakeZ:tune.brakeZ,brakeSize:tune.brakeSize,fogColor:tune.fogColor,tire:tune.tires,drive:carSpec.drive,assists:tune.abs||tune.tcs||tune.assist!=='off'}
  });
  const roomSubmit=(code,settings)=>{
    if(!service){
      $('roomStatus').textContent=connectionMessage;
      void checkOnline();return;
    }
    if(!isSecureContext||!globalThis.RTCPeerConnection){
      $('roomStatus').textContent='Chrome / Edgeで、localhost・127.0.0.1またはHTTPSのURLを開いてください。';return;
    }
    if(!roadCar||playback)return;
    if(cars[tune.index].lockedAppearance&&!source){
      $('roomStatus').textContent='登録3Dモデルの読み込み完了後に参加できます。';return;
    }
    $('roomPlayerName').value='';$('roomPlayerWeather').value='';
    const profile=currentProfile();
    void online.join(code,settings,profile);
  };
  $('roomCreate').onsubmit=e=>{
    e.preventDefault();
    const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code=Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>alphabet[n%alphabet.length]).join('');
    const tires=[...document.querySelectorAll('#roomTires input:checked')].map(input=>input.value);
    if(!tires.length){$('roomStatus').textContent='タイヤを1種類以上選んでください。';return;}
    roomSubmit(code,{course:Number($('roomTrack').value),weather:conditionKey($('roomWeather').value,$('roomTime').value),
      capacity:Number($('roomCapacity').value),laps:Number($('roomLaps').value),
      rules:{enabled:$('roomRules').checked,maxPP:Number($('roomPP').value),minWeight:Number($('roomWeight').value),
        maxSpeed:Number($('roomSpeed').value),drive:$('roomDrive').value,tires,
        noAssists:$('roomNoAssists').checked,trackLimits:$('roomTrackLimits').checked}});
  };
  $('roomJoin').onsubmit=e=>{e.preventDefault();roomSubmit($('roomCode').value.toUpperCase());};
  $('roomRules').onchange=e=>{$('roomRuleFields').hidden=!e.target.checked;$('roomRuleFields').disabled=!e.target.checked;};
  $('roomClose').onclick=()=>{online.stop();roomDialog.close();};
  roomDialog.addEventListener('cancel',()=>online.stop());
  async function lobbyAction(action){
    if(lobbyBusy||online.phase!=='lobby')return;
    lobbyBusy=true;
    $('roomGarage').disabled=true;$('roomReady').disabled=true;$('roomStart').disabled=true;
    try{await action();}
    finally{$('roomGarage').disabled=false;lobbyBusy=false;refreshReadyButton();}
  }
  $('roomPPForm').onsubmit=e=>{
    e.preventDefault();
    const maxPP=Number($('roomLobbyPP').value);
    void lobbyAction(async()=>{
      $('roomApplyPP').disabled=true;
      try{
        if(await online.setPP(maxPP))$('roomStatus').textContent='PP上限を更新しました。準備状態を確認してください。';
      }finally{$('roomApplyPP').disabled=false;}
    });
  };
  function clearReadyWarning(){
    $('roomReadyWarning').hidden=true;
    for(const id of ['roomPlayerName','roomPlayerWeather','roomVoteChoice'])$(id).removeAttribute('aria-invalid');
  }
  $('roomPlayerName').oninput=clearReadyWarning;
  $('roomPlayerWeather').onchange=clearReadyWarning;
  $('roomReady').onclick=()=>void lobbyAction(async()=>{
    const prepared=$('roomReady').dataset.prepared==='true';
    clearReadyWarning();
    const required=[
      ['roomPlayerName','プレイヤー名を入力してください。',Boolean($('roomPlayerName').value.trim())],
      ['roomPlayerWeather','希望天候を選択してください。',Boolean($('roomPlayerWeather').value)],
      ['roomVoteChoice','コースを選択してください。',canPrepare],
    ].filter(([, ,valid])=>!valid);
    if(!prepared&&required.length){
      const warning=$('roomReadyWarning');
      warning.textContent=required.map(([,message])=>message).join(' ');
      warning.hidden=false;
      for(const [id] of required)$(id).setAttribute('aria-invalid','true');
      const [first]=required[0];
      if(first==='roomVoteChoice')$('roomVote').open=true;
      $(first).focus();
      return;
    }
    if(!prepared&&(cars[tune.index].lockedAppearance&&!source||$('notice').textContent.startsWith('GLBを読み込んで'))){
      $('roomStatus').textContent='車両の読み込みが終わってから準備OKを押してください。';return;
    }
    const car=prepared?undefined:currentProfile().car;
    if(car){
      const issue=raceEligibility(online.settings.rules,car);
      if(issue){$('roomStatus').textContent=issue;return;}
    }
    if(await online.prepare(car,$('roomPlayerName').value.trim(),conditionKey($('roomPlayerWeather').value,$('roomPlayerTime').value),$('roomStartMode').value))$('roomStatus').textContent=prepared?'準備を取り消しました。':'準備OKです。全員が揃うまでお待ちください。';
  });
  $('roomGarage').onclick=()=>void lobbyAction(async()=>{
    if(!await online.prepare()||!roomDialog.open)return;
    lobbyGarage=true;lobbyHome=!home.hidden;
    home.hidden=true;roomDialog.close();
    document.querySelector('body > header').inert=true;
    $('closeGarage').textContent='ロビーに戻る';
    setGarage(true);
  });
  $('roomStart').onclick=()=>void lobbyAction(()=>online.start());
  $('onlineMatch').onclick=openRoom;
  $('homeMulti').onclick=openRoom;
  $('homeSolo').onclick=()=>{online.stop();home.hidden=true;restart();$('openPaddock').click();};
  $('homeBack').onclick=()=>{online.stop();if(playback)stopReplay();setGarage(false);home.hidden=false;keys.clear();};
  function submitOnline(ms){
    if(!service&&location.hostname!=='world-circuit.piromamr1027.workers.dev')return;
    const person=race.players.find(p=>p.id===race.player);
    if(!person)return;
    let player=person.id;
    if(player==='local'){
      try{
        player=localStorage.getItem('wc-online-player')??crypto.randomUUID();
        localStorage.setItem('wc-online-player',player);
      }catch{$('syncStatus').textContent='プレイヤーID保存失敗';return;}
    }
    outbox.add({...scope(),player:rankingAccount??player,account:rankingAccount,name:person.name.slice(0,32),car:carSpec.name,ms,pp:performancePoints(ppProfile(carSpec,tune))});
    if(!service)void checkOnline();
  }
  let lapContext=null;
  function raceStatus(){
    if(!carSpec||!track)return;
    const player=race.players.find(p=>p.id===race.player)?.name??'';
    const rule=regulations[race.rule];
    const compliant=eligible(race.rule,carSpec,tune);
    $('raceContext').textContent=player+' / '+rule.name+' / '+performancePoints(ppProfile(carSpec,tune))+' PP'+
      (!compliant?' · 規定外':drive.lapInvalid?' · ラップ無効':drive.timing&&drive.trackLimitTime>0?' · トラックリミット注意':'');
  }
  function showRanking(){
    $('racePlayer').replaceChildren(...race.players.map(p=>new Option(p.name,p.id)));
    $('racePlayer').value=race.player;
    $('raceRegulation').value=race.rule;
    $('ruleDescription').textContent=regulations[race.rule].rule+'。縁石・緑の路肩は走行可。車体中心が舗装端から2 m超の状態が0.55秒続くか、3.5 mを超えるとラップ無効。';
    $('rankingScope').textContent=track.config.name+' / '+conditionName(weather);
    const view=++rankingView;
    $('rankingPersonalBest').hidden=true;
    if(service&&$('rankingOnline').checked&&!track.config.straight){
      renderRanking([], '読み込み中…');
      const query=new URLSearchParams(scope());
      void onlineRequest('rankings?'+query,undefined,AbortSignal.timeout(8000)).then(({results,mine})=>{
        if(view!==rankingView)return;
        const best=$('rankingPersonalBest');
        best.hidden=!mine;
        best.textContent=mine?'アカウント自己ベスト '+formatLap(mine.ms)+' · '+mine.car:'';
        renderRanking(results);
      }).catch(()=>{
        if(view===rankingView)renderRanking([], 'オンラインランキングに接続できません。');
      });
    }else{
      const items=ranking.matching(track.config.recordKey??track.config.name,weather,race.rule);
      renderRanking(items.map(r=>({...r,name:race.players.find(p=>p.id===r.player)?.name??'—'})));
    }
  }
  function renderRanking(items,empty='この条件の記録はまだありません。'){
    $('rankingRows').replaceChildren(...items.map((r,i)=>{
      const row=document.createElement('tr');
      for(const value of [i+1,r.name,formatLap(r.ms),r.car,r.pp??'—']){
        const cell=document.createElement('td');cell.textContent=value;row.append(cell);
      }
      return row;
    }));
    if(!items.length){
      const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=5;
      cell.textContent=empty;row.append(cell);$('rankingRows').append(row);
    }
  }
  for(const [id,rule] of Object.entries(regulations)){
    $('raceRegulation').add(new Option(rule.name,id));$('pitPP').add(new Option(rule.name,id));
  }
  $('roomPP').add(new Option('PP制限なし','0'));
  for(const pp of ppLimits){
    $('roomPP').add(new Option(pp+' PP以下',pp));$('presetPP').add(new Option(pp+' PP以下',pp));
  }
  $('roomLobbyPP').replaceChildren(...Array.from($('roomPP').options,option=>option.cloneNode(true)));
  $('presetPP').value='600';
  for(const button of document.querySelectorAll('[data-pp-preset]'))button.onclick=()=>{
    const target=Number($('presetPP').value);
    const evaluate=setup=>performancePoints(ppProfile(specs(cars[tune.index],setup),setup));
    const next=suggestTune(tune,target,button.dataset.ppPreset,evaluate,cars[tune.index]);
    if(!next){$('presetStatus').textContent='この車両では上限 '+target+' PP に収まる組み合わせがありません。';return;}
    tune=next;syncControls();rebuildCar();restart();
    $('presetStatus').textContent=button.textContent.trim()+'を適用 · '+evaluate(tune)+' / '+target+' PP';
  };
  $('openRanking').onclick=()=>{keys.clear();showRanking();$('rankingDialog').showModal();};
  $('rankingOnline').onchange=showRanking;
  $('closeRanking').onclick=()=>$('rankingDialog').close();
  $('racePlayer').onchange=e=>{if(online.active)online.stop('プレイヤー変更で対戦を終了しました。');race.player=e.target.value;ranking.save();restart();showRanking();};
  $('raceRegulation').onchange=e=>{if(online.active)online.stop('ルール変更で対戦を終了しました。');race.rule=e.target.value;ranking.save();restart();showRanking();};
  $('playerForm').onsubmit=e=>{
    e.preventDefault();
    const input=$('playerName'),name=input.value.trim();
    if(!name)return;
    ranking.addPlayer(name);input.value='';restart();showRanking();
  };
  const controls=configureControls($('keyConfig'),()=>{keys.clear();showBindings();});
  $('keySettings').onclick=()=>{keys.clear();controls.open();};
  const pressed=action=>[...keys].some(code=>controls.action(code)===action);
  function showBindings(){
    for(const [button,action] of [['camera','camera'],['headlights','headlights'],['passing','passing'],['rear','rear'],['reset','restart'],['garageToggle','garage'],['sound','sound']]){
      $(button).querySelector('kbd').textContent=controls.primary(action);
    }
    const shift=carSpec?.transmission==='MT'?'　シフト '+controls.labels('down')+' ↓ / '+controls.labels('up')+' ↑':'';
    $('drivingKeys').textContent='加速 '+controls.labels('throttle')+'　ブレーキ '+controls.labels('brake')+
      '　操舵 '+controls.labels('left')+' / '+controls.labels('right')+'　サイド '+controls.labels('handbrake')+'　前進 / 後退 '+controls.labels('reverse')+shift;
  }
  let previewStart=-Infinity;
  let fireAt=-Infinity,fireStrength=0;
  const audio=createEngineAudio([$('sound'),$('pitSound')],strength=>{
    fireAt=performance.now();fireStrength=strength;
  });
  $('previewEngine').onclick=async()=>{
    await audio.enable();
    previewStart=performance.now();
  };
  const unlockAudio=e=>{
    if(e.target.closest?.('#sound,#pitSound')||controls.action(e.code)==='sound')return;
    void audio.unlock();
  };
  addEventListener('click',unlockAudio);
  addEventListener('keydown',unlockAudio);
  const refreshTuning=setupTuning($('garage'),(key,value)=>{
    tune.performance=key?{...tune.performance,[key]:value}:{};
    rebuildCar();
  });
  const garageScroll=$('garage').querySelector('.tune');
  $('garage').querySelector('.garageNav').onclick=e=>{
    const link=e.target.closest('a');
    if(!link)return;
    e.preventDefault();
    const section=document.querySelector(link.hash);
    garageScroll.scrollTop+=section.getBoundingClientRect().top-garageScroll.getBoundingClientRect().top-10;
  };
  const compass={azimuth:-.85,elevation:.24,distance:7.4};
  let drag=null,tune=readTune(),accumulator=0;
  const map=setupMap();
  const drawGauges=makeGauges($('gauges'));
  let uiAccent='#9fe4ff';
  const axisY=new T.Vector3(0,1,0),target=new T.Vector3(),eye=new T.Vector3();
  const roadRotation=new T.Euler(0,0,0,'YXZ');
  function alignCircleCar(root,heading){
    const position=root.position;
    const radius=track.config.length/(2*Math.PI);
    const angle=Math.atan2(position.z,radius-position.x);
    const index=track.wrap(Math.round(angle*track.n/(2*Math.PI)));
    const surface=track.project(position.x,position.z,index,3);
    const delta=heading-surface.heading;
    root.rotation.set(-surface.bank*Math.sin(delta),heading,Math.atan(surface.bank*Math.cos(delta)),'YXZ');
    return surface.y;
  }
  let cameraReady=false;

  function changeCourse(index,keepRace=false){
    if(!keepRace&&online.active)online.stop('コース変更で対戦を終了しました。');
    routeIndex=index;soloResult=null;
    if(!playback)replays.reset();
    const next=createTrack(courses[index]);
    const build=makeTrackScene(next,materials);
    if(trackScene){world.remove(trackScene.group);trackScene.dispose();}
    track=next;trackScene=build;sun.shadow.needsUpdate=true;
    world.add(trackScene.group);
    drive=new DrivingState(track);lapContext=null;raceStatus();
    effects.reset();
    map.build(track);
    $('courseName').textContent=track.config.name;
    $('trackDetail').textContent=track.config.location+(track.config.original?'':' · 公開座標ベース');
    $('osmCredit').hidden=!track.config.osm;
    $('trackLength').textContent=(track.config.length/1000).toFixed(3)+' km';
    cameraReady=false;refreshGhost();
  }
  function surfaceLabel(){
    const selected=splitCondition(weather);
    return (selected.time==='night'?'NIGHT / ':'')+conditions[selected.weather].label;
  }
  function changeWeather(name,keepRace=false){
    if(name!==weather&&drive){if(!keepRace&&online.active)online.stop('天候変更で対戦を終了しました。');restart();}
    const selected=splitCondition(name),night=selected.time==='night';
    if(name!==weather){sun.shadow.needsUpdate=true;if(night&&!headlights)toggleHeadlights();}
    weather=name;
    const base=selected.weather;
    $('weather').value=base;$('timeOfDay').value=selected.time;
    wet=base==='rain'?1:base==='damp'?.48:base==='cloud'?.04:0;raceStatus();
    const appearance=night?'night':base;
    const c=conditions[appearance];
    sun.intensity=c.sun;hemi.intensity=c.ambient;
    world.background=environment[appearance].background.texture;
    world.environment=environment[appearance].reflection.texture;
    world.environmentIntensity=night?.53:wet?.83:.79;
    world.fog=new T.FogExp2(c.fog,c.density);
    $('surface').textContent=surfaceLabel();refreshGhost();
  }
  function changeCamera(){
    if(lookingBack)rearView(false);
    cameraMode=(cameraMode+1)%cameraNames.length;
    cameraReady=false;
    $('cameraName').textContent=cameraNames[cameraMode];
  }
  function restart(){
    if($('rear').ariaPressed==='true')rearView(false);
    soloResult=null;lapReplay.reset();$('rollingStatus').hidden=true;
    if(!playback)replays.reset();
    fireAt=-Infinity;
    drive.reset();lapContext=null;raceStatus();effects.reset();cameraReady=false;accumulator=0;refreshGhost();
  }
  function rebuildCar(save=true){
    const data=cars[tune.index];
    carSpec=specs(data,tune);
    carSpec.engine=engineProfile(carSpec);
    raceStatus();
    showBindings();
    const next=makeCar(data,tune,source,{editableLamps:true});
    const preview=makeCar(data,tune,source,{editableLamps:true});
    if(roadCar){world.remove(roadCar.root);roadCar.dispose();}
    if(displayCar){garageScene.remove(displayCar.root);displayCar.dispose();}
    roadCar=next;displayCar=preview;sun.shadow.needsUpdate=true;
    roadCar.root.traverse(o=>{o.castShadow=false;});
    contactShadow.scale.set(roadCar.width*1.36,roadCar.length*1.26,1);
    roadCar.root.add(contactShadow);
    world.add(roadCar.root);garageScene.add(displayCar.root);
    const stat=[['PP',performancePoints(ppProfile(carSpec,tune))],['車両ID',carSpec.id],['出力',carSpec.hp+' PS'],['トルク',carSpec.torque+' Nm'],['車重',carSpec.kg+' kg'],['エンジン重量',carSpec.engineMass+' kg'],['排気量',carSpec.displacement.toFixed(2)+' L'],
      ['駆動',carSpec.drive],['変速',carSpec.transmission],['重量出力比',(carSpec.kg/carSpec.hp).toFixed(2)+' kg/PS']];
    $('specs').replaceChildren(...stat.map(([name,value])=>{
      const box=document.createElement('div'),strong=document.createElement('b');
      box.textContent=name;strong.textContent=value;box.append(strong);return box;
    }));
    $('garageVehicle').textContent=carSpec.name;
    syncSiren();
    refreshTuning(carSpec,tune);
    $('rideOut').textContent=(tune.ride>0?'+':'')+tune.ride+' mm';
    $('camberOut').textContent=tune.camber+'°';
    $('notice').textContent=source
      ? sourceLabel+' ｜ 塗装材 '+next.colored+' ｜ 自動検出 '+next.detected+'/4 ｜ 装着 '+next.wheels.length+'/4'
      : '標準3Dモデル';
    for(const field of ['paint','model','yaw','wing','exhaustCount','exhaustLayout'])$(field).disabled=Boolean(data.lockedAppearance);
    if(source&&data.lockedAppearance)$('notice').textContent='オリジナルの外観を使用 ｜ '+data.id;
    $('bodyFit').hidden=!source||Boolean(data.lockedAppearance);
    $('widthMode').value=tune.widthMode;
    $('modelWidth').value=tune.modelWidth;
    $('modelWidthOut').value=tune.modelWidth+'% / '+next.width.toFixed(2)+' m';
    if(source&&next.sideways)$('notice').textContent+=' ｜ 横向きの可能性があります。「モデルの向き」を確認してください。';
    $('wheelFit').hidden=!source||Boolean(data.lockedAppearance&&!data.wheelFit);
    $('wheelMode').disabled=Boolean(data.wheelFit);
    $('wheelMode').value=tune.wheelMode;
    showWheelOffsets();
    $('removeModel').disabled=Boolean(data.lockedAppearance)||!source&&!data.url;
    if(save)writeTune(tune);
  }
  async function activateVehicle(){
    const token=++modelSequence;
    const index=tune.index, data=cars[index];
    const override=temporary.get(index);
    source=override===null?null:override?.root??catalog.get(index)??null;
    sourceLabel=override?.name??data.url??'';
    rebuildCar();
    if(!data.url||override!==undefined||source)return;
    $('notice').textContent='登録3Dモデルを読み込んでいます…';
    try{
      const root=await loadCatalogAsset(index);
      if(token!==modelSequence)return;
      source=root;sourceLabel=data.url;rebuildCar();
    }catch(error){
      if(token===modelSequence)$('notice').textContent='登録3Dモデルの読込に失敗しました。 '+error.message;
    }
  }
  $('model').onchange=async event=>{
    const file=event.target.files?.[0];
    event.target.value='';
    if(!file)return;
    const token=++modelSequence,index=tune.index;
    $('notice').textContent='GLBを読み込んでいます…';
    try{
      const root=await loadCarFile(file);
      if(token!==modelSequence)return;
      if(new T.Box3().setFromObject(root).isEmpty())throw new Error('モデルに表示可能なメッシュがありません。');
      const oldSource=source,oldLabel=sourceLabel;
      source=root;sourceLabel=file.name;
      try{rebuildCar();}
      catch(error){source=oldSource;sourceLabel=oldLabel;throw error;}
      temporary.set(index,{root,name:file.name});
    }catch(error){
      if(token===modelSequence)$('notice').textContent='GLBの読込に失敗しました。 '+error.message;
    }
  };
  const wheelControls=[];
  function showWheelOffsets(){
    const offsets=tune.wheelOffsets?.[$('wheelAxle').value];
    for(const {field,input,output} of wheelControls){
      input.value=offsets?.[field]??0;
      output.value=input.value+' mm';
    }
  }
  for(const [field,label,max] of [['length','前後（＋で前）',1000],['height','上下（＋で上）',500],['width','左右（＋で外）',400],['radius','半径',180]]){
    const wrapper=document.createElement('label'),input=document.createElement('input'),output=document.createElement('output');
    input.type='range';input.min=-max;input.max=max;input.step=10;
    input.oninput=()=>{output.value=input.value+' mm';};
    input.onchange=()=>{
      const axle=$('wheelAxle').value;
      tune.wheelOffsets={...tune.wheelOffsets,[axle]:{...tune.wheelOffsets?.[axle],[field]:Number(input.value)}};
      rebuildCar();
    };
    wrapper.append(label,output,input);$('wheelOffsets').append(wrapper);
    wheelControls.push({field,input,output});
  }
  $('widthMode').onchange=e=>{tune.widthMode=e.target.value;rebuildCar();};
  $('modelWidth').oninput=e=>{$('modelWidthOut').value=e.target.value+'%';};
  $('modelWidth').onchange=e=>{tune.modelWidth=Number(e.target.value);rebuildCar();};
  $('wheelAxle').onchange=showWheelOffsets;
  $('wheelMode').onchange=e=>{tune.wheelMode=e.target.value;rebuildCar();};
  $('resetWheelFit').onclick=()=>{tune.wheelOffsets={};rebuildCar();};
  $('removeModel').onclick=()=>{temporary.set(tune.index,null);void activateVehicle();};
  for(const [i,c] of cars.entries()){
    if(vehicleUnlocked(c))$('vehicle').add(new Option(c.name,i));
  }
  let secretInput='';
  for(const [i,c] of courses.entries()){
    $('track').add(new Option(c.name,i));
    if(!c.straight){
      const label=c.name+' · '+c.length.toLocaleString('ja-JP')+' m';
      $('roomTrack').add(new Option(label,i));
    }
  }
  for(const option of $('weather').options)$('roomWeather').add(option.cloneNode(true));
  function syncControls(){
    for(const name of ['brakeShape','brakeX','brakeY','brakeZ','brakeSize','fogColor','paint','flameColor','exhaustCount','exhaustLayout','wheels','engine','weight','tires','ride','camber','yaw','assist'])$(name).value=tune[name];
    $('brakeSizeOut').textContent=tune.brakeSize+'%';
    $('vehicle').value=tune.index;
    if($('quickVehicle'))$('quickVehicle').value=tune.index;
    for(const name of ['wing','abs','tcs'])$(name).checked=tune[name];
  }
  for(const name of ['paint','wheels','engine','weight','tires','wing','ride','camber','yaw','assist']){
    const type=['engine','weight','ride','camber','yaw'].includes(name)?'number':name==='wing'?'boolean':'string';
    $(name).addEventListener(['ride','camber','paint'].includes(name)?'input':'change',e=>{
      const input=e.target;
      tune[name]=type==='number'?Number(input.value):type==='boolean'?input.checked:input.value;
      if(name==='assist')writeTune(tune);
      else rebuildCar();
    });
  }
  for(const name of ['exhaustCount','exhaustLayout'])$(name).onchange=e=>{
    tune[name]=e.target.value;
    if(name==='exhaustLayout'&&tune.exhaustLayout==='split'&&tune.exhaustCount==='1'){
      tune.exhaustCount='2';$('exhaustCount').value='2';
    }else if(name==='exhaustCount'&&tune.exhaustCount==='1'&&tune.exhaustLayout==='split'){
      tune.exhaustLayout='center';$('exhaustLayout').value='center';
    }
    rebuildCar();
  };
  function syncSiren(){
    const button=$('sirenDrive'),on=Boolean(tune.sirenOn);
    button.hidden=!carSpec.siren;$('sirenRow').hidden=!carSpec.siren;
    button.textContent=on?'サイレン ON':'サイレン OFF';button.setAttribute('aria-pressed',String(on));
    $('sirenSwitch').checked=on;
  }
  function setSiren(on){tune.sirenOn=on;syncSiren();writeTune(tune);if(on)void audio.enable();}
  $('sirenSwitch').onchange=e=>setSiren(e.target.checked);
  $('sirenDrive').onclick=e=>{setSiren(!tune.sirenOn);e.currentTarget.blur();};
  let lampUpdate=0;
  function applyLampSettings(){
    cancelAnimationFrame(lampUpdate);
    lampUpdate=0;
    roadCar.updateLamps(tune);
    displayCar.updateLamps(tune);
  }
  for(const name of ['brakeShape','brakeX','brakeY','brakeZ','brakeSize','fogColor']){
    const field=$(name);
    field.onchange=()=>{
      if(field.type==='number'||field.type==='range'){
        const value=field.valueAsNumber;
        tune[name]=Number.isFinite(value)?T.MathUtils.clamp(value,Number(field.min),Number(field.max)):tune[name];
        field.value=tune[name];
      }else tune[name]=field.value;
      $('brakeSizeOut').textContent=tune.brakeSize+'%';
      applyLampSettings();
      writeTune(tune);
    };
  }
  $('brakeSize').oninput=({target})=>{
    tune.brakeSize=target.valueAsNumber;
    $('brakeSizeOut').textContent=tune.brakeSize+'%';
    if(!lampUpdate)lampUpdate=requestAnimationFrame(applyLampSettings);
  };
  $('flameColor').onchange=e=>{tune.flameColor=e.target.value;writeTune(tune);};
  for(const name of ['abs','tcs'])$(name).onchange=e=>{tune[name]=e.target.checked;writeTune(tune);};
  $('vehicle').onchange=e=>selectVehicle(Number(e.target.value));
  function selectVehicle(index){
    if(!vehicleUnlocked(cars[index]))return;
    if(online.active&&!lobbyGarage)online.stop('車両変更で対戦を終了しました。');
    tune={...defaults(index),...readSaved().perCar[index],index};
    syncControls();
    void activateVehicle();
    restart();
  }
  $('track').onchange=e=>{changeCourse(Number(e.target.value));e.target.blur();};
  for(const id of ['weather','timeOfDay'])$(id).onchange=e=>{
    changeWeather(conditionKey($('weather').value,$('timeOfDay').value));e.target.blur();
  };
  const rearPosition=$('rearPosition');
  try{rearPosition.value=localStorage.getItem('wc-rear-position')||'bar';}catch{}
  function placeRear(){
    $('rear').dataset.position=rearPosition.value;
    try{localStorage.setItem('wc-rear-position',rearPosition.value);}catch{}
  }
  rearPosition.onchange=placeRear;placeRear();
  let lookingBack=false;
  function rearView(on){
    lookingBack=on;cameraReady=false;
    $('rear').setAttribute('aria-pressed',String(on));
    $('cameraName').textContent=on?'REAR':cameraNames[cameraMode];
  }
  const rearButton=$('rear');
  rearButton.style.touchAction='none';
  rearButton.style.userSelect='none';
  rearButton.title='押している間だけ後方確認';
  let rearPointer=null;
  rearButton.onpointerdown=e=>{
    if(e.button!==0||rearPointer!==null)return;
    e.preventDefault();
    rearButton.setPointerCapture(e.pointerId);
    rearPointer=e.pointerId;
  };
  const releaseRear=e=>{if(e.pointerId===rearPointer)rearPointer=null;};
  rearButton.onpointerup=rearButton.onpointercancel=rearButton.onlostpointercapture=releaseRear;
  rearButton.oncontextmenu=e=>e.preventDefault();
  rearButton.onclick=()=>rearButton.blur();
  addEventListener('blur',()=>{rearPointer=null;});
  $('camera').onclick=e=>{changeCamera();e.currentTarget.blur();};
  $('reset').onclick=e=>{driveAction('restart');e.currentTarget.blur();};
  function setGarage(open){
    if(open&&document.body.classList.contains('online-racing'))return;
    if(open&&online.active&&!lobbyGarage)online.stop('ガレージを開いたため対戦を終了しました。');
    secretInput='';touch.clear();
    $('garage').hidden=!open;$('raceHud').hidden=open;
    $('garageToggle').setAttribute('aria-expanded',String(open));
    keys.clear();drag=null;cameraReady=false;accumulator=0;
    if(!open&&lobbyGarage){
      lobbyGarage=false;
      document.querySelector('body > header').inert=false;
      $('closeGarage').textContent='走行に戻る';
      home.hidden=!lobbyHome;
      if(!roomDialog.open)roomDialog.showModal();
    }
  }
  $('garageToggle').onclick=e=>{setGarage($('garage').hidden);e.currentTarget.blur();};
  $('closeGarage').onclick=e=>{setGarage(false);e.currentTarget.blur();};
  addEventListener('keydown',e=>{
    if($('keyConfig').open||['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return;
    const action=controls.action(e.code);
    if(action==='sound'&&!e.repeat){e.preventDefault();audio.toggle();return;}
    if(!home.hidden||roomDialog.open||playback||$('paddock').open||$('rankingDialog').open)return;
    if(!$('garage').hidden&&!e.repeat&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&/^Key[A-Z]$/.test(e.code)){
      secretInput=(secretInput+e.code.slice(3)).slice(-5);
      const command=Object.keys(unlockKeys).find(key=>secretInput.endsWith(key.toUpperCase()));
      if(command){
        secretInput='';
        const index=cars.findIndex(car=>unlockCommand(car)===command);
        if(!unlocked.has(command)){
          unlocked.add(command);
          try{localStorage.setItem(unlockKeys[command],'1');}catch{}
          $('vehicle').add(new Option(cars[index].name,index));
        }
        selectVehicle(index);
        return;
      }
    }
    if(e.target.tagName==='BUTTON'&&e.code==='Space')return;
    if(action==='garage'&&!e.repeat){e.preventDefault();setGarage($('garage').hidden);return;}
    if(!$('garage').hidden){if(e.code==='Escape')setGarage(false);return;}
    if(e.code==='KeyO'&&!e.repeat&&!e.altKey&&!e.metaKey&&!e.ctrlKey){floodFog=!floodFog;e.preventDefault();}
    if(inputMode!=='keyboard'&&!['headlights','passing'].includes(action)||!action||e.altKey||e.metaKey||e.ctrlKey&&e.code!=='ControlLeft'&&e.code!=='ControlRight')return;
    e.preventDefault();
    keys.add(e.code);
    if(e.repeat)return;
    driveAction(action);
  });
  function driveAction(action){
    if(action==='camera')changeCamera();
    if(action==='headlights')toggleHeadlights();
    if(document.body.classList.contains('online-racing')&&action==='restart')return;
    if(action==='restart'){if(online.active)online.stop('再スタートで対戦を終了しました。');restart();}
    if(action==='reverse'&&Math.hypot(drive.u,drive.v)<.4){
      drive.reverse=!drive.reverse;drive.gear=drive.reverse?0:1;drive.u=0;drive.v=0;drive.launch=false;
    }
    if(action==='up'||action==='down')shiftManual(drive,carSpec,action==='up'?1:-1);
  }
  addEventListener('keyup',e=>keys.delete(e.code));
  addEventListener('blur',()=>keys.clear());
  const canvas=renderer.domElement,previewSurface=$('garage').querySelector('.preview');
  function inPreview(e){
    const r=$('garage').querySelector('.preview').getBoundingClientRect();
    return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
  }
  previewSurface.addEventListener('pointerdown',e=>{
    if($('garage').hidden||e.button!==0||!inPreview(e))return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
    previewSurface.setPointerCapture(e.pointerId);
  });
  previewSurface.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    compass.azimuth-=(e.clientX-drag.x)*.009;
    compass.elevation=T.MathUtils.clamp(compass.elevation+(e.clientY-drag.y)*.007,.055,1.36);
    drag.x=e.clientX;drag.y=e.clientY;
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])previewSurface.addEventListener(event,()=>{drag=null;});
  previewSurface.addEventListener('wheel',e=>{
    if($('garage').hidden||!inPreview(e))return;
    e.preventDefault();
    compass.distance=T.MathUtils.clamp(compass.distance+e.deltaY*.007,3.9,13);
  },{passive:false});
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();$('error').hidden=false;
    $('error').textContent='3D描画が中断されました。ページを再読み込みしてください。';
  });

  function fit(){
    const stage=$('stage');
    const width=stage.clientWidth,height=stage.clientHeight;
    renderer.setSize(width,height,false);
    camera.aspect=width/height;camera.updateProjectionMatrix();
    return {width,height};
  }
  let viewport=fit();
  new ResizeObserver(()=>{viewport=fit();}).observe($('stage'));

  // Interpolate only presentation. Physics, online packets and replay
  // sampling retain the exact fixed-step state.
  const previousPose={state:null};
  function rememberPose(){
    previousPose.state=drive;
    previousPose.x=drive.x;previousPose.y=drive.y;previousPose.z=drive.z;
    previousPose.heading=drive.heading;previousPose.roll=drive.roll;previousPose.dive=drive.dive;
    previousPose.slip=drive.slip;previousPose.steer=drive.steer;
  }
  function drivingPose(dt){
    const {contact,u}=drive;
    const p=previousPose;
    if(playback||!cameraReady||p.state!==drive||Math.abs(p.x-drive.x)+Math.abs(p.z-drive.z)>6)rememberPose();
    const t=Math.min(1,accumulator*120);
    const mix=T.MathUtils.lerp;
    const x=mix(p.x,drive.x,t),y=mix(p.y,drive.y,t),z=mix(p.z,drive.z,t);
    const diff=drive.heading-p.heading;
    const heading=p.heading+t*Math.atan2(Math.sin(diff),Math.cos(diff));
    const roll=mix(p.roll,drive.roll,t),dive=mix(p.dive,drive.dive,t);
    const directionDelta=heading-(contact.heading??track.points[contact.i].heading);
    const slope=contact.pitch*Math.cos(directionDelta)+contact.bank*Math.sin(directionDelta);
    const bank=contact.bank*Math.cos(directionDelta)-contact.pitch*Math.sin(directionDelta);
    roadRotation.set(-slope,heading,Math.atan(bank),'YXZ');
    roadCar.root.position.set(x,y,z);
    roadCar.root.rotation.copy(roadRotation);
    roadCar.pose(dive,roll);
    roadCar.puff((performance.now()-fireAt)/(55+105*fireStrength),fireStrength);
    for(const w of roadCar.wheels){
      w.knuckle.rotation.y=(w.front?mix(p.steer,drive.steer,t):0)-w.side*T.MathUtils.degToRad(w.front?carSpec.toeFront:carSpec.toeRear);
      if(!(w.front?drive.frontLocked:drive.rearLocked))w.hub.rotation.x+=u/w.r*dt;
    }

    if(lookingBack&&!playback){
      const distance=roadCar.length/2+.18,dx=Math.sin(heading),dz=Math.cos(heading);
      eye.set(x-distance*dx,y+1.35,z-distance*dz);
      target.set(x-25*dx,y+.95-25*slope,z-25*dz);
      camera.up.copy(axisY);
    }else if(cameraMode===3){
      eye.set(Math.min(.29,roadCar.width*.17),Math.max(1.01,roadCar.height*.91),-roadCar.length*.065);
      eye.applyQuaternion(roadCar.root.quaternion).add(roadCar.root.position);
      target.set(0,-.23,24).applyQuaternion(roadCar.root.quaternion).add(eye);
      camera.up.set(0,1,0).applyQuaternion(roadCar.root.quaternion);
    }else if(cameraMode===2){
      eye.set(...roadCar.eye);
      eye.y+=tune.ride/1000-roadCar.attitude.position.y;
      eye.z-=.32;
      roadCar.attitude.localToWorld(eye);
      target.set(0,roadCar.eye[1]-.92,34).applyQuaternion(roadCar.root.quaternion).add(roadCar.root.position);
      camera.up.set(0,1,0).applyQuaternion(roadCar.root.quaternion).lerp(axisY,.72);
    }else{
      const yaw=heading+T.MathUtils.degToRad(mix(p.slip,drive.slip,t))*.39;
      const dist=cameraMode===0?7.9:14.5;
      const height=cameraMode===0?2.62:6.5;
      eye.set(x-Math.sin(yaw)*dist,y+height,z-Math.cos(yaw)*dist);
      const floor=track.project(eye.x,eye.z,contact.i,9);
      eye.y=Math.max(eye.y,floor.y+1.67);
      if(track.config.circle)eye.y=Math.max(eye.y,trackScene.terrainSurface(eye.x,eye.z)+1.2);
      target.set(x+Math.sin(yaw)*(cameraMode===0?7.2:12),y+.67,z+Math.cos(yaw)*(cameraMode===0?7.2:12));
      camera.up.copy(axisY);
    }
    if(!cameraReady||lookingBack||cameraMode>=2)camera.position.copy(eye);
    else camera.position.lerp(eye,1-Math.exp(-11*dt));
    camera.lookAt(target);
    cameraReady=true;
    if(renderer.shadowMap.enabled&&(sun.shadow.needsUpdate||
        sun.target.position.distanceToSquared(roadCar.root.position)>12*12)){
      // Snap the light in its image plane to prevent crawling shadow edges.
      const center=sun.target.position.copy(roadCar.root.position);
      const texel=68/sun.shadow.mapSize.x;
      const x=center.dot(lightRight),y=center.dot(lightUp);
      center.addScaledVector(lightRight,Math.round(x/texel)*texel-x);
      center.addScaledVector(lightUp,Math.round(y/texel)*texel-y);
      sun.position.copy(center).addScaledVector(sunDirection,85);
      sun.shadow.needsUpdate=true;
    }
  }
  const pit=$('paddock'),replayControls=$('replayTransport');
  const previewTracks=new Map();
  $('roomTrack').onchange=()=>previewRoomCourse('roomTrack','roomCreateMap');
  const voteList=$('roomVoteTracks');
  const voteObserver=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting)continue;
      const canvas=entry.target;
      drawCoursePreview(Number(canvas.dataset.course),canvas);
      voteObserver.unobserve(canvas);
    }
  },{root:voteList});
  courses.forEach((course,index)=>{
    if(course.straight)return;
    const button=document.createElement('button'),canvas=document.createElement('canvas'),label=document.createElement('span');
    button.type='button';button.value=index;button.setAttribute('aria-pressed','false');
    canvas.width=640;canvas.height=360;canvas.className='vote-thumbnail';canvas.dataset.course=index;canvas.setAttribute('aria-hidden','true');
    label.textContent=course.name+' · '+course.length.toLocaleString('ja-JP')+' m';
    button.append(canvas,label);voteList.append(button);voteObserver.observe(canvas);
    button.onclick=()=>void lobbyAction(async()=>{
      if(await online.vote(index)){
        clearReadyWarning();$('roomVote').open=false;
        $('roomVoteChoice').focus();
      }
    });
  });
  function renderRoomVote(index){
    $('roomVoteChoice').textContent=index==null?'コースを選択':
      courses[index].name+' · '+courses[index].length.toLocaleString('ja-JP')+' m';
    for(const button of voteList.children)button.setAttribute('aria-pressed',String(index!=null&&Number(button.value)===index));
    const map=$('roomVoteMap');
    map.hidden=index==null;
    if(index!=null&&map.dataset.course!==String(index)){
      drawCoursePreview(index,map);map.dataset.course=index;
    }
  }
  function previewRoomCourse(select,map){
    const index=Number($(select).value);
    if(!courses[index])return;
    drawCoursePreview(index,$(map));
    $(map).dataset.course=$(select).value;
  }
  function picker(select,container,options){
    for(const [value,label,detail] of options){
      select.add(new Option(label,value));
      const button=document.createElement('button');
      button.value=value;
      button.textContent=label;
      if(detail){
        const caption=document.createElement('small');
        caption.textContent=detail;
        button.append(caption);
      }
      button.onclick=()=>{select.value=value;previewCourse();};
      container.append(button);
    }
  }
  picker($('pitTrack'),$('circuitList'),courses.map((course,i)=>
    [i,course.name,course.length.toLocaleString('ja-JP')+' m']));
  picker($('pitWeather'),$('conditionList'),Array.from($('weather').options,opt=>[opt.value,opt.text]));
  $('circuitSearch').oninput=e=>{
    const query=e.currentTarget.value.trim().toLocaleLowerCase('ja-JP');
    for(const button of $('circuitList').children){
      const course=courses[Number(button.value)];
      button.hidden=!(course.name+' '+course.location+' '+course.id).toLocaleLowerCase('ja-JP').includes(query);
    }
  };
  const driveModes=['keyboard','gamepad','mobile'];
  let inputMode='keyboard';
  try{
    const savedMode=localStorage.getItem('wc-input-mode');
    if(driveModes.includes(savedMode))inputMode=savedMode;
    else if(localStorage.getItem('wc-touch')==='1')inputMode='mobile';
  }catch{}
  function showTouch(){
    $('pedals').hidden=false;
    $('touchDrive').hidden=inputMode!=='mobile'||!home.hidden||roomDialog.open||!$('garage').hidden||pit.open||Boolean(playback);
  }
  for(const button of $('touchDrive').querySelectorAll('[data-drive-action]')){
    button.onclick=()=>driveAction(button.dataset.driveAction);
  }
  const gyroButton=$('gyroToggle');
  $('inputMode').value=inputMode;
  function showGyro(active){
    gyroButton.disabled=inputMode!=='mobile';
    gyroButton.textContent=active?'ジャイロ ON':'ジャイロ OFF';
    gyroButton.setAttribute('aria-pressed',String(active));
  }
  showGyro(false);
  $('inputMode').onchange=e=>{
    inputMode=e.target.value;keys.clear();touch.clear();touch.disableGyro();showGyro(false);showTouch();
    try{localStorage.setItem('wc-input-mode',inputMode);}catch{}
  };
  gyroButton.onclick=async()=>{
    try{
      const active=await touch.toggleGyro();
      if(inputMode!=='mobile'){touch.disableGyro();showGyro(false);return;}
      showGyro(active);
      $('pitStatus').textContent=active?'傾きステア ON · 現在の角度を基準にします。':'傾きステア OFF';
    }catch(error){$('pitStatus').textContent=error.message;}
  };
  const graphics={low:{ratio:.8,scale:1,shadow:0,anisotropy:2},balanced:{ratio:1.4,scale:1.12,shadow:1024,anisotropy:8},
    high:{ratio:2.2,scale:1.6,shadow:2048,anisotropy:16}};
  const graphicsMenu=$('graphicsMode');
  try{
    const savedQuality=localStorage.getItem('wc-graphics');
    graphicsMenu.value=Object.hasOwn(graphics,savedQuality)?savedQuality:'balanced';
  }catch{graphicsMenu.value='balanced';}
  let frameTime=0,frameCount=0,slowWindows=0,fastWindows=0;
  const fpsLabel=document.createElement('span');
  function measureFrames(dt){
    if(dt<=0)return;
    frameTime+=dt;frameCount++;
    if(frameTime<1)return;
    const fps=frameCount/frameTime;
    frameTime=0;frameCount=0;
    if(!fpsLabel.isConnected)$('cameraName').append(fpsLabel);
    fpsLabel.textContent=' · '+Math.round(fps)+' FPS';
    // Sustained load only. Don't repeatedly resize around a single threshold.
    if(graphicsMenu.value!=='balanced')return;
    slowWindows=fps<48?slowWindows+1:0;
    fastWindows=fps>57?fastWindows+1:0;
    if(slowWindows<2&&fastWindows<8)return;
    const ratio=renderer.getPixelRatio();
    const ceiling=Math.min(devicePixelRatio*graphics.balanced.scale,graphics.balanced.ratio);
    const next=slowWindows>=2?Math.max(Math.min(.8,ceiling),ratio*.85):Math.min(ceiling,ratio+.08);
    if(Math.abs(next-ratio)>.01)renderer.setPixelRatio(next);
    slowWindows=fastWindows=0;
  }
  function applyGraphics(){
    frameTime=frameCount=slowWindows=fastWindows=0;
    const preset=graphics[graphicsMenu.value];
    renderer.setPixelRatio(Math.min(devicePixelRatio*preset.scale,preset.ratio));
    renderer.shadowMap.enabled=preset.shadow>0;
    if(preset.shadow&&sun.shadow.mapSize.x!==preset.shadow){
      sun.shadow.map?.dispose();sun.shadow.map=null;
      sun.shadow.mapSize.setScalar(preset.shadow);
    }
    sun.shadow.needsUpdate=true;
    const anisotropy=Math.min(preset.anisotropy,renderer.capabilities.getMaxAnisotropy());
    for(const texture of [materials.grass,materials.asphalt]){texture.anisotropy=anisotropy;texture.needsUpdate=true;}
    viewport=fit();
  }
  graphicsMenu.onchange=()=>{
    applyGraphics();
    try{localStorage.setItem('wc-graphics',graphicsMenu.value);}catch{}
  };
  applyGraphics();
  function showPedals(throttle,brake){
    $('gasInput').value=throttle;$('brakeInput').value=brake;
    $('gasPercent').value=Math.round(throttle*100)+'%';
    $('brakePercent').value=Math.round(brake*100)+'%';
  }
  $('switchDirection').onclick=()=>{
    driveAction('reverse');$('pitStatus').textContent=drive.reverse?'Rに設定しました。':'前進に設定しました。';
  };
  function drawCoursePreview(index,cv){
    if(!previewTracks.has(index))previewTracks.set(index,createTrack(courses[index]));
    const course=previewTracks.get(index),ctx=cv.getContext('2d');
    const thumb=cv.matches('.vote-thumbnail,.roomMap');
    const padding=thumb?78:40;
    const {min,max}=course.bounds,scale=Math.min((cv.width-padding)/(max.x-min.x),(cv.height-padding)/(max.z-min.z));
    const point=p=>[cv.width/2+(p.x-(min.x+max.x)/2)*scale,cv.height/2+(p.z-(min.z+max.z)/2)*scale];
    if(cv.id==='homeMap'){
      const path=course.points.filter((_,i)=>i%4===0).map((p,i)=>(i?'L':'M')+point(p).map(v=>v.toFixed(1)).join(' ')).join(' ')+' Z';
      $('homeTrackLap').setAttribute('path',path);
    }
    cv.dataset.renderedCourse=index;
    ctx.clearRect(0,0,cv.width,cv.height);ctx.beginPath();
    course.points.forEach((p,i)=>i?ctx.lineTo(...point(p)):ctx.moveTo(...point(p)));
    if(!course.config.straight&&!course.config.stage)ctx.closePath();ctx.strokeStyle=uiAccent;ctx.lineWidth=thumb?8:3;ctx.lineJoin='round';ctx.lineCap='round';ctx.stroke();
    ctx.beginPath();ctx.arc(...point(course.points[course.config.start??0]),thumb?12:5,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();
    if(course.config.stage){
      ctx.beginPath();ctx.arc(...point(course.points[course.config.finish]),thumb?12:5,0,Math.PI*2);
      ctx.fillStyle='#ff6354';ctx.fill();
    }
    return course;
  }
  function previewCourse(){
    const index=Number($('pitTrack').value);
    for(const [list,select] of [['circuitList','pitTrack'],['conditionList','pitWeather']]){
      for(const button of $(list).children)button.setAttribute('aria-pressed',String(button.value===$(select).value));
    }
    const course=drawCoursePreview(index,$('pitMap'));
    const {min,max}=course.bounds;
    const grip={sun:1,cloud:.98,damp:.85,rain:.70,night:1}[$('pitWeather').value];
    const best=ranking.matching(course.config.recordKey??course.config.name,conditionKey($('pitWeather').value,$('pitTime').value),race.rule)[0];
    $('pitCourseStats').textContent=course.config.length.toLocaleString('ja-JP')+' m / 高低差 '+
      (max.y-min.y).toFixed(1)+' m / グリップ目安 '+grip.toFixed(2)+(best?' / ベスト '+formatLap(best.ms):'');
  }
  function showReplays(){
    $('replayCaptureStatus').textContent= replays.source ? (replays.source==='previous'?'直前の走行':'現在の走行')+' · '+timeText(replays.duration)+' 記録済み' : '車を少し走らせると記録が始まります。';
    $('replayList').replaceChildren(...replays.clips.map(clip=>{
      const item=document.createElement('article'),label=document.createElement('span');
      label.textContent=(courses[clip.route]?.name??'コース')+' / '+(cars[clip.tune.index]?.name??'車両')+' / '+timeText(clip.duration);
      const play=document.createElement('button'),remove=document.createElement('button');
      const compatible=(clip.layoutVersion??1)===(courses[clip.route]?.layoutVersion??1);
      play.textContent=compatible?'見る':'旧レイアウト';play.disabled=!compatible;play.onclick=()=>void startReplay(clip);
      remove.textContent='削除';remove.onclick=()=>{
        if(confirm('このリプレイを削除しますか？')){
          if(replays.remove(clip.id))showReplays();
          else $('pitStatus').textContent='リプレイの削除に失敗しました。';
        }
      };
      item.append(label,play,remove);return item;
    }));
    if(!replays.clips.length)$('replayList').textContent='保存したリプレイはありません。';
  }
  $('openPaddock').onclick=()=>{
    keys.clear();touch.clear();
    $('pitTrack').value=routeIndex;$('pitPP').value=race.rule;
    const selected=splitCondition(weather);
    $('pitWeather').value=selected.weather;$('pitTime').value=selected.time;
    $('pitStatus').textContent='';previewCourse();showReplays();pit.showModal();showTouch();
  };
  pit.addEventListener('close',showTouch);
  $('pitClose').onclick=()=>pit.close();
  $('pitTrack').onchange=previewCourse;$('pitWeather').onchange=previewCourse;$('pitTime').onchange=previewCourse;
  $('pitDrive').onclick=()=>{
    const index=Number($('pitTrack').value),condition=conditionKey($('pitWeather').value,$('pitTime').value);
    if(index!==routeIndex)changeCourse(index);
    if(condition!==weather)changeWeather(condition);
    $('track').value=index;
    race.rule=$('pitPP').value;ranking.save();restart();
    setGarage(false);pit.close();renderer.domElement.focus({preventScroll:true});
  };
  $('pitGarage').onclick=()=>{pit.close();setGarage(true);};
  $('pitRanking').onclick=()=>{pit.close();$('openRanking').click();};
  $('pitControls').onclick=()=>{pit.close();$('keySettings').click();};
  $('pitFullscreen').onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{$('pitStatus').textContent='このブラウザでは全画面に切り替えられません。';}
  };
  $('saveReplay').onclick=()=>{
    const result=replays.save();
    $('pitStatus').textContent=result.ok
      ? (result.source==='previous'?'直前':'現在')+'の走行を保存しました · '+timeText(result.clip.duration)
      :result.reason==='short'?'保存できる走行がまだありません。車を少し走らせてください。'
      :'ブラウザの保存領域に書き込めませんでした。保存済みのリプレイを整理してください。';
    showReplays();
  };
  async function startReplay(clip){
    if(online.active)online.stop('リプレイ開始で対戦を終了しました。');
    if(playback||!courses[clip.route]||!cars[clip.tune.index]||
      (clip.layoutVersion??1)!==(courses[clip.route].layoutVersion??1))return;
    const previous={routeIndex,weather,tune,source,sourceLabel,drive,lapContext,cameraMode,garage:!$('garage').hidden};
    playback={clip,previous,time:0,paused:true,loading:true};
    modelSequence++;
    document.querySelector('body > header').inert=true;
    try{
      const replayCar=cars[clip.tune.index];
      source=temporary.get(clip.tune.index)?.root??catalog.get(clip.tune.index)??null;
      if(!source&&replayCar.url){
        source=await loadCarUrl(replayCar.url);
        catalog.set(clip.tune.index,source);
      }
      tune=clip.tune;
      if(routeIndex!==clip.route)changeCourse(clip.route);
      drive=new DrivingState(track);
      changeWeather(clip.weather);
      rebuildCar(false);setGarage(false);
      playback.loading=false;playback.paused=false;
      $('replaySeek').max=clip.duration;$('replaySeek').value=0;
      $('pauseReplay').textContent='一時停止';
      replayControls.hidden=false;pit.close();showTouch();
    }catch(error){
      stopReplay();
      $('pitStatus').textContent='リプレイを開始できませんでした。 '+error.message;
    }
  }
  const exportButton=$('exportVideo'),download=$('videoDownload');
  let recording=null;
  function clearVideo(){
    if(download.hasAttribute('href'))URL.revokeObjectURL(download.href);
    download.removeAttribute('href');download.hidden=true;
  }
  function lockVideo(active){
    for(const id of ['pauseReplay','replaySeek','replayCamera','stopReplay'])$(id).disabled=active;
    exportButton.classList.toggle('recording',active);
    exportButton.textContent=active?'録画中・中止':'動画保存';
  }
  exportButton.onclick=async()=>{
    if(recording){recording.stop?.(true);return;}
    if(!playback||playback.loading)return;
    const session=playback,job={};
    recording=job;lockVideo(true);exportButton.disabled=true;
    session.paused=true;
    const finish=blob=>{
      if(recording!==job)return;
      recording=null;lockVideo(false);exportButton.disabled=false;
      if(blob===false){alert('動画を保存できませんでした。短いリプレイで再試行してください。');return;}
      if(!blob)return;
      clearVideo();
      download.href=URL.createObjectURL(blob);
      download.download='WORLD_CIRCUIT_'+track.config.name+'_'+$('replayCamera').value+'_'+Date.now()+(blob.type==='video/mp4'?'.mp4':'.webm');
      download.hidden=false;download.click();
    };
    try{
      await audio.unlock();
      if(playback!==session){finish(null);return;}
      session.time=0;session.seek=true;cameraReady=false;drawReplay(0);
      job.stop=recordVideo(renderer.domElement,audio,finish);
      job.started=performance.now();
      exportButton.disabled=false;
      session.time=0;session.seek=true;session.paused=false;cameraReady=false;
      $('pauseReplay').textContent='一時停止';
      drawReplay(0);
    }catch(error){job.stop?.(true);finish(null);$('pauseReplay').textContent='再生';alert(error.message);}
  };
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&recording?.stop){recording.stop(true);exportButton.textContent='録画中止';}
  });
  function stopReplay(){
    recording?.stop?.(true);clearVideo();
    if(!playback)return;
    const previous=playback.previous;
    if(routeIndex!==previous.routeIndex)changeCourse(previous.routeIndex);
    changeWeather(previous.weather);
    ({tune,source,sourceLabel,drive,lapContext,cameraMode}=previous);
    rebuildCar(false);
    $('cameraName').textContent=cameraNames[cameraMode];
    playback=null;setGarage(previous.garage);showTouch();$('replayPedalsStatus').hidden=true;refreshGhost();
    document.querySelector('body > header').inert=false;
    replayControls.hidden=true;
  }
  $('stopReplay').onclick=stopReplay;
  $('replaySeek').oninput=e=>{if(playback){playback.time=Number(e.target.value);playback.seek=true;}cameraReady=false;};
  $('pauseReplay').onclick=()=>{
    if(!playback)return;
    if(playback.time>=playback.clip.duration)playback.time=0;
    playback.paused=!playback.paused;
    $('pauseReplay').textContent=playback.paused?'再生':'一時停止';
  };
  function drawReplay(dt){
    if(playback.loading)return;
    if(!playback.paused)playback.time=Math.min(playback.clip.duration,recording?.started!=null?(performance.now()-recording.started)/1000:playback.time+dt);
    if(playback.time>=playback.clip.duration){playback.paused=true;$('pauseReplay').textContent='再生';}
    $('replaySeek').value=playback.time;
    const pedals=applyReplay(playback.clip,playback.time,drive,track);
    if(track.config.stage)drive.y=drive.contact.y;
    $('pedals').hidden=false;
    $('replayPedalsStatus').hidden=false;
    $('replayPedalsStatus').textContent=pedals.recorded?'GAS '+Math.round(pedals.throttle*100)+'% / BRK '+Math.round(pedals.brake*100)+'%':'このリプレイはペダルログなし';
    showPedals(pedals.throttle,pedals.brake);
    if(referenceGhost)referenceGhost.root.visible=false;
    const flags=pedals.lights??((pedals.brake>.05?lamps.brake:0)|(splitCondition(weather).time==='night'?lamps.head:0));
    roadCar.setLights(flags);drivingView.illuminate(roadCar,flags);
    cameraMode=0;
    drivingPose(playback.paused?0:dt);
    const trackside=$('replayCamera').value==='tv';
    if(trackside){
      // Place a fixed camera inside each sector so the car approaches and passes it.
      const sector=Math.floor(drive.contact.i/56);
      const i=Math.min(track.n-1,sector*56+32);
      camera.position.copy(track.edge(i,track.h+6.5,4.7));
      camera.lookAt(roadCar.root.position);
    }
    renderer.setViewport(0,0,viewport.width,viewport.height);
    renderer.render(world,camera);
    map.draw(drive,[],uiAccent);
    const spatial=trackside?passbyAudio(roadCar.root.position,camera.position,drive.heading,drive.u,drive.v):{};
    spatial.silent=playback.paused;
    spatial.siren=pedals.sirenOn?carSpec.siren:null;
    spatial.sirenOffset=pedals.sirenOffset;
    spatial.seek=playback.seek;
    playback.seek=false;
    spatial.sonic=updateSonicNotice();
    const rev=drive.rpm||carSpec.engine.idle;
    const load=Math.min(.85,Math.abs(drive.u)/65+.18);
    audio.update(carSpec,rev,load,false,{limit:carSpec.engine.redline,active:rev>=carSpec.engine.redline-50},spatial);
    $('cameraName').textContent='REPLAY';
    if(recording?.stop){
      exportButton.textContent='録画 '+Math.floor(100*playback.time/playback.clip.duration)+'%・中止';
      if(playback.time>=playback.clip.duration){recording.stop();recording.stop=null;}
    }
    $('time').textContent=timeText(playback.time);
    $('lap').textContent=String(drive.lap).padStart(2,'0');
    drawGauges(carSpec,Math.hypot(drive.u,drive.v)*3.6,drive.rpm,gearText(),undefined,undefined,uiAccent);
  }
  function updateSonicNotice(inGarage=false){
    const sonic=!inGarage&&Math.hypot(drive.u,drive.v)>=343;
    $('sonicNotice').hidden=!sonic;
    return sonic;
  }
  const gearText=()=>drive.reverse?'R':!drive.gear?'N':carSpec.engineSetup.gearbox==='cvt'?'D':drive.gear;
  let keyboardThrottle=0,keyboardBrake=0,nextHud=0;
  function paintFrame(now){
    requestAnimationFrame(paintFrame);
    const dt=Math.min(.125,(now-last)/1000);last=now;
    const blocked=!home.hidden||roomDialog.open||Boolean(playback)||pit.open||$('keyConfig').open||$('rankingDialog').open;
    const pad=gamepad.poll(inputMode==='gamepad'&&!blocked&&document.hasFocus()&&!document.hidden);
    if(!blocked){
      for(const action of pad.actions){
        if(action==='garage')setGarage($('garage').hidden);
        else if($('garage').hidden)driveAction(action);
      }
    }
    const isGarage=!$('garage').hidden;
    if(blocked||isGarage){cockpitOverlay.hidden=true;$('lightStatus').hidden=true;}
    if(blocked||isGarage||document.hidden)rearPointer=null;
    const rearHeld=!blocked&&!isGarage&&!document.hidden&&
      (rearPointer!==null||pad.rearHeld===true||(inputMode==='keyboard'&&pressed('rear')));
    if(rearHeld!==lookingBack)rearView(rearHeld);
    const digital=action=>inputMode==='keyboard'?pressed(action):inputMode==='mobile'&&touch.pressed(action);
    if(inputMode==='keyboard'&&!blocked&&!isGarage&&document.hasFocus()&&!document.hidden){
      keyboardThrottle=rampPedal(keyboardThrottle,pressed('throttle'),dt,.48,.23);
      keyboardBrake=rampPedal(keyboardBrake,pressed('brake'),dt,.30,.14);
    }else{
      keyboardThrottle=0;keyboardBrake=0;
    }
    const throttle=inputMode==='gamepad'?pad.input.throttle:inputMode==='keyboard'?keyboardThrottle:Number(digital('throttle'));
    const audition=(now-previewStart)/1000;
    const preview=isGarage&&audition>=0&&audition<2.65;
    const envelope=preview?Math.sin(Math.PI*Math.min(audition,2.3)/2.3)**1.5:0;
    const previewThrottle=audition<1.16?envelope:0;
    const audioRpm=preview?carSpec.engine.idle+(carSpec.engine.redline-carSpec.engine.idle)*.84*envelope
      :drive.rpm||carSpec.engine.idle;
    if(!playback||playback.loading)audio.update(carSpec,audioRpm,preview?previewThrottle:blocked||isGarage?0:throttle,isGarage&&!preview,
      {limit:carSpec.engine.redline,active:drive.revCut&&!isGarage},{noPops:blocked,sonic:updateSonicNotice(isGarage),siren:!blocked&&!isGarage&&tune.sirenOn?carSpec.siren:null});
    if(!home.hidden||roomDialog.open||pit.open||$('keyConfig').open||$('rankingDialog').open){accumulator=0;return;}
    if(weather!==frameMode){
      frameMode=weather;
      effects.puffMesh.material.uniforms.color.value.set(wet>=.4?0xb8d2e4:0xd4d9d7);
    }
    weatherBlend+=((wet>=.4?wet:0)-weatherBlend)*(1-Math.exp(-dt*4));
    materials.wetness.value=weatherBlend;
    materials.road.metalness=T.MathUtils.lerp(.06,.44,weatherBlend);
    materials.road.color.setRGB(1-weatherBlend*.44,1-weatherBlend*.41,1-weatherBlend*.37).multiplyScalar(.30);
    materials.road.envMapIntensity=T.MathUtils.lerp(.48,2.35,weatherBlend);
    if(playback){drawReplay(dt);return;}
    showTouch();
    if(isGarage){
      const box=document.querySelector('.preview');
      const {left,top,width:w,height:h}=box.getBoundingClientRect();
      const stage=$('stage').getBoundingClientRect();
      const x=left-stage.left,y=viewport.height-(top-stage.top)-h;
      garageCam.aspect=w/h;
      garageCam.updateProjectionMatrix();
      const {azimuth,elevation,distance}=compass,r=Math.cos(elevation)*distance;
      garageCam.position.set(Math.sin(azimuth)*r,.68+Math.sin(elevation)*distance,Math.cos(azimuth)*r);
      garageCam.lookAt(0,.67,0);
      renderer.setScissorTest(false);
      renderer.setViewport(0,0,viewport.width,viewport.height);
      renderer.setClearColor(0x111920);renderer.clear();
      renderer.setViewport(x,y,w,h);
      renderer.setScissor(x,y,w,h);
      renderer.setScissorTest(true);
      displayCar.setLights(lamps.brake);
      displayCar.puff(preview?(performance.now()-fireAt)/(55+105*fireStrength):1,fireStrength);
      renderer.render(garageScene,garageCam);
      renderer.setScissorTest(false);
    }else{
      measureFrames(dt);
      const digitalSteer=Number(digital('left'))-Number(digital('right'));
      const input=inputMode==='gamepad'?pad.input:{
        throttle,brake:inputMode==='keyboard'?keyboardBrake:Number(digital('brake')),steer:digitalSteer||(inputMode==='mobile'?touch.steer():0),
        handbrake:digital('handbrake')
      };

      const longitudinal=drive.acceleration/9.81,lateral=drive.lateralG;
      if(now>=nextHud){
        showPedals(input.throttle,input.brake);
        const signed=value=>(value>=0?'+':'')+value.toFixed(2);
        $('steerReadout').textContent='舵角 '+T.MathUtils.radToDeg(drive.steer).toFixed(1)+'°';
        $('gLoads').textContent='縦 '+signed(longitudinal)+' / 横 '+signed(lateral)+' G';
      }
      const qualifying=eligible(race.rule,carSpec,tune);
      const fingerprint=JSON.stringify([tune.index,tune.engine,tune.weight,tune.tires,tune.ride,tune.camber,tune.wing,
        tune.assist,tune.abs,tune.tcs,tune.performance??{}]);
      if(recordFingerprint!==fingerprint){replays.reset();recordFingerprint=fingerprint;}
      if(lapContext&&lapContext.fingerprint!==fingerprint)drive.lapInvalid=true;
      const room=online.settings;
      const inRace=online.phase==='race'||online.phase==='done';
      const rules=inRace?room.rules:null;
      const speedCap=rules?.enabled?rules.maxSpeed:0;
      const regulatedCar=speedCap?{...carSpec,speedLimiter:true,top:carSpec.speedLimiter?Math.min(speedCap,carSpec.top):speedCap}:carSpec;
      const formationCar=inRace&&room.startMode==='rolling'?{...regulatedCar,formationSpeed:80/3.6}:null;
      $('rollingStatus').hidden=!formationCar||drive.timing;
      let progress=completedLaps;
      if(inRace&&completedLaps<room.laps){
        const start=track.config.stage?track.config.start:0;
        const count=track.config.stage?track.config.finish-start:track.n;
        const {i,t}=drive.contact;
        const sections=drive.timing?drive.progress+t:i+t-start-(track.config.stage||i<track.n/2?0:track.n);
        progress+=Math.max(-1,Math.min(1,sections/count));
      }
      const flags=(headlights?lamps.head:0)|((pressed('passing')||pointerPassing)?lamps.passing:0)|
        (input.brake>.05?lamps.brake:0)|(floodFog?lamps.fog:0);
      const countdown=online.tick(now,drive,progress,flags);
      accumulator=countdown?0:accumulator+dt;
      if(countdown)rememberPose();
      while(accumulator>=1/120){
        if(accumulator<2/120)rememberPose();
        const started=drive.timing;
        const finished=drive.step(1/120,input,formationCar&&!started?formationCar:regulatedCar,tune,wet);
        if(inRace&&finished&&track.config.stage&&rules.enabled&&rules.trackLimits&&!finished.valid){
          online.record(true);accumulator=1/120;
        }
        if(inRace&&finished&&(!rules.enabled||!rules.trackLimits||finished.valid)){
          completedLaps++;
          if(completedLaps>=room.laps){online.record();drive.u=0;drive.v=0;accumulator=1/120;}
        }
        if(Math.abs(drive.u)>.05||Math.abs(drive.v)>.05||drive.timing)
          replays.capture(1/120,drive,input,()=>({
            route:routeIndex,weather,tune:structuredClone(tune),layoutVersion:track.config.layoutVersion??1}),carSpec.siren?Boolean(tune.sirenOn):undefined,flags);
        if(!online.active&&drive.timing){
          if(!started)lapReplay.reset();
          lapReplay.capture(1/120,drive,input);
        }
        if(!online.active&&finished){
          const valid=finished.valid&&qualifying&&Boolean(lapContext?.qualifying);
          soloResult={seconds:finished.seconds,valid,showUntil:now+5000};
          if(valid){
            soloResult.note=ranking.record({course:track.config.recordKey??track.config.name,weather,rule:race.rule,player:race.player,pp:performancePoints(ppProfile(carSpec,tune))},finished.seconds,carSpec.name);
            submitOnline(Math.round(finished.seconds*1000));
            if(referenceRun){
              const result=savedGhosts.save(referenceKey,finished.seconds,lapReplay.snapshot(),referenceRun.seconds);
              ghostResult=result==='saved'?'自己ベストを保存しました':result==='storage'?'保存領域に書き込めませんでした':'基準タイムを更新せず';
              if(result==='saved'){referenceRun=null;refreshGhost();}
              else updateGhostStatus();
            }
          }else if(referenceRun){ghostResult='無効ラップ・保存対象外';updateGhostStatus();}
        }
        if(finished&&!online.active){lapReplay.reset();lapReplay.capture(1/120,drive,input);}
        if(finished||!started&&drive.timing)lapContext={fingerprint,qualifying};
        accumulator-=1/120;
      }
      if(referenceGhost){
        const pose=!online.active&&!drive.stageDone?ghostPose(referenceRun,drive.timing?drive.elapsed:0):null;
        referenceGhost.root.visible=Boolean(pose);
        if(pose){
          const root=referenceGhost.root;
          root.position.set(...pose.slice(0,3));
          if(track.config.circle)root.position.y=alignCircleCar(root,pose[3]);
          else root.rotation.y=pose[3];
        }
      }
      const finishedPeers=new Set(online.roster.filter(member=>member.finish!=null).map(member=>member.id));
      for(const [id,remote] of ghosts){
        const {car,pose,seen,dimensions,samples,relayed}=remote;
        const fresh=now-seen<1250;
        car.root.visible=fresh;
        if(fresh)car.setLights(pose[7]??(splitCondition(weather).time==='night'?lamps.head:0));
        if(!fresh)continue;
        const desiredDelay=(relayed?180:95)+Math.min(relayed?100:75,remote.jitter*2);
        // Move the render clock gradually, so an arriving burst cannot rewind a car.
        remote.renderDelay+=T.MathUtils.clamp(desiredDelay-remote.renderDelay,-dt*250,dt*250);
        const [drawX,drawY,drawZ,drawHeading]=sampleRemotePose(samples,now,relayed,remote.renderDelay);
        car.root.position.set(drawX,drawY,drawZ);
        if(track.config.circle)alignCircleCar(car.root,drawHeading);
        else car.root.rotation.y=drawHeading;
        if(countdown||finishedPeers.has(id)||now-seen>(relayed?450:260))continue;
        const local={x:drive.x,y:drive.y,z:drive.z,heading:drive.heading,
          width:roadCar.width,height:roadCar.height,length:roadCar.length};
        const contact=contactBetween(local,{...dimensions,x:drawX,y:drawY,z:drawZ,heading:drawHeading});
        if(!contact)continue;
        drive.x-=contact.x*contact.depth*.61;
        drive.z-=contact.z*contact.depth*.61;
        const sin=Math.sin(drive.heading),cos=Math.cos(drive.heading);
        const closing=(drive.u*sin+drive.v*cos-pose[5]*Math.sin(drawHeading))*contact.x+
          (drive.u*cos-drive.v*sin-pose[5]*Math.cos(drawHeading))*contact.z;
        const push=Math.max(0,closing)*.58;
        drive.u-=push*(sin*contact.x+cos*contact.z);
        drive.v-=push*(cos*contact.x-sin*contact.z);
        drive.contact=track.project(drive.x,drive.z,drive.contact.i);
      }
      drivingPose(dt);
      const watching=inRace&&online.finished&&online.phase!=='done';
      const unfinished=new Set(online.roster.filter(p=>p.finish==null&&!p.dnf).map(p=>p.id));
      const watchingCar=watching&&[...ghosts].find(([id,g])=>unfinished.has(id)&&g.car.root.visible)?.[1];
      $('spectatorStatus').hidden=!watching;
      if(watchingCar){
        const root=watchingCar.car.root,heading=root.rotation.y;
        camera.position.copy(root.position).add(eye.set(-Math.sin(heading)*9,4,-Math.cos(heading)*9));
        camera.lookAt(target.copy(root.position).add(eye.set(0,1,0)));
      }
      camera.updateMatrixWorld();
      showNameplate(selfLabel,roadCar.root.position,roadCar.height,
        Boolean(inRace&&selfId&&localName&&!watching&&cameraMode<2&&!lookingBack));
      for(const {car,label,dimensions} of ghosts.values()){
        showNameplate(label,car.root.position,dimensions.height,Boolean(inRace&&car.root.visible));
      }
      effects.step(dt,drive,roadCar,wet>=.4);
      effects.frame(camera,dt,wet>=.4,renderer.getPixelRatio());
      const inside=cameraMode===3&&!lookingBack&&!watchingCar;
      cockpitOverlay.hidden=!inside;
      const lightStatus=$('lightStatus');
      const lightText=[flags&lamps.head?'ライト':null,flags&lamps.passing?'パッシング':null,flags&lamps.fog?'爆光フォグ':null].filter(Boolean).join(' · ');
      if(lightStatus.textContent!==lightText)lightStatus.textContent=lightText;
      lightStatus.hidden=!lightText;
      roadCar.setLights(flags);drivingView.illuminate(roadCar,flags);
      renderer.setViewport(0,0,viewport.width,viewport.height);
      const visible=roadCar.root.visible;
      if(inside)roadCar.root.visible=false;
      try{
        renderer.render(world,camera);
        if(inside){
          const frame=$('mirrorFrame'),width=frame.clientWidth,height=frame.clientHeight;
          drivingView.mirror(renderer,roadCar,{x:(viewport.width-width)/2,y:viewport.height-frame.offsetTop-frame.clientTop-height,width,height},now);
        }
      }finally{roadCar.root.visible=visible;}
      drawGauges(carSpec,Math.hypot(drive.u,drive.v)*3.6,drive.rpm,gearText(),longitudinal,lateral,uiAccent);
      if(now>=nextHud){
        nextHud=now+1000/30;
        const markers=[];
        if(referenceGhost?.root.visible)markers.push({position:referenceGhost.root.position,color:'#5bd7ff'});
        for(const {car} of ghosts.values())if(car.root.visible)markers.push({position:car.root.position,color:'#ff9960'});
        map.draw(drive,markers,uiAccent);
        $('km').textContent=String(Math.round(Math.hypot(drive.u,drive.v)*3.6)).padStart(3,'0');
        $('lap').textContent=String(drive.lap).padStart(2,'0');
        $('time').textContent=timeText(drive.elapsed);
        $('best').textContent=Number.isFinite(drive.best)?timeText(drive.best):'–';
        $('surface').textContent=(drive.off?'OFF TRACK · ':'')+surfaceLabel();
        $('powerHud').textContent=(gearText())+'速  /  '+(Math.round(drive.rpm/50)*50)+' RPM';
        $('lampMode').textContent=carSpec.engineSetup.gearbox==='cvt'?'CVT':carSpec.transmission;
        $('lampAbs').classList.toggle('active',drive.abs);
        $('lampTcs').classList.toggle('active',drive.tcs&&tune.tcs);
        $('lampEsc').classList.toggle('active',drive.esc);
        $('lampLaunch').classList.toggle('active',drive.launch);
        $('lampLimit').classList.toggle('active',drive.speedLimitActive);
        $('lampRev').classList.toggle('active',drive.revCut);
        raceStatus();
        $('tireTemps').textContent='タイヤ温度  前 '+Math.round(drive.frontTemp??29)+'°C / 後 '+Math.round(drive.rearTemp??29)+'°C';
        $('slip').textContent=soloResult&&now<soloResult.showUntil?(track.config.stage?'FINISH ':'前周 ')+timeText(soloResult.seconds)+(soloResult.valid?' · '+soloResult.note:' · 記録無効'):drive.stageDone?(online.active?'FINISH':'FINISH · '+controls.primary('restart')+' で再走'):drive.endOfStraight?'終点 · Rキーでリスタート':Math.abs(drive.slip)>9&&Math.abs(drive.u)>5?'DRIFT '+Math.round(Math.abs(drive.slip))+'°':'';
      }
    }
  }
  syncControls();
  changeCourse(0);
  changeWeather('sun');
  await activateVehicle();
  $('error').hidden=true;
  let last=performance.now();
  const themeControl=$('homeTheme');
  function setHomeTheme(theme){
    const selected=theme==='green'?'green':'blue';
    themeControl.value=selected;
    document.documentElement.dataset.theme=selected;
    uiAccent=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    drawCoursePreview(0,$('homeMap'));
    for(const canvas of document.querySelectorAll('canvas[data-rendered-course]:not(#homeMap)')){
      drawCoursePreview(Number(canvas.dataset.renderedCourse),canvas);
    }
    refreshTuning(carSpec,tune);
  }
  let theme='blue';
  try{theme=localStorage.getItem('wc-home-theme')??'blue';}catch{}
  setHomeTheme(theme);
  themeControl.onchange=()=>{
    setHomeTheme(themeControl.value);
    try{localStorage.setItem('wc-home-theme',themeControl.value);}catch{}
  };
  requestAnimationFrame(paintFrame);
}

function setupMap(){
  const canvas=$('map'),ctx=canvas.getContext('2d'),w=canvas.width/2,h=canvas.height/2;
  ctx.setTransform(2,0,0,2,0,0);
  const layer=document.createElement('canvas');
  layer.width=canvas.width;layer.height=canvas.height;
  const ink=layer.getContext('2d');
  ink.setTransform(2,0,0,2,0,0);
  let scale,offsetX,offsetZ,path;
  return {
    build(track){
      const {min,max}=track.bounds,dx=max.x-min.x,dz=max.z-min.z;
      scale=Math.min((w-28)/dx,(h-24)/dz);
      offsetX=(w-dx*scale)/2-min.x*scale;
      offsetZ=(h-dz*scale)/2-min.z*scale;
      path=new Path2D();
      track.points.forEach((p,i)=>{
        const x=p.x*scale+offsetX,y=p.z*scale+offsetZ;
        if(i)path.lineTo(x,y);else path.moveTo(x,y);
      });
      if(!track.config.straight&&!track.config.stage)path.closePath();
      ink.clearRect(0,0,w,h);
      ink.lineJoin='round';ink.strokeStyle='#7f98a8';ink.lineWidth=2.7;ink.stroke(path);
      if(track.config.stage)for(const i of [track.config.start,track.config.finish]){
        const p=track.points[i];
        ink.fillStyle=i===track.config.finish?'#ff6354':'#fff';
        ink.fillRect(p.x*scale+offsetX-3,p.z*scale+offsetZ-3,6,6);
      }
    },
    draw(state,markers,accent){
      ctx.clearRect(0,0,w,h);
      ctx.drawImage(layer,0,0,w,h);
      for(const {position,color} of markers){
        ctx.beginPath();ctx.arc(position.x*scale+offsetX,position.z*scale+offsetZ,3.5,0,Math.PI*2);
        ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#131c21';ctx.lineWidth=1.1;ctx.stroke();
      }
      ctx.beginPath();ctx.arc(state.x*scale+offsetX,state.z*scale+offsetZ,4.6,0,Math.PI*2);
      ctx.fillStyle=accent;ctx.fill();ctx.strokeStyle='#131c21';ctx.lineWidth=1.1;ctx.stroke();
    }
  };
}
function prepareGarage(scene,renderer){
  scene.background=new T.Color(0x151e26);
  scene.fog=new T.Fog(0x151e26,9,26);
  const env=new RoomEnvironment(),pmrem=new T.PMREMGenerator(renderer);
  scene.environment=pmrem.fromScene(env,.045).texture;
  scene.environmentIntensity=1.25;
  env.dispose();pmrem.dispose();
  scene.add(new T.HemisphereLight(0xc7e7ff,0x717b9a,2.15));
  const key=new T.DirectionalLight(0xf3f7ff,3.3);
  key.position.set(-4,8,4);
  key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-6,right:6,top:6,bottom:-6});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias=.03;
  scene.add(key);
  const floor=new T.Mesh(new T.PlaneGeometry(100,100),new T.MeshStandardMaterial({
    color:0x333e47,roughness:.53,metalness:.25
  }));
  floor.rotation.x=-Math.PI/2;floor.position.y=-.068;floor.receiveShadow=true;scene.add(floor);
  const grid=new T.GridHelper(42,42,0x596775,0x596775);
  grid.position.y=-.066;
  grid.material.transparent=true;grid.material.opacity=.20;
  scene.add(grid);
  const base=new T.Mesh(new T.CylinderGeometry(4.05,4.1,.084,96),new T.MeshStandardMaterial({
    color:0x3c4853,roughness:.59,metalness:.24
  }));
  base.position.y=-.042;base.receiveShadow=true;scene.add(base);
  const ring=new T.Mesh(new T.RingGeometry(3.97,4,96),new T.MeshBasicMaterial({color:0xa7bf72}));
  ring.rotation.x=-Math.PI/2;ring.position.y=.004;scene.add(ring);
}
function defaults(index){
  const car=cars[index];
  return {index,brakeShape:'auto',brakeX:0,brakeY:0,brakeZ:0,brakeSize:100,fogColor:'#e6f7ff',exhaustCount:'auto',exhaustLayout:'auto',flameColor:'#ff922f',paint:car.color??'#283d60',wheels:'gold',engine:0,weight:0,tires:'sport',wing:car.wing??true,ride:0,camber:0,yaw:car.yaw??0,assist:'normal',abs:true,tcs:true,wheelMode:car.wheelMode??'auto',wheelOffsets:{},widthMode:car.lockedAppearance?'original':'match',modelWidth:100};
}
function readSaved(){
  try{
    const data=JSON.parse(localStorage.getItem(storageKey));
    if(data&&typeof data.perCar==='object'&&data.perCar)return data;
  }catch{}
  try{
    const legacy=JSON.parse(localStorage.getItem('wc-garage-v2'));
    if(legacy&&cars[legacy.index])return {selected:legacy.index,perCar:{[legacy.index]:legacy}};
  }catch{}
  return {selected:0,perCar:{}};
}
function readTune(){
  const data=readSaved(),index=vehicleUnlocked(cars[data.selected])?Number(data.selected):0;
  return {...defaults(index),...data.perCar[index],index};
}
function writeTune(tune){
  const data=readSaved();
  data.selected=tune.index;
  data.perCar[tune.index]=tune;
  try{localStorage.setItem(storageKey,JSON.stringify(data));}catch{}
}
function timeText(seconds){
  const ms=Math.max(0,Math.floor(seconds*1000));
  return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
}
