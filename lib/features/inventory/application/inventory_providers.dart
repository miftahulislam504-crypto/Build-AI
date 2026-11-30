import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/inventory/data/item_repository.dart';
import 'package:build_ai/features/inventory/domain/api_key.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:build_ai/features/knowledge/data/knowledge_repository.dart';
import 'package:build_ai/features/knowledge/domain/knowledge_entry.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final itemRepositoryProvider = Provider<ItemRepository>((ref) {
  return ItemRepository(ref.watch(supabaseClientProvider));
});

final knowledgeRepositoryProvider = Provider<KnowledgeRepository>((ref) {
  return KnowledgeRepository(ref.watch(supabaseClientProvider));
});

final itemSearchQueryProvider = StateProvider<String>((ref) => '');

final itemsProvider = FutureProvider.autoDispose<List<Item>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <Item>[];
  final query = ref.watch(itemSearchQueryProvider);
  return ref.watch(itemRepositoryProvider).list(shop.id, query: query);
});

final knowledgeListProvider = FutureProvider.autoDispose<List<KnowledgeEntry>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <KnowledgeEntry>[];
  return ref.watch(knowledgeRepositoryProvider).list(shop.id);
});

final apiKeysProvider = FutureProvider.autoDispose<List<ApiKeyInfo>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <ApiKeyInfo>[];
  return ref.watch(itemRepositoryProvider).listApiKeys(shop.id);
});

/// Signed link for one product image path.
final imageUrlProvider = FutureProvider.family<String, String>((ref, path) {
  return ref.watch(itemRepositoryProvider).signedImageUrl(path);
});
