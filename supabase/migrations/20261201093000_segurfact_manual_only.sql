begin;
update public.segurfact_connection set automatic_enabled=false where singleton;
alter table public.segurfact_connection add constraint segurfact_manual_only check (not automatic_enabled);
create or replace function public.segurfact_request_order(p_order uuid,p_company uuid,p_receipt text,p_document_type text,p_number text,p_name text,p_address text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.invoice_requests%rowtype; n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_order::text,0));
  if not exists(select 1 from public.orders where id=p_order and company_id=p_company and status='delivered') then
    raise exception 'Order not delivered or inaccessible';
  end if;
  select count(*) into n from public.invoice_requests where order_id=p_order;
  if n>1 then raise exception 'Multiple requests; reconcile manually'; end if;
  select * into r from public.invoice_requests where order_id=p_order;
  if found then
    if r.company_id<>p_company or r.status<>'pending' or r.invoice_file_url is not null or
       r.receipt_type<>p_receipt or r.document_type<>p_document_type or r.document_number<>p_number or
       r.customer_name<>p_name or coalesce(r.customer_address,'')<>coalesce(p_address,'') then
      raise exception 'Existing request differs or already generated';
    end if;
    return r.id;
  end if;
  insert into public.invoice_requests(order_id,company_id,receipt_type,document_type,document_number,customer_name,customer_address)
    values(p_order,p_company,p_receipt,p_document_type,p_number,p_name,p_address) returning id into r.id;
  return r.id;
end $$;
revoke all on function public.segurfact_request_order(uuid,uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.segurfact_request_order(uuid,uuid,text,text,text,text,text) to service_role;
commit;
