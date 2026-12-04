-- LIT port identity registry: preserve provider names; codes are canonical UN/LOCODEs.
-- ImportYeti entry_port values are NOT assumed to be UN/LOCODEs.
create table if not exists public.lit_ports (
  port_code text primary key check (port_code ~ '^[A-Z0-9]{5}$'),
  display_name text not null,
  country_code text not null,
  region_code text,
  identity_standard text not null default 'UNLOCODE',
  verified_source text not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.lit_port_aliases (
  provider text not null,
  alias_normalized text not null,
  port_code text not null references public.lit_ports(port_code),
  verified_source text not null,
  created_at timestamptz not null default now(),
  primary key (provider,alias_normalized)
);
alter table public.lit_ports enable row level security;
alter table public.lit_port_aliases enable row level security;
drop policy if exists lit_ports_read_authenticated on public.lit_ports;
create policy lit_ports_read_authenticated on public.lit_ports
 for select to authenticated using (true);
drop policy if exists lit_port_aliases_read_authenticated on public.lit_port_aliases;
create policy lit_port_aliases_read_authenticated on public.lit_port_aliases
 for select to authenticated using (true);
grant select on public.lit_ports,public.lit_port_aliases to authenticated;
revoke all on public.lit_ports,public.lit_port_aliases from anon;
insert into public.lit_ports(port_code,display_name,country_code,region_code,verified_source)
values ('USLAX','Port of Los Angeles','US','CA','UN/LOCODE'),
       ('USLGB','Port of Long Beach','US','CA','UN/LOCODE')
on conflict (port_code) do update set
 display_name=excluded.display_name,country_code=excluded.country_code,
 region_code=excluded.region_code,verified_source=excluded.verified_source,updated_at=now();
-- Exact variants observed in the LIT ImportYeti port-lane dataset.
insert into public.lit_port_aliases(provider,alias_normalized,port_code,verified_source)
select p.provider, p.alias_normalized, p.port_code, 'lit_company_port_lanes and ImportYeti stored snapshots'
from (values
 ('importyeti','los angeles, ca','USLAX'),('importyeti','los angeles, california','USLAX'),
 ('importyeti','los angeles, calif','USLAX'),
 ('importyeti','long beach, ca','USLGB'),('importyeti','long beach, california','USLGB'),
 ('importyeti','long beach, calif','USLGB'),
 ('unified','los angeles, ca','USLAX'),('unified','los angeles, california','USLAX'),
 ('unified','los angeles, calif','USLAX'),
 ('unified','long beach, ca','USLGB'),('unified','long beach, california','USLGB'),
 ('unified','long beach, calif','USLGB'),
 ('na_import','los angeles, ca','USLAX'),('na_import','los angeles, california','USLAX'),
 ('na_import','los angeles, calif','USLAX'),
 ('na_import','long beach, ca','USLGB'),('na_import','long beach, california','USLGB'),
 ('na_import','long beach, calif','USLGB')
) as p(provider,alias_normalized,port_code)
on conflict (provider,alias_normalized) do update set port_code=excluded.port_code,verified_source=excluded.verified_source;
alter table public.lit_company_port_lanes
 add column if not exists entry_port_code text references public.lit_ports(port_code);
alter table public.lit_unified_shipments
 add column if not exists destination_port_code text references public.lit_ports(port_code);
alter table public.lit_na_import_shipments
 add column if not exists port_of_unlading_code text references public.lit_ports(port_code);
create or replace function public.lit_resolve_port_code(p_provider text,p_raw_name text)
returns text language sql stable security invoker set search_path=public as $fn$
 select a.port_code from public.lit_port_aliases a
 where a.provider=p_provider and a.alias_normalized=lower(btrim(p_raw_name))
 limit 1;
$fn$;
grant execute on function public.lit_resolve_port_code(text,text) to authenticated,service_role;
revoke execute on function public.lit_resolve_port_code(text,text) from anon;
create or replace function public.lit_port_codes_before_write()
returns trigger language plpgsql security invoker set search_path=public as $fn$
begin
 if TG_TABLE_NAME='lit_company_port_lanes' then
   new.entry_port_code:=public.lit_resolve_port_code('importyeti',new.entry_port);
 elsif TG_TABLE_NAME='lit_unified_shipments' then
   -- Destination isn't necessarily an ocean arrival port. Assign only to
   -- exact known US port aliases for records with a US destination country.
   new.destination_port_code:=case
     when upper(coalesce(new.destination_country_code,'')) in ('US','USA')
     then public.lit_resolve_port_code('unified',new.destination_port)
     else null end;
 elsif TG_TABLE_NAME='lit_na_import_shipments' then
   new.port_of_unlading_code:=public.lit_resolve_port_code('na_import',new.port_of_unlading);
 end if;
 return new;
end;
$fn$;
drop trigger if exists lit_port_code_company_lanes on public.lit_company_port_lanes;
create trigger lit_port_code_company_lanes before insert or update of entry_port
 on public.lit_company_port_lanes for each row execute function public.lit_port_codes_before_write();
drop trigger if exists lit_port_code_unified on public.lit_unified_shipments;
create trigger lit_port_code_unified before insert or update of destination_port,destination_country_code
 on public.lit_unified_shipments for each row execute function public.lit_port_codes_before_write();
drop trigger if exists lit_port_code_na_import on public.lit_na_import_shipments;
create trigger lit_port_code_na_import before insert or update of port_of_unlading
 on public.lit_na_import_shipments for each row execute function public.lit_port_codes_before_write();
-- Backfill only positively identified port aliases. Unknown ports remain NULL.
update public.lit_company_port_lanes l set entry_port_code=a.port_code
from public.lit_port_aliases a
where a.provider='importyeti' and a.alias_normalized=lower(btrim(l.entry_port))
  and l.entry_port_code is distinct from a.port_code;
update public.lit_unified_shipments s set destination_port_code=a.port_code
from public.lit_port_aliases a
where a.provider='unified' and a.alias_normalized=lower(btrim(s.destination_port))
 and upper(coalesce(s.destination_country_code,'')) in ('US','USA')
 and s.destination_port_code is distinct from a.port_code;
update public.lit_na_import_shipments s set port_of_unlading_code=a.port_code
from public.lit_port_aliases a
where a.provider='na_import' and a.alias_normalized=lower(btrim(s.port_of_unlading))
 and s.port_of_unlading_code is distinct from a.port_code;
