-- READ-ONLY security preflight for the Harvey direct-data-API cutover.
-- Run using an administrator SQL client; never paste credentials into reports.
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public'
  AND c.relname IN ('lit_unified_shipments','lit_company_port_lanes')
ORDER BY c.relname;

SELECT tablename, policyname, roles, cmd, qual
FROM pg_policies
WHERE schemaname='public'
  AND tablename IN ('lit_unified_shipments','lit_company_port_lanes')
ORDER BY tablename, policyname;

SELECT r.rolname AS role, t.table_name,
       has_table_privilege(r.rolname,'public.'||t.table_name,'SELECT') AS can_select,
       has_table_privilege(r.rolname,'public.'||t.table_name,'INSERT') AS can_insert,
       has_table_privilege(r.rolname,'public.'||t.table_name,'UPDATE') AS can_update,
       has_table_privilege(r.rolname,'public.'||t.table_name,'DELETE') AS can_delete,
       has_table_privilege(r.rolname,'public.'||t.table_name,'TRUNCATE') AS can_truncate
FROM pg_roles r
CROSS JOIN (VALUES ('lit_unified_shipments'),('lit_company_port_lanes')) AS t(table_name)
WHERE r.rolname IN ('anon','authenticated','service_role')
ORDER BY t.table_name,r.rolname;

-- A full acceptance test must ALSO issue real PostgREST requests using separate
-- Free / Growth / Scale / Enterprise user JWTs. SQL-only policy inspection is
-- insufficient to prove tenant isolation.
