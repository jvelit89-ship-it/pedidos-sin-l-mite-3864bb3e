-- Dedicated JWT database role: no membership in authenticated.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='quality_field') THEN CREATE ROLE quality_field NOLOGIN NOINHERIT; END IF;
 IF pg_has_role('quality_field','authenticated','MEMBER') THEN RAISE EXCEPTION 'Unsafe role membership'; END IF;
END $$;
GRANT quality_field TO authenticator;
GRANT USAGE ON SCHEMA public,auth TO quality_field;
GRANT SELECT(user_id,email,name,company_id) ON public.profiles TO quality_field;
GRANT SELECT(user_id,role) ON public.user_roles TO quality_field;
GRANT EXECUTE ON FUNCTION public.quality_customers(uuid),public.quality_customer_detail(uuid),public.quality_shift(text),public.quality_position(uuid,double precision,double precision,double precision),public.quality_save_visit(uuid,uuid,uuid,jsonb) TO quality_field;
-- PostgREST has public RPCs with legacy default EXECUTE grants. Allow only the
-- explicitly supported field-agent endpoints. All other roles behave as before.
CREATE OR REPLACE FUNCTION public.hr_quality_request_guard() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE claims jsonb:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
 path text:=current_setting('request.path',true); method text:=current_setting('request.method',true);
BEGIN
 IF claims->>'role' IS DISTINCT FROM 'quality_field' AND claims->'app_metadata'->>'quality_agent' IS DISTINCT FROM 'true' THEN RETURN; END IF;
 IF claims->>'role' IS DISTINCT FROM 'quality_field' OR NOT EXISTS(SELECT 1 FROM public.quality_agents a JOIN public.user_roles r ON r.user_id=a.user_id WHERE a.user_id=auth.uid() AND a.active AND r.role::text='calidad') THEN RAISE EXCEPTION 'Cuenta de calidad no habilitada' USING ERRCODE='42501'; END IF;
 IF method IN ('GET','HEAD') AND path IN ('/profiles','/user_roles') THEN RETURN; END IF;
 IF method='POST' AND path IN ('/rpc/quality_customers','/rpc/quality_customer_detail','/rpc/quality_shift','/rpc/quality_position','/rpc/quality_save_visit') THEN RETURN; END IF;
 RAISE EXCEPTION 'Acceso exclusivo a Calidad y visitas' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.hr_quality_request_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hr_quality_request_guard() TO anon,authenticated,service_role,quality_field,authenticator;
ALTER ROLE authenticator SET pgrst.db_pre_request='public.hr_quality_request_guard';

-- app_metadata is set only by the trusted Auth administration API.
-- Never accept an authorization role or tenant from raw_user_meta_data.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE default_company_id uuid:='00000000-0000-0000-0000-000000000001'; user_name text; quality_company uuid;
BEGIN
 user_name:=coalesce(NEW.raw_user_meta_data->>'name',split_part(NEW.email,'@',1));
 IF NEW.raw_app_meta_data->>'quality_agent'='true' THEN
  IF NEW.role IS DISTINCT FROM 'quality_field' THEN RAISE EXCEPTION 'Quality JWT role required'; END IF;
  quality_company:=(NEW.raw_app_meta_data->>'quality_company_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.companies WHERE id=quality_company) THEN RAISE EXCEPTION 'Invalid quality company'; END IF;
  INSERT INTO public.profiles(user_id,name,email,phone,company_id) VALUES(NEW.id,user_name,NEW.email,NEW.raw_user_meta_data->>'phone',NULL);
  INSERT INTO public.user_roles(user_id,role) VALUES(NEW.id,'calidad');
  INSERT INTO public.quality_agents(user_id,company_id,active) VALUES(NEW.id,quality_company,true);
 ELSE
  IF NEW.role='quality_field' THEN RAISE EXCEPTION 'Quality metadata required'; END IF;
  INSERT INTO public.profiles(user_id,name,email,company_id) VALUES(NEW.id,user_name,NEW.email,default_company_id);
  IF NEW.email='jvelit89@gmail.com' THEN INSERT INTO public.user_roles(user_id,role) VALUES(NEW.id,'admin');
  ELSE INSERT INTO public.user_roles(user_id,role) VALUES(NEW.id,'vendedor'); END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.hr_quality_agent_update(p_agent uuid,p_name text,p_phone text,p_active boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(true);
BEGIN
 IF p_active IS NULL OR coalesce(length(trim(p_name)),0) NOT BETWEEN 1 AND 200 OR coalesce(length(p_phone),0)>40 THEN RAISE EXCEPTION 'Datos inválidos'; END IF;
 UPDATE public.quality_agents SET active=p_active WHERE user_id=p_agent AND company_id=c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Agente no disponible'; END IF;
 UPDATE public.profiles SET name=trim(p_name),phone=nullif(trim(p_phone),'') WHERE user_id=p_agent;
 IF NOT p_active THEN UPDATE public.quality_shifts SET ended_at=now() WHERE agent_id=p_agent AND company_id=c AND ended_at IS NULL; END IF;
END $$;
REVOKE ALL ON FUNCTION public.hr_quality_agent_update(uuid,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hr_quality_agent_update(uuid,text,text,boolean) TO authenticated;
GRANT SELECT ON public.quality_agents TO service_role;
NOTIFY pgrst,'reload config';
NOTIFY pgrst,'reload schema';
