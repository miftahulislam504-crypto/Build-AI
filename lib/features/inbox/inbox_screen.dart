import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/inbox/owner_question_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class InboxScreen extends ConsumerWidget {
  const InboxScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final questions = ref.watch(ownerQuestionsProvider);

    return ScreenScaffold(
      title: 'Inbox',
      subtitle: 'Questions from your AI agent and orders to review',
      children: <Widget>[
        questions.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (error, stack) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load your Inbox',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(ownerQuestionsProvider),
          ),
          data: (list) {
            final open = list.where((q) => q.isOpen).toList();
            final earlier = list.where((q) => !q.isOpen).take(20).toList();
            if (list.isEmpty) {
              return const EmptyState(
                icon: Icons.inbox_outlined,
                title: 'No questions yet',
                message: 'When your AI agent needs your help, the question will appear here.',
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                if (open.isEmpty)
                  const EmptyState(
                    icon: Icons.check,
                    title: 'Nothing waiting for you',
                    message: 'Your AI agent has no open questions.',
                  )
                else ...<Widget>[
                  Text('Needs your answer (${open.length})', style: text.titleSmall),
                  const SizedBox(height: AppSpacing.s),
                  for (final q in open) OwnerQuestionCard(key: ValueKey<String>(q.id), question: q),
                ],
                if (earlier.isNotEmpty) ...<Widget>[
                  const SizedBox(height: AppSpacing.l),
                  Text('Earlier', style: text.titleSmall),
                  const SizedBox(height: AppSpacing.s),
                  for (final q in earlier) OwnerQuestionCard(key: ValueKey<String>(q.id), question: q),
                ],
              ],
            );
          },
        ),
      ],
    );
  }
}
