CREATE TABLE IF NOT EXISTS public.fleet_vehicle_documents (
 plate text PRIMARY KEY CHECK(plate ~ '^[A-Z0-9]{6,7}$'),
 active boolean NOT NULL DEFAULT true,
 tive_code text CHECK(tive_code IS NULL OR tive_code ~ '^[0-9A-Fa-f]{32}$'),
 vehicle jsonb, ficha_png text, tive_pdf text,
 vehicle_checked_at timestamptz, tive_checked_at timestamptz,
 vehicle_error text, tive_error text
);
CREATE TABLE IF NOT EXISTS public.fleet_driver_documents (
 driver_id uuid PRIMARY KEY REFERENCES public.repartidores(id),
 dni text CHECK(dni IS NULL OR dni ~ '^[0-9]{8}$'),
 license jsonb, checked_at timestamptz, last_error text
);
CREATE TABLE IF NOT EXISTS public.fleet_document_runs (
 kind text NOT NULL, subject text NOT NULL, month date NOT NULL,
 started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 success boolean, error text, PRIMARY KEY(kind,subject,month)
);
CREATE TABLE IF NOT EXISTS public.fleet_document_worker (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), last_run timestamptz, configured boolean NOT NULL DEFAULT false
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['fleet_vehicle_documents','fleet_driver_documents','fleet_document_runs','fleet_document_worker'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
 EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
 EXECUTE format('DROP POLICY IF EXISTS fleet_docs_read ON public.%I',t);
 EXECUTE format('CREATE POLICY fleet_docs_read ON public.%I FOR SELECT TO authenticated USING (public.can_manage_fleet_soat())',t);
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.fleet_docs_register(p_plates text[]) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT public.can_manage_fleet_soat() THEN RAISE EXCEPTION 'Acceso restringido'; END IF;
 IF cardinality(p_plates)>100 OR EXISTS(SELECT 1 FROM unnest(p_plates) p WHERE p IS NULL OR p !~ '^[A-Z0-9]{6,7}$') THEN RAISE EXCEPTION 'Placas inválidas'; END IF;
 INSERT INTO public.fleet_vehicle_documents(plate) SELECT DISTINCT p FROM unnest(p_plates) p ON CONFLICT(plate) DO UPDATE SET active=true;
END $$;
CREATE OR REPLACE FUNCTION public.fleet_docs_set_dni(p_driver uuid,p_dni text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT public.can_manage_fleet_soat() THEN RAISE EXCEPTION 'Acceso restringido'; END IF;
 IF p_dni !~ '^[0-9]{8}$' OR NOT EXISTS(SELECT 1 FROM public.repartidores WHERE id=p_driver AND active AND company_id='00000000-0000-0000-0000-000000000001' AND lower(name)<>'recojo en planta') THEN RAISE EXCEPTION 'Conductor o DNI inválido'; END IF;
 INSERT INTO public.fleet_driver_documents(driver_id,dni) VALUES(p_driver,p_dni) ON CONFLICT(driver_id) DO UPDATE SET dni=excluded.dni,license=NULL,checked_at=NULL,last_error=NULL WHERE fleet_driver_documents.dni IS DISTINCT FROM excluded.dni;
END $$;
CREATE OR REPLACE FUNCTION public.fleet_docs_set_tive(p_plate text,p_code text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT public.can_manage_fleet_soat() THEN RAISE EXCEPTION 'Acceso restringido'; END IF;
 IF p_code !~ '^[0-9A-Fa-f]{32}$' OR NOT EXISTS(SELECT 1 FROM public.fleet_vehicle_documents WHERE plate=p_plate AND active) THEN RAISE EXCEPTION 'Código QR o placa inválida'; END IF;
 UPDATE public.fleet_vehicle_documents SET tive_code=upper(p_code),tive_pdf=NULL,tive_checked_at=NULL,tive_error=NULL WHERE plate=p_plate AND tive_code IS DISTINCT FROM upper(p_code);
END $$;
REVOKE ALL ON FUNCTION public.fleet_docs_register(text[]),public.fleet_docs_set_dni(uuid,text),public.fleet_docs_set_tive(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fleet_docs_register(text[]),public.fleet_docs_set_dni(uuid,text),public.fleet_docs_set_tive(text,text) TO authenticated;
INSERT INTO public.fleet_vehicle_documents(plate) VALUES('AVT856'),('CNL773') ON CONFLICT DO NOTHING;
INSERT INTO public.fleet_document_worker(id) VALUES(true) ON CONFLICT DO NOTHING;
NOTIFY pgrst,'reload schema';