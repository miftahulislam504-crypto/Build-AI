import 'package:build_ai/core/utils/csv.dart';
import 'package:build_ai/core/utils/number_parse.dart';

/// Columns the importer understands.
enum ImportField {
  externalId('external_id', 'Item code', false),
  name('name', 'Name', true),
  type('type', 'Type (product or service)', false),
  category('category', 'Category', false),
  description('description', 'Description', false),
  price('price', 'Price', false),
  costPrice('cost_price', 'Cost price', false),
  stock('stock', 'Stock', false),
  active('is_active', 'Active (yes or no)', false);

  const ImportField(this.jsonKey, this.label, this.isRequired);

  final String jsonKey;
  final String label;
  final bool isRequired;
}

const Map<ImportField, List<String>> _synonyms = <ImportField, List<String>>{
  ImportField.externalId: <String>['externalid', 'id', 'sku', 'code', 'itemcode', 'productcode', 'কোড'],
  ImportField.name: <String>['name', 'title', 'product', 'productname', 'item', 'itemname', 'নাম', 'পণ্য', 'পণ্যেরনাম'],
  ImportField.type: <String>['type', 'kind', 'ধরন'],
  ImportField.category: <String>['category', 'categories', 'group', 'ক্যাটাগরি', 'বিভাগ'],
  ImportField.description: <String>['description', 'details', 'desc', 'বিবরণ'],
  ImportField.price: <String>['price', 'sellingprice', 'saleprice', 'mrp', 'rate', 'দাম', 'মূল্য', 'বিক্রয়মূল্য'],
  ImportField.costPrice: <String>['costprice', 'cost', 'buyingprice', 'purchaseprice', 'ক্রয়মূল্য'],
  ImportField.stock: <String>['stock', 'quantity', 'qty', 'inventory', 'available', 'স্টক', 'পরিমাণ'],
  ImportField.active: <String>['active', 'isactive', 'enabled', 'visible', 'status', 'সক্রিয়'],
};

String _normalizeHeader(String header) {
  return header.toLowerCase().replaceAll(RegExp(r'[\s_\-./()]+'), '');
}

/// Guesses which column holds which field, from the header names. Each column is used once.
Map<ImportField, int> autoMapColumns(List<String> headers) {
  final normalized = headers.map(_normalizeHeader).toList();
  final used = <int>{};
  final mapping = <ImportField, int>{};
  for (final field in ImportField.values) {
    final names = _synonyms[field] ?? const <String>[];
    for (var i = 0; i < normalized.length; i++) {
      if (used.contains(i)) continue;
      if (names.contains(normalized[i])) {
        mapping[field] = i;
        used.add(i);
        break;
      }
    }
  }
  return mapping;
}

class ImportRow {
  const ImportRow({required this.line, required this.values});

  /// Line in the file (the header is line 1).
  final int line;

  /// Keys are database field names. Only mapped columns are present.
  final Map<String, dynamic> values;
}

class ImportRowError {
  const ImportRowError({required this.line, required this.message});

  final int line;
  final String message;
}

class ImportPreview {
  const ImportPreview({required this.rows, required this.errors, this.tooManyRows = false});

  final List<ImportRow> rows;
  final List<ImportRowError> errors;
  final bool tooManyRows;
}

const int maxImportRows = 2000;

bool? _parseBool(String raw) {
  switch (raw.trim().toLowerCase()) {
    case 'yes':
    case 'y':
    case 'true':
    case '1':
    case 'active':
    case 'হ্যাঁ':
    case 'হ্যা':
      return true;
    case 'no':
    case 'n':
    case 'false':
    case '0':
    case 'inactive':
    case 'না':
      return false;
  }
  return null;
}

ImportPreview buildImportPreview(CsvTable table, Map<ImportField, int> mapping) {
  final rows = <ImportRow>[];
  final errors = <ImportRowError>[];

  if (!mapping.containsKey(ImportField.name)) {
    return const ImportPreview(
      rows: <ImportRow>[],
      errors: <ImportRowError>[
        ImportRowError(line: 1, message: 'Choose which column holds the item name.'),
      ],
    );
  }
  if (table.rows.length > maxImportRows) {
    return const ImportPreview(rows: <ImportRow>[], errors: <ImportRowError>[], tooManyRows: true);
  }

  final seenCodes = <String>{};

  for (var r = 0; r < table.rows.length; r++) {
    final cells = table.rows[r];
    final line = r + 2;
    String cell(ImportField field) {
      final index = mapping[field];
      return index == null ? '' : cells[index].trim();
    }

    final values = <String, dynamic>{};
    String? problem;

    final name = cell(ImportField.name);
    if (name.isEmpty) {
      problem = 'Name is empty.';
    } else if (name.length > 200) {
      problem = 'Name is longer than 200 characters.';
    } else {
      values['name'] = name;
    }

    if (problem == null && mapping.containsKey(ImportField.externalId)) {
      final code = cell(ImportField.externalId);
      if (code.isNotEmpty) {
        if (!seenCodes.add(code)) {
          problem = 'Item code "$code" appears more than once in this file.';
        } else {
          values['external_id'] = code;
        }
      }
    }

    if (problem == null && mapping.containsKey(ImportField.type)) {
      final raw = cell(ImportField.type).toLowerCase();
      if (raw.isEmpty || raw == 'product' || raw == 'পণ্য') {
        values['type'] = 'product';
      } else if (raw == 'service' || raw == 'সার্ভিস' || raw == 'সেবা') {
        values['type'] = 'service';
      } else {
        problem = 'Type must be "product" or "service".';
      }
    }

    if (problem == null && mapping.containsKey(ImportField.category)) {
      final raw = cell(ImportField.category);
      values['category'] = raw.isEmpty ? null : raw;
    }
    if (problem == null && mapping.containsKey(ImportField.description)) {
      final raw = cell(ImportField.description);
      values['description'] = raw.isEmpty ? null : raw;
    }

    if (problem == null && mapping.containsKey(ImportField.price)) {
      final raw = cell(ImportField.price);
      if (raw.isEmpty) {
        values['price'] = 0;
      } else {
        final price = parseMoney(raw);
        if (price == null) {
          problem = 'Price "$raw" is not a valid amount.';
        } else {
          values['price'] = price;
        }
      }
    }

    if (problem == null && mapping.containsKey(ImportField.costPrice)) {
      final raw = cell(ImportField.costPrice);
      if (raw.isNotEmpty) {
        final cost = parseMoney(raw);
        if (cost == null) {
          problem = 'Cost price "$raw" is not a valid amount.';
        } else {
          values['cost_price'] = cost;
        }
      }
    }

    if (problem == null && mapping.containsKey(ImportField.stock)) {
      final raw = cell(ImportField.stock);
      if (raw.isEmpty) {
        values['stock'] = null; // not tracked
      } else {
        final stock = parseWholeNumber(raw);
        if (stock == null) {
          problem = 'Stock "$raw" must be a whole number, 0 or more.';
        } else {
          values['stock'] = stock;
        }
      }
    }

    if (problem == null && mapping.containsKey(ImportField.active)) {
      final raw = cell(ImportField.active);
      if (raw.isNotEmpty) {
        final flag = _parseBool(raw);
        if (flag == null) {
          problem = 'Active must be yes or no.';
        } else {
          values['is_active'] = flag;
        }
      }
    }

    if (problem != null) {
      errors.add(ImportRowError(line: line, message: problem));
    } else {
      rows.add(ImportRow(line: line, values: values));
    }
  }

  return ImportPreview(rows: rows, errors: errors);
}
