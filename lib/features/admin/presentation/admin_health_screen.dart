import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

const Map<String, String> _partTitles = <String, String>{
  'channels': 'Channels',
  'queue': 'Message queue',
  'ai': 'AI, last 24 hours',
  'billing': 'Billing',
  'courier': 'Courier',
  'security': 'Refused requests, last 24 hours',
};

/// "needs_reconnect" -> "Needs reconnect".
String _words(String key) {
  final spaced = key.replaceAll('_', ' ');
  return spaced.isEmpty ? spaced : '${spaced[0].toUpperCase()}${spaced.substring(1)}';
}

/// What is wrong now and how each part of the system is doing. Read only.
class AdminHealthScreen extends ConsumerWidget {
  const AdminHealthScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'System health',
      subtitle: 'What is wrong now, and counts for each part. No customer data.',
      onBack: () => context.go('/more/admin'),
      children: <Widget>[
        adminAsync<AdminHealth>(
          ref.watch(adminHealthProvider),
          onRetry: () => ref.invalidate(adminHealthProvider),
          builder: (health) {
            final problems = health.problems;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                if (problems == null)
                  const InlineNotice.error('The checks could not run, so a problem may be hidden. Look at the log of the admin function.')
                else if (problems.isEmpty)
                  InlineNotice.info('No problems found. Checked ${dateTimeLabel(health.checkedAt)}.')
                else
                  for (final p in problems)
                    AdminCard(
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            Expanded(child: Text('${_words(p.code)} (${groupDigits(p.count)})', style: text.titleSmall)),
                            StatusBadge(label: p.critical ? 'Critical' : 'Warning', filled: p.critical),
                          ],
                        ),
                        const SizedBox(height: AppSpacing.xs),
                        Text(p.detail, style: text.bodyMedium),
                      ],
                    ),
                const SizedBox(height: AppSpacing.m),
                for (final part in _partTitles.entries)
                  if (health.parts[part.key] case final counts?)
                    AdminCard(
                      children: <Widget>[
                        Text(part.value, style: text.titleSmall),
                        for (final e in counts.entries) KeyValueRow(label: _words(e.key), value: groupDigits(e.value)),
                      ],
                    ),
                AdminCard(
                  children: <Widget>[
                    Text('Database backup', style: text.titleSmall),
                    KeyValueRow(
                      label: 'Last run',
                      value: switch (health.lastBackupOk) { null => 'Never recorded', true => 'Worked', false => 'Failed' },
                    ),
                    KeyValueRow(label: 'Last good one', value: dateTimeLabel(health.lastBackupAt)),
                  ],
                ),
                if (health.usage.isNotEmpty)
                  AdminCard(
                    children: <Widget>[
                      Text('Tokens by shop, last 24 hours', style: text.titleSmall),
                      for (final e in health.usage.entries) KeyValueRow(label: 'Shop ${e.key}', value: groupDigits(e.value)),
                    ],
                  ),
                AppButton(label: 'Check again', style: AppButtonStyle.outlined, onPressed: () => ref.invalidate(adminHealthProvider)),
              ],
            );
          },
        ),
      ],
    );
  }
}
