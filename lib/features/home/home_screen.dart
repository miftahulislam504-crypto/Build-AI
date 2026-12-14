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
        _NeedsHero(
          review: review,
          pending: pending,
          questions: openQuestions,
          onReview: () => openOrders(OrderFilter.review),
          onPending: () => openOrders(OrderFilter.pending),
          onQuestions: () => context.go('/inbox'),
        ),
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
            final replies = usage?.planLimit == null
                ? '${(usage?.planReplies ?? 0) + (usage?.creditReplies ?? 0)}'
                : '${usage!.planReplies} of ${usage.planLimit}';
            return Column(
              children: <Widget>[
                _StatTile(label: 'Sales', value: formatTaka(stat?.sales ?? 0), large: true),
                const SizedBox(height: AppSpacing.m),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    Expanded(child: _StatTile(label: 'Orders', value: '${stat?.orders ?? 0}')),
                    const SizedBox(width: AppSpacing.m),
                    Expanded(child: _StatTile(label: 'AI replies', value: replies)),
                  ],
                ),
              ],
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

/// The one thing to look at first: how much is waiting, with a tap-through chip for each kind.
class _NeedsHero extends StatelessWidget {
  const _NeedsHero({
    required this.review,
    required this.pending,
    required this.questions,
    required this.onReview,
    required this.onPending,
    required this.onQuestions,
  });

  final int review;
  final int pending;
  final int questions;
  final VoidCallback onReview;
  final VoidCallback onPending;
  final VoidCallback onQuestions;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final total = review + pending + questions;
    return GlassCard(
      strong: true,
      radius: AppRadius.xl,
      padding: const EdgeInsets.all(AppSpacing.xl),
      gradient: LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: <Color>[
          AppColors.white.withValues(alpha: 0.92),
          AppColors.ice.withValues(alpha: 0.78),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('Needs you', style: text.titleSmall?.copyWith(color: AppColors.gray500)),
          const SizedBox(height: AppSpacing.xs),
          Text(total == 0 ? 'Nothing waiting' : '$total waiting', style: text.headlineLarge),
          const SizedBox(height: AppSpacing.l),
          Wrap(
            spacing: AppSpacing.s,
            runSpacing: AppSpacing.s,
            children: <Widget>[
              _NeedChip(label: 'Orders to review', count: review, onTap: onReview),
              _NeedChip(label: 'Pending orders', count: pending, onTap: onPending),
              _NeedChip(label: 'AI questions', count: questions, onTap: onQuestions),
            ],
          ),
        ],
      ),
    );
  }
}

class _NeedChip extends StatelessWidget {
  const _NeedChip({required this.label, required this.count, required this.onTap});

  final String label;
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final active = count > 0;
    return Material(
      color: active ? AppColors.white : AppColors.mist,
      borderRadius: BorderRadius.circular(AppRadius.pill),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.pill),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(AppSpacing.l, AppSpacing.s, AppSpacing.s, AppSpacing.s),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Text(label, style: text.labelLarge),
              const SizedBox(width: AppSpacing.s),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: AppSpacing.s, vertical: 2),
                decoration: BoxDecoration(
                  color: active ? AppColors.blue : AppColors.gray200,
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                ),
                child: Text(
                  '$count',
                  style: text.labelMedium?.copyWith(
                    color: active ? AppColors.white : AppColors.gray700,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StatTile extends StatelessWidget {
  const _StatTile({required this.label, required this.value, this.large = false});

  final String label;
  final String value;
  final bool large;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return GlassCard(
      padding: EdgeInsets.all(large ? AppSpacing.xl : AppSpacing.l),
      gradient: large
          ? LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: <Color>[
                AppColors.ice.withValues(alpha: 0.90),
                AppColors.sky.withValues(alpha: 0.50),
              ],
            )
          : null,
      child: SizedBox(
        width: double.infinity,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(label, style: text.bodySmall?.copyWith(color: AppColors.gray700)),
            const SizedBox(height: AppSpacing.xs),
            Text(value, style: large ? text.displaySmall : text.titleLarge),
          ],
        ),
      ),
    );
  }
}
