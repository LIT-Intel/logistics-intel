# Harvey + Brave + Pulse — guarded implementation slice (2026-12-04)

## This change implements
- Ports the validated general freight intent planner from PR #201 into the current codebase without replacing later Search/Map work.
- Unsupported historical-directory queries receive an interpretation-only plan, not made-up company rows, numerical ranks or claimed execution.
- Adds `harvey-public-research` authenticated, active-org-required Edge Function. Uses server-side `LIT_SEARCH_API`, HTTPS-only provider endpoint, bounded query and 9-second timeout.
- Returns up to six independently linked, explicitly **unverified public** sources. It does not infer current freight volumes, current providers, authenticated private records, air waybills, or shipment evidence.
- Existing Pulse Explorer Harvey chat can optionally retrieve related public research for a question. It does not replace the existing Map/List and never overwrites freight search results.
- Both gates must be enabled to show/use the tool: `VITE_HARVEY_BRAVE_RESEARCH=true` at frontend build time and the database `harvey_brave_research_v1` flag with `global_kill=false`, `rollout=100`. No flag is created by this PR. Default is **off**.

- Harvey chat can answer an initial question with no map rows by using authenticated Harvey research: historical provider matches or interpretation-only coverage guidance.
- The 1,000-scenario corpus, fixture tests, offline scorer and scorer tests from PR #197 were carried into this branch. They establish an evaluation baseline, not trained reasoning capabilities or proven accuracy.

## Verified company-directory execution (new)
- `harvey_research_search` now executes a bounded `directory_company_search` adapter using the authenticated caller's RLS-scoped Supabase client, NOT a model-built SQL statement.
- The adapter is eligible only for simple company discovery/profile queries with an exact U.S. state or company name. Its response includes source fields, up to 25 actual directory records, optional HTTPS website links, and explicit limitations.
- The raw question is separately checked against shipment, TEU, port, mode, carrier and freight keywords. Even if an LLM forgets a metric, the tool cannot silently downgrade freight analytics to directory data.
- If the user asks for an unsupported freight metric or ranking, Harvey returns a planning-only explanation and **zero invented company matches**.
- Live schema audit: `lit_company_directory` provides company identity, address, source and company-type fields; `lit_unified_shipments` is separate and is NOT joined in this phase. The company directory does not establish a 12-month shipment ranking.
- `VITE_HARVEY_GENERAL_RESEARCH=true` is also required to enable empty-map conversational entry. With the build flag absent, Pulse retains its original search-first behavior.
- Tool execution tests use a bounded user-scoped Supabase client stub; not a signed-in production query.

## Verified historical port activity (new)
- Harvey can now execute `historical_company_port_lanes` for explicit historical/recorded port questions about a named company, using the existing `lit_company_port_lanes` table and the caller's RLS-scoped client.
- Returns source-reported exit port, entry port, historical shipment count and nullable TEU, with `reporting_window: null`. Never claims that refresh date equals shipment date.
- Date-specific, last-12-month, current, air and domestic requests cannot use this tool. The dated BOL data is separate and still requires an independent verified period/port join before answering.
- The model-derived company is normalized to an exact company key; unmatched records return an empty source-backed result, not fictional rows.
- All company-discovery predicates must be supported and present in the original question. Industry, exclusions, rankings, count > 25 and similar constraints fail closed instead of being silently dropped.
- Both real-data tools have pure Deno tests with stubbed user-scoped queries and injected failures.

## Safety
- Read-only; user JWT, active organization check; no CRM writes, outbound sending, credit-consuming imports, or email.
- No raw Brave data is inserted into freight tables.
- Source links are deduplicated, sanitized, HTTPS-only; external links use `noopener noreferrer`.
- No Brave key is returned to clients. Provider failures return error codes without response body.
- Strict client-gated paid provider exposure; before rollout add persistent per-org usage quotas, TTL caching, rate limits, abuse prevention and review Brave commercial permissions.

## Required further work (not claimed delivered)
1. Finish HarveyQueryPlanV1 deterministic tool registry for verified ocean, port, TEU, company, contacts and CRM tools.
2. Integrate planner with persisted result set and multi-turn refinements; current fallback is **planning-only**.
3. Extend the imported 1,000-case corpus with expected-tool/citation oracles; run it against live authorized adapters. Fixture checks alone are not model-quality evidence.
4. Read-only end-to-end Brave tests: valid sources, empty result, 401/403, provider 429, bad URL, off-flag, no tenant leaks.
5. Verify current `LIT_SEARCH_API` against live Brave web endpoint and upstream rate/costs before enabling.
6. Sync Map/List/Cards, pagination, source lineage, CSV and freight evidence; do not conflate history with current shipment data.
7. Signed-in desktop/mobile review, no unauthorized sends or CRM changes; deliberate canary and rollback.

## Smoke criteria
- Off by default: Pulse UI unchanged and new Edge Function returns `public_research_not_enabled` before any Brave billing call.
- With explicit canary: selected question returns a source list with working clickable HTTPS URLs, labeled public-web (not shipment evidence).
- Unsupported question produces plan with no invented rows.
- No automatic research or outreach: Brave is only called on the user's research button.

