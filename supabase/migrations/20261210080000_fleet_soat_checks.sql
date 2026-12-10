-- SOAT verification records for the single authorized SEGURIPER fleet.
CREATE TABLE IF NOT EXISTS public.fleet_soat_checks (
  plate text PRIMARY KEY CHECK (plate ~ '^[A-Z0-9]{6,7}$'),
  insurer text,
  valid_from date,
  valid_until date,
  reported_status text CHECK (reported_status IN ('active','inactive','not_found')),
  source text CHECK (source IN ('apeseg_manual','apeseg_api')),
  checked_at timestamptz,
  last_attempt_at timestamptz,
  last_error text,
  CHECK (valid_from IS NULL OR valid_until IS NULL OR valid_from <= valid_until),
  CHECK (reported_status IS DISTINCT FROM 'active' OR valid_until IS NOT NULL)
);
ALTER TABLE public.fleet_soat_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_soat_checks FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.fleet_soat_checks TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.fleet_soat_checks TO service_role;
CREATE OR REPLACE FUNCTION public.can_manage_fleet_soat() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT auth.uid() IS NOT NULL AND (
   EXISTS (SELECT 1 FROM auth.users u WHERE u.id=auth.uid() AND lower(u.email)='jvelit89@gmail.com' AND u.email_confirmed_at IS NOT NULL)
   OR EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.role::text='superadmin')
 );
$$;
REVOKE ALL ON FUNCTION public.can_manage_fleet_soat() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_manage_fleet_soat() TO authenticated,service_role;
DROP POLICY IF EXISTS fleet_soat_read ON public.fleet_soat_checks;
CREATE POLICY fleet_soat_read ON public.fleet_soat_checks FOR SELECT TO authenticated USING (public.can_manage_fleet_soat());
DROP POLICY IF EXISTS fleet_soat_insert ON public.fleet_soat_checks;
CREATE POLICY fleet_soat_insert ON public.fleet_soat_checks FOR INSERT TO authenticated WITH CHECK (public.can_manage_fleet_soat() AND source='apeseg_manual');
DROP POLICY IF EXISTS fleet_soat_update ON public.fleet_soat_checks;
CREATE POLICY fleet_soat_update ON public.fleet_soat_checks FOR UPDATE TO authenticated USING (public.can_manage_fleet_soat()) WITH CHECK (public.can_manage_fleet_soat() AND source='apeseg_manual');
NOTIFY pgrst,'reload schema';
