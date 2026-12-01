-- Personnel and payment register, PEN. No payment processor or statutory payroll filing.
CREATE TABLE IF NOT EXISTS public.staff_people (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 source_type text CHECK(source_type IN ('vendedor','repartidor','operario')),
 source_id uuid, source_user_id uuid,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
 document text, phone text, email text, address text, emergency_contact text,
 position text, department text, contract_type text, hired_on date, ended_on date,
 scheme text NOT NULL DEFAULT 'unconfigured' CHECK(scheme IN ('unconfigured','base','base_commission','commission','base_extras','base_commission_extras')),
 base_monthly numeric(14,2) CHECK(base_monthly>=0),
 frequency text NOT NULL DEFAULT 'monthly' CHECK(frequency IN ('weekly','biweekly','monthly','other')),
 bank text, account_reference text, notes text, active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((source_type IS NULL)=(source_id IS NULL)),
 CHECK(ended_on IS NULL OR hired_on IS NULL OR ended_on>=hired_on),
 UNIQUE(company_id,source_type,source_id)
);
CREATE TABLE IF NOT EXISTS public.staff_liquidations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 person_id uuid NOT NULL REFERENCES public.staff_people(id),
 period date NOT NULL CHECK(extract(day from period)=1),
 scheme text NOT NULL,
 base numeric(14,2) NOT NULL CHECK(base>=0),
 commission numeric(14,2) NOT NULL CHECK(commission>=0),
 commission_source text NOT NULL,
 extras jsonb NOT NULL DEFAULT '[]', deductions jsonb NOT NULL DEFAULT '[]',
 extras_total numeric(14,2) NOT NULL CHECK(extras_total>=0),
 deductions_total numeric(14,2) NOT NULL CHECK(deductions_total>=0),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved')),
 notes text,
 created_by uuid NOT NULL, updated_by uuid NOT NULL,
 approved_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(person_id,period)
);
CREATE TABLE IF NOT EXISTS public.staff_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 liquidation_id uuid NOT NULL REFERENCES public.staff_liquidations(id),
 salary_amount numeric(14,2) NOT NULL CHECK(salary_amount>=0),
 commission_amount numeric(14,2) NOT NULL CHECK(commission_amount>=0),
 paid_on date NOT NULL, method text NOT NULL CHECK(method IN ('cash','transfer','yape','plin','other')),
 reference text, notes text, recorded_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 voided_at timestamptz, voided_by uuid, void_reason text,
 CHECK(salary_amount+commission_amount>0)
);
CREATE TABLE IF NOT EXISTS public.staff_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 company_id uuid NOT NULL, entity_id uuid NOT NULL, actor uuid NOT NULL,
 action text NOT NULL, before_data jsonb, after_data jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_payment_liq_idx ON public.staff_payments(liquidation_id);
CREATE INDEX IF NOT EXISTS staff_liq_company_period_idx ON public.staff_liquidations(company_id,period);
CREATE OR REPLACE FUNCTION public.staff_admin_company() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid;
BEGIN
 SELECT p.company_id INTO c FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.user_id WHERE p.user_id=auth.uid() AND r.role IN ('admin','superadmin') LIMIT 1;
 IF c IS NULL THEN RAISE EXCEPTION 'Acceso exclusivo a administración' USING ERRCODE='42501'; END IF;
 RETURN c;
END $$;
REVOKE ALL ON FUNCTION public.staff_admin_company() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.staff_admin_company() TO authenticated;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['staff_people','staff_liquidations','staff_payments','staff_audit'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
  EXECUTE format('DROP POLICY IF EXISTS staff_admin_read ON public.%I',t);
  EXECUTE format('CREATE POLICY staff_admin_read ON public.%I FOR SELECT TO authenticated USING (company_id=(SELECT public.staff_admin_company()))',t);
 END LOOP;
END $$;
-- Import source records without inventing contractual details or compensation.
CREATE OR REPLACE FUNCTION public.staff_sync_people() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); n integer;
BEGIN
 INSERT INTO public.staff_people(company_id,source_type,source_id,source_user_id,name,email,phone,position,active)
 SELECT c,s.kind,s.id,s.user_id,s.name,s.email,s.phone,s.position,coalesce(s.active,true)
 FROM (
 SELECT 'vendedor' kind,id,user_id,name,email,phone,'Vendedor' position,active,company_id FROM public.vendedores
 UNION ALL SELECT 'repartidor',id,user_id,name,email,phone,'Repartidor',active,company_id FROM public.repartidores
 UNION ALL SELECT 'operario',id,user_id,name,email,phone,'Operario',active,company_id FROM public.operarios
 ) s WHERE s.company_id=c ON CONFLICT(company_id,source_type,source_id) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