## Continued work — guarded dated shipment action (2026-12-04)
- Added `harvey_dated_shipments.ts`, a bounded (max 25 rows) read-only dated shipment evidence adapter against `lit_unified_shipments`. It preserves per-row BOL date, origin/destination ports, TEU (nullable) and ingestion-source labels. It cannot infer market-wide counts or verified delivery dates.
- Added `harvey_shipment_gate.ts` which requires a current active org membership, an explicit `get_entitlements` feature key `harvey_shipment_evidence_v1`, and a separate enabled `lit_feature_flags` entry at full rollout. Neither key exists in live configuration as of audit, so the action fails closed.
- Added explicit `shipment_evidence` action to `harvey-copilot`. It requires typed `shipment_query.companyKey/from/toExclusive` inputs; it is not automatically selected by Harvey's LLM and has no UI entry point yet.
- Added tests for denied memberships, absent plan entitlement, off/partial rollout, SQL failures, input validation, bounded date windows and null TEU preservation.
- **Security release blocker found in live DB:** `lit_unified_shipments` currently has broad `anon` and `authenticated` grants including `TRUNCATE`. RLS cannot protect TRUNCATE. Its SELECT RLS policy also has predicate `true` for any authenticated user, and `lit_company_port_lanes` has a similar authenticated SELECT policy. Do not present the new gate as securing direct Data API reads from other routes.
- **Required pre-release security patch:** audit dependent readers/writers first, then REVOKE TRUNCATE at minimum from anon and authenticated; review INSERT/UPDATE/DELETE grants and replace unrestricted SELECT with the approved premium-access model (or private schema / dedicated RLS-safe RPC). Test existing user-facing account dossiers, company pages, Map/Pulse and ingestion jobs before applying. No schema/grant changes made by this PR.
- **Activation:** do not seed `harvey_shipment_evidence_v1` into plans or enable the rollout flag until direct REST access, quota/rate limits and signed-in tests are resolved. No production deployment authorized.

## Live permission remediation (2026-12-04)
- Applied a narrow, verified production permission fix: `REVOKE TRUNCATE ON TABLE public.lit_unified_shipments FROM anon, authenticated;`.
- Effective privileges rechecked with `has_table_privilege`: `anon=false`, `authenticated=false`, `service_role=true` for `TRUNCATE`.
- **Not yet addressed:** broad `SELECT` RLS predicates for authenticated users on `lit_unified_shipments` and `lit_company_port_lanes`; further grants/policy changes require dependency inventory and authenticated regression testing for Company Profile, Account Dossier, Pulse and data-ingestion endpoints.
- No data was deleted, no Harvey feature flag was enabled, and no PR merge or Edge Function deployment was performed.

## Source-quality hardening following three live checks
- Added `harvey_source_quality.ts` shared by the dated-BOL and historical-port adapters.
- A missing or empty TEU remains **null**, with `teu_quality=missing`; nonnegative source numbers retain `reported_not_independently_verified` quality.
- Transport mode remains null when absent; the existence of a BOL does not infer ocean/air.
- A country-level destination such as `United States of America` is explicitly `country_or_generic_location`, not a port.
- A name-only entry (e.g. `Savannah, Ga.`) remains unverified without a source port code. A properly formatted five-character location code is treated only as a **well-formed source code**, not independent proof the port is valid.
- Results now include row-level quality fields and bounded-page quality counts; no raw shipment rows were altered.
- Live baseline: Tesla had 67 dated 2026 BOLs, 50 without TEU, 63 without mode, 42 generic U.S. destinations. HomeGoods had 80 historical port pairs, 58 with missing destination port code; source refresh 2026-08-19. These are observations, not promised post-deployment results.
- Remaining: validate port codes against a trusted port-code reference; verify upstream TEU/mode extraction; source/reporting-window lineage; full signed-in user flows. Feature remains disabled.

## 2026-12-04: source root-cause and historical-port gate
- Four Harvey CI workflows passed at commit `828ff4f` prior to this patch. New guard tests require separate CI completion.
- Live `lit_unified_shipments` by ingest source: 29,810 `snapshot` rows and 322 `history` rows.
- For `snapshot` rows, raw payload has a `TEU` key in 5,352 rows and no `transport_mode` key in any of 29,810; the normalized table has 24,458 missing TEU and 21,526 missing transport mode. The missing TEU is therefore primarily source absence, not evidence of a broken numeric parser. No inferred TEU backfill.
- The shared `materialize_bols.ts` builder currently falls back from port to city/country when no route port is supplied. The source `shipping_route` frequently describes a broad trade region (e.g. `Asia,Pacific`), not named ports. This remains a documented upstream normalization issue, not a verified port mapping.
- **Historical port access fix:** `harvey_research_search.ts` now calls `executeAuthorizedHistoricalPortTool`. This executes SQL only when the request's server-side `resolveHarveyShipmentGate` callback approves active org, explicit premium entitlement and rollout. Missing, false or erroring authorization returns planning-only response with no port rows. No frontend enablement, entitlement row, flag or production deployment.
- Release prerequisites: authenticated entitlement-negative E2E test, RLS direct REST review, canonical port-code reference, source-specific missing-value rendering, and complete CI.

