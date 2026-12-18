-- DNI/RUC exact lookup, optional registered phone. Address remains private unless phone matches.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.restricted_lookup_customer(p_document text,p_phone text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.vendedores:=public.restricted_seller_identity(); c public.customers; matching_ids uuid[];
 phone_supplied boolean:=nullif(btrim(coalesce(p_phone,'')),'') IS NOT NULL;
 normalized_phone text:=regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
BEGIN
 IF normalized_phone ~ '^51[0-9]{9}$' THEN normalized_phone:=right(normalized_phone,9); END IF;
 IF p_document IS NULL OR p_document !~ '^([0-9]{8}|[0-9]{11})$' OR (phone_supplied AND normalized_phone !~ '^9[0-9]{8}$') THEN
  RETURN jsonb_build_object('status','invalid','message','Ingresa el DNI de 8 dígitos o RUC de 11. Si indicas un celular, debe tener 9 dígitos.');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v.id::text,32));
 -- Each seller has one grant at a time, including when a new search is unsuccessful.
 DELETE FROM public.restricted_customer_order_grants WHERE seller_id=v.id;
 IF (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=date_trunc('day',now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')>=30
 OR (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=now()-interval '1 minute')>=5 THEN
  RETURN jsonb_build_object('status','limited','message','Límite de verificaciones alcanzado. Inténtalo más tarde o consulta con administración.');
 END IF;
 -- Exact document always required; an optional phone both disambiguates and authorizes revealing the address.
 SELECT array_agg(x.id) INTO matching_ids FROM public.customers x WHERE x.company_id=v.company_id AND x.document_id=p_document
 AND (NOT phone_supplied OR right(regexp_replace(coalesce(x.phone,''),'[^0-9]','','g'),9)=normalized_phone);
 IF cardinality(matching_ids)=1 THEN
  SELECT * INTO c FROM public.customers x WHERE x.id=matching_ids[1] AND x.company_id=v.company_id AND x.document_id=p_document
  AND (NOT phone_supplied OR right(regexp_replace(coalesce(x.phone,''),'[^0-9]','','g'),9)=normalized_phone);
  IF FOUND THEN
   INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,CASE WHEN phone_supplied THEN 'verified' ELSE 'document_verified' END);
   INSERT INTO public.restricted_customer_order_grants(seller_id,company_id,customer_id,identity_hash,expires_at)
   VALUES(v.id,v.company_id,c.id,md5(coalesce(c.document_id,'')||':'||right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),9)),clock_timestamp()+interval '15 minutes');
   RETURN jsonb_build_object('status','matched','phone_verified',phone_supplied,'customer',jsonb_build_object('id',c.id,'name',c.name,'address',CASE WHEN phone_supplied THEN c.address ELSE NULL END,'customer_type',c.customer_type));
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.customers x WHERE x.company_id=v.company_id AND
  (x.document_id=p_document OR (phone_supplied AND right(regexp_replace(coalesce(x.phone,''),'[^0-9]','','g'),9)=normalized_phone))) THEN
   INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'blocked');
   RETURN jsonb_build_object('status','blocked','message','No se pudo verificar con los datos ingresados. Confirma el documento, agrega el celular registrado si lo conoces o consulta con administración.');
 END IF;
 INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,'new');
 RETURN jsonb_build_object('status','new');
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
