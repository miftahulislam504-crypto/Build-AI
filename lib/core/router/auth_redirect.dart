/// Decides where the router sends the user, from auth and shop state only.
/// Returns null when the current location is fine.
String? resolveAppRedirect({
  required bool authLoading,
  required bool isSignedIn,
  required bool shopLoading,
  required bool shopFailed,
  required bool hasShop,
  required String location,
}) {
  const splash = '/splash';
  const login = '/login';
  const onboarding = '/onboarding';
  const home = '/home';

  if (authLoading) {
    return location == splash ? null : splash;
  }
  if (!isSignedIn) {
    return location == login ? null : login;
  }

  // Signed in: wait for the shop lookup. If it failed, stay on the splash screen (it offers a retry),
  // so a network problem is never mistaken for "no shop yet".
  if (shopLoading || shopFailed) {
    return location == splash ? null : splash;
  }

  if (!hasShop) {
    return location == onboarding ? null : onboarding;
  }

  if (location == splash || location == login || location == onboarding || location == '/') {
    return home;
  }
  return null;
}
