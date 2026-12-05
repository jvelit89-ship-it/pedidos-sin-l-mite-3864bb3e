-- Gratuitous agreement releases use zero-value entitlements, not payment vouchers.
ALTER TABLE public.maquila_agreements DROP CONSTRAINT maquila_agreements_unit_price_check;
ALTER TABLE public.maquila_agreements ADD CONSTRAINT maquila_agreements_unit_price_check CHECK(unit_price>=0 AND (unit_price>0 OR (commission_seller_id IS NULL AND commission_driver_mode='none' AND commission_driver_id IS NULL)));
ALTER TABLE public.maquila_purchases ALTER COLUMN voucher DROP NOT NULL,ALTER COLUMN voucher_mime DROP NOT NULL,ALTER COLUMN voucher_hash DROP NOT NULL;
ALTER TABLE public.maquila_purchases ADD CONSTRAINT maquila_voucher_or_free CHECK((amount=0 AND unit_price=0 AND voucher IS NULL AND voucher_mime IS NULL AND voucher_hash IS NULL AND status='approved' AND commission_seller_id IS NULL) OR (amount>0 AND unit_price>0 AND voucher IS NOT NULL AND voucher_mime IS NOT NULL AND voucher_hash IS NOT NULL));
CREATE OR REPLACE FUNCTION public.maquila_edit_validate(p_company uuid,p_agreement uuid,p_data jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements; cust uuid:=(p_data->>'customer_id')::uuid; prod uuid:=(p_data->>'product_id')::uuid; seller uuid:=(p_data->>'seller_id')::uuid; driver uuid:=(p_data->>'driver_id')::uuid; mode text:=p_data->>'driver_mode'; units int:=(p_data->>'units')::int; price numeric:=(p_data->>'price')::numeric; starts date:=(p_data->>'start')::date; ends date:=(p_data->>'end')::date;
BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=p_agreement AND company_id=p_company;
 IF NOT FOUND THEN RAISE EXCEPTION 'Convenio no disponible';END IF;
 IF units IS NULL OR units NOT BETWEEN 1 AND 100000 OR price IS NULL OR price<0 OR price<>round(price,2) OR starts IS NULL OR (ends IS NOT NULL AND ends<starts) OR jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Condiciones inválidas';END IF;
 IF cust IS NULL OR NOT EXISTS(SELECT 1 FROM customers WHERE id=cust AND company_id=p_company AND document_id=p_data->>'document') THEN RAISE EXCEPTION 'Documento de cliente no disponible';END IF;
 IF EXISTS(SELECT 1 FROM maquila_agreements WHERE company_id=p_company AND customer_id=cust AND id<>a.id) THEN RAISE EXCEPTION 'El cliente ya tiene un convenio';END IF;
 IF prod IS NULL OR NOT EXISTS(SELECT 1 FROM products WHERE id=prod AND company_id=p_company) THEN RAISE EXCEPTION 'Producto no disponible';END IF;
 IF (cust IS DISTINCT FROM a.customer_id) AND (EXISTS(SELECT 1 FROM maquila_purchases WHERE agreement_id=a.id) OR EXISTS(SELECT 1 FROM maquila_deliveries WHERE agreement_id=a.id)) THEN RAISE EXCEPTION 'El convenio ya tiene compras o entregas. No se puede transferir el convenio a otro cliente con historial de compras. Conserva el convenio y crea uno para la otra ficha.';END IF;
 IF price=0 AND (seller IS NOT NULL OR mode IS DISTINCT FROM 'none' OR driver IS NOT NULL) THEN RAISE EXCEPTION 'Un convenio gratuito no genera comisiones';END IF;
 IF mode IS NULL OR mode NOT IN ('actual','none','named') OR ((mode='named') IS DISTINCT FROM (driver IS NOT NULL)) THEN RAISE EXCEPTION 'Comisión de reparto inválida';END IF;
 IF seller IS DISTINCT FROM a.commission_seller_id AND seller IS NOT NULL AND NOT EXISTS(SELECT 1 FROM vendedores WHERE id=seller AND company_id=p_company AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')) THEN RAISE EXCEPTION 'Vendedor no disponible';END IF;
 IF (driver IS DISTINCT FROM a.commission_driver_id OR mode IS DISTINCT FROM a.commission_driver_mode) AND driver IS NOT NULL AND NOT EXISTS(SELECT 1 FROM repartidores WHERE id=driver AND company_id=p_company AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')) THEN RAISE EXCEPTION 'Repartidor no disponible';END IF;
 IF cust IS DISTINCT FROM a.customer_id AND nullif(p_data->>'access_hash','') IS NULL THEN RAISE EXCEPTION 'Asigna un nuevo código privado al cambiar el cliente';END IF;
END $$;
CREATE OR REPLACE FUNCTION public.maquila_edit_issue(p_actor uuid,p_agreement uuid,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; mail text; sender text; a public.maquila_agreements; cust uuid; doc text:=p_data->>'document'; private_code text:=nullif(p_data->>'private_code',''); payload jsonb; b bytea; code text; challenge uuid;
BEGIN
 SELECT p.company_id,u.email INTO c,mail FROM profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_actor AND u.email_confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL OR mail IS NULL THEN RAISE EXCEPTION 'Acceso administrativo requerido';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 SELECT * INTO a FROM maquila_agreements WHERE id=p_agreement AND company_id=c FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Convenio no disponible';END IF;
 IF coalesce(doc,'') !~ '^([0-9]{8}|[0-9]{11})$' THEN RAISE EXCEPTION 'DNI o RUC inválido';END IF;
 SELECT id INTO cust FROM customers WHERE company_id=c AND document_id=doc LIMIT 1;
 IF cust IS NULL THEN RAISE EXCEPTION 'El DNI/RUC % no está registrado en Clientes. Corrige primero la ficha del cliente, o utiliza su documento registrado.',doc;END IF;
 IF (SELECT count(*) FROM customers WHERE company_id=c AND document_id=doc)<>1 THEN RAISE EXCEPTION 'Documento duplicado en Clientes; corrige las fichas antes de continuar';END IF;
 IF private_code IS NOT NULL AND (length(private_code)<12 OR octet_length(private_code)>72) THEN RAISE EXCEPTION 'Código privado de 12 a 72 bytes';END IF;
 payload:=jsonb_build_object('customer_id',cust,'document',doc,'product_id',p_data->>'product_id','units',(p_data->>'units')::int,'price',(p_data->>'price')::numeric,'start',p_data->>'start','end',nullif(p_data->>'end',''),'active',p_data->'active','seller_id',p_data->>'seller_id','driver_mode',p_data->>'driver_mode','driver_id',p_data->>'driver_id','access_hash',CASE WHEN private_code IS NOT NULL THEN extensions.crypt(private_code,extensions.gen_salt('bf',10)) END);
 PERFORM maquila_edit_validate(c,a.id,payload);
 IF EXISTS(SELECT 1 FROM maquila_edit_challenges WHERE actor=p_actor AND created_at>now()-interval '60 seconds') OR (SELECT count(*) FROM maquila_edit_challenges WHERE actor=p_actor AND created_at>now()-interval '1 hour')>=5 THEN RAISE EXCEPTION 'Espera antes de solicitar otro código';END IF;
 UPDATE maquila_edit_challenges SET used=true,payload='{}' WHERE actor=p_actor AND NOT used;
 b:=extensions.gen_random_bytes(4);code:=lpad(((get_byte(b,0)::bigint*16777216+get_byte(b,1)*65536+get_byte(b,2)*256+get_byte(b,3))%1000000)::text,6,'0');
 INSERT INTO maquila_edit_challenges(actor,company_id,agreement_id,payload,fingerprint,code_hash) VALUES(p_actor,c,a.id,payload,md5((to_jsonb(a)-'failed_attempts'-'blocked_until')::text),extensions.crypt(code,extensions.gen_salt('bf',8))) RETURNING id INTO challenge;
 SELECT otp_from INTO sender FROM mirror_backup_config LIMIT 1;
 RETURN jsonb_build_object('id',challenge,'code',code,'email',mail,'sender',coalesce(sender,'INSANMA <onboarding@resend.dev>'));
END $$;
CREATE OR REPLACE FUNCTION public.maquila_submit(p_token text,p_id uuid,p_ref text,p_mime text,p_data text,p_expected_units int,p_expected_price numeric) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); b bytea; w date; weekly_units bigint; minimum_units bigint; BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 IF (public.maquila_session(p_token)).id IS DISTINCT FROM a.id THEN RAISE EXCEPTION 'Sesión inválida'; END IF;
 IF EXISTS(SELECT 1 FROM maquila_purchases WHERE id=p_id AND agreement_id=a.id) THEN RETURN p_id; END IF;
 IF a.unit_price=0 THEN RAISE EXCEPTION 'Usa la solicitud gratuita, sin voucher';END IF;
 IF NOT maquila_valid(a) THEN RAISE EXCEPTION 'Convenio fuera de vigencia'; END IF;
 IF p_expected_price IS DISTINCT FROM a.unit_price THEN RAISE EXCEPTION 'Las condiciones cambiaron. Actualiza tu convenio antes de enviar el voucher'; END IF;
 IF coalesce(length(trim(p_ref)),0) NOT BETWEEN 3 AND 100 OR coalesce(length(p_data),0) NOT BETWEEN 16 AND 7000000 OR coalesce(p_mime,'') NOT IN ('application/pdf','image/jpeg','image/png') THEN RAISE EXCEPTION 'Voucher inválido'; END IF;
 b:=decode(p_data,'base64');
 IF octet_length(b)>5242880 OR NOT ((p_mime='application/pdf' AND substring(b FROM 1 FOR 5)=decode('255044462d','hex')) OR (p_mime='image/jpeg' AND substring(b FROM 1 FOR 3)=decode('ffd8ff','hex')) OR (p_mime='image/png' AND substring(b FROM 1 FOR 8)=decode('89504e470d0a1a0a','hex'))) THEN RAISE EXCEPTION 'Formato de voucher inválido'; END IF;
 w:=date_trunc('week',now() AT TIME ZONE 'America/Lima')::date;
 SELECT coalesce(sum(units),0) INTO weekly_units FROM public.maquila_purchases WHERE agreement_id=a.id AND product_id=a.product_id AND week_start=w AND status IN ('pending','approved');
 minimum_units:=greatest(1,a.units-weekly_units);
 IF p_expected_units IS NULL OR p_expected_units<minimum_units OR p_expected_units>100000 THEN
  RAISE EXCEPTION 'Cantidad inválida. Compra mínima disponible: % unidades (máximo técnico por operación: 100000)',minimum_units;
 END IF;
 IF EXISTS(SELECT 1 FROM public.maquila_purchases WHERE lower(trim(payment_ref))=lower(trim(p_ref)) AND status IN ('pending','approved')) THEN RAISE EXCEPTION 'Número de operación ya registrado o pendiente de revisión';END IF;
 INSERT INTO maquila_purchases(id,agreement_id,week_start,units,unit_price,amount,payment_ref,voucher,voucher_mime,voucher_hash) VALUES(p_id,a.id,w,p_expected_units,a.unit_price,p_expected_units*a.unit_price,trim(p_ref),b,p_mime,extensions.digest(b,'sha256'));
 RETURN p_id; END $$;
CREATE OR REPLACE FUNCTION public.maquila_schedule_at(p_token text,p_id uuid,p_purchase uuid,p_units int,p_day date,p_time time) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); m public.maquila_purchases; p public.customer_prepaid_packages; c public.customers; o uuid; remaining int; reserved int; local_now timestamp:=clock_timestamp() AT TIME ZONE 'America/Lima';
BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 IF (public.maquila_session(p_token)).id IS DISTINCT FROM a.id THEN RAISE EXCEPTION 'Sesión inválida'; END IF;
 SELECT order_id INTO o FROM maquila_deliveries WHERE id=p_id AND agreement_id=a.id;IF FOUND THEN RETURN o;END IF;
 IF p_day IS NULL OR p_time IS NULL OR p_day+p_time<local_now OR p_units IS NULL OR p_units<1 THEN RAISE EXCEPTION 'Selecciona cantidad y fecha/hora futuras';END IF;
 SELECT * INTO m FROM maquila_purchases WHERE id=p_purchase AND agreement_id=a.id AND status IN ('pending','approved') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Compra no disponible';END IF;
 IF m.amount=0 AND NOT maquila_valid(a) THEN RAISE EXCEPTION 'Convenio gratuito fuera de vigencia';END IF;
 IF m.status='pending' THEN
  IF NOT a.active THEN RAISE EXCEPTION 'Convenio suspendido';END IF;
  SELECT coalesce(sum(i.quantity),0) INTO reserved FROM maquila_deliveries d JOIN orders ord ON ord.id=d.order_id JOIN order_items i ON i.order_id=ord.id WHERE d.purchase_id=m.id AND ord.status<>'cancelled';
  remaining:=m.units-reserved;
 ELSE
  SELECT * INTO p FROM customer_prepaid_packages WHERE id=m.package_id AND company_id=a.company_id AND customer_id=a.customer_id AND product_id=m.product_id FOR UPDATE;
  IF p.id IS NULL OR NOT p.is_active OR (p.expires_at IS NOT NULL AND p.expires_at<local_now::date) THEN RAISE EXCEPTION 'Paquete no disponible';END IF;
  SELECT coalesce(sum(i.quantity),0) INTO reserved FROM order_items i JOIN orders ord ON ord.id=i.order_id WHERE i.prepaid_package_id=p.id AND ord.status NOT IN ('delivered','cancelled');
  remaining:=p.remaining_units-reserved;
 END IF;
 IF p_units>remaining THEN RAISE EXCEPTION 'Saldo disponible insuficiente';END IF;
 SELECT * INTO c FROM customers WHERE id=a.customer_id AND company_id=a.company_id;
 INSERT INTO orders(company_id,customer_id,customer_name,delivery_address,customer_latitude,customer_longitude,total,status,delivery_date,notes,order_source,is_factory_direct,document_number,document_type)
 VALUES(a.company_id,c.id,c.name,c.address,c.latitude,c.longitude,0,'pending',p_day,'Maquila · entrega solicitada '||to_char(p_day+p_time,'DD/MM/YYYY HH24:MI')||' (hora Lima) · '||CASE WHEN m.status='pending' THEN 'Voucher pendiente de validación' WHEN m.amount=0 THEN 'Entrega gratuita · sin comisiones' ELSE 'Prepago confirmado' END,'maquila',false,c.document_id,CASE WHEN length(c.document_id)=8 THEN 'dni' ELSE 'ruc' END) RETURNING id INTO o;
 INSERT INTO maquila_deliveries(id,agreement_id,order_id,purchase_id,requested_time) VALUES(p_id,a.id,o,m.id,p_time);
 IF m.amount=0 THEN UPDATE orders SET maquila_driver_mode='none',maquila_driver_id=NULL WHERE id=o;END IF;
 INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id,prepaid_package_id) VALUES(o,m.product_id,(SELECT name FROM products WHERE id=m.product_id),p_units,m.unit_price,0,a.company_id,m.package_id);
 RETURN o;END $$;
CREATE OR REPLACE FUNCTION public.maquila_guard_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
 IF OLD.order_source IS DISTINCT FROM 'maquila' AND NEW.order_source='maquila' THEN RAISE EXCEPTION 'No se puede convertir un pedido existente en maquila';END IF;
 IF OLD.order_source='maquila' THEN NEW.order_source:='maquila';NEW.vendedor_id:=NULL;NEW.vendedor_name:=NULL;END IF;
 NEW.maquila_driver_mode:=OLD.maquila_driver_mode;NEW.maquila_driver_id:=OLD.maquila_driver_id;
 IF OLD.order_source='maquila' AND EXISTS(SELECT 1 FROM maquila_deliveries d JOIN maquila_purchases m ON m.id=d.purchase_id WHERE d.order_id=OLD.id AND m.amount=0) THEN NEW.maquila_driver_mode:='none';NEW.maquila_driver_id:=NULL;END IF;
 ELSE
 NEW.maquila_driver_mode:='actual';NEW.maquila_driver_id:=NULL;
 IF NEW.order_source='maquila' THEN
 NEW.vendedor_id:=NULL;NEW.vendedor_name:=NULL;
 SELECT commission_driver_mode,commission_driver_id INTO NEW.maquila_driver_mode,NEW.maquila_driver_id FROM maquila_agreements WHERE company_id=NEW.company_id AND customer_id=NEW.customer_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Convenio de maquila no disponible';END IF;
 END IF;
 END IF;RETURN NEW;END $$;
CREATE OR REPLACE FUNCTION public.maquila_delete_check(p_agreement uuid,p_company uuid,p_test boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements; purchases int; orders_count int; fiscal_count int; fingerprint text;
BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=p_agreement AND company_id=p_company;
 IF NOT FOUND THEN RAISE EXCEPTION 'Convenio no disponible';END IF;
 SELECT count(*) INTO purchases FROM maquila_purchases WHERE agreement_id=a.id;
 SELECT count(*) INTO orders_count FROM maquila_deliveries WHERE agreement_id=a.id;
 SELECT count(*) INTO fiscal_count FROM maquila_invoices i JOIN maquila_purchases m ON m.id=i.purchase_id WHERE m.agreement_id=a.id;
 IF NOT p_test AND (purchases>0 OR orders_count>0) THEN RAISE EXCEPTION 'El convenio tiene historial. Deshabilítalo para conservar compras y entregas. Solo las pruebas pueden limpiarse.';END IF;
 IF EXISTS(SELECT 1 FROM maquila_deliveries d JOIN orders o ON o.id=d.order_id WHERE d.agreement_id=a.id AND (o.status NOT IN ('pending','cancelled') OR o.company_id<>a.company_id OR o.customer_id<>a.customer_id OR o.order_source<>'maquila' OR o.total<>0)) THEN RAISE EXCEPTION 'Existen pedidos despachados o movimientos no aptos para limpieza';END IF;
 IF EXISTS(SELECT 1 FROM maquila_deliveries d WHERE d.agreement_id=a.id AND (EXISTS(SELECT 1 FROM prepaid_package_usages u WHERE u.order_id=d.order_id) OR EXISTS(SELECT 1 FROM stock_movements s WHERE s.reference_id=d.order_id) OR EXISTS(SELECT 1 FROM invoice_requests r WHERE r.order_id=d.order_id) OR EXISTS(SELECT 1 FROM segurfact_emissions e WHERE e.order_id=d.order_id))) THEN RAISE EXCEPTION 'Existen entregas, movimientos de stock o comprobantes vinculados a pedidos';END IF;
 IF EXISTS(SELECT 1 FROM maquila_purchases m JOIN customer_prepaid_packages p ON p.id=m.package_id WHERE m.agreement_id=a.id AND (p.remaining_units<>p.total_units OR p.company_id<>a.company_id OR p.customer_id<>a.customer_id OR m.commission_seller_id IS NOT NULL OR p.vendedor_id IS NOT NULL OR EXISTS(SELECT 1 FROM prepaid_package_usages u WHERE u.package_id=p.id) OR EXISTS(SELECT 1 FROM order_items i WHERE i.prepaid_package_id=p.id AND NOT EXISTS(SELECT 1 FROM maquila_deliveries d WHERE d.order_id=i.order_id AND d.agreement_id=a.id)))) THEN RAISE EXCEPTION 'El prepago tiene consumo, comisiones o pedidos externos';END IF;
 IF EXISTS(SELECT 1 FROM maquila_purchases m LEFT JOIN maquila_invoices i ON i.purchase_id=m.id WHERE m.agreement_id=a.id AND ((m.status='approved' AND m.amount>0) OR i.purchase_id IS NOT NULL) AND (i.status IS DISTINCT FROM 'linked' OR i.external_id IS NULL OR NOT (coalesce(i.sunat_state,'')='11' OR EXISTS(SELECT 1 FROM segurfact_events e WHERE e.external_id=i.external_id AND e.state='11')))) THEN RAISE EXCEPTION 'Primero anula el comprobante en Segurfact y verifica que el estado anulado se sincronice. No se eliminó nada.';END IF;
 SELECT md5(jsonb_build_object('agreement',to_jsonb(a)-'access_hash'-'failed_attempts'-'blocked_until','purchases',(SELECT coalesce(jsonb_agg(to_jsonb(m)-'voucher' ORDER BY m.id),'[]') FROM maquila_purchases m WHERE agreement_id=a.id),'deliveries',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'status',o.status,'updated_at',o.updated_at) ORDER BY o.id),'[]') FROM maquila_deliveries d JOIN orders o ON o.id=d.order_id WHERE d.agreement_id=a.id))::text) INTO fingerprint;
 RETURN jsonb_build_object('purchases',purchases,'orders',orders_count,'fiscal',fiscal_count,'fingerprint',fingerprint);
