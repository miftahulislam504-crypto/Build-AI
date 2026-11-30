import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/ad_plan/application/ad_plan_providers.dart';
import 'package:build_ai/features/ad_plan/domain/ad_plan.dart';
import 'package:build_ai/features/ad_plan/presentation/ad_plan_view.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

String _date(DateTime? when) {
  if (when == null) return '';
  const months = <String>['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${when.day} ${months[when.month - 1]} ${when.year}';
}

/// Earlier plans. Opening one is free; deleting one does not give its credit back.
class AdPlanHistoryScreen extends ConsumerStatefulWidget {
  const AdPlanHistoryScreen({super.key});

  @override
  ConsumerState<AdPlanHistoryScreen> createState() => _AdPlanHistoryScreenState();
}

class _AdPlanHistoryScreenState extends ConsumerState<AdPlanHistoryScreen> {
  String? _open;
  String? _error;

  Future<void> _delete(AdPlan plan) async {
    final sure = await confirmDialog(
      context,
      title: 'Delete this plan?',
      message: 'It is removed from your history. The credit it used is not given back.',
      confirmLabel: 'Delete',
    );
    if (!sure) return;
    try {
      await ref.read(adPlanRepositoryProvider).delete(plan.id);
      if (!mounted) return;
      setState(() {
        _open = null;
        _error = null;
      });
      ref.invalidate(adPlanHistoryProvider);
    } catch (_) {
      if (mounted) setState(() => _error = 'The plan could not be deleted. Try again.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final history = ref.watch(adPlanHistoryProvider);

    return ScreenScaffold(
      title: 'Ad plan history',
      subtitle: 'Open an earlier plan for free',
      onBack: () => context.go('/more/ad-plan'),
      backLabel: 'Ad plan',
      children: <Widget>[
        if (_error != null) ...<Widget>[InlineNotice.error(_error!), const SizedBox(height: AppSpacing.m)],
        history.when(
          loading: () => const Center(child: Padding(padding: EdgeInsets.all(AppSpacing.xl), child: CircularProgressIndicator())),
          error: (_, __) => EmptyState(
            title: 'History could not be loaded',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(adPlanHistoryProvider),
          ),
          data: (plans) {
            if (plans.isEmpty) {
              return const EmptyState(title: 'No plans yet', message: 'Plans you make appear here.');
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                for (final plan in plans) ...<Widget>[
                  InkWell(
                    onTap: plan.isRunning ? null : () => setState(() => _open = _open == plan.id ? null : plan.id),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
                      child: Row(
                        children: <Widget>[
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                Text(plan.title.isEmpty ? 'Untitled' : plan.title, style: text.titleSmall),
                                Text(
                                  '${AdPlanGoal.label(plan.goal)}, ${_date(plan.createdAt)}',
                                  style: text.bodySmall?.copyWith(color: AppColors.gray500),
                                ),
                              ],
                            ),
                          ),
                          if (plan.isRunning)
                            const StatusBadge(label: 'Writing')
                          else if (plan.isFailed)
                            const StatusBadge(label: 'Not made')
                          else
                            Icon(_open == plan.id ? Icons.expand_less : Icons.expand_more),
                        ],
                      ),
                    ),
                  ),
                  if (_open == plan.id && plan.isDone) ...<Widget>[
                    AdPlanView(plan: plan),
                    AppButton(label: 'Delete this plan', icon: Icons.delete_outline, style: AppButtonStyle.text, onPressed: () => _delete(plan)),
                    const SizedBox(height: AppSpacing.m),
                  ],
                  if (plan.isFailed) ...<Widget>[
                    Text(plan.failureMessage, style: text.bodySmall?.copyWith(color: AppColors.gray500)),
                    AppButton(label: 'Delete', icon: Icons.delete_outline, style: AppButtonStyle.text, onPressed: () => _delete(plan)),
                  ],
                  const Divider(height: 1),
                ],
              ],
            );
          },
        ),
      ],
    );
  }
}
