import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/caution_badge.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/customers/application/customer_providers.dart';
import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Everyone who has ordered, with their history. Customers are added by orders.
class CustomersScreen extends ConsumerStatefulWidget {
  const CustomersScreen({super.key});

  @override
  ConsumerState<CustomersScreen> createState() => _CustomersScreenState();
}

class _CustomersScreenState extends ConsumerState<CustomersScreen> {
  String? _notice;

  Future<void> _export(List<Customer> customers) async {
    await Clipboard.setData(ClipboardData(text: customersToCsv(customers)));
    if (mounted) {
      setState(() => _notice = 'CSV copied. Paste it into a spreadsheet or a text file named customers.csv.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(customersProvider);
    final query = ref.watch(customerSearchProvider);
    final cautionOnly = ref.watch(customerCautionOnlyProvider);

    return ScreenScaffold(
      title: 'My customers',
      subtitle: 'Their orders, what they spent, and a caution mark for you',
      onBack: () => context.go('/more'),
      backLabel: 'More',
      children: <Widget>[
        TextField(
          onChanged: (v) => ref.read(customerSearchProvider.notifier).state = v,
          decoration: appInputDecoration(
            label: 'Search customers',
            hint: 'Name or phone',
            suffixIcon: const Icon(Icons.search),
          ),
        ),
        const SizedBox(height: AppSpacing.m),
        Row(
          children: <Widget>[
            Expanded(
              child: ChoiceGroup<bool>(
                options: const <bool>[false, true],
                selected: cautionOnly,
                onChanged: (v) => ref.read(customerCautionOnlyProvider.notifier).state = v,
                labelOf: (v) => v ? 'Caution only' : 'Everyone',
              ),
            ),
            AppButton(
              label: 'Export CSV',
              icon: Icons.file_download_outlined,
              style: AppButtonStyle.outlined,
              onPressed: async.valueOrNull == null || async.valueOrNull!.isEmpty
                  ? null
                  : () => _export(async.valueOrNull!),
            ),
          ],
        ),
        if (_notice != null) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          InlineNotice.info(_notice!),
        ],
        const SizedBox(height: AppSpacing.l),
        async.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (_, __) => Column(
            children: <Widget>[
              const InlineNotice.error('Could not load your customers. Check your connection.'),
              const SizedBox(height: AppSpacing.m),
              AppButton(
                label: 'Try again',
                style: AppButtonStyle.outlined,
                onPressed: () => ref.invalidate(customersProvider),
              ),
            ],
          ),
          data: (all) {
            if (all.isEmpty) {
              return const EmptyState(
                title: 'No customers yet',
                message: 'Customers appear here after their first order.',
                icon: Icons.people_outline,
              );
            }
            final shown = <Customer>[
              for (final c in all)
                if ((!cautionOnly || c.needsCaution) && c.matchesSearch(query)) c,
            ];
            if (shown.isEmpty) {
              return const EmptyState(title: 'No matching customers', message: 'Try a different search.');
            }
            return GlassCard(
  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
  child: Column(
    children: <Widget>[
      for (var i = 0; i < shown.length; i++) ...<Widget>[
        if (i > 0) const Divider(),
        _CustomerTile(customer: shown[i]),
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

class _CustomerTile extends StatelessWidget {
  const _CustomerTile({required this.customer});

  final Customer customer;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final details = <String>[
      if (customer.phone != null && customer.phone!.isNotEmpty) customer.phone!,
      '${customer.ordersCount} order${customer.ordersCount == 1 ? '' : 's'}',
      formatTaka(customer.totalSpent),
    ];
    return InkWell(
      onTap: () => context.go('/more/customers/${customer.id}'),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
        child: Row(
          children: <Widget>[
            CircleAvatar(
              radius: 20,
              backgroundColor: AppColors.ice,
              child: Text(
                customer.displayName.isEmpty ? '?' : customer.displayName.substring(0, 1).toUpperCase(),
                style: text.labelLarge,
              ),
            ),
            const SizedBox(width: AppSpacing.m),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(customer.displayName, style: text.titleSmall),
                  const SizedBox(height: 2),
                  Text(details.join('  |  '), style: text.bodyMedium?.copyWith(color: AppColors.gray500)),
                ],
              ),
            ),
            if (customer.hasBlockedChat) ...<Widget>[
              const SizedBox(width: AppSpacing.s),
              const StatusBadge(label: 'Blocked'),
            ],
            if (customer.needsCaution) ...<Widget>[
              const SizedBox(width: AppSpacing.s),
              const CautionBadge(),
            ],
          ],
        ),
      ),
    );
  }
}
