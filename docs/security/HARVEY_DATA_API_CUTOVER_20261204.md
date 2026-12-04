# Harvey direct Data API security cutover — staged workstream

Status: **NOT APPLIED**. This security branch must not be merged into production until all readers are migrated and user-session regression tests pass.

## Verified live state (2026-12-04)
Both tables have RLS enabled, but both allow any signed-in user to SELECT all rows via `USING (true)`:
- `public.lit_unified_shipments`: `lit_unified_shipments_read_authenticated`.
- `public.lit_company_port_lanes`: `lit_company_port_lanes_read`.
- Anonymous SELECT/INSERT/UPDATE/DELETE grants remain on `lit_unified_shipments`, alongside those grants for `authenticated`. RLS currently blocks row writes without a matching DML policy, but grants remain unnecessarily broad.
- `TRUNCATE` has already been revoked for `anon` and `authenticated` on `lit_unified_shipments`; service-role ingestion retains it.
- The `lit_company_port_lanes` table grants SELECT to authenticated users but no DML or anon grants.

## Browser readers requiring an explicit cutover
- `frontend/src/features/company-profile/data/useCompanyShipments.ts`: paginated `lit_unified_shipments` reads.
- `frontend/src/components/company/AccountDossierV2.tsx`: company shipment reads.
- `frontend/src/features/company-profile/data/useHistoricalPortRows.ts`: historical port rows.
- `frontend/src/api/portLanes.ts`: port-lane map.
- Audit other direct readers and RPC/views, including RFP and share-map endpoints, before any policy change.

## Rollout sequence (must be implemented and tested)
1. Agree on the precise product policy: which plans may read company raw BOLs, derived rollups, and historical port aggregates; whether CRM membership changes access. Do **not** infer raw BOL access from `search_access`.
2. Build authenticated, bounded server endpoints for these exact company-profile capabilities. Verify JWT, active org, explicit feature entitlement, billing status, server-side company scope and pagination. Service role may read source records only after these checks and must never be returned to a browser.
3. Migrate all four browser readers to these endpoints. Preserve column contracts, stable ordering and pagination; verify maps and Account Dossier rendering.
4. Test **Free / Growth / Scale / Enterprise** accounts, active/expired trials and invited team seats. Test direct Data API calls as an ordinary authenticated user to prove records cannot be fetched across entitlement boundaries. Verify ingestion and RFP background operations.
5. Only after step 4, revoke unwanted direct table privileges and replace `USING (true)` policies. Keep service-role backend access. Verify using `has_table_privilege`, `pg_policies` and real signed-in PostgREST requests.
6. Prepare a rollback limited to the necessary read policies/permissions with monitoring and a defined end time; rollback must never restore anon write or TRUNCATE rights.

## SQL to review, NOT execute before cutover
```sql
-- Safe write-grant reduction once dependency verification passes:
REVOKE INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, TRUNCATE
  ON TABLE public.lit_unified_shipments FROM anon, authenticated;
REVOKE SELECT ON TABLE public.lit_unified_shipments FROM anon;

-- IMPORTANT: The next statements are breaking if the frontend still reads tables.
-- Execute only after all readers use authorized endpoints and are regression-tested.
REVOKE SELECT ON TABLE public.lit_unified_shipments FROM authenticated;
REVOKE SELECT ON TABLE public.lit_company_port_lanes FROM authenticated;
DROP POLICY IF EXISTS lit_unified_shipments_read_authenticated
  ON public.lit_unified_shipments;
DROP POLICY IF EXISTS lit_company_port_lanes_read
  ON public.lit_company_port_lanes;
```

## Not done
No production privilege revokes or RLS changes in this PR; no new authorized endpoints or browser cutover have been implemented here. The SQL above is a reviewed release plan, not an applied migration.
