-- Restricted sellers can already search a unique exact DNI/RUC without a phone.
-- A wrong optional phone must not block that document-only workflow, and must
-- never disclose the address or change the master customer or its owner.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION public.restricted_lookup_customer(p_document text,p_phone text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
 v public.vendedores:=public.restricted_seller_identity();
 c public.customers;
 document_ids uuid[];
 phone_ids uuid[];
 selected_id uuid;
 phone_supplied boolean:=nullif(btrim(coalesce(p_phone,'')),'') IS NOT NULL;
 normalized_phone text:=regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
 phone_matches boolean:=false;
BEGIN
 IF normalized_phone ~ '^51[0-9]{9}$' THEN normalized_phone:=right(normalized_phone,9); END IF;
 IF p_document IS NULL OR p_document !~ '^([0-9]{8}|[0-9]{11})$' OR (phone_supplied AND normalized_phone !~ '^9[0-9]{8}$') THEN
  RETURN jsonb_build_object('status','invalid','message','Ingresa el DNI de 8 dígitos o RUC de 11. Si indicas un celular, debe tener 9 dígitos.');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v.id::text,32));
 DELETE FROM public.restricted_customer_order_grants WHERE seller_id=v.id;
 IF (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=date_trunc('day',now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')>=30
 OR (SELECT count(*) FROM public.restricted_customer_checks a WHERE a.seller_id=v.id AND a.attempted_at>=now()-interval '1 minute')>=5 THEN
  RETURN jsonb_build_object('status','limited','message','Límite de verificaciones alcanzado. Inténtalo más tarde o consulta con administración.');
 END IF;

 -- Resolve within the seller's company, never by phone alone. A matching
 -- phone may disambiguate an exact document; otherwise only a unique exact
 -- document is sufficient for the same minimal result as a document-only search.
 SELECT array_agg(x.id),
        array_agg(x.id) FILTER(WHERE phone_supplied AND right(regexp_replace(coalesce(x.phone,''),'[^0-9]','','g'),9)=normalized_phone)
 INTO document_ids,phone_ids
 FROM public.customers x WHERE x.company_id=v.company_id AND x.document_id=p_document;
 IF cardinality(phone_ids)=1 THEN selected_id:=phone_ids[1];
 ELSIF cardinality(document_ids)=1 THEN selected_id:=document_ids[1];
 END IF;

 IF selected_id IS NOT NULL THEN
  SELECT * INTO c FROM public.customers x WHERE x.id=selected_id AND x.company_id=v.company_id AND x.document_id=p_document;
  IF FOUND THEN
   phone_matches:=phone_supplied AND right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),9)=normalized_phone;
   IF cardinality(document_ids)=1 OR phone_matches THEN
    INSERT INTO public.restricted_customer_checks(company_id,seller_id,outcome) VALUES(v.company_id,v.id,CASE WHEN phone_matches THEN 'verified' ELSE 'document_verified' END);
    INSERT INTO public.restricted_customer_order_grants(seller_id,company_id,customer_id,identity_hash,expires_at)
    VALUES(v.id,v.company_id,c.id,md5(coalesce(c.document_id,'')||':'||right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),9)),clock_timestamp()+interval '15 minutes');
    RETURN jsonb_build_object('status','matched','phone_verified',phone_matches,'customer',jsonb_build_object('id',c.id,'name',c.name,'address',CASE WHEN phone_matches THEN c.address ELSE NULL END,'customer_type',c.customer_type));
   END IF;
  END IF;
 END IF;

 -- Ambiguous documents or a phone belonging to a different document are
 -- blocked as before to avoid selecting the wrong customer or creating duplicates.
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
