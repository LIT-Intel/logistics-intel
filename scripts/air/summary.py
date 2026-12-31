"""Count declaration forms separately from commodity lines. One complete monthly extract per run."""
import json
import sys
from collections import Counter
from decimal import Decimal

seen = set()
forms = set()
named = set()
by_chapter = Counter()
kg = Decimal(0)
for line in sys.stdin:
    r = json.loads(line, parse_float=Decimal)
    key = (r['source'], r['line'])
    if key in seen or r['scope'] != 'export_declaration_line' or not r['form']:
        raise ValueError(f'Duplicate or invalid line {key}')
    seen.add(key)
    forms.add(r['form'])
    if all(str(r[k] or '').strip() for k in ('exporter', 'recipient')):
        named.add(r['form'])
    kg += r['gross_kg']
    by_chapter[r['hs6'][:2]] += 1
print(json.dumps(dict(lines=len(seen), forms=len(forms), forms_with_nonempty_names=len(named),
                      gross_kg=str(kg), lines_per_chapter=by_chapter), sort_keys=True))
