import unittest
from census import parse


class CensusTest(unittest.TestCase):
    def test_market(self):
        row = b'8542315830GA202512' + b''.join(
            b'%15d' % n for n in (70425090, 0, 69744164, 14873, 1, 1066))
        data = parse(row.ljust(280))
        self.assertEqual(data['scope'], 'market')
        self.assertEqual(data['air_kg'], 14873)
        self.assertAlmostEqual(data['air_value_share'], .99033, places=5)
        with self.assertRaises(ValueError):
            parse(row)
        with self.assertRaises(ValueError):
            parse(row.replace(b'70425090', b'00000001').ljust(280))


class DeclarationTest(unittest.TestCase):
    def test_filters(self):
        from dian import extract
        row = dict(mode=4, destination='USA', hs=603190000)
        for field in [dict(mode=1), dict(destination='CAN')]:
            self.assertIsNone(extract({**row, **field}, 2, 'test'))
        result = extract(row, 2, 'test')
        self.assertEqual(result['hs6'], '060319')
        self.assertTrue(result['review_required'])
        self.assertEqual(result['scope'], 'export_declaration_line')


if __name__ == '__main__':
    unittest.main()
