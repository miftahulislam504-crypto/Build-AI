import 'package:build_ai/core/utils/csv.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('parseCsv', () {
    test('reads headers and rows', () {
      final table = parseCsv('name,price\nShirt,500\nPants,700');
      expect(table.headers, <String>['name', 'price']);
      expect(table.rows, <List<String>>[
        <String>['Shirt', '500'],
        <String>['Pants', '700'],
      ]);
    });

    test('handles quotes, commas inside quotes and doubled quotes', () {
      final table = parseCsv('a,b\n"x, y","He said ""hi"""\n');
      expect(table.rows.single, <String>['x, y', 'He said "hi"']);
    });

    test('handles a byte order mark, CRLF line breaks and a semicolon delimiter', () {
      final table = parseCsv('\uFEFFname;price\r\nShirt;500\r\nHat;200\r\n');
      expect(table.headers, <String>['name', 'price']);
      expect(table.rows.length, 2);
      expect(table.rows.last, <String>['Hat', '200']);
    });

    test('keeps line breaks inside quoted fields', () {
      final table = parseCsv('a,b\n"line1\nline2",x');
      expect(table.rows.single, <String>['line1\nline2', 'x']);
    });

    test('pads short rows and skips empty lines', () {
      final table = parseCsv('a,b,c\n1,2\n\n3,4,5\n');
      expect(table.rows, <List<String>>[
        <String>['1', '2', ''],
        <String>['3', '4', '5'],
      ]);
    });

    test('reads Bengali text', () {
      final table = parseCsv('নাম,দাম\nপাঞ্জাবি,১২৫০');
      expect(table.headers, <String>['নাম', 'দাম']);
      expect(table.rows.single, <String>['পাঞ্জাবি', '১২৫০']);
    });

    test('empty input gives an empty table', () {
      expect(parseCsv('').headers, isEmpty);
      expect(parseCsv('\n\n').rows, isEmpty);
    });
  });

  group('encodeCsv', () {
    test('quotes only when needed', () {
      expect(
        encodeCsv(<List<String>>[
          <String>['a', 'b,c'],
          <String>['"q"', 'x'],
        ]),
        'a,"b,c"\n"""q""",x',
      );
    });

    test('round-trips through parseCsv', () {
      final rows = <List<String>>[
        <String>['name', 'note'],
        <String>['Shirt', 'soft, "cotton"'],
        <String>['Hat', 'two\nlines'],
      ];
      final table = parseCsv(encodeCsv(rows));
      expect(table.headers, rows.first);
      expect(table.rows, rows.skip(1).toList());
    });
  });
}
