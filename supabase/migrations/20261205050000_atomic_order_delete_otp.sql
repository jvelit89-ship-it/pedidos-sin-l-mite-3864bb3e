-- Atomic application of the existing, email-authorized order deletion challenge.
-- Prepaid withdrawals are cancelled, never deleted. The original purchase remains.
CREATE OR REPLACE FUNCTION public.apply_order_delete_otp(p_actor uuid,p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; challenge public.delete_otp_codes%ROWTYPE; ids uuid[]; n int; cancelled int:=0; deleted int:=0;
BEGIN
 SELECT p.company_id INTO c FROM public.profiles p WHERE p.user_id=p_actor
 AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL THEN RAISE EXCEPTION 'Acceso administrativo requerido' USING ERRCODE='42501';END IF;
 IF coalesce(p_code,'') !~ '^[0-9]{6}$' THEN RETURN jsonb_build_object('success',false,'error','Código inválido o expirado');END IF;
 SELECT * INTO challenge FROM public.delete_otp_codes WHERE user_id=p_actor AND otp_code=p_code AND NOT used AND expires_at>now() ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'error','Código inválido, utilizado o expirado. Solicita uno nuevo.');END IF;
 IF challenge.delete_all THEN RETURN jsonb_build_object('success',false,'error','La eliminación masiva está deshabilitada. Selecciona pedidos individuales.');END IF;
 SELECT array_agg(DISTINCT x) INTO ids FROM unnest(challenge.order_ids) x;
 IF coalesce(cardinality(ids),0)=0 THEN RETURN jsonb_build_object('success',false,'error','No hay pedidos seleccionados');END IF;
 PERFORM 1 FROM public.orders WHERE company_id=c AND id=ANY(ids) ORDER BY id FOR UPDATE;
 SELECT count(*) INTO n FROM public.orders WHERE company_id=c AND id=ANY(ids);
 IF n<>cardinality(ids) THEN RETURN jsonb_build_object('success',false,'error','Algún pedido ya no existe o no pertenece a tu empresa. Actualiza la lista.');END IF;
 IF EXISTS(SELECT 1 FROM public.orders o WHERE o.id=ANY(ids) AND o.company_id=c AND o.status='delivered') OR EXISTS(SELECT 1 FROM public.prepaid_package_usages u WHERE u.order_id=ANY(ids)) OR EXISTS(SELECT 1 FROM public.segurfact_emissions e WHERE e.order_id=ANY(ids)) OR EXISTS(SELECT 1 FROM public.invoice_requests r WHERE r.order_id=ANY(ids) AND (r.status<>'pending' OR r.invoice_file_url IS NOT NULL)) OR EXISTS(SELECT 1 FROM public.stock_movements s WHERE s.reference_id=ANY(ids)) THEN
 RETURN jsonb_build_object('success',false,'error','La selección contiene entregas confirmadas, comprobantes o movimientos de inventario. Requiere revisión administrativa; no se modificó ningún pedido.');
 END IF;
 -- Attribute archive and update audit to the actual authenticated administrator.
 PERFORM set_config('request.jwt.claim.sub',p_actor::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
 UPDATE public.orders o SET status='cancelled' WHERE o.company_id=c AND o.id=ANY(ids) AND o.status<>'cancelled'
 AND (o.order_source='maquila' OR EXISTS(SELECT 1 FROM public.maquila_deliveries m WHERE m.order_id=o.id) OR EXISTS(SELECT 1 FROM public.order_items i WHERE i.order_id=o.id AND i.prepaid_package_id IS NOT NULL));
 GET DIAGNOSTICS cancelled=ROW_COUNT;
 DELETE FROM public.orders o WHERE o.company_id=c AND o.id=ANY(ids)
 AND coalesce(o.order_source,'')<>'maquila' AND NOT EXISTS(SELECT 1 FROM public.maquila_deliveries m WHERE m.order_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM public.order_items i WHERE i.order_id=o.id AND i.prepaid_package_id IS NOT NULL);
 GET DIAGNOSTICS deleted=ROW_COUNT;
 UPDATE public.delete_otp_codes SET used=true WHERE id=challenge.id;
 RETURN jsonb_build_object('success',true,'deletedCount',deleted,'cancelledCount',cancelled);
END $$;
REVOKE ALL ON FUNCTION public.apply_order_delete_otp(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_order_delete_otp(uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
