-- All existing agreement edits require a scoped, one-time authorization.
CREATE TABLE public.maquila_edit_challenges(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor uuid NOT NULL,company_id uuid NOT NULL,
 agreement_id uuid NOT NULL,payload jsonb NOT NULL,fingerprint text NOT NULL,
 code_hash text NOT NULL,attempts int NOT NULL DEFAULT 0,used boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes');
ALTER TABLE public.maquila_edit_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maquila_edit_challenges FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.maquila_edit_validate(p_company uuid,p_agreement uuid,p_data jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements; cust uuid:=(p_data->>'customer_id')::uuid; prod uuid:=(p_data->>'product_id')::uuid; seller uuid:=(p_data->>'seller_id')::uuid; driver uuid:=(p_data->>'driver_id')::uuid; mode text:=p_data->>'driver_mode'; units int:=(p_data->>'units')::int; price numeric:=(p_data->>'price')::numeric; starts date:=(p_data->>'start')::date; ends date:=(p_data->>'end')::date;
BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=p_agreement AND company_id=p_company;
 IF NOT FOUND THEN RAISE EXCEPTION 'Convenio no disponible';END IF;
 IF units IS NULL OR units NOT BETWEEN 1 AND 100000 OR price IS NULL OR price<=0 OR price<>round(price,2) OR starts IS NULL OR (ends IS NOT NULL AND ends<starts) OR jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Condiciones inválidas';END IF;
 IF cust IS NULL OR NOT EXISTS(SELECT 1 FROM customers WHERE id=cust AND company_id=p_company AND document_id=p_data->>'document') THEN RAISE EXCEPTION 'Documento de cliente no disponible';END IF;
 IF EXISTS(SELECT 1 FROM maquila_agreements WHERE company_id=p_company AND customer_id=cust AND id<>a.id) THEN RAISE EXCEPTION 'El cliente ya tiene un convenio';END IF;
 IF prod IS NULL OR NOT EXISTS(SELECT 1 FROM products WHERE id=prod AND company_id=p_company) THEN RAISE EXCEPTION 'Producto no disponible';END IF;
 IF (cust IS DISTINCT FROM a.customer_id) AND (EXISTS(SELECT 1 FROM maquila_purchases WHERE agreement_id=a.id) OR EXISTS(SELECT 1 FROM maquila_deliveries WHERE agreement_id=a.id)) THEN RAISE EXCEPTION 'El convenio ya tiene compras o entregas. No se puede transferir el convenio a otro cliente con historial de compras. Conserva el convenio y crea uno para la otra ficha.';END IF;
 IF mode IS NULL OR mode NOT IN ('actual','none','named') OR ((mode='named') IS DISTINCT FROM (driver IS NOT NULL)) THEN RAISE EXCEPTION 'Comisión de reparto inválida';END IF;
 IF seller IS DISTINCT FROM a.commission_seller_id AND seller IS NOT NULL AND NOT EXISTS(SELECT 1 FROM vendedores WHERE id=seller AND company_id=p_company AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')) THEN RAISE EXCEPTION 'Vendedor no disponible';END IF;
 IF (driver IS DISTINCT FROM a.commission_driver_id OR mode IS DISTINCT FROM a.commission_driver_mode) AND driver IS NOT NULL AND NOT EXISTS(SELECT 1 FROM repartidores WHERE id=driver AND company_id=p_company AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')) THEN RAISE EXCEPTION 'Repartidor no disponible';END IF;
 IF cust IS DISTINCT FROM a.customer_id AND nullif(p_data->>'access_hash','') IS NULL THEN RAISE EXCEPTION 'Asigna un nuevo código privado al cambiar el cliente';END IF;
END $$;
CREATE FUNCTION public.maquila_edit_issue(p_actor uuid,p_agreement uuid,p_data jsonb) RETURNS jsonb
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
 IF cust IS NULL OR (SELECT count(*) FROM customers WHERE company_id=c AND document_id=doc)<>1 THEN RAISE EXCEPTION 'Selecciona un DNI/RUC único registrado en Clientes';END IF;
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
CREATE FUNCTION public.maquila_edit_confirm(p_actor uuid,p_challenge uuid,p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid;t public.maquila_edit_challenges;a public.maquila_agreements;d jsonb; changed_commission boolean;
BEGIN
 SELECT p.company_id INTO c FROM profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_actor AND u.email_confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL THEN RAISE EXCEPTION 'No autorizado';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 SELECT * INTO t FROM maquila_edit_challenges WHERE id=p_challenge AND actor=p_actor AND company_id=c FOR UPDATE;
 IF NOT FOUND OR t.used OR t.attempts>=5 OR t.expires_at<=now() THEN RETURN jsonb_build_object('error','Código vencido o utilizado');END IF;
 IF coalesce(p_code,'') !~ '^[0-9]{6}$' OR extensions.crypt(p_code,t.code_hash) IS DISTINCT FROM t.code_hash THEN UPDATE maquila_edit_challenges SET attempts=attempts+1,used=(attempts+1>=5),payload=CASE WHEN attempts+1>=5 THEN '{}'::jsonb ELSE payload END WHERE id=t.id;RETURN jsonb_build_object('error','Código incorrecto');END IF;
 SELECT * INTO a FROM maquila_agreements WHERE id=t.agreement_id AND company_id=c FOR UPDATE;
 IF NOT FOUND OR md5((to_jsonb(a)-'failed_attempts'-'blocked_until')::text) IS DISTINCT FROM t.fingerprint THEN RETURN jsonb_build_object('error','El convenio cambió. Solicita otro código.');END IF;
 d:=t.payload;PERFORM maquila_edit_validate(c,a.id,d);
 changed_commission:=(a.commission_seller_id,a.commission_driver_mode,a.commission_driver_id) IS DISTINCT FROM ((d->>'seller_id')::uuid,d->>'driver_mode',(d->>'driver_id')::uuid);
 UPDATE maquila_agreements SET customer_id=(d->>'customer_id')::uuid,product_id=(d->>'product_id')::uuid,units=(d->>'units')::int,unit_price=(d->>'price')::numeric,starts_on=(d->>'start')::date,ends_on=(d->>'end')::date,active=(d->>'active')::boolean,access_hash=coalesce(d->>'access_hash',a.access_hash),failed_attempts=CASE WHEN d->>'access_hash' IS NOT NULL THEN 0 ELSE a.failed_attempts END,blocked_until=CASE WHEN d->>'access_hash' IS NOT NULL THEN NULL ELSE a.blocked_until END,commission_seller_id=(d->>'seller_id')::uuid,commission_driver_mode=d->>'driver_mode',commission_driver_id=(d->>'driver_id')::uuid,commission_version=a.commission_version+1 WHERE id=a.id;
 DELETE FROM maquila_sessions WHERE agreement_id=a.id;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a.id,p_actor,'terms',(d-'access_hash')||jsonb_build_object('old_customer',a.customer_id,'old_product',a.product_id,'old_units',a.units,'old_price',a.unit_price,'credential_changed',d->>'access_hash' IS NOT NULL,'otp_verified',true));
 IF changed_commission THEN INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a.id,p_actor,'commissions',jsonb_build_object('old_seller',a.commission_seller_id,'new_seller',d->>'seller_id','old_mode',a.commission_driver_mode,'new_mode',d->>'driver_mode','old_driver',a.commission_driver_id,'new_driver',d->>'driver_id','otp_verified',true));END IF;
 UPDATE maquila_edit_challenges SET used=true,payload='{}' WHERE id=t.id;
 RETURN jsonb_build_object('success',true);
END $$;
REVOKE ALL ON FUNCTION public.maquila_edit_validate(uuid,uuid,jsonb),public.maquila_edit_issue(uuid,uuid,jsonb),public.maquila_edit_confirm(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_edit_issue(uuid,uuid,jsonb),public.maquila_edit_confirm(uuid,uuid,text) TO service_role;
DO $$ DECLARE s text;BEGIN SELECT pg_get_functiondef('public.maquila_admin_list()'::regprocedure) INTO s;
 IF position('SELECT a.id,a.units' IN s)=0 THEN RAISE EXCEPTION 'Unexpected agreement list';END IF;
 EXECUTE replace(s,'SELECT a.id,a.units','SELECT a.id,a.product_id,a.units');
END $$;
CREATE OR REPLACE FUNCTION public.maquila_admin_save(p_id uuid,p_ruc text,p_product uuid,p_units int,p_price numeric,p_start date,p_end date,p_active boolean,p_code text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); cust uuid; a uuid; BEGIN
 IF p_units IS NULL OR p_units NOT BETWEEN 1 AND 100000 OR p_price IS NULL OR p_price<=0 OR p_price<>round(p_price,2) OR p_start IS NULL OR p_active IS NULL OR (p_end IS NOT NULL AND p_end<p_start) THEN RAISE EXCEPTION 'Condiciones inválidas'; END IF;
 IF nullif(p_code,'') IS NOT NULL AND (length(p_code)<12 OR octet_length(p_code)>72) THEN RAISE EXCEPTION 'Código de 12 a 72 bytes'; END IF;
 IF p_id IS NOT NULL THEN RAISE EXCEPTION 'Para editar un convenio, solicita autorización OTP'; END IF;
 IF p_id IS NULL THEN
 IF coalesce(p_ruc,'') !~ '^([0-9]{8}|[0-9]{11})$' THEN RAISE EXCEPTION 'Ingrese un DNI de 8 dígitos o RUC de 11 dígitos'; END IF;
 SELECT id INTO cust FROM customers WHERE company_id=c AND document_id=p_ruc LIMIT 1;
 IF cust IS NULL THEN RAISE EXCEPTION 'No se encontró el cliente. Regístrelo primero en Clientes'; END IF;
 IF (SELECT count(*) FROM customers WHERE company_id=c AND document_id=p_ruc)>1 THEN RAISE EXCEPTION 'Documento duplicado en Clientes; revise antes de crear el convenio'; END IF;
 IF NOT EXISTS(SELECT 1 FROM products WHERE id=p_product AND company_id=c) THEN RAISE EXCEPTION 'Producto inválido'; END IF;
 IF EXISTS(SELECT 1 FROM maquila_agreements WHERE company_id=c AND customer_id=cust) THEN RAISE EXCEPTION 'Ya existe convenio para este cliente'; END IF;
 INSERT INTO maquila_agreements(company_id,customer_id,product_id,units,unit_price,starts_on,ends_on,active,access_hash) VALUES(c,cust,p_product,p_units,p_price,p_start,p_end,p_active,CASE WHEN nullif(p_code,'') IS NOT NULL THEN extensions.crypt(p_code,extensions.gen_salt('bf',10)) END) RETURNING id INTO a;
 ELSE
 UPDATE maquila_agreements SET units=p_units,unit_price=p_price,starts_on=p_start,ends_on=p_end,active=p_active,access_hash=CASE WHEN nullif(p_code,'') IS NOT NULL THEN extensions.crypt(p_code,extensions.gen_salt('bf',10)) ELSE access_hash END,failed_attempts=CASE WHEN nullif(p_code,'') IS NOT NULL THEN 0 ELSE failed_attempts END,blocked_until=CASE WHEN nullif(p_code,'') IS NOT NULL THEN NULL ELSE blocked_until END WHERE id=p_id AND company_id=c RETURNING id INTO a;
 IF a IS NULL THEN RAISE EXCEPTION 'Convenio no disponible'; END IF;
 IF nullif(p_code,'') IS NOT NULL THEN DELETE FROM maquila_sessions WHERE agreement_id=a; END IF;
 END IF;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a,auth.uid(),'terms',jsonb_build_object('units',p_units,'price',p_price,'start',p_start,'end',p_end,'active',p_active,'credential_changed',nullif(p_code,'') IS NOT NULL)); RETURN a; END $$;
NOTIFY pgrst,'reload schema';


-- The product of each voucher is fixed at purchase time, independently of later edits.
ALTER TABLE public.maquila_purchases ADD COLUMN product_id uuid REFERENCES public.products(id);
UPDATE public.maquila_purchases m SET product_id=coalesce((SELECT p.product_id FROM customer_prepaid_packages p WHERE p.id=m.package_id),(SELECT i.product_id FROM maquila_invoices i WHERE i.purchase_id=m.id),a.product_id) FROM public.maquila_agreements a WHERE a.id=m.agreement_id;
ALTER TABLE public.maquila_purchases ALTER COLUMN product_id SET NOT NULL;
CREATE FUNCTION public.maquila_purchase_product_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN SELECT a.product_id INTO NEW.product_id FROM maquila_agreements a WHERE a.id=NEW.agreement_id;
 ELSIF NEW.product_id IS DISTINCT FROM OLD.product_id THEN RAISE EXCEPTION 'No se puede cambiar el producto de una compra existente';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER maquila_purchase_product_snapshot BEFORE INSERT OR UPDATE OF product_id ON public.maquila_purchases FOR EACH ROW EXECUTE FUNCTION public.maquila_purchase_product_snapshot();
REVOKE ALL ON FUNCTION public.maquila_purchase_product_snapshot() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.maquila_admin_review(p_id uuid,p_approve boolean,p_note text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); a public.maquila_agreements; m public.maquila_purchases; pkg uuid; BEGIN
 SELECT x.* INTO a FROM maquila_agreements x JOIN maquila_purchases y ON y.agreement_id=x.id WHERE y.id=p_id AND x.company_id=c FOR UPDATE OF x;
 IF a.id IS NULL THEN RAISE EXCEPTION 'Solicitud no disponible'; END IF;
 SELECT * INTO m FROM maquila_purchases WHERE id=p_id FOR UPDATE;
 IF m.status='approved' AND p_approve THEN RETURN m.package_id; END IF;
 IF m.status<>'pending' OR p_approve IS NULL OR coalesce(length(trim(p_note)),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Revisión inválida'; END IF;
 PERFORM 1 FROM orders o JOIN maquila_deliveries d ON d.order_id=o.id WHERE d.purchase_id=m.id ORDER BY o.id FOR UPDATE OF o;
 IF p_approve THEN
 IF EXISTS(SELECT 1 FROM maquila_purchases other JOIN maquila_agreements ag ON ag.id=other.agreement_id WHERE ag.company_id=c AND other.id<>m.id AND other.status='approved' AND lower(trim(other.payment_ref))=lower(trim(m.payment_ref))) THEN RAISE EXCEPTION 'Número de operación ya aprobado'; END IF;
 INSERT INTO customer_prepaid_packages(company_id,customer_id,product_id,total_units,remaining_units,unit_price,amount_paid,is_active,notes,vendedor_id) VALUES(c,a.customer_id,m.product_id,m.units,m.units,m.unit_price,m.amount,true,'Maquila web - pago verificado '||m.payment_ref,m.commission_seller_id) RETURNING id INTO pkg;
 END IF;
 UPDATE maquila_purchases SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,package_id=pkg,reviewed_at=now(),reviewed_by=auth.uid(),review_note=trim(p_note) WHERE id=m.id;
 IF p_approve THEN
 UPDATE order_items i SET prepaid_package_id=pkg FROM maquila_deliveries d JOIN orders o ON o.id=d.order_id WHERE d.purchase_id=m.id AND i.order_id=o.id AND o.status<>'cancelled' AND i.prepaid_package_id IS NULL;
 UPDATE orders o SET notes=replace(coalesce(o.notes,''),'Voucher pendiente de validación','Prepago confirmado') FROM maquila_deliveries d WHERE d.purchase_id=m.id AND d.order_id=o.id AND o.status<>'cancelled';
 ELSE
 UPDATE orders o SET status='cancelled',notes=coalesce(o.notes,'')||' · Voucher rechazado' FROM maquila_deliveries d WHERE d.purchase_id=m.id AND d.order_id=o.id AND o.status<>'cancelled';
 END IF;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a.id,auth.uid(),CASE WHEN p_approve THEN 'approve' ELSE 'reject' END,jsonb_build_object('purchase',m.id,'package',pkg)); RETURN pkg; END $$;
CREATE OR REPLACE FUNCTION public.maquila_schedule_at(p_token text,p_id uuid,p_purchase uuid,p_units int,p_day date,p_time time) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); m public.maquila_purchases; p public.customer_prepaid_packages; c public.customers; o uuid; remaining int; reserved int; local_now timestamp:=clock_timestamp() AT TIME ZONE 'America/Lima';
BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 IF (public.maquila_session(p_token)).id IS DISTINCT FROM a.id THEN RAISE EXCEPTION 'Sesión inválida'; END IF;
 SELECT order_id INTO o FROM maquila_deliveries WHERE id=p_id AND agreement_id=a.id;IF FOUND THEN RETURN o;END IF;
 IF p_day IS NULL OR p_time IS NULL OR p_day+p_time<local_now OR p_units IS NULL OR p_units<1 THEN RAISE EXCEPTION 'Selecciona cantidad y fecha/hora futuras';END IF;
 SELECT * INTO m FROM maquila_purchases WHERE id=p_purchase AND agreement_id=a.id AND status IN ('pending','approved') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Compra no disponible';END IF;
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
 VALUES(a.company_id,c.id,c.name,c.address,c.latitude,c.longitude,0,'pending',p_day,'Maquila · entrega solicitada '||to_char(p_day+p_time,'DD/MM/YYYY HH24:MI')||' (hora Lima) · '||CASE WHEN m.status='pending' THEN 'Voucher pendiente de validación' ELSE 'Prepago confirmado' END,'maquila',false,c.document_id,CASE WHEN length(c.document_id)=8 THEN 'dni' ELSE 'ruc' END) RETURNING id INTO o;
 INSERT INTO maquila_deliveries(id,agreement_id,order_id,purchase_id,requested_time) VALUES(p_id,a.id,o,m.id,p_time);
 INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id,prepaid_package_id) VALUES(o,m.product_id,(SELECT name FROM products WHERE id=m.product_id),p_units,m.unit_price,0,a.company_id,m.package_id);
 RETURN o;END $$;
CREATE OR REPLACE FUNCTION public.maquila_item_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.maquila_purchases; a public.maquila_agreements; oid uuid;
BEGIN
 oid:=CASE WHEN TG_OP='DELETE' THEN OLD.order_id ELSE NEW.order_id END;
 SELECT p.* INTO m FROM maquila_deliveries d JOIN maquila_purchases p ON p.id=d.purchase_id WHERE d.order_id=oid;
 IF NOT FOUND THEN
  IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM maquila_deliveries WHERE order_id=OLD.order_id) THEN RAISE EXCEPTION 'No se puede transferir un retiro maquila';END IF;
  IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
 END IF;
 SELECT * INTO a FROM maquila_agreements WHERE id=m.agreement_id;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Anula el retiro para conservar su historial';END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.order_id,NEW.product_id,NEW.company_id,NEW.quantity,NEW.unit_price,NEW.total) IS DISTINCT FROM ROW(OLD.order_id,OLD.product_id,OLD.company_id,OLD.quantity,OLD.unit_price,OLD.total) THEN RAISE EXCEPTION 'No se pueden editar las condiciones de un retiro maquila';END IF;
  IF NEW.prepaid_package_id IS DISTINCT FROM OLD.prepaid_package_id AND NOT (OLD.prepaid_package_id IS NULL AND m.status='approved' AND NEW.prepaid_package_id=m.package_id AND m.package_id IS NOT NULL) THEN RAISE EXCEPTION 'Vinculación de prepago no permitida';END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM order_items WHERE order_id=oid) OR m.status='rejected' OR NEW.product_id<>m.product_id OR NEW.company_id<>a.company_id OR NEW.quantity<=0 OR NEW.quantity>m.units OR NEW.total<>0 OR NEW.unit_price<>m.unit_price OR NEW.prepaid_package_id IS DISTINCT FROM m.package_id THEN RAISE EXCEPTION 'Producto o importe de retiro no válido';END IF;
 END IF;
 RETURN NEW;END $$;
