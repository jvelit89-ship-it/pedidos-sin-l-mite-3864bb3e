BEGIN;
INSERT INTO public.companies(id,name) VALUES('00000000-0000-0000-0000-000000000001','PRUEBA AISLADA');
INSERT INTO auth.users(id,email,role,raw_user_meta_data,raw_app_meta_data) VALUES
('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','restricted@example.invalid','authenticated','{"name":"Prueba restringida"}','{}'),
('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb','normal@example.invalid','authenticated','{"name":"Prueba normal"}','{}');
INSERT INTO public.vendedores(id,user_id,company_id,name,active,restricted_access) VALUES
('11111111-aaaa-4aaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','00000000-0000-0000-0000-000000000001','Prueba restringida',true,true),
('22222222-bbbb-4bbb-bbbb-bbbbbbbbbbbb','bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb','00000000-0000-0000-0000-000000000001','Prueba normal',true,false);
INSERT INTO public.customers(id,name,phone,address,document_id,company_id,vendedor_id) VALUES
('33333333-cccc-4ccc-cccc-cccccccccccc','Exclusivo normal','999900001','Calle prueba','00000001','00000000-0000-0000-0000-000000000001','22222222-bbbb-4bbb-bbbb-bbbbbbbbbbbb');
INSERT INTO public.products(id,name,sku,stock,price,company_id,product_type) VALUES
('44444444-dddd-4ddd-dddd-dddddddddddd','Producto de prueba','TEST-1',2,7,'00000000-0000-0000-0000-000000000001','final');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}',true);
DO $$
DECLARE x jsonb; cust uuid; orderid uuid; cnt bigint;
BEGIN
 IF (SELECT count(*) FROM public.customers)<>0 OR (SELECT count(*) FROM public.products)<>0 THEN RAISE EXCEPTION 'FALLO: lectura directa'; END IF;
 IF (SELECT count(*) FROM public.vendedores)<>1 THEN RAISE EXCEPTION 'FALLO: identidad'; END IF;
 IF EXISTS(SELECT 1 FROM public.public_products_view WHERE stock IS NOT NULL) THEN RAISE EXCEPTION 'FALLO: stock público'; END IF;
 PERFORM set_config('request.path','/rpc/get_low_stock_products',true); PERFORM set_config('request.method','POST',true);
 BEGIN PERFORM public.hr_quality_request_guard(); RAISE EXCEPTION 'FALLO: RPC sensible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.path','/rpc/restricted_seller_home',true); PERFORM public.hr_quality_request_guard();
 x:=public.restricted_seller_home();
 IF jsonb_array_length(x->'customers')<>0 OR (x->'catalog'->0 ? 'stock') THEN RAISE EXCEPTION 'FALLO: catálogo'; END IF;
 x:=public.restricted_register_customer('No registrado','00000001','999900002','Calle prueba','minorista');
 IF x->>'ok'<>'false' THEN RAISE EXCEPTION 'FALLO: duplicado DNI'; END IF;
 x:=public.restricted_register_customer('No registrado','00000002','999900001','Calle prueba','minorista');
 IF x->>'ok'<>'false' THEN RAISE EXCEPTION 'FALLO: duplicado teléfono'; END IF;
 x:=public.restricted_register_customer('Nuevo exclusivo','00000002','999900002','Calle prueba','minorista');
 IF x->>'ok'<>'true' THEN RAISE EXCEPTION 'FALLO: nuevo cliente %',x; END IF;
 cust:=(x->>'id')::uuid;
 BEGIN PERFORM public.restricted_create_order('33333333-cccc-4ccc-cccc-cccccccccccc','[{"product_id":"44444444-dddd-4ddd-dddd-dddddddddddd","quantity":3}]',(now() AT TIME ZONE 'America/Lima')::date,'prueba'); RAISE EXCEPTION 'FALLO: pedido de cliente ajeno'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.restricted_create_order(cust,'[{"product_id":"44444444-dddd-4ddd-dddd-dddddddddddd","quantity":3,"unit_price":0}]',(now() AT TIME ZONE 'America/Lima')::date,'prueba');
 IF x->>'ok'<>'true' OR (x->>'total')::numeric<>21 THEN RAISE EXCEPTION 'FALLO: cálculo servidor %',x; END IF;
 orderid:=(x->>'id')::uuid;
 x:=public.restricted_seller_home();
 IF (x->'orders'->0->>'status')<>'recibido' OR jsonb_array_length(x->'customers')<>1 THEN RAISE EXCEPTION 'FALLO: portal'; END IF;
 IF (SELECT count(*) FROM public.orders)<>0 THEN RAISE EXCEPTION 'FALLO: consultas directas de pedidos'; END IF;
 PERFORM public.restricted_register_customer('Otro','00000003','999900003','Calle prueba','minorista');
 PERFORM public.restricted_register_customer('Otro','00000004','999900004','Calle prueba','minorista');
 x:=public.restricted_register_customer('Otro','00000005','999900005','Calle prueba','minorista');
 IF x->>'ok'<>'false' OR x->>'message' NOT LIKE 'Límite%' THEN RAISE EXCEPTION 'FALLO: límite'; END IF;
 RAISE NOTICE 'PASS: aislamiento, guard, duplicados, registro, precio, pedidos y límite';
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.customers)<2 OR (SELECT count(*) FROM public.products)<>1 THEN RAISE EXCEPTION 'FALLO: vendedor normal'; END IF;
 PERFORM set_config('request.path','/products',true); PERFORM set_config('request.method','GET',true); PERFORM public.hr_quality_request_guard();
 BEGIN PERFORM public.restricted_seller_home(); RAISE EXCEPTION 'FALLO: acceso RPC normal'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: vendedor normal conserva acceso';
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT reserved_stock FROM public.products WHERE id='44444444-dddd-4ddd-dddd-dddddddddddd')<>3 THEN RAISE EXCEPTION 'FALLO: reserva automática'; END IF;
 IF (SELECT status FROM public.orders LIMIT 1)<>'backorder' THEN RAISE EXCEPTION 'FALLO: prep pedido'; END IF;
 IF (public.public_checkout_verify('00000000-0000-0000-0000-000000000001','00000001','999900099','test-ip')->>'customer_id') IS NOT NULL THEN RAISE EXCEPTION 'FALLO: verificación pública'; END IF;
 IF (public.public_checkout_verify('00000000-0000-0000-0000-000000000001','00000001','999900001','test-ip')->>'customer_id') IS NULL THEN RAISE EXCEPTION 'FALLO: verificación pública válida'; END IF;
 RAISE NOTICE 'PASS: reserva, pre-pedido y verificación pública';
END $$;
ROLLBACK;