-- Store exact commission source keys separately from legacy UUID record IDs.
ALTER TABLE public.commission_delete_otp_codes ADD COLUMN source_keys text[], ADD COLUMN attempts integer NOT NULL DEFAULT 0;
UPDATE public.commission_delete_otp_codes SET used=true WHERE NOT used;
CREATE FUNCTION public.commission_exclusion_validate(p_company uuid,p_type text,p_target uuid,p_key text,p_year int,p_month int) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE parts text[]; src uuid; prod uuid; event_date date; matched boolean:=false; first_day date; last_day date;
BEGIN
 IF p_type NOT IN ('vendedor','repartidor','operario') OR p_year NOT BETWEEN 2000 AND 2100 OR p_month NOT BETWEEN 1 AND 12 OR p_target IS NULL OR p_key IS NULL THEN RAISE EXCEPTION 'Solicitud de comisión inválida';END IF;
 parts:=string_to_array(p_key,':');
 IF cardinality(parts)<>3 OR parts[2]!~'^[0-9a-fA-F-]{36}$' OR parts[3]!~'^[0-9a-fA-F-]{36}$' THEN RAISE EXCEPTION 'Referencia de comisión inválida. Actualiza la página.';END IF;
 src:=parts[2]::uuid;prod:=parts[3]::uuid;
 first_day:=make_date(p_year,p_month,1);last_day:=(first_day+interval '1 month')::date;
 IF parts[1]='order' AND p_type IN ('vendedor','repartidor') THEN
 SELECT (coalesce(o.delivered_at,o.created_at) AT TIME ZONE 'America/Lima')::date,true INTO event_date,matched
 FROM orders o JOIN order_items i ON i.order_id=o.id
 WHERE o.id=src AND o.company_id=p_company AND i.product_id=prod AND o.status='delivered'
 AND NOT o.commission_exempt
 AND ((p_type='vendedor' AND o.vendedor_id=p_target AND i.prepaid_package_id IS NULL)
 OR (p_type='repartidor' AND (CASE WHEN o.order_source='maquila' AND o.maquila_driver_mode='none' THEN NULL::uuid WHEN o.order_source='maquila' AND o.maquila_driver_mode='named' THEN o.maquila_driver_id ELSE o.repartidor_id END)=p_target)) LIMIT 1;
 ELSIF parts[1]='prepaid' AND p_type='vendedor' THEN
 SELECT (p.created_at AT TIME ZONE 'America/Lima')::date,true INTO event_date,matched FROM customer_prepaid_packages p WHERE p.id=src AND p.company_id=p_company AND p.product_id=prod AND p.vendedor_id=p_target AND NOT p.commission_exempt;
 ELSIF parts[1]='production' AND p_type='operario' THEN
 SELECT (p.produced_at AT TIME ZONE 'America/Lima')::date,true INTO event_date,matched FROM production_history p JOIN operarios r ON r.user_id=p.produced_by AND r.company_id=p.company_id WHERE p.id=src AND p.product_id=prod AND p.company_id=p_company AND r.id=p_target;
 END IF;
 IF NOT coalesce(matched,false) OR event_date<first_day OR event_date>=last_day THEN RAISE EXCEPTION 'La comisión no corresponde al trabajador o período seleccionado';END IF;
 IF EXISTS(SELECT 1 FROM staff_people s JOIN staff_liquidations l ON l.person_id=coalesce(s.payroll_parent_id,s.id) AND l.company_id=s.company_id WHERE s.company_id=p_company AND s.source_type=p_type AND s.source_id=p_target AND event_date>=l.period AND event_date<l.period_end AND (l.status<>'draft' OR EXISTS(SELECT 1 FROM staff_payments p WHERE p.liquidation_id=l.id AND p.voided_at IS NULL))) THEN RAISE EXCEPTION 'La comisión pertenece a una liquidación registrada. Revisa Personal y pagos antes de anularla';END IF;
 IF p_type='vendedor' AND EXISTS(SELECT 1 FROM commission_payments p WHERE p.company_id=p_company AND p.vendedor_id=p_target AND event_date BETWEEN p.period_start AND p.period_end AND (p.status='paid' OR p.paid_at IS NOT NULL)) THEN RAISE EXCEPTION 'La comisión ya está pagada; requiere conciliación';END IF;