CREATE OR REPLACE FUNCTION public.maquila_invoice_enqueue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.status='approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
 INSERT INTO public.maquila_invoices(purchase_id,company_id,reference,fiscal_ruc,product_id,product_name,units,unit_price,amount)
 SELECT NEW.id,a.company_id,'MAQ-'||NEW.id,c.document_id,NEW.product_id,p.name,NEW.units,NEW.unit_price,NEW.amount
 FROM public.maquila_agreements a JOIN public.customers c ON c.id=a.customer_id AND c.company_id=a.company_id
 JOIN public.products p ON p.id=NEW.product_id AND p.company_id=a.company_id
 WHERE a.id=NEW.agreement_id
 ON CONFLICT(purchase_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.maquila_portal(p_token text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); BEGIN RETURN jsonb_build_object(
 'agreement',jsonb_build_object('id',a.id,'name',(SELECT name FROM customers WHERE id=a.customer_id),'product',(SELECT name FROM products WHERE id=a.product_id),'product_id',a.product_id,'units',a.units,'unit_price',a.unit_price,'starts_on',a.starts_on,'ends_on',a.ends_on,'active',a.active,'valid',maquila_valid(a),'week_start',date_trunc('week',now() AT TIME ZONE 'America/Lima')::date),
 'purchases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT m.id,m.week_start,m.units,m.unit_price,m.amount,m.status,m.submitted_at,m.review_note,m.package_id,m.product_id,pr.name AS product FROM maquila_purchases m JOIN products pr ON pr.id=m.product_id WHERE m.agreement_id=a.id) q),'[]'::jsonb),
 'packages',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at) FROM (
 SELECT coalesce(p.id,m.id) AS id,m.id AS purchase_id,m.status AS payment_status,m.units AS total_units,coalesce(p.remaining_units,m.units) AS remaining_units,CASE WHEN m.status='pending' THEN a.active ELSE coalesce(p.is_active,false) END AS is_active,m.submitted_at AS created_at,m.unit_price,m.product_id,(SELECT name FROM products WHERE id=m.product_id) AS product,
 CASE WHEN m.status='pending' THEN m.units-coalesce((SELECT sum(i.quantity) FROM maquila_deliveries d JOIN orders o ON o.id=d.order_id JOIN order_items i ON i.order_id=o.id WHERE d.purchase_id=m.id AND o.status<>'cancelled'),0)
 ELSE p.remaining_units-coalesce((SELECT sum(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.prepaid_package_id=p.id AND o.status NOT IN ('delivered','cancelled')),0) END AS available_units
 FROM maquila_purchases m LEFT JOIN customer_prepaid_packages p ON p.id=m.package_id WHERE m.agreement_id=a.id AND m.status IN ('pending','approved')) q),'[]'::jsonb),
 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT o.id,o.tracking_code,o.delivery_date,d.requested_time,o.delivered_at,o.status,o.created_at,m.status AS payment_status,(SELECT name FROM products WHERE id=m.product_id) AS product,sum(i.quantity) AS units FROM maquila_deliveries d JOIN maquila_purchases m ON m.id=d.purchase_id JOIN orders o ON o.id=d.order_id JOIN order_items i ON i.order_id=o.id WHERE d.agreement_id=a.id GROUP BY o.id,d.requested_time,m.status,m.product_id) q),'[]'::jsonb)); END $$;
