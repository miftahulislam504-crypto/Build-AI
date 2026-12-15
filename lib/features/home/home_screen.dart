import 'dart:math' as math;

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/analytics/application/analytics_providers.dart';
import 'package:build_ai/features/analytics/domain/analytics.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:build_ai/features/billing/presentation/plan_banner.dart';
import 'package:build_ai/features/billing/presentation/upgrade_card.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// The dashboard: four numbers with trends, the week's sales, what needs you, and recent orders.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final shopAsync = ref.watch(currentShopProvider);
    final shop = shopAsync.valueOrNull;
    final week = ref.watch(homeWeekProvider).valueOrNull ?? const <DailyStat>[];
    final counts = ref.watch(orderCountsProvider);
    final questions = ref.watch(ownerQuestionsProvider).valueOrNull;

    if (shop == null && shopAsync.isLoading) {
      return const ScreenScaffold(
        title: 'Dashboard',
        subtitle: 'Your shop at a glance',
        children: <Widget>[Center(child: CircularProgressIndicator())],
      );
    }
    if (shop == null) {
      return ScreenScaffold(
        title: 'Dashboard',
        subtitle: 'Your shop at a glance',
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
    final sales = <double>[for (final d in week) d.sales];
    final orders = <double>[for (final d in week) d.orders.toDouble()];
    final replies = <double>[for (final d in week) d.totalAiReplies.toDouble()];

    void openOrders(OrderFilter filter) {
      ref.read(orderFilterProvider.notifier).state = filter;
      context.go('/orders');
    }

    final needs = _NeedsHero(
      review: review,
      pending: pending,
      questions: openQuestions,
      onReview: () => openOrders(OrderFilter.review),
      onPending: () => openOrders(OrderFilter.pending),
      onQuestions: () => context.go('/inbox'),
    );

    return ScreenScaffold(
      title: 'Dashboard',
      subtitle: 'Your shop at a glance',
      children: <Widget>[
        PlanBanner(status: planStatus, onTap: () => context.go('/more/billing')),
        LayoutBuilder(
          builder: (context, box) {
            final cols = box.maxWidth >= 760 ? 4 : 2;
            final w = (box.maxWidth - AppSpacing.m * (cols - 1)) / cols;
            final cards = <Widget>[
              _KpiCard(
                icon: Icons.payments_outlined,
                color: AppColors.blue,
                label: 'Sales, 7 days',
                value: formatTaka(sales.fold<double>(0, (a, b) => a + b)),
                series: sales,
              ),
              _KpiCard(
                icon: Icons.receipt_long_outlined,
                color: AppColors.green,
                label: 'Orders, 7 days',
                value: '${orders.fold<double>(0, (a, b) => a + b).round()}',
                series: orders,
              ),
              _KpiCard(
                icon: Icons.chat_bubble_outline,
                color: AppColors.purple,
                label: 'AI replies, 7 days',
                value: '${replies.fold<double>(0, (a, b) => a + b).round()}',
                series: replies,
              ),
              _KpiCard(
                icon: Icons.notifications_none,
                color: AppColors.red,
                label: 'Needs you',
                value: '${review + pending + openQuestions}',
                series: const <double>[],
                caption: 'Orders and questions waiting',
              ),
            ];
            return Wrap(
              spacing: AppSpacing.m,
              runSpacing: AppSpacing.m,
              children: <Widget>[for (final c in cards) SizedBox(width: w, child: c)],
            );
          },
        ),
        const SizedBox(height: AppSpacing.l),
        LayoutBuilder(
          builder: (context, box) {
            final chart = _SalesCard(days: week);
            if (box.maxWidth < 760) {
              return Column(children: <Widget>[chart, const SizedBox(height: AppSpacing.l), needs]);
            }
            return Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Expanded(flex: 3, child: chart),
                const SizedBox(width: AppSpacing.l),
                Expanded(flex: 2, child: needs),
              ],
            );
          },
        ),
        const SizedBox(height: AppSpacing.l),
        const _RecentOrders(),
        const SizedBox(height: AppSpacing.l),
        if (!AppLayout.isWide(MediaQuery.sizeOf(context).width)) ...<Widget>[
          UpgradeCard(status: planStatus, onTap: () => context.go('/more/billing')),
          const SizedBox(height: AppSpacing.l),
        ],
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

class _KpiCard extends StatelessWidget {
  const _KpiCard({
    required this.icon,
    required this.color,
    required this.label,
    required this.value,
    required this.series,
    this.caption,
  });

  final IconData icon;
  final Color color;
  final String label;
  final String value;
  final List<double> series;
  final String? caption;

  /// Last three days against the three before, or null when there is nothing to compare.
  int? get _delta {
    if (series.length < 6) return null;
    double sum(Iterable<double> v) => v.fold<double>(0, (a, b) => a + b);
    final recent = sum(series.sublist(series.length - 3));
    final before = sum(series.sublist(series.length - 6, series.length - 3));
    if (before <= 0) return null;
    return ((recent - before) / before * 100).round();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final delta = _delta;
    final up = (delta ?? 0) >= 0;
    return GlassCard(
      padding: const EdgeInsets.all(AppSpacing.l),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: color.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                ),
                child: Icon(icon, size: 22, color: color),
              ),
              const Spacer(),
              if (delta != null)
                Tooltip(
                  message: 'Last 3 days compared with the 3 before',
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      Icon(
                        up ? Icons.arrow_upward : Icons.arrow_downward,
                        size: 14,
                        color: up ? AppColors.greenDeep : AppColors.redDeep,
                      ),
                      Text(
                        '${delta.abs()}%',
                        style: text.labelMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                          color: up ? AppColors.greenDeep : AppColors.redDeep,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          const SizedBox(height: AppSpacing.m),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(value, style: text.headlineSmall),
          ),
          const SizedBox(height: 2),
          Text(label, style: text.bodySmall?.copyWith(color: AppColors.gray700)),
          const SizedBox(height: AppSpacing.m),
          if (series.isEmpty)
            SizedBox(
              height: 44,
              child: Text(caption ?? '', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
            )
          else
            _Spark(values: series, color: color, height: 44),
        ],
      ),
    );
  }
}

