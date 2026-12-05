-- Separate commercial agreement, voucher queue and portal credentials.
CREATE TABLE public.maquila_agreements(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL REFERENCES companies(id),customer_id uuid NOT NULL REFERENCES customers(id),product_id uuid NOT NULL REFERENCES products(id),
 units int NOT NULL CHECK(units BETWEEN 1 AND 100000),unit_price numeric(12,2) NOT NULL CHECK(unit_price>0),starts_on date NOT NULL,ends_on date,active boolean NOT NULL DEFAULT true,
 access_hash text,failed_attempts int NOT NULL DEFAULT 0,blocked_until timestamptz,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends_on IS NULL OR ends_on>=starts_on),UNIQUE(company_id,customer_id));
CREATE TABLE public.maquila_sessions(token_hash bytea PRIMARY KEY,agreement_id uuid NOT NULL REFERENCES maquila_agreements(id),expires_at timestamptz NOT NULL);
CREATE TABLE public.maquila_purchases(
 id uuid PRIMARY KEY,agreement_id uuid NOT NULL REFERENCES maquila_agreements(id),week_start date NOT NULL,units int NOT NULL,unit_price numeric(12,2) NOT NULL,amount numeric(14,2) NOT NULL,
 payment_ref text NOT NULL,voucher bytea NOT NULL,voucher_mime text NOT NULL,voucher_hash bytea NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),package_id uuid UNIQUE REFERENCES customer_prepaid_packages(id),
 submitted_at timestamptz NOT NULL DEFAULT now(),reviewed_at timestamptz,reviewed_by uuid,review_note text);
CREATE UNIQUE INDEX maquila_payment_ref_once ON public.maquila_purchases(lower(trim(payment_ref))) WHERE status='approved';
CREATE UNIQUE INDEX maquila_week_once ON public.maquila_purchases(agreement_id,week_start) WHERE status IN ('pending','approved');
CREATE TABLE public.maquila_deliveries(id uuid PRIMARY KEY,agreement_id uuid NOT NULL REFERENCES maquila_agreements(id),order_id uuid NOT NULL UNIQUE REFERENCES orders(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.maquila_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,agreement_id uuid NOT NULL REFERENCES maquila_agreements(id),actor uuid,action text NOT NULL,details jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now());
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['maquila_agreements','maquila_sessions','maquila_purchases','maquila_deliveries','maquila_audit'] LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t); END LOOP; END $$;
CREATE FUNCTION public.maquila_admin_company() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; BEGIN SELECT p.company_id INTO c FROM profiles p JOIN user_roles r ON r.user_id=p.user_id WHERE p.user_id=auth.uid() AND r.role::text IN ('admin','superadmin') LIMIT 1; IF c IS NULL THEN RAISE EXCEPTION 'Acceso no autorizado' USING ERRCODE='42501'; END IF; RETURN c; END $$;
CREATE FUNCTION public.maquila_valid(a public.maquila_agreements) RETURNS boolean LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$ SELECT a.active AND a.starts_on<=(now() AT TIME ZONE 'America/Lima')::date AND (a.ends_on IS NULL OR a.ends_on>=(now() AT TIME ZONE 'America/Lima')::date) $$;
CREATE FUNCTION public.maquila_session(p_token text) RETURNS public.maquila_agreements LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements; BEGIN IF length(coalesce(p_token,''))<>64 THEN RAISE EXCEPTION 'Sesión inválida' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO a FROM maquila_sessions s JOIN maquila_agreements x ON x.id=s.agreement_id WHERE s.token_hash=extensions.digest(p_token,'sha256') AND s.expires_at>now();
 IF a.id IS NULL THEN RAISE EXCEPTION 'Sesión vencida' USING ERRCODE='42501'; END IF; RETURN a; END $$;
