-- OTP deletion is scoped to an agreement, never the underlying customer.
CREATE TABLE public.maquila_delete_challenges(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor uuid NOT NULL,agreement_id uuid NOT NULL,
 company_id uuid NOT NULL, test_only boolean NOT NULL, reason text NOT NULL,
 fingerprint text NOT NULL,code_hash text NOT NULL,attempts int NOT NULL DEFAULT 0,used boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes');
CREATE TABLE public.maquila_deleted_archive(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),agreement_id uuid NOT NULL,company_id uuid NOT NULL,actor uuid NOT NULL,
 reason text NOT NULL,snapshot jsonb NOT NULL,deleted_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.maquila_delete_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maquila_deleted_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maquila_delete_challenges,public.maquila_deleted_archive FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.maquila_delete_check(p_agreement uuid,p_company uuid,p_test boolean) RETURNS jsonb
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
 IF EXISTS(SELECT 1 FROM maquila_purchases m LEFT JOIN maquila_invoices i ON i.purchase_id=m.id WHERE m.agreement_id=a.id AND (m.status='approved' OR i.purchase_id IS NOT NULL) AND (i.status IS DISTINCT FROM 'linked' OR i.external_id IS NULL OR NOT (coalesce(i.sunat_state,'')='11' OR EXISTS(SELECT 1 FROM segurfact_events e WHERE e.external_id=i.external_id AND e.state='11')))) THEN RAISE EXCEPTION 'Primero anula el comprobante en Segurfact y verifica que el estado anulado se sincronice. No se eliminó nada.';END IF;
 SELECT md5(jsonb_build_object('agreement',to_jsonb(a)-'access_hash'-'failed_attempts'-'blocked_until','purchases',(SELECT coalesce(jsonb_agg(to_jsonb(m)-'voucher' ORDER BY m.id),'[]') FROM maquila_purchases m WHERE agreement_id=a.id),'deliveries',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'status',o.status,'updated_at',o.updated_at) ORDER BY o.id),'[]') FROM maquila_deliveries d JOIN orders o ON o.id=d.order_id WHERE d.agreement_id=a.id))::text) INTO fingerprint;
 RETURN jsonb_build_object('purchases',purchases,'orders',orders_count,'fiscal',fiscal_count,'fingerprint',fingerprint);
