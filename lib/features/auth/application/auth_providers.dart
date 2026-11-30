import 'package:build_ai/features/auth/data/auth_repository.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show Supabase, SupabaseClient, User;

final supabaseClientProvider = Provider<SupabaseClient>((ref) => Supabase.instance.client);

final authRepositoryProvider = Provider<AuthRepository>((ref) {
  return AuthRepository(ref.watch(supabaseClientProvider));
});

/// The signed-in user, or null when signed out.
///
/// Supabase restores a saved session before the app starts, so the first value is already
/// correct. Later values follow sign-in, sign-out and token refresh events.
final authStateProvider = StreamProvider<User?>((ref) async* {
  final auth = ref.watch(supabaseClientProvider).auth;
  yield auth.currentUser;
  await for (final state in auth.onAuthStateChange) {
    yield state.session?.user;
  }
});
