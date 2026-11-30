import 'package:build_ai/core/validation/validators.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('validateEmail', () {
    test('rejects empty and malformed input', () {
      expect(validateEmail(null), isNotNull);
      expect(validateEmail('   '), isNotNull);
      expect(validateEmail('no-at-sign'), isNotNull);
      expect(validateEmail('a@b'), isNotNull);
      expect(validateEmail('a b@c.com'), isNotNull);
    });

    test('accepts a normal address, ignoring surrounding spaces', () {
      expect(validateEmail('owner@shop.com'), isNull);
      expect(validateEmail('  owner@shop.com  '), isNull);
    });
  });

  group('validatePassword', () {
    test('requires a value', () {
      expect(validatePassword('', isSignUp: false), isNotNull);
      expect(validatePassword(null, isSignUp: true), isNotNull);
    });

    test('enforces 8 characters only when creating an account', () {
      expect(validatePassword('short', isSignUp: true), isNotNull);
      expect(validatePassword('12345678', isSignUp: true), isNull);
      expect(validatePassword('short', isSignUp: false), isNull);
    });
  });

  phoneTests();
}

void phoneTests() {
  group('normalizeBdPhone', () {
    test('turns the usual ways of writing a number into +8801XXXXXXXXX', () {
      expect(normalizeBdPhone('01712345678'), '+8801712345678');
      expect(normalizeBdPhone('+8801712345678'), '+8801712345678');
      expect(normalizeBdPhone('8801712345678'), '+8801712345678');
      expect(normalizeBdPhone('017 1234-5678'), '+8801712345678');
      expect(normalizeBdPhone(' (01712) 345678 '), '+8801712345678');
    });

    test('reads Bengali digits', () {
      expect(normalizeBdPhone('\u09E6\u09E7\u09ED\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE'), '+8801712345678');
    });

    test('refuses what is not a Bangladesh mobile number', () {
      expect(normalizeBdPhone(null), isNull);
      expect(normalizeBdPhone(''), isNull);
      expect(normalizeBdPhone('0171234567'), isNull, reason: 'too short');
      expect(normalizeBdPhone('017123456789'), isNull, reason: 'too long');
      expect(normalizeBdPhone('01212345678'), isNull, reason: 'the operator digit after 01 must be 3 to 9');
      expect(normalizeBdPhone('0171234567a'), isNull);
      expect(normalizeBdPhone('+14155552671'), isNull);
    });
  });

  group('validateOptionalBdPhone', () {
    test('empty is fine, a wrong number is not', () {
      expect(validateOptionalBdPhone(null), isNull);
      expect(validateOptionalBdPhone('  '), isNull);
      expect(validateOptionalBdPhone('01712345678'), isNull);
      expect(validateOptionalBdPhone('12345'), isNotNull);
    });
  });
}
