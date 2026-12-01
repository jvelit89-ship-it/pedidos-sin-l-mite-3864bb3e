#!/usr/bin/env python3
"""Run locally on the PostgreSQL host, via a root-owned systemd timer.
No production restore is implemented. OTP jobs restore to a new database on a
different, explicitly configured PostgreSQL cluster for validation.
"""
import os, pathlib, subprocess, tempfile, hashlib, json, uuid, fcntl, re, shutil
from datetime import datetime, timezone

os.umask(0o077)
SOURCE=os.environ.get("MIRROR_SOURCE_CONTAINER","supabase-db")
SOURCE_DB=os.environ.get("MIRROR_SOURCE_DB","postgres")
TARGET=os.environ.get("MIRROR_TEST_CONTAINER","")
TARGET_USER=os.environ.get("MIRROR_TEST_USER","supabase_admin")
ROOT=pathlib.Path(os.environ["MIRROR_BACKUP_DIR"]).resolve()
KEY=pathlib.Path(os.environ["MIRROR_PASSPHRASE_FILE"]).resolve()
INTERVAL=max(15,int(os.environ.get("MIRROR_INTERVAL_MINUTES","60")))
REVISION=os.environ.get("MIRROR_APP_REVISION","unknown")
def run(args,**kw):
    return subprocess.run(args,check=True,**kw)
def literal(value):
    return "'"+str(value).replace("'","''")+"'"
def psql(container,db,sql):
    return run(["docker","exec",container,"psql","-X","-U","postgres","-d",db,"-Atq","-v","ON_ERROR_STOP=1","-c",sql],capture_output=True,text=True).stdout.strip()
def query(sql):return psql(SOURCE,SOURCE_DB,sql)
def ident(container):
    return psql(container,"postgres","SELECT system_identifier FROM pg_control_system()")
def target_ready():
    try:return bool(TARGET and TARGET!=SOURCE and ident(TARGET)!=ident(SOURCE))
    except Exception:return False
def sha(path):
    h=hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""):h.update(chunk)
    return h.hexdigest()
def file_for(point):
    return ROOT/(str(uuid.UUID(point))+".dump.gpg")
