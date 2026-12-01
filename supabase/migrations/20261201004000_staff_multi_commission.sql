-- A single payroll identity may own multiple existing operational profiles.
ALTER TABLE public.staff_people ADD COLUMN IF NOT EXISTS payroll_parent_id uuid REFERENCES public.staff_people(id) ON DELETE RESTRICT;
ALTER TABLE public.staff_people ADD CONSTRAINT staff_linked_inactive CHECK(payroll_parent_id IS NULL OR (NOT active AND payroll_parent_id<>id));
CREATE INDEX IF NOT EXISTS staff_payroll_parent_idx ON public.staff_people(payroll_parent_id);
ALTER TABLE public.staff_people ALTER COLUMN frequency SET DEFAULT 'biweekly';
ALTER TABLE public.staff_liquidations ADD COLUMN IF NOT EXISTS commission_breakdown jsonb NOT NULL DEFAULT '[]';
CREATE OR REPLACE FUNCTION public.staff_commission_single_period(p_person uuid,p_period date,p_end date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); s public.staff_people%ROWTYPE; a timestamptz; b timestamptz; total numeric:=0;
BEGIN
 SELECT * INTO s FROM public.staff_people WHERE id=p_person AND company_id=c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ficha no disponible'; END IF;
 IF NOT public.staff_valid_period(p_period,p_end) THEN RAISE EXCEPTION 'Período inválido'; END IF;
 a:=p_period::timestamp AT TIME ZONE 'America/Lima'; b:=p_end::timestamp AT TIME ZONE 'America/Lima';
 IF s.source_type='vendedor' THEN
  SELECT coalesce(sum(x.amount),0) INTO total FROM (
   SELECT public.staff_commission_qty(greatest(0,i.quantity-coalesce(u.qty,0)),greatest(0,i.total-coalesce(u.qty,0)*i.unit_price),i.unit_price,coalesce(pr.price,0),i.product_name)*coalesce(pr.commission_amount,0) amount
   FROM public.orders o JOIN public.order_items i ON i.order_id=o.id JOIN public.products pr ON pr.id=i.product_id AND pr.company_id=c
   LEFT JOIN LATERAL (SELECT sum(pu.quantity_used) qty FROM public.prepaid_package_usages pu JOIN public.customer_prepaid_packages p ON p.id=pu.package_id WHERE pu.order_id=o.id AND p.product_id=i.product_id AND pu.legacy_reconciled) u ON true
   WHERE o.company_id=c AND o.vendedor_id=s.source_id AND o.status='delivered' AND o.delivered_at>=a AND o.delivered_at<b AND i.prepaid_package_id IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=c AND e.commission_type='vendedor' AND e.target_id=s.source_id AND e.source_key='order:'||o.id||':'||i.product_id)
   UNION ALL
   SELECT p.total_units*coalesce(pr.commission_amount,0) FROM public.customer_prepaid_packages p JOIN public.products pr ON pr.id=p.product_id AND pr.company_id=c
   WHERE p.company_id=c AND p.vendedor_id=s.source_id AND p.created_at>=a AND p.created_at<b
   AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=c AND e.commission_type='vendedor' AND e.target_id=s.source_id AND e.source_key='prepaid:'||p.id||':'||p.product_id)
  ) x;
 ELSIF s.source_type='repartidor' THEN
  SELECT coalesce(sum((CASE WHEN i.prepaid_package_id IS NOT NULL THEN i.quantity ELSE public.staff_commission_qty(i.quantity,i.total,i.unit_price,coalesce(pr.price,0),i.product_name) END)*coalesce(pr.repartidor_commission_amount,0)),0) INTO total
  FROM public.orders o JOIN public.order_items i ON i.order_id=o.id JOIN public.products pr ON pr.id=i.product_id AND pr.company_id=c
  WHERE o.company_id=c AND o.repartidor_id=s.source_id AND o.status='delivered' AND o.delivered_at>=a AND o.delivered_at<b
  AND NOT (o.delivered_at>='2026-11-29 00:00-05'::timestamptz AND (regexp_replace(lower(coalesce(o.repartidor_name,'')),'[^a-z0-9]','','g') LIKE '%recojoenplanta%' OR
  coalesce(2*6371000*asin(sqrt(least(1,power(sin(radians((o.delivery_latitude+10.7317391)/2)),2)+cos(radians(-10.7317391))*cos(radians(o.delivery_latitude))*power(sin(radians((o.delivery_longitude+77.7786977)/2)),2))))<=200,false)))
  AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=c AND e.commission_type='repartidor' AND e.target_id=s.source_id AND e.source_key='order:'||o.id||':'||i.product_id);
 ELSIF s.source_type='operario' THEN
  SELECT coalesce(sum(p.quantity*coalesce(pr.operario_commission_amount,0)),0) INTO total FROM public.production_history p JOIN public.products pr ON pr.id=p.product_id AND pr.company_id=c
  WHERE p.company_id=c AND p.produced_by=s.source_user_id AND p.produced_at>=a AND p.produced_at<b
  AND NOT EXISTS(SELECT 1 FROM public.commission_exclusions e WHERE e.company_id=c AND e.commission_type='operario' AND e.target_id=s.source_id AND e.source_key='production:'||p.id||':'||p.product_id);
 END IF;
 RETURN round(greatest(total,0),2);
