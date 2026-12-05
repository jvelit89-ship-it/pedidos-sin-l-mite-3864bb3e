-- A voucher makes units available for requests, not for recognized revenue.
ALTER TABLE public.maquila_deliveries ADD COLUMN purchase_id uuid REFERENCES public.maquila_purchases(id), ADD COLUMN requested_time time;
UPDATE public.maquila_deliveries d SET purchase_id=m.id FROM public.order_items i JOIN public.maquila_purchases m ON m.package_id=i.prepaid_package_id WHERE i.order_id=d.order_id;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.maquila_deliveries WHERE purchase_id IS NULL) THEN RAISE EXCEPTION 'Existing delivery without purchase reference';END IF;END $$;
CREATE INDEX maquila_deliveries_purchase_idx ON public.maquila_deliveries(purchase_id);
CREATE FUNCTION public.maquila_link_purchase() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.purchase_id IS NULL THEN SELECT m.id INTO NEW.purchase_id FROM order_items i JOIN maquila_purchases m ON m.package_id=i.prepaid_package_id WHERE i.order_id=NEW.order_id AND m.agreement_id=NEW.agreement_id LIMIT 1;END IF;
 IF NOT EXISTS(SELECT 1 FROM maquila_purchases WHERE id=NEW.purchase_id AND agreement_id=NEW.agreement_id) THEN RAISE EXCEPTION 'Compra no corresponde al convenio';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER maquila_link_purchase BEFORE INSERT ON public.maquila_deliveries FOR EACH ROW EXECUTE FUNCTION public.maquila_link_purchase();
ALTER TABLE public.maquila_deliveries ALTER COLUMN purchase_id SET NOT NULL;
CREATE FUNCTION public.maquila_payment_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.maquila_purchases;
BEGIN
 SELECT p.* INTO m FROM maquila_deliveries d JOIN maquila_purchases p ON p.id=d.purchase_id WHERE d.order_id=OLD.id;
 IF NOT FOUND THEN RETURN NEW;END IF;
 IF ROW(NEW.customer_id,NEW.company_id,NEW.total,NEW.order_source) IS DISTINCT FROM ROW(OLD.customer_id,OLD.company_id,OLD.total,OLD.order_source) THEN RAISE EXCEPTION 'No se puede modificar el cliente, origen o importe de un retiro maquila';END IF;
 IF OLD.status='cancelled' AND NEW.status<>'cancelled' THEN RAISE EXCEPTION 'Un retiro anulado no puede reactivarse';END IF;
 IF m.status<>'approved' AND NEW.status IN ('delivery','delivered') THEN RAISE EXCEPTION 'Verifica el voucher de maquila antes de despachar o entregar';END IF;
 IF NEW.status='delivered' AND OLD.status<>'delivered' AND NOT EXISTS(SELECT 1 FROM order_items WHERE order_id=OLD.id AND prepaid_package_id=m.package_id) THEN RAISE EXCEPTION 'Retiro sin saldo prepago confirmado';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER aa_maquila_payment_guard BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.maquila_payment_guard();
CREATE FUNCTION public.maquila_item_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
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
  IF EXISTS(SELECT 1 FROM order_items WHERE order_id=oid) OR m.status='rejected' OR NEW.product_id<>a.product_id OR NEW.company_id<>a.company_id OR NEW.quantity<=0 OR NEW.quantity>m.units OR NEW.total<>0 OR NEW.unit_price<>m.unit_price OR NEW.prepaid_package_id IS DISTINCT FROM m.package_id THEN RAISE EXCEPTION 'Producto o importe de retiro no válido';END IF;
 END IF;
 RETURN NEW;END $$;
