-- Dedicated quality data. All access goes through tenant-scoped RPCs.
CREATE TABLE IF NOT EXISTS public.quality_agents (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id), company_id uuid NOT NULL REFERENCES public.companies(id), active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS public.quality_shifts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), agent_id uuid NOT NULL REFERENCES public.quality_agents(user_id), started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
 CHECK(ended_at IS NULL OR ended_at>=started_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS quality_open_shift ON public.quality_shifts(agent_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS public.quality_positions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shift_id uuid NOT NULL REFERENCES public.quality_shifts(id) ON DELETE CASCADE,
 latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90), longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180), accuracy double precision NOT NULL CHECK(accuracy BETWEEN 0 AND 1000), recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quality_position_time ON public.quality_positions(shift_id,recorded_at DESC);
CREATE TABLE IF NOT EXISTS public.quality_visits (
 id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES public.companies(id), customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT, agent_id uuid NOT NULL REFERENCES public.quality_agents(user_id), shift_id uuid NOT NULL REFERENCES public.quality_shifts(id),
 visited_at timestamptz NOT NULL DEFAULT now(), outcome text NOT NULL CHECK(outcome IN ('completed','absent','reschedule')),
 product_rating int CHECK(product_rating BETWEEN 1 AND 5), service_rating int CHECK(service_rating BETWEEN 1 AND 5), delivery_rating int CHECK(delivery_rating BETWEEN 1 AND 5),
 category text NOT NULL CHECK(category IN ('general','product','delivery','attention','price','suggestion')),
 comments text NOT NULL CHECK(length(trim(comments)) BETWEEN 1 AND 4000), priority text NOT NULL CHECK(priority IN ('normal','high','urgent')),
 followup_status text NOT NULL CHECK(followup_status IN ('none','open','in_progress','resolved')),
 followup_note text, updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 distance_m double precision, accuracy double precision
);
CREATE INDEX IF NOT EXISTS quality_visit_company_time ON public.quality_visits(company_id,visited_at DESC);
CREATE INDEX IF NOT EXISTS quality_visit_customer_time ON public.quality_visits(customer_id,visited_at DESC);
CREATE TABLE IF NOT EXISTS public.quality_case_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, visit_id uuid NOT NULL REFERENCES public.quality_visits(id), actor uuid NOT NULL, status text NOT NULL, note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['quality_agents','quality_shifts','quality_positions','quality_visits','quality_case_history'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
END LOOP; END $$;
CREATE OR REPLACE FUNCTION public.quality_access(p_admin boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid;
BEGIN
 SELECT p.company_id INTO c FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.user_id WHERE p.user_id=auth.uid() AND r.role::text IN ('admin','superadmin') LIMIT 1;
 IF c IS NULL AND NOT p_admin THEN SELECT a.company_id INTO c FROM public.quality_agents a JOIN public.user_roles r ON r.user_id=a.user_id WHERE a.user_id=auth.uid() AND a.active AND r.role::text='calidad'; END IF;
 IF c IS NULL THEN RAISE EXCEPTION 'Acceso no autorizado' USING ERRCODE='42501'; END IF; RETURN c;
END $$;
CREATE OR REPLACE FUNCTION public.quality_agent_access() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid;
BEGIN SELECT a.company_id INTO c FROM public.quality_agents a JOIN public.user_roles r ON r.user_id=a.user_id WHERE a.user_id=auth.uid() AND a.active AND r.role::text='calidad';
 IF c IS NULL THEN RAISE EXCEPTION 'Agente de calidad no habilitado' USING ERRCODE='42501'; END IF; RETURN c;
END $$;
CREATE OR REPLACE FUNCTION public.quality_distance(a double precision,b double precision,c double precision,d double precision) RETURNS double precision LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT 6371000*2*asin(sqrt(least(1,greatest(0,power(sin(radians((c-a)/2)),2)+cos(radians(a))*cos(radians(c))*power(sin(radians((d-b)/2)),2)))))
$$;
CREATE OR REPLACE FUNCTION public.quality_customers(p_after uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(); result jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]'::jsonb) INTO result FROM (
 SELECT x.id,x.name,x.business_name,x.phone,x.address,x.latitude,x.longitude,x.customer_type,
 (SELECT max(v.visited_at) FROM public.quality_visits v WHERE v.company_id=c AND v.customer_id=x.id AND v.outcome='completed') last_visit,
 (SELECT count(*) FROM public.quality_visits v WHERE v.company_id=c AND v.customer_id=x.id AND v.followup_status IN ('open','in_progress')) open_cases
 FROM public.customers x WHERE x.company_id=c AND (p_after IS NULL OR x.id>p_after) ORDER BY x.id LIMIT 500) q;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.quality_customer_detail(p_customer uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(); result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.customers WHERE id=p_customer AND company_id=c) THEN RAISE EXCEPTION 'Cliente no disponible'; END IF;
 SELECT jsonb_build_object('orders',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT o.id,o.status,o.created_at,o.delivered_at FROM public.orders o WHERE o.company_id=c AND o.customer_id=p_customer ORDER BY o.created_at DESC LIMIT 10) q),'[]'::jsonb),
 'visits',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT v.id,v.visited_at,v.outcome,v.product_rating,v.service_rating,v.delivery_rating,v.category,v.comments,v.priority,v.followup_status,v.followup_note,v.distance_m,v.accuracy FROM public.quality_visits v WHERE v.company_id=c AND v.customer_id=p_customer ORDER BY v.visited_at DESC LIMIT 30) q),'[]'::jsonb)) INTO result; RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.quality_shift(p_action text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_agent_access(); s public.quality_shifts%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('quality:'||auth.uid()::text,0));
 IF p_action NOT IN ('status','start','stop') THEN RAISE EXCEPTION 'Acción inválida'; END IF;
 UPDATE public.quality_shifts SET ended_at=started_at+interval '12 hours' WHERE company_id=c AND agent_id=auth.uid() AND ended_at IS NULL AND started_at<=now()-interval '12 hours';
 SELECT * INTO s FROM public.quality_shifts WHERE company_id=c AND agent_id=auth.uid() AND ended_at IS NULL FOR UPDATE;
 IF p_action='start' AND s.id IS NULL THEN INSERT INTO public.quality_shifts(company_id,agent_id) VALUES(c,auth.uid()) RETURNING * INTO s;
 ELSIF p_action='stop' AND s.id IS NOT NULL THEN UPDATE public.quality_shifts SET ended_at=now() WHERE id=s.id RETURNING * INTO s; END IF;
 RETURN CASE WHEN s.id IS NULL THEN NULL ELSE to_jsonb(s) END;
