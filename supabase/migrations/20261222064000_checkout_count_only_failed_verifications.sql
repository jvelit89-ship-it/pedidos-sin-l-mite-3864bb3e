-- Count only failed verifications toward public checkout throttling.
-- Historical checks did not record an outcome; preserve their audit rows as NULL.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(hashtextextended('public_checkout_checks',52));
ALTER TABLE public.public_checkout_checks ADD COLUMN IF NOT EXISTS verified boolean;
COMMENT ON COLUMN public.public_checkout_checks.verified IS 'True if the document and registered phone matched; false for unsuccessful checks; NULL for legacy records with unknown outcome.';

CREATE OR REPLACE FUNCTION public.public_checkout_verify(
  p_company uuid, p_document text, p_phone text, p_ip text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  d text := md5(coalesce(p_document,''));
  h text := md5(left(coalesce(p_ip,'unknown'),128));
  result uuid;
BEGIN
  IF p_company IS NULL OR p_document IS NULL OR p_document !~ '^([0-9]{8}|[0-9]{11})$'
     OR p_phone IS NULL OR p_phone !~ '^9[0-9]{8}$' THEN
    RETURN jsonb_build_object('allowed',false);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('public_checkout_checks',52));

  -- Enforce the existing thresholds BEFORE attempting a match. Repeated
  -- successful lookups and submissions do not consume the failed-attempt budget.
  IF (SELECT count(*) FROM public.public_checkout_checks a
      WHERE a.company_id=p_company AND a.document_hash=d
        AND a.verified IS FALSE AND a.attempted_at>now()-interval '1 hour') >= 8
  OR (SELECT count(*) FROM public.public_checkout_checks a
      WHERE a.ip_hash=h AND a.verified IS FALSE
        AND a.attempted_at>now()-interval '10 minutes') >= 30 THEN
    RETURN jsonb_build_object('allowed',false);
  END IF;

  SELECT c.id INTO result
    FROM public.customers c
   WHERE c.company_id=p_company AND c.document_id=p_document
     AND right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),9)=p_phone;

  INSERT INTO public.public_checkout_checks(company_id,document_hash,ip_hash,verified)
    VALUES (p_company,d,h,result IS NOT NULL);

  RETURN jsonb_build_object('allowed',true,'customer_id',result);
END
$function$;
COMMIT;
