import {performancePoints,ppProfile,ppRules} from './pp.js';
export const regulations={
  open:{name:'PP無制限',rule:'PP上限なし'},
  ...Object.fromEntries(Object.entries(ppRules).map(([id,pp])=>[id,{name:pp+' PP以下',rule:'車両の上限 '+pp+' PP'}]))
};
export function eligible(rule,car,tune){
  return !(rule in ppRules)||performancePoints(ppProfile(car,tune))<=ppRules[rule];
}
export function loadRanking(storage){
  const key='wc-ranking-v1';
  const initial={players:[{id:'local',name:'プレイヤー1'}],records:[],player:'local',rule:'open'};
  let data=initial;
  try{
    const saved=JSON.parse(storage.getItem(key));
    if(saved?.players?.length&&Array.isArray(saved.records))data={...initial,...saved};
  }catch{}
  if(!Object.hasOwn(regulations,data.rule))data.rule='open';
  const save=()=>{try{storage.setItem(key,JSON.stringify(data));return true;}catch{return false;}};
  return {
    data,save,
    addPlayer(name){
      const existing=data.players.find(p=>p.name===name);
      const id=existing?.id??crypto.randomUUID();
      if(!existing)data.players.push({id,name});
      data.player=id;save();
    },
    matching(course,weather,rule){
      return data.records.filter(r=>r.course===course&&r.weather===weather&&r.rule===rule).sort((a,b)=>a.ms-b.ms);
    },
    record(context,seconds,car){
      const ms=Math.round(seconds*1000);
      if(!Number.isFinite(ms)||ms<=0)return;
      const match=r=>['course','weather','rule','player'].every(k=>r[k]===context[k]);
      const index=data.records.findIndex(match);
      if(index>=0&&data.records[index].ms<=ms)return '自己ベスト未更新';
      const entry={...context,ms,car};
      if(index<0)data.records.push(entry);else data.records[index]=entry;
      return save()?'自己ベスト更新':'端末保存失敗';
    }
  };
}
export function formatLap(ms){
  return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
}

// Persist only the fastest outstanding lap per leaderboard and player.
// The server upsert is idempotent if a response is lost after a write.
export function lapOutbox(storage,send,notify){
  const prefix='wc-unsent-v1:';
  const queue=new Map();
  try{
    for(let i=0;i<storage.length;i++){
      const k=storage.key(i);
      if(k?.startsWith(prefix)){
        const value=JSON.parse(storage.getItem(k));
        if(value?.ms>0)queue.set(k,value);
      }
    }
  }catch{}
  let busy=false;
  async function flush(){
    if(busy)return;
    busy=true;
    try{
      for(const [k,value] of Array.from(queue)){
        try{await send(value);}catch{continue;}
        if(queue.get(k)!==value)continue;
        queue.delete(k);
        try{
          const saved=JSON.parse(storage.getItem(k));
          if(saved?.ms>=value.ms)storage.removeItem(k);
        }catch{}
      }
    }finally{busy=false;notify(queue.size);}
  }
  function add(value){
    const k=prefix+[value.course,value.weather,value.rule,value.player].join('/');
    if(!(queue.get(k)?.ms<=value.ms)){
      queue.set(k,value);
      try{storage.setItem(k,JSON.stringify(value));}catch{}
    }
    notify(queue.size);
    void flush();
  }
  return {add,flush};
}