def decrypt(src,dst):
    run(["gpg","--batch","--yes","--pinentry-mode","loopback","--passphrase-file",str(KEY),"--output",str(dst),"--decrypt",str(src)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def validate_dump(dump):
    with dump.open("rb") as f:
        run(["docker","exec","-i",SOURCE,"pg_restore","--list"],stdin=f,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def mark_job(job,state,detail):
    query("UPDATE public.mirror_backup_jobs SET state="+literal(state)+",finished_at=now(),detail="+literal(detail)+" WHERE id="+literal(job))
def heartbeat():
    query("INSERT INTO public.mirror_backup_worker(id,heartbeat,storage_verified,restore_target_ready) VALUES(true,now(),true,"+str(target_ready()).lower()+") ON CONFLICT(id) DO UPDATE SET heartbeat=excluded.heartbeat,storage_verified=excluded.storage_verified,restore_target_ready=excluded.restore_target_ready")
def snapshot(job,reason):
    point=str(uuid.uuid4()); final=file_for(point)
    query("INSERT INTO public.mirror_backup_points(id,state,reason,app_revision) VALUES("+",".join(map(literal,[point,"creating",reason,REVISION]))+")")
    try:
        with tempfile.TemporaryDirectory(dir=ROOT,prefix=".work-") as tmp:
            dump=pathlib.Path(tmp)/"snapshot.dump"; encrypted=pathlib.Path(tmp)/"snapshot.gpg"
            with dump.open("wb") as f:
                run(["docker","exec",SOURCE,"pg_dump","-U","postgres","-d",SOURCE_DB,"--format=custom","--no-password"],stdout=f,stderr=subprocess.DEVNULL)
            validate_dump(dump)
            run(["gpg","--batch","--yes","--pinentry-mode","loopback","--passphrase-file",str(KEY),"--symmetric","--cipher-algo","AES256","--output",str(encrypted),str(dump)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            check=pathlib.Path(tmp)/"check.dump";decrypt(encrypted,check)
            if sha(check)!=sha(dump):raise RuntimeError("integrity")
            validate_dump(check)
            os.replace(encrypted,final)
        digest=sha(final);size=final.stat().st_size
        query("UPDATE public.mirror_backup_points SET state='verified',finished_at=now(),bytes="+str(size)+",sha256="+literal(digest)+",detail='Archivo cifrado y catálogo verificados; restauración aislada aún no probada' WHERE id="+literal(point))
        # Retire only after the new point is verified. Never remove the newest three.
        retired=query("UPDATE public.mirror_backup_points SET state='retired' WHERE state='verified' AND id IN (SELECT id FROM public.mirror_backup_points WHERE state='verified' ORDER BY created_at DESC,id DESC OFFSET 3) RETURNING id")
        for old in retired.splitlines():
            if old:file_for(old).unlink(missing_ok=True)
        mark_job(job,"verified","Nuevo espejo cifrado y verificado")
    except Exception:
        query("UPDATE public.mirror_backup_points SET state='failed',finished_at=now(),detail='Falló la generación o verificación' WHERE id="+literal(point)+" AND state='creating'")
        raise
def restore_test(job,point):
    if not target_ready():raise RuntimeError("isolated target required")
    # Restore exclusively into a fresh database on a different cluster.
    row=query("SELECT sha256 FROM public.mirror_backup_points WHERE state='verified' AND id="+literal(point))
    encrypted=file_for(point)
    if not row or not encrypted.is_file() or sha(encrypted)!=row:raise RuntimeError("backup mismatch")
    db="mirror_test_"+uuid.UUID(job).hex
    if not re.fullmatch(r"mirror_test_[0-9a-f]{32}",db):raise RuntimeError("invalid name")
    with tempfile.TemporaryDirectory(dir=ROOT,prefix=".restore-") as tmp:
        dump=pathlib.Path(tmp)/"snapshot.dump";decrypt(encrypted,dump);validate_dump(dump)
        if not target_ready():raise RuntimeError("target changed")
        run(["docker","exec",TARGET,"createdb","-U",TARGET_USER,"--template=template0",db],stderr=subprocess.DEVNULL)
        with dump.open("rb") as f:
            run(["docker","exec","-i",TARGET,"pg_restore","-U",TARGET_USER,"-d",db,"--exit-on-error","--single-transaction"],stdin=f,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        result=psql(TARGET,db,"SELECT count(*) FROM public.orders")
        if not result.isdigit():raise RuntimeError("restore verification")
    mark_job(job,"verified","Volcado aislado validado: "+db+"; producción intacta")
def main():
    ROOT.mkdir(mode=0o700,parents=True,exist_ok=True)
    if not ROOT.is_dir() or ROOT.stat().st_mode & 0o077 or not KEY.is_file() or KEY.stat().st_mode & 0o077:raise RuntimeError("private storage and key required")
    with (ROOT/".lock").open("a") as lock:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:return
        heartbeat()
        # Interrupted jobs require review; never replay a restore implicitly.
        query("UPDATE public.mirror_backup_jobs SET state='failed',finished_at=now(),detail='Agente interrumpido; revisar antes de reintentar' WHERE state='running'")
        query("UPDATE public.mirror_backup_points SET state='failed',finished_at=now(),detail='Agente interrumpido' WHERE state='creating'")
        query("INSERT INTO public.mirror_backup_jobs(kind) SELECT 'backup' WHERE NOT EXISTS(SELECT 1 FROM public.mirror_backup_jobs WHERE state IN ('queued','running')) AND NOT EXISTS(SELECT 1 FROM public.mirror_backup_points WHERE state='verified' AND created_at>now()-make_interval(mins=>"+str(INTERVAL)+")) ON CONFLICT DO NOTHING")
        raw=query("WITH next AS (SELECT id FROM public.mirror_backup_jobs WHERE state='queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED), claimed AS (UPDATE public.mirror_backup_jobs j SET state='running',started_at=now() FROM next WHERE j.id=next.id RETURNING j.id,j.kind,j.point_id,j.requested_by) SELECT row_to_json(claimed) FROM claimed")
        if not raw:return
        job=json.loads(raw)
        try:
            if job["kind"]=="backup":snapshot(job["id"],"manual" if job["requested_by"] else "programado")
            elif job["kind"]=="restore_test":restore_test(job["id"],job["point_id"])
            else:raise RuntimeError("invalid job")
        except Exception:
            mark_job(job["id"],"failed","Trabajo fallido; revisar el agente y el destino aislado. Producción no restaurada.")
        finally:heartbeat()
if __name__=="__main__":main()
