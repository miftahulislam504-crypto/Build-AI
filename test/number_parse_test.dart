import 'package:build_ai/core/utils/number_parse.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('parseMoney', () {
    test('reads plain and formatted amounts', () {
      expect(parseMoney('1,250'), 1250);
      expect(parseMoney('\u09F3 1250.50'), 1250.5);
      expect(parseMoney('12 Tk'), 12);
      expect(parseMoney('BDT 99'), 99);
      expect(parseMoney('0'), 0);
    });

    test('reads Bengali digits and the word taka', () {
      expect(parseMoney('১২৫০'), 1250);
      expect(parseMoney('১২৫০ টাকা'), 1250);
    });

    test('returns null for blank, text and negative values', () {
      expect(parseMoney(null), isNull);
      expect(parseMoney(''), isNull);
      expect(parseMoney('abc'), isNull);
      expect(parseMoney('-5'), isNull);
    });
  });

  group('parseWholeNumber', () {
    test('accepts whole numbers only', () {
      expect(parseWholeNumber('12'), 12);
      expect(parseWholeNumber('12.0'), 12);
      expect(parseWholeNumber('১২'), 12);
      expect(parseWholeNumber('12.5'), isNull);
      expect(parseWholeNumber('x'), isNull);
      expect(parseWholeNumber('-1'), isNull);
    });
  });

  test('formatMoney drops needless decimals', () {
    expect(formatMoney(1250), '1250');
    expect(formatMoney(1250.5), '1250.50');
  });

  test('normalizeDigits only touches Bengali digits', () {
    expect(normalizeDigits('১২৩ abc 456'), '123 abc 456');
  });
}
