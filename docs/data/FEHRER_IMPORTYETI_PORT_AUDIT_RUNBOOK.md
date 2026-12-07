# Fehrer port recovery — targeted ImportYeti detail audit

Issue: #221. PR: #222. **Not activated / not deployed.**

## Discovery
- The saved Fehrer 50-BOL snapshot contains no port-of-unlading field or arrival port code.
- LIT already has the ImportYeti BOL detail API in `company-history-ingest`; its integration documents `GET /v1.0/bol/{id}` (approximately 0.1 data credit per detail).
- Current deep-history logic treats existing snapshot BOLs as already known and marks them `ingest_source=history` **without fetching detail**, so missing port fields never get repaired via that path. The old code also assigns arrival dates to `bol_date`; that date-provenance issue must be fixed separately before relying on historic BOL dates.
- Exact BOL/master searches against all four other source tables found zero matches. No specific arrival port has been validated.

## Safe staged diagnostic
A new `fehrer-iy-port-audit` function is prepared in PR #222:
- JWT required, **platform admin only** (regular org admin insufficient).
- Locked by server-only `IY_PORT_BOL_AUDIT_ENABLED=true`, **default false**.
- Restricted to `fehrer-automotive-north-america` and existing exact BOL numbers, at most 3 per request.
- Per-user diagnostic cap: 3 requests per 24 hours using the existing `check_rate_limit` RPC.
- Reuses 7-day `boldetail:{id}` cache before provider calls; provider usage is metered under `DEEP_HISTORY`.
- Provider host must match `https://data.importyeti.com/v1.0`. No arbitrary URLs.
- Returns *source-reported port candidates* with the exact BOL ID, not a verified BOL backfill.
- Does not update `lit_unified_shipments`, `lit_ports`, `lit_port_aliases`, CRM or end-user data.

## Validation required before any production backfill
1. Review CI typecheck/tests and confirm provider key is configured in the deployed environment. Deploy the disabled audit only after code approval.
2. Temporarily enable the server-only switch for one platform-admin test; query 1–3 Fehrer BOL IDs from the screenshot.
3. Compare the source's `bol_number` / `display_bol_number`, `entry_port` / `port_of_unlading`, port code (if present), carrier and arrival date against the exact source BOL. Never accept a master BOL in place of a specific house.
4. Independently validate exact port identity against an authoritative registry, and add a provider-specific alias/code mapping after review.
5. Only then create a transactional, source-provenance-preserving BOL port backfill with row-level audit and rollback. Do not mark `ingest_source=history` solely because an ID appeared in a paginated list.
6. Test the updated Company Profile in a restricted environment. Confirm historical Charleston lanes remain separate from dated, independently sourced arrival ports.

**No upstream ImportYeti API credits have been used by this PR work.**
