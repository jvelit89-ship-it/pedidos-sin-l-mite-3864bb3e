-- INNSANMA: isolated fiscal integration, disabled by default.
begin;
create table if not exists public.segurfact_connection (
  singleton boolean primary key default true check(singleton),
  api_token text,
  webhook_secret text,
  emission_enabled boolean not null default false,
  automatic_enabled boolean not null default false,
  created_at timestamptz not null default now()
);
insert into public.segurfact_connection(singleton) values(true) on conflict do nothing;
alter table public.segurfact_connection enable row level security;
revoke all on public.segurfact_connection from public, anon, authenticated;
grant select, insert, update on public.segurfact_connection to service_role;

create table if not exists public.segurfact_emissions (
  order_id uuid primary key,
  request_id uuid not null unique,
  company_id uuid not null,
  reference text not null unique,
  status text not null check(status in ('reserved','uncertain','linked')),
  document_id bigint,
  external_id text unique,
  document_number text,
  document_type_id text check(document_type_id in ('01','03')),
  sunat_state text,
  sunat_event_at timestamptz,
  pdf_url text,
  xml_url text,
  cdr_url text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.segurfact_emissions enable row level security;
revoke all on public.segurfact_emissions from public, anon, authenticated;
grant select on public.segurfact_emissions to authenticated;
grant select, insert, update on public.segurfact_emissions to service_role;
create policy segurfact_emissions_admin_read on public.segurfact_emissions for select to authenticated using (
  public.has_role(auth.uid(),'superadmin'::public.user_role)
  or (public.has_role(auth.uid(),'admin'::public.user_role) and exists (
    select 1 from public.profiles p where p.user_id=auth.uid() and p.company_id=segurfact_emissions.company_id
  ))
);

create table if not exists public.segurfact_events (
  event_id uuid primary key,
  external_id text not null,
  event_type text not null check(event_type in ('document.created','document.accepted','document.observed','document.rejected','document.voided')),
  state text not null,
  event_at timestamptz not null,
  pdf_url text,
  xml_url text,
  cdr_url text,
  received_at timestamptz not null default now()
);
create index if not exists segurfact_events_external_at_idx on public.segurfact_events(external_id,event_at desc);
alter table public.segurfact_events enable row level security;
revoke all on public.segurfact_events from public, anon, authenticated;
grant select, insert, update, delete on public.segurfact_events to service_role;

create or replace function public.segurfact_record_event(p_id uuid,p_external text,p_type text,p_state text,p_at timestamptz,p_pdf text,p_xml text,p_cdr text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare inserted integer;
begin
  insert into public.segurfact_events(event_id,external_id,event_type,state,event_at,pdf_url,xml_url,cdr_url)
    values(p_id,p_external,p_type,p_state,p_at,p_pdf,p_xml,p_cdr)
    on conflict(event_id) do nothing;
  get diagnostics inserted = row_count;
  if inserted=0 then return false; end if;
  update public.segurfact_emissions set
    sunat_state=p_state, sunat_event_at=p_at,
    pdf_url=coalesce(p_pdf,pdf_url),xml_url=coalesce(p_xml,xml_url),cdr_url=coalesce(p_cdr,cdr_url),updated_at=now()
  where external_id=p_external and
    (sunat_event_at is null or sunat_event_at<=p_at)
    and not (p_type='document.created' and coalesce(sunat_state,'01') in ('05','07','09','11'))
    and not (sunat_state='11' and p_state<>'11');
  return true;
end $$;
revoke all on function public.segurfact_record_event(uuid,text,text,text,timestamptz,text,text,text) from public,anon,authenticated;
grant execute on function public.segurfact_record_event(uuid,text,text,text,timestamptz,text,text,text) to service_role;
commit;