END $$;
CREATE FUNCTION public.maquila_delete_issue(p_actor uuid,p_agreement uuid,p_test boolean,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; mail text; sender text; info jsonb; b bytea; code text; challenge uuid;
BEGIN
 SELECT p.company_id,u.email INTO c,mail FROM profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_actor AND u.email_confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL OR mail IS NULL OR p_test IS NULL OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 8 AND 500 THEN RAISE EXCEPTION 'Autorización o motivo inválido';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 PERFORM 1 FROM maquila_agreements WHERE id=p_agreement AND company_id=c FOR UPDATE;
 info:=maquila_delete_check(p_agreement,c,p_test);
 IF EXISTS(SELECT 1 FROM maquila_delete_challenges WHERE actor=p_actor AND created_at>now()-interval '60 seconds') OR (SELECT count(*) FROM maquila_delete_challenges WHERE actor=p_actor AND created_at>now()-interval '1 hour')>=5 THEN RAISE EXCEPTION 'Espera antes de solicitar otro código';END IF;
 UPDATE maquila_delete_challenges SET used=true WHERE actor=p_actor AND NOT used;
 b:=extensions.gen_random_bytes(4);code:=lpad(((get_byte(b,0)::bigint*16777216+get_byte(b,1)*65536+get_byte(b,2)*256+get_byte(b,3))%1000000)::text,6,'0');
 INSERT INTO maquila_delete_challenges(actor,agreement_id,company_id,test_only,reason,fingerprint,code_hash) VALUES(p_actor,p_agreement,c,p_test,trim(p_reason),info->>'fingerprint',extensions.crypt(code,extensions.gen_salt('bf',8))) RETURNING id INTO challenge;
 SELECT otp_from INTO sender FROM mirror_backup_config LIMIT 1;
 RETURN jsonb_build_object('id',challenge,'code',code,'email',mail,'sender',coalesce(sender,'INSANMA <onboarding@resend.dev>'),'purchases',info->'purchases','orders',info->'orders');
END $$;
-- Avoid releasing the reservation twice when a cancelled order is cleaned up.
CREATE OR REPLACE FUNCTION public.release_reserved_stock_on_item_delete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE order_status text;BEGIN
 SELECT status INTO order_status FROM public.orders WHERE id=OLD.order_id;
 IF order_status IS NULL OR order_status NOT IN ('delivered','cancelled') THEN UPDATE public.products SET reserved_stock=greatest(0,reserved_stock-OLD.quantity) WHERE id=OLD.product_id;END IF;
 RETURN OLD;END $$;
CREATE FUNCTION public.maquila_delete_confirm(p_actor uuid,p_challenge uuid,p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; t public.maquila_delete_challenges; a public.maquila_agreements; info jsonb; order_ids uuid[]; package_ids uuid[];
BEGIN
 SELECT p.company_id INTO c FROM profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_actor AND u.email_confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL THEN RAISE EXCEPTION 'No autorizado';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 SELECT * INTO t FROM maquila_delete_challenges WHERE id=p_challenge AND actor=p_actor AND company_id=c FOR UPDATE;
 IF NOT FOUND OR t.used OR t.attempts>=5 OR t.expires_at<=now() THEN RETURN jsonb_build_object('error','Código vencido, usado o inválido');END IF;
 IF coalesce(p_code,'') !~ '^[0-9]{6}$' OR extensions.crypt(p_code,t.code_hash) IS DISTINCT FROM t.code_hash THEN UPDATE maquila_delete_challenges SET attempts=attempts+1,used=(attempts+1>=5) WHERE id=t.id;RETURN jsonb_build_object('error','Código incorrecto');END IF;
 SELECT * INTO a FROM maquila_agreements WHERE id=t.agreement_id AND company_id=c FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','Convenio no disponible');END IF;
 PERFORM 1 FROM maquila_purchases WHERE agreement_id=a.id ORDER BY id FOR UPDATE;
 PERFORM 1 FROM orders o JOIN maquila_deliveries d ON d.order_id=o.id WHERE d.agreement_id=a.id ORDER BY o.id FOR UPDATE OF o;
 PERFORM 1 FROM customer_prepaid_packages p JOIN maquila_purchases m ON m.package_id=p.id WHERE m.agreement_id=a.id ORDER BY p.id FOR UPDATE OF p;
 info:=maquila_delete_check(a.id,c,t.test_only);
 IF info->>'fingerprint' IS DISTINCT FROM t.fingerprint THEN RETURN jsonb_build_object('error','El convenio cambió. Solicita un código nuevo.');END IF;
 SELECT coalesce(array_agg(order_id),'{}'::uuid[]) INTO order_ids FROM maquila_deliveries WHERE agreement_id=a.id;
 SELECT coalesce(array_agg(package_id) FILTER(WHERE package_id IS NOT NULL),'{}'::uuid[]) INTO package_ids FROM maquila_purchases WHERE agreement_id=a.id;
 INSERT INTO maquila_deleted_archive(agreement_id,company_id,actor,reason,snapshot) VALUES(a.id,c,p_actor,t.reason,jsonb_build_object('agreement',to_jsonb(a)-'access_hash'-'failed_attempts'-'blocked_until','purchases',(SELECT coalesce(jsonb_agg(to_jsonb(m)-'voucher'),'[]') FROM maquila_purchases m WHERE agreement_id=a.id),'invoices',(SELECT coalesce(jsonb_agg(to_jsonb(i)),'[]') FROM maquila_invoices i JOIN maquila_purchases m ON m.id=i.purchase_id WHERE m.agreement_id=a.id),'orders',(SELECT coalesce(jsonb_agg(to_jsonb(o)),'[]') FROM orders o WHERE o.id=ANY(order_ids)),'items',(SELECT coalesce(jsonb_agg(to_jsonb(i)),'[]') FROM order_items i WHERE i.order_id=ANY(order_ids)),'audit',(SELECT coalesce(jsonb_agg(to_jsonb(l)),'[]') FROM maquila_audit l WHERE l.agreement_id=a.id)));
 PERFORM set_config('request.jwt.claim.sub',p_actor::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
 UPDATE orders SET status='cancelled' WHERE id=ANY(order_ids) AND status='pending';
 DELETE FROM maquila_deliveries WHERE agreement_id=a.id;
 DELETE FROM order_items WHERE order_id=ANY(order_ids);
 DELETE FROM orders WHERE id=ANY(order_ids);
 DELETE FROM maquila_invoices WHERE purchase_id IN (SELECT id FROM maquila_purchases WHERE agreement_id=a.id);
 DELETE FROM maquila_purchases WHERE agreement_id=a.id;
 DELETE FROM customer_prepaid_packages WHERE id=ANY(package_ids);
 DELETE FROM maquila_sessions WHERE agreement_id=a.id;
 DELETE FROM maquila_commission_challenges WHERE agreement_id=a.id;
 DELETE FROM maquila_audit WHERE agreement_id=a.id;
 DELETE FROM maquila_agreements WHERE id=a.id;
 UPDATE maquila_delete_challenges SET used=true WHERE id=t.id;
 RETURN jsonb_build_object('success',true,'orders',info->'orders','purchases',info->'purchases');
END $$;
REVOKE ALL ON FUNCTION public.maquila_delete_check(uuid,uuid,boolean),public.maquila_delete_issue(uuid,uuid,boolean,text),public.maquila_delete_confirm(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_delete_issue(uuid,uuid,boolean,text),public.maquila_delete_confirm(uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
