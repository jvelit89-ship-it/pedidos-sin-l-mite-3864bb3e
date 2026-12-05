-- Backward-compatible document number arguments (p_ruc) now accept DNI or RUC.
CREATE OR REPLACE FUNCTION public.maquila_exists(p_ruc text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT coalesce(p_ruc ~ '^([0-9]{8}|[0-9]{11})SELECT 1 FROM maquila_agreements a JOIN customers c ON c.id=a.customer_id WHERE a.company_id='00000000-0000-0000-0000-000000000001' AND c.document_id=p_ruc) $$;,false) AND EXISTS(SELECT 1 FROM maquila_agreements a JOIN customers c ON c.id=a.customer_id WHERE a.company_id='00000000-0000-0000-0000-000000000001' AND c.document_id=p_ruc) $$;
CREATE OR REPLACE FUNCTION public.maquila_login(p_ruc text,p_code text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements; t text; BEGIN
 IF coalesce(p_ruc,'') !~ '^([0-9]{8}|[0-9]{11}) OR length(coalesce(p_code,'')) NOT BETWEEN 12 AND 72 OR octet_length(p_code)>72 THEN RETURN jsonb_build_object('error','Credenciales inválidas'); END IF;
 SELECT x.* INTO a FROM maquila_agreements x JOIN customers c ON c.id=x.customer_id WHERE x.company_id='00000000-0000-0000-0000-000000000001' AND c.document_id=p_ruc ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE OF x;
 IF a.id IS NULL OR a.access_hash IS NULL OR a.blocked_until>now() THEN RETURN jsonb_build_object('error','Acceso no disponible. Verifica tus datos o contacta a administración.'); END IF;
 IF extensions.crypt(p_code,a.access_hash) IS DISTINCT FROM a.access_hash THEN
 UPDATE maquila_agreements SET failed_attempts=CASE WHEN failed_attempts>=4 THEN 0 ELSE failed_attempts+1 END,blocked_until=CASE WHEN failed_attempts>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=a.id;
 RETURN jsonb_build_object('error','Credenciales inválidas'); END IF;
 UPDATE maquila_agreements SET failed_attempts=0,blocked_until=NULL WHERE id=a.id;
 DELETE FROM maquila_sessions WHERE agreement_id=a.id AND expires_at<=now();
 t:=encode(extensions.gen_random_bytes(32),'hex'); INSERT INTO maquila_sessions VALUES(extensions.digest(t,'sha256'),a.id,now()+interval '8 hours');
 RETURN jsonb_build_object('token',t); END $$; OR length(coalesce(p_code,'')) NOT BETWEEN 12 AND 72 OR octet_length(p_code)>72 THEN RETURN jsonb_build_object('error','Credenciales inválidas'); END IF;
 SELECT x.* INTO a FROM maquila_agreements x JOIN customers c ON c.id=x.customer_id WHERE x.company_id='00000000-0000-0000-0000-000000000001' AND c.document_id=p_ruc ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE OF x;
 IF a.id IS NULL OR a.access_hash IS NULL OR a.blocked_until>now() THEN RETURN jsonb_build_object('error','Acceso no disponible. Verifica tus datos o contacta a administración.'); END IF;
 IF extensions.crypt(p_code,a.access_hash) IS DISTINCT FROM a.access_hash THEN
 UPDATE maquila_agreements SET failed_attempts=CASE WHEN failed_attempts>=4 THEN 0 ELSE failed_attempts+1 END,blocked_until=CASE WHEN failed_attempts>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=a.id;
 RETURN jsonb_build_object('error','Credenciales inválidas'); END IF;
 UPDATE maquila_agreements SET failed_attempts=0,blocked_until=NULL WHERE id=a.id;
 DELETE FROM maquila_sessions WHERE agreement_id=a.id AND expires_at<=now();
 t:=encode(extensions.gen_random_bytes(32),'hex'); INSERT INTO maquila_sessions VALUES(extensions.digest(t,'sha256'),a.id,now()+interval '8 hours');
 RETURN jsonb_build_object('token',t); END $$;
CREATE OR REPLACE FUNCTION public.maquila_admin_save(p_id uuid,p_ruc text,p_product uuid,p_units int,p_price numeric,p_start date,p_end date,p_active boolean,p_code text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); cust uuid; a uuid; BEGIN
 IF p_units IS NULL OR p_units NOT BETWEEN 1 AND 100000 OR p_price IS NULL OR p_price<=0 OR p_price<>round(p_price,2) OR p_start IS NULL OR p_active IS NULL OR (p_end IS NOT NULL AND p_end<p_start) THEN RAISE EXCEPTION 'Condiciones inválidas'; END IF;
 IF nullif(p_code,'') IS NOT NULL AND (length(p_code)<12 OR octet_length(p_code)>72) THEN RAISE EXCEPTION 'Código de 12 a 72 bytes'; END IF;
 IF p_id IS NULL THEN
 IF coalesce(p_ruc,'') !~ '^([0-9]{8}|[0-9]{11})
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
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a,auth.uid(),'terms',jsonb_build_object('units',p_units,'price',p_price,'start',p_start,'end',p_end,'active',p_active,'credential_changed',nullif(p_code,'') IS NOT NULL)); RETURN a; END $$; THEN RAISE EXCEPTION 'Ingrese un DNI de 8 dígitos o RUC de 11 dígitos'; END IF;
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
CREATE OR REPLACE FUNCTION public.maquila_schedule(p_token text,p_id uuid,p_package uuid,p_units int,p_day date) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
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
 VALUES(a.company_id,c.id,c.name,c.address,c.latitude,c.longitude,0,'pending',p_day,'Retiro prepago maquila - sin nuevo cobro','maquila',false,c.document_id,CASE WHEN length(c.document_id)=8 THEN 'dni' ELSE 'ruc' END) RETURNING id INTO o;
 INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id,prepaid_package_id) VALUES(o,p.product_id,(SELECT name FROM products WHERE id=p.product_id),p_units,p.unit_price,0,p.company_id,p.id);
 INSERT INTO maquila_deliveries(id,agreement_id,order_id) VALUES(p_id,a.id,o); RETURN o; END $$;
CREATE OR REPLACE FUNCTION public.maquila_admin_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); BEGIN RETURN jsonb_build_object('agreements',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT a.id,a.units,a.unit_price,a.starts_on,a.ends_on,a.active,a.access_hash IS NOT NULL AS access_ready,maquila_valid(a) AS valid,x.name,x.document_id AS ruc,x.document_id AS document_number,CASE WHEN length(x.document_id)=8 THEN 'dni' ELSE 'ruc' END AS document_type,p.name AS product FROM maquila_agreements a JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=a.product_id WHERE a.company_id=c ORDER BY a.created_at DESC) q),'[]'::jsonb),
 'purchases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT m.id,m.agreement_id,m.week_start,m.units,m.unit_price,m.amount,m.payment_ref,m.status,m.submitted_at,m.review_note,x.name AS customer_name,x.document_id AS document_number,CASE WHEN length(x.document_id)=8 THEN 'dni' ELSE 'ruc' END AS document_type,p.name AS product,cp.remaining_units,cp.total_units,CASE WHEN cp.id IS NULL THEN NULL ELSE cp.remaining_units-coalesce((SELECT sum(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.prepaid_package_id=cp.id AND o.status NOT IN ('delivered','cancelled')),0) END AS available_units FROM maquila_purchases m JOIN maquila_agreements a ON a.id=m.agreement_id JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=a.product_id LEFT JOIN customer_prepaid_packages cp ON cp.id=m.package_id WHERE a.company_id=c) q),'[]'::jsonb), 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT o.id,o.tracking_code,o.delivery_date,o.delivered_at,o.status,o.created_at,x.name AS customer_name,sum(i.quantity) AS units FROM maquila_purchases m JOIN maquila_agreements a ON a.id=m.agreement_id JOIN customers x ON x.id=a.customer_id JOIN order_items i ON i.prepaid_package_id=m.package_id JOIN orders o ON o.id=i.order_id WHERE a.company_id=c AND m.status='approved' GROUP BY o.id,x.name) q),'[]'::jsonb), 'audit',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT t.action,t.details,t.created_at,x.name AS customer_name FROM maquila_audit t JOIN maquila_agreements a ON a.id=t.agreement_id JOIN customers x ON x.id=a.customer_id WHERE a.company_id=c ORDER BY t.created_at DESC LIMIT 100) q),'[]'::jsonb)); END $$;
