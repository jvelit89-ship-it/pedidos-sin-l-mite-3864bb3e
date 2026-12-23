BEGIN;
INSERT INTO public.companies(id,name) VALUES('00000000-0000-0000-0000-000000000001','PRUEBA BUSQUEDA'),('00000000-0000-0000-0000-000000000012','OTRA EMPRESA');
INSERT INTO auth.users(id,email,role,raw_user_meta_data,raw_app_meta_data) VALUES
('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa11','lookup-restricted@example.invalid','authenticated','{"name":"Vendedora prueba"}','{}'),
('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb11','lookup-normal@example.invalid','authenticated','{"name":"Vendedor propietario"}','{}');
INSERT INTO public.vendedores(id,user_id,company_id,name,active,restricted_access) VALUES
('11111111-aaaa-4aaa-aaaa-aaaaaaaaaa11','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa11','00000000-0000-0000-0000-000000000001','Vendedora prueba',true,true),
('22222222-bbbb-4bbb-bbbb-bbbbbbbbbb11','bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb11','00000000-0000-0000-0000-000000000001','Vendedor propietario',true,false);
INSERT INTO public.customers(id,name,phone,address,document_id,company_id,vendedor_id) VALUES
('33333333-cccc-4ccc-cccc-cccccccccc11','Cliente existente','999900011','Dirección de prueba','00000011','00000000-0000-0000-0000-000000000001','22222222-bbbb-4bbb-bbbb-bbbbbbbbbb11'),
('33333333-cccc-4ccc-cccc-cccccccccc12','Cliente otra empresa','999900012','Otra dirección','00000012','00000000-0000-0000-0000-000000000012',NULL);
INSERT INTO public.products(id,name,sku,stock,price,company_id,product_type) VALUES
('44444444-dddd-4ddd-dddd-dddddddddd11','Producto de prueba','TEST-LOOKUP',20,7,'00000000-0000-0000-0000-000000000001','final');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa11","role":"authenticated"}',true);
DO $$
DECLARE x jsonb; c uuid:='33333333-cccc-4ccc-cccc-cccccccccc11'; products jsonb:='[{"product_id":"44444444-dddd-4ddd-dddd-dddddddddd11","quantity":3}]'; day date:=(now() AT TIME ZONE 'America/Lima')::date;
BEGIN
 IF EXISTS(SELECT 1 FROM public.customers) OR EXISTS(SELECT 1 FROM public.products) THEN RAISE EXCEPTION 'FALLO: tablas directas'; END IF;
 PERFORM set_config('request.path','/rpc/restricted_lookup_customer',true); PERFORM set_config('request.method','POST',true); PERFORM public.hr_quality_request_guard();
 BEGIN PERFORM public.restricted_create_order(c,products,day,'sin verificar'); RAISE EXCEPTION 'FALLO: pedido sin verificar'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.restricted_lookup_customer('00000011','999900099');
 IF x->>'status' IS DISTINCT FROM 'matched' OR x->>'phone_verified' IS DISTINCT FROM 'false' OR x->'customer'->>'id' IS DISTINCT FROM '33333333-cccc-4ccc-cccc-cccccccccc11' OR x->'customer'->>'address' IS NOT NULL OR x->'customer'?'phone' THEN RAISE EXCEPTION 'FALLO: celular opcional incorrecto debe permitir solo coincidencia por documento'; END IF;
 x:=public.restricted_lookup_customer('00000012','999900012');
 IF x->>'status'<>'new' OR x?'customer' THEN RAISE EXCEPTION 'FALLO: otra empresa'; END IF;
 x:=public.restricted_lookup_customer('00000011','999900011');
 IF x->>'status'<>'matched' OR x->'customer'->>'id'<>c::text OR x->'customer'->>'name'<>'Cliente existente' OR (SELECT count(*) FROM jsonb_object_keys(x->'customer'))<>4 THEN RAISE EXCEPTION 'FALLO: identidad o minimización %',x; END IF;
 IF jsonb_array_length(public.restricted_seller_home()->'customers')<>0 THEN RAISE EXCEPTION 'FALLO: cliente agregado a cartera'; END IF;
 BEGIN PERFORM count(*) FROM public.restricted_customer_order_grants; RAISE EXCEPTION 'FALLO: lectura grants'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.restricted_create_order(c,products,day,'verificado');
 IF x->>'ok'<>'true' OR (x->>'total')::numeric<>21 THEN RAISE EXCEPTION 'FALLO: pedido válido'; END IF;
 BEGIN PERFORM public.restricted_create_order(c,products,day,'reutilización'); RAISE EXCEPTION 'FALLO: reutilización'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.restricted_lookup_customer('00000013','999900013');
 IF x->>'status'<>'new' THEN RAISE EXCEPTION 'FALLO: cliente nuevo'; END IF;
 x:=public.restricted_register_customer('Cliente nuevo','00000013','999900013','Calle prueba','minorista');
 IF x->>'ok'<>'true' THEN RAISE EXCEPTION 'FALLO: nuevo registro %',x; END IF;
 x:=public.restricted_lookup_customer('00000011','999900011');
 IF x->>'status'<>'limited' THEN RAISE EXCEPTION 'FALLO: rate limit %',x; END IF;
 RAISE NOTICE 'PASS: documento+celular, datos mínimos, aislamiento por empresa, solo un pedido, registro nuevo y límite';
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT vendedor_id FROM public.customers WHERE id='33333333-cccc-4ccc-cccc-cccccccccc11')<>'22222222-bbbb-4bbb-bbbb-bbbbbbbbbb11' THEN RAISE EXCEPTION 'FALLO: reasignación cliente'; END IF;
 IF (SELECT vendedor_id FROM public.orders WHERE customer_id='33333333-cccc-4ccc-cccc-cccccccccc11')<>'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa11' THEN RAISE EXCEPTION 'FALLO: venta no atribuida a vendedor real'; END IF;
 IF EXISTS(SELECT 1 FROM public.restricted_customer_order_grants WHERE seller_id='11111111-aaaa-4aaa-aaaa-aaaaaaaaaa11') THEN RAISE EXCEPTION 'FALLO: grant no consumido'; END IF;
 RAISE NOTICE 'PASS: propietario original y atribución de venta preservados';
