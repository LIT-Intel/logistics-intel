# Harvey public research — guarded integration acceptance

Status: Phase 1 database guardrails applied in LIT Supabase on 2026-12-07; **public research not enabled for users**.

## Required controls (all must pass)
1. Signed-in user with active organization.
2. `lit_feature_flags.harvey_brave_research_v1`: `global_kill=false`, `rollout=100`.
3. `HARVEY_BRAVE_ALLOWED_ORGS`: server-side comma-separated eligible org UUIDs; empty or absent means no authorized Brave requests.
4. `LIT_SEARCH_API`: configured server-side only; never put provider keys in Vite frontend settings.
5. `check_rate_limit` RPC succeeds; reserve at most 5 public searches per user per period before calling the provider.
6. Frontend build-time `VITE_HARVEY_BRAVE_RESEARCH=true` to render the request button. The button only requests on explicit user interaction.

## Operational limitations
- Existing `check_rate_limit` RPC is best effort and does not provide an atomic organization-wide spending cap or caching. Keep rollout restricted until those mechanisms are ready.
- Public research is explicitly labeled **unverified public web**; it is not BOL evidence or an assertion of current freight volume, carriers, or customers.
- A denied workspace returns `public_research_not_enabled` (403) without an API call. Frontend reads the non-2xx Functions response body and explains the restriction instead of showing a generic server failure.
- User quota failures return `public_research_rate_limited` (429); upstream Brave 429 returns `research_provider_rate_limited` (429). Upstream 401/403 never reveal secret key values.
- A failure before the provider request does not consume a Brave search. A quota reservation may still count a provider timeout or unusable response.

## Signed-in acceptance matrix
- Missing member: 403, no provider request.
- Flag absent or killed: 403, no provider request.
- Org not listed: 403, no provider request.
- Missing API key: 503, no provider request.
- Exhausted per-user limit: 429, no provider request.
- Provider 429: 429 with no raw upstream body or credentials.
- Provider invalid JSON: 502, no fabricated source list.
- Valid source response: up to six sanitized HTTPS sources, with public-web disclaimer.
- Existing Pulse Map/List/CRM functionality stays unchanged.
- All operations are read-only; no email, CRM writes or shipment ingestion.

## Remaining release blockers
Atomic per-org quota and commercial billing controls, TTL cache, validated API credentials in restricted test environment, and signed-in 401/403/429/provider E2E tests. Do not enable public research globally to substitute for this verification.

## Atomic organization budget and TTL cache — database deployed; feature disabled
- Proposed SQL is staged in `scripts/security/harvey_brave_org_budget_PROPOSED.sql` and `scripts/security/harvey_brave_cache_PROPOSED.sql`. Both scripts were applied through tracked Supabase migrations on December 7, 2026 and are mirrored at `supabase/migrations/20261207162742_lit_harvey_brave_org_budget_guarded_20261207.sql` and `supabase/migrations/20261207162748_lit_harvey_brave_cache_guarded_20261207.sql`.
- Before a paid provider request, the Edge Function performs a 15-minute **org-scoped** cache lookup using a SHA-256 hash of the normalized question. Cache failure denies the request rather than silently bypassing cost protection.
- On cache miss, it checks the existing user limiter (5/hour), then an atomic organization daily reservation (25/day). A missing RPC denies the request. Provider failures still consume the reservation, preventing unbounded retry costs.
- After a successful search it attempts to save the sanitized public result to the org cache. Cache errors are logged without exposing source records or API credentials.
- The SQL functions are service-role only and require a separate reviewed deployment, ownership check and concurrent-reservation acceptance tests.
- Restricted signed-in tests must demonstrate cache hits make **zero** Brave requests and budget exhaustion returns 429 before any provider request.
- The full user experience remains unavailable while the feature flag and frontend switch are off.

