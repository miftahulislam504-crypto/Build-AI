/// Form validators. Pure functions so they are easy to test.
String? validateEmail(String? value) {
  final v = (value ?? '').trim();
  if (v.isEmpty) return 'Enter your email address.';
  final looksValid = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(v);
  return looksValid ? null : 'Enter a valid email address.';
}

String? validatePassword(String? value, {required bool isSignUp}) {
  final v = value ?? '';
  if (v.isEmpty) return 'Enter your password.';
  if (isSignUp && v.length < 8) return 'Use at least 8 characters.';
  return null;
}

/// A Bangladesh mobile number as +8801XXXXXXXXX, or null when it is not one. Same rule as the
/// server (normalize_bd_phone in the database and normalizeBdPhone in the AI code): spaces, dashes
/// and Bengali digits are fine, and the operator digit after 01 must be 3 to 9.
String? normalizeBdPhone(String? input) {
  if (input == null || input.trim().isEmpty) return null;
  const bengali = '\u09E6\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\u09EF';
  final buffer = StringBuffer();
  for (final rune in input.runes) {
    final char = String.fromCharCode(rune);
    final index = bengali.indexOf(char);
    buffer.write(index == -1 ? char : index.toString());
  }
  var digits = buffer.toString().replaceAll(RegExp(r'[\s().-]'), '');
  if (digits.startsWith('+')) digits = digits.substring(1);
  if (!RegExp(r'^[0-9]+$').hasMatch(digits)) return null;
  if (digits.startsWith('880')) digits = '0${digits.substring(3)}';
  if (!RegExp(r'^01[3-9][0-9]{8}$').hasMatch(digits)) return null;
  return '+88$digits';
}

/// For a phone field that may stay empty.
String? validateOptionalBdPhone(String? value) {
  final v = (value ?? '').trim();
  if (v.isEmpty) return null;
  return normalizeBdPhone(v) == null ? 'Enter a valid mobile number, like 01712345678.' : null;
}
