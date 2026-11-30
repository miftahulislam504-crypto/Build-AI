import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/couriers/data/courier_repository.dart';
import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final courierRepositoryProvider = Provider<CourierRepository>((ref) {
  return CourierRepository(ref.watch(supabaseClientProvider));
});

/// The five couriers and the ones this shop connected. Refresh with ref.invalidate after a change.
final courierDirectoryProvider = FutureProvider.autoDispose<CourierDirectory>((ref) {
  return ref.watch(courierRepositoryProvider).fetchDirectory();
});
