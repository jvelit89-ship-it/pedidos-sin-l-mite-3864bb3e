-- Default dispatch for newly created INSANMA orders; preserve historical assignments.
BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS dispatch_assignment_mode text NOT NULL DEFAULT 'legacy';
ALTER TABLE public.orders ALTER COLUMN dispatch_assignment_mode SET DEFAULT 'auto';
ALTER TABLE public.orders ADD CONSTRAINT orders_dispatch_assignment_mode_check CHECK(dispatch_assignment_mode IN ('legacy','auto','manual'));

CREATE OR REPLACE FUNCTION public.insanma_dispatch_driver(p_order uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH kinds AS (
 SELECT CASE WHEN lower(btrim(coalesce(p.category,'')))='agua' OR p.id IN ('e27d3036-9622-4f6a-a634-b457d3a4a46e','e76d995c-66eb-4eba-a5a9-43006e071563','d8afe25d-77e6-4efb-92dd-0c059c35704c','7050cb92-b77f-47b8-806f-705d6d6cb461','c5bf3e3b-949b-4ad3-8d24-3e4423ded0e0') THEN 'agua'
 WHEN lower(btrim(coalesce(p.category,'')))='hielo' OR p.id IN ('0dc66d2c-3650-458e-80d7-e9033920b5eb','769b5adc-e29b-4f42-9edb-405b7fcec1d8','1cf75c93-a263-46c1-82c2-2e7f5c213ecb') THEN 'hielo' ELSE 'otro' END kind
 FROM public.orders o JOIN public.order_items i ON i.order_id=o.id AND i.company_id=o.company_id
 JOIN public.products p ON p.id=i.product_id AND p.company_id=o.company_id
 WHERE o.id=p_order AND o.company_id='00000000-0000-0000-0000-000000000001'
 ), selected AS (
 SELECT CASE WHEN count(*)>0 AND bool_and(kind='agua') THEN 'd5e5f622-ad57-4143-8fa0-e6e885028d07'::uuid
 WHEN count(*)>0 AND bool_or(kind='hielo') THEN '3b50bf22-4033-4066-9819-40bc740c9795'::uuid ELSE NULL END driver FROM kinds
 )
 SELECT r.id FROM selected s JOIN public.repartidores r ON r.id=s.driver AND r.active AND r.company_id='00000000-0000-0000-0000-000000000001';
$$;
REVOKE ALL ON FUNCTION public.insanma_dispatch_driver(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.insanma_guard_dispatch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE admin_actor boolean:=coalesce(public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'superadmin'),false);
 trusted boolean:=coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role')='service_role',false) OR (auth.uid() IS NULL AND session_user IN ('postgres','supabase_admin'));
 expected uuid; expected_name text;
BEGIN
 IF NEW.company_id<>'00000000-0000-0000-0000-000000000001' THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
   -- A public/service pickup and an administrator's explicit choice stay manual.
   IF (admin_actor OR trusted) AND (NEW.dispatch_assignment_mode='manual' OR NEW.repartidor_id IS NOT NULL OR NEW.is_factory_direct OR NEW.repartidor_name='Recojo en Planta') THEN
     NEW.dispatch_assignment_mode:='manual';
     IF NEW.repartidor_id IS NOT NULL THEN
       SELECT r.name INTO expected_name FROM public.repartidores r WHERE r.id=NEW.repartidor_id AND r.company_id=NEW.company_id AND r.active;
       IF NOT FOUND THEN RAISE EXCEPTION 'Repartidor no disponible'; END IF;
       NEW.repartidor_name:=expected_name;
     END IF;
   ELSE
     -- Ignore any client-supplied driver from a seller; derive it from the actual products.
     NEW.dispatch_assignment_mode:='auto'; NEW.repartidor_id:=NULL; NEW.repartidor_name:=NULL;
     IF NOT (admin_actor OR trusted) THEN NEW.is_factory_direct:=false; END IF;
   END IF;
   RETURN NEW;
 END IF;
 IF NEW.repartidor_id IS NOT DISTINCT FROM OLD.repartidor_id AND NEW.repartidor_name IS NOT DISTINCT FROM OLD.repartidor_name AND NEW.dispatch_assignment_mode IS NOT DISTINCT FROM OLD.dispatch_assignment_mode AND NEW.is_factory_direct IS NOT DISTINCT FROM OLD.is_factory_direct THEN RETURN NEW; END IF;
 -- Internal item-trigger assignment only; no direct seller update is authorized.
 IF pg_trigger_depth()>1 AND OLD.dispatch_assignment_mode='auto' AND NEW.dispatch_assignment_mode='auto' AND NEW.is_factory_direct IS NOT DISTINCT FROM OLD.is_factory_direct THEN
   expected:=public.insanma_dispatch_driver(NEW.id);
   SELECT r.name INTO expected_name FROM public.repartidores r WHERE r.id=expected;
   IF NEW.repartidor_id IS NOT DISTINCT FROM expected AND NEW.repartidor_name IS NOT DISTINCT FROM expected_name THEN RETURN NEW; END IF;
 END IF;
 IF NOT (admin_actor OR trusted) THEN RAISE EXCEPTION 'Solo administración puede cambiar el repartidor' USING ERRCODE='42501'; END IF;
 IF NEW.repartidor_id IS NOT NULL THEN
   SELECT r.name INTO expected_name FROM public.repartidores r WHERE r.id=NEW.repartidor_id AND r.company_id=NEW.company_id AND r.active;
   IF NOT FOUND THEN RAISE EXCEPTION 'Repartidor no disponible'; END IF;
   NEW.repartidor_name:=expected_name;
 END IF;
 NEW.dispatch_assignment_mode:='manual';
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.insanma_guard_dispatch() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER aa_insanma_guard_dispatch BEFORE INSERT OR UPDATE OF repartidor_id,repartidor_name,dispatch_assignment_mode,is_factory_direct ON public.orders FOR EACH ROW EXECUTE FUNCTION public.insanma_guard_dispatch();

CREATE OR REPLACE FUNCTION public.insanma_apply_dispatch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE oid uuid; driver uuid; driver_name text;
BEGIN
 FOR oid IN SELECT DISTINCT x FROM unnest(ARRAY[CASE WHEN TG_OP<>'DELETE' THEN NEW.order_id ELSE NULL END,CASE WHEN TG_OP<>'INSERT' THEN OLD.order_id ELSE NULL END]) t(x) WHERE x IS NOT NULL
 LOOP
  IF EXISTS(SELECT 1 FROM public.orders o WHERE o.id=oid AND o.company_id='00000000-0000-0000-0000-000000000001' AND o.dispatch_assignment_mode='auto' AND NOT coalesce(o.is_factory_direct,false) AND o.status IN ('pending','backorder','preparation','ready')) THEN
   driver:=public.insanma_dispatch_driver(oid); driver_name:=NULL;
   SELECT r.name INTO driver_name FROM public.repartidores r WHERE r.id=driver;
   UPDATE public.orders o SET repartidor_id=driver,repartidor_name=driver_name WHERE o.id=oid AND o.dispatch_assignment_mode='auto' AND (o.repartidor_id IS DISTINCT FROM driver OR o.repartidor_name IS DISTINCT FROM driver_name);
  END IF;
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.insanma_apply_dispatch() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_insanma_apply_dispatch AFTER INSERT OR DELETE OR UPDATE OF product_id,order_id ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.insanma_apply_dispatch();

-- Defense in depth: a single fiscal request per order in addition to the existing emission reservation.
CREATE UNIQUE INDEX IF NOT EXISTS invoice_requests_one_per_order ON public.invoice_requests(order_id);
CREATE TABLE public.seller_invoice_lookup_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,seller_id uuid NOT NULL,attempted_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX seller_invoice_lookup_rate_idx ON public.seller_invoice_lookup_audit(seller_id,attempted_at DESC);
ALTER TABLE public.seller_invoice_lookup_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seller_invoice_lookup_audit FROM PUBLIC,anon,authenticated,quality_field,service_role;
CREATE OR REPLACE FUNCTION public.segurFact_seller_order_allowed(p_user uuid,p_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.orders o JOIN public.vendedores v ON v.id=o.vendedor_id AND v.company_id=o.company_id
 JOIN public.profiles p ON p.user_id=v.user_id AND p.company_id=v.company_id
 JOIN public.user_roles r ON r.user_id=v.user_id AND r.role='vendedor'
 WHERE o.id=p_order AND o.company_id='00000000-0000-0000-0000-000000000001' AND v.user_id=p_user AND v.active AND (SELECT count(*) FROM public.vendedores x WHERE x.user_id=p_user AND x.active)=1);
$$;
REVOKE ALL ON FUNCTION public.segurfact_seller_order_allowed(uuid,uuid) FROM PUBLIC,anon,authenticated,quality_field;
GRANT EXECUTE ON FUNCTION public.segurfact_seller_order_allowed(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.segurfact_seller_lookup_allowed(p_user uuid,p_order uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE seller uuid;
BEGIN
 IF NOT public.segurfact_seller_order_allowed(p_user,p_order) OR NOT EXISTS(SELECT 1 FROM public.orders o WHERE o.id=p_order AND o.status='delivered') THEN RETURN false; END IF;
 SELECT v.id INTO STRICT seller FROM public.vendedores v WHERE v.user_id=p_user AND v.active;
 PERFORM pg_advisory_xact_lock(hashtextextended(seller::text,76));
 IF (SELECT count(*) FROM public.seller_invoice_lookup_audit WHERE seller_id=seller AND attempted_at>=now()-interval '1 minute')>=5 OR
 (SELECT count(*) FROM public.seller_invoice_lookup_audit WHERE seller_id=seller AND attempted_at>=now()-interval '1 day')>=30 THEN RETURN false; END IF;
 INSERT INTO public.seller_invoice_lookup_audit(seller_id) VALUES(seller);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.segurfact_seller_lookup_allowed(uuid,uuid) FROM PUBLIC,anon,authenticated,quality_field;
GRANT EXECUTE ON FUNCTION public.segurfact_seller_lookup_allowed(uuid,uuid) TO service_role;
-- Ordinary seller requests created during order entry must also belong to that seller.
CREATE OR REPLACE FUNCTION public.segurfact_actor_order_owned(p_order uuid,p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT public.segurfact_seller_order_allowed(auth.uid(),p_order) AND EXISTS(SELECT 1 FROM public.orders o WHERE o.id=p_order AND o.company_id=p_company);
$$;
REVOKE ALL ON FUNCTION public.segurfact_actor_order_owned(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.segurfact_actor_order_owned(uuid,uuid) TO authenticated;
CREATE POLICY seller_invoice_own_request ON public.invoice_requests AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (NOT public.has_role(auth.uid(),'vendedor') OR public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'superadmin') OR (status='pending' AND invoice_file_url IS NULL AND sent_at IS NULL AND public.segurfact_actor_order_owned(order_id,company_id)));
NOTIFY pgrst,'reload schema';
COMMIT;
