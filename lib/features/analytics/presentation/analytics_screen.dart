import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/analytics/application/analytics_providers.dart';
import 'package:build_ai/features/analytics/domain/analytics.dart';
import 'package:build_ai/features/analytics/presentation/bar_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

class AnalyticsScreen extends ConsumerWidget {
  const AnalyticsScreen({super.key});

  static const List<int> _ranges = <int>[7, 30, 90];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final days = ref.watch(analyticsDaysProvider);
    final async = ref.watch(analyticsProvider);
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'Analytics',
      subtitle: 'Sales, orders and AI replies by day',
      onBack: () => context.go('/more'),
      backLabel: 'More',
      children: <Widget>[
        ChoiceGroup<int>(
          options: _ranges,
          selected: days,
          onChanged: (v) => ref.read(analyticsDaysProvider.notifier).state = v,
          labelOf: (v) => 'Last $v days',
        ),
        const SizedBox(height: AppSpacing.l),
        async.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (_, __) => Column(
            children: <Widget>[
              const InlineNotice.error('Could not load the analytics. Check your connection.'),
              const SizedBox(height: AppSpacing.m),
              AppButton(
                label: 'Try again',
                style: AppButtonStyle.outlined,
                onPressed: () => ref.invalidate(analyticsProvider),
              ),
            ],
          ),
          data: (rows) {
            final totals = AnalyticsTotals.of(rows);
            final labels = <String>[for (final r in rows) shortDayLabel(r.day)];
            final maxSales = rows.isEmpty ? 0.0 : rows.map((r) => r.sales).reduce((a, b) => a > b ? a : b);
            final maxReplies = rows.isEmpty
                ? 0
                : rows.map((r) => r.totalAiReplies).reduce((a, b) => a > b ? a : b);

            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Text('Sales', style: text.titleSmall),
                const SizedBox(height: AppSpacing.xs),
                Text(formatTaka(totals.sales), style: text.headlineMedium),
                Text(
                  'Confirmed orders, not cancelled or returned',
                  style: text.bodySmall,
                ),
                const SizedBox(height: AppSpacing.m),
                BarChartView(
                  values: <double>[for (final r in rows) r.sales],
                  labels: labels,
                  maxLabel: maxSales > 0 ? 'Best day ${formatTaka(maxSales)}' : 'No sales in this range',
                  semanticLabel:
                      'Bar chart of daily sales for the last ${rows.length} days. Total ${formatTaka(totals.sales)}.',
                ),
                const SizedBox(height: AppSpacing.xl),
                Text('Orders', style: text.titleSmall),
                const SizedBox(height: AppSpacing.xs),
                Text('${totals.orders}', style: text.headlineMedium),
                const SizedBox(height: AppSpacing.m),
                BarChartView(
                  values: <double>[for (final r in rows) r.orders.toDouble()],
                  labels: labels,
                  maxLabel: 'Most in a day: ${rows.isEmpty ? 0 : rows.map((r) => r.orders).reduce((a, b) => a > b ? a : b)}',
                  semanticLabel: 'Bar chart of orders per day. ${totals.orders} orders in total.',
                ),
                const SizedBox(height: AppSpacing.m),
                const Divider(),
                KeyValueRow(
                  label: 'Messenger',
                  value: '${totals.messenger} (${totals.percent(totals.messenger)}%)',
                ),
                const Divider(),
                KeyValueRow(
                  label: 'WhatsApp',
                  value: '${totals.whatsapp} (${totals.percent(totals.whatsapp)}%)',
                ),
                const Divider(),
                KeyValueRow(
                  label: 'Added by hand',
                  value: '${totals.manual} (${totals.percent(totals.manual)}%)',
                ),
                const Divider(),
                KeyValueRow(label: 'Cancelled', value: '${totals.cancelled}'),
                const Divider(),
                const SizedBox(height: AppSpacing.xl),
                Text('AI replies', style: text.titleSmall),
                const SizedBox(height: AppSpacing.xs),
                Text('${totals.aiReplies}', style: text.headlineMedium),
                const SizedBox(height: AppSpacing.m),
                BarChartView(
                  values: <double>[for (final r in rows) r.totalAiReplies.toDouble()],
                  labels: labels,
                  maxLabel: 'Most in a day: $maxReplies',
                  semanticLabel: 'Bar chart of AI replies per day. ${totals.aiReplies} replies in total.',
                ),
              ],
            );
          },
        ),
      ],
    );
  }
}
