BEGIN;
INSERT INTO public.companies(id,name) VALUES('00000000-0000-0000-0000-000000000001','PRUEBA DETALLE');
INSERT INTO auth.users(id,email,role,raw_user_meta_data,raw_app_meta_data) VALUES
('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21','detail-restricted@example.invalid','authenticated','{"name":"Vendedora prueba"}','{}'),
('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb21','detail-normal@example.invalid','authenticated','{"name":"Vendedor normal"}','{}');
INSERT INTO public.vendedores(id,user_id,company_id,name,active,restricted_access) VALUES
('11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21','00000000-0000-0000-0000-000000000001','Vendedora prueba',true,true),
('22222222-bbbb-4bbb-bbbb-bbbbbbbbbb21','bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb21','00000000-0000-0000-0000-000000000001','Vendedor normal',true,false);
INSERT INTO public.customers(id,name,phone,address,document_id,company_id,vendedor_id,restricted_created_by) VALUES
('33333333-cccc-4ccc-cccc-cccccccccc21','Cliente propio','999900021','Calle propia','00000021','00000000-0000-0000-0000-000000000001','11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21'),
('33333333-cccc-4ccc-cccc-cccccccccc22','Cliente previamente inscrito','999900022','Calle privada','00000022','00000000-0000-0000-0000-000000000001','22222222-bbbb-4bbb-bbbb-bbbbbbbbbb21',NULL);
INSERT INTO public.products(id,name,sku,stock,price,commission_amount,company_id,product_type) VALUES
('44444444-dddd-4ddd-dddd-dddddddddd21','Hielo 3Kg','TEST-DETAIL-ICE',1000,4,.2,'00000000-0000-0000-0000-000000000001','final'),
('44444444-dddd-4ddd-dddd-dddddddddd22','Agua 20L Recarga','TEST-DETAIL-WATER',1000,7,.3,'00000000-0000-0000-0000-000000000001','final');
-- Fixture-only: preserve explicitly provided commission_exempt snapshot.
ALTER TABLE public.orders DISABLE TRIGGER zzz_maquila_ordinary_commission;
INSERT INTO public.orders(id,customer_id,customer_name,delivery_address,company_id,status,total,vendedor_id,vendedor_name,created_at,delivered_at,delivery_date,created_by,notes,commission_exempt) VALUES
('55555555-eeee-4eee-eeee-eeeeeeeeee21','33333333-cccc-4ccc-cccc-cccccccccc21','Cliente propio','Calle propia','00000000-0000-0000-0000-000000000001','delivered',50,'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','Vendedora prueba','2026-12-01T10:00:00-05','2026-12-02T11:00:00-05','2026-12-02','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21','Nota propia',false),
('55555555-eeee-4eee-eeee-eeeeeeeeee22','33333333-cccc-4ccc-cccc-cccccccccc22','Cliente previamente inscrito','Calle privada','00000000-0000-0000-0000-000000000001','delivered',14,'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','Vendedora prueba','2026-11-30T10:00:00-05','2026-12-16T11:00:00-05','2026-12-16','bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb21','Nota ajena',false),
('55555555-eeee-4eee-eeee-eeeeeeeeee23','33333333-cccc-4ccc-cccc-cccccccccc21','Cliente propio','Calle propia','00000000-0000-0000-0000-000000000001','backorder',17.5,'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','Vendedora prueba','2026-12-18T10:00:00-05',NULL,'2026-12-18','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21','Nota propia',false),
('55555555-eeee-4eee-eeee-eeeeeeeeee24','33333333-cccc-4ccc-cccc-cccccccccc22','Cliente previamente inscrito','Calle privada','00000000-0000-0000-0000-000000000001','delivered',80,'22222222-bbbb-4bbb-bbbb-bbbbbbbbbb21','Vendedor normal','2026-12-01T10:00:00-05','2026-12-18T12:00:00-05','2026-12-18','bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb21','Nota ajena',false),
('55555555-eeee-4eee-eeee-eeeeeeeeee25','33333333-cccc-4ccc-cccc-cccccccccc21','Cliente propio','Calle propia','00000000-0000-0000-0000-000000000001','delivered',28,'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','Vendedora prueba','2026-12-18T10:00:00-05','2026-12-18T12:00:00-05','2026-12-18','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21','Nota propia',true),
('55555555-eeee-4eee-eeee-eeeeeeeeee26','33333333-cccc-4ccc-cccc-cccccccccc21','Cliente propio','Calle propia','00000000-0000-0000-0000-000000000001','delivered',36,'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','Vendedora prueba','2026-12-18T10:00:00-05','2026-12-18T12:00:00-05','2026-12-18','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21','Nota propia',false);
ALTER TABLE public.orders ENABLE TRIGGER zzz_maquila_ordinary_commission;
INSERT INTO public.order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id) VALUES
('55555555-eeee-4eee-eeee-eeeeeeeeee21','44444444-dddd-4ddd-dddd-dddddddddd21','Hielo 3Kg',10,3.5,35,'00000000-0000-0000-0000-000000000001'),
('55555555-eeee-4eee-eeee-eeeeeeeeee21','44444444-dddd-4ddd-dddd-dddddddddd22','Agua 20L Recarga',6,2.5,15,'00000000-0000-0000-0000-000000000001'),
('55555555-eeee-4eee-eeee-eeeeeeeeee22','44444444-dddd-4ddd-dddd-dddddddddd21','Hielo 3Kg',4,3.5,14,'00000000-0000-0000-0000-000000000001'),
('55555555-eeee-4eee-eeee-eeeeeeeeee23','44444444-dddd-4ddd-dddd-dddddddddd21','Hielo 3Kg',5,3.5,17.5,'00000000-0000-0000-0000-000000000001'),
('55555555-eeee-4eee-eeee-eeeeeeeeee24','44444444-dddd-4ddd-dddd-dddddddddd21','Hielo 3Kg',20,4,80,'00000000-0000-0000-0000-000000000001'),
('55555555-eeee-4eee-eeee-eeeeeeeeee25','44444444-dddd-4ddd-dddd-dddddddddd21','Hielo 3Kg',7,4,28,'00000000-0000-0000-0000-000000000001'),
('55555555-eeee-4eee-eeee-eeeeeeeeee26','44444444-dddd-4ddd-dddd-dddddddddd21','Hielo 3Kg',9,4,36,'00000000-0000-0000-0000-000000000001');
INSERT INTO public.customer_prepaid_packages(id,customer_id,product_id,company_id,total_units,remaining_units,unit_price,amount_paid,created_at,vendedor_id)
VALUES('66666666-eeee-4eee-eeee-eeeeeeeeee21','33333333-cccc-4ccc-cccc-cccccccccc21','44444444-dddd-4ddd-dddd-dddddddddd21','00000000-0000-0000-0000-000000000001',5,5,4,20,'2026-12-18T12:15:00-05','11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21');
INSERT INTO public.commission_exclusions(company_id,commission_type,target_id,source_key,year,month,created_by_user_id)
VALUES('00000000-0000-0000-0000-000000000001','vendedor','11111111-aaaa-4aaa-aaaa-aaaaaaaaaa21','order:55555555-eeee-4eee-eeee-eeeeeeeeee26:44444444-dddd-4ddd-dddd-dddddddddd21',2026,12,'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa21","role":"authenticated"}',true);
DO $$
DECLARE x jsonb; h jsonb;
BEGIN
 PERFORM set_config('request.method','POST',true); PERFORM set_config('request.path','/rpc/restricted_seller_order_detail',true); PERFORM public.hr_quality_request_guard();
 x:=public.restricted_seller_order_detail('55555555-eeee-4eee-eeee-eeeeeeeeee21');
 IF x->>'delivery_address'<>'Calle propia' OR x->>'notes'<>'Nota propia' OR jsonb_array_length(x->'items')<>2 OR (x->>'total')::numeric<>50 OR x?'customer_id' OR x?'phone' THEN RAISE EXCEPTION 'FALLO detalle propio %',x; END IF;
 x:=public.restricted_seller_order_detail('55555555-eeee-4eee-eeee-eeeeeeeeee22');
 IF x->>'delivery_address' IS NOT NULL OR x->>'notes' IS NOT NULL OR x->>'customer_name'<>'Cliente previamente inscrito' THEN RAISE EXCEPTION 'FALLO protección de datos'; END IF;
 x:=public.restricted_seller_order_detail('55555555-eeee-4eee-eeee-eeeeeeeeee23');
 IF x->>'status'<>'recibido' THEN RAISE EXCEPTION 'FALLO revela stock'; END IF;
 BEGIN PERFORM public.restricted_seller_order_detail('55555555-eeee-4eee-eeee-eeeeeeeeee24'); RAISE EXCEPTION 'FALLO pedido de otro vendedor'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.path','/rpc/restricted_seller_commissions',true); PERFORM public.hr_quality_request_guard();
 x:=public.restricted_seller_commissions('2026-12-01','2026-12-31');
 IF (x->>'period1_units')::numeric<>13 OR (x->>'period1_commission')::numeric<>2.9 OR (x->>'period2_units')::numeric<>9 OR (x->>'period2_commission')::numeric<>1.8 OR (x->>'total_commission')::numeric<>4.7 OR (x->>'pending_units')::numeric<>5 OR (x->>'pending_commission')::numeric<>1 OR jsonb_array_length(x->'details')<>4 OR jsonb_array_length(x->'pending_details')<>1 THEN RAISE EXCEPTION 'FALLO cálculo %',x; END IF;
 IF (SELECT sum((d->>'commission')::numeric) FROM jsonb_array_elements(x->'daily')d)<>4.7 THEN RAISE EXCEPTION 'FALLO diario'; END IF;
 h:=public.restricted_seller_home();
 IF date_trunc('month',now() AT TIME ZONE 'America/Lima')::date='2026-12-01' AND (h->>'commission_month')::numeric<>(x->>'total_commission')::numeric THEN RAISE EXCEPTION 'FALLO discrepancia dashboard'; END IF;
 BEGIN PERFORM public.restricted_seller_commissions('2026-01-01','2026-12-31'); RAISE EXCEPTION 'FALLO periodo abusivo'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Periodo inválido' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM public.products) OR EXISTS(SELECT 1 FROM public.customers) OR EXISTS(SELECT 1 FROM public.orders) THEN RAISE EXCEPTION 'FALLO datos generales'; END IF;
 RAISE NOTICE 'PASS: detalle propio, privacidad, pedidos externos bloqueados y comisiones quincenales, pendientes, diarias, prepagos y exclusiones exactas';
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb21","role":"authenticated"}',true);
DO $$ BEGIN
 BEGIN PERFORM public.restricted_seller_commissions('2026-12-01','2026-12-31'); RAISE EXCEPTION 'FALLO RPC perfil normal'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM public.customers) THEN RAISE EXCEPTION 'FALLO vendedor normal'; END IF;
 RAISE NOTICE 'PASS: vendedor normal intacto';
END $$;
RESET ROLE;
ROLLBACK;
