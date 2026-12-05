-- Commission choices are scoped to a commercial agreement and snapshotted for
-- future purchases and withdrawals. Existing operations remain unchanged.
ALTER TABLE public.maquila_agreements ADD COLUMN commission_seller_id uuid REFERENCES public.vendedores(id),
 ADD COLUMN commission_driver_mode text NOT NULL DEFAULT 'actual' CHECK(commission_driver_mode IN ('actual','none','named')),
 ADD COLUMN commission_driver_id uuid REFERENCES public.repartidores(id),
 ADD COLUMN commission_version bigint NOT NULL DEFAULT 0,
 ADD CONSTRAINT maquila_agreement_driver_check CHECK((commission_driver_mode='named')=(commission_driver_id IS NOT NULL));
ALTER TABLE public.maquila_purchases ADD COLUMN commission_seller_id uuid REFERENCES public.vendedores(id);
ALTER TABLE public.orders ADD COLUMN maquila_driver_mode text NOT NULL DEFAULT 'actual' CHECK(maquila_driver_mode IN ('actual','none','named')),
 ADD COLUMN maquila_driver_id uuid REFERENCES public.repartidores(id),
 ADD CONSTRAINT maquila_order_driver_check CHECK((maquila_driver_mode='named')=(maquila_driver_id IS NOT NULL));
CREATE TABLE public.maquila_commission_challenges(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor uuid NOT NULL, agreement_id uuid NOT NULL REFERENCES public.maquila_agreements(id),
 seller_id uuid REFERENCES public.vendedores(id),driver_mode text NOT NULL,driver_id uuid REFERENCES public.repartidores(id),
 version bigint NOT NULL,code_hash text NOT NULL, attempts int NOT NULL DEFAULT 0,used boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes');
ALTER TABLE public.maquila_commission_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maquila_commission_challenges FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.maquila_commission_options() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.maquila_admin_company();
BEGIN RETURN jsonb_build_object('agreements',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'seller_id',a.commission_seller_id,'driver_mode',a.commission_driver_mode,'driver_id',a.commission_driver_id,'seller_name',v.name,'driver_name',r.name)) FROM maquila_agreements a LEFT JOIN vendedores v ON v.id=a.commission_seller_id LEFT JOIN repartidores r ON r.id=a.commission_driver_id WHERE a.company_id=c),'[]'::jsonb),
 'sellers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name) FROM vendedores WHERE company_id=c AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')),'[]'::jsonb),
 'drivers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name) FROM repartidores WHERE company_id=c AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')),'[]'::jsonb));END $$;
