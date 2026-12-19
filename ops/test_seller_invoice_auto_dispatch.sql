BEGIN;
INSERT INTO public.companies(id,name) VALUES('00000000-0000-0000-0000-000000000001','PRUEBA DESPACHO');
INSERT INTO auth.users(id,email,role,raw_user_meta_data,raw_app_meta_data) VALUES
('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa31','dispatch-vendor@example.invalid','authenticated','{"name":"Vendedora prueba"}','{}'),
('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb31','dispatch-admin@example.invalid','authenticated','{"name":"Admin prueba"}','{}'),
('cccccccc-cccc-4ccc-cccc-cccccccccc31','dispatch-other@example.invalid','authenticated','{"name":"Otro vendedor"}','{}');
INSERT INTO public.vendedores(id,user_id,company_id,name,active,restricted_access) VALUES
('11111111-aaaa-4aaa-aaaa-aaaaaaaaaa31','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa31','00000000-0000-0000-0000-000000000001','Vendedora prueba',true,false),
('11111111-aaaa-4aaa-aaaa-aaaaaaaaaa32','cccccccc-cccc-4ccc-cccc-cccccccccc31','00000000-0000-0000-0000-000000000001','Otro vendedor',true,true);
INSERT INTO public.user_roles(user_id,role) VALUES('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb31','admin') ON CONFLICT DO NOTHING;
INSERT INTO public.repartidores(id,company_id,name,active) VALUES
('d5e5f622-ad57-4143-8fa0-e6e885028d07','00000000-0000-0000-0000-000000000001','Jose Vidal',true),
('3b50bf22-4033-4066-9819-40bc740c9795','00000000-0000-0000-0000-000000000001','Henry Palomino',true);
INSERT INTO public.customers(id,name,phone,address,document_id,company_id,vendedor_id,restricted_created_by) VALUES
('33333333-cccc-4ccc-cccc-cccccccccc31','Cliente propio','999900031','Calle propia','00000031','00000000-0000-0000-0000-000000000001','11111111-aaaa-4aaa-aaaa-aaaaaaaaaa31',NULL),
('33333333-cccc-4ccc-cccc-cccccccccc32','Cliente restringido','999900032','Calle nueva','00000032','00000000-0000-0000-0000-000000000001','11111111-aaaa-4aaa-aaaa-aaaaaaaaaa32','cccccccc-cccc-4ccc-cccc-cccccccccc31');
INSERT INTO public.products(id,name,sku,stock,price,commission_amount,company_id,product_type,category) VALUES
('e27d3036-9622-4f6a-a634-b457d3a4a46e','Agua','TEST-WATER',1000,7,.3,'00000000-0000-0000-0000-000000000001','final','Agua'),
('0dc66d2c-3650-458e-80d7-e9033920b5eb','Hielo 1Kg','TEST-ICE',1000,4,.2,'00000000-0000-0000-0000-000000000001','final',NULL);
-- Test a vendor with direct order access, and an attempted custom vehicle at insertion.
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa31","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
INSERT INTO public.orders(id,customer_id,customer_name,company_id,status,total,vendedor_id,vendedor_name,repartidor_id,repartidor_name,dispatch_assignment_mode)
 VALUES('55555555-eeee-4eee-eeee-eeeeeeeeee31','33333333-cccc-4ccc-cccc-cccccccccc31','Cliente propio','00000000-0000-0000-0000-000000000001','pending',7,'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa31','Vendedora prueba','3b50bf22-4033-4066-9819-40bc740c9795','Henry Palomino','manual');
INSERT INTO public.order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id) VALUES
('55555555-eeee-4eee-eeee-eeeeeeeeee31','e27d3036-9622-4f6a-a634-b457d3a4a46e','Agua',1,7,7,'00000000-0000-0000-0000-000000000001');
DO $$ BEGIN
 IF (SELECT repartidor_id FROM public.orders WHERE id='55555555-eeee-4eee-eeee-eeeeeeeeee31') IS DISTINCT FROM 'd5e5f622-ad57-4143-8fa0-e6e885028d07'::uuid THEN RAISE EXCEPTION 'FALLO agua'; END IF;
 BEGIN UPDATE public.orders SET repartidor_id='3b50bf22-4033-4066-9819-40bc740c9795' WHERE id='55555555-eeee-4eee-eeee-eeeeeeeeee31'; RAISE EXCEPTION 'FALLO cambio vendedor'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