END $$;
-- Reset only the synthetic rate fixture; validate revocation and expiry separately.
SET LOCAL ROLE supabase_admin;
DELETE FROM public.restricted_customer_checks WHERE seller_id='11111111-aaaa-4aaa-aaaa-aaaaaaaaaa11';
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.restricted_lookup_customer('00000011','999900011');
 PERFORM public.restricted_lookup_customer('00000013','999900013');
 BEGIN PERFORM public.restricted_create_order('33333333-cccc-4ccc-cccc-cccccccccc11','[{"product_id":"44444444-dddd-4ddd-dddd-dddddddddd11","quantity":1}]',(now() AT TIME ZONE 'America/Lima')::date); RAISE EXCEPTION 'FALLO: búsqueda posterior no revocó permiso'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.restricted_lookup_customer('00000011','999900011');
END $$;
RESET ROLE;
SET LOCAL ROLE supabase_admin;
UPDATE public.restricted_customer_order_grants SET expires_at=clock_timestamp()-interval '1 minute' WHERE seller_id='11111111-aaaa-4aaa-aaaa-aaaaaaaaaa11';
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.restricted_create_order('33333333-cccc-4ccc-cccc-cccccccccc11','[{"product_id":"44444444-dddd-4ddd-dddd-dddddddddd11","quantity":1}]',(now() AT TIME ZONE 'America/Lima')::date); RAISE EXCEPTION 'FALLO: expiración'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: revocación y expiración de autorización';
END $$;
RESET ROLE;
SET LOCAL ROLE supabase_admin;
DELETE FROM public.restricted_customer_checks WHERE seller_id='11111111-aaaa-4aaa-aaaa-aaaaaaaaaa11';
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$
DECLARE x jsonb;
BEGIN
 x:=public.restricted_lookup_customer('00000011');
 IF x->>'status'<>'matched' OR x->>'phone_verified'<>'false' OR x->'customer'->>'name'<>'Cliente existente' OR x->'customer'->>'address' IS NOT NULL OR x->'customer'?'phone' THEN RAISE EXCEPTION 'FALLO: DNI solo o dirección expuesta %',x; END IF;
 x:=public.restricted_create_order('33333333-cccc-4ccc-cccc-cccccccccc11','[{"product_id":"44444444-dddd-4ddd-dddd-dddddddddd11","quantity":1}]',(now() AT TIME ZONE 'America/Lima')::date,'documento solo');
 IF x->>'ok'<>'true' THEN RAISE EXCEPTION 'FALLO: pedido por documento solo'; END IF;
 BEGIN PERFORM public.restricted_create_order('33333333-cccc-4ccc-cccc-cccccccccc11','[{"product_id":"44444444-dddd-4ddd-dddd-dddddddddd11","quantity":1}]',(now() AT TIME ZONE 'America/Lima')::date); RAISE EXCEPTION 'FALLO: segundo pedido sin verificar'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.restricted_lookup_customer('00000013','');
 IF x->>'status'<>'matched' OR x->'customer'->>'address' IS NOT NULL THEN RAISE EXCEPTION 'FALLO: cadena vacía'; END IF;
 x:=public.restricted_lookup_customer('00000099','');
 IF x->>'status'<>'new' THEN RAISE EXCEPTION 'FALLO: documento nuevo'; END IF;
 x:=public.restricted_lookup_customer('00000011','999900099');
 IF x->>'status' IS DISTINCT FROM 'matched' OR x->>'phone_verified' IS DISTINCT FROM 'false' OR x->'customer'->>'id' IS DISTINCT FROM '33333333-cccc-4ccc-cccc-cccccccccc11' OR x->'customer'->>'address' IS NOT NULL OR x->'customer'?'phone' THEN RAISE EXCEPTION 'FALLO: celular opcional incorrecto debe permitir solo coincidencia por documento'; END IF;
 x:=public.restricted_lookup_customer('00000011','999900011');
 IF x->>'status'<>'matched' OR x->>'phone_verified'<>'true' OR x->'customer'->>'address'<>'Dirección de prueba' THEN RAISE EXCEPTION 'FALLO: celular correcto'; END IF;
 RAISE NOTICE 'PASS: celular opcional, documento exacto, dirección privada, pedido autorizado, cliente nuevo y celular correcto/incorrecto';