CREATE FUNCTION public.maquila_exists(p_ruc text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT EXISTS(SELECT 1 FROM maquila_agreements a JOIN customers c ON c.id=a.customer_id WHERE a.company_id='00000000-0000-0000-0000-000000000001' AND c.document_id=p_ruc) $$;
CREATE FUNCTION public.maquila_login(p_ruc text,p_code text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements; t text; BEGIN
 IF p_ruc !~ '^[0-9]{11}$' OR length(coalesce(p_code,'')) NOT BETWEEN 12 AND 72 OR octet_length(p_code)>72 THEN RETURN jsonb_build_object('error','Credenciales inválidas'); END IF;
 SELECT x.* INTO a FROM maquila_agreements x JOIN customers c ON c.id=x.customer_id WHERE x.company_id='00000000-0000-0000-0000-000000000001' AND c.document_id=p_ruc ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE OF x;
 IF a.id IS NULL OR a.access_hash IS NULL OR a.blocked_until>now() THEN RETURN jsonb_build_object('error','Acceso no disponible. Verifica tus datos o contacta a administración.'); END IF;
 IF extensions.crypt(p_code,a.access_hash) IS DISTINCT FROM a.access_hash THEN
 UPDATE maquila_agreements SET failed_attempts=CASE WHEN failed_attempts>=4 THEN 0 ELSE failed_attempts+1 END,blocked_until=CASE WHEN failed_attempts>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=a.id;
 RETURN jsonb_build_object('error','Credenciales inválidas'); END IF;
 UPDATE maquila_agreements SET failed_attempts=0,blocked_until=NULL WHERE id=a.id;
 DELETE FROM maquila_sessions WHERE agreement_id=a.id AND expires_at<=now();
 t:=encode(extensions.gen_random_bytes(32),'hex'); INSERT INTO maquila_sessions VALUES(extensions.digest(t,'sha256'),a.id,now()+interval '8 hours');
 RETURN jsonb_build_object('token',t); END $$;
CREATE FUNCTION public.maquila_logout(p_token text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$ DELETE FROM maquila_sessions WHERE token_hash=extensions.digest(p_token,'sha256') $$;
CREATE FUNCTION public.maquila_portal(p_token text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); BEGIN RETURN jsonb_build_object(
 'agreement',jsonb_build_object('id',a.id,'name',(SELECT name FROM customers WHERE id=a.customer_id),'product',(SELECT name FROM products WHERE id=a.product_id),'units',a.units,'unit_price',a.unit_price,'starts_on',a.starts_on,'ends_on',a.ends_on,'active',a.active,'valid',maquila_valid(a),'week_start',date_trunc('week',now() AT TIME ZONE 'America/Lima')::date),
 'purchases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT id,week_start,units,unit_price,amount,status,submitted_at,review_note,package_id FROM maquila_purchases WHERE agreement_id=a.id) q),'[]'::jsonb),
 'packages',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at) FROM (SELECT p.id,p.total_units,p.remaining_units,p.is_active,p.created_at,p.unit_price,p.remaining_units-coalesce((SELECT sum(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.prepaid_package_id=p.id AND o.status NOT IN ('delivered','cancelled')),0) AS available_units FROM customer_prepaid_packages p JOIN maquila_purchases m ON m.package_id=p.id WHERE m.agreement_id=a.id AND m.status='approved') q),'[]'::jsonb),
 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT o.id,o.tracking_code,o.delivery_date,o.delivered_at,o.status,o.created_at,sum(i.quantity) AS units FROM maquila_purchases m JOIN order_items i ON i.prepaid_package_id=m.package_id JOIN orders o ON o.id=i.order_id WHERE m.agreement_id=a.id AND m.status='approved' GROUP BY o.id) q),'[]'::jsonb)); END $$;
CREATE FUNCTION public.maquila_submit(p_token text,p_id uuid,p_ref text,p_mime text,p_data text,p_expected_units int,p_expected_price numeric) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); b bytea; w date; BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM maquila_purchases WHERE id=p_id AND agreement_id=a.id) THEN RETURN p_id; END IF;
 IF NOT maquila_valid(a) THEN RAISE EXCEPTION 'Convenio fuera de vigencia'; END IF;
 IF p_expected_units IS DISTINCT FROM a.units OR p_expected_price IS DISTINCT FROM a.unit_price THEN RAISE EXCEPTION 'Las condiciones cambiaron. Actualiza tu convenio antes de enviar el voucher'; END IF;
 IF coalesce(length(trim(p_ref)),0) NOT BETWEEN 3 AND 100 OR coalesce(length(p_data),0) NOT BETWEEN 16 AND 7000000 OR coalesce(p_mime,'') NOT IN ('application/pdf','image/jpeg','image/png') THEN RAISE EXCEPTION 'Voucher inválido'; END IF;
 b:=decode(p_data,'base64');
 IF octet_length(b)>5242880 OR NOT ((p_mime='application/pdf' AND substring(b FROM 1 FOR 5)=decode('255044462d','hex')) OR (p_mime='image/jpeg' AND substring(b FROM 1 FOR 3)=decode('ffd8ff','hex')) OR (p_mime='image/png' AND substring(b FROM 1 FOR 8)=decode('89504e470d0a1a0a','hex'))) THEN RAISE EXCEPTION 'Formato de voucher inválido'; END IF;
 w:=date_trunc('week',now() AT TIME ZONE 'America/Lima')::date;
 INSERT INTO maquila_purchases(id,agreement_id,week_start,units,unit_price,amount,payment_ref,voucher,voucher_mime,voucher_hash) VALUES(p_id,a.id,w,a.units,a.unit_price,a.units*a.unit_price,trim(p_ref),b,p_mime,extensions.digest(b,'sha256'));
 RETURN p_id; END $$;
