"""Calculate HS6/state/origin market trends only over contiguous observations."""
from collections import defaultdict
from datetime import datetime
import json
import sys


def series(records):
    groups = defaultdict(dict)
    for row in records:
        if row['scope'] != 'market' or row['source'] != 'Census ISTHSM':
            raise ValueError('Use Census monthly markets only')
        where = (row['state'], row['country_code'], row['hs6'])
        date = datetime.strptime(row['month'], '%Y%m')
        month = date.year * 12 + date.month
        if month in groups[where]:
            raise ValueError('Duplicate market month')
        groups[where][month] = row
    for (state, origin, hs), data in groups.items():
        end = max(data)
        if not all(end-i in data for i in range(12)):
            continue
        months = [data[end-i] for i in reversed(range(12))]
        weights = [r['air_kg'] for r in months]
        total = sum(r['total_goods_usd'] for r in months)
        air = sum(r['air_goods_usd'] for r in months)
        prior = sum(weights[-6:-3])
        yield dict(scope='market_trend', state=state, country_code=origin, hs6=hs,
                   start=months[0]['month'], end=months[-1]['month'],
                   annual_air_kg=sum(weights), active_months=sum(x>0 for x in weights),
                   air_value_share=air/total if total else None,
                   quarter_kg_change=sum(weights[-3:])/prior-1 if prior else None)


if __name__ == '__main__':
    for item in series(map(json.loads, sys.stdin)):
        print(json.dumps(item))
