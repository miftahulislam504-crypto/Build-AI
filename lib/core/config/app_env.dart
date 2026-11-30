/// Build-time configuration, supplied with --dart-define (see README, section 2).
///
/// The anon key is public by design: what a signed-in user may do is decided by the
/// Row Level Security policies in supabase/migrations. Never put the service_role key here.
class AppEnv {
  const AppEnv._();

  static const String supabaseUrl = String.fromEnvironment('SUPABASE_URL');
  static const String supabaseAnonKey = String.fromEnvironment('SUPABASE_ANON_KEY');

  /// Names of required values that are empty in this build.
  static List<String> missingKeys() {
    final required = <String, String>{
      'SUPABASE_URL': supabaseUrl,
      'SUPABASE_ANON_KEY': supabaseAnonKey,
    };
    return <String>[
      for (final entry in required.entries)
        if (entry.value.isEmpty) entry.key,
    ];
  }
}