## Phase 1 verified deployment audit (2026-12-07)
- Supabase applied tracked migrations `20261207162742` and `20261207162748`; tables `lit_harvey_brave_org_daily_budget` and `lit_harvey_brave_cache` are live.
- Privilege audit: `anon` and `authenticated` have no SELECT/INSERT/UPDATE on either table and no EXECUTE on any of the 3 new RPCs. `service_role` retains required privileges.
- Transaction-rolled-back tests passed: 3 permitted org reservations, #4 denied; unrelated user denied; cache read-after-write; cross-org read denied; malformed hash rejected; expired cached entry rejected; invalid daily caps rejected. Both tables have zero persisted test rows.
- `harvey-public-research` Supabase Edge Function deployed as version 2 with `verify_jwt=true`, containing org allowlist, cache, per-user and org quota, sanitized Brave source output.
- Production `harvey_brave_research_v1` rollout remains disabled. Frontend build-time research control has not been activated.
- **Not yet validated:** concurrent budget reservations under separate simultaneous connections; a signed-in authorized end-to-end Brave request; provider credential status; live rate-limit and cache-hit HTTP responses. An unauthenticated smoke call from the available container failed due to DNS resolution, so it is not a valid application test.

## Concurrent budget stress verification (2026-12-07)
- Used six simultaneous **independent** Supabase SQL sessions against one eligible active test organization's daily budget with `p_daily_cap=1`.
- Exactly **one** reservation returned true; the remaining **five** returned false. The stored counter was **1**, not 6.
- The one test budget row was deleted immediately after verification; no paid Brave request was sent. The research flag remained off throughout.
- CI additionally checks the deployed `harvey-public-research` function rejects unauthenticated POSTs with HTTP 401; the CI result must pass before this is counted as independently verified.
- A successful actual Brave response with a valid, scoped user JWT has NOT been tested. That requires a strictly allowlisted test organization, server-only credentials, and a controlled rollout.

## Protected live signed-in acceptance runner (added 2026-12-07)
- A manual GitHub Actions workflow exists at `.github/workflows/harvey-brave-live-smoke.yml`, with a fixed target of LIT Supabase only, `environment: harvey-research-smoke`, and a same-repository label trigger `run-live-brave-smoke`. Require an environment reviewer before granting CI access.
- Configure the protected environment secrets `LIT_BRAVE_TEST_EMAIL`, `LIT_BRAVE_TEST_PASSWORD`, and `LIT_SUPABASE_PUBLISHABLE_KEY` using GitHub Settings. Do not paste credentials into GitHub issue comments, chat, logs, or the source repository. Use a dedicated confirmed test user and an active test org, NOT a customer's account.
- Configure the server-only Edge Function environment `HARVEY_BRAVE_ALLOWED_ORGS` with **only** the eligible test org, and verify `LIT_SEARCH_API` is set server-side. The front-end UI flag may remain disabled during the raw API acceptance test.
- To exercise the test, an operator must first enable `harvey_brave_research_v1` for the guarded allowlist. Before enabling, verify the tested Edge Function is v2 or newer and the allowlist is populated; if it is blank, **do not enable** the flag.
- Label PR #219 `run-live-brave-smoke` and approve the protected environment. The test signs in normally, issues one uncached real Brave request with a fixed broad freight query, verifies HTTPS source citations, repeats the same request and asserts a cache hit and identical sources. A cached first request fails the test rather than masquerading as a fresh provider success; rerun after TTL if necessary.
- After the test, disable the feature flag again and verify no other workspace was allowlisted. Review provider billable usage, per-user limiter and org budget. The workflow must never modify flags or credentials itself.
- **Not executed in this conversation:** no test-account credentials or signed-in user JWT are accessible to the assistant's connected tools, so the manually triggered signed-in provider request remains an explicit release gate.

## Explicit production kill-switch (2026-12-07)
- Added `lit_feature_flags` row `harvey_brave_research_v1` in LIT with `global_kill=true`, `rollout=0` and release status `locked_pending_authenticated_smoke`. This creates an auditable default-deny state; the feature remains unavailable.
- The insert is recorded in `scripts/security/harvey_brave_feature_lock_applied_20261207.sql`. No automatic or broad rollout is permitted; the server-side allowlist and approved live acceptance runner must be configured before temporarily changing it for a controlled test.
