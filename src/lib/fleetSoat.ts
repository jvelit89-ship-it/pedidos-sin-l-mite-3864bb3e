export type SoatRecord={
 plate:string; insurer:string|null; valid_from:string|null; valid_until:string|null;
 reported_status:'active'|'inactive'|'not_found'|null;source:'apeseg_manual'|'apeseg_api'|null;
 checked_at:string|null;last_attempt_at:string|null;last_error:string|null;
};
export const soatPlate=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]/g,'');
export const limaDay=()=>new Date(Date.now()-5*3600000).toISOString().slice(0,10);
export function soatState(r:SoatRecord|undefined,day=limaDay()){
 const stale=!r?.checked_at||new Date(Date.parse(r.checked_at)-5*3600000).toISOString().slice(0,7)!==limaDay().slice(0,7);
 const days=r?.valid_until?Math.round((Date.parse(r.valid_until)-Date.parse(day))/86400000):null;
 if(!r?.reported_status)return {label:'Sin verificar',tone:'muted',days,stale};
 if(r.reported_status==='not_found')return {label:'Sin certificado registrado',tone:'red',days,stale};
 if(r.reported_status==='inactive'||(days!==null&&days<0))return {label:'Sin SOAT vigente',tone:'red',days,stale};
 if(r.valid_from&&r.valid_from>day)return {label:'Aún no vigente',tone:'red',days,stale};
 if(days!==null&&days<=7)return {label:days===0?'Vence hoy':'Renovar SOAT',tone:'amber',days,stale};
 return {label:stale?'Última consulta: vigente':'Vigente',tone:stale?'muted':'green',days,stale};
}
