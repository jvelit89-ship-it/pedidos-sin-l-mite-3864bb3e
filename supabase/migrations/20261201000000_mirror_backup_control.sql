-- Backup metadata only. Database dumps never pass through PostgREST or the browser.
CREATE TABLE IF NOT EXISTS public.mirror_backup_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  state text NOT NULL CHECK(state IN ('creating','verified','failed','retired')),
  reason text NOT NULL DEFAULT 'manual',
  bytes bigint CHECK(bytes>=0),
  sha256 text CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  app_revision text,
  detail text
);
CREATE TABLE IF NOT EXISTS public.mirror_backup_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK(kind IN ('backup','restore_test')),
  point_id uuid REFERENCES public.mirror_backup_points(id),
  requested_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','verified','failed')),
  detail text
);
CREATE TABLE IF NOT EXISTS public.mirror_restore_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  point_id uuid NOT NULL REFERENCES public.mirror_backup_points(id),
  digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  used_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.mirror_backup_worker (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  heartbeat timestamptz NOT NULL DEFAULT now(),
  storage_verified boolean NOT NULL DEFAULT false,
  restore_target_ready boolean NOT NULL DEFAULT false
);
ALTER TABLE public.mirror_backup_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mirror_backup_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mirror_restore_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mirror_backup_worker ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mirror_backup_points,public.mirror_backup_jobs,public.mirror_restore_challenges,public.mirror_backup_worker FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.mirror_backup_points,public.mirror_backup_jobs,public.mirror_restore_challenges,public.mirror_backup_worker TO service_role;
CREATE UNIQUE INDEX IF NOT EXISTS mirror_one_live_job ON public.mirror_backup_jobs ((true)) WHERE state IN ('queued','running');

-- Only the authenticated edge service can create a challenge. Rate limits are serialized.
CREATE OR REPLACE FUNCTION public.mirror_issue_challenge(p_user uuid,p_point uuid,p_digest text,p_challenge uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('mirror-otp:'||p_user::text,0));
 IF NOT EXISTS (SELECT 1 FROM public.mirror_backup_points WHERE id=p_point AND state='verified') THEN RETURN 'point_unavailable'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.mirror_backup_worker WHERE heartbeat>now()-interval '3 minutes' AND restore_target_ready AND storage_verified) THEN RETURN 'worker_unavailable'; END IF;
 IF (SELECT count(*) FROM public.mirror_restore_challenges WHERE user_id=p_user AND created_at>now()-interval '1 hour')>=5 OR EXISTS(SELECT 1 FROM public.mirror_restore_challenges WHERE user_id=p_user AND created_at>now()-interval '1 minute') THEN RETURN 'rate_limited'; END IF;
 UPDATE public.mirror_restore_challenges SET used_at=now() WHERE user_id=p_user AND used_at IS NULL;
 INSERT INTO public.mirror_restore_challenges(id,user_id,point_id,digest,expires_at) VALUES(p_challenge,p_user,p_point,p_digest,now()+interval '10 minutes');
 RETURN 'ok';
END $$;
CREATE OR REPLACE FUNCTION public.mirror_verify_challenge(p_user uuid,p_challenge uuid,p_digest text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE c public.mirror_restore_challenges%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.mirror_restore_challenges WHERE id=p_challenge AND user_id=p_user FOR UPDATE;
 IF NOT FOUND OR c.used_at IS NOT NULL OR c.expires_at<=now() OR c.attempts>=5 THEN RETURN 'invalid'; END IF;
 UPDATE public.mirror_restore_challenges SET attempts=attempts+1 WHERE id=c.id;
 IF c.digest<>p_digest THEN RETURN 'invalid'; END IF;
 UPDATE public.mirror_restore_challenges SET used_at=now() WHERE id=c.id;
 IF NOT EXISTS (SELECT 1 FROM public.mirror_backup_points WHERE id=c.point_id AND state='verified') THEN RETURN 'point_unavailable'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.mirror_backup_worker WHERE heartbeat>now()-interval '3 minutes' AND restore_target_ready AND storage_verified) THEN RETURN 'worker_unavailable'; END IF;
 BEGIN
 INSERT INTO public.mirror_backup_jobs(kind,point_id,requested_by) VALUES('restore_test',c.point_id,p_user);
 EXCEPTION WHEN unique_violation THEN RETURN 'busy'; END;
 RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.mirror_issue_challenge(uuid,uuid,text,uuid),public.mirror_verify_challenge(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mirror_issue_challenge(uuid,uuid,text,uuid),public.mirror_verify_challenge(uuid,uuid,text) TO service_role;

-- Only the service role may read the explicitly designated infrastructure owner and OTP secret.
CREATE TABLE IF NOT EXISTS public.mirror_backup_config (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 owner_user_id uuid NOT NULL,
 otp_secret text NOT NULL CHECK(length(otp_secret)>=32),
 otp_from text NOT NULL
);
ALTER TABLE public.mirror_backup_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mirror_backup_config FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mirror_backup_config TO service_role;

NOTIFY pgrst,'reload schema';
