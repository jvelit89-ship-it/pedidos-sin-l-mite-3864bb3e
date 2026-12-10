#!/usr/bin/env python3
"""Monthly authorized fleet checks. No credentials in source or logs."""
import base64, datetime as dt, json, pathlib, re, subprocess, urllib.request, urllib.error
from zoneinfo import ZoneInfo
TOKEN=pathlib.Path('/etc/innsanma-fleet/apisted-token').read_text().strip()
NOW=dt.datetime.now(ZoneInfo('America/Lima'))
MONTH=NOW.date().replace(day=1).isoformat()
def q(v):
    if v is None:return 'NULL'
    if isinstance(v,(dict,list)):return q(json.dumps(v,ensure_ascii=False))+'::jsonb'
    if isinstance(v,bool):return str(v).lower()
    return "'"+str(v).replace("'","''")+"'"
def db(sql):
    p=subprocess.run(['docker','exec','-i','supabase-db','psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atq'],input=sql,text=True,capture_output=True)
    if p.returncode:raise RuntimeError('Error PostgreSQL')
    return p.stdout.strip()
def rows(sql):return json.loads(db("SELECT coalesce(jsonb_agg(x),'[]'::jsonb) FROM ("+sql+") x;"))
def date(s):
    if not s:return None
    try:return dt.datetime.strptime(s,'%d/%m/%Y').date().isoformat()
    except (TypeError,ValueError):raise ValueError('Fecha inválida')
def plate(s):return re.sub('[^A-Z0-9]','',str(s or '').upper())
def clean(s):return str(s)[:240] if s else None
def api(path,body):
    req=urllib.request.Request('https://apisted.com/api/'+path,data=json.dumps(body).encode(),headers={'Authorization':'Bearer '+TOKEN,'Content-Type':'application/json','Accept':'application/json'},method='POST')
    # Do not forward a bearer credential to a redirect.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs):return None
    try:
        with urllib.request.build_opener(NoRedirect).open(req,timeout=95) as r:
            data=json.loads(r.read(20_000_000))
    except urllib.error.HTTPError as e:raise RuntimeError('HTTP '+str(e.code))
    except Exception:raise RuntimeError('Servicio externo sin respuesta válida')
    if not isinstance(data,dict) or not isinstance(data.get('encontrado'),bool):raise ValueError('Respuesta incompleta')
    return data
def check_id(d,p):
    if plate(d.get('placa'))!=p:raise ValueError('Placa no coincide')
def run(kind,subject,fn,onerror):
    # Reserve once per calendar month, including failed attempts, to cap credits.
    if db("INSERT INTO fleet_document_runs(kind,subject,month) VALUES("+','.join(map(q,[kind,subject,MONTH]))+") ON CONFLICT DO NOTHING RETURNING 1;")!='1':return
    try:
        fn()
        db("UPDATE fleet_document_runs SET success=true,completed_at=now() WHERE kind="+q(kind)+" AND subject="+q(subject)+" AND month="+q(MONTH)+";")
        print(kind,subject,'OK',flush=True)
    except Exception as e:
        msg=str(e)[:160] if isinstance(e,(RuntimeError,ValueError)) else 'Respuesta inesperada'
        onerror(msg)
        db("UPDATE fleet_document_runs SET success=false,completed_at=now(),error="+q(msg)+" WHERE kind="+q(kind)+" AND subject="+q(subject)+" AND month="+q(MONTH)+";")
        print(kind,subject,'ERROR',msg,flush=True)
def upsert(t,p,fields):
    allfields={'plate':p,**fields}
    db('INSERT INTO '+t+'('+','.join(allfields)+') VALUES('+','.join(q(x) for x in allfields.values())+') ON CONFLICT(plate) DO UPDATE SET '+','.join(k+'=excluded.'+k for k in fields)+';')
def update(t,key,id,fields):
    db('UPDATE '+t+' SET '+','.join(k+'='+q(v) for k,v in fields.items())+' WHERE '+key+'='+q(id)+';')
def stamp():return dt.datetime.now(dt.timezone.utc).isoformat()
def soat(p):
    d=api('apeseg/soat',{'placa':p});check_id(d,p)
    active=d.get('vigente')
    if d['encontrado'] and not isinstance(active,bool):raise ValueError('Vigencia ausente')
    r=d.get('soat_vigente') if active else next((x for x in d.get('certificados',[]) if x.get('estado')=='VENCIDO'),{})
    r=r or {};start,end=date(r.get('vigencia_desde')),date(r.get('vigencia_hasta'))
    if active and (not start or not end or not start<=NOW.date().isoformat()<=end):raise ValueError('Vigencia contradictoria')
    upsert('fleet_soat_checks',p,dict(insurer=clean(r.get('aseguradora')),valid_from=start,valid_until=end,reported_status='active' if active else 'inactive' if d['encontrado'] else 'not_found',source='apeseg_api',checked_at=stamp(),last_attempt_at=stamp(),last_error=None))
