import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { auth, gps, devices } from './fleet-history.js';

const DB_URL='https://pedidos-api.169-58-90-214.sslip.io';
const TABLE='fleet_soat_checks';
const WEEK=7*86400000;
const normalize=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const validPlate=p=>/^[A-Z0-9]{6,7}$/.test(p);
const safeEqual=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const configured=()=>Boolean(process.env.APISTED_SOAT_TOKEN) && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
const date=s=>{
  const m=typeof s==='string'&&s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if(!m)return null;
  const v=m[3]+'-'+m[2]+'-'+m[1],d=new Date(v+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v?v:null;
};
async function queryProvider(plate){
  const r=await fetch('https://apisted.com/api/apeseg/soat',{method:'POST',headers:{Authorization:'Bearer '+process.env.APISTED_SOAT_TOKEN,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({placa:plate}),redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error('Consulta SOAT no disponible (HTTP '+r.status+')');
  const d=await r.json();
  if(normalize(d.placa)!==plate||typeof d.encontrado!=='boolean')throw Error('Respuesta de SOAT inválida');
  const now=new Date().toISOString();
  if(!d.encontrado)return {plate,insurer:null,valid_from:null,valid_until:null,reported_status:'not_found',source:'apeseg_api',checked_at:now,last_attempt_at:now,last_error:null};
  if(typeof d.vigente!=='boolean')throw Error('Respuesta sin estado de vigencia');
  const policy=d.vigente?d.soat_vigente:(Array.isArray(d.certificados)?d.certificados.filter(p=>p.estado==='VENCIDO'&&date(p.vigencia_hasta)).sort((a,b)=>date(b.vigencia_hasta).localeCompare(date(a.vigencia_hasta)))[0]:null);
  const start=date(policy?.vigencia_desde),end=date(policy?.vigencia_hasta);
  if(d.vigente&&(!end||!start||start>end))throw Error('Certificado activo sin fechas válidas');
  return {plate,insurer:typeof policy?.aseguradora==='string'?policy.aseguradora.slice(0,160):null,valid_from:start,valid_until:end,reported_status:d.vigente?'active':'inactive',source:'apeseg_api',checked_at:now,last_attempt_at:now,last_error:null};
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
    if(!configured())return res.status(503).json({error:'Falta configurar la API SOAT o la conexión de servidor a PostgreSQL'});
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
    if(error)throw Error('No se pudo leer registro SOAT');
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
    return res.status(errors?502:200).json({checked,errors,error:errors?'Una o más consultas SOAT no respondieron; se conservó la última verificación.':undefined});
  }catch{return res.status(502).json({error:'No se pudo completar la consulta SOAT'});}
}
