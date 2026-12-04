-- Exact observed port-of-unlading aliases from LIT NA import feed.
insert into public.lit_port_aliases(provider,alias_normalized,port_code,verified_source)
values
 ('na_import','the port of los angeles, los angeles, california','USLAX','lit_na_import_shipments observed port_of_unlading'),
 ('na_import','port of long beach, long beach, california','USLGB','lit_na_import_shipments observed port_of_unlading'),
 ('importyeti','the port of los angeles, los angeles, california','USLAX','LIT NA import feed; exact IY search value requires live provider confirmation'),
 ('importyeti','port of long beach, long beach, california','USLGB','LIT NA import feed; exact IY search value requires live provider confirmation')
on conflict (provider,alias_normalized)
do update set port_code=excluded.port_code,verified_source=excluded.verified_source;
update public.lit_na_import_shipments s set port_of_unlading_code=a.port_code
from public.lit_port_aliases a
where a.provider='na_import'
 and a.alias_normalized=lower(btrim(s.port_of_unlading))
 and s.port_of_unlading_code is distinct from a.port_code;
