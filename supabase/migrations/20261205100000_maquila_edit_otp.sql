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
 IF (cust IS DISTINCT FROM a.customer_id OR prod IS DISTINCT FROM a.product_id) AND (EXISTS(SELECT 1 FROM maquila_purchases WHERE agreement_id=a.id) OR EXISTS(SELECT 1 FROM maquila_deliveries WHERE agreement_id=a.id)) THEN RAISE EXCEPTION 'El convenio ya tiene compras o entregas. No se puede sustituir su cliente o producto sin separar el historial.';END IF;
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
