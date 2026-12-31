# Air evidence pilot

Internal offline ingestion only. Python 3.11+ with openpyxl 3.1. Run from repo root with trusted government archives in private temporary storage. Never commit extracts.

```sh
set -e
umask 077
work=$(mktemp -d)
curl -fLsS 'https://www.dian.gov.co/dian/cifras/Basesestadisticasexportaciones/10_Exportaciones_2026_Octubre.zip' -o "$work/co.zip"
curl -fLsS 'https://www.census.gov/trade/downloads/2025/state_imp/hs6_m/ISTHSM2512.ZIP' -o "$work/us.zip"
python scripts/air/test_air.py
python scripts/air/dian.py "$work/co.zip" > "$work/lines.jsonl"
python scripts/air/summary.py < "$work/lines.jsonl"
python scripts/air/census.py "$work/us.zip" --state GA > "$work/market.jsonl"
```

## Pilot results and dependencies

- DIAN October 2026 preliminary file, USA and mode 4. 14,119 lines across 6,052 form IDs. Chapter 85 has 136 lines. Rows 3506 and 69032 are spot checks. Nonempty names can be redactions, intermediaries or individuals. Review and restrict to matched businesses before display. No inference of waybill count or freight payer.
- Census December 2025, GA, 5830, 854231. Air shipping weight 14,873 kg, air goods value USD 69,744,164. See https://www.census.gov/foreign-trade/reference/products/layouts/isths6.html . Monthly values only. Actual lines include trailing padding. Market share by value cannot estimate an individual firm's tonnage.
- No changes to Search, subscriptions, Supabase or deployment. Keep airCoverageGuard in place. Before product integration confirm redistribution terms, suppress private and masked names, reconcile revised files by month, resolve legal entities and test company estimates on held-out customer data. Delete temporary extracts after review.
