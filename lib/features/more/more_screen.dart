import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

class MoreScreen extends ConsumerWidget {
  const MoreScreen({super.key});

  /// From this width the tiles sit in two columns.
  static const double _twoColumnsFrom = 640;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // The Admin entry is for the operator only. The server checks again on every call.
    final isAdmin = ref.watch(isAdminProvider).valueOrNull ?? false;
    final items = <MoreDestination>[...MoreDestinations.all, if (isAdmin) MoreDestinations.admin];

    return ScreenScaffold(
      title: 'More',
      children: <Widget>[
        LayoutBuilder(
          builder: (context, box) {
            final twoColumns = box.maxWidth >= _twoColumnsFrom;
            final tileWidth = twoColumns ? (box.maxWidth - AppSpacing.m) / 2 : box.maxWidth;
            return Wrap(
              spacing: AppSpacing.m,
              runSpacing: AppSpacing.m,
              children: <Widget>[
                for (final item in items)
                  SizedBox(width: tileWidth, child: _MoreTile(destination: item)),
              ],
            );
          },
        ),
      ],
    );
  }
}

class _MoreTile extends StatelessWidget {
  const _MoreTile({required this.destination});

  final MoreDestination destination;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;

    return GlassCard(
      onTap: () => context.go(destination.path),
      padding: const EdgeInsets.all(AppSpacing.l),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: AppColors.gray100,
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            child: Icon(destination.icon, size: 22, color: AppColors.blue),
          ),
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
            const Padding(
              padding: EdgeInsets.only(top: 10),
              child: Icon(Icons.chevron_right, color: AppColors.gray500),
            ),
        ],
      ),
    );
  }
}
