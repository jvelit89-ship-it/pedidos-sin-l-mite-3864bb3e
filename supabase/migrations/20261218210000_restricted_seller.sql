-- Seller restrictions: opt-in on existing accounts; activate new-account default only after UI rollout.
-- All direct API paths fail closed for restricted sellers, including existing sessions.
BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TABLE public.vendedores ADD COLUMN IF NOT EXISTS restricted_access boolean NOT NULL DEFAULT false;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS restricted_created_by uuid;
CREATE INDEX IF NOT EXISTS customers_restricted_creator_idx ON public.customers(restricted_created_by,company_id);
CREATE TABLE IF NOT EXISTS public.restricted_customer_checks(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id uuid NOT NULL,
 seller_id uuid NOT NULL, attempted_at timestamptz NOT NULL DEFAULT now(), outcome text NOT NULL
);
CREATE INDEX IF NOT EXISTS restricted_customer_checks_rate_idx ON public.restricted_customer_checks(seller_id,attempted_at DESC);
ALTER TABLE public.restricted_customer_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restricted_customer_checks FROM anon,authenticated;
GRANT SELECT ON public.restricted_customer_checks TO authenticated;
CREATE POLICY restricted_checks_admin_read ON public.restricted_customer_checks FOR SELECT TO authenticated
 USING (public.has_role(auth.uid(),'admin') AND company_id=public.get_user_company_id(auth.uid()));

