import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// What the AI did, turn by turn: the tools that ran, the checks that failed, the tokens. It holds no
/// customer message and no phone number, because the trace is stored without them.
class AdminTraceScreen extends ConsumerStatefulWidget {
  const AdminTraceScreen({super.key});

  @override
  ConsumerState<AdminTraceScreen> createState() => _AdminTraceScreenState();
}

class _AdminTraceScreenState extends ConsumerState<AdminTraceScreen> {
  /// An empty text means every status.
  static const List<String> _filters = <String>['', 'error', 'fallback_owner', 'limit_reached', 'skipped', 'replied'];
  String _filter = '';

  String _label(String status) => status.isEmpty ? 'All' : status.replaceAll('_', ' ');

  @override
  Widget build(BuildContext context) {
    final trace = ref.watch(adminTraceProvider(_filter));
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'AI trace',
      subtitle: 'The latest 50 turns. No messages, only what the AI did.',
      onBack: () => context.go('/more/admin'),
      children: <Widget>[
        adminAsync<AdminTrace>(
          trace,
          onRetry: () => ref.invalidate(adminTraceProvider(_filter)),
          builder: (t) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('Last 24 hours', style: text.titleSmall),
              const SizedBox(height: AppSpacing.xs),
              Text(
                t.summary.isEmpty ? 'No AI turns.' : t.summary.entries.map((e) => '${_label(e.key)}: ${groupDigits(e.value)}').join(', '),
                style: text.bodyMedium,
              ),
              const SizedBox(height: AppSpacing.l),
              ChoiceGroup<String>(options: _filters, selected: _filter, labelOf: _label, onChanged: (f) => setState(() => _filter = f)),
              const SizedBox(height: AppSpacing.l),
              if (t.runs.isEmpty)
                const EmptyState(title: 'Nothing here', message: 'No AI turns with this status.')
              else
                for (final r in t.runs)
                  AdminCard(
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(child: Text('${r.channel}  ${dateTimeLabel(r.createdAt)}', style: text.titleSmall)),
                          StatusBadge(label: _label(r.status), filled: r.status == 'error'),
                        ],
                      ),
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        'Tools: ${r.tools.isEmpty ? 'none' : r.tools.join(', ')}',
                        style: text.bodyMedium,
                      ),
                      if (r.guardFailures.isNotEmpty) Text('Checks that failed: ${r.guardFailures.join(', ')}', style: text.bodyMedium),
                      Text(
                        '${r.llmCalls} model calls, ${groupDigits(r.inputTokens)} in, ${groupDigits(r.outputTokens)} out'
                        '${r.latencyMs == null ? '' : ', ${r.latencyMs} ms'}${r.model == null ? '' : ', ${r.model}'}',
                        style: text.bodySmall?.copyWith(color: AppColors.gray500),
                      ),
                      Text('Shop ${r.shopId}', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
                    ],
                  ),
            ],
          ),
        ),
      ],
    );
  }
}
