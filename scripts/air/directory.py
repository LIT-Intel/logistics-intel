"""Offline entity-resolution aids. Never infer transport mode from a registry."""
import argparse
import csv
import io
import json
import re
import sys
import unicodedata
import zipfile


def key(value):
    # Preserve legal suffixes, digits and country-specific letters. No fuzzy merges.
    value = unicodedata.normalize('NFKC', value).upper()
    return ' '.join(re.findall(r'[^\W_]+', value))


def taiwan(path):
    with open(path, newline='', encoding='utf-8-sig') as f:
        fields = next(csv.reader([next(f)]))
        for index, line in enumerate(f, 2):
            try:
                row = dict(zip(fields, next(csv.reader([line], strict=True)), strict=True))
            except (csv.Error, ValueError):
                print(f'Quarantined malformed TW line {index}', file=sys.stderr)
                continue
            if row['出口資格'] not in {'有', '無'}:
                raise ValueError('Unknown export eligibility')
            if row['出口資格'] == '有':
                yield dict(scope='registration', country='TW', registration=row['統一編號'],
                           name=row['廠商英文名稱'].strip(), local_name=row['廠商中文名稱'].strip())


def uk(path):
    with zipfile.ZipFile(path) as z:
        name, = [n for n in z.namelist() if n.lower().endswith('.txt')]
        with io.TextIOWrapper(z.open(name), encoding='latin1') as f:
            for line in f:
                cells = line.rstrip('\r\n').split('\t')
                if len(cells) != 59 or not re.fullmatch(r'\d{6}', cells[0]):
                    raise ValueError('Unexpected HMRC file layout')
                codes = sorted({v[:6] for v in cells[9:] if re.fullmatch(r'\d{8}', v)})
                yield dict(scope='export_directory', country='GB', month=cells[0],
                           name=cells[2].strip(), hs6=codes)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('country', choices=['GB','TW'])
    parser.add_argument('path')
    args = parser.parse_args()
    for item in (uk if args.country == 'GB' else taiwan)(args.path):
        if item['name']:
            print(json.dumps(dict(item, match_key=key(item['name']))))
