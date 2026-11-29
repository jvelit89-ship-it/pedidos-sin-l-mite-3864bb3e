-- Internal company chat with sound/vibration/super-alert support.
-- Isolated from orders, stock and commissions.

CREATE TABLE IF NOT EXISTS public.internal_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL,
  sender_name text NOT NULL,
  sender_role text NOT NULL,
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 2000),
  alert_level text NOT NULL DEFAULT 'normal'
    CHECK (alert_level IN ('normal','important','super')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_internal_chat_messages_company_created
  ON public.internal_chat_messages(company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.internal_chat_preferences (
  user_id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  sound_enabled boolean NOT NULL DEFAULT true,
  vibration_enabled boolean NOT NULL DEFAULT true,
  super_alert_enabled boolean NOT NULL DEFAULT true,
  last_read_at timestamptz NOT NULL DEFAULT '1970-01-01 00:00:00+00',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_internal_chat_preferences_company
  ON public.internal_chat_preferences(company_id);

CREATE TABLE IF NOT EXISTS public.internal_chat_acknowledgements (
  message_id uuid NOT NULL REFERENCES public.internal_chat_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_internal_chat_ack_user_company
  ON public.internal_chat_acknowledgements(user_id, company_id, acknowledged_at DESC);

ALTER TABLE public.internal_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_chat_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_chat_acknowledgements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS internal_chat_messages_select_company ON public.internal_chat_messages;
CREATE POLICY internal_chat_messages_select_company
ON public.internal_chat_messages FOR SELECT TO authenticated
USING (company_id = public.get_user_company_id(auth.uid()));

DROP POLICY IF EXISTS internal_chat_messages_insert_company ON public.internal_chat_messages;
CREATE POLICY internal_chat_messages_insert_company
ON public.internal_chat_messages FOR INSERT TO authenticated
WITH CHECK (
  company_id = public.get_user_company_id(auth.uid())
  AND sender_user_id = auth.uid()
  AND (
    alert_level <> 'super'
    OR public.has_role(auth.uid(), 'admin'::public.user_role)
    OR public.has_role(auth.uid(), 'superadmin'::public.user_role)
  )
);

DROP POLICY IF EXISTS internal_chat_preferences_select_own ON public.internal_chat_preferences;
CREATE POLICY internal_chat_preferences_select_own
ON public.internal_chat_preferences FOR SELECT TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS internal_chat_preferences_insert_own ON public.internal_chat_preferences;
CREATE POLICY internal_chat_preferences_insert_own
ON public.internal_chat_preferences FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND company_id = public.get_user_company_id(auth.uid())
);

DROP POLICY IF EXISTS internal_chat_preferences_update_own ON public.internal_chat_preferences;
CREATE POLICY internal_chat_preferences_update_own
ON public.internal_chat_preferences FOR UPDATE TO authenticated
USING (user_id = auth.uid())
WITH CHECK (
  user_id = auth.uid()
  AND company_id = public.get_user_company_id(auth.uid())
);

DROP POLICY IF EXISTS internal_chat_ack_select_own ON public.internal_chat_acknowledgements;
CREATE POLICY internal_chat_ack_select_own
ON public.internal_chat_acknowledgements FOR SELECT TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS internal_chat_ack_insert_own ON public.internal_chat_acknowledgements;
CREATE POLICY internal_chat_ack_insert_own
ON public.internal_chat_acknowledgements FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND company_id = public.get_user_company_id(auth.uid())
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'internal_chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.internal_chat_messages;
  END IF;
END $$;

COMMENT ON TABLE public.internal_chat_messages IS
  'Internal authenticated company chat. Independent from operational order/stock data.';
COMMENT ON COLUMN public.internal_chat_messages.alert_level IS
  'normal, important, or super. Super alerts are restricted to administration.';

NOTIFY pgrst, 'reload schema';
