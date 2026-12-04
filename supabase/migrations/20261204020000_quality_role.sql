-- Apply and commit separately before provisioning any dedicated quality account.
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'calidad';
