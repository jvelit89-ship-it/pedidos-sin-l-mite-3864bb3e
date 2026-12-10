CREATE TABLE IF NOT EXISTS public.tracking_push_subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
 endpoint text NOT NULL CHECK(length(endpoint)<=2048), p256dh text NOT NULL, auth_key text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(order_id,endpoint)
);
CREATE TABLE IF NOT EXISTS public.tracking_push_outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, subscription_id uuid NOT NULL REFERENCES public.tracking_push_subscriptions(id) ON DELETE CASCADE,
 message text NOT NULL, tracking_code text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed')), completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS tracking_push_pending_idx ON public.tracking_push_outbox(id) WHERE status='pending';
ALTER TABLE public.tracking_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracking_push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tracking_push_subscriptions,public.tracking_push_outbox FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.tracking_push_subscriptions,public.tracking_push_outbox TO service_role;
CREATE OR REPLACE FUNCTION public.tracking_push_subscribe(p_order uuid,p_endpoint text,p_p256dh text,p_auth text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.orders WHERE id=p_order AND status NOT IN ('delivered','cancelled') FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tracking_push_subscriptions WHERE order_id=p_order AND endpoint=p_endpoint)
 AND (SELECT count(*) FROM public.tracking_push_subscriptions WHERE order_id=p_order)>=5 THEN RETURN false; END IF;
 INSERT INTO public.tracking_push_subscriptions(order_id,endpoint,p256dh,auth_key) VALUES(p_order,p_endpoint,p_p256dh,p_auth)
 ON CONFLICT(order_id,endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth_key=excluded.auth_key;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.tracking_push_subscribe(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tracking_push_subscribe(uuid,text,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.queue_tracking_push() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE msg text;
BEGIN
 IF NEW.tracking_code IS NULL OR (OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.delivery_date IS NOT DISTINCT FROM NEW.delivery_date AND OLD.repartidor_id IS NOT DISTINCT FROM NEW.repartidor_id) THEN RETURN NEW; END IF;
 IF OLD.status IS DISTINCT FROM NEW.status THEN
 msg:=CASE NEW.status::text WHEN 'backorder' THEN 'Tu pre-pedido espera disponibilidad de producto.' WHEN 'pending' THEN 'Tu pedido está pendiente de atención.' WHEN 'preparation' THEN 'Tu pedido está en preparación.' WHEN 'ready' THEN 'Tu pedido está listo para envío.' WHEN 'delivery' THEN 'Tu pedido está en camino.' WHEN 'delivered' THEN 'Tu pedido fue entregado.' WHEN 'cancelled' THEN 'Tu pedido fue cancelado.' ELSE 'Tu pedido tiene una actualización.' END;
 ELSIF OLD.delivery_date IS DISTINCT FROM NEW.delivery_date THEN msg:='Se actualizó la fecha de entrega programada.';
 ELSE msg:='Se actualizó la asignación de reparto.'; END IF;
 IF NEW.delivery_date IS NOT NULL AND NEW.status NOT IN ('delivered','cancelled') THEN msg:=msg||' Fecha programada: '||to_char(NEW.delivery_date,'DD/MM/YYYY')||'.'; END IF;
 INSERT INTO public.tracking_push_outbox(subscription_id,message,tracking_code)
 SELECT id,msg,NEW.tracking_code FROM public.tracking_push_subscriptions WHERE order_id=NEW.id;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.queue_tracking_push() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS queue_tracking_push ON public.orders;
CREATE TRIGGER queue_tracking_push AFTER UPDATE OF status,delivery_date,repartidor_id ON public.orders FOR EACH ROW EXECUTE FUNCTION public.queue_tracking_push();
NOTIFY pgrst,'reload schema';
