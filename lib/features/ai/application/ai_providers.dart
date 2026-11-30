import 'package:build_ai/features/ai/data/ai_repository.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final aiRepositoryProvider = Provider<AiRepository>((ref) {
  return AiRepository(ref.watch(supabaseClientProvider));
});

/// Live messages of one conversation.
final conversationMessagesProvider =
    StreamProvider.autoDispose.family<List<ChatMessage>, String>((ref, conversationId) {
  return ref.watch(aiRepositoryProvider).watchMessages(conversationId);
});

/// Live list of the owner's questions, newest first.
final ownerQuestionsProvider = StreamProvider.autoDispose<List<OwnerQuestion>>((ref) async* {
  final shop = await ref.watch(currentShopProvider.future);
  if (shop == null) {
    yield const <OwnerQuestion>[];
    return;
  }
  yield* ref.watch(aiRepositoryProvider).watchQuestions(shop.id);
});

/// AI replies used today.
final aiUsageProvider = FutureProvider.autoDispose<AiUsage?>((ref) async {
  final shop = await ref.watch(currentShopProvider.future);
  if (shop == null) return null;
  return ref.watch(aiRepositoryProvider).usageToday(
        shopId: shop.id,
        planId: shop.planId,
        now: DateTime.now(),
      );
});
