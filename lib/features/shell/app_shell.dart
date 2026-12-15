import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/shell/app_bottom_nav.dart';
import 'package:build_ai/features/shell/app_icon_rail.dart';
import 'package:build_ai/features/shell/app_top_bar.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// A floating glass bar at the bottom on phones. On wide screens the everyday destinations sit in a
/// pill at the top, and the More options are icons in a slim rail on the left.
class AppShell extends ConsumerWidget {
  const AppShell({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  void _select(int index) {
    navigationShell.goBranch(
      index,
      // Tapping the active tab returns to its first screen.
      initialLocation: index == navigationShell.currentIndex,
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isWide = AppLayout.isWide(MediaQuery.sizeOf(context).width);

    if (isWide) {
      final email = ref.watch(authStateProvider).valueOrNull?.email;
      final shop = ref.watch(currentShopProvider).valueOrNull;
      final status = PlanStatus.of(shop, DateTime.now());
      final counts = ref.watch(orderCountsProvider).valueOrNull;
      final questions = ref.watch(ownerQuestionsProvider).valueOrNull;
      final isAdmin = ref.watch(isAdminProvider).valueOrNull ?? false;
      final alerts = (counts?[OrderStatus.needsReview] ?? 0) +
          (counts?[OrderStatus.pending] ?? 0) +
          (questions?.where((q) => q.isOpen).length ?? 0);
      final name = (shop?.name.trim().isNotEmpty ?? false) ? shop!.name.trim() : (email ?? '');
      final moreItems = <MoreDestination>[
        ...MoreDestinations.all,
        if (isAdmin) MoreDestinations.admin,
      ];
      return Scaffold(
        body: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            AppIconRail(
              items: moreItems,
              location: GoRouterState.of(context).uri.path,
              onSelect: (d) => context.go(d.path),
              onMore: () => context.go('/more'),
            ),
            Expanded(
              child: Column(
                children: <Widget>[
                  AppTopBar(
                    currentIndex: navigationShell.currentIndex,
                    onSelect: _select,
                    name: name,
                    status: status,
                    alerts: alerts,
                    onSearch: (q) {
                      ref.read(orderSearchProvider.notifier).state = q.trim();
                      context.go('/orders');
                    },
                    onBell: () => context.go('/inbox'),
                    onPlans: () => context.go('/more/billing'),
                    onAccount: () => context.go('/more/settings'),
                  ),
                  Expanded(child: navigationShell),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: AppBottomNav(
        currentIndex: navigationShell.currentIndex,
        onSelect: _select,
      ),
    );
  }
}
