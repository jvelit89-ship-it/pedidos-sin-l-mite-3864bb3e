-- CITV records: latest official portal/API result, plus the recent inspection history when returned.
CREATE TABLE IF NOT EXISTS public.fleet_citv_checks (
 plate text PRIMARY KEY CHECK (plate ~ '^[A-Z0-9]{6,7}$'),
 center text, certificate text, result text, service_type text, scope text,
 valid_from date, valid_until date,
 reported_status text CHECK (reported_status IN ('active','inactive','not_found')),
 source text CHECK (source IN ('mtc_manual','mtc_api')),
 checked_at timestamptz, last_attempt_at timestamptz, last_error text,
 revisions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(revisions)='array'),
 CHECK (valid_from IS NULL OR valid_until IS NULL OR valid_from <= valid_until),
 CHECK (reported_status IS DISTINCT FROM 'active' OR valid_until IS NOT NULL)
);
ALTER TABLE public.fleet_citv_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_citv_checks FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.fleet_citv_checks TO authenticated,service_role;
DROP POLICY IF EXISTS fleet_citv_read ON public.fleet_citv_checks;
CREATE POLICY fleet_citv_read ON public.fleet_citv_checks FOR SELECT TO authenticated USING (public.can_manage_fleet_soat());
DROP POLICY IF EXISTS fleet_citv_insert ON public.fleet_citv_checks;
CREATE POLICY fleet_citv_insert ON public.fleet_citv_checks FOR INSERT TO authenticated WITH CHECK (public.can_manage_fleet_soat() AND source='mtc_manual');
DROP POLICY IF EXISTS fleet_citv_update ON public.fleet_citv_checks;
CREATE POLICY fleet_citv_update ON public.fleet_citv_checks FOR UPDATE TO authenticated USING (public.can_manage_fleet_soat()) WITH CHECK (public.can_manage_fleet_soat() AND source='mtc_manual');
NOTIFY pgrst,'reload schema';
