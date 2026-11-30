-- Reserve a prepaid package on an order line; consume only on delivery.
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS prepaid_package_id uuid REFERENCES public.customer_prepaid_packages(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_order_items_prepaid_package ON public.order_items(prepaid_package_id) WHERE prepaid_package_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_prepaid_usage_order_package ON public.prepaid_package_usages(order_id,package_id);
ALTER TABLE public.prepaid_package_usages ADD COLUMN IF NOT EXISTS prepaid_value numeric NOT NULL DEFAULT 0;
ALTER TABLE public.prepaid_package_usages ADD COLUMN IF NOT EXISTS legacy_reconciled boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.validate_prepaid_order_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE pkg public.customer_prepaid_packages%ROWTYPE; ord public.orders%ROWTYPE; reserved integer;
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.prepaid_package_id IS NOT NULL THEN
     SELECT * INTO ord FROM public.orders WHERE id=OLD.order_id;
     IF FOUND AND ord.status<>'cancelled' THEN RAISE EXCEPTION 'Anula el pedido prepago antes de modificar sus productos'; END IF;
   END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (OLD.prepaid_package_id IS NOT NULL OR NEW.prepaid_package_id IS NOT NULL) THEN
   IF ROW(NEW.prepaid_package_id,NEW.quantity,NEW.product_id,NEW.order_id,NEW.total,NEW.unit_price) IS DISTINCT FROM ROW(OLD.prepaid_package_id,OLD.quantity,OLD.product_id,OLD.order_id,OLD.total,OLD.unit_price) THEN
     RAISE EXCEPTION 'El retiro prepago no se puede editar; anula y registra un nuevo pedido';
   END IF;
 END IF;
 IF NEW.prepaid_package_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO ord FROM public.orders WHERE id=NEW.order_id FOR UPDATE;
 SELECT * INTO pkg FROM public.customer_prepaid_packages WHERE id=NEW.prepaid_package_id FOR UPDATE;
 IF NOT FOUND OR ord.customer_id IS DISTINCT FROM pkg.customer_id OR ord.company_id IS DISTINCT FROM pkg.company_id OR NEW.product_id IS DISTINCT FROM pkg.product_id OR ord.status IN ('delivered','cancelled') THEN RAISE EXCEPTION 'Paquete prepago no corresponde al pedido'; END IF;
 IF NOT pkg.is_active OR (pkg.expires_at IS NOT NULL AND pkg.expires_at < (now() AT TIME ZONE 'America/Lima')::date) THEN RAISE EXCEPTION 'Paquete prepago no disponible'; END IF;
 SELECT COALESCE(sum(i.quantity),0) INTO reserved FROM public.order_items i JOIN public.orders o ON o.id=i.order_id WHERE i.prepaid_package_id=pkg.id AND i.id IS DISTINCT FROM NEW.id AND o.status NOT IN ('delivered','cancelled');
 IF NEW.quantity<=0 OR NEW.quantity>pkg.remaining_units-reserved THEN RAISE EXCEPTION 'Saldo prepago disponible insuficiente (considera pedidos pendientes)'; END IF;
 IF NEW.total<>0 OR NEW.unit_price<>pkg.unit_price THEN RAISE EXCEPTION 'Un retiro prepago no genera un nuevo cobro'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS validate_prepaid_order_item ON public.order_items;
CREATE TRIGGER validate_prepaid_order_item BEFORE INSERT OR UPDATE OR DELETE ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.validate_prepaid_order_item();

CREATE OR REPLACE FUNCTION public.consume_prepaid_on_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE item record; pkg public.customer_prepaid_packages%ROWTYPE; available_stock integer;
BEGIN
 IF NEW.status='delivered' AND OLD.status<>'delivered' THEN
   FOR item IN SELECT prepaid_package_id,product_id,sum(quantity)::integer qty FROM public.order_items WHERE order_id=NEW.id AND prepaid_package_id IS NOT NULL GROUP BY prepaid_package_id,product_id ORDER BY prepaid_package_id LOOP
     SELECT * INTO pkg FROM public.customer_prepaid_packages WHERE id=item.prepaid_package_id FOR UPDATE;
     IF NOT FOUND OR pkg.company_id<>NEW.company_id OR pkg.customer_id IS DISTINCT FROM NEW.customer_id OR pkg.product_id<>item.product_id OR NOT pkg.is_active OR pkg.remaining_units<item.qty THEN RAISE EXCEPTION 'Saldo prepago insuficiente o paquete desactivado'; END IF;
     -- A duplicate/replayed completion must not debit the package again.
     IF EXISTS(SELECT 1 FROM public.prepaid_package_usages WHERE order_id=NEW.id AND package_id=pkg.id) THEN RAISE EXCEPTION 'Retiro prepago ya registrado'; END IF;
     UPDATE public.customer_prepaid_packages SET remaining_units=remaining_units-item.qty,is_active=(remaining_units-item.qty>0) WHERE id=pkg.id;
     INSERT INTO public.prepaid_package_usages(package_id,order_id,company_id,quantity_used,created_at,prepaid_value) VALUES(pkg.id,NEW.id,NEW.company_id,item.qty,COALESCE(NEW.delivered_at,now()),round(item.qty*pkg.unit_price,2));
   END LOOP;
   IF EXISTS(SELECT 1 FROM public.order_items WHERE order_id=NEW.id AND prepaid_package_id IS NOT NULL) THEN
     FOR item IN SELECT product_id,sum(quantity)::integer qty FROM public.order_items WHERE order_id=NEW.id GROUP BY product_id ORDER BY product_id LOOP
       SELECT stock INTO available_stock FROM public.products WHERE id=item.product_id AND company_id=NEW.company_id FOR UPDATE;
       IF NOT FOUND OR available_stock<item.qty THEN RAISE EXCEPTION 'Stock físico insuficiente para completar el retiro'; END IF;
     END LOOP;
   END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.order_items WHERE order_id=NEW.id AND prepaid_package_id IS NOT NULL) THEN
   IF NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.total IS DISTINCT FROM OLD.total THEN RAISE EXCEPTION 'No se puede cambiar cliente ni importe de un pedido prepago'; END IF;
   IF OLD.status='delivered' AND NEW.status<>'delivered' THEN RAISE EXCEPTION 'Un retiro confirmado no puede revertirse por cambio de estado'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS consume_prepaid_on_delivery ON public.orders;
