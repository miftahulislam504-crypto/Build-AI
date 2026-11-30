import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/orders/data/order_repository.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final orderRepositoryProvider = Provider<OrderRepository>((ref) {
  return OrderRepository(ref.watch(supabaseClientProvider));
});

/// Live list: a new order from the AI shows up without a refresh.
final ordersStreamProvider = StreamProvider.autoDispose<List<Order>>((ref) {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return Stream<List<Order>>.value(const <Order>[]);
  return ref.watch(orderRepositoryProvider).watchOrders(shop.id);
});

final orderFilterProvider = StateProvider<OrderFilter>((ref) => OrderFilter.all);
final orderSearchProvider = StateProvider<String>((ref) => '');

/// Orders per status for the whole shop (not limited to the loaded list).
final orderCountsProvider = FutureProvider.autoDispose<Map<String, int>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <String, int>{};
  return ref.watch(orderRepositoryProvider).statusCounts(shop.id);
});

final orderProvider = FutureProvider.autoDispose.family<Order?, String>((ref, id) {
  return ref.watch(orderRepositoryProvider).get(id);
});

final orderEventsProvider = FutureProvider.autoDispose.family<List<OrderEvent>, String>((ref, id) {
  return ref.watch(orderRepositoryProvider).events(id);
});

/// After any change to an order: reload everything that shows it. The list is a live stream, but
/// reloading it as well means the screen is right even when live updates are slow.
void refreshOrders(WidgetRef ref, {String? orderId, String? customerId}) {
  ref.invalidate(ordersStreamProvider);
  ref.invalidate(orderCountsProvider);
  if (orderId != null) {
    ref.invalidate(orderProvider(orderId));
    ref.invalidate(orderEventsProvider(orderId));
  }
  if (customerId != null) {
    ref.invalidate(customerOrdersProvider(customerId));
  }
}

final customerOrdersProvider = FutureProvider.autoDispose.family<List<Order>, String>((ref, customerId) {
  return ref.watch(orderRepositoryProvider).forCustomer(customerId);
});
