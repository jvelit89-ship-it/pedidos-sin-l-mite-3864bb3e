// Server-only GPSWOX proxy. Do not forward raw device metadata or credentials.
const AUTH_URL = "https://pedidos-api.169-58-90-214.sslip.io";
const AUTH_KEY = "sb_publishable_06YNTIZ_WFZlbNrvphgoHQ_g3Ijy55l";
const OWNER_EMAIL = 'jvelit89@gmail.com';
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const today = () => new Date(Date.now()-5*3600000).toISOString().slice(0,10);
const numeric = (v) => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const text = (v) => typeof v === 'string' ? v.slice(0,120) : null;
function coordinate(p) {
  if (!p || p.valid === 0 || p.valid === false || p.valid === '0') return null;
  const lat = numeric(p.lat ?? p.latitude), lng = numeric(p.lng ?? p.longitude);
  if (lat === null || lng === null || Math.abs(lat)>90 || Math.abs(lng)>180 || (!lat&&!lng)) return null;
  return {lat,lng,time:text(p.raw_time),speed:numeric(p.speed)};
}
export async function auth(req) {
  const token = req.headers.authorization;
  if (typeof token !== 'string' || !/^Bearer [^ ]+$/.test(token)) return 401;
  const headers = { Authorization:token, apikey:AUTH_KEY };
  const u = await fetch(AUTH_URL+'/auth/v1/user',{headers,signal:AbortSignal.timeout(8000),redirect:'error'});
  if (!u.ok) return 401;
  const user = await u.json();
  if (!user.id) return 401;
  if (user.email_confirmed_at && user.email?.toLowerCase() === OWNER_EMAIL) return 200;
  const roles = await fetch(AUTH_URL+'/rest/v1/user_roles?'+new URLSearchParams({select:'role',user_id:'eq.'+user.id}),{headers,signal:AbortSignal.timeout(8000),redirect:'error'});
  if (!roles.ok) return 403;
  const list=await roles.json();
  return Array.isArray(list) && list.some(r=>r.role==='superadmin') ? 200:403;
}
export async function gps(path,params) {
  const key=process.env.SEGURIPER_GPS_API_HASH;
  if (!key) throw new Error('not configured');
  const u=new URL('https://plataforma.seguriper.com.pe/api/'+path);
  u.search=new URLSearchParams({lang:'es',user_api_hash:key,...params}).toString();
  const r=await fetch(u,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(22000),redirect:'error'});
  if (!r.ok) throw new Error('upstream error');
  return r.json();
}
export function devices(data) {
  if (!Array.isArray(data) && (!data || typeof data !== 'object' || !['items','devices','groups','data'].some(k=>Array.isArray(data[k])))) throw new Error('invalid device list');
  if (data && !Array.isArray(data) && (data.status===0 || data.status===false || data.error)) throw new Error('invalid device list');
  const found=new Map();
  const walk=(x)=>{
    if (Array.isArray(x)) x.forEach(walk);
    else if(x && typeof x==='object') {
      const id=Number(x.id);
      if(Number.isSafeInteger(id) && id>0 && typeof x.name==='string' && 'online' in x){
        found.set(id,{plate:text(x.name.trim())||('Unidad '+id),id,state:text(x.online),lastReport:text(x.time),speed:numeric(x.speed)});
        return;
      }
      for(const k of ['items','devices','groups','data']) if(x[k]) walk(x[k]);
    }
  };
  walk(data);return [...found.values()].sort((a,b)=>a.plate.localeCompare(b.plate,'es',{numeric:true})||a.id-b.id);
}
function history(d,device,singleDay) {
  if (!d || Number(d.status)!==1 || !Array.isArray(d.items)) throw new Error('invalid upstream response');
  const items=d.items;
  const stops=[],tracks=[],points=[];
  let firstMove=null,lastMove=null;
  for(const item of items){
    const p=Array.isArray(item.items)?item.items.map(coordinate).filter(Boolean):[];
    if(Number(item.status)===1){
      firstMove=firstMove??text(item.raw_time);
      lastMove=text(p.at(-1)?.time)||text(item.raw_time);
      if(singleDay && p.length>1) tracks.push(p);
    }
    if(Number(item.status)===2 && numeric(item.time_seconds)!==null){
      stops.push({start:text(item.raw_time),end:text(item.left),seconds:Number(item.time_seconds),lat:p[0]?.lat??null,lng:p[0]?.lng??null});
    }
    if(singleDay) points.push(...p);
  }
  const dedup=[...new Map(points.map(p=>[p.time+':'+p.lat+':'+p.lng,p])).values()].sort((a,b)=>(a.time||'').localeCompare(b.time||''));
  return {id:device.id,plate:device.plate,available:items.length>0,groups:items.length,distance:items.length?text(d.distance_sum):null,topSpeed:items.length?text(d.top_speed):null,moving:items.length?text(d.move_duration):null,stopped:items.length?text(d.stop_duration):null,engine:items.length?text(d.engine_hours):null,firstMove,lastMove,stops,tracks,points:dedup};
}
export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  if(req.method!=='GET') return res.status(405).json({error:'Método no permitido'});
  try{
    const allowed=await auth(req);
    if(allowed!==200) return res.status(allowed).json({error:'Acceso restringido a Superadmin'});
    const {from,to,plate,mode}=req.query;
    // Always resolve current membership with the same scoped GPSWOX user hash.
    // Never allow arbitrary client-supplied device IDs to reach the upstream history API.
    const fleet=devices(await gps('get_devices',{}));
    if(mode==='status') return res.status(200).json({devices:fleet});
    if(!isDate(from)||!isDate(to)||from>to||to>today()||Date.parse(to)-Date.parse(from)>30*86400000) return res.status(400).json({error:'Selecciona un intervalo válido de hasta 31 días'});
    const requested=req.query.deviceId;
    const selected=plate==='all' && requested===undefined ? fleet : typeof requested==='string' ? fleet.filter(d=>String(d.id)===requested) : typeof plate==='string' ? fleet.filter(d=>d.plate===plate) : [];
    if(!selected.length && !(plate==='all' && requested===undefined && fleet.length===0)) return res.status(403).json({error:'Vehículo no autorizado'});
    const rows=[];
    // Bound simultaneous requests to avoid overloading GPSWOX as the fleet grows.
    for(let i=0;i<selected.length;i+=5){
      const batch=await Promise.all(selected.slice(i,i+5).map(async d=>{
        try{return history(await gps('get_history',{device_id:String(d.id),from_date:from,to_date:to,from_time:'00:00',to_time:'23:59'}),d,from===to);}
        catch{return {id:d.id,plate:d.plate,error:'No se pudo consultar el historial GPS de este vehículo'};}
      }));
      rows.push(...batch);
    }
    return res.status(200).json({from,to,devices:fleet,vehicles:rows});
  }catch{return res.status(502).json({error:'No se pudo establecer conexión segura con el servicio GPS'});}
}
