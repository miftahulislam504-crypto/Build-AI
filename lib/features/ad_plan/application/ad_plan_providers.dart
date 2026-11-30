import 'package:build_ai/features/ad_plan/data/ad_plan_repository.dart';
import 'package:build_ai/features/ad_plan/domain/ad_plan.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final adPlanRepositoryProvider = Provider<AdPlanRepository>((ref) {
  return AdPlanRepository(ref.watch(supabaseClientProvider));
});

/// Credits left this month and the limits of a plan.
final adPlanStatusProvider = FutureProvider.autoDispose<AdPlanStatus>((ref) {
  return ref.watch(adPlanRepositoryProvider).status();
});

final adPlanHistoryProvider = FutureProvider.autoDispose<List<AdPlan>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <AdPlan>[];
  return ref.watch(adPlanRepositoryProvider).history(shop.id);
});

/// How often a running plan is read again.
const Duration adPlanPollEvery = Duration(seconds: 4);

/// One plan, read again every few seconds while it is running, then once more when it ends.
/// Every 8th read also asks the server for its status, which fails a plan whose job was lost and gives the
/// credit back (so a plan can never stay "running" for ever).
final adPlanLiveProvider = StreamProvider.autoDispose.family<AdPlan?, String>((ref, id) async* {
  final repo = ref.watch(adPlanRepositoryProvider);
  var reads = 0;
  var failures = 0;
  AdPlan? last;
  while (true) {
    try {
      last = await repo.get(id);
      failures = 0;
      yield last;
    } catch (_) {
      failures++;
      // Keep showing the last good state; give up after a few failed reads in a row.
      if (failures >= 5) rethrow;
    }
    if (last != null && !last.isRunning) return;
    if (last == null && failures == 0) return;
    await Future<void>.delayed(adPlanPollEvery);
    reads++;
    if (reads % 8 == 0) {
      try {
        await repo.status();
      } catch (_) {
        // The next read still shows the truth.
      }
    }
  }
});