CREATE OR REPLACE FUNCTION public.maquila_admin_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); BEGIN RETURN jsonb_build_object('agreements',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT a.id,a.product_id,a.units,a.unit_price,a.starts_on,a.ends_on,a.active,a.access_hash IS NOT NULL AS access_ready,maquila_valid(a) AS valid,x.name,x.document_id AS ruc,x.document_id AS document_number,CASE WHEN length(x.document_id)=8 THEN 'dni' ELSE 'ruc' END AS document_type,p.name AS product FROM maquila_agreements a JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=a.product_id WHERE a.company_id=c ORDER BY a.created_at DESC) q),'[]'::jsonb),
 'purchases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT m.id,m.agreement_id,m.week_start,m.units,m.unit_price,m.amount,m.payment_ref,m.status,m.submitted_at,m.review_note,m.product_id,x.name AS customer_name,x.document_id AS document_number,CASE WHEN length(x.document_id)=8 THEN 'dni' ELSE 'ruc' END AS document_type,p.name AS product,cp.remaining_units,cp.total_units,CASE WHEN cp.id IS NULL THEN NULL ELSE cp.remaining_units-coalesce((SELECT sum(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.prepaid_package_id=cp.id AND o.status NOT IN ('delivered','cancelled')),0) END AS available_units FROM maquila_purchases m JOIN maquila_agreements a ON a.id=m.agreement_id JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=m.product_id LEFT JOIN customer_prepaid_packages cp ON cp.id=m.package_id WHERE a.company_id=c) q),'[]'::jsonb), 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT o.id,o.tracking_code,o.delivery_date,d.requested_time,o.delivered_at,o.status,o.created_at,x.name AS customer_name,m.status AS payment_status,(SELECT name FROM products WHERE id=m.product_id) AS product,sum(i.quantity) AS units FROM maquila_deliveries d JOIN maquila_purchases m ON m.id=d.purchase_id JOIN maquila_agreements a ON a.id=d.agreement_id JOIN customers x ON x.id=a.customer_id JOIN orders o ON o.id=d.order_id JOIN order_items i ON i.order_id=o.id WHERE a.company_id=c GROUP BY o.id,x.name,d.requested_time,m.status,m.product_id) q),'[]'::jsonb), 'audit',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT t.action,t.details,t.created_at,x.name AS customer_name FROM maquila_audit t JOIN maquila_agreements a ON a.id=t.agreement_id JOIN customers x ON x.id=a.customer_id WHERE a.company_id=c ORDER BY t.created_at DESC LIMIT 100) q),'[]'::jsonb)); END $$;
CREATE OR REPLACE FUNCTION public.maquila_submit(p_token text,p_id uuid,p_ref text,p_mime text,p_data text,p_expected_units int,p_expected_price numeric) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); b bytea; w date; weekly_units bigint; minimum_units bigint; BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 IF (public.maquila_session(p_token)).id IS DISTINCT FROM a.id THEN RAISE EXCEPTION 'Sesión inválida'; END IF;
 IF EXISTS(SELECT 1 FROM maquila_purchases WHERE id=p_id AND agreement_id=a.id) THEN RETURN p_id; END IF;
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
REVOKE EXECUTE ON FUNCTION public.maquila_schedule(text,uuid,uuid,int,date) FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
