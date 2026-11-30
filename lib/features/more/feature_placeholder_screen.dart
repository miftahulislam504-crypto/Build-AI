import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

/// Shown for More sections that are not built yet.
class FeaturePlaceholderScreen extends StatelessWidget {
  const FeaturePlaceholderScreen({super.key, required this.destination});

  final MoreDestination destination;

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: destination.title,
      subtitle: destination.description,
      onBack: () => context.go('/more'),
      backLabel: 'More',
      children: <Widget>[
        EmptyState(
          icon: destination.icon,
          title: 'Not available yet',
          message: 'This section is being built and will appear in an upcoming update.',
          actionLabel: 'Back to More',
          onAction: () => context.go('/more'),
        ),
      ],
    );
  }
}
