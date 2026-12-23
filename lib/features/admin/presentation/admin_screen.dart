import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// The operator's home: what needs a look, and the way to every admin screen. Only users in the admins
/// table see it; the server refuses everyone else anyway.
class AdminScreen extends ConsumerWidget {
  const AdminScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isAdmin = ref.watch(isAdminProvider);

    return ScreenScaffold(
      title: 'Admin',
      subtitle: 'Payments, shops, plans and the AI trace',
      onBack: () => context.go('/more'),
      children: <Widget>[
        isAdmin.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, __) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not check this account',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(isAdminProvider),
          ),
          data: (allowed) {
            if (!allowed) {
              return const EmptyState(title: 'Not allowed', message: 'This account is not an admin.');
            }
            return const _AdminHome();
          },
        ),
      ],
    );
  }
}

class _AdminHome extends ConsumerWidget {
  const _AdminHome();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final overview = ref.watch(adminOverviewProvider);
    final counts = overview.valueOrNull;

    Widget row(IconData icon, String title, String subtitle, String path, {int? waiting}) {
      return InkWell(
        onTap: () => context.go(path),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
          child: Row(
            children: <Widget>[
              Container(
                width: 40,
                height: 40,
                decoration: const BoxDecoration(color: AppColors.ice, shape: BoxShape.circle),
                child: Icon(icon, size: 20, color: AppColors.blue),
              ),
              const SizedBox(width: AppSpacing.m),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(title, style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 2),
                    Text(subtitle, style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: AppColors.gray500)),
                  ],
                ),
              ),
              if (waiting != null && waiting > 0) ...<Widget>[
                StatusBadge(label: '$waiting waiting', filled: true),
                const SizedBox(width: AppSpacing.s),
              ],
              const Icon(Icons.chevron_right),
            ],
          ),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        if (overview.hasError)
          const Padding(
            padding: EdgeInsets.only(bottom: AppSpacing.l),
            child: EmptyState(title: 'Counts not available', message: 'The numbers could not be read. The screens below still work.'),
          ),
        if (counts != null) ...<Widget>[
          Text(
            '${groupDigits(counts.shops)} shops, ${groupDigits(counts.shopsWithPlan)} with a plan. '
            '${groupDigits(counts.runs24h)} AI turns in 24 hours, ${groupDigits(counts.runErrors24h)} with an error.',
            style: Theme.of(context).textTheme.bodyMedium,
          ),
          const SizedBox(height: AppSpacing.m),
        ],
        GlassCard(
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
          child: Column(
            children: <Widget>[
              row(Icons.monitor_heart_outlined, 'System health', 'Problems now, queue, channels, couriers, backup', '/more/admin/health'),
              const Divider(),
              row(Icons.payments_outlined, 'Payments', 'bKash payments to check and approve', '/more/admin/payments', waiting: counts?.pendingPayments),
              const Divider(),
              row(Icons.storefront_outlined, 'Shops', 'Find a shop, give a plan, change extra messages', '/more/admin/shops'),
              const Divider(),
              row(Icons.tune, 'Plans and payment settings', 'Prices, limits, packs, the bKash number', '/more/admin/plans'),
              const Divider(),
              row(Icons.flag_outlined, 'Fraud reports', 'Reports about wrong records, clear a number', '/more/admin/reports', waiting: counts?.openAppeals),
              const Divider(),
              row(Icons.timeline, 'AI trace', 'What the AI did: tools, checks, tokens (no messages)', '/more/admin/trace'),
              const Divider(),
              row(Icons.settings_suggest_outlined, 'Config', 'Season dates, ad benchmarks, Ads Manager notes', '/more/admin/config'),
            ],
          ),
        ),
      ],
    );
  }
}