CREATE FUNCTION public.maquila_schedule(p_token text,p_id uuid,p_package uuid,p_units int,p_day date) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); p public.customer_prepaid_packages; c public.customers; o uuid; reserved int; BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 SELECT order_id INTO o FROM maquila_deliveries WHERE id=p_id AND agreement_id=a.id; IF FOUND THEN RETURN o; END IF;
 IF p_day IS NULL OR p_day<(now() AT TIME ZONE 'America/Lima')::date+1 OR p_units IS NULL OR p_units<1 THEN RAISE EXCEPTION 'Programa con al menos un día de anticipación'; END IF;
 SELECT pkg.* INTO p FROM customer_prepaid_packages pkg JOIN maquila_purchases m ON m.package_id=pkg.id WHERE pkg.id=p_package AND m.agreement_id=a.id AND m.status='approved' FOR UPDATE OF pkg;
 IF p.id IS NULL OR NOT p.is_active OR p.customer_id<>a.customer_id OR p.company_id<>a.company_id OR p.product_id<>a.product_id THEN RAISE EXCEPTION 'Paquete no disponible'; END IF;
 SELECT coalesce(sum(i.quantity),0) INTO reserved FROM order_items i JOIN orders ord ON ord.id=i.order_id WHERE i.prepaid_package_id=p.id AND ord.status NOT IN ('delivered','cancelled');
 IF p_units>p.remaining_units-reserved THEN RAISE EXCEPTION 'Saldo disponible insuficiente'; END IF;
 SELECT * INTO c FROM customers WHERE id=a.customer_id AND company_id=a.company_id;
 INSERT INTO orders(company_id,customer_id,customer_name,delivery_address,customer_latitude,customer_longitude,total,status,delivery_date,notes,order_source,is_factory_direct,document_number,document_type)
 VALUES(a.company_id,c.id,c.name,c.address,c.latitude,c.longitude,0,'pending',p_day,'Retiro prepago maquila - sin nuevo cobro','maquila',false,c.document_id,'ruc') RETURNING id INTO o;
 INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id,prepaid_package_id) VALUES(o,p.product_id,(SELECT name FROM products WHERE id=p.product_id),p_units,p.unit_price,0,p.company_id,p.id);
 INSERT INTO maquila_deliveries(id,agreement_id,order_id) VALUES(p_id,a.id,o); RETURN o; END $$;
