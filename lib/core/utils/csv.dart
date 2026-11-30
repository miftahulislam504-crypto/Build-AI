/// A small CSV reader and writer (RFC 4180 style). Pure Dart so it works on Android and Web.
class CsvTable {
  const CsvTable({required this.headers, required this.rows});

  final List<String> headers;

  /// Data rows. Every row has exactly [headers].length cells.
  final List<List<String>> rows;
}

/// Picks the delimiter (comma, semicolon or tab) that appears most in the first line.
String detectDelimiter(String text) {
  final newline = text.indexOf('\n');
  final firstLine = newline == -1 ? text : text.substring(0, newline);
  var best = ',';
  var bestCount = 0;
  for (final candidate in const <String>[',', ';', '\t']) {
    final count = candidate.allMatches(firstLine).length;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

CsvTable parseCsv(String input) {
  var text = input;
  if (text.startsWith('\uFEFF')) text = text.substring(1); // byte order mark from Excel

  final delimiter = detectDelimiter(text);
  final records = <List<String>>[];
  var row = <String>[];
  final field = StringBuffer();
  var inQuotes = false;
  var i = 0;

  void endRow() {
    row.add(field.toString());
    field.clear();
    records.add(row);
    row = <String>[];
  }

  while (i < text.length) {
    final c = text[i];
    if (inQuotes) {
      if (c == '"') {
        if (i + 1 < text.length && text[i + 1] == '"') {
          field.write('"');
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field.write(c);
      i++;
      continue;
    }
    if (c == '"') {
      inQuotes = true;
      i++;
    } else if (c == delimiter) {
      row.add(field.toString());
      field.clear();
      i++;
    } else if (c == '\r') {
      // CRLF counts as one line break; a lone CR is also a line break.
      if (i + 1 < text.length && text[i + 1] == '\n') i++;
      endRow();
      i++;
    } else if (c == '\n') {
      endRow();
      i++;
    } else {
      field.write(c);
      i++;
    }
  }
  if (field.isNotEmpty || row.isNotEmpty) endRow();

  // Drop rows that are completely empty.
  final nonEmpty = records.where((r) => r.any((cell) => cell.trim().isNotEmpty)).toList();
  if (nonEmpty.isEmpty) return const CsvTable(headers: <String>[], rows: <List<String>>[]);

  final headers = nonEmpty.first.map((h) => h.trim()).toList();
  final width = headers.length;
  final rows = <List<String>>[
    for (final r in nonEmpty.skip(1))
      <String>[
        for (var c = 0; c < width; c++) c < r.length ? r[c] : '',
      ],
  ];
  return CsvTable(headers: headers, rows: rows);
}

String _escape(String value) {
  final needsQuotes = value.contains(',') ||
      value.contains('"') ||
      value.contains('\n') ||
      value.contains('\r');
  if (!needsQuotes) return value;
  return '"${value.replaceAll('"', '""')}"';
}

/// Writes rows as CSV with comma separators and LF line breaks.
String encodeCsv(List<List<String>> rows) {
  return rows.map((row) => row.map(_escape).join(',')).join('\n');
}
