create index if not exists lit_company_port_lanes_entry_code_company_idx
 on public.lit_company_port_lanes(entry_port_code,company_id)
 where entry_port_code is not null;
create index if not exists lit_na_import_shipments_unlading_code_date_idx
 on public.lit_na_import_shipments(port_of_unlading_code,arrival_date desc)
 where port_of_unlading_code is not null;
create index if not exists lit_unified_shipments_dest_port_code_date_idx
 on public.lit_unified_shipments(destination_port_code,bol_date desc)
 where destination_port_code is not null;