END $$;
CREATE OR REPLACE FUNCTION public.staff_legacy_single_period(p_person uuid,p_period date,p_end date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); s public.staff_people%ROWTYPE; n numeric;
BEGIN
 SELECT * INTO s FROM public.staff_people WHERE id=p_person AND company_id=c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ficha no disponible'; END IF;
 IF s.source_type IS DISTINCT FROM 'vendedor' THEN RETURN 0; END IF;
 IF EXISTS(SELECT 1 FROM public.commission_payments WHERE company_id=c AND vendedor_id=s.source_id AND (status='paid' OR paid_at IS NOT NULL) AND period_start<p_end AND period_end>=p_period AND (period_start<p_period OR period_end>=p_end)) THEN RAISE EXCEPTION 'Existe un pago de comisiones que cruza períodos; conciliar antes de liquidar'; END IF;
 SELECT coalesce(sum(total_amount),0) INTO n FROM public.commission_payments WHERE company_id=c AND vendedor_id=s.source_id AND (status='paid' OR paid_at IS NOT NULL) AND period_start>=p_period AND period_end<p_end;
 RETURN n;
END $$;
CREATE OR REPLACE FUNCTION public.staff_commission_breakdown(p_person uuid,p_period date,p_end date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); result jsonb;
BEGIN
 IF NOT public.staff_valid_period(p_period,p_end) OR NOT EXISTS(SELECT 1 FROM public.staff_people WHERE id=p_person AND company_id=c AND payroll_parent_id IS NULL) THEN RAISE EXCEPTION 'Ficha o período no disponible'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('role',kind,'amount',amount) ORDER BY kind),'[]'::jsonb) INTO result FROM (
 SELECT source_type kind,sum(public.staff_commission_single_period(id,p_period,p_end)) amount FROM public.staff_people
 WHERE company_id=c AND (id=p_person OR payroll_parent_id=p_person) AND source_type IS NOT NULL GROUP BY source_type
 ) q;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.staff_commission_period(p_person uuid,p_period date,p_end date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce(sum((x->>'amount')::numeric),0) FROM jsonb_array_elements(public.staff_commission_breakdown(p_person,p_period,p_end)) x
$$;
CREATE OR REPLACE FUNCTION public.staff_legacy_period(p_person uuid,p_period date,p_end date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); n numeric;
BEGIN
 IF NOT public.staff_valid_period(p_period,p_end) OR NOT EXISTS(SELECT 1 FROM public.staff_people WHERE id=p_person AND company_id=c AND payroll_parent_id IS NULL) THEN RAISE EXCEPTION 'Ficha o período no disponible'; END IF;
 SELECT coalesce(sum(public.staff_legacy_single_period(id,p_period,p_end)),0) INTO n FROM public.staff_people WHERE company_id=c AND (id=p_person OR payroll_parent_id=p_person) AND source_type='vendedor';
 RETURN n;
END $$;
CREATE OR REPLACE FUNCTION public.staff_save_period_liquidation(p_person uuid,p_period date,p_end date,p_base numeric,p_manual_commission numeric,p_extras jsonb,p_deductions jsonb,p_notes text,p_approve boolean) RETURNS public.staff_liquidations
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); s public.staff_people%ROWTYPE; old public.staff_liquidations%ROWTYPE; r public.staff_liquidations%ROWTYPE;
 co numeric:=0; ex numeric; de numeric; paid_s numeric:=0; paid_c numeric:=0; leg numeric; src text; base_due numeric; commission_due numeric;
