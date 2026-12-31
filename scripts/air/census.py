"""Stream a Census state HS6 monthly ZIP to market-level JSONL. No company attribution."""
import argparse
import json
import re
import zipfile
from datetime import datetime


def parse(line):
    row = line.rstrip(b'\r\n').decode('ascii')
    if len(row) != 280 and len(row) != 258:
        raise ValueError(f'Unexpected Census layout: {len(row)}')
    hs, country, state, month = row[:6], row[6:10], row[10:12], row[12:18]
    if not re.fullmatch(r'\d{10}[A-Z]{2}\d{6}', row[:18]):
        raise ValueError('Invalid Census dimensions')
    datetime.strptime(month, '%Y%m')
    total, _, air, kg, ocean, ocean_kg = [int(row[i:i+15]) for i in range(18,108,15)]
    if min(total, air, kg, ocean, ocean_kg) < 0 or air + ocean > total:
        raise ValueError('Inconsistent monthly values')
    return dict(source='Census ISTHSM', scope='market', month=month, hs6=hs,
                country_code=country, state=state, air_kg=kg, air_goods_usd=air,
                vessel_kg=ocean_kg, total_goods_usd=total,
                air_value_share=air/total if total else None)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('archive')
    p.add_argument('--state')
    args = p.parse_args()
    with zipfile.ZipFile(args.archive) as z:
        name, = [s for s in z.namelist() if s.lower().endswith('.txt')]
        with z.open(name) as f:
            for line in f:
                if args.state and line[10:12] != args.state.encode():
                    continue
                record = parse(line)
                if record['total_goods_usd'] or record['air_kg'] or record['vessel_kg']:
                    print(json.dumps(record))
