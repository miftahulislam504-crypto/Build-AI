import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/content/application/content_providers.dart';
import 'package:build_ai/features/content/domain/content.dart';
import 'package:build_ai/features/content/presentation/draft_view.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

String _date(DateTime? when) {
  if (when == null) return '';
  const months = <String>['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${when.day} ${months[when.month - 1]} ${when.year}';
}

/// Earlier drafts. Opening one is free; deleting one does not give its credit back.
class ContentHistoryScreen extends ConsumerStatefulWidget {
  const ContentHistoryScreen({super.key});

  @override
  ConsumerState<ContentHistoryScreen> createState() => _ContentHistoryScreenState();
}

class _ContentHistoryScreenState extends ConsumerState<ContentHistoryScreen> {
  String? _open;
  String? _error;

  Future<void> _delete(ContentDraft draft) async {
    final sure = await confirmDialog(
      context,
      title: 'Delete this draft?',
      message: 'It is removed from your history. The credit it used is not given back.',
      confirmLabel: 'Delete',
    );
    if (!sure) return;
    try {
      await ref.read(contentRepositoryProvider).deleteDraft(draft.id);
      if (!mounted) return;
      setState(() {
        _open = null;
        _error = null;
      });
      ref.invalidate(contentHistoryProvider);
    } catch (_) {
      if (mounted) setState(() => _error = 'The draft could not be deleted. Try again.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final history = ref.watch(contentHistoryProvider);

    return ScreenScaffold(
      title: 'Content history',
      subtitle: 'Open an earlier draft for free',
      onBack: () => context.go('/more/content'),
      backLabel: 'Content',
      children: <Widget>[
        if (_error != null) ...<Widget>[InlineNotice.error(_error!), const SizedBox(height: AppSpacing.m)],
        history.when(
          loading: () => const Center(child: Padding(padding: EdgeInsets.all(AppSpacing.xl), child: CircularProgressIndicator())),
          error: (_, __) => EmptyState(
            title: 'History could not be loaded',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(contentHistoryProvider),
          ),
          data: (drafts) {
            if (drafts.isEmpty) {
              return const EmptyState(title: 'No drafts yet', message: 'Posts you write appear here.');
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                for (final draft in drafts) ...<Widget>[
                  InkWell(
                    onTap: () => setState(() => _open = _open == draft.id ? null : draft.id),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
                      child: Row(
                        children: <Widget>[
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                Text(draft.title.isEmpty ? 'Untitled' : draft.title, style: text.titleSmall),
                                Text(
                                  '${ContentKind.label(draft.kind)}, ${ContentLanguage.label(draft.language)}, ${_date(draft.createdAt)}',
                                  style: text.bodySmall?.copyWith(color: AppColors.gray500),
                                ),
                              ],
                            ),
                          ),
                          Icon(_open == draft.id ? Icons.expand_less : Icons.expand_more),
                        ],
                      ),
                    ),
                  ),
                  if (_open == draft.id) ...<Widget>[
                    DraftView(draft: draft),
                    AppButton(label: 'Delete this draft', icon: Icons.delete_outline, style: AppButtonStyle.text, onPressed: () => _delete(draft)),
                    const SizedBox(height: AppSpacing.m),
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
