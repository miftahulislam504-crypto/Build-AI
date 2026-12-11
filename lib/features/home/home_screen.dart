import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/analytics/application/analytics_providers.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:build_ai/features/billing/presentation/plan_banner.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Today at a glance: what needs you, and how the day is going.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final shopAsync = ref.watch(currentShopProvider);
    final shop = shopAsync.valueOrNull;
    final today = ref.watch(todayStatsProvider);
    final counts = ref.watch(orderCountsProvider);
    final questions = ref.watch(ownerQuestionsProvider).valueOrNull;
    final usage = ref.watch(aiUsageProvider).valueOrNull;

    if (shop == null && shopAsync.isLoading) {
      return const ScreenScaffold(
        title: 'Home',
        subtitle: "Today's summary",
        children: <Widget>[Center(child: CircularProgressIndicator())],
      );
    }
    if (shop == null) {
      return ScreenScaffold(
        title: 'Home',
        subtitle: "Today's summary",
        children: <Widget>[
          EmptyState(
            icon: Icons.home_outlined,
            title: 'Set up your shop',
            message: 'Add your shop details so your AI agent can start working.',
            actionLabel: 'Open settings',
            onAction: () => context.go('/more/settings'),
          ),
        ],
      );
    }

    final review = counts.valueOrNull?[OrderStatus.needsReview] ?? 0;
    final pending = counts.valueOrNull?[OrderStatus.pending] ?? 0;
    final openQuestions = questions?.where((q) => q.isOpen).length ?? 0;
    final planStatus = PlanStatus.of(shop, DateTime.now());

    void openOrders(OrderFilter filter) {
      ref.read(orderFilterProvider.notifier).state = filter;
      context.go('/orders');
    }

    return ScreenScaffold(
      title: 'Home',
      subtitle: "Today's summary",
      children: <Widget>[
        PlanBanner(status: planStatus, onTap: () => context.go('/more/billing')),
        Text('Needs you', style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        _ActionRow(
          label: 'Orders to review',
          count: review,
          onTap: () => openOrders(OrderFilter.review),
        ),
        const Divider(),
        _ActionRow(
          label: 'Pending orders',
          count: pending,
          onTap: () => openOrders(OrderFilter.pending),
        ),
        const Divider(),
        _ActionRow(
          label: 'Questions from your AI agent',
          count: openQuestions,
          onTap: () => context.go('/inbox'),
        ),
        const Divider(),
        const SizedBox(height: AppSpacing.xl),
        Text('Today', style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: AppSpacing.m),
        today.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.l),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (_, __) => Column(
            children: <Widget>[
              const InlineNotice.error('Could not load today\'s numbers. Check your connection.'),
              const SizedBox(height: AppSpacing.m),
              AppButton(
                label: 'Try again',
                style: AppButtonStyle.outlined,
                onPressed: () => ref.invalidate(todayStatsProvider),
              ),
            ],
          ),
          data: (stat) {
            final tiles = <Widget>[
              _StatTile(label: 'Sales', value: formatTaka(stat?.sales ?? 0)),
              _StatTile(label: 'Orders', value: '${stat?.orders ?? 0}'),
              _StatTile(
                label: 'AI replies',
                value: usage?.planLimit == null
                    ? '${(usage?.planReplies ?? 0) + (usage?.creditReplies ?? 0)}'
                    : '${usage!.planReplies} of ${usage.planLimit}',
              ),
            ];
            return Wrap(
              spacing: AppSpacing.m,
              runSpacing: AppSpacing.m,
              children: tiles,
            );
          },
        ),
        const SizedBox(height: AppSpacing.xl),
        Wrap(
          spacing: AppSpacing.s,
          runSpacing: AppSpacing.s,
          children: <Widget>[
            AppButton(
              label: 'New order',
              icon: Icons.add,
              onPressed: () => context.go('/orders/new'),
            ),
            AppButton(
              label: 'Analytics',
              icon: Icons.show_chart,
              style: AppButtonStyle.outlined,
              onPressed: () => context.go('/more/analytics'),
            ),
          ],
        ),
      ],
    );
  }
}

class _ActionRow extends StatelessWidget {
  const _ActionRow({required this.label, required this.count, required this.onTap});

  final String label;
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
        child: Row(
          children: <Widget>[
            Expanded(child: Text(label, style: text.bodyLarge)),
            Text(
              '$count',
              style: text.titleMedium?.copyWith(
                fontWeight: count > 0 ? FontWeight.w700 : FontWeight.w400,
                color: count > 0 ? AppColors.black : AppColors.gray500,
              ),
            ),
            const SizedBox(width: AppSpacing.s),
            const Icon(Icons.chevron_right, size: 20, color: AppColors.gray500),
          ],
        ),
      ),
    );
  }
}

class _StatTile extends StatelessWidget {
  const _StatTile({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return ConstrainedBox(
      constraints: const BoxConstraints(minWidth: 160),
      child: GlassCard(
        padding: const EdgeInsets.all(AppSpacing.l),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(label, style: text.bodySmall),
            const SizedBox(height: AppSpacing.xs),
            Text(value, style: text.titleLarge),
          ],
        ),
      ),
    );
  }
}
