import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/shop/data/shop_repository.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final shopRepositoryProvider = Provider<ShopRepository>((ref) {
  return ShopRepository(ref.watch(supabaseClientProvider));
});

/// The signed-in owner's shop. Null while signed out or before onboarding is finished.
final currentShopProvider = FutureProvider<Shop?>((ref) async {
  final user = ref.watch(authStateProvider).valueOrNull;
  if (user == null) return null;
  return ref.watch(shopRepositoryProvider).fetchMine();
});
