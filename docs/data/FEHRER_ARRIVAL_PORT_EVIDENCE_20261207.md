# Fehrer exact BOL-to-U.S.-arrival-port audit — 2026-12-07

## Verification scope
Company `fehrer-automotive-north-america`, live LIT Supabase source tables.

| Dataset | Exact BOL or master BOL matches | Verified arrival-port result |
|---|---:|---|
| `lit_unified_shipments` archive | 50 company rows / 30 distinct master BOLs | 0 arrival port codes |
| `lit_na_import_shipments` | 0 | 0 |
| `lit_bol_tracking_events` | 0 | 0 |
| `lit_drayage_estimates` | 0 | 0 |
| `lit_us_export_bols` | 0 | 0 |
| `lit_company_port_lanes` | 56 company-level historical lane records, no BOL ID/date | Historical names only; no BOL assignment |

All 50 `raw_payload` objects contain `Bill_of_Lading`, `Master_Bill_of_Lading`, `shipping_route` and shipping/consignee fields. None contains an independently reported U.S. port-of-unlading field. Forty-six rows have `destination_port='United States of America'`; four have inland Gadsden. No `destination_port_code` is populated.

## Verified observations
- Some master BOLs are shared by several house/BOL entries, so matching only a master ID is insufficient to transfer an arrival port to any given house BOL.
- Historic company-level German routes include Bremerhaven → Charleston (3,795 rows) and Stade → Charleston (1,906 rows). Those historical aggregate counts do **not** establish where any November 2026 BOL landed.
- `lit_ports` verified `UN/LOCODE` registry currently includes only Los Angeles (USLAX) and Long Beach (USLGB), not Charleston or Savannah.

## Added deterministic reconciliation rule
`supabase/functions/_shared/fehrer_port_reconciliation.ts` provides a pure matcher for exact `bol_number`/`house_bol` against an independently sourced port-of-unlading row. It requires matching source port name and authoritative registry code, rejects master-only candidates, and fails closed for conflicting codes. It **does not** query the database, update records, or supply any inferred port.

## Next concrete work
1. Identify a licensable source providing `port_of_unlading` and authoritative port identity for these exact BOLs, preferably with source document/reference URL and arrival timestamp.
2. Enrich the independently verified port registry with a verified authority and provider-specific name aliases. The existing historical names alone cannot be promoted to verified codes.
3. Build a read-only candidate audit (BOL exact match, source, code, name, conflict state), review and approve rows; only then create a transactional migration/backfill with rollback.
4. Extend the Company Profile's source-provenance chips and regressions after evidence is available. Until then display *historically recorded* Charleston/Savannah and *dated BOL arrival port not verified*.

No user/company shipment data was modified.