CREATE FUNCTION public.maquila_admin_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); BEGIN RETURN jsonb_build_object('agreements',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT a.id,a.units,a.unit_price,a.starts_on,a.ends_on,a.active,a.access_hash IS NOT NULL AS access_ready,maquila_valid(a) AS valid,x.name,x.document_id AS ruc,p.name AS product FROM maquila_agreements a JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=a.product_id WHERE a.company_id=c ORDER BY a.created_at DESC) q),'[]'::jsonb),
 'purchases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT m.id,m.agreement_id,m.week_start,m.units,m.unit_price,m.amount,m.payment_ref,m.status,m.submitted_at,m.review_note,x.name AS customer_name,p.name AS product,cp.remaining_units,cp.total_units,CASE WHEN cp.id IS NULL THEN NULL ELSE cp.remaining_units-coalesce((SELECT sum(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.prepaid_package_id=cp.id AND o.status NOT IN ('delivered','cancelled')),0) END AS available_units FROM maquila_purchases m JOIN maquila_agreements a ON a.id=m.agreement_id JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=a.product_id LEFT JOIN customer_prepaid_packages cp ON cp.id=m.package_id WHERE a.company_id=c) q),'[]'::jsonb), 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT o.id,o.tracking_code,o.delivery_date,o.delivered_at,o.status,o.created_at,x.name AS customer_name,sum(i.quantity) AS units FROM maquila_purchases m JOIN maquila_agreements a ON a.id=m.agreement_id JOIN customers x ON x.id=a.customer_id JOIN order_items i ON i.prepaid_package_id=m.package_id JOIN orders o ON o.id=i.order_id WHERE a.company_id=c AND m.status='approved' GROUP BY o.id,x.name) q),'[]'::jsonb), 'audit',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT t.action,t.details,t.created_at,x.name AS customer_name FROM maquila_audit t JOIN maquila_agreements a ON a.id=t.agreement_id JOIN customers x ON x.id=a.customer_id WHERE a.company_id=c ORDER BY t.created_at DESC LIMIT 100) q),'[]'::jsonb)); END $$;
CREATE FUNCTION public.maquila_admin_save(p_id uuid,p_ruc text,p_product uuid,p_units int,p_price numeric,p_start date,p_end date,p_active boolean,p_code text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); cust uuid; a uuid; BEGIN
 IF p_units IS NULL OR p_units NOT BETWEEN 1 AND 100000 OR p_price IS NULL OR p_price<=0 OR p_price<>round(p_price,2) OR p_start IS NULL OR p_active IS NULL OR (p_end IS NOT NULL AND p_end<p_start) THEN RAISE EXCEPTION 'Condiciones inválidas'; END IF;
 IF nullif(p_code,'') IS NOT NULL AND (length(p_code)<12 OR octet_length(p_code)>72) THEN RAISE EXCEPTION 'Código de 12 a 72 bytes'; END IF;
 IF p_id IS NULL THEN
 SELECT id INTO STRICT cust FROM customers WHERE company_id=c AND document_id=p_ruc;
 IF NOT EXISTS(SELECT 1 FROM products WHERE id=p_product AND company_id=c) THEN RAISE EXCEPTION 'Producto inválido'; END IF;
 IF EXISTS(SELECT 1 FROM maquila_agreements WHERE company_id=c AND customer_id=cust) THEN RAISE EXCEPTION 'Ya existe convenio para este cliente'; END IF;
 INSERT INTO maquila_agreements(company_id,customer_id,product_id,units,unit_price,starts_on,ends_on,active,access_hash) VALUES(c,cust,p_product,p_units,p_price,p_start,p_end,p_active,CASE WHEN nullif(p_code,'') IS NOT NULL THEN extensions.crypt(p_code,extensions.gen_salt('bf',10)) END) RETURNING id INTO a;
 ELSE
 UPDATE maquila_agreements SET units=p_units,unit_price=p_price,starts_on=p_start,ends_on=p_end,active=p_active,access_hash=CASE WHEN nullif(p_code,'') IS NOT NULL THEN extensions.crypt(p_code,extensions.gen_salt('bf',10)) ELSE access_hash END,failed_attempts=CASE WHEN nullif(p_code,'') IS NOT NULL THEN 0 ELSE failed_attempts END,blocked_until=CASE WHEN nullif(p_code,'') IS NOT NULL THEN NULL ELSE blocked_until END WHERE id=p_id AND company_id=c RETURNING id INTO a;
 IF a IS NULL THEN RAISE EXCEPTION 'Convenio no disponible'; END IF;
 IF nullif(p_code,'') IS NOT NULL THEN DELETE FROM maquila_sessions WHERE agreement_id=a; END IF;
 END IF;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a,auth.uid(),'terms',jsonb_build_object('units',p_units,'price',p_price,'start',p_start,'end',p_end,'active',p_active,'credential_changed',nullif(p_code,'') IS NOT NULL)); RETURN a; END $$;
