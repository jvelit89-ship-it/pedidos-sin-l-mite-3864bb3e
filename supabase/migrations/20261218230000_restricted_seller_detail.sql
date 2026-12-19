-- Restricted seller read-only detail and personal commissions. No general table/stock access.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.restricted_seller_order_detail(p_order uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity(); result jsonb;
BEGIN
 SELECT jsonb_build_object(
  'id',o.id,'tracking_code',o.tracking_code,'created_at',o.created_at,'delivery_date',o.delivery_date,'delivered_at',o.delivered_at,
  'status',CASE WHEN o.status IN ('pending','backorder') THEN 'recibido' ELSE o.status::text END,
  'total',o.total,'customer_name',o.customer_name,
  'delivery_address',CASE WHEN EXISTS(SELECT 1 FROM public.customers c WHERE c.id=o.customer_id AND c.company_id=v.company_id AND c.restricted_created_by=v.user_id AND c.vendedor_id=v.id) THEN o.delivery_address ELSE NULL END,
  'vendedor_name',coalesce(o.vendedor_name,v.name),'repartidor_name',o.repartidor_name,
  'notes',CASE WHEN o.created_by=v.user_id THEN o.notes ELSE NULL END,
  'items',coalesce((SELECT jsonb_agg(jsonb_build_object('product_name',i.product_name,'quantity',i.quantity,'unit_price',i.unit_price,'total',i.total) ORDER BY i.id)
     FROM public.order_items i WHERE i.order_id=o.id AND i.company_id=v.company_id),'[]'::jsonb)
 ) INTO result FROM public.orders o WHERE o.id=p_order AND o.company_id=v.company_id AND o.vendedor_id=v.id;
 IF result IS NULL THEN RAISE EXCEPTION 'Pedido no disponible' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.restricted_seller_commissions(p_start date,p_end date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity(); start_at timestamptz; end_at timestamptz; result jsonb;
BEGIN
 IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end) OR p_end<p_start OR p_end-p_start>30 THEN RAISE EXCEPTION 'Periodo inválido'; END IF;
 start_at:=p_start::timestamp AT TIME ZONE 'America/Lima';
 end_at:=(p_end+1)::timestamp AT TIME ZONE 'America/Lima';
 WITH orders_in_range AS (
  SELECT o.id,o.customer_name,o.status='delivered' earned,CASE WHEN o.status='delivered' THEN o.delivered_at ELSE o.created_at END order_date
  FROM public.orders o WHERE o.company_id=v.company_id AND o.vendedor_id=v.id AND NOT o.commission_exempt AND
   ((o.status='delivered' AND o.delivered_at>=start_at AND o.delivered_at<end_at) OR
   (o.status NOT IN ('delivered','cancelled') AND o.created_at>=start_at AND o.created_at<end_at))
 ), order_lines AS (
  SELECT o.id order_id,'order'::text source_type,o.order_date,o.customer_name,i.product_name,i.quantity::numeric quantity,o.earned,
   public.staff_commission_qty(greatest(0,i.quantity-coalesce(u.qty,0)),greatest(0,i.total-coalesce(u.qty,0)*i.unit_price),i.unit_price,coalesce(pr.price,0),i.product_name) commissionable_quantity,
   coalesce(pr.commission_amount,0) rate
  FROM orders_in_range o JOIN public.order_items i ON i.order_id=o.id AND i.company_id=v.company_id
  LEFT JOIN public.products pr ON pr.id=i.product_id AND pr.company_id=v.company_id
  LEFT JOIN LATERAL (SELECT sum(pu.quantity_used) qty FROM public.prepaid_package_usages pu JOIN public.customer_prepaid_packages cp ON cp.id=pu.package_id AND cp.company_id=v.company_id WHERE pu.order_id=o.id AND pu.company_id=v.company_id AND cp.product_id=i.product_id AND pu.legacy_reconciled) u ON true
  WHERE i.prepaid_package_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=v.company_id AND e.commission_type='vendedor' AND e.target_id=v.id AND e.source_key='order:'||o.id||':'||i.product_id)
 ), prepaid_lines AS (
  SELECT cp.id order_id,'prepaid'::text source_type,cp.created_at order_date,coalesce(c.name,'Cliente')||' (Prepago)' customer_name,
   coalesce(pr.name,'Producto') product_name,cp.total_units::numeric quantity,true earned,cp.total_units::numeric commissionable_quantity,coalesce(pr.commission_amount,0) rate
  FROM public.customer_prepaid_packages cp LEFT JOIN public.products pr ON pr.id=cp.product_id AND pr.company_id=v.company_id
   LEFT JOIN public.customers c ON c.id=cp.customer_id AND c.company_id=v.company_id
  WHERE cp.company_id=v.company_id AND cp.vendedor_id=v.id AND NOT cp.commission_exempt AND cp.created_at>=start_at AND cp.created_at<end_at
   AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=v.company_id AND e.commission_type='vendedor' AND e.target_id=v.id AND e.source_key='prepaid:'||cp.id||':'||cp.product_id)
 ), lines AS (
   SELECT *,commissionable_quantity*rate total_commission,(order_date AT TIME ZONE 'America/Lima')::date business_date FROM (SELECT * FROM order_lines UNION ALL SELECT * FROM prepaid_lines)x
 ), groups AS (
   SELECT *,extract(day from business_date)<=15 first_period FROM lines
 ), daily AS (
   SELECT business_date AS date,sum(commissionable_quantity) units,round(sum(total_commission),2) commission
   FROM groups WHERE earned AND commissionable_quantity>0 AND total_commission>0 GROUP BY business_date
 )
 SELECT jsonb_build_object(
  'period1_units',coalesce(sum(commissionable_quantity) FILTER(WHERE earned AND first_period),0),
  'period1_commission',round(coalesce(sum(total_commission) FILTER(WHERE earned AND first_period),0),2),
  'period2_units',coalesce(sum(commissionable_quantity) FILTER(WHERE earned AND NOT first_period),0),
  'period2_commission',round(coalesce(sum(total_commission) FILTER(WHERE earned AND NOT first_period),0),2),
  'total_units',coalesce(sum(commissionable_quantity) FILTER(WHERE earned),0),
  'total_commission',round(coalesce(sum(total_commission) FILTER(WHERE earned),0),2),
  'pending_units',coalesce(sum(commissionable_quantity) FILTER(WHERE NOT earned),0),
  'pending_commission',round(coalesce(sum(total_commission) FILTER(WHERE NOT earned),0),2),
  'details',coalesce(jsonb_agg(jsonb_build_object('order_id',order_id,'source_type',source_type,'order_date',order_date,'customer_name',customer_name,'product_name',product_name,'quantity',quantity,'commissionable_quantity',commissionable_quantity,'total_commission',round(total_commission,2)) ORDER BY order_date DESC) FILTER(WHERE earned AND commissionable_quantity>0 AND total_commission>0),'[]'::jsonb),
  'pending_details',coalesce(jsonb_agg(jsonb_build_object('order_id',order_id,'source_type',source_type,'order_date',order_date,'customer_name',customer_name,'product_name',product_name,'quantity',quantity,'commissionable_quantity',commissionable_quantity,'total_commission',round(total_commission,2)) ORDER BY order_date DESC) FILTER(WHERE NOT earned AND commissionable_quantity>0 AND total_commission>0),'[]'::jsonb),
  'daily',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.date DESC) FROM daily d),'[]'::jsonb)
 ) INTO result FROM groups;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.restricted_seller_order_detail(uuid), public.restricted_seller_commissions(date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.restricted_seller_order_detail(uuid), public.restricted_seller_commissions(date,date) TO authenticated;
CREATE OR REPLACE FUNCTION public.hr_quality_request_guard() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE claims jsonb:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
 path text:=current_setting('request.path',true); method text:=current_setting('request.method',true);
BEGIN
 IF claims->>'role'='quality_field' OR claims->'app_metadata'->>'quality_agent'='true' THEN
  IF claims->>'role' IS DISTINCT FROM 'quality_field' OR NOT EXISTS(SELECT 1 FROM public.quality_agents a JOIN public.user_roles r ON r.user_id=a.user_id WHERE a.user_id=auth.uid() AND a.active AND r.role::text='calidad') THEN RAISE EXCEPTION 'Cuenta de calidad no habilitada' USING ERRCODE='42501'; END IF;
  IF method IN ('GET','HEAD') AND path IN ('/profiles','/user_roles') THEN RETURN; END IF;
  IF method='POST' AND path IN ('/rpc/quality_customers','/rpc/quality_customer_detail','/rpc/quality_shift','/rpc/quality_position','/rpc/quality_save_visit') THEN RETURN; END IF;
  RAISE EXCEPTION 'Acceso exclusivo a Calidad y visitas' USING ERRCODE='42501';
 END IF;
 IF NOT public.is_restricted_seller(auth.uid()) THEN RETURN; END IF;
 IF method IN ('GET','HEAD') AND path IN ('/profiles','/user_roles','/vendedores') THEN RETURN; END IF;
 IF method='POST' AND path IN ('/rpc/restricted_seller_home','/rpc/restricted_register_customer','/rpc/restricted_create_order','/rpc/restricted_lookup_customer','/rpc/restricted_seller_order_detail','/rpc/restricted_seller_commissions') THEN RETURN; END IF;
 RAISE EXCEPTION 'Acceso de vendedor restringido' USING ERRCODE='42501';
END $$;


NOTIFY pgrst, 'reload schema';
COMMIT;
