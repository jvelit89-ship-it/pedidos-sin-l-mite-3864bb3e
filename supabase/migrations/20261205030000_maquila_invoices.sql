-- Fiscal ledger for approved prepaid purchases; independent of delivery orders.
CREATE TABLE public.maquila_invoices(
 purchase_id uuid PRIMARY KEY REFERENCES public.maquila_purchases(id),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 reference text NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','reserved','uncertain','linked')),
 fiscal_ruc text NOT NULL, fiscal_name text, fiscal_address text,
 product_id uuid NOT NULL REFERENCES public.products(id), product_name text NOT NULL,
 units integer NOT NULL CHECK(units>0), unit_price numeric NOT NULL CHECK(unit_price>0), amount numeric NOT NULL CHECK(amount>0),
 document_id bigint, external_id text UNIQUE, document_number text, sunat_state text,
 pdf_url text, xml_url text, cdr_url text, created_at timestamptz NOT NULL DEFAULT now(),
 reserved_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.maquila_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maquila_invoices FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE ON public.maquila_invoices TO service_role;
CREATE FUNCTION public.maquila_invoice_enqueue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.status='approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
 INSERT INTO public.maquila_invoices(purchase_id,company_id,reference,fiscal_ruc,product_id,product_name,units,unit_price,amount)
 SELECT NEW.id,a.company_id,'MAQ-'||NEW.id,c.document_id,a.product_id,p.name,NEW.units,NEW.unit_price,NEW.amount
 FROM public.maquila_agreements a JOIN public.customers c ON c.id=a.customer_id AND c.company_id=a.company_id
 JOIN public.products p ON p.id=a.product_id AND p.company_id=a.company_id
 WHERE a.id=NEW.agreement_id
 ON CONFLICT(purchase_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER maquila_invoice_enqueue AFTER UPDATE OF status ON public.maquila_purchases FOR EACH ROW EXECUTE FUNCTION public.maquila_invoice_enqueue();
REVOKE ALL ON FUNCTION public.maquila_invoice_enqueue() FROM PUBLIC,anon,authenticated;
-- Return only fiscal metadata, never vouchers, credentials or customer sessions.
CREATE FUNCTION public.maquila_invoice_visible(p_purchase uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('purchase_id',i.purchase_id,'status',i.status,'document_number',i.document_number,'sunat_state',coalesce(e.state,i.sunat_state),
 'pdf_url',CASE WHEN coalesce(e.state,i.sunat_state) NOT IN ('09','11') AND i.status='linked' THEN i.pdf_url END,
 'xml_url',CASE WHEN coalesce(e.state,i.sunat_state) NOT IN ('09','11') AND i.status='linked' THEN i.xml_url END,
 'cdr_url',CASE WHEN coalesce(e.state,i.sunat_state) IN ('05','07') AND i.status='linked' AND i.external_id IS NOT NULL THEN 'https://innsanma.segurfact.com/downloads/document/cdr/'||i.external_id END)
 FROM public.maquila_invoices i LEFT JOIN LATERAL
 (SELECT s.state FROM public.segurfact_events s WHERE s.external_id=i.external_id AND (s.event_type<>'document.created' OR coalesce(i.sunat_state,'01') NOT IN ('05','07','09','11')) ORDER BY (s.state='11') DESC,s.event_at DESC LIMIT 1) e ON true
 WHERE i.purchase_id=p_purchase
$$;
CREATE FUNCTION public.maquila_admin_invoices() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c uuid:=public.maquila_admin_company();
BEGIN RETURN coalesce((SELECT jsonb_agg(public.maquila_invoice_visible(i.purchase_id)||jsonb_build_object('fiscal_ruc',i.fiscal_ruc,'fiscal_name',i.fiscal_name,'fiscal_address',i.fiscal_address)) FROM public.maquila_invoices i WHERE i.company_id=c),'[]'::jsonb);END $$;
CREATE FUNCTION public.maquila_portal_invoices(p_token text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.maquila_agreements:=public.maquila_session(p_token);
BEGIN RETURN coalesce((SELECT jsonb_agg(public.maquila_invoice_visible(i.purchase_id)) FROM public.maquila_invoices i JOIN public.maquila_purchases m ON m.id=i.purchase_id WHERE m.agreement_id=a.id AND m.status='approved'),'[]'::jsonb);END $$;
REVOKE ALL ON FUNCTION public.maquila_invoice_visible(uuid),public.maquila_admin_invoices(),public.maquila_portal_invoices(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_admin_invoices() TO authenticated;
GRANT EXECUTE ON FUNCTION public.maquila_portal_invoices(text) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
