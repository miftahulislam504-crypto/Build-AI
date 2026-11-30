import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/couriers/application/courier_providers.dart';
import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// More, Couriers: the five couriers, which ones are connected, and a way in to connect or manage each.
class CouriersScreen extends ConsumerWidget {
  const CouriersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final directory = ref.watch(courierDirectoryProvider);

    return ScreenScaffold(
      title: 'Couriers',
      subtitle: 'Connect a courier, book parcels and follow them',
      children: <Widget>[
        directory.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (error, stack) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load your couriers',
            message: error is CourierException ? error.message : 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(courierDirectoryProvider),
          ),
          data: (data) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              for (final info in data.providers) _CourierTile(info: info, account: data.accountOf(info.provider)),
              const SizedBox(height: AppSpacing.l),
              const InlineNotice.info(
                'Connect a courier once, then book a parcel from any confirmed order. '
                'Your courier login is stored encrypted on our server and never comes back to this app. '
                'Booked parcels are checked with the courier about every 30 minutes; you can also refresh one on its order.',
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _CourierTile extends StatelessWidget {
  const _CourierTile({required this.info, required this.account});

  final CourierProviderInfo info;
  final CourierAccount? account;

  String get _status {
    final a = account;
    if (a == null) return 'Not connected';
    if (a.needsReconnect) return 'Needs reconnecting';
    return a.sandbox ? 'Connected (test server)' : 'Connected';
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final a = account;
    final detail = a?.storeName;

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.s),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.md),
        onTap: () => context.go('/more/couriers/${info.provider}'),
        child: Container(
          padding: const EdgeInsets.all(AppSpacing.l),
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.gray200),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Row(
            children: <Widget>[
              const Icon(Icons.local_shipping_outlined, size: 24),
              const SizedBox(width: AppSpacing.l),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(info.name, style: text.titleMedium),
                    if (detail != null && detail.isNotEmpty)
                      Text('Pickup: $detail', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
                    const SizedBox(height: AppSpacing.xs),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: StatusBadge(label: _status, filled: a != null && a.usable),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right),
            ],
          ),
        ),
      ),
    );
  }
}
