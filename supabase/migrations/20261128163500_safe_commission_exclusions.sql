-- Commission exclusions: remove a commission from calculations without deleting
-- the sale/order, production record, prepaid package, stock movements or inventory.
CREATE TABLE IF NOT EXISTS public.commission_exclusions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  commission_type text NOT NULL CHECK (commission_type IN ('vendedor','operario','repartidor')),
  target_id uuid NOT NULL,
  source_key text NOT NULL,
  year integer NOT NULL,
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  reason text NOT NULL DEFAULT 'Anulada por administrador mediante OTP',
  created_by_user_id uuid NOT NULL,
  otp_id uuid REFERENCES public.commission_delete_otp_codes(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT commission_exclusions_unique_source
    UNIQUE (company_id, commission_type, target_id, source_key)
);

CREATE INDEX IF NOT EXISTS idx_commission_exclusions_lookup
  ON public.commission_exclusions(company_id, commission_type, target_id, source_key);

CREATE INDEX IF NOT EXISTS idx_commission_exclusions_period
  ON public.commission_exclusions(company_id, year, month, created_at DESC);

ALTER TABLE public.commission_exclusions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS commission_exclusions_select_company ON public.commission_exclusions;
CREATE POLICY commission_exclusions_select_company
ON public.commission_exclusions
FOR SELECT
TO authenticated
USING (
  company_id = (
    SELECT p.company_id
    FROM public.profiles p
    WHERE p.user_id = auth.uid()
    LIMIT 1
  )
);

COMMENT ON TABLE public.commission_exclusions IS
  'Audit-safe exclusions from commission calculations. Never deletes the underlying sale, order, production, prepaid package, stock movement or inventory.';

NOTIFY pgrst, 'reload schema';