CREATE OR REPLACE FUNCTION public.staff_save_person(p_id uuid,p_data jsonb) RETURNS public.staff_people
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); x public.staff_people%ROWTYPE; old public.staff_people%ROWTYPE; outrow public.staff_people%ROWTYPE;
BEGIN
 x:=jsonb_populate_record(NULL::public.staff_people,p_data);
 IF x.scheme IS NULL OR x.frequency IS NULL OR (x.scheme IN ('base','base_commission','base_extras','base_commission_extras') AND x.base_monthly IS NULL) THEN RAISE EXCEPTION 'Configura el sueldo base y modalidad'; END IF;
 IF x.scheme='commission' THEN x.base_monthly:=0; END IF;
 IF p_id IS NOT NULL THEN
  SELECT * INTO old FROM public.staff_people WHERE id=p_id AND company_id=c FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ficha no disponible'; END IF;
  UPDATE public.staff_people SET name=trim(x.name),document=x.document,phone=x.phone,email=x.email,address=x.address,emergency_contact=x.emergency_contact,position=x.position,department=x.department,contract_type=x.contract_type,hired_on=x.hired_on,ended_on=x.ended_on,scheme=x.scheme,base_monthly=x.base_monthly,frequency=x.frequency,bank=x.bank,account_reference=x.account_reference,notes=x.notes,active=coalesce(x.active,true),updated_at=now() WHERE id=old.id RETURNING * INTO outrow;
 ELSE
  INSERT INTO public.staff_people(company_id,name,document,phone,email,address,emergency_contact,position,department,contract_type,hired_on,ended_on,scheme,base_monthly,frequency,bank,account_reference,notes,active)
  VALUES(c,trim(x.name),x.document,x.phone,x.email,x.address,x.emergency_contact,x.position,x.department,x.contract_type,x.hired_on,x.ended_on,x.scheme,x.base_monthly,x.frequency,x.bank,x.account_reference,x.notes,coalesce(x.active,true)) RETURNING * INTO outrow;
 END IF;
 INSERT INTO public.staff_audit(company_id,entity_id,actor,action,before_data,after_data) VALUES(c,outrow.id,auth.uid(),'person_saved',to_jsonb(old),to_jsonb(outrow));
 RETURN outrow;
END $$;