CREATE TRIGGER consume_prepaid_on_delivery BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.consume_prepaid_on_delivery();

-- Existing inventory trigger performs the physical stock exit in the same transaction.
-- Mark the exit as prepaid in its notes without changing the stock quantity.
CREATE OR REPLACE FUNCTION public.label_prepaid_stock_exit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.movement_type='sale' AND NEW.quantity<0 AND EXISTS(SELECT 1 FROM public.order_items i WHERE i.order_id=NEW.reference_id AND i.product_id=NEW.product_id AND i.prepaid_package_id IS NOT NULL) THEN
   NEW.notes='Retiro prepago - salida física sin nuevo ingreso';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS label_prepaid_stock_exit ON public.stock_movements;
CREATE TRIGGER label_prepaid_stock_exit BEFORE INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.label_prepaid_stock_exit();

-- RLS of existing order/item tables is retained for atomic order creation.
CREATE OR REPLACE FUNCTION public.create_order_with_prepaid(p_order jsonb,p_items jsonb) RETURNS public.orders
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE src public.orders%ROWTYPE; result public.orders%ROWTYPE; item public.order_items%ROWTYPE; item_json jsonb; expected numeric;
BEGIN
 IF auth.uid() IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items)=0 THEN RAISE EXCEPTION 'Pedido no válido'; END IF;
 src:=jsonb_populate_record(NULL::public.orders,p_order);
 IF src.status NOT IN ('pending','backorder') OR src.company_id IS DISTINCT FROM public.get_user_company_id(auth.uid()) THEN RAISE EXCEPTION 'Pedido no autorizado'; END IF;
 SELECT COALESCE(sum((x->>'total')::numeric),0) INTO expected FROM jsonb_array_elements(p_items) x;
 IF src.total IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Importe del pedido incorrecto'; END IF;
 INSERT INTO public.orders(company_id,customer_id,customer_name,customer_latitude,customer_longitude,delivery_address,total,status,vendedor_id,vendedor_name,repartidor_id,repartidor_name,delivery_date,notes,created_at,is_factory_direct)
 VALUES(src.company_id,src.customer_id,src.customer_name,src.customer_latitude,src.customer_longitude,src.delivery_address,src.total,src.status,src.vendedor_id,src.vendedor_name,src.repartidor_id,src.repartidor_name,src.delivery_date,src.notes,COALESCE(src.created_at,now()),COALESCE(src.is_factory_direct,false)) RETURNING * INTO result;
 FOR item_json IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'prepaid_package_id' NULLS LAST LOOP
   item:=jsonb_populate_record(NULL::public.order_items,item_json);
   INSERT INTO public.order_items(order_id,product_id,product_name,quantity,unit_price,total,company_id,prepaid_package_id)
   VALUES(result.id,item.product_id,item.product_name,item.quantity,item.unit_price,item.total,result.company_id,item.prepaid_package_id);
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.create_order_with_prepaid(jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_order_with_prepaid(jsonb,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_prepaid_available(p_customer uuid,p_product uuid)
RETURNS TABLE(id uuid,customer_id uuid,product_id uuid,company_id uuid,total_units integer,remaining_units integer,unit_price numeric,amount_paid numeric,is_active boolean,notes text,vendedor_id uuid,created_at timestamptz,updated_at timestamptz,expires_at date,available_units integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 SELECT p.id,p.customer_id,p.product_id,p.company_id,p.total_units,p.remaining_units,p.unit_price,p.amount_paid,p.is_active,p.notes,p.vendedor_id,p.created_at,p.updated_at,p.expires_at,
 (p.remaining_units-COALESCE((SELECT sum(i.quantity) FROM public.order_items i JOIN public.orders o ON o.id=i.order_id WHERE i.prepaid_package_id=p.id AND o.status NOT IN ('delivered','cancelled')),0))::integer AS available_units
 FROM public.customer_prepaid_packages p WHERE p.customer_id=p_customer AND p.product_id=p_product AND p.company_id=public.get_user_company_id(auth.uid()) AND p.is_active AND p.remaining_units>0 AND (p.expires_at IS NULL OR p.expires_at >= (now() AT TIME ZONE 'America/Lima')::date) ORDER BY p.created_at,p.id
$$;
REVOKE ALL ON FUNCTION public.get_prepaid_available(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_prepaid_available(uuid,uuid) TO authenticated;

-- Financial close: package payment once, physical withdrawals do not add cash.
-- The existing 22:30 business day is retained. Historical legacy adjustments are
-- only subtracted if there is a verified reconciliation record.
CREATE OR REPLACE FUNCTION public.get_prepaid_closing(p_company uuid,p_start timestamptz,p_end timestamptz,p_vendor uuid DEFAULT NULL,p_driver uuid DEFAULT NULL)
RETURNS TABLE(day_key text,regular_revenue numeric,package_payments numeric,withdrawal_units bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 WITH days AS (
 SELECT to_char(d,'YYYY-MM-DD') day_key FROM generate_series((p_start AT TIME ZONE 'America/Lima'+interval '90 minutes')::date,((p_end-interval '1 millisecond') AT TIME ZONE 'America/Lima'+interval '90 minutes')::date,interval '1 day') d
 ), revenues AS (
 SELECT to_char((o.delivered_at AT TIME ZONE 'America/Lima')+interval '90 minutes','YYYY-MM-DD') day_key,
 sum(greatest(0,o.total-COALESCE((SELECT sum(u.prepaid_value) FROM public.prepaid_package_usages u WHERE u.order_id=o.id AND u.legacy_reconciled),0))) regular_revenue
 FROM public.orders o LEFT JOIN public.customers c ON c.id=o.customer_id
 WHERE o.company_id=p_company AND o.status='delivered' AND o.delivered_at>=p_start AND o.delivered_at<p_end AND c.customer_type IS DISTINCT FROM 'distribuidor' AND (p_vendor IS NULL OR o.vendedor_id=p_vendor) AND (p_driver IS NULL OR o.repartidor_id=p_driver) GROUP BY 1
 ), payments AS (
 SELECT to_char((p.created_at AT TIME ZONE 'America/Lima')+interval '90 minutes','YYYY-MM-DD') day_key,sum(round(p.amount_paid,2)) package_payments
 FROM public.customer_prepaid_packages p WHERE p.company_id=p_company AND p.created_at>=p_start AND p.created_at<p_end AND (p_vendor IS NULL OR p.vendedor_id=p_vendor) AND p_driver IS NULL GROUP BY 1
 ), withdrawals AS (
 SELECT to_char((o.delivered_at AT TIME ZONE 'America/Lima')+interval '90 minutes','YYYY-MM-DD') day_key,sum(u.quantity_used) withdrawal_units
 FROM public.prepaid_package_usages u JOIN public.orders o ON o.id=u.order_id WHERE u.company_id=p_company AND o.status='delivered' AND o.delivered_at>=p_start AND o.delivered_at<p_end AND (p_vendor IS NULL OR o.vendedor_id=p_vendor) AND (p_driver IS NULL OR o.repartidor_id=p_driver) GROUP BY 1
 )
 SELECT d.day_key,coalesce(r.regular_revenue,0),coalesce(p.package_payments,0),coalesce(w.withdrawal_units,0) FROM days d LEFT JOIN revenues r USING(day_key) LEFT JOIN payments p USING(day_key) LEFT JOIN withdrawals w USING(day_key)
 WHERE p_company=public.get_user_company_id(auth.uid()) AND p_end>p_start AND p_end-p_start<=interval '32 days' ORDER BY d.day_key
$$;
REVOKE ALL ON FUNCTION public.get_prepaid_closing(uuid,timestamptz,timestamptz,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_prepaid_closing(uuid,timestamptz,timestamptz,uuid,uuid) TO authenticated;
-- Direct usage writes from the old frontend are disabled; only the delivery trigger records them.
DROP POLICY IF EXISTS "Vendedor can insert prepaid usages" ON public.prepaid_package_usages;
REVOKE INSERT,UPDATE,DELETE ON public.prepaid_package_usages FROM authenticated,anon;
NOTIFY pgrst,'reload schema';