CREATE OR REPLACE FUNCTION public.is_restricted_seller(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.vendedores v WHERE v.user_id=p_user AND v.restricted_access);
$$;
REVOKE ALL ON FUNCTION public.is_restricted_seller(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_restricted_seller(uuid) TO authenticated,anon,service_role,quality_field;

-- Preserve Quality's existing allow-list and add a separate restricted seller allow-list.
CREATE OR REPLACE FUNCTION public.hr_quality_request_guard() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE claims jsonb:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
 path text:=current_setting('request.path',true); method text:=current_setting('request.method',true);
BEGIN
 IF claims->>'role'='quality_field' OR claims->'app_metadata'->>'quality_agent'='true' THEN
  IF claims->>'role' IS DISTINCT FROM 'quality_field' OR NOT EXISTS(SELECT 1 FROM public.quality_agents a JOIN public.user_roles r ON r.user_id=a.user_id WHERE a.user_id=auth.uid() AND a.active AND r.role::text='calidad') THEN RAISE EXCEPTION 'Cuenta de calidad no habilitada' USING ERRCODE='42501'; END IF;
  IF method IN ('GET','HEAD') AND path IN ('/profiles','/user_roles') THEN RETURN; END IF;
  IF method='POST' AND path IN ('/rpc/quality_customers','/rpc/quality_customer_detail','/rpc/quality_shift','/rpc/quality_position','/rpc/quality_save_visit') THEN RETURN; END IF;
  RAISE EXCEPTION 'Acceso exclusivo a Calidad y visitas' USING ERRCODE='42501';
 END IF;
 IF NOT public.is_restricted_seller(auth.uid()) THEN RETURN; END IF;
 IF method IN ('GET','HEAD') AND path IN ('/profiles','/user_roles','/vendedores') THEN RETURN; END IF;
 IF method='POST' AND path IN ('/rpc/restricted_seller_home','/rpc/restricted_register_customer','/rpc/restricted_create_order') THEN RETURN; END IF;
 RAISE EXCEPTION 'Acceso de vendedor restringido' USING ERRCODE='42501';
END $$;

-- Realtime and any direct SQL paths must not rely on the HTTP guard alone.
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity
  AND c.relname NOT IN ('profiles','user_roles','vendedores')
 LOOP
  EXECUTE format('CREATE POLICY restricted_seller_isolation ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT NOT public.is_restricted_seller(auth.uid()))) WITH CHECK ((SELECT NOT public.is_restricted_seller(auth.uid())))',r.relname);
 END LOOP;
END $$;
CREATE POLICY restricted_seller_own_profile ON public.profiles AS RESTRICTIVE FOR ALL TO authenticated
 USING ((SELECT NOT public.is_restricted_seller(auth.uid())) OR user_id=auth.uid())
 WITH CHECK ((SELECT NOT public.is_restricted_seller(auth.uid())));
CREATE POLICY restricted_seller_own_role ON public.user_roles AS RESTRICTIVE FOR ALL TO authenticated
 USING ((SELECT NOT public.is_restricted_seller(auth.uid())) OR user_id=auth.uid())
 WITH CHECK ((SELECT NOT public.is_restricted_seller(auth.uid())));
CREATE POLICY restricted_seller_own_identity ON public.vendedores AS RESTRICTIVE FOR ALL TO authenticated
 USING ((SELECT NOT public.is_restricted_seller(auth.uid())) OR user_id=auth.uid())
 WITH CHECK ((SELECT NOT public.is_restricted_seller(auth.uid())));
CREATE POLICY restricted_seller_no_storage ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
 USING ((SELECT NOT public.is_restricted_seller(auth.uid()))) WITH CHECK ((SELECT NOT public.is_restricted_seller(auth.uid())));

-- Keep view's column type for compatibility; quantities are never publicly returned.
CREATE OR REPLACE VIEW public.public_products_view AS
 SELECT id,company_id,name,price,NULL::integer AS stock,image_url,product_type FROM public.products;

CREATE OR REPLACE FUNCTION public.restricted_seller_identity() RETURNS public.vendedores
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores;
BEGIN
 SELECT * INTO STRICT v FROM public.vendedores WHERE user_id=auth.uid() AND restricted_access AND active;
 IF NOT public.has_role(auth.uid(),'vendedor') OR v.company_id IS DISTINCT FROM public.get_user_company_id(auth.uid()) THEN
  RAISE EXCEPTION 'Cuenta no habilitada' USING ERRCODE='42501';
 END IF;
 RETURN v;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'Cuenta no habilitada' USING ERRCODE='42501';
END $$;

CREATE OR REPLACE FUNCTION public.restricted_seller_home() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity();
BEGIN
 RETURN jsonb_build_object(
  'customers',coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
    SELECT c.id,c.name,c.address,c.customer_type FROM public.customers c
    WHERE c.company_id=v.company_id AND c.restricted_created_by=v.user_id AND c.vendedor_id=v.id ORDER BY c.created_at DESC LIMIT 100
  )x),'[]'::jsonb),
  'catalog',coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
   SELECT p.id,p.name,p.price FROM public.products p WHERE p.company_id=v.company_id AND p.product_type='final' ORDER BY p.name
  )x),'[]'::jsonb),
  'orders',coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
    SELECT o.id,o.tracking_code,o.created_at,o.delivery_date,o.total,
     CASE WHEN o.status IN ('pending','backorder') THEN 'recibido' ELSE o.status::text END status
    FROM public.orders o WHERE o.company_id=v.company_id AND o.vendedor_id=v.id ORDER BY o.created_at DESC LIMIT 100
  )x),'[]'::jsonb),
  'payments',coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
    SELECT period_start,period_end,total_amount,total_units,status,paid_at FROM public.commission_payments
    WHERE company_id=v.company_id AND vendedor_id=v.id ORDER BY period_start DESC LIMIT 24
  )x),'[]'::jsonb),
  'commission_month', (
    SELECT round(coalesce(sum(x.amount),0),2) FROM (
     SELECT public.staff_commission_qty(greatest(0,i.quantity-coalesce(u.qty,0)),greatest(0,i.total-coalesce(u.qty,0)*i.unit_price),i.unit_price,coalesce(pr.price,0),i.product_name)*coalesce(pr.commission_amount,0) amount
     FROM public.orders o JOIN public.order_items i ON i.order_id=o.id JOIN public.products pr ON pr.id=i.product_id AND pr.company_id=v.company_id
     LEFT JOIN LATERAL (SELECT sum(pu.quantity_used) qty FROM public.prepaid_package_usages pu JOIN public.customer_prepaid_packages cp ON cp.id=pu.package_id WHERE pu.order_id=o.id AND cp.product_id=i.product_id AND pu.legacy_reconciled) u ON true
     WHERE o.company_id=v.company_id AND NOT o.commission_exempt AND o.vendedor_id=v.id AND o.status='delivered' AND date_trunc('month',o.delivered_at AT TIME ZONE 'America/Lima')=date_trunc('month',now() AT TIME ZONE 'America/Lima') AND i.prepaid_package_id IS NULL
     AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=v.company_id AND e.commission_type='vendedor' AND e.target_id=v.id AND e.source_key='order:'||o.id||':'||i.product_id)
     UNION ALL
     SELECT cp.total_units*coalesce(pr.commission_amount,0) FROM public.customer_prepaid_packages cp JOIN public.products pr ON pr.id=cp.product_id AND pr.company_id=v.company_id
     WHERE cp.company_id=v.company_id AND NOT cp.commission_exempt AND cp.vendedor_id=v.id AND date_trunc('month',cp.created_at AT TIME ZONE 'America/Lima')=date_trunc('month',now() AT TIME ZONE 'America/Lima')
     AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=v.company_id AND e.commission_type='vendedor' AND e.target_id=v.id AND e.source_key='prepaid:'||cp.id||':'||cp.product_id)
    ) x
  ),
  'remaining_checks',greatest(0,30-(SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at >= date_trunc('day',now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima'))
 );
END $$;

-- No separate existence endpoint. Every valid attempt is audited, even duplicates.
CREATE OR REPLACE FUNCTION public.restricted_register_customer(p_name text,p_document text,p_phone text,p_address text,p_type text,p_lat double precision DEFAULT NULL,p_lng double precision DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity(); new_id uuid;
 normalized_phone text:=regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
BEGIN
 IF normalized_phone ~ '^51[0-9]{9}$' THEN normalized_phone:=right(normalized_phone,9); END IF;
 IF p_document IS NULL OR p_document !~ '^([0-9]{8}|[0-9]{11})$' OR normalized_phone !~ '^9[0-9]{8}$'
   OR length(trim(coalesce(p_name,''))) NOT BETWEEN 2 AND 200
   OR length(trim(coalesce(p_address,''))) NOT BETWEEN 3 AND 500
   OR p_type IS NULL OR p_type NOT IN ('minorista','mayorista') OR ((p_lat IS NULL)<>(p_lng IS NULL)) OR (p_lat IS NOT NULL AND NOT (p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180)) THEN
   RETURN jsonb_build_object('ok',false,'message','Completa los datos solicitados.');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v.id::text,32));
 IF (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=date_trunc('day',now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')>=30
   OR (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=now()-interval '1 minute')>=5 THEN
   RETURN jsonb_build_object('ok',false,'message','Límite de verificaciones alcanzado. Comunícate con administración.');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v.company_id::text,33));
 IF EXISTS(SELECT 1 FROM public.customers c WHERE c.company_id=v.company_id AND
  (c.document_id=p_document OR right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),9)=normalized_phone)) THEN
   INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'blocked');
   RETURN jsonb_build_object('ok',false,'message','No se puede registrar este cliente. Comunícate con administración.');
 END IF;
 BEGIN
  INSERT INTO public.customers(company_id,vendedor_id,name,phone,address,document_id,customer_type,restricted_created_by,latitude,longitude)
  VALUES(v.company_id,v.id,trim(p_name),normalized_phone,trim(p_address),p_document,p_type::public.customer_type,v.user_id,p_lat,p_lng) RETURNING id INTO new_id;
 EXCEPTION WHEN unique_violation THEN
  INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'blocked');
  RETURN jsonb_build_object('ok',false,'message','No se puede registrar este cliente. Comunícate con administración.');
 END;
 INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'created');
 RETURN jsonb_build_object('ok',true,'id',new_id);