def citv(p):
    d=api('mtc/revision-tecnica',{'placa':p});check_id(d,p)
    active=d.get('vigente')
    if d['encontrado'] and (not isinstance(active,bool) or not d.get('revisiones')):raise ValueError('Inspección incompleta')
    rr=[]
    for r in d.get('revisiones',[])[:3]:
        c=r.get('centro') or {}
        rr.append(dict(certificate=clean(r.get('numero')),type=clean(r.get('tipo')),result=clean(r.get('resultado')),status=clean(r.get('estado')),valid_from=date(r.get('vigencia_desde')),valid_until=date(r.get('vigencia_hasta')),scope=clean(r.get('ambito')),service_type=clean(r.get('tipo_servicio')),center=clean(c.get('razon_social')),address=clean(c.get('direccion')),observations=[dict(code=clean(o.get('codigo')),detail=clean(o.get('detalle'))) for o in (r.get('observaciones') or [])[:50]]))
    valid=[r for r in rr if r['type']=='CERTIFICADO' and r['result']=='APROBADO' and r['status']=='VIGENTE' and r['valid_from'] and r['valid_until'] and r['valid_from']<=NOW.date().isoformat()<=r['valid_until']]
    if bool(valid)!=bool(active):raise ValueError('Vigencia contradictoria')
    r=valid[0] if valid else rr[0] if rr else {}
    upsert('fleet_citv_checks',p,{**{k:r.get(k) for k in ('center','certificate','result','service_type','scope','valid_from','valid_until')},'reported_status':'active' if active else 'inactive' if d['encontrado'] else 'not_found','source':'mtc_api','checked_at':stamp(),'last_attempt_at':stamp(),'last_error':None,'revisions':rr})
def blob(s,magic):
    if not isinstance(s,str) or len(s)>12_000_000:raise ValueError('Archivo no disponible')
    try:b=base64.b64decode(s,validate=True)
    except Exception:raise ValueError('Archivo inválido')
    if not b.startswith(magic):raise ValueError('Formato de archivo inválido')
    return s
def vehicle(p):
    d=api('sunarp/consulta-vehicular',{'placa':p});check_id(d,p)
    if not d['encontrado']:raise ValueError('Sin ficha registral')
    v=d.get('vehiculo') or {}
    if plate(v.get('placa_vigente'))!=p:raise ValueError('Placa registral no coincide')
    update('fleet_vehicle_documents','plate',p,dict(vehicle={k:clean(v.get(k)) for k in ('marca','modelo','anio_modelo','color','estado','anotaciones','sede','vin','motor')},ficha_png=blob(d.get('ficha_png'),b'\x89PNG\r\n\x1a\n'),vehicle_checked_at=stamp(),vehicle_error=None))
def tive(p,code):
    d=api('sunarp/certificado/verificar',{'codigo':code})
    if not d['encontrado'] or str(d.get('codigo','')).upper()!=code.upper() or plate((d.get('campos') or {}).get('placa'))!=p:raise ValueError('QR no corresponde a la placa')
    if 'TARJETA DE IDENTIFICACI' not in str(d.get('texto','')).upper():raise ValueError('Documento no identificado como tarjeta vehicular')
    update('fleet_vehicle_documents','plate',p,dict(tive_pdf=blob(d.get('pdf_base64'),b'%PDF-'),tive_checked_at=stamp(),tive_error=None))
def license_(id,dni):
    d=api('mtc/licencia',{'dni':dni})
    if d.get('dni')!=dni:raise ValueError('DNI no coincide')
    if d['encontrado'] and (not isinstance(d.get('licencias'),list) or not isinstance(d.get('inhabilitacion'),bool)):raise ValueError('Licencia incompleta')
    data={'encontrado':d['encontrado'],'inhabilitacion':d.get('inhabilitacion'),'licencias':[{k:r.get(k) for k in ('numero','categoria','estado','fecha_expedicion','fecha_revalidacion','restricciones','electronica')} for r in d.get('licencias',[])]}
    update('fleet_driver_documents','driver_id',id,dict(license=data,checked_at=stamp(),last_error=None))
if __name__=='__main__':
    db("UPDATE fleet_document_worker SET configured=true,last_run=now() WHERE id;")
    for v in rows('select plate,tive_code from fleet_vehicle_documents where active order by plate'):
        p=v['plate']
        for kind,fn,table in [('SOAT',soat,'fleet_soat_checks'),('CITV',citv,'fleet_citv_checks')]:
            run(kind,p,lambda fn=fn:fn(p),lambda msg,t=table:upsert(t,p,dict(last_attempt_at=stamp(),last_error=msg)))
        run('SUNARP',p,lambda:vehicle(p),lambda msg:update('fleet_vehicle_documents','plate',p,dict(vehicle_error=msg)))
        if v.get('tive_code'):run('TIVE',p,lambda:tive(p,v['tive_code']),lambda msg:update('fleet_vehicle_documents','plate',p,dict(tive_error=msg)))
    for r in rows("select d.driver_id,d.dni from fleet_driver_documents d join repartidores r on r.id=d.driver_id where r.active and d.dni is not null and r.company_id='00000000-0000-0000-0000-000000000001'"):
        run('BREVETE',r['driver_id'],lambda:license_(r['driver_id'],r['dni']),lambda msg:update('fleet_driver_documents','driver_id',r['driver_id'],dict(last_error=msg)))