INSERT INTO public.order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id) VALUES
('55555555-eeee-4eee-eeee-eeeeeeeeee31','0dc66d2c-3650-458e-80d7-e9033920b5eb','Hielo',1,4,4,'00000000-0000-0000-0000-000000000001');
DO $$ BEGIN
 IF (SELECT repartidor_id FROM public.orders WHERE id='55555555-eeee-4eee-eeee-eeeeeeeeee31') IS DISTINCT FROM '3b50bf22-4033-4066-9819-40bc740c9795'::uuid THEN RAISE EXCEPTION 'FALLO mixto'; END IF;
 RAISE NOTICE 'PASS: agua Jose; mixto Henry; vendedor no puede reasignar';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbb31","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
UPDATE public.orders SET repartidor_id='d5e5f622-ad57-4143-8fa0-e6e885028d07' WHERE id='55555555-eeee-4eee-eeee-eeeeeeeeee31';
DO $$ BEGIN
 IF (SELECT dispatch_assignment_mode FROM public.orders WHERE id='55555555-eeee-4eee-eeee-eeeeeeeeee31')<>'manual' THEN RAISE EXCEPTION 'FALLO override admin';END IF;
 RAISE NOTICE 'PASS: override administrativo';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"cccccccc-cccc-4ccc-cccc-cccccccccc31","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT public.restricted_create_order('33333333-cccc-4ccc-cccc-cccccccccc32','[{"product_id":"0dc66d2c-3650-458e-80d7-e9033920b5eb","quantity":2}]',(now() AT TIME ZONE 'America/Lima')::date,'test');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT repartidor_id FROM public.orders WHERE customer_id='33333333-cccc-4ccc-cccc-cccccccccc32') IS DISTINCT FROM '3b50bf22-4033-4066-9819-40bc740c9795'::uuid THEN RAISE EXCEPTION 'FALLO vendedor restringido hielo'; END IF;
 IF NOT public.segurfact_seller_order_allowed('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa31','55555555-eeee-4eee-eeee-eeeeeeeeee31') OR public.segurfact_seller_order_allowed('cccccccc-cccc-4ccc-cccc-cccccccccc31','55555555-eeee-4eee-eeee-eeeeeeeeee31') THEN RAISE EXCEPTION 'FALLO permiso factura por pedido'; END IF;
 IF public.segurfact_seller_lookup_allowed('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa31','55555555-eeee-4eee-eeee-eeeeeeeeee31') THEN RAISE EXCEPTION 'FALLO consulta fiscal pedido pendiente'; END IF;
 RAISE NOTICE 'PASS: hielo vendedor restringido; factura limitada a vendedor propietario';
END $$;
-- A synthetic delivered order tests fiscal uniqueness WITHOUT calling Segurfact.
SELECT set_config('request.jwt.claims','{}',true);
INSERT INTO public.orders(id,customer_id,customer_name,company_id,status,total,vendedor_id,vendedor_name,delivered_at)
 VALUES('55555555-eeee-4eee-eeee-eeeeeeeeee32','33333333-cccc-4ccc-cccc-cccccccccc31','Cliente propio','00000000-0000-0000-0000-000000000001','delivered',7,'11111111-aaaa-4aaa-aaaa-aaaaaaaaaa31','Vendedora prueba',now());
DO $$ DECLARE r uuid; s uuid; BEGIN
 r:=public.segurfact_request_order('55555555-eeee-4eee-eeee-eeeeeeeeee32','00000000-0000-0000-0000-000000000001','factura','ruc','00000000000','Cliente propio','Calle propia');
 s:=public.segurfact_request_order('55555555-eeee-4eee-eeee-eeeeeeeeee32','00000000-0000-0000-0000-000000000001','factura','ruc','00000000000','Cliente propio','Calle propia');
 IF r IS DISTINCT FROM s THEN RAISE EXCEPTION 'FALLO idempotencia'; END IF;
 BEGIN INSERT INTO public.invoice_requests(order_id,company_id,receipt_type,document_type,document_number,customer_name) VALUES('55555555-eeee-4eee-eeee-eeeeeeeeee32','00000000-0000-0000-0000-000000000001','boleta','dni','00000000','Prueba'); RAISE EXCEPTION 'FALLO duplicado'; EXCEPTION WHEN unique_violation THEN NULL; END;
 IF NOT public.segurfact_seller_lookup_allowed('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa31','55555555-eeee-4eee-eeee-eeeeeeeeee32') THEN RAISE EXCEPTION 'FALLO consulta fiscal entregado';END IF;
 IF public.segurfact_seller_lookup_allowed('cccccccc-cccc-4ccc-cccc-cccccccccc31','55555555-eeee-4eee-eeee-eeeeeeeeee32') THEN RAISE EXCEPTION 'FALLO consulta pedido ajeno';END IF;
 RAISE NOTICE 'PASS: una solicitud por pedido, misma referencia, no factura duplicada, RUC solo pedido propio entregado';
END $$;
ROLLBACK;
