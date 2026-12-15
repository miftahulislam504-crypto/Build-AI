import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// All orders in one list: from Messenger, WhatsApp and the ones you add by hand.
class OrdersScreen extends ConsumerWidget {
  const OrdersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final filter = ref.watch(orderFilterProvider);
    final query = ref.watch(orderSearchProvider);
    final orders = ref.watch(ordersStreamProvider);
    final counts = ref.watch(orderCountsProvider).valueOrNull ?? const <String, int>{};

    String labelOf(OrderFilter f) {
      if (f == OrderFilter.all) return f.label;
      final total = f.statuses.fold<int>(0, (sum, s) => sum + (counts[s] ?? 0));
      return total == 0 ? f.label : '${f.label} ($total)';
    }

    return ScreenScaffold(
      title: 'Orders',
      subtitle: 'From your AI agent and the ones you add',
      children: <Widget>[
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'New order',
            icon: Icons.add,
            onPressed: () => context.go('/orders/new'),
          ),
        ),
        const SizedBox(height: AppSpacing.l),
        TextField(
          onChanged: (v) => ref.read(orderSearchProvider.notifier).state = v,
          textInputAction: TextInputAction.search,
          decoration: appInputDecoration(
            label: 'Search orders',
            hint: 'Order number, name or phone',
            suffixIcon: const Icon(Icons.search),
          ),
        ),
        const SizedBox(height: AppSpacing.m),
        ChoiceGroup<OrderFilter>(
          options: OrderFilter.options,
          selected: filter,
          onChanged: (f) => ref.read(orderFilterProvider.notifier).state = f,
          labelOf: labelOf,
        ),
        const SizedBox(height: AppSpacing.l),
        orders.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (_, __) => Column(
            children: <Widget>[
              const InlineNotice.error('Could not load your orders. Check your connection.'),
              const SizedBox(height: AppSpacing.m),
              AppButton(
                label: 'Try again',
                style: AppButtonStyle.outlined,
                onPressed: () => ref.invalidate(ordersStreamProvider),
              ),
            ],
          ),
          data: (all) {
            final shown = <Order>[
              for (final o in all)
                if (filter.matches(o.status) && o.matchesSearch(query)) o,
            ];
            if (all.isEmpty) {
              return EmptyState(
                title: 'No orders yet',
                message: 'Orders your AI agent takes will appear here. You can also add one yourself.',
                icon: Icons.receipt_long_outlined,
                actionLabel: 'New order',
                onAction: () => context.go('/orders/new'),
              );
            }
            if (shown.isEmpty) {
              return const EmptyState(
                title: 'No matching orders',
                message: 'Try another filter or a different search.',
              );
            }
            return GlassCard(
  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
  child: Column(
    children: <Widget>[
      for (var i = 0; i < shown.length; i++) ...<Widget>[
        if (i > 0) const Divider(),
        OrderTile(order: shown[i]),
      ],
    ],
  ),
);
          },
        ),
      ],
    );
  }
}

/// One row of an order list.
class OrderTile extends StatelessWidget {
  const OrderTile({super.key, required this.order, this.basePath = '/orders'});

  final Order order;
  final String basePath;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final details = <String>[
      order.sourceLabel,
      '${order.itemCount} item${order.itemCount == 1 ? '' : 's'}',
      timeAgo(order.createdAt, DateTime.now()),
    ];
    return InkWell(
      onTap: () => context.go('$basePath/${order.id}'),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
        child: Row(
          children: <Widget>[
            Container(
              width: 40,
              height: 40,
              decoration: const BoxDecoration(color: AppColors.ice, shape: BoxShape.circle),
              child: const Icon(Icons.receipt_long_outlined, size: 20, color: AppColors.blue),
            ),
            const SizedBox(width: AppSpacing.m),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text('#${order.orderNo}  ${order.displayName}', style: text.titleSmall),
                  const SizedBox(height: 2),
                  Text(
                    details.join('  |  '),
                    style: text.bodyMedium?.copyWith(color: AppColors.gray500),
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.s),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: <Widget>[
                Text(formatTaka(order.total), style: text.titleSmall),
                const SizedBox(height: 4),
                StatusBadge(
                  label: OrderStatus.label(order.status),
                  filled: OrderStatus.needsAttention(order.status),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