CREATE TRIGGER aa_maquila_item_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.maquila_item_guard();
-- Existing generic prepaid validation still checks the approved package balance.
-- Permit only the one-time NULL -> approved package transition for our linked order.
DO $$ DECLARE s text; needle text:='IF ROW(NEW.prepaid_package_id,NEW.quantity,NEW.product_id,NEW.order_id,NEW.total,NEW.unit_price) IS DISTINCT FROM ROW(OLD.prepaid_package_id,OLD.quantity,OLD.product_id,OLD.order_id,OLD.total,OLD.unit_price) THEN';BEGIN
 SELECT pg_get_functiondef('public.validate_prepaid_order_item()'::regprocedure) INTO s;
 IF position(needle IN s)=0 THEN RAISE EXCEPTION 'Unexpected prepaid validator';END IF;
 EXECUTE replace(s,needle,'IF ROW(NEW.prepaid_package_id,NEW.quantity,NEW.product_id,NEW.order_id,NEW.total,NEW.unit_price) IS DISTINCT FROM ROW(OLD.prepaid_package_id,OLD.quantity,OLD.product_id,OLD.order_id,OLD.total,OLD.unit_price) AND NOT (OLD.prepaid_package_id IS NULL AND NEW.prepaid_package_id IS NOT NULL AND ROW(NEW.quantity,NEW.product_id,NEW.order_id,NEW.total,NEW.unit_price) IS NOT DISTINCT FROM ROW(OLD.quantity,OLD.product_id,OLD.order_id,OLD.total,OLD.unit_price) AND EXISTS(SELECT 1 FROM public.maquila_deliveries d JOIN public.maquila_purchases m ON m.id=d.purchase_id WHERE d.order_id=OLD.order_id AND m.status=''approved'' AND m.package_id=NEW.prepaid_package_id)) THEN');
END $$;
CREATE FUNCTION public.maquila_schedule_at(p_token text,p_id uuid,p_purchase uuid,p_units int,p_day date,p_time time) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); m public.maquila_purchases; p public.customer_prepaid_packages; c public.customers; o uuid; remaining int; reserved int; local_now timestamp:=clock_timestamp() AT TIME ZONE 'America/Lima';
BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 SELECT order_id INTO o FROM maquila_deliveries WHERE id=p_id AND agreement_id=a.id;IF FOUND THEN RETURN o;END IF;
 IF p_day IS NULL OR p_time IS NULL OR p_day+p_time<local_now OR p_units IS NULL OR p_units<1 THEN RAISE EXCEPTION 'Selecciona cantidad y fecha/hora futuras';END IF;
 SELECT * INTO m FROM maquila_purchases WHERE id=p_purchase AND agreement_id=a.id AND status IN ('pending','approved') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Compra no disponible';END IF;
 IF m.status='pending' THEN
  IF NOT a.active THEN RAISE EXCEPTION 'Convenio suspendido';END IF;
  SELECT coalesce(sum(i.quantity),0) INTO reserved FROM maquila_deliveries d JOIN orders ord ON ord.id=d.order_id JOIN order_items i ON i.order_id=ord.id WHERE d.purchase_id=m.id AND ord.status<>'cancelled';
  remaining:=m.units-reserved;
 ELSE
  SELECT * INTO p FROM customer_prepaid_packages WHERE id=m.package_id AND company_id=a.company_id AND customer_id=a.customer_id AND product_id=a.product_id FOR UPDATE;
  IF p.id IS NULL OR NOT p.is_active OR (p.expires_at IS NOT NULL AND p.expires_at<local_now::date) THEN RAISE EXCEPTION 'Paquete no disponible';END IF;
  SELECT coalesce(sum(i.quantity),0) INTO reserved FROM order_items i JOIN orders ord ON ord.id=i.order_id WHERE i.prepaid_package_id=p.id AND ord.status NOT IN ('delivered','cancelled');
  remaining:=p.remaining_units-reserved;
 END IF;
 IF p_units>remaining THEN RAISE EXCEPTION 'Saldo disponible insuficiente';END IF;
 SELECT * INTO c FROM customers WHERE id=a.customer_id AND company_id=a.company_id;
 INSERT INTO orders(company_id,customer_id,customer_name,delivery_address,customer_latitude,customer_longitude,total,status,delivery_date,notes,order_source,is_factory_direct,document_number,document_type)
 VALUES(a.company_id,c.id,c.name,c.address,c.latitude,c.longitude,0,'pending',p_day,'Maquila · entrega solicitada '||to_char(p_day+p_time,'DD/MM/YYYY HH24:MI')||' (hora Lima) · '||CASE WHEN m.status='pending' THEN 'Voucher pendiente de validación' ELSE 'Prepago confirmado' END,'maquila',false,c.document_id,CASE WHEN length(c.document_id)=8 THEN 'dni' ELSE 'ruc' END) RETURNING id INTO o;
 INSERT INTO maquila_deliveries(id,agreement_id,order_id,purchase_id,requested_time) VALUES(p_id,a.id,o,m.id,p_time);
 INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id,prepaid_package_id) VALUES(o,a.product_id,(SELECT name FROM products WHERE id=a.product_id),p_units,m.unit_price,0,a.company_id,m.package_id);
 RETURN o;END $$;
