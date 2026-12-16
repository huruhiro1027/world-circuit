const keyPattern=/^[a-f0-9]{64}$/;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const headers={'Cache-Control':'no-store'};
const json=(body,status=200)=>Response.json(body,{status,headers});

export async function rankingPlayer(request){
  const key=request.headers.get('Cookie')?.match(/(?:^|;\s*)wc_rank=([a-f0-9]{64})(?:;|$)/)?.[1];
  return key?hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))):null;
}

export async function rankingSession(request,input){
  if(request.method==='GET')return json({player:await rankingPlayer(request)});
  if(!['create','login','logout'].includes(input.action))return json({error:'操作を選択してください。'},400);
  const create=input.action==='create',logout=input.action==='logout';
  const key=logout?'':create?hex(crypto.getRandomValues(new Uint8Array(32))):input.key;
  if(!logout&&(typeof key!=='string'||!keyPattern.test(key)))return json({error:'ログインキーを確認してください。'},400);
  return Response.json(create?{key}:{ok:true},{headers:{...headers,
    'Set-Cookie':'wc_rank='+key+'; Path=/api; Secure; HttpOnly; SameSite=Strict; Max-Age='+(logout?0:2592000)}});
}

const select='SELECT player,name,car,ms,pp FROM best_laps WHERE course=? AND weather=? AND rule=?';
export async function rankRequest(env,scope,record,player){
  const {course,weather,rule}=scope;
  const room=env.MATCHMAKER.get(env.MATCHMAKER.idFromName('ranking:'+course+'/'+weather+'/'+rule));
  const durable=()=>room.fetch('https://match.internal/ranking',{method:'POST',body:JSON.stringify({record,player})});
  if(record){
    // Use D1 where provisioned. Durable storage covers missing bindings and failed migrations.
    try{
      await env.RANKINGS.prepare(`INSERT INTO best_laps(course,weather,rule,player,name,car,ms,updated_at,pp)
        VALUES(?,?,?,?,?,?,?,unixepoch(),?)
        ON CONFLICT(course,weather,rule,player) DO UPDATE SET name=excluded.name,car=excluded.car,
        ms=excluded.ms,pp=excluded.pp,updated_at=excluded.updated_at WHERE excluded.ms<best_laps.ms`)
        .bind(course,weather,rule,record.player,record.name,record.car,record.ms,record.pp).run();
      return json({saved:true});
    }catch{return durable();}
  }
  const archived=(async()=>{
    const results=await env.RANKINGS.prepare(select+' ORDER BY ms, updated_at, player LIMIT 30').bind(course,weather,rule).all();
    const mine=player?await env.RANKINGS.prepare(select+' AND player=?').bind(course,weather,rule,player).first():null;
    return {...results,mine};
  })();
  const sources=await Promise.allSettled([archived,durable().then(r=>{if(!r.ok)throw Error('ranking storage');return r.json();})]);
  if(sources.every(s=>s.status==='rejected'))return json({error:'ランキングを一時的に利用できません。'},503);
  const combined=new Map();
  let mine=null;
  for(const source of sources){
    if(source.status!=='fulfilled')continue;
    for(const row of source.value.results){
      if(!combined.has(row.player)||combined.get(row.player).ms>row.ms)combined.set(row.player,row);
    }
    const own=source.value.mine;
    if(own&&(!mine||own.ms<mine.ms))mine=own;
  }
  const publicRow=({name,car,ms,pp})=>({name,car,ms,pp});
  return json({results:[...combined.values()].sort((a,b)=>a.ms-b.ms).slice(0,30).map(publicRow),mine:mine&&publicRow(mine)});
}

export async function rankStorage(sql,request){
  const {record,player}=await request.json();
  sql.exec('CREATE TABLE IF NOT EXISTS laps (player TEXT PRIMARY KEY, name TEXT, car TEXT, ms INTEGER, pp INTEGER)');
  sql.exec('CREATE INDEX IF NOT EXISTS laps_ms ON laps(ms,player)');
  if(record){
    sql.exec(`INSERT INTO laps VALUES (?,?,?,?,?)
      ON CONFLICT(player) DO UPDATE SET name=excluded.name,car=excluded.car,ms=excluded.ms,pp=excluded.pp WHERE excluded.ms<laps.ms`,
      record.player,record.name,record.car,record.ms,record.pp);
    return json({saved:true});
  }
  return json({results:sql.exec('SELECT * FROM laps ORDER BY ms,player LIMIT 30').toArray(),
    mine:player?sql.exec('SELECT * FROM laps WHERE player=?',player).toArray()[0]??null:null});
}
