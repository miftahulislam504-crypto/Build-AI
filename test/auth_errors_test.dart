import 'package:build_ai/features/auth/application/auth_errors.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('authErrorMessage', () {
    test('maps Supabase error codes to readable messages', () {
      expect(authErrorMessage(code: 'invalid_credentials'), contains('incorrect'));
      expect(authErrorMessage(code: 'user_already_exists'), contains('already exists'));
      expect(authErrorMessage(code: 'email_exists'), contains('already exists'));
      expect(authErrorMessage(code: 'weak_password'), contains('8 characters'));
      expect(authErrorMessage(code: 'email_not_confirmed'), contains('Confirm your email'));
      expect(authErrorMessage(code: 'over_request_rate_limit'), contains('Too many'));
    });

    test('code wins over message text', () {
      expect(
        authErrorMessage(code: 'weak_password', message: 'Invalid login credentials'),
        contains('8 characters'),
      );
    });

    test('falls back to the message text when there is no code', () {
      expect(authErrorMessage(message: 'Invalid login credentials'), contains('incorrect'));
      expect(authErrorMessage(message: 'User already registered'), contains('already exists'));
      expect(authErrorMessage(message: 'ClientException: Failed host lookup'), contains('connection'));
    });

    test('wrong password and unknown email give the same answer', () {
      // Supabase reports both as invalid_credentials, so nothing about the account leaks.
      expect(
        authErrorMessage(code: 'invalid_credentials', message: 'Invalid login credentials'),
        authErrorMessage(message: 'Invalid login credentials'),
      );
    });

    test('unknown errors get a generic message and never leak raw text', () {
      final message = authErrorMessage(code: 'some_new_code', message: 'internal detail xyz');
      expect(message, isNotNull);
      expect(message, isNot(contains('xyz')));
      expect(message, isNot(contains('some_new_code')));
    });
  });
}
