# Harvey public research — guarded integration acceptance

Status: implemented on PR #219, **not enabled in production**.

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

## Atomic organization budget and TTL cache — prepared, not activated
- Proposed SQL is staged in `scripts/security/harvey_brave_org_budget_PROPOSED.sql` and `scripts/security/harvey_brave_cache_PROPOSED.sql`. Neither script has been applied to Supabase.
- Before a paid provider request, the Edge Function performs a 15-minute **org-scoped** cache lookup using a SHA-256 hash of the normalized question. Cache failure denies the request rather than silently bypassing cost protection.
- On cache miss, it checks the existing user limiter (5/hour), then an atomic organization daily reservation (25/day). A missing RPC denies the request. Provider failures still consume the reservation, preventing unbounded retry costs.
- After a successful search it attempts to save the sanitized public result to the org cache. Cache errors are logged without exposing source records or API credentials.
- The SQL functions are service-role only and require a separate reviewed deployment, ownership check and concurrent-reservation acceptance tests.
- Restricted signed-in tests must demonstrate cache hits make **zero** Brave requests and budget exhaustion returns 429 before any provider request.
- The full user experience remains unavailable while the feature flag and frontend switch are off.