-- Matches the existing 20 L refill promotion rule; discounts on other products
-- do not reduce commissionable quantities.
CREATE OR REPLACE FUNCTION public.staff_commission_qty(q numeric,t numeric,u numeric,b numeric,n text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN q<=0 THEN 0 WHEN b<=0 OR NOT(lower(coalesce(n,'')) LIKE '%20l%' AND lower(coalesce(n,'')) LIKE '%recarga%') THEN q
 WHEN u>=CASE WHEN u<=7 THEN 5 ELSE b END THEN q WHEN t<=0 THEN 0
 ELSE least(q,round(t/CASE WHEN u<=7 THEN 5 ELSE b END)) END
$$;
CREATE OR REPLACE FUNCTION public.staff_commission_amount(p_person uuid,p_period date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); s public.staff_people%ROWTYPE; a timestamptz; b timestamptz; total numeric:=0;
BEGIN
 SELECT * INTO s FROM public.staff_people WHERE id=p_person AND company_id=c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ficha no disponible'; END IF;
 IF extract(day from p_period)<>1 THEN RAISE EXCEPTION 'Período inválido'; END IF;
 a:=p_period::timestamp AT TIME ZONE 'America/Lima'; b:=(p_period+interval '1 month') AT TIME ZONE 'America/Lima';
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
CREATE OR REPLACE FUNCTION public.staff_adjustment_total(p_items jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE x jsonb; n numeric:=0; amount numeric;
BEGIN
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)>50 THEN RAISE EXCEPTION 'Conceptos inválidos'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF coalesce(length(trim(x->>'label')),0) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Indica el concepto del ajuste'; END IF;
  amount:=(x->>'amount')::numeric;
  IF amount IS NULL OR amount<0 OR amount>1000000 OR amount<>round(amount,2) THEN RAISE EXCEPTION 'Importe de ajuste inválido'; END IF;
  n:=n+amount;
 END LOOP;
 RETURN n;
END $$;
-- Existing vendor commission payments are credited, not paid a second time.
CREATE OR REPLACE FUNCTION public.staff_legacy_commission(p_person uuid,p_period date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); s public.staff_people%ROWTYPE; n numeric;
BEGIN
 SELECT * INTO s FROM public.staff_people WHERE id=p_person AND company_id=c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ficha no disponible'; END IF;
 IF s.source_type IS DISTINCT FROM 'vendedor' THEN RETURN 0; END IF;
 IF EXISTS(SELECT 1 FROM public.commission_payments WHERE company_id=c AND vendedor_id=s.source_id AND (status='paid' OR paid_at IS NOT NULL) AND period_start<(p_period+interval '1 month')::date AND period_end>=p_period AND (period_start<p_period OR period_end>=(p_period+interval '1 month')::date)) THEN RAISE EXCEPTION 'Existe un pago de comisiones que cruza meses; conciliar antes de liquidar'; END IF;
 SELECT coalesce(sum(total_amount),0) INTO n FROM public.commission_payments WHERE company_id=c AND vendedor_id=s.source_id AND (status='paid' OR paid_at IS NOT NULL) AND period_start>=p_period AND period_end<(p_period+interval '1 month')::date;
 RETURN n;
END $$;
CREATE OR REPLACE FUNCTION public.staff_save_liquidation(p_person uuid,p_period date,p_base numeric,p_manual_commission numeric,p_extras jsonb,p_deductions jsonb,p_notes text,p_approve boolean) RETURNS public.staff_liquidations
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); s public.staff_people%ROWTYPE; old public.staff_liquidations%ROWTYPE; r public.staff_liquidations%ROWTYPE;
 co numeric:=0; ex numeric; de numeric; paid_s numeric:=0; paid_c numeric:=0; leg numeric; src text; base_due numeric; commission_due numeric;
