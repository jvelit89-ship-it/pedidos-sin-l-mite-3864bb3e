-- GoTrue may populate app_metadata after its initial auth.users INSERT.
-- Reconcile only explicitly provisioned quality_field identities; never elevate
-- ordinary accounts or enable an agent before its access verification.
CREATE OR REPLACE FUNCTION public.hr_reconcile_quality_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; existing_c uuid;
BEGIN
 IF NEW.role IS DISTINCT FROM 'quality_field' OR NEW.raw_app_meta_data->>'quality_agent' IS DISTINCT FROM 'true' THEN RETURN NEW; END IF;
 c:=(NEW.raw_app_meta_data->>'quality_company_id')::uuid;
 IF c IS NULL OR NOT EXISTS(SELECT 1 FROM public.companies WHERE id=c) THEN RAISE EXCEPTION 'Invalid quality company'; END IF;
 SELECT company_id INTO existing_c FROM public.quality_agents WHERE user_id=NEW.id;
 IF existing_c IS NOT NULL AND existing_c<>c THEN RAISE EXCEPTION 'Cannot change quality company'; END IF;
 IF EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=NEW.id AND role::text NOT IN ('vendedor','calidad'))
 OR EXISTS(SELECT 1 FROM public.vendedores WHERE user_id=NEW.id)
 OR EXISTS(SELECT 1 FROM public.repartidores WHERE user_id=NEW.id)
 OR EXISTS(SELECT 1 FROM public.operarios WHERE user_id=NEW.id)
 OR EXISTS(SELECT 1 FROM public.staff_people WHERE source_user_id=NEW.id)
 THEN RAISE EXCEPTION 'Existing operational user cannot become a quality agent'; END IF;
 UPDATE public.profiles SET company_id=NULL,phone=coalesce(NEW.raw_user_meta_data->>'phone',phone) WHERE user_id=NEW.id;
 DELETE FROM public.user_roles WHERE user_id=NEW.id AND role='vendedor';
 INSERT INTO public.user_roles(user_id,role) VALUES(NEW.id,'calidad') ON CONFLICT(user_id,role) DO NOTHING;
 INSERT INTO public.quality_agents(user_id,company_id,active) VALUES(NEW.id,c,false) ON CONFLICT(user_id) DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.hr_reconcile_quality_identity() FROM PUBLIC,anon,authenticated,quality_field;
DROP TRIGGER IF EXISTS hr_reconcile_quality_identity ON auth.users;
CREATE TRIGGER hr_reconcile_quality_identity AFTER UPDATE OF role,raw_app_meta_data ON auth.users FOR EACH ROW
WHEN (NEW.role='quality_field' AND NEW.raw_app_meta_data->>'quality_agent'='true')
EXECUTE FUNCTION public.hr_reconcile_quality_identity();
-- Repair only previously provisioned, explicitly marked quality accounts with no
-- agent row. The trigger checks for existing operational assignments.
UPDATE auth.users u SET raw_app_meta_data=u.raw_app_meta_data
WHERE u.role='quality_field' AND u.raw_app_meta_data->>'quality_agent'='true'
AND NOT EXISTS(SELECT 1 FROM public.quality_agents a WHERE a.user_id=u.id);
NOTIFY pgrst,'reload schema';