END $$;
CREATE OR REPLACE FUNCTION public.quality_position(p_shift uuid,p_lat double precision,p_lng double precision,p_accuracy double precision) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_agent_access(); s public.quality_shifts%ROWTYPE; stamp timestamptz;
BEGIN
 SELECT * INTO s FROM public.quality_shifts WHERE id=p_shift AND company_id=c AND agent_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR s.ended_at IS NOT NULL OR s.started_at<=now()-interval '12 hours' THEN RAISE EXCEPTION 'Jornada finalizada'; END IF;
 IF p_lat IS NULL OR p_lng IS NULL OR p_accuracy IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 OR p_accuracy NOT BETWEEN 0 AND 1000 THEN RAISE EXCEPTION 'Ubicación inválida'; END IF;
 SELECT max(recorded_at) INTO stamp FROM public.quality_positions WHERE shift_id=s.id;
 IF stamp>now()-interval '20 seconds' THEN RETURN stamp; END IF;
 INSERT INTO public.quality_positions(shift_id,latitude,longitude,accuracy) VALUES(s.id,p_lat,p_lng,p_accuracy) RETURNING recorded_at INTO stamp;
 RETURN stamp;
END $$;
CREATE OR REPLACE FUNCTION public.quality_save_visit(p_id uuid,p_shift uuid,p_customer uuid,p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_agent_access(); s public.quality_shifts%ROWTYPE; cust public.customers%ROWTYPE; pos public.quality_positions%ROWTYPE; existing public.quality_visits%ROWTYPE;
BEGIN
 SELECT * INTO s FROM public.quality_shifts WHERE id=p_shift AND company_id=c AND agent_id=auth.uid() FOR UPDATE;
 SELECT * INTO existing FROM public.quality_visits WHERE id=p_id AND company_id=c AND agent_id=auth.uid();
 IF FOUND THEN IF existing.customer_id<>p_customer OR existing.shift_id<>p_shift THEN RAISE EXCEPTION 'Identificador de visita utilizado'; END IF; RETURN existing.id; END IF;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR s.started_at<=now()-interval '12 hours' THEN RAISE EXCEPTION 'Inicia una jornada'; END IF;
 SELECT * INTO cust FROM public.customers WHERE id=p_customer AND company_id=c;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cliente no disponible'; END IF;
 SELECT * INTO pos FROM public.quality_positions WHERE shift_id=s.id AND recorded_at>=now()-interval '3 minutes' ORDER BY recorded_at DESC LIMIT 1;
 INSERT INTO public.quality_visits(id,company_id,customer_id,agent_id,shift_id,outcome,product_rating,service_rating,delivery_rating,category,comments,priority,followup_status,distance_m,accuracy)
 VALUES(p_id,c,p_customer,auth.uid(),s.id,p_data->>'outcome',CASE WHEN p_data->>'outcome'='completed' THEN (p_data->>'product_rating')::integer END,CASE WHEN p_data->>'outcome'='completed' THEN (p_data->>'service_rating')::integer END,CASE WHEN p_data->>'outcome'='completed' THEN (p_data->>'delivery_rating')::integer END,p_data->>'category',trim(p_data->>'comments'),coalesce(p_data->>'priority','normal'),CASE WHEN coalesce((p_data->>'action_required')::boolean,false) THEN 'open' ELSE 'none' END,public.quality_distance(pos.latitude,pos.longitude,cust.latitude,cust.longitude),pos.accuracy);
 RETURN p_id;
END $$;
CREATE OR REPLACE FUNCTION public.quality_admin_overview(p_day date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(true); a timestamptz:=p_day::timestamp AT TIME ZONE 'America/Lima'; b timestamptz:=(p_day+1)::timestamp AT TIME ZONE 'America/Lima'; result jsonb;
BEGIN
 SELECT jsonb_build_object(
 'visits',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.visited_at DESC) FROM (SELECT v.*,x.name customer_name,p.name agent_name FROM public.quality_visits v JOIN public.customers x ON x.id=v.customer_id LEFT JOIN public.profiles p ON p.user_id=v.agent_id WHERE v.company_id=c AND v.visited_at>=a AND v.visited_at<b) q),'[]'::jsonb),
 'cases',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.visited_at DESC) FROM (SELECT v.*,x.name customer_name FROM public.quality_visits v JOIN public.customers x ON x.id=v.customer_id WHERE v.company_id=c AND v.followup_status IN ('open','in_progress')) q),'[]'::jsonb),
 'agents',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT s.id,s.agent_id,p.name,s.started_at,coalesce(s.ended_at,CASE WHEN s.started_at<=now()-interval '12 hours' THEN s.started_at+interval '12 hours' END) ended_at,
 (SELECT to_jsonb(z) FROM (SELECT latitude,longitude,accuracy,recorded_at FROM public.quality_positions WHERE shift_id=s.id AND recorded_at>=a AND recorded_at<b AND recorded_at>=now()-interval '30 days' ORDER BY recorded_at DESC LIMIT 1) z) last_position,
 (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.recorded_at),'[]'::jsonb) FROM (SELECT latitude,longitude,recorded_at FROM public.quality_positions WHERE shift_id=s.id AND recorded_at>=a AND recorded_at<b AND recorded_at>=now()-interval '30 days' ORDER BY recorded_at LIMIT 2200) z) route
 FROM public.quality_shifts s LEFT JOIN public.profiles p ON p.user_id=s.agent_id WHERE s.company_id=c AND s.started_at<b AND coalesce(s.ended_at,s.started_at+interval '12 hours')>=a) q),'[]'::jsonb),
 'agent_count',(SELECT count(*) FROM public.quality_agents WHERE company_id=c AND active)
 ) INTO result; RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.quality_case_update(p_visit uuid,p_status text,p_note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.quality_access(true);
BEGIN
 IF p_status NOT IN ('in_progress','resolved','open') OR coalesce(length(trim(p_note)),0) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Indica estado y acción realizada'; END IF;
 UPDATE public.quality_visits SET followup_status=p_status,followup_note=trim(p_note),updated_at=now(),updated_by=auth.uid() WHERE id=p_visit AND company_id=c AND followup_status<>'none';
 IF NOT FOUND THEN RAISE EXCEPTION 'Caso no disponible'; END IF;
 INSERT INTO public.quality_case_history(visit_id,actor,status,note) VALUES(p_visit,auth.uid(),p_status,trim(p_note));
END $$;
-- No automatic account provisioning until legacy RPC permissions are audited.
REVOKE ALL ON FUNCTION public.quality_access(boolean),public.quality_agent_access(),public.quality_customers(uuid),public.quality_customer_detail(uuid),public.quality_shift(text),public.quality_position(uuid,double precision,double precision,double precision),public.quality_save_visit(uuid,uuid,uuid,jsonb),public.quality_admin_overview(date),public.quality_case_update(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.quality_customers(uuid),public.quality_customer_detail(uuid),public.quality_shift(text),public.quality_position(uuid,double precision,double precision,double precision),public.quality_save_visit(uuid,uuid,uuid,jsonb),public.quality_admin_overview(date),public.quality_case_update(uuid,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