## Release-blocking date provenance correction
- Code audit found `company-history-ingest/index.ts` maps upstream `arrival_date` (or estimated arrival date) to `shipmentDate`, which `materialize_bols.ts` persists to `lit_unified_shipments.bol_date`. Thus `history` records cannot be assumed to have a genuine BOL date.
- Harvey's `harvey_dated_shipments.ts` now hard-filters `ingest_source='snapshot'` at query time and defensively checks that source in returned rows. History is explicitly listed as excluded evidence. This is a bounded safety correction; it does not rewrite any stored shipment dates or retroactively repair source data.
- Added regression coverage to prevent deep-history arrivals from appearing as BOL records. Direct live signed-in tests and provenance repair are still release blockers.
- Further work: identify distinct upstream issue/departure/arrival dates, persist accurate date semantics in a reviewed migration, backfill from original source with audit fields, and compare before enabling history for Harvey.

## Direct Data API access migration dependencies (release blocker)
Existing browser-side direct readers mean a simple revoke or stricter RLS change would break customer pages:
- `frontend/src/features/company-profile/data/useCompanyShipments.ts` reads `lit_unified_shipments` directly and paginates records.
- `frontend/src/components/company/AccountDossierV2.tsx` reads `lit_unified_shipments` directly.
- `frontend/src/features/company-profile/data/useHistoricalPortRows.ts` and `frontend/src/api/portLanes.ts` read `lit_company_port_lanes` through the browser client.
- Server ingestion, tracking, history and RFP functions also depend on these tables, but have separate service credentials and access paths.
- The migration `20261204170000_port_lanes_authenticated_select.sql` intentionally grants authenticated SELECT so existing Company Profile Port Activity works; removing it requires replacing direct browser readers first.
**Required release sequence:** (1) add server-side tenant/plan-gated, bounded company shipment and port read endpoints; (2) migrate all direct frontend readers to endpoints; (3) test Free/Growth/Scale/Enterprise plus CRM add-on cases, pagination and maps; (4) revoke excessive direct grants and replace permissive authenticated SELECT policies with appropriate restricted access; (5) retest signed-in and service-role ingestion. None of these irreversible production permission changes are staged for activation yet.

## Latest billing-gate hardening (2026-12-04)
- Read the live `public.get_entitlements` definition: it assembles plan features but does **not** itself reject expired subscriptions when producing the `features` map. Plan feature presence therefore cannot prove current billable access.
- `harvey_shipment_gate.ts` now requires an active org membership, a subscription with status `active` or `trialing`, a matching organization where `organization_id` is set, unexpired explicit date bounds, the exact feature-key entitlement and an enabled rollout flag. It fails closed on billing lookup errors and unknown statuses.
- Tests cover expired/cancelled subscriptions, mismatched organizations, expired trials, missing billing rows and query failures. No billing data or subscription statuses were changed.
- **Before activation:** validate legacy user-level vs org-level subscription ownership for invited team seats; some existing subscriptions have a null organization_id. A strict user-row billing gate may deny legitimate team members until the tenant-scoped billing model is verified. Maintain the feature disabled during that review.

## Port identity registry validation and stronger CI
- Discovered the existing `lit_ports` and `lit_port_aliases` reference schema (migration `20261204152711_lit_port_identity_v2.sql`), with 2 explicitly source-attributed UN/LOCODE entries in the live registry at audit time.
- Added `verifiedPortCodes` to source-quality logic. A code is marked `verified_registry_code` ONLY after a read of `lit_ports` confirms exact code and `verified_source='UN/LOCODE'`. Outages fail closed to unverified. Missing or merely well-formed codes are not considered verified.
- Applied this verification to both historical company port aggregates and dated-BOL destination evidence; raw source labels are retained, not overwritten.
- Strengthened CI to typecheck `harvey-copilot/index.ts`. This uncovered three source TypeScript errors (a `count` type narrowed to never and optional forwarder plan); fixed with an explicit null result count and guarded plan.
- Scope limitation: only the two reference entries can currently be marked verified; a complete independently sourced port code registry and mapping review remain required before comprehensive port coverage claims.

## Latest acceptance changes (PR-only, not deployed)
- Subscription resolver additionally checks verified organization-scoped active subscriptions when the invited user has no valid personal subscription. It never accepts subscriptions for another org; a trial with no parseable future end date is denied.
- Added tests for invalid/missing trial expiry, expired billing, unrelated orgs and invited-member fallback.
- Port identity now checks **both** the `lit_ports` registry's `UN/LOCODE` source and the exact provider-specific `lit_port_aliases` mapping. The source name and code must agree; a generic country string paired with a known code cannot become a verified port.
- These checks do not fill absent port codes, mode labels or TEU. Coverage is intentionally limited to validated source mappings.
- Security migration remains intentionally incomplete because direct browser readers depend on authenticated table SELECT privileges. Do not change these policies until all readers are migrated and plan-specific signed-in regressions pass.
