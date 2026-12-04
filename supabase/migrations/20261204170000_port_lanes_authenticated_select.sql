-- The Company Profile V2 Port Activity panel reads this historical, shared
-- freight intelligence table from an authenticated Supabase browser client.
-- RLS SELECT policy already exists, but missing table-level GRANT caused
-- PostgREST permission denied (42501) for every signed-in customer.
-- Intentionally read-only and never exposed to anon.
grant select on table public.lit_company_port_lanes to authenticated;
revoke all on table public.lit_company_port_lanes from anon;