END $$;
CREATE FUNCTION public.commission_exclusion_issue(p_actor uuid,p_type text,p_target uuid,p_key text,p_year int,p_month int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid; mail text; sender text; b bytea; code text; challenge uuid;
BEGIN
 SELECT p.company_id,u.email INTO c,mail FROM profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_actor AND u.email_confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL OR mail IS NULL THEN RAISE EXCEPTION 'Acceso administrativo requerido';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('commission:'||p_actor::text,0));
 PERFORM commission_exclusion_validate(c,p_type,p_target,p_key,p_year,p_month);
 IF EXISTS(SELECT 1 FROM commission_exclusions WHERE company_id=c AND commission_type=p_type AND target_id=p_target AND source_key=p_key) THEN RAISE EXCEPTION 'Esta comisión ya fue anulada';END IF;
 IF EXISTS(SELECT 1 FROM commission_delete_otp_codes WHERE user_id=p_actor AND created_at>now()-interval '60 seconds') OR (SELECT count(*) FROM commission_delete_otp_codes WHERE user_id=p_actor AND created_at>now()-interval '1 hour')>=5 THEN RAISE EXCEPTION 'Espera antes de solicitar otro código';END IF;
 UPDATE commission_delete_otp_codes SET used=true WHERE user_id=p_actor AND NOT used;
 b:=extensions.gen_random_bytes(4);code:=lpad(((get_byte(b,0)::bigint*16777216+get_byte(b,1)*65536+get_byte(b,2)*256+get_byte(b,3))%1000000)::text,6,'0');
 INSERT INTO commission_delete_otp_codes(user_id,otp_code,commission_type,target_id,target_name,record_ids,source_keys,year,month,expires_at)
 VALUES(p_actor,extensions.crypt(code,extensions.gen_salt('bf',8)),p_type,p_target,'Comisión individual','{}'::uuid[],ARRAY[p_key],p_year,p_month,now()+interval '10 minutes') RETURNING id INTO challenge;
 SELECT otp_from INTO sender FROM mirror_backup_config LIMIT 1;
 RETURN jsonb_build_object('id',challenge,'code',code,'email',mail,'sender',coalesce(sender,'INSANMA <onboarding@resend.dev>'));
END $$;
CREATE FUNCTION public.commission_exclusion_confirm(p_actor uuid,p_challenge uuid,p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid;t public.commission_delete_otp_codes; k text;
BEGIN
 SELECT p.company_id INTO c FROM profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_actor AND u.email_confirmed_at IS NOT NULL AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p_actor AND r.role::text IN ('admin','superadmin'));
 IF c IS NULL THEN RAISE EXCEPTION 'Acceso administrativo requerido';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('commission:'||p_actor::text,0));
 SELECT * INTO t FROM commission_delete_otp_codes WHERE id=p_challenge AND user_id=p_actor FOR UPDATE;
 IF NOT FOUND OR t.used OR t.attempts>=5 OR t.expires_at<=now() OR coalesce(cardinality(t.source_keys),0)<>1 THEN RETURN jsonb_build_object('error','Código inválido, utilizado o expirado');END IF;
 IF coalesce(p_code,'')!~'^[0-9]{6}$' OR extensions.crypt(p_code,t.otp_code) IS DISTINCT FROM t.otp_code THEN UPDATE commission_delete_otp_codes SET attempts=attempts+1,used=(attempts+1>=5) WHERE id=t.id;RETURN jsonb_build_object('error','Código incorrecto');END IF;
 k:=t.source_keys[1];
 PERFORM commission_exclusion_validate(c,t.commission_type,t.target_id,k,t.year,t.month);
 INSERT INTO commission_exclusions(company_id,commission_type,target_id,source_key,year,month,reason,created_by_user_id,otp_id)
 VALUES(c,t.commission_type,t.target_id,k,t.year,t.month,'Anulada por administrador mediante OTP',p_actor,t.id)
 ON CONFLICT(company_id,commission_type,target_id,source_key) DO NOTHING;
 UPDATE commission_delete_otp_codes SET used=true WHERE id=t.id;
 RETURN jsonb_build_object('success',true,'excludedCount',1,'message','Comisión anulada. El pedido, la producción y el stock permanecen intactos.');
END $$;
REVOKE ALL ON FUNCTION public.commission_exclusion_validate(uuid,text,uuid,text,int,int),public.commission_exclusion_issue(uuid,text,uuid,text,int,int),public.commission_exclusion_confirm(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.commission_exclusion_issue(uuid,text,uuid,text,int,int),public.commission_exclusion_confirm(uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
