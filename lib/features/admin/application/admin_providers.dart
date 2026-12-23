import 'package:build_ai/features/admin/data/admin_repository.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final adminRepositoryProvider = Provider<AdminRepository>((ref) {
  return AdminRepository(ref.watch(supabaseClientProvider));
});

/// True when the signed-in user is in the admins table (they can read their own row). The server checks
/// again on every admin call, so this only decides whether the Admin entry is shown.
final isAdminProvider = FutureProvider<bool>((ref) async {
  final user = ref.watch(authStateProvider).valueOrNull;
  if (user == null) return false;
  try {
    final row = await ref.watch(supabaseClientProvider).from('admins').select('user_id').eq('user_id', user.id).maybeSingle();
    return row != null;
  } catch (_) {
    return false;
  }
});

final adminOverviewProvider = FutureProvider.autoDispose<AdminOverview>((ref) {
  return ref.watch(adminRepositoryProvider).overview();
});

final adminHealthProvider = FutureProvider.autoDispose<AdminHealth>((ref) {
  return ref.watch(adminRepositoryProvider).health();
});

final adminPaymentsProvider = FutureProvider.autoDispose.family<List<AdminPayment>, String>((ref, status) {
  return ref.watch(adminRepositoryProvider).payments(status);
});

final adminShopsProvider = FutureProvider.autoDispose.family<List<AdminShopRow>, String>((ref, query) {
  return ref.watch(adminRepositoryProvider).shops(query);
});

final adminShopProvider = FutureProvider.autoDispose.family<AdminShopDetail, String>((ref, shopId) {
  return ref.watch(adminRepositoryProvider).shop(shopId);
});

final adminPlansProvider = FutureProvider.autoDispose<AdminPlansData>((ref) {
  return ref.watch(adminRepositoryProvider).plans();
});

final adminAppealsProvider = FutureProvider.autoDispose.family<List<AdminAppeal>, String>((ref, status) {
  return ref.watch(adminRepositoryProvider).appeals(status);
});

/// An empty status means all statuses.
final adminTraceProvider = FutureProvider.autoDispose.family<AdminTrace, String>((ref, status) {
  return ref.watch(adminRepositoryProvider).trace(status: status.isEmpty ? null : status);
});

final adminConfigProvider = FutureProvider.autoDispose<AdminConfig>((ref) {
  return ref.watch(adminRepositoryProvider).config();
});
