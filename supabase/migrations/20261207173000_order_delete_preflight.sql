-- Report blockers before sending an OTP. Keep the final atomic deletion guard unchanged.
CREATE OR REPLACE FUNCTION public.order_delete_preflight(p_actor uuid,p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; expected int; matched int; result jsonb;
BEGIN
 SELECT p.company_id INTO c FROM public.profiles p WHERE p.user_id=p_actor
 AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL THEN RAISE EXCEPTION 'Acceso administrativo requerido' USING ERRCODE='42501'; END IF;
 SELECT count(DISTINCT id) INTO expected FROM unnest(p_ids) AS t(id);
 IF expected=0 OR expected>1000 OR array_position(p_ids,NULL::uuid) IS NOT NULL THEN RAISE EXCEPTION 'Selección inválida'; END IF;
 SELECT count(*) INTO matched FROM public.orders WHERE company_id=c AND id=ANY(p_ids);
 IF matched<>expected THEN RAISE EXCEPTION 'Algún pedido ya no existe o no pertenece a tu empresa'; END IF;
 WITH checked AS (
   SELECT o.id,o.customer_name,array_remove(ARRAY[
     CASE WHEN o.status='delivered' THEN 'Entrega confirmada' END,
     CASE WHEN EXISTS(SELECT 1 FROM public.prepaid_package_usages u WHERE u.order_id=o.id) THEN 'Retiro prepago registrado' END,
     CASE WHEN EXISTS(SELECT 1 FROM public.segurfact_emissions e WHERE e.order_id=o.id) THEN 'Emisión de comprobante registrada' END,
     CASE WHEN EXISTS(SELECT 1 FROM public.invoice_requests r WHERE r.order_id=o.id AND (r.status<>'pending' OR r.invoice_file_url IS NOT NULL)) THEN 'Comprobante en proceso o emitido' END,
     CASE WHEN EXISTS(SELECT 1 FROM public.stock_movements s WHERE s.reference_id=o.id) THEN 'Movimiento de inventario registrado' END
   ],NULL) AS reasons
   FROM public.orders o WHERE o.company_id=c AND o.id=ANY(p_ids)
 )
 SELECT jsonb_build_object('eligibleIds',coalesce(jsonb_agg(id ORDER BY id) FILTER(WHERE cardinality(reasons)=0),'[]'::jsonb),
 'blocked',coalesce(jsonb_agg(jsonb_build_object('id',id,'customerName',customer_name,'reasons',reasons) ORDER BY customer_name,id) FILTER(WHERE cardinality(reasons)>0),'[]'::jsonb))
 INTO result FROM checked;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.order_delete_preflight(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.order_delete_preflight(uuid,uuid[]) TO service_role;
NOTIFY pgrst,'reload schema';
