import 'package:build_ai/core/router/auth_redirect.dart';
import 'package:flutter_test/flutter_test.dart';

String? _go({
  bool authLoading = false,
  bool isSignedIn = true,
  bool shopLoading = false,
  bool shopFailed = false,
  bool hasShop = true,
  required String location,
}) {
  return resolveAppRedirect(
    authLoading: authLoading,
    isSignedIn: isSignedIn,
    shopLoading: shopLoading,
    shopFailed: shopFailed,
    hasShop: hasShop,
    location: location,
  );
}

void main() {
  group('resolveAppRedirect', () {
    test('auth loading goes to the splash screen', () {
      expect(_go(authLoading: true, isSignedIn: false, location: '/orders'), '/splash');
      expect(_go(authLoading: true, isSignedIn: false, location: '/splash'), isNull);
    });

    test('signed-out users can only be on /login', () {
      expect(_go(isSignedIn: false, location: '/home'), '/login');
      expect(_go(isSignedIn: false, location: '/onboarding'), '/login');
      expect(_go(isSignedIn: false, location: '/login'), isNull);
    });

    test('signed-in users wait on the splash screen while the shop loads or fails', () {
      expect(_go(shopLoading: true, hasShop: false, location: '/home'), '/splash');
      expect(_go(shopLoading: true, hasShop: false, location: '/splash'), isNull);
      expect(_go(shopFailed: true, hasShop: false, location: '/home'), '/splash');
    });

    test('a failed shop lookup is never treated as "no shop yet"', () {
      expect(_go(shopFailed: true, hasShop: false, location: '/onboarding'), '/splash');
    });

    test('signed-in users without a shop are sent to onboarding', () {
      expect(_go(hasShop: false, location: '/home'), '/onboarding');
      expect(_go(hasShop: false, location: '/inventory'), '/onboarding');
      expect(_go(hasShop: false, location: '/onboarding'), isNull);
    });

    test('users with a shop leave splash, login, onboarding and root for /home', () {
      for (final location in <String>['/splash', '/login', '/onboarding', '/']) {
        expect(_go(location: location), '/home');
      }
    });

    test('users with a shop stay where they are on app screens', () {
      for (final location in <String>[
        '/home',
        '/inbox',
        '/orders',
        '/inventory',
        '/inventory/new',
        '/more/settings/shop',
      ]) {
        expect(_go(location: location), isNull);
      }
    });
  });
}