CREATE FUNCTION public.maquila_otp_issue(p_actor uuid,p_agreement uuid,p_seller uuid,p_mode text,p_driver uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; a public.maquila_agreements; email_address text; code text; b bytea; challenge uuid; sender text;
BEGIN
 SELECT p.company_id,u.email INTO c,email_address FROM profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_actor AND u.email_confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL OR email_address IS NULL THEN RAISE EXCEPTION 'Administrador sin correo verificado'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 SELECT * INTO a FROM maquila_agreements WHERE id=p_agreement AND company_id=c FOR UPDATE;
 IF a.id IS NULL OR p_mode IS NULL OR p_mode NOT IN ('actual','none','named') OR ((p_mode='named') IS DISTINCT FROM (p_driver IS NOT NULL)) THEN RAISE EXCEPTION 'Convenio o selección inválidos'; END IF;
 IF p_seller IS NOT NULL AND NOT EXISTS(SELECT 1 FROM vendedores WHERE id=p_seller AND company_id=c AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')) THEN RAISE EXCEPTION 'Vendedor no disponible';END IF;
 IF p_driver IS NOT NULL AND NOT EXISTS(SELECT 1 FROM repartidores WHERE id=p_driver AND company_id=c AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta')) THEN RAISE EXCEPTION 'Repartidor no disponible';END IF;
 IF (a.commission_seller_id,a.commission_driver_mode,a.commission_driver_id) IS NOT DISTINCT FROM (p_seller,p_mode,p_driver) THEN RAISE EXCEPTION 'No hay cambios';END IF;
 IF EXISTS(SELECT 1 FROM maquila_commission_challenges WHERE actor=p_actor AND created_at>now()-interval '60 seconds') OR (SELECT count(*) FROM maquila_commission_challenges WHERE actor=p_actor AND created_at>now()-interval '1 hour')>=5 THEN RAISE EXCEPTION 'Espera antes de solicitar otro código';END IF;
 UPDATE maquila_commission_challenges SET used=true WHERE actor=p_actor AND NOT used;
 b:=extensions.gen_random_bytes(4);code:=lpad(((get_byte(b,0)::bigint*16777216+get_byte(b,1)*65536+get_byte(b,2)*256+get_byte(b,3))%1000000)::text,6,'0');
 INSERT INTO maquila_commission_challenges(actor,agreement_id,seller_id,driver_mode,driver_id,version,code_hash) VALUES(p_actor,a.id,p_seller,p_mode,p_driver,a.commission_version,extensions.crypt(code,extensions.gen_salt('bf',8))) RETURNING id INTO challenge;
 SELECT otp_from INTO sender FROM mirror_backup_config LIMIT 1;
 RETURN jsonb_build_object('id',challenge,'code',code,'email',email_address,'sender',coalesce(sender,'INSANMA <onboarding@resend.dev>'));END $$;
CREATE FUNCTION public.maquila_otp_confirm(p_actor uuid,p_challenge uuid,p_code text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; a public.maquila_agreements; t public.maquila_commission_challenges;
BEGIN
 SELECT p.company_id INTO c FROM profiles p WHERE p.user_id=p_actor AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL THEN RAISE EXCEPTION 'No autorizado';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 SELECT * INTO t FROM maquila_commission_challenges WHERE id=p_challenge AND actor=p_actor FOR UPDATE;
 IF t.id IS NULL OR t.used OR t.expires_at<=now() OR t.attempts>=5 THEN RETURN jsonb_build_object('error','Código vencido o no disponible');END IF;
 IF coalesce(p_code,'') !~ '^[0-9]{6}$' OR extensions.crypt(p_code,t.code_hash) IS DISTINCT FROM t.code_hash THEN
 UPDATE maquila_commission_challenges SET attempts=attempts+1,used=(attempts+1>=5) WHERE id=t.id;RETURN jsonb_build_object('error','Código incorrecto');END IF;
 SELECT * INTO a FROM maquila_agreements WHERE id=t.agreement_id AND company_id=c FOR UPDATE;
 IF a.id IS NULL OR a.commission_version<>t.version OR (t.seller_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM vendedores WHERE id=t.seller_id AND company_id=c AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta'))) OR (t.driver_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM repartidores WHERE id=t.driver_id AND company_id=c AND active AND regexp_replace(lower(trim(name)),'[^a-z0-9]','','g') NOT IN ('ventadeplanta','recojoenplanta'))) THEN UPDATE maquila_commission_challenges SET used=true WHERE id=t.id;RETURN jsonb_build_object('error','La configuración cambió; solicita otro código');END IF;
 UPDATE maquila_agreements SET commission_seller_id=t.seller_id,commission_driver_mode=t.driver_mode,commission_driver_id=t.driver_id,commission_version=commission_version+1 WHERE id=a.id;
 UPDATE maquila_commission_challenges SET used=true WHERE id=t.id;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a.id,p_actor,'commissions',jsonb_build_object('old_seller',a.commission_seller_id,'new_seller',t.seller_id,'old_mode',a.commission_driver_mode,'new_mode',t.driver_mode,'old_driver',a.commission_driver_id,'new_driver',t.driver_id,'otp_verified',true));
 RETURN jsonb_build_object('success',true);END $$;
REVOKE ALL ON FUNCTION public.maquila_commission_options() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_commission_options() TO authenticated;
REVOKE ALL ON FUNCTION public.maquila_otp_issue(uuid,uuid,uuid,text,uuid),public.maquila_otp_confirm(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_otp_issue(uuid,uuid,uuid,text,uuid),public.maquila_otp_confirm(uuid,uuid,text) TO service_role;
CREATE FUNCTION public.maquila_snapshot_seller() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN SELECT commission_seller_id INTO NEW.commission_seller_id FROM maquila_agreements WHERE id=NEW.agreement_id; RETURN NEW;END $$;
CREATE TRIGGER maquila_snapshot_seller BEFORE INSERT ON maquila_purchases FOR EACH ROW EXECUTE FUNCTION public.maquila_snapshot_seller();
CREATE OR REPLACE FUNCTION public.maquila_guard_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
 IF OLD.order_source IS DISTINCT FROM 'maquila' AND NEW.order_source='maquila' THEN RAISE EXCEPTION 'No se puede convertir un pedido existente en maquila';END IF;
 IF OLD.order_source='maquila' THEN NEW.order_source:='maquila';NEW.vendedor_id:=NULL;NEW.vendedor_name:=NULL;END IF;
 NEW.maquila_driver_mode:=OLD.maquila_driver_mode;NEW.maquila_driver_id:=OLD.maquila_driver_id;
 ELSE
 NEW.maquila_driver_mode:='actual';NEW.maquila_driver_id:=NULL;
 IF NEW.order_source='maquila' THEN
 NEW.vendedor_id:=NULL;NEW.vendedor_name:=NULL;
 SELECT commission_driver_mode,commission_driver_id INTO NEW.maquila_driver_mode,NEW.maquila_driver_id FROM maquila_agreements WHERE company_id=NEW.company_id AND customer_id=NEW.customer_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Convenio de maquila no disponible';END IF;
 END IF;
 END IF;RETURN NEW;END $$;
CREATE OR REPLACE FUNCTION public.maquila_guard_package() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN IF EXISTS(SELECT 1 FROM maquila_purchases WHERE package_id=OLD.id) AND (NEW.vendedor_id IS DISTINCT FROM OLD.vendedor_id OR NEW.total_units IS DISTINCT FROM OLD.total_units OR NEW.amount_paid IS DISTINCT FROM OLD.amount_paid OR NEW.unit_price IS DISTINCT FROM OLD.unit_price OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.company_id IS DISTINCT FROM OLD.company_id) THEN RAISE EXCEPTION 'No se pueden modificar las condiciones de un prepago maquila confirmado';END IF;RETURN NEW;END $$;
REVOKE ALL ON FUNCTION public.maquila_snapshot_seller() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.maquila_admin_review(p_id uuid,p_approve boolean,p_note text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=maquila_admin_company(); a public.maquila_agreements; m public.maquila_purchases; pkg uuid; BEGIN
 SELECT x.* INTO a FROM maquila_agreements x JOIN maquila_purchases y ON y.agreement_id=x.id WHERE y.id=p_id AND x.company_id=c FOR UPDATE OF x;
 IF a.id IS NULL THEN RAISE EXCEPTION 'Solicitud no disponible'; END IF;
 SELECT * INTO m FROM maquila_purchases WHERE id=p_id FOR UPDATE;
 IF m.status='approved' AND p_approve THEN RETURN m.package_id; END IF;
 IF m.status<>'pending' OR p_approve IS NULL OR coalesce(length(trim(p_note)),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Revisión inválida'; END IF;
 IF p_approve THEN
 IF EXISTS(SELECT 1 FROM maquila_purchases other JOIN maquila_agreements ag ON ag.id=other.agreement_id WHERE ag.company_id=c AND other.id<>m.id AND other.status='approved' AND lower(trim(other.payment_ref))=lower(trim(m.payment_ref))) THEN RAISE EXCEPTION 'Número de operación ya aprobado'; END IF;
 INSERT INTO customer_prepaid_packages(company_id,customer_id,product_id,total_units,remaining_units,unit_price,amount_paid,is_active,notes,vendedor_id) VALUES(c,a.customer_id,a.product_id,m.units,m.units,m.unit_price,m.amount,true,'Maquila web - pago verificado '||m.payment_ref,m.commission_seller_id) RETURNING id INTO pkg;
 END IF;
 UPDATE maquila_purchases SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,package_id=pkg,reviewed_at=now(),reviewed_by=auth.uid(),review_note=trim(p_note) WHERE id=m.id;
 INSERT INTO maquila_audit(agreement_id,actor,action,details) VALUES(a.id,auth.uid(),CASE WHEN p_approve THEN 'approve' ELSE 'reject' END,jsonb_build_object('purchase',m.id,'package',pkg)); RETURN pkg; END $$;

-- Apply the same recipient rule to payroll without changing historical orders.
DO $$ DECLARE s text; old_clause text:='o.repartidor_id=s.source_id'; BEGIN
 SELECT pg_get_functiondef('public.staff_commission_single_period(uuid,date,date)'::regprocedure) INTO s;
 IF position(old_clause IN s)=0 THEN RAISE EXCEPTION 'Unexpected staff commission definition';END IF;
 EXECUTE replace(s,old_clause,'(CASE WHEN o.order_source=''maquila'' AND o.maquila_driver_mode=''none'' THEN NULL::uuid WHEN o.order_source=''maquila'' AND o.maquila_driver_mode=''named'' THEN o.maquila_driver_id ELSE o.repartidor_id END)=s.source_id');
END $$;
NOTIFY pgrst,'reload schema';