BEGIN
 IF NOT public.staff_valid_period(p_period,p_end) OR p_period>(now() AT TIME ZONE 'America/Lima')::date THEN RAISE EXCEPTION 'Período inválido'; END IF;
 SELECT * INTO s FROM public.staff_people WHERE id=p_person AND company_id=c FOR UPDATE;
 IF NOT FOUND OR s.payroll_parent_id IS NOT NULL OR s.scheme='unconfigured' THEN RAISE EXCEPTION 'Configura primero la modalidad de pago'; END IF;
 IF EXISTS(SELECT 1 FROM public.staff_liquidations WHERE person_id=s.id AND period<p_end AND period_end>p_period AND (period<>p_period OR period_end<>p_end)) THEN RAISE EXCEPTION 'Ya existe una liquidación superpuesta; revisa el período'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.staff_liquidations WHERE person_id=s.id AND period=p_period AND period_end=p_end) AND ((s.frequency='biweekly') IS DISTINCT FROM (p_end<>(date_trunc('month',p_period)+interval '1 month')::date OR extract(day from p_period)=16)) THEN RAISE EXCEPTION 'Selecciona el período que corresponde a la frecuencia del trabajador'; END IF;
 IF s.scheme IN ('base','base_commission','base_extras','base_commission_extras') AND s.base_monthly IS NULL THEN RAISE EXCEPTION 'Configura primero el sueldo fijo pactado'; END IF;
 IF p_base IS NULL OR p_base<0 OR p_base>1000000 OR p_base<>round(p_base,2) THEN RAISE EXCEPTION 'Sueldo inválido'; END IF;
 IF s.scheme='commission' AND p_base<>0 THEN RAISE EXCEPTION 'La modalidad solo comisiones no tiene sueldo base'; END IF;
 IF s.scheme IN ('base_commission','commission','base_commission_extras') THEN
  IF s.source_type IS NOT NULL THEN co:=public.staff_commission_period(s.id,p_period,p_end);src:='system';
  ELSE co:=coalesce(p_manual_commission,0);src:='manual'; END IF;
 ELSE src:='none'; END IF;
 IF co<0 OR co>1000000 OR co<>round(co,2) THEN RAISE EXCEPTION 'Comisión inválida'; END IF;
 ex:=public.staff_adjustment_total(p_extras);de:=public.staff_adjustment_total(p_deductions);
 IF de>p_base+co+ex THEN RAISE EXCEPTION 'Descuentos superiores a ingresos'; END IF;
 SELECT * INTO old FROM public.staff_liquidations WHERE person_id=s.id AND period=p_period FOR UPDATE;
 IF old.id IS NOT NULL THEN
  SELECT coalesce(sum(salary_amount),0),coalesce(sum(commission_amount),0) INTO paid_s,paid_c FROM public.staff_payments WHERE liquidation_id=old.id AND voided_at IS NULL;
 END IF;
 leg:=public.staff_legacy_period(s.id,p_period,p_end);
 base_due:=greatest(0,p_base+ex-de); commission_due:=greatest(0,co-greatest(0,de-p_base-ex));
 IF paid_s>base_due OR paid_c+leg>commission_due THEN RAISE EXCEPTION 'La liquidación no puede quedar por debajo de los importes ya pagados'; END IF;
 INSERT INTO public.staff_liquidations(company_id,person_id,period,period_end,scheme,base,commission,commission_source,commission_breakdown,extras,deductions,extras_total,deductions_total,status,notes,created_by,updated_by,approved_at)
 VALUES(c,s.id,p_period,p_end,s.scheme,p_base,co,src,CASE WHEN src='system' THEN public.staff_commission_breakdown(s.id,p_period,p_end) ELSE '[]'::jsonb END,p_extras,p_deductions,ex,de,CASE WHEN p_approve THEN 'approved' ELSE 'draft' END,p_notes,auth.uid(),auth.uid(),CASE WHEN p_approve THEN now() ELSE NULL END)
 ON CONFLICT(person_id,period) DO UPDATE SET scheme=excluded.scheme,base=excluded.base,commission=excluded.commission,commission_source=excluded.commission_source,commission_breakdown=excluded.commission_breakdown,extras=excluded.extras,deductions=excluded.deductions,extras_total=excluded.extras_total,deductions_total=excluded.deductions_total,status=excluded.status,notes=excluded.notes,updated_by=auth.uid(),approved_at=excluded.approved_at,updated_at=now() RETURNING * INTO r;
 INSERT INTO public.staff_audit(company_id,entity_id,actor,action,before_data,after_data) VALUES(c,r.id,auth.uid(),CASE WHEN p_approve THEN 'liquidation_approved' ELSE 'liquidation_draft' END,to_jsonb(old),to_jsonb(r));
 RETURN r;