ALTER TABLE public.maquila_invoices ADD COLUMN fiscal_document_type text GENERATED ALWAYS AS (CASE WHEN length(fiscal_ruc)=8 THEN 'dni' ELSE 'ruc' END) STORED;
ALTER TABLE public.maquila_invoices ADD CONSTRAINT maquila_fiscal_document_format CHECK(fiscal_ruc ~ '^([0-9]{8}|[0-9]{11})$');
CREATE OR REPLACE FUNCTION public.maquila_invoice_visible(p_purchase uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('purchase_id',i.purchase_id,'document_type',i.fiscal_document_type,'receipt_type',CASE WHEN i.fiscal_document_type='dni' THEN 'boleta' ELSE 'factura' END,'status',i.status,'document_number',i.document_number,'sunat_state',coalesce(e.state,i.sunat_state),
 'pdf_url',CASE WHEN coalesce(e.state,i.sunat_state) NOT IN ('09','11') AND i.status='linked' THEN i.pdf_url END,
 'xml_url',CASE WHEN coalesce(e.state,i.sunat_state) NOT IN ('09','11') AND i.status='linked' THEN i.xml_url END,
 'cdr_url',CASE WHEN coalesce(e.state,i.sunat_state) IN ('05','07') AND i.status='linked' AND i.external_id IS NOT NULL THEN 'https://innsanma.segurfact.com/downloads/document/cdr/'||i.external_id END)
 FROM public.maquila_invoices i LEFT JOIN LATERAL
 (SELECT s.state FROM public.segurfact_events s WHERE s.external_id=i.external_id AND (s.event_type<>'document.created' OR coalesce(i.sunat_state,'01') NOT IN ('05','07','09','11')) ORDER BY (s.state='11') DESC,s.event_at DESC LIMIT 1) e ON true
 WHERE i.purchase_id=p_purchase
$$;
NOTIFY pgrst,'reload schema';