END $$;

-- Only customers created by this seller. Price and stock checks are server-side.
-- The existing reservation triggers perform inventory bookkeeping.
CREATE OR REPLACE FUNCTION public.restricted_create_order(p_customer uuid,p_items jsonb,p_delivery_date date,p_notes text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity(); c public.customers; p public.products;
 i jsonb; item_id uuid; qty integer; unit numeric; subtotal numeric:=0; o_id uuid; st public.order_status:='pending';
 lines jsonb:='[]'; price_rule numeric;
BEGIN
 SELECT * INTO c FROM public.customers WHERE id=p_customer AND company_id=v.company_id AND restricted_created_by=v.user_id AND vendedor_id=v.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cliente no autorizado' USING ERRCODE='42501'; END IF;
 IF p_delivery_date IS NULL OR p_delivery_date < (now() AT TIME ZONE 'America/Lima')::date OR p_delivery_date > (now() AT TIME ZONE 'America/Lima')::date+90 THEN RAISE EXCEPTION 'Fecha de entrega no válida'; END IF;
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Pedido inválido'; END IF;
 IF (SELECT count(DISTINCT x->>'product_id') FROM jsonb_array_elements(p_items)x)<>jsonb_array_length(p_items) THEN RAISE EXCEPTION 'No se pueden repetir productos'; END IF;
 -- No prepaid/negotiated-account handling in restricted sales: admin must handle existing arrangements.
 IF EXISTS(SELECT 1 FROM public.customer_prepaid_packages cp WHERE cp.customer_id=c.id) THEN RAISE EXCEPTION 'Comunícate con administración para registrar este pedido'; END IF;
 FOR i IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'product_id' LOOP
  IF coalesce(i->>'quantity','') !~ '^[1-9][0-9]{0,3}$' THEN RAISE EXCEPTION 'Cantidad inválida'; END IF;
  qty:=(i->>'quantity')::integer; item_id:=(i->>'product_id')::uuid;
  SELECT * INTO p FROM public.products WHERE id=item_id AND company_id=v.company_id AND product_type='final' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Producto inválido'; END IF;
  unit:=p.price;
  IF c.customer_type<>'minorista' THEN
    price_rule:=NULL;
    IF c.customer_type<>'mayorista' OR NOT (p.id IN ('e76d995c-66eb-4eba-a5a9-43006e071563','c5bf3e3b-949b-4ad3-8d24-3e4423ded0e0') AND qty<3) THEN
      SELECT cp.unit_price INTO price_rule FROM public.customer_product_prices cp WHERE cp.customer_id=c.id AND cp.product_id=p.id AND cp.company_id=v.company_id AND cp.is_active LIMIT 1;
    END IF;
    IF price_rule IS NULL THEN
      SELECT r.unit_price INTO price_rule FROM public.volume_pricing_rules r WHERE r.company_id=v.company_id AND r.product_id=p.id AND r.is_active AND NOT coalesce(r.is_online_exclusive,false) AND r.min_quantity<=qty
       AND (coalesce(cardinality(r.promotion_days),0)=0 OR extract(dow from now() AT TIME ZONE 'America/Lima')::integer=ANY(r.promotion_days))
       ORDER BY r.min_quantity DESC,r.id LIMIT 1;
    END IF;
    unit:=coalesce(price_rule,p.price);
  END IF;
  IF unit IS NULL OR unit<0 THEN RAISE EXCEPTION 'Precio no válido'; END IF;
  IF qty>p.stock THEN st:='backorder'; END IF;
  subtotal:=subtotal+qty*unit;
  lines:=lines||jsonb_build_array(jsonb_build_object('product_id',p.id,'product_name',p.name,'quantity',qty,'unit_price',unit,'total',qty*unit));
 END LOOP;
 INSERT INTO public.orders(company_id,customer_id,customer_name,delivery_address,customer_latitude,customer_longitude,total,status,vendedor_id,vendedor_name,delivery_date,notes,created_by)
 VALUES(v.company_id,c.id,c.name,c.address,c.latitude,c.longitude,subtotal,st,v.id,v.name,p_delivery_date,left(coalesce(p_notes,''),500),v.user_id) RETURNING id INTO o_id;
 INSERT INTO public.order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id)
 SELECT o_id,(x->>'product_id')::uuid,x->>'product_name',(x->>'quantity')::integer,(x->>'unit_price')::numeric,(x->>'total')::numeric,v.company_id FROM jsonb_array_elements(lines)x;
 RETURN jsonb_build_object('ok',true,'id',o_id,'total',subtotal);
