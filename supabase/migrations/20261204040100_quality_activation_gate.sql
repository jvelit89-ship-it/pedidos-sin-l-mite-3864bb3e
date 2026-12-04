-- New field accounts are inactive until the service verifies real JWT permissions.
ALTER TABLE public.quality_agents ADD COLUMN IF NOT EXISTS access_verified_at timestamptz;
CREATE OR REPLACE FUNCTION public.hr_quality_mark_verified(p_actor uuid,p_agent uuid,p_verified boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid;
BEGIN
 SELECT p.company_id INTO c FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.user_id WHERE p.user_id=p_actor AND r.role::text IN ('admin','superadmin');
 IF c IS NULL THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE='42501'; END IF;
 UPDATE public.quality_agents SET access_verified_at=CASE WHEN p_verified THEN now() ELSE NULL END, active=coalesce(p_verified,true) WHERE user_id=p_agent AND company_id=c AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_agent AND u.role='quality_field' AND u.raw_app_meta_data->>'quality_agent'='true');
 IF NOT FOUND THEN RAISE EXCEPTION 'Agente no disponible'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.hr_quality_mark_verified(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,quality_field;
GRANT EXECUTE ON FUNCTION public.hr_quality_mark_verified(uuid,uuid,boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.hr_quality_agent_update(p_agent uuid,p_name text,p_phone text,p_active boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(true);
BEGIN
 IF p_active IS NULL OR coalesce(length(trim(p_name)),0) NOT BETWEEN 1 AND 200 OR coalesce(length(p_phone),0)>40 THEN RAISE EXCEPTION 'Datos inválidos'; END IF;
 UPDATE public.quality_agents SET active=p_active WHERE user_id=p_agent AND company_id=c AND (NOT p_active OR access_verified_at IS NOT NULL);
 IF NOT FOUND THEN RAISE EXCEPTION 'Agente no disponible o acceso aún no verificado'; END IF;
 UPDATE public.profiles SET name=trim(p_name),phone=nullif(trim(p_phone),'') WHERE user_id=p_agent;
 IF NOT p_active THEN UPDATE public.quality_shifts SET ended_at=now() WHERE agent_id=p_agent AND company_id=c AND ended_at IS NULL; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.hr_quality_agents() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(true); r jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name NULLS LAST),'[]'::jsonb) INTO r
 FROM (SELECT a.user_id,p.name,p.email,p.phone,a.active,a.access_verified_at FROM public.quality_agents a LEFT JOIN public.profiles p ON p.user_id=a.user_id WHERE a.company_id=c) q;
 RETURN r;
END $$;
-- Enforce inactive-on-creation without changing any existing accounts or profiles.
CREATE OR REPLACE FUNCTION public.hr_quality_new_agent_inactive() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN NEW.active:=false; NEW.access_verified_at:=NULL; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS hr_quality_new_agent_inactive ON public.quality_agents;
CREATE TRIGGER hr_quality_new_agent_inactive BEFORE INSERT ON public.quality_agents FOR EACH ROW EXECUTE FUNCTION public.hr_quality_new_agent_inactive();
NOTIFY pgrst,'reload schema';