class _SalesCard extends StatelessWidget {
  const _SalesCard({required this.days});

  final List<DailyStat> days;

  static const List<String> _names = <String>['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final labels = <String>[
      for (final d in days)
        () {
          final t = DateTime.tryParse(d.day);
          return t == null ? '' : _names[t.weekday - 1];
        }(),
    ];
    return GlassCard(
      padding: const EdgeInsets.all(AppSpacing.xl),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(child: Text('Sales performance', style: text.titleMedium)),
              Text('Last 7 days', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
            ],
          ),
          const SizedBox(height: AppSpacing.l),
          if (days.length < 2)
            SizedBox(
              height: 150,
              child: Center(
                child: Text(
                  'Sales will appear here as orders come in.',
                  style: text.bodyMedium?.copyWith(color: AppColors.gray500),
                ),
              ),
            )
          else ...<Widget>[
            _Spark(
              values: <double>[for (final d in days) d.sales],
              color: AppColors.blue,
              height: 150,
            ),
            const SizedBox(height: AppSpacing.s),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: <Widget>[
                for (final l in labels)
                  Text(l, style: text.bodySmall?.copyWith(color: AppColors.gray500)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _RecentOrders extends ConsumerWidget {
  const _RecentOrders();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final all = ref.watch(ordersStreamProvider).valueOrNull ?? const <Order>[];
    final latest = (List<Order>.of(all)..sort((a, b) => b.createdAt.compareTo(a.createdAt)))
        .take(5)
        .toList();
    return GlassCard(
      padding: const EdgeInsets.all(AppSpacing.xl),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(child: Text('Recent orders', style: text.titleMedium)),
              TextButton(onPressed: () => context.go('/orders'), child: const Text('View all')),
            ],
          ),
          const SizedBox(height: AppSpacing.s),
          if (latest.isEmpty)
            Text('No orders yet.', style: text.bodyMedium?.copyWith(color: AppColors.gray500))
          else
            for (var i = 0; i < latest.length; i++) ...<Widget>[
              if (i > 0) const Divider(),
              InkWell(
                onTap: () => context.go('/orders/${latest[i].id}'),
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
                  child: Row(
                    children: <Widget>[
                      Container(
                        width: 36,
                        height: 36,
                        decoration: const BoxDecoration(color: AppColors.ice, shape: BoxShape.circle),
                        child: const Icon(Icons.receipt_long_outlined, size: 18, color: AppColors.blue),
                      ),
                      const SizedBox(width: AppSpacing.m),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(
                              '#${latest[i].orderNo}  ${latest[i].displayName}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: text.bodyMedium,
                            ),
                            Text(
                              formatTaka(latest[i].total),
                              style: text.bodySmall?.copyWith(color: AppColors.gray500),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: AppSpacing.s),
                      StatusBadge(label: OrderStatus.label(latest[i].status)),
                    ],
                  ),
                ),
              ),
            ],
        ],
      ),
    );
  }
}

/// A smooth trend line with a soft fill, drawn without a chart package.
class _Spark extends StatelessWidget {
  const _Spark({required this.values, required this.color, required this.height});

  final List<double> values;
  final Color color;
  final double height;

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: CustomPaint(painter: _SparkPainter(values, color)),
      ),
    );
  }
}

class _SparkPainter extends CustomPainter {
  _SparkPainter(this.values, this.color);

  final List<double> values;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    if (values.length < 2) return;
    final maxV = values.reduce(math.max);
    final minV = math.min(0.0, values.reduce(math.min));
    final range = maxV - minV == 0 ? 1.0 : maxV - minV;
    final pts = <Offset>[
      for (var i = 0; i < values.length; i++)
        Offset(
          size.width * i / (values.length - 1),
          size.height - 4 - ((values[i] - minV) / range) * (size.height - 8),
        ),
    ];
    final line = Path()..moveTo(pts.first.dx, pts.first.dy);
    for (var i = 1; i < pts.length; i++) {
      final p = pts[i - 1];
      final c = pts[i];
      final mid = (p.dx + c.dx) / 2;
      line.cubicTo(mid, p.dy, mid, c.dy, c.dx, c.dy);
    }
    final fill = Path.from(line)
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(
      fill,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: <Color>[color.withValues(alpha: 0.22), color.withValues(alpha: 0)],
        ).createShader(Offset.zero & size),
    );
    canvas.drawPath(
      line,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.4
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(_SparkPainter old) => old.values != values || old.color != color;
}