END $$;
CREATE FUNCTION public.maquila_request_free(p_token text,p_id uuid,p_units int) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); pkg uuid;
BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 IF (public.maquila_session(p_token)).id IS DISTINCT FROM a.id THEN RAISE EXCEPTION 'Sesión inválida';END IF;
 IF EXISTS(SELECT 1 FROM maquila_purchases WHERE id=p_id AND agreement_id=a.id AND amount=0) THEN RETURN p_id;END IF;
 IF NOT maquila_valid(a) OR a.unit_price<>0 OR a.commission_seller_id IS NOT NULL OR a.commission_driver_mode<>'none' THEN RAISE EXCEPTION 'Convenio gratuito no disponible';END IF;
 IF p_units IS NULL OR p_units NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'Cantidad inválida';END IF;
 INSERT INTO customer_prepaid_packages(company_id,customer_id,product_id,total_units,remaining_units,unit_price,amount_paid,is_active,notes,vendedor_id)
 VALUES(a.company_id,a.customer_id,a.product_id,p_units,p_units,0,0,true,'Maquila gratuita - sin cobro ni comisión',NULL) RETURNING id INTO pkg;
 INSERT INTO maquila_purchases(id,agreement_id,week_start,units,unit_price,amount,payment_ref,voucher,voucher_mime,voucher_hash,status,package_id,reviewed_at,review_note)
 VALUES(p_id,a.id,date_trunc('week',now() AT TIME ZONE 'America/Lima')::date,p_units,0,0,'GRATUITO-'||p_id,NULL,NULL,NULL,'approved',pkg,now(),'Solicitud gratuita; sin voucher ni ingreso');
 RETURN p_id;
END $$;
REVOKE ALL ON FUNCTION public.maquila_request_free(text,uuid,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_request_free(text,uuid,int) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
