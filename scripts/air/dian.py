"""Internal research only. Extract US-bound air declaration lines from DIAN's 2026 ZIP."""
import io
import json
import sys
import zipfile
import openpyxl

FIELDS = dict(form='NUMERO_FORMULARIO', date='FECHA_DECLARACION_EXPORTACION',
              exporter='RAZON_SOCIAL_EXPORTADOR', recipient='RAZON_SOCIAL_DESTINATARIO',
              city='CIUDAD_DESTINATARIO', gross_kg='PESO_BRUTO_KGS', hs='SUBPARTIDA',
              mode='COD_MODO_TRANSPORTE', destination='COD_PAIS_DESTINO_ALF')


def extract(row, number, source):
    if str(row['mode']) != '4' or row['destination'] != 'USA':
        return None
    hs = str(row.pop('hs')).zfill(10)
    if not hs.isdigit() or len(hs) != 10:
        raise ValueError(f'Invalid commodity at {number}')
    return dict(row, hs6=hs[:6], source=source, line=number,
                scope='export_declaration_line', review_required=True)


if __name__ == '__main__':
    with zipfile.ZipFile(sys.argv[1]) as z:
        name, = [s for s in z.namelist() if s.endswith('.xlsx')]
        book = openpyxl.load_workbook(io.BytesIO(z.read(name)), read_only=True, data_only=True)
        rows = book.active.values
        header = next(rows)
        idx = {key: header.index(field) for key, field in FIELDS.items()}
        for n, values in enumerate(rows, 2):
            record = extract({k: values[i] for k, i in idx.items()}, n, name)
            if record:
                print(json.dumps(record, default=str))
        book.close()
