import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/customers/data/customer_repository.dart';
import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:build_ai/features/fraud/application/fraud_providers.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final customerRepositoryProvider = Provider<CustomerRepository>((ref) {
  return CustomerRepository(ref.watch(supabaseClientProvider));
});

final customersProvider = FutureProvider.autoDispose<List<Customer>>((ref) async {
  final shop = ref.watch(currentShopProvider).valueOrNull;
  if (shop == null) return <Customer>[];
  final customers = await ref.watch(customerRepositoryProvider).list(shop.id);
  // The network's word on these numbers. If it cannot be reached the list is shown without it.
  final flags = await ref.watch(fraudRepositoryProvider).customerFlags(shop.id);
  if (flags.isEmpty) return customers;
  return <Customer>[
    for (final c in customers) flags[c.id] == null ? c : c.withNetwork(flags[c.id]!),
  ];
});

final customerSearchProvider = StateProvider<String>((ref) => '');
final customerCautionOnlyProvider = StateProvider<bool>((ref) => false);

final customerProvider = FutureProvider.autoDispose.family<Customer?, String>((ref, id) async {
  final customer = await ref.watch(customerRepositoryProvider).get(id);
  if (customer == null) return null;
  final flags = await ref.watch(fraudRepositoryProvider).customerFlags(customer.shopId);
  final info = flags[customer.id];
  return info == null ? customer : customer.withNetwork(info);
});
