-- Archive only the payroll record, keeping the source identity and history intact.
CREATE OR REPLACE FUNCTION public.staff_set_active(p_id uuid,p_active boolean) RETURNS public.staff_people
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.staff_admin_company(); oldrow public.staff_people%ROWTYPE; newrow public.staff_people%ROWTYPE;
BEGIN
 IF p_active IS NULL THEN RAISE EXCEPTION 'Estado inválido'; END IF;
 SELECT * INTO oldrow FROM public.staff_people WHERE id=p_id AND company_id=c FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ficha no disponible'; END IF;
 IF oldrow.active=p_active THEN RETURN oldrow; END IF;
 UPDATE public.staff_people SET active=p_active,updated_at=now() WHERE id=oldrow.id RETURNING * INTO newrow;
 INSERT INTO public.staff_audit(company_id,entity_id,actor,action,before_data,after_data)
 VALUES(c,newrow.id,auth.uid(),CASE WHEN p_active THEN 'person_reactivated' ELSE 'person_archived' END,jsonb_build_object('active',oldrow.active),jsonb_build_object('active',newrow.active));
 RETURN newrow;
END $$;
REVOKE ALL ON FUNCTION public.staff_set_active(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.staff_set_active(uuid,boolean) TO authenticated;
-- Existing obligations may still be corrected and paid. New periods cannot be
-- created for archived staff unless an administrator deliberately reactivates them.
CREATE OR REPLACE FUNCTION public.staff_guard_archived_liquidation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.staff_people WHERE id=NEW.person_id AND company_id=NEW.company_id AND NOT active)
 AND NOT EXISTS(SELECT 1 FROM public.staff_liquidations WHERE person_id=NEW.person_id AND company_id=NEW.company_id AND period=NEW.period)
 THEN RAISE EXCEPTION 'Personal retirado de planilla. Reincorpora antes de crear otra liquidación'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS staff_guard_archived_liquidation ON public.staff_liquidations;
CREATE TRIGGER staff_guard_archived_liquidation BEFORE INSERT ON public.staff_liquidations FOR EACH ROW EXECUTE FUNCTION public.staff_guard_archived_liquidation();
NOTIFY pgrst,'reload schema';