BEGIN
 IF p_period IS NULL OR extract(day from p_period)<>1 OR p_period>date_trunc('month',now() AT TIME ZONE 'America/Lima')::date THEN RAISE EXCEPTION 'Período inválido'; END IF;
 SELECT * INTO s FROM public.staff_people WHERE id=p_person AND company_id=c FOR UPDATE;
 IF NOT FOUND OR s.scheme='unconfigured' THEN RAISE EXCEPTION 'Configura primero la modalidad de pago'; END IF;
 IF p_base IS NULL OR p_base<0 OR p_base>1000000 OR p_base<>round(p_base,2) THEN RAISE EXCEPTION 'Sueldo inválido'; END IF;
 IF s.scheme='commission' AND p_base<>0 THEN RAISE EXCEPTION 'La modalidad solo comisiones no tiene sueldo base'; END IF;
 IF s.scheme IN ('base_commission','commission','base_commission_extras') THEN
  IF s.source_type IS NOT NULL THEN co:=public.staff_commission_amount(s.id,p_period);src:='system';
  ELSE co:=coalesce(p_manual_commission,0);src:='manual'; END IF;
 ELSE src:='none'; END IF;
 IF co<0 OR co>1000000 OR co<>round(co,2) THEN RAISE EXCEPTION 'Comisión inválida'; END IF;
 ex:=public.staff_adjustment_total(p_extras);de:=public.staff_adjustment_total(p_deductions);
 IF de>p_base+co+ex THEN RAISE EXCEPTION 'Descuentos superiores a ingresos'; END IF;
 SELECT * INTO old FROM public.staff_liquidations WHERE person_id=s.id AND period=p_period FOR UPDATE;
 IF old.id IS NOT NULL THEN
  SELECT coalesce(sum(salary_amount),0),coalesce(sum(commission_amount),0) INTO paid_s,paid_c FROM public.staff_payments WHERE liquidation_id=old.id AND voided_at IS NULL;
 END IF;
 leg:=public.staff_legacy_commission(s.id,p_period);
 base_due:=greatest(0,p_base+ex-de); commission_due:=greatest(0,co-greatest(0,de-p_base-ex));
 IF paid_s>base_due OR paid_c+leg>commission_due THEN RAISE EXCEPTION 'La liquidación no puede quedar por debajo de los importes ya pagados'; END IF;
 INSERT INTO public.staff_liquidations(company_id,person_id,period,scheme,base,commission,commission_source,extras,deductions,extras_total,deductions_total,status,notes,created_by,updated_by,approved_at)
 VALUES(c,s.id,p_period,s.scheme,p_base,co,src,p_extras,p_deductions,ex,de,CASE WHEN p_approve THEN 'approved' ELSE 'draft' END,p_notes,auth.uid(),auth.uid(),CASE WHEN p_approve THEN now() ELSE NULL END)
 ON CONFLICT(person_id,period) DO UPDATE SET scheme=excluded.scheme,base=excluded.base,commission=excluded.commission,commission_source=excluded.commission_source,extras=excluded.extras,deductions=excluded.deductions,extras_total=excluded.extras_total,deductions_total=excluded.deductions_total,status=excluded.status,notes=excluded.notes,updated_by=auth.uid(),approved_at=excluded.approved_at,updated_at=now() RETURNING * INTO r;
 INSERT INTO public.staff_audit(company_id,entity_id,actor,action,before_data,after_data) VALUES(c,r.id,auth.uid(),CASE WHEN p_approve THEN 'liquidation_approved' ELSE 'liquidation_draft' END,to_jsonb(old),to_jsonb(r));
 RETURN r;
END $$;
CREATE OR REPLACE FUNCTION public.staff_record_payment(p_id uuid,p_liquidation uuid,p_salary numeric,p_commission numeric,p_date date,p_method text,p_reference text,p_notes text) RETURNS public.staff_payments
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); l public.staff_liquidations%ROWTYPE; r public.staff_payments%ROWTYPE; person uuid; a numeric; b numeric; leg numeric;
BEGIN
 SELECT person_id INTO person FROM public.staff_liquidations WHERE id=p_liquidation AND company_id=c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Liquidación no disponible'; END IF;
 PERFORM 1 FROM public.staff_people WHERE id=person AND company_id=c FOR UPDATE;
 SELECT * INTO l FROM public.staff_liquidations WHERE id=p_liquidation AND company_id=c FOR UPDATE;
 SELECT * INTO r FROM public.staff_payments WHERE id=p_id AND company_id=c;
 IF FOUND THEN
  IF r.liquidation_id=p_liquidation AND r.salary_amount=p_salary AND r.commission_amount=p_commission AND r.paid_on=p_date AND r.method=p_method AND r.reference IS NOT DISTINCT FROM p_reference AND r.notes IS NOT DISTINCT FROM p_notes AND r.voided_at IS NULL THEN RETURN r; END IF;
  RAISE EXCEPTION 'Identificador de pago ya utilizado';
 END IF;
 IF l.status<>'approved' OR p_salary IS NULL OR p_commission IS NULL OR p_salary<0 OR p_commission<0 OR p_salary+p_commission<=0 OR p_salary<>round(p_salary,2) OR p_commission<>round(p_commission,2) OR p_date IS NULL OR p_date>(now() AT TIME ZONE 'America/Lima')::date THEN RAISE EXCEPTION 'Pago inválido o liquidación no aprobada'; END IF;
 SELECT coalesce(sum(salary_amount),0),coalesce(sum(commission_amount),0) INTO a,b FROM public.staff_payments WHERE liquidation_id=l.id AND voided_at IS NULL;
 leg:=public.staff_legacy_commission(person,l.period);
 IF p_salary+a>greatest(0,l.base+l.extras_total-l.deductions_total) OR p_commission+b+leg>greatest(0,l.commission-greatest(0,l.deductions_total-l.base-l.extras_total)) THEN RAISE EXCEPTION 'El pago excede el saldo pendiente'; END IF;
 INSERT INTO public.staff_payments(id,company_id,liquidation_id,salary_amount,commission_amount,paid_on,method,reference,notes,recorded_by) VALUES(p_id,c,l.id,p_salary,p_commission,p_date,p_method,p_reference,p_notes,auth.uid()) RETURNING * INTO r;
 INSERT INTO public.staff_audit(company_id,entity_id,actor,action,after_data) VALUES(c,r.id,auth.uid(),'payment_recorded',to_jsonb(r));
 RETURN r;
