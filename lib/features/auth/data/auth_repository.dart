import 'package:build_ai/core/config/app_config.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:supabase_flutter/supabase_flutter.dart'
    show OAuthProvider, SupabaseClient, User;

/// All Supabase Auth calls live here so screens stay free of SDK details.
///
/// The profile row (public.profiles) is created by a database trigger on sign-up, so the app
/// never has to write it.
class AuthRepository {
  AuthRepository(this._client);

  final SupabaseClient _client;

  User? get currentUser => _client.auth.currentUser;

  /// Where the browser sends the person back to after Google sign-in or email confirmation.
  /// This URL must be in the Supabase redirect URL allow-list.
  String get _redirectUrl => kIsWeb ? Uri.base.origin : AppConfig.mobileRedirectUrl;

  Future<void> signInWithEmail({
    required String email,
    required String password,
  }) async {
    await _client.auth.signInWithPassword(email: email.trim(), password: password);
  }

  /// Returns true when the person is signed in right away. Returns false when Supabase
  /// first needs the email address confirmed (the default setting).
  Future<bool> signUpWithEmail({
    required String email,
    required String password,
  }) async {
    final response = await _client.auth.signUp(
      email: email.trim(),
      password: password,
      emailRedirectTo: _redirectUrl,
    );
    return response.session != null;
  }

  /// Opens Google in the browser. On the web the page navigates away; on Android the session
  /// arrives through the deep link and the auth state stream fires.
  Future<void> signInWithGoogle() async {
    await _client.auth.signInWithOAuth(
      OAuthProvider.google,
      redirectTo: _redirectUrl,
    );
  }

  Future<void> signOut() => _client.auth.signOut();
}
