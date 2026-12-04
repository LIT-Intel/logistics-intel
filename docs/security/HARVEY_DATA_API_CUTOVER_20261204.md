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


## Implemented on the security development branch
- New `harvey-company-evidence` read-only Supabase Edge Function. Every request requires a verified JWT, explicit org UUID, active org membership, an active/trial subscription, exact premium shipment entitlement and a fully enabled rollout flag. Unauthorized requests return 403 before source data queries.
- Endpoint validates company slug, kind (`bols` or `ports`), limit (1–50), bounded offset (0–10000), and source sort. It uses the server admin client **only after** authorization.
- `frontend/src/api/harveyCompanyEvidence.ts` supplies the bounded, typed client adapter.
- Company BOL archive, historical port activity hook, port-lane map, and Account Dossier have guarded replacement reads behind build-time `VITE_LIT_SECURE_COMPANY_EVIDENCE=true`. The default is false; the current production code path is unchanged.
- Account Dossier preserves its 500 most-recent-document sample and BOL archive refuses to describe a truncated page as complete.
- Deno tests cover query validation, membership/entitlement denial, and endpoint typechecks; frontend build CI added.

## Still blocked
- Feature entitlement is not provisioned; this endpoint cannot be used by normal workspaces yet.
- The browser cutover flag has not been set; direct reads still operate in production.
- The following still require real user-session tests: Free/Growth/Scale/Enterprise, active/expired trial and invited-member access, historic map parity, import jobs and direct PostgREST denial.
- Remove overly broad SELECT policies and direct table grants **only after** complete cutover and regression approval.

## Not done
No production privilege revokes, RLS changes, feature activation, or release deployment were performed. The proposed SQL above remains a release plan, not an applied migration.
