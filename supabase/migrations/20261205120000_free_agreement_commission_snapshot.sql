-- Snapshot the no-commission policy of an active free agreement on new ordinary orders/prepayments.
-- Existing orders and payroll history are not rewritten; use the existing audited OTP exclusion.
ALTER TABLE public.orders ADD COLUMN commission_exempt boolean NOT NULL DEFAULT false;
ALTER TABLE public.customer_prepaid_packages ADD COLUMN commission_exempt boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.maquila_customer_commission_exempt(p_company uuid,p_customer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.maquila_agreements a
 WHERE a.company_id=p_company AND a.customer_id=p_customer AND a.unit_price=0
 AND a.commission_seller_id IS NULL AND a.commission_driver_mode='none'
 AND public.maquila_valid(a))
$$;
REVOKE ALL ON FUNCTION public.maquila_customer_commission_exempt(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.maquila_snapshot_ordinary_commission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  -- Maquila deliveries already have immutable purchase/driver snapshots.
  IF TG_TABLE_NAME='orders' AND to_jsonb(NEW)->>'order_source'='maquila' THEN
   NEW.commission_exempt:=false;
  ELSE
   NEW.commission_exempt:=public.maquila_customer_commission_exempt(NEW.company_id,NEW.customer_id);
  END IF;
 ELSE
  NEW.commission_exempt:=OLD.commission_exempt;
  -- If a pending ordinary order changes customer, evaluate the newly selected customer.
  IF TG_TABLE_NAME='orders' AND coalesce(to_jsonb(OLD)->>'status','') NOT IN ('delivered','cancelled')
   AND coalesce(to_jsonb(NEW)->>'order_source','')<>'maquila'
   AND ROW(NEW.company_id,NEW.customer_id) IS DISTINCT FROM ROW(OLD.company_id,OLD.customer_id) THEN
    NEW.commission_exempt:=public.maquila_customer_commission_exempt(NEW.company_id,NEW.customer_id);
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.maquila_snapshot_ordinary_commission() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zzz_maquila_ordinary_commission BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.maquila_snapshot_ordinary_commission();
CREATE TRIGGER zzz_maquila_ordinary_commission BEFORE INSERT OR UPDATE ON public.customer_prepaid_packages FOR EACH ROW EXECUTE FUNCTION public.maquila_snapshot_ordinary_commission();

-- Apply the same snapshot to live payroll totals. Do not touch completed payments.
DO $$
DECLARE s text; old_s text;
BEGIN
 SELECT pg_get_functiondef('public.staff_commission_single_period(uuid,date,date)'::regprocedure) INTO s;
 old_s:=s;
 IF position('WHERE o.company_id=c AND o.vendedor_id=s.source_id' IN s)=0
 OR position('WHERE o.company_id=c AND (CASE WHEN o.order_source=' IN s)=0
 OR position('WHERE p.company_id=c AND p.vendedor_id=s.source_id' IN s)=0 THEN
  RAISE EXCEPTION 'Unexpected payroll commission definition';
 END IF;
 s:=replace(s,'WHERE o.company_id=c AND o.vendedor_id=s.source_id','WHERE o.company_id=c AND NOT o.commission_exempt AND o.vendedor_id=s.source_id');
 s:=replace(s,'WHERE o.company_id=c AND (CASE WHEN o.order_source=','WHERE o.company_id=c AND NOT o.commission_exempt AND (CASE WHEN o.order_source=');
 s:=replace(s,'WHERE p.company_id=c AND p.vendedor_id=s.source_id','WHERE p.company_id=c AND NOT p.commission_exempt AND p.vendedor_id=s.source_id');
 IF s=old_s THEN RAISE EXCEPTION 'Payroll exclusion not installed';END IF;
 EXECUTE s;
END $$;
NOTIFY pgrst,'reload schema';
