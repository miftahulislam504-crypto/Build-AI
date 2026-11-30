import 'package:build_ai/core/utils/csv.dart';
import 'package:build_ai/features/inventory/domain/csv_import.dart';
import 'package:flutter_test/flutter_test.dart';

CsvTable _table(List<String> headers, List<List<String>> rows) {
  return CsvTable(headers: headers, rows: rows);
}

void main() {
  group('autoMapColumns', () {
    test('maps common English headers', () {
      final mapping = autoMapColumns(<String>['Name', 'Selling Price', 'Stock', 'Category', 'SKU']);
      expect(mapping[ImportField.name], 0);
      expect(mapping[ImportField.price], 1);
      expect(mapping[ImportField.stock], 2);
      expect(mapping[ImportField.category], 3);
      expect(mapping[ImportField.externalId], 4);
    });

    test('maps Bengali headers', () {
      final mapping = autoMapColumns(<String>['নাম', 'দাম', 'স্টক']);
      expect(mapping[ImportField.name], 0);
      expect(mapping[ImportField.price], 1);
      expect(mapping[ImportField.stock], 2);
    });

    test('uses each column once and leaves unknown columns unmapped', () {
      final mapping = autoMapColumns(<String>['Name', 'Colour of the moon']);
      expect(mapping.length, 1);
      expect(mapping[ImportField.name], 0);
    });
  });

  group('buildImportPreview', () {
    final mapping = <ImportField, int>{
      ImportField.name: 0,
      ImportField.price: 1,
      ImportField.stock: 2,
    };

    test('separates good rows from bad ones with line numbers', () {
      final preview = buildImportPreview(
        _table(<String>['name', 'price', 'stock'], <List<String>>[
          <String>['Shirt', '\u09F3 500', '5'],
          <String>['', '10', '1'],
          <String>['Hat', 'abc', '2'],
          <String>['Cap', '200', ''],
        ]),
        mapping,
      );
      expect(preview.rows.length, 2);
      expect(preview.rows.first.line, 2);
      expect(preview.rows.first.values, <String, dynamic>{'name': 'Shirt', 'price': 500.0, 'stock': 5});
      expect(preview.errors.map((e) => e.line).toList(), <int>[3, 4]);
      // A blank stock cell means "not tracked", not "leave unchanged".
      expect(preview.rows.last.values.containsKey('stock'), isTrue);
      expect(preview.rows.last.values['stock'], isNull);
    });

    test('a blank price becomes 0 when the price column is mapped', () {
      final preview = buildImportPreview(
        _table(<String>['name', 'price', 'stock'], <List<String>>[
          <String>['Shirt', '', '1'],
        ]),
        mapping,
      );
      expect(preview.rows.single.values['price'], 0);
    });

    test('unmapped columns are not sent at all', () {
      final preview = buildImportPreview(
        _table(<String>['name', 'other'], <List<String>>[
          <String>['Shirt', 'x'],
        ]),
        <ImportField, int>{ImportField.name: 0},
      );
      expect(preview.rows.single.values, <String, dynamic>{'name': 'Shirt'});
    });

    test('rejects duplicate item codes inside one file', () {
      final preview = buildImportPreview(
        _table(<String>['code', 'name'], <List<String>>[
          <String>['A1', 'Shirt'],
          <String>['A1', 'Shirt again'],
        ]),
        <ImportField, int>{ImportField.externalId: 0, ImportField.name: 1},
      );
      expect(preview.rows.length, 1);
      expect(preview.errors.single.line, 3);
      expect(preview.errors.single.message, contains('A1'));
    });

    test('validates type, cost price and active', () {
      final preview = buildImportPreview(
        _table(<String>['name', 'type', 'cost', 'active'], <List<String>>[
          <String>['A', 'service', '120', 'no'],
          <String>['B', 'gadget', '', ''],
          <String>['C', '', 'x', ''],
          <String>['D', '', '', 'maybe'],
        ]),
        <ImportField, int>{
          ImportField.name: 0,
          ImportField.type: 1,
          ImportField.costPrice: 2,
          ImportField.active: 3,
        },
      );
      expect(preview.rows.length, 1);
      expect(preview.rows.single.values['type'], 'service');
      expect(preview.rows.single.values['cost_price'], 120.0);
      expect(preview.rows.single.values['is_active'], isFalse);
      expect(preview.errors.map((e) => e.line).toList(), <int>[3, 4, 5]);
    });

    test('needs the name column', () {
      final preview = buildImportPreview(
        _table(<String>['price'], <List<String>>[
          <String>['5'],
        ]),
        <ImportField, int>{ImportField.price: 0},
      );
      expect(preview.rows, isEmpty);
      expect(preview.errors.single.message, contains('name'));
    });

    test('refuses files above the row limit', () {
      final rows = List<List<String>>.generate(maxImportRows + 1, (i) => <String>['Item $i']);
      final preview = buildImportPreview(
        _table(<String>['name'], rows),
        <ImportField, int>{ImportField.name: 0},
      );
      expect(preview.tooManyRows, isTrue);
    });
  });
}