END $$;

REVOKE ALL ON FUNCTION public.restricted_seller_identity(),public.restricted_seller_home(),public.restricted_register_customer(text,text,text,text,text,double precision,double precision),public.restricted_create_order(uuid,jsonb,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.restricted_seller_home(),public.restricted_register_customer(text,text,text,text,text,double precision,double precision),public.restricted_create_order(uuid,jsonb,date,text) TO authenticated;

-- Public checkout verifies two supplied identifiers, never returns the existing client's profile.
CREATE TABLE public.public_checkout_checks(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id uuid NOT NULL, document_hash text NOT NULL,
 ip_hash text NOT NULL, attempted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.public_checkout_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.public_checkout_checks FROM PUBLIC,anon,authenticated;
CREATE INDEX public_checkout_checks_document_idx ON public.public_checkout_checks(company_id,document_hash,attempted_at DESC);
CREATE INDEX public_checkout_checks_ip_idx ON public.public_checkout_checks(ip_hash,attempted_at DESC);

CREATE OR REPLACE FUNCTION public.public_checkout_verify(p_company uuid,p_document text,p_phone text,p_ip text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE d text:=md5(coalesce(p_document,'')); h text:=md5(left(coalesce(p_ip,'unknown'),128)); result uuid;
BEGIN
 IF p_document IS NULL OR p_document !~ '^([0-9]{8}|[0-9]{11})$' OR p_phone IS NULL OR p_phone !~ '^9[0-9]{8}$' THEN RETURN jsonb_build_object('allowed',false); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('public_checkout_checks',52));
 IF (SELECT count(*) FROM public.public_checkout_checks a WHERE a.company_id=p_company AND a.document_hash=d AND a.attempted_at>now()-interval '1 hour')>=8
 OR (SELECT count(*) FROM public.public_checkout_checks a WHERE a.ip_hash=h AND a.attempted_at>now()-interval '10 minutes')>=30 THEN RETURN jsonb_build_object('allowed',false); END IF;
 INSERT INTO public.public_checkout_checks(company_id,document_hash,ip_hash) VALUES(p_company,d,h);
 SELECT c.id INTO result FROM public.customers c WHERE c.company_id=p_company AND c.document_id=p_document AND right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),9)=p_phone;
 RETURN jsonb_build_object('allowed',true,'customer_id',result);
END $$;
REVOKE ALL ON FUNCTION public.public_checkout_verify(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.public_checkout_verify(uuid,text,text,text) TO service_role;
-- Anonymous callers must not invoke stock/maintenance RPCs through PUBLIC grants.
REVOKE EXECUTE ON FUNCTION public.get_low_stock_products(uuid),public.recalculate_company_stock(uuid),public.recalculate_my_company_stock(),public.merge_duplicate_customers(),public.close_truck_extra_load(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_low_stock_products(uuid),public.recalculate_company_stock(uuid),public.recalculate_my_company_stock(),public.merge_duplicate_customers(),public.close_truck_extra_load(uuid) TO authenticated,service_role;
COMMIT;
