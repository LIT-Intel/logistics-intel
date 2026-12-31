-- Offline / isolated staging only. Deliberately outside automatic migrations.
begin;
create schema if not exists lit_air;
revoke all on schema lit_air from public, anon, authenticated;
create table if not exists lit_air.declarations (
  source text not null, line int not null check(line > 1),
  form text not null check (form ~ '^[0-9]+$'), declared date not null,
  exporter text not null, recipient text not null, city text not null,
  hs6 text not null check (hs6 ~ '^[0-9]{6}$'),
  gross_kg numeric not null check (gross_kg >= 0 and gross_kg < 1e12),
  mode int not null check (mode = 4), destination text not null check (destination='USA'),
  primary key (source, line)
);
create table if not exists lit_air.review (
  source text, line int, reviewed_by text not null check (length(trim(reviewed_by)) > 0),
  reviewed_at timestamptz not null default now(),
  primary key (source,line),
  foreign key (source,line) references lit_air.declarations on delete cascade
);
create table if not exists lit_air.market (
  month text check (month ~ '^[0-9]{4}(0[1-9]|1[012])$'),
  state text check (state ~ '^[A-Z]{2}$'),
  country_code text check(country_code ~ '^[0-9]{4}$'),
  hs6 text check (hs6 ~ '^[0-9]{6}$'),
  air_kg bigint not null check (air_kg >= 0),
  air_goods_usd bigint not null check (air_goods_usd >= 0),
  total_goods_usd bigint not null check(total_goods_usd >= air_goods_usd),
  primary key(state,country_code,hs6,month)
);
alter table lit_air.declarations enable row level security;
alter table lit_air.review enable row level security;
alter table lit_air.market enable row level security;
revoke all on all tables in schema lit_air from public, anon, authenticated;
create or replace function public.lit_air_pilot(
  company text default '', commodity text default '', destination_state text default '',
  origin_code text default '', profile boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  term text := upper(trim(company));
  result jsonb;
begin
  if auth.uid() is null or public.is_platform_admin(auth.uid()) is not true then
    raise insufficient_privilege;
  end if;
  if commodity <> '' then
    if profile or commodity !~ '^[0-9]{6}$' or destination_state !~ '^[A-Z]{2}$'
       or origin_code !~ '^[0-9]{4}$' then raise invalid_parameter_value; end if;
    select jsonb_agg(to_jsonb(m) order by m.month desc) into result from (
      select * from lit_air.market where state=destination_state and country_code=origin_code
      and hs6=commodity order by month desc limit 12
    ) m;
    return jsonb_build_object('scope','market','rows',coalesce(result,'[]'::jsonb));
  end if;
  if term is null or length(term) not between 3 and 160 then raise invalid_parameter_value; end if;
  -- Exact profile candidates only. Do not roll names into account metrics.
  select jsonb_agg(to_jsonb(d) order by d.declared desc,d.line) into result from (
    select a.source,a.line,a.declared,a.exporter,a.recipient,a.city,a.hs6,a.gross_kg
    from lit_air.review r join lit_air.declarations a using(source,line)
    where upper(a.recipient)=term or (profile is false and
      (strpos(upper(a.recipient),term)>0 or strpos(upper(a.exporter),term)>0))
    order by a.declared desc,a.line limit 25
  ) d;
  return jsonb_build_object('scope','declarations','rows',coalesce(result,'[]'::jsonb));
end $$;
revoke all on function public.lit_air_pilot(text,text,text,text,boolean) from public,anon;
grant execute on function public.lit_air_pilot(text,text,text,text,boolean) to authenticated;
commit;