END $$;
CREATE OR REPLACE FUNCTION public.staff_guard_legacy_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s uuid;
BEGIN
 IF NEW.status='paid' OR NEW.paid_at IS NOT NULL THEN
  SELECT coalesce(payroll_parent_id,id) INTO s FROM public.staff_people WHERE company_id=NEW.company_id AND source_type='vendedor' AND source_id=NEW.vendedor_id;
  IF s IS NOT NULL THEN PERFORM 1 FROM public.staff_people WHERE id=s AND company_id=NEW.company_id FOR UPDATE; END IF;
  IF s IS NOT NULL AND EXISTS(SELECT 1 FROM public.staff_liquidations l JOIN public.staff_payments p ON p.liquidation_id=l.id WHERE l.person_id=s AND l.period<=NEW.period_end AND l.period_end>NEW.period_start AND p.voided_at IS NULL AND p.commission_amount>0) THEN RAISE EXCEPTION 'Comisión ya registrada en Personal y pagos; no duplicar pago'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.staff_link_profile(p_person uuid,p_profile uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); parent public.staff_people%ROWTYPE; child public.staff_people%ROWTYPE;
BEGIN
 IF p_person=p_profile THEN RAISE EXCEPTION 'Selecciona otra ficha'; END IF;
 PERFORM 1 FROM public.staff_people WHERE company_id=c AND id IN(p_person,p_profile) ORDER BY id FOR UPDATE;
 SELECT * INTO parent FROM public.staff_people WHERE id=p_person AND company_id=c;
 SELECT * INTO child FROM public.staff_people WHERE id=p_profile AND company_id=c;
 IF parent.id IS NULL OR child.id IS NULL OR NOT parent.active OR parent.payroll_parent_id IS NOT NULL OR child.payroll_parent_id IS NOT NULL OR child.source_type IS NULL OR parent.source_type IS NULL OR NOT child.active THEN RAISE EXCEPTION 'Perfiles no disponibles'; END IF;
 IF EXISTS(SELECT 1 FROM public.staff_people WHERE payroll_parent_id=child.id) OR EXISTS(SELECT 1 FROM public.staff_liquidations WHERE person_id IN(parent.id,child.id)) THEN RAISE EXCEPTION 'Hay vínculos o liquidaciones previas; requiere conciliación administrativa'; END IF;
 UPDATE public.staff_people SET payroll_parent_id=parent.id,active=false,updated_at=now() WHERE id=child.id;
 INSERT INTO public.staff_audit(company_id,entity_id,actor,action,before_data,after_data) VALUES(c,child.id,auth.uid(),'profile_linked',jsonb_build_object('active',child.active),jsonb_build_object('payroll_parent_id',parent.id,'active',false));
END $$;
REVOKE ALL ON FUNCTION public.staff_commission_single_period(uuid,date,date),public.staff_legacy_single_period(uuid,date,date),public.staff_commission_breakdown(uuid,date,date),public.staff_link_profile(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.staff_commission_breakdown(uuid,date,date),public.staff_link_profile(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
