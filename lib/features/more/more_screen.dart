import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

class MoreScreen extends ConsumerWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // The Admin entry is for the operator only. The server checks again on every call.
    final isAdmin = ref.watch(isAdminProvider).valueOrNull ?? false;
    final items = <MoreDestination>[...MoreDestinations.all, if (isAdmin) MoreDestinations.admin];

    return ScreenScaffold(
      title: 'More',
      children: <Widget>[
        for (var i = 0; i < items.length; i++) ...<Widget>[
          if (i > 0) const Divider(),
          _MoreRow(destination: items[i]),
        ],
      ],
    );
  }
}

class _MoreRow extends StatelessWidget {
  const _MoreRow({required this.destination});

  final MoreDestination destination;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;

    return InkWell(
      onTap: () => context.go(destination.path),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.l),
        child: Row(
          children: <Widget>[
            Icon(destination.icon, size: 24),
            const SizedBox(width: AppSpacing.l),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(destination.title, style: text.titleMedium),
                  const SizedBox(height: 2),
                  Text(
                    destination.description,
                    style: text.bodyMedium?.copyWith(color: AppColors.gray500),
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.m),
            if (!destination.available)
              const StatusBadge(label: 'Coming soon')
            else
              const Icon(Icons.chevron_right),
          ],
        ),
      ),
    );
  }
}
