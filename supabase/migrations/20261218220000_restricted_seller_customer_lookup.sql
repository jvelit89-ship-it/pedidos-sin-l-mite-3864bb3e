-- Exact document + registered mobile lookup for restricted sellers.
-- A verified existing customer is never added to the seller's permanent client list.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE public.restricted_customer_order_grants(
 seller_id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_id uuid NOT NULL,
 identity_hash text NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE public.restricted_customer_order_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restricted_customer_order_grants FROM PUBLIC,anon,authenticated,quality_field,service_role;

CREATE OR REPLACE FUNCTION public.restricted_lookup_customer(p_document text,p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity(); c public.customers; matches integer;
 normalized_phone text:=regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
BEGIN
 IF normalized_phone ~ '^51[0-9]{9}$' THEN normalized_phone:=right(normalized_phone,9); END IF;
 IF p_document IS NULL OR p_document !~ '^([0-9]{8}|[0-9]{11})$' OR normalized_phone !~ '^9[0-9]{8}$' THEN
  RETURN jsonb_build_object('status','invalid','message','Ingresa el DNI de 8 dígitos o RUC de 11 y el celular de 9 dígitos.');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v.id::text,32));
 -- Each seller has one grant at a time, including when a new search is unsuccessful.
 DELETE FROM public.restricted_customer_order_grants WHERE seller_id=v.id;
 IF (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=date_trunc('day',now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')>=30
 OR (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=now()-interval '1 minute')>=5 THEN
  RETURN jsonb_build_object('status','limited','message','Límite de verificaciones alcanzado. Inténtalo más tarde o consulta con administración.');
 END IF;
 -- Exact two-field verification, within the same company. Ambiguous matches fail closed.
 SELECT count(*) INTO matches FROM public.customers x WHERE x.company_id=v.company_id AND x.document_id=p_document
 AND right(regexp_replace(coalesce(x.phone,''),'[^0-9]','','g'),9)=normalized_phone;
 IF matches=1 THEN
  SELECT * INTO c FROM public.customers x WHERE x.company_id=v.company_id AND x.document_id=p_document
  AND right(regexp_replace(coalesce(x.phone,''),'[^0-9]','','g'),9)=normalized_phone;
  IF FOUND THEN
   INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'verified');
   INSERT INTO public.restricted_customer_order_grants(seller_id,company_id,customer_id,identity_hash,expires_at)
   VALUES(v.id,v.company_id,c.id,md5(p_document||':'||normalized_phone),clock_timestamp()+interval '15 minutes');
   RETURN jsonb_build_object('status','matched','customer',jsonb_build_object('id',c.id,'name',c.name,'address',c.address,'customer_type',c.customer_type));
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.customers x WHERE x.company_id=v.company_id AND
  (x.document_id=p_document OR right(regexp_replace(coalesce(x.phone,''),'[^0-9]','','g'),9)=normalized_phone)) THEN
   INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'blocked');
   RETURN jsonb_build_object('status','blocked','message','No se pudo verificar con los datos ingresados. Confirma el documento y celular con el cliente o consulta con administración.');
 END IF;
 INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'new');
 RETURN jsonb_build_object('status','new');
END $$;
REVOKE ALL ON FUNCTION public.restricted_lookup_customer(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.restricted_lookup_customer(text,text) TO authenticated;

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
 IF method='POST' AND path IN ('/rpc/restricted_seller_home','/rpc/restricted_register_customer','/rpc/restricted_create_order','/rpc/restricted_lookup_customer') THEN RETURN; END IF;
 RAISE EXCEPTION 'Acceso de vendedor restringido' USING ERRCODE='42501';
END $$;

CREATE OR REPLACE FUNCTION public.restricted_create_order(p_customer uuid,p_items jsonb,p_delivery_date date,p_notes text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity(); c public.customers; p public.products;
 i jsonb; item_id uuid; qty integer; unit numeric; subtotal numeric:=0; o_id uuid; st public.order_status:='pending';
 lines jsonb:='[]'; price_rule numeric; authorized_customer uuid;
BEGIN
 SELECT * INTO c FROM public.customers WHERE id=p_customer AND company_id=v.company_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cliente no autorizado' USING ERRCODE='42501'; END IF;
 -- Existing customers may receive one order after a validated lookup. Never reassign the customer.
 IF c.restricted_created_by IS DISTINCT FROM v.user_id OR c.vendedor_id IS DISTINCT FROM v.id THEN
  DELETE FROM public.restricted_customer_order_grants g
  WHERE g.seller_id=v.id AND g.company_id=v.company_id AND g.customer_id=c.id AND g.expires_at>clock_timestamp()
    AND g.identity_hash=md5(coalesce(c.document_id,'')||':'||right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),9))
  RETURNING g.customer_id INTO authorized_customer;
  IF authorized_customer IS NULL THEN RAISE EXCEPTION 'Cliente no autorizado' USING ERRCODE='42501'; END IF;
 END IF;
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
-- The existing restricted_create_order execution grants remain unchanged.
NOTIFY pgrst, 'reload schema';
COMMIT;
