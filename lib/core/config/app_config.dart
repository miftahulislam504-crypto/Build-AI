/// App constants that are not secrets and do not change between builds.
class AppConfig {
  const AppConfig._();

  /// Android deep link used to come back from the browser after Google sign-in or
  /// email confirmation. Keep in sync with OAUTH_SCHEME / OAUTH_HOST in
  /// tools/bootstrap_platforms.py, and add it to the Supabase redirect URL allow-list.
  static const String oauthScheme = 'com.buildai.app';
  static const String oauthHost = 'login-callback';
  static const String mobileRedirectUrl = '$oauthScheme://$oauthHost/';
}
