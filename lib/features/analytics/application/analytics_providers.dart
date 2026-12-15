import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/features/analytics/data/analytics_repository.dart';
import 'package:build_ai/features/analytics/domain/analytics.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final analyticsRepositoryProvider = Provider<AnalyticsRepository>((ref) {
  return AnalyticsRepository(ref.watch(supabaseClientProvider));
});

/// How many days the analytics screen shows (7, 30 or 90).
final analyticsDaysProvider = StateProvider<int>((ref) => 7);

final analyticsProvider = FutureProvider.autoDispose<List<DailyStat>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <DailyStat>[];
  final days = ref.watch(analyticsDaysProvider);
  final now = DateTime.now();
  return ref.watch(analyticsRepositoryProvider).daily(
        shop.id,
        from: dhakaDayBefore(now, days - 1),
        to: dhakaDay(now),
      );
});

/// The last 7 days for the Home dashboard, whatever range the analytics screen shows.
final homeWeekProvider = FutureProvider.autoDispose<List<DailyStat>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <DailyStat>[];
  final now = DateTime.now();
  return ref.watch(analyticsRepositoryProvider).daily(
        shop.id,
        from: dhakaDayBefore(now, 6),
        to: dhakaDay(now),
      );
});

/// Today only, for the Home screen.
final todayStatsProvider = FutureProvider.autoDispose<DailyStat?>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return null;
  final today = dhakaDay(DateTime.now());
  final rows = await ref.watch(analyticsRepositoryProvider).daily(shop.id, from: today, to: today);
  return rows.isEmpty ? null : rows.first;
});
