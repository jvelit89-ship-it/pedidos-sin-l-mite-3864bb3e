-- The agreement quantity is a weekly minimum, not a weekly purchase cap.
-- Retain all historical purchases and protect each active payment reference.
CREATE UNIQUE INDEX maquila_payment_ref_active_once ON public.maquila_purchases(lower(trim(payment_ref))) WHERE status IN ('pending','approved');
DROP INDEX public.maquila_week_once;
CREATE INDEX maquila_week_lookup ON public.maquila_purchases(agreement_id,week_start) WHERE status IN ('pending','approved');
CREATE OR REPLACE FUNCTION public.maquila_submit(p_token text,p_id uuid,p_ref text,p_mime text,p_data text,p_expected_units int,p_expected_price numeric) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token); b bytea; w date; weekly_units bigint; minimum_units bigint; BEGIN
 SELECT * INTO a FROM maquila_agreements WHERE id=a.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM maquila_purchases WHERE id=p_id AND agreement_id=a.id) THEN RETURN p_id; END IF;
 IF NOT maquila_valid(a) THEN RAISE EXCEPTION 'Convenio fuera de vigencia'; END IF;
 IF p_expected_price IS DISTINCT FROM a.unit_price THEN RAISE EXCEPTION 'Las condiciones cambiaron. Actualiza tu convenio antes de enviar el voucher'; END IF;
 IF coalesce(length(trim(p_ref)),0) NOT BETWEEN 3 AND 100 OR coalesce(length(p_data),0) NOT BETWEEN 16 AND 7000000 OR coalesce(p_mime,'') NOT IN ('application/pdf','image/jpeg','image/png') THEN RAISE EXCEPTION 'Voucher inválido'; END IF;
 b:=decode(p_data,'base64');
 IF octet_length(b)>5242880 OR NOT ((p_mime='application/pdf' AND substring(b FROM 1 FOR 5)=decode('255044462d','hex')) OR (p_mime='image/jpeg' AND substring(b FROM 1 FOR 3)=decode('ffd8ff','hex')) OR (p_mime='image/png' AND substring(b FROM 1 FOR 8)=decode('89504e470d0a1a0a','hex'))) THEN RAISE EXCEPTION 'Formato de voucher inválido'; END IF;
 w:=date_trunc('week',now() AT TIME ZONE 'America/Lima')::date;
 SELECT coalesce(sum(units),0) INTO weekly_units FROM public.maquila_purchases WHERE agreement_id=a.id AND week_start=w AND status IN ('pending','approved');
 minimum_units:=greatest(1,a.units-weekly_units);
 IF p_expected_units IS NULL OR p_expected_units<minimum_units OR p_expected_units>100000 THEN
  RAISE EXCEPTION 'Cantidad inválida. Compra mínima disponible: % unidades (máximo técnico por operación: 100000)',minimum_units;
 END IF;
 IF EXISTS(SELECT 1 FROM public.maquila_purchases WHERE lower(trim(payment_ref))=lower(trim(p_ref)) AND status IN ('pending','approved')) THEN RAISE EXCEPTION 'Número de operación ya registrado o pendiente de revisión';END IF;
 INSERT INTO maquila_purchases(id,agreement_id,week_start,units,unit_price,amount,payment_ref,voucher,voucher_mime,voucher_hash) VALUES(p_id,a.id,w,p_expected_units,a.unit_price,p_expected_units*a.unit_price,trim(p_ref),b,p_mime,extensions.digest(b,'sha256'));
 RETURN p_id; END $$;
NOTIFY pgrst,'reload schema';
