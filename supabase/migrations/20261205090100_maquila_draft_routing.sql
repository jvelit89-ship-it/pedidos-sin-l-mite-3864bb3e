-- An inactive, unconfigured draft must not intercept normal online purchases.
CREATE OR REPLACE FUNCTION public.maquila_exists(p_ruc text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce(p_ruc ~ '^([0-9]{8}|[0-9]{11})$',false) AND EXISTS(
 SELECT 1 FROM maquila_agreements a JOIN customers c ON c.id=a.customer_id
 WHERE a.company_id='00000000-0000-0000-0000-000000000001' AND c.document_id=p_ruc
 AND (a.active OR a.access_hash IS NOT NULL OR EXISTS(SELECT 1 FROM maquila_purchases m WHERE m.agreement_id=a.id)))
$$;
NOTIFY pgrst,'reload schema';