CREATE FUNCTION public.maquila_admin_voucher(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); r jsonb; BEGIN SELECT jsonb_build_object('mime',m.voucher_mime,'data',encode(m.voucher,'base64')) INTO r FROM maquila_purchases m JOIN maquila_agreements a ON a.id=m.agreement_id WHERE m.id=p_id AND a.company_id=c; IF r IS NULL THEN RAISE EXCEPTION 'Voucher no disponible'; END IF; RETURN r; END $$;
CREATE FUNCTION public.maquila_admin_review(p_id uuid,p_approve boolean,p_note text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); a public.maquila_agreements; m public.maquila_purchases; pkg uuid; BEGIN
 SELECT x.* INTO a FROM maquila_agreements x JOIN maquila_purchases y ON y.agreement_id=x.id WHERE y.id=p_id AND x.company_id=c FOR UPDATE OF x;
 IF a.id IS NULL THEN RAISE EXCEPTION 'Solicitud no disponible'; END IF;
 SELECT * INTO m FROM maquila_purchases WHERE id=p_id FOR UPDATE;
 IF m.status='approved' AND p_approve THEN RETURN m.package_id; END IF;
 IF m.status<>'pending' OR p_approve IS NULL OR coalesce(length(trim(p_note)),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Revisión inválida'; END IF;
 IF p_approve THEN
 IF EXISTS(SELECT 1 FROM maquila_purchases other JOIN maquila_agreements ag ON ag.id=other.agreement_id WHERE ag.company_id=c AND other.id<>m.id AND other.status='approved' AND lower(trim(other.payment_ref))=lower(trim(m.payment_ref))) THEN RAISE EXCEPTION 'Número de operación ya aprobado'; END IF;
 INSERT INTO customer_prepaid_packages(company_id,customer_id,product_id,total_units,remaining_units,unit_price,amount_paid,is_active,notes,vendedor_id) VALUES(c,a.customer_id,a.product_id,m.units,m.units,m.unit_price,m.amount,true,'Maquila web - pago verificado '||m.payment_ref,NULL) RETURNING id INTO pkg;
 END IF;
 UPDATE maquila_purchases SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,package_id=pkg,reviewed_at=now(),reviewed_by=auth.uid(),review_note=trim(p_note) WHERE id=m.id;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a.id,auth.uid(),CASE WHEN p_approve THEN 'approve' ELSE 'reject' END,jsonb_build_object('purchase',m.id,'package',pkg)); RETURN pkg; END $$;
-- Preserve seller-free accounting for these exact orders and packages.
CREATE FUNCTION public.maquila_guard_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 IF TG_OP='UPDATE' AND OLD.order_source IS DISTINCT FROM 'maquila' AND NEW.order_source='maquila' THEN RAISE EXCEPTION 'No se puede convertir un pedido existente en maquila'; END IF;
 IF NEW.order_source='maquila' OR (TG_OP='UPDATE' AND OLD.order_source='maquila') THEN NEW.order_source:='maquila';NEW.vendedor_id:=NULL;NEW.vendedor_name:=NULL; END IF; RETURN NEW; END $$;
CREATE TRIGGER zz_maquila_guard_order BEFORE INSERT OR UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION public.maquila_guard_order();
CREATE FUNCTION public.maquila_guard_package() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM maquila_purchases WHERE package_id=OLD.id) AND (NEW.vendedor_id IS NOT NULL OR NEW.total_units<>OLD.total_units OR NEW.amount_paid<>OLD.amount_paid OR NEW.unit_price<>OLD.unit_price OR NEW.customer_id<>OLD.customer_id OR NEW.product_id<>OLD.product_id OR NEW.company_id<>OLD.company_id) THEN RAISE EXCEPTION 'No se pueden modificar las condiciones de un prepago maquila confirmado'; END IF; RETURN NEW; END $$;
CREATE TRIGGER zz_maquila_guard_package BEFORE UPDATE ON customer_prepaid_packages FOR EACH ROW EXECUTE FUNCTION public.maquila_guard_package();
DO $$ DECLARE f record; BEGIN FOR f IN SELECT p.oid::regprocedure AS sig,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'maquila_%' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.sig); IF f.proname IN ('maquila_exists','maquila_login','maquila_logout','maquila_portal','maquila_submit','maquila_schedule') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon,authenticated',f.sig); ELSIF f.proname IN ('maquila_admin_list','maquila_admin_save','maquila_admin_voucher','maquila_admin_review') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.sig); END IF; END LOOP; END $$;
-- Real customer agreements are created from the authenticated administrative UI.
NOTIFY pgrst,'reload schema';
