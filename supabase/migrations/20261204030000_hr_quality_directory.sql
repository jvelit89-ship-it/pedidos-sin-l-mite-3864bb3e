-- Read-only directory: no provisioning or privilege escalation.
CREATE OR REPLACE FUNCTION public.hr_quality_agents() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(true); r jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name NULLS LAST),'[]'::jsonb) INTO r
 FROM (SELECT a.user_id,p.name,p.email,p.phone,a.active FROM public.quality_agents a LEFT JOIN public.profiles p ON p.user_id=a.user_id WHERE a.company_id=c) q;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.hr_quality_agents() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hr_quality_agents() TO authenticated;
NOTIFY pgrst,'reload schema';
