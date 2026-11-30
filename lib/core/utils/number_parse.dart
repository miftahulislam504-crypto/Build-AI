/// Turns Bengali digits into ASCII digits, so "১২৫০" reads as "1250".
String normalizeDigits(String input) {
  const bengali = '০১২৩৪৫৬৭৮৯';
  final buffer = StringBuffer();
  for (final rune in input.runes) {
    final char = String.fromCharCode(rune);
    final index = bengali.indexOf(char);
    buffer.write(index == -1 ? char : index.toString());
  }
  return buffer.toString();
}

String _clean(String input) {
  var s = normalizeDigits(input.trim());
  s = s.replaceAll('৳', '').replaceAll(',', '').replaceAll(RegExp(r'\s+'), '');
  s = s.replaceAll(RegExp(r'(?:tk|bdt|taka|টাকা)\.?', caseSensitive: false), '');
  return s;
}

/// Parses a price such as "1,250", "৳ 1250.50" or "১২৫০ টাকা". Returns null when it is not a
/// number or is negative.
double? parseMoney(String? input) {
  if (input == null || input.trim().isEmpty) return null;
  final value = double.tryParse(_clean(input));
  if (value == null || value.isNaN || value.isInfinite || value < 0) return null;
  return value;
}

/// Parses a whole number such as "12" or "12.0". Returns null for fractions, negatives or text.
int? parseWholeNumber(String? input) {
  final value = parseMoney(input);
  if (value == null || value != value.roundToDouble()) return null;
  return value.toInt();
}

/// "1250" for whole amounts, "1250.50" otherwise.
String formatMoney(double value) {
  return value == value.roundToDouble() ? value.toInt().toString() : value.toStringAsFixed(2);
}

/// "\u09F3 1450" style amount used on the order, customer and invoice screens.
String formatTaka(double value) => '\u09F3${formatMoney(value)}';