REVOKE ALL ON FUNCTION public.maquila_link_purchase(),public.maquila_payment_guard(),public.maquila_item_guard(),public.maquila_schedule_at(text,uuid,uuid,int,date,time) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_schedule_at(text,uuid,uuid,int,date,time) TO anon,authenticated;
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
 INSERT INTO customer_prepaid_packages(company_id,customer_id,product_id,total_units,remaining_units,unit_price,amount_paid,is_active,notes,vendedor_id) VALUES(c,a.customer_id,a.product_id,m.units,m.units,m.unit_price,m.amount,true,'Maquila web - pago verificado '||m.payment_ref,m.commission_seller_id) RETURNING id INTO pkg;
 END IF;
 UPDATE maquila_purchases SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,package_id=pkg,reviewed_at=now(),reviewed_by=auth.uid(),review_note=trim(p_note) WHERE id=m.id;
 IF p_approve THEN
 UPDATE order_items i SET prepaid_package_id=pkg FROM maquila_deliveries d JOIN orders o ON o.id=d.order_id WHERE d.purchase_id=m.id AND i.order_id=o.id AND o.status<>'cancelled' AND i.prepaid_package_id IS NULL;
 UPDATE orders o SET notes=replace(coalesce(o.notes,''),'Voucher pendiente de validación','Prepago confirmado') FROM maquila_deliveries d WHERE d.purchase_id=m.id AND d.order_id=o.id AND o.status<>'cancelled';
 ELSE
 UPDATE orders o SET status='cancelled',notes=coalesce(o.notes,'')||' · Voucher rechazado' FROM maquila_deliveries d WHERE d.purchase_id=m.id AND d.order_id=o.id AND o.status<>'cancelled';
 END IF;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a.id,auth.uid(),CASE WHEN p_approve THEN 'approve' ELSE 'reject' END,jsonb_build_object('purchase',m.id,'package',pkg)); RETURN pkg; END $$;
