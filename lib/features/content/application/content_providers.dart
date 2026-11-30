import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/content/data/content_repository.dart';
import 'package:build_ai/features/content/domain/content.dart';
import 'package:build_ai/features/inventory/application/inventory_providers.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final contentRepositoryProvider = Provider<ContentRepository>((ref) {
  return ContentRepository(ref.watch(supabaseClientProvider));
});

/// Credits left this month and the occasions that are on now.
final contentStatusProvider = FutureProvider.autoDispose<ContentStatus>((ref) {
  return ref.watch(contentRepositoryProvider).status();
});

/// Sample product chips per category (today's cache, or the built-in ones).
final contentChipsProvider = FutureProvider.autoDispose<List<ChipCategory>>((ref) {
  return ref.watch(contentRepositoryProvider).chips();
});

/// The shop's products for the picker. Not filtered by the Inventory screen's search box.
final contentItemsProvider = FutureProvider.autoDispose<List<Item>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <Item>[];
  return ref.watch(itemRepositoryProvider).list(shop.id);
});

final contentHistoryProvider = FutureProvider.autoDispose<List<ContentDraft>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <ContentDraft>[];
  return ref.watch(contentRepositoryProvider).history(shop.id);
});