END $$;
CREATE OR REPLACE FUNCTION public.staff_void_payment(p_id uuid,p_reason text) RETURNS public.staff_payments
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); person uuid; old public.staff_payments%ROWTYPE; r public.staff_payments%ROWTYPE;
BEGIN
 SELECT l.person_id INTO person FROM public.staff_payments p JOIN public.staff_liquidations l ON l.id=p.liquidation_id WHERE p.id=p_id AND p.company_id=c;
 IF NOT FOUND OR coalesce(length(trim(p_reason)),0)<8 THEN RAISE EXCEPTION 'Indica un motivo de anulación'; END IF;
 PERFORM 1 FROM public.staff_people WHERE id=person AND company_id=c FOR UPDATE;
 SELECT * INTO old FROM public.staff_payments WHERE id=p_id AND company_id=c FOR UPDATE;
 IF old.voided_at IS NOT NULL THEN RAISE EXCEPTION 'Pago ya anulado'; END IF;
 UPDATE public.staff_payments SET voided_at=now(),voided_by=auth.uid(),void_reason=trim(p_reason) WHERE id=p_id RETURNING * INTO r;
 INSERT INTO public.staff_audit(company_id,entity_id,actor,action,before_data,after_data) VALUES(c,r.id,auth.uid(),'payment_voided',to_jsonb(old),to_jsonb(r));
 RETURN r;
END $$;
-- Existing commission module may still record legacy payments; block overlapping
-- paid entries after the payroll ledger has registered commission cash.
CREATE OR REPLACE FUNCTION public.staff_guard_legacy_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s uuid;
BEGIN
 IF NEW.status='paid' OR NEW.paid_at IS NOT NULL THEN
  SELECT id INTO s FROM public.staff_people WHERE company_id=NEW.company_id AND source_type='vendedor' AND source_id=NEW.vendedor_id FOR UPDATE;
  IF s IS NOT NULL AND EXISTS(SELECT 1 FROM public.staff_liquidations l JOIN public.staff_payments p ON p.liquidation_id=l.id WHERE l.person_id=s AND l.period<=NEW.period_end AND (l.period+interval '1 month')::date>NEW.period_start AND p.voided_at IS NULL AND p.commission_amount>0) THEN RAISE EXCEPTION 'Comisión ya registrada en Personal y pagos; no duplicar pago'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS staff_guard_legacy_payment ON public.commission_payments;
CREATE TRIGGER staff_guard_legacy_payment BEFORE INSERT OR UPDATE ON public.commission_payments FOR EACH ROW EXECUTE FUNCTION public.staff_guard_legacy_payment();

REVOKE ALL ON FUNCTION public.staff_sync_people(),public.staff_save_person(uuid,jsonb),public.staff_commission_amount(uuid,date),public.staff_legacy_commission(uuid,date),public.staff_save_liquidation(uuid,date,numeric,numeric,jsonb,jsonb,text,boolean),public.staff_record_payment(uuid,uuid,numeric,numeric,date,text,text,text),public.staff_void_payment(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.staff_sync_people(),public.staff_save_person(uuid,jsonb),public.staff_commission_amount(uuid,date),public.staff_legacy_commission(uuid,date),public.staff_save_liquidation(uuid,date,numeric,numeric,jsonb,jsonb,text,boolean),public.staff_record_payment(uuid,uuid,numeric,numeric,date,text,text,text),public.staff_void_payment(uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
