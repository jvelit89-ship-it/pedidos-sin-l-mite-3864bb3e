import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { auth, gps, devices } from './fleet-history.js';

const DB_URL='https://pedidos-api.169-58-90-214.sslip.io';
const TABLE='fleet_citv_checks';
const WEEK=7*86400000;
const normalize=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const validPlate=p=>/^[A-Z0-9]{6,7}$/.test(p);
const safeEqual=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const providerToken=()=>process.env.APISTED_CITV_TOKEN||process.env.APISTED_SOAT_TOKEN;
const configured=()=>Boolean(providerToken()) && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
const date=s=>{
  const m=typeof s==='string'&&s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if(!m)return null;
  const v=m[3]+'-'+m[2]+'-'+m[1],d=new Date(v+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v?v:null;
};
const clean=(s,max=240)=>typeof s==='string'?s.trim().slice(0,max)||null:null;
export function parseCitv(d,plate,now=new Date().toISOString()){
 if(!d||normalize(d.placa)!==plate||typeof d.encontrado!=='boolean')throw Error('Respuesta CITV inválida');
 const base={plate,center:null,certificate:null,result:null,service_type:null,scope:null,valid_from:null,valid_until:null,source:'mtc_api',checked_at:now,last_attempt_at:now,last_error:null,revisions:[]};
 if(!d.encontrado)return {...base,reported_status:'not_found'};
 if(typeof d.vigente!=='boolean'||!Array.isArray(d.revisiones)||!d.revisiones.length)throw Error('Respuesta sin vigencia o revisiones');
 const rows=d.revisiones.slice(0,3).map(r=>({
   certificate:clean(r.numero),type:clean(r.tipo),result:clean(r.resultado),status:clean(r.estado),
   valid_from:date(r.vigencia_desde),valid_until:date(r.vigencia_hasta),
   scope:clean(r.ambito),service_type:clean(r.tipo_servicio),center:clean(r.centro?.razon_social),address:clean(r.centro?.direccion,500),
   observations:Array.isArray(r.observaciones)?r.observaciones.slice(0,50).map(o=>({code:clean(o.codigo),detail:clean(o.detalle,500)})):[]
 }));
 const day=new Date(Date.parse(now)-5*3600000).toISOString().slice(0,10);
 const approved=r=>r.type==='CERTIFICADO'&&r.result==='APROBADO';
 const active=rows.filter(r=>approved(r)&&r.status==='VIGENTE'&&r.valid_from&&r.valid_until&&r.valid_from<=day&&r.valid_until>=day).sort((a,b)=>b.valid_until.localeCompare(a.valid_until))[0];
 if(d.vigente&&!active)throw Error('Certificado vigente sin datos coherentes');
 if(!d.vigente&&active)throw Error('Estado de vigencia contradictorio');
 const picked=active||rows[0];
 if(picked.valid_from&&picked.valid_until&&picked.valid_from>picked.valid_until)throw Error('Fechas CITV inválidas');
 return {...base,center:picked.center,certificate:picked.certificate,result:picked.result,service_type:picked.service_type,scope:picked.scope,valid_from:picked.valid_from,valid_until:picked.valid_until,reported_status:d.vigente?'active':'inactive',revisions:rows};
}
async function queryProvider(plate){
 const r=await fetch('https://apisted.com/api/mtc/revision-tecnica',{method:'POST',headers:{Authorization:'Bearer '+providerToken(),'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({placa:plate}),redirect:'error',signal:AbortSignal.timeout(75000)});
 if(!r.ok)throw Error('Consulta CITV no disponible (HTTP '+r.status+')');
 return parseCitv(await r.json(),plate);
}
export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  try{
    const cron=req.method==='GET';
    if(cron){
      if(!process.env.CRON_SECRET||!safeEqual(req.headers.authorization,'Bearer '+process.env.CRON_SECRET))return res.status(401).json({error:'Acceso restringido'});
    }else{
      if(req.method!=='POST')return res.status(405).json({error:'Método no permitido'});
      const allowed=await auth(req);if(allowed!==200)return res.status(allowed).json({error:'Acceso restringido'});
      if(req.body?.action==='status')return res.status(200).json({configured:configured(),scheduled:configured()&&Boolean(process.env.CRON_SECRET)});
      if(req.body?.action!=='refresh')return res.status(400).json({error:'Acción inválida'});
    }
    if(!configured())return res.status(503).json({error:'Falta configurar la API CITV o la conexión de servidor a PostgreSQL'});
    const fleet=devices(await gps('get_devices',{}));
    let plates=[...new Set(fleet.map(d=>normalize(d.plate)).filter(validPlate))];
    if(!cron){
      const p=normalize(req.body?.plate);
      if(!validPlate(p)||!plates.includes(p))return res.status(403).json({error:'Placa no autorizada'});
      plates=[p];
    }
    const db=createClient(DB_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    if(!plates.length)return res.status(200).json({checked:0,errors:0});
    const {data,error}=await db.from(TABLE).select('plate,checked_at,last_attempt_at').in('plate',plates);
    if(error)throw Error('No se pudo leer registro CITV');
    const byPlate=new Map((data||[]).map(r=>[r.plate,r]));
    const due=plates.filter(p=>!cron||!byPlate.get(p)?.checked_at||Date.now()-Date.parse(byPlate.get(p).checked_at)>=WEEK);
    let checked=0,errors=0;
    for(let i=0;i<due.length;i+=3){
      await Promise.all(due.slice(i,i+3).map(async plate=>{
        let row;
        try{row=await queryProvider(plate);}
        catch(e){
          errors++;
          const attempt={plate,last_attempt_at:new Date().toISOString(),last_error:String(e.message||'Error de consulta').slice(0,180)};
          // Preserve the last successful result rather than marking a network error as expired.
          const write=byPlate.has(plate)?await db.from(TABLE).update(attempt).eq('plate',plate):await db.from(TABLE).insert(attempt);
          if(write.error)throw Error('No se pudo guardar el error de consulta');
          return;
        }
        const {error}=await db.from(TABLE).upsert(row,{onConflict:'plate'});
        if(error)throw Error('No se pudo guardar la verificación');
        checked++;
      }));
    }
    return res.status(errors?502:200).json({checked,errors,error:errors?'Una o más consultas CITV no respondieron; se conservó la última verificación.':undefined});
  }catch{return res.status(502).json({error:'No se pudo completar la consulta CITV'});}
}