END $$;
-- Keep the wrong-document/known-phone protection even when phone is optional.
RESET ROLE;
SET LOCAL ROLE supabase_admin;
DELETE FROM public.restricted_customer_checks WHERE seller_id='11111111-aaaa-4aaa-aaaa-aaaaaaaaaa11';
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $
DECLARE x jsonb;
BEGIN
 x:=public.restricted_lookup_customer('00000099','999900011');
 IF x->>'status' IS DISTINCT FROM 'blocked' OR x?'customer' THEN RAISE EXCEPTION 'FALLO: celular de otra ficha no debe autorizar un documento desconocido'; END IF;
 x:=public.restricted_lookup_customer('00000011','123');
 IF x->>'status' IS DISTINCT FROM 'invalid' OR x?'customer' THEN RAISE EXCEPTION 'FALLO: celular inválido'; END IF;
 RAISE NOTICE 'PASS: no se autoriza por celular solo';
END $;
SELECT set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb11","role":"authenticated"}',true);
DO $$ BEGIN
 BEGIN PERFORM public.restricted_lookup_customer('00000011','999900011'); RAISE EXCEPTION 'FALLO: RPC vendedor normal'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM public.customers WHERE id='33333333-cccc-4ccc-cccc-cccccccccc11') THEN RAISE EXCEPTION 'FALLO: vendedor normal'; END IF;
 RAISE NOTICE 'PASS: vendedor normal conserva acceso';
END $$;
RESET ROLE;
ROLLBACK;
