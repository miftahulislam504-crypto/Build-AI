import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/shell/app_bottom_nav.dart';
import 'package:build_ai/features/shell/app_dock.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// A floating glass bar at the bottom on phones, a floating glass dock at the top on wide screens
/// (Web, tablets).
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
    final email = ref.watch(authStateProvider).valueOrNull?.email;

    if (isWide) {
      return Scaffold(
        body: Column(
          children: <Widget>[
            AppDock(
              currentIndex: navigationShell.currentIndex,
              onSelect: _select,
              onPlans: () => context.go('/more/billing'),
              onAccount: () => context.go('/more/settings'),
              email: email,
            ),
            Expanded(child: navigationShell),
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
