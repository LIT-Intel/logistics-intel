# Harvey dedicated search — staged release checklist (2026-12-22)

**Status: feature-branch implementation, NOT released to production.** PR #227. A Vercel preview is not evidence of an updated Supabase backend. Do not merge or activate shipment or Brave flags until signed-in staging tests, data access review and CI pass.

## Implemented
- /app/harvey with authenticated app shell, plan gate, navigation, conversational prompt, source-qualified structured results and visible coverage. Existing Explorer map remains unchanged.
- One in-memory response drives list/cards/map/CSV (no persistent server result-set ID or pagination yet). Map renders only source coordinates. Company-profile navigation uses existing unlock gate; CRM save requires explicit confirmation and supported source key/name. No automatic outreach or CRM writes.
- Exact source-reported state/vertical and historical provider directory matching; supported state/limit refinements. Historical verified port-market scope is restricted to exact reviewed origin-country labels and USLAX/USLGB. Raw lane cap 500, fail closed on truncation or missing registry. Dated BOL scope is named-company snapshot-only within 366 days, excludes history rows with invalid event-date provenance.
- Brave is explicit, source-linked, and separate from shipment truth. Existing server flag remains OFF. Current membership/billing/plan checks; verified atomic service-role-only rate counter scopes user and org. Conservative provisional hourly ceilings LIT 60/user and 300/org, web 10/user and 60/org. These are safety ceilings, not charged subscriber credits.
- CI workflow includes new parser, quota and source tests.

## Verification (read only against live database; no production writes)
- 67 verified Germany-to-USLAX source lane records from 54 distinct company keys (historical, undated source scope).
- 23 active Georgia electronics directory records using exact recorded vertical/state.
- Registry audit: only USLAX/USLGB ImportYeti aliases corroborated; other arrival names must remain source-reported/unverified.
- 46 local Deno-style tests executed under Node's TS stripping compatibility harness passed; full Deno typecheck and Vitest pending CI. 2 Node offline scorer tests passed.
- 1,000 scenario fixture integrity: unique IDs/questions; all category counts and approval/air guards match expected. The strict deterministic adapters accept 0 of the 1,000 full multi-constraint scenario prompts as written; this is NOT a model evaluation pass. Full LLM orchestration, scoring of actual responses and coverage expansion remain release blockers.
- Previous frontend preview detected a syntax error in company identity regex; corrected on branch, rebuild required.

## Mandatory release gates
1. Establish isolated staging Supabase project/branch with approved subset of non-private real licensed freight records, separate test orgs and plan tiers. Do not copy all production subscriber data. No staging branch existed when checked.
2. Deploy candidate functions only to staging; switch Vercel preview env to staging, validate production flags remain unchanged. Use authorized Brave test key/budget. Verify valid response, empty response, rate denial, provider errors, flag disabled, plan expired, wrong org, and no source-key leaks.
3. Verify authenticated desktop/mobile search, map/list/cards/CSV row consistency, exact source volumes, CRM saves, metering and profile navigation, negative permission tests, existing Explorer/Pulse regression.
4. Resolve #175/#178/#182/#183 source coverage and date/TEU/provider attribution. Audit broad authenticated direct SELECT access and migrate dependent Company Profile/Pulse readers before restricting policies; do not alter production RLS until verified. Add persistent server-owned result sessions, robust full-scope pagination/aggregation and broader verified tool orchestration where source permits.
5. Run actual 1,000 prompt evaluation against staging with controlled provider budgets, score filters, numeric and source correctness, side effects and cross-tenant negatives. No claiming verified air data, current incumbents, or complete 12-month TEU rankings without validated source.
6. Confirm CI, relevant marketing/app preview checks, signed-in regression and explicit release readiness. Then review rollout plan, gated canary, observability and rollback; no main merge or production flag changes yet.