CREATE OR REPLACE FUNCTION public.maquila_portal(p_token text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); BEGIN RETURN jsonb_build_object(
 'agreement',jsonb_build_object('id',a.id,'name',(SELECT name FROM customers WHERE id=a.customer_id),'product',(SELECT name FROM products WHERE id=a.product_id),'units',a.units,'unit_price',a.unit_price,'starts_on',a.starts_on,'ends_on',a.ends_on,'active',a.active,'valid',maquila_valid(a),'week_start',date_trunc('week',now() AT TIME ZONE 'America/Lima')::date),
 'purchases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT id,week_start,units,unit_price,amount,status,submitted_at,review_note,package_id FROM maquila_purchases WHERE agreement_id=a.id) q),'[]'::jsonb),
 'packages',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at) FROM (
 SELECT coalesce(p.id,m.id) AS id,m.id AS purchase_id,m.status AS payment_status,m.units AS total_units,coalesce(p.remaining_units,m.units) AS remaining_units,CASE WHEN m.status='pending' THEN a.active ELSE coalesce(p.is_active,false) END AS is_active,m.submitted_at AS created_at,m.unit_price,
 CASE WHEN m.status='pending' THEN m.units-coalesce((SELECT sum(i.quantity) FROM maquila_deliveries d JOIN orders o ON o.id=d.order_id JOIN order_items i ON i.order_id=o.id WHERE d.purchase_id=m.id AND o.status<>'cancelled'),0)
 ELSE p.remaining_units-coalesce((SELECT sum(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.prepaid_package_id=p.id AND o.status NOT IN ('delivered','cancelled')),0) END AS available_units
 FROM maquila_purchases m LEFT JOIN customer_prepaid_packages p ON p.id=m.package_id WHERE m.agreement_id=a.id AND m.status IN ('pending','approved')) q),'[]'::jsonb),
 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT o.id,o.tracking_code,o.delivery_date,d.requested_time,o.delivered_at,o.status,o.created_at,m.status AS payment_status,sum(i.quantity) AS units FROM maquila_deliveries d JOIN maquila_purchases m ON m.id=d.purchase_id JOIN orders o ON o.id=d.order_id JOIN order_items i ON i.order_id=o.id WHERE d.agreement_id=a.id GROUP BY o.id,d.requested_time,m.status) q),'[]'::jsonb)); END $$;

CREATE OR REPLACE FUNCTION public.maquila_admin_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); BEGIN RETURN jsonb_build_object('agreements',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT a.id,a.units,a.unit_price,a.starts_on,a.ends_on,a.active,a.access_hash IS NOT NULL AS access_ready,maquila_valid(a) AS valid,x.name,x.document_id AS ruc,x.document_id AS document_number,CASE WHEN length(x.document_id)=8 THEN 'dni' ELSE 'ruc' END AS document_type,p.name AS product FROM maquila_agreements a JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=a.product_id WHERE a.company_id=c ORDER BY a.created_at DESC) q),'[]'::jsonb),
 'purchases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT m.id,m.agreement_id,m.week_start,m.units,m.unit_price,m.amount,m.payment_ref,m.status,m.submitted_at,m.review_note,x.name AS customer_name,x.document_id AS document_number,CASE WHEN length(x.document_id)=8 THEN 'dni' ELSE 'ruc' END AS document_type,p.name AS product,cp.remaining_units,cp.total_units,CASE WHEN cp.id IS NULL THEN NULL ELSE cp.remaining_units-coalesce((SELECT sum(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.prepaid_package_id=cp.id AND o.status NOT IN ('delivered','cancelled')),0) END AS available_units FROM maquila_purchases m JOIN maquila_agreements a ON a.id=m.agreement_id JOIN customers x ON x.id=a.customer_id JOIN products p ON p.id=a.product_id LEFT JOIN customer_prepaid_packages cp ON cp.id=m.package_id WHERE a.company_id=c) q),'[]'::jsonb), 'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT o.id,o.tracking_code,o.delivery_date,d.requested_time,o.delivered_at,o.status,o.created_at,x.name AS customer_name,m.status AS payment_status,sum(i.quantity) AS units FROM maquila_deliveries d JOIN maquila_purchases m ON m.id=d.purchase_id JOIN maquila_agreements a ON a.id=d.agreement_id JOIN customers x ON x.id=a.customer_id JOIN orders o ON o.id=d.order_id JOIN order_items i ON i.order_id=o.id WHERE a.company_id=c GROUP BY o.id,x.name,d.requested_time,m.status) q),'[]'::jsonb), 'audit',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (SELECT t.action,t.details,t.created_at,x.name AS customer_name FROM maquila_audit t JOIN maquila_agreements a ON a.id=t.agreement_id JOIN customers x ON x.id=a.customer_id WHERE a.company_id=c ORDER BY t.created_at DESC LIMIT 100) q),'[]'::jsonb)); END $$;
NOTIFY pgrst,'reload schema';
