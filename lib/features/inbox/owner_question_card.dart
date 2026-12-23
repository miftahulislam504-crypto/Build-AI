import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/ai/data/ai_repository.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// One question from the AI agent. Open questions can be answered or dismissed in place.
class OwnerQuestionCard extends ConsumerStatefulWidget {
  const OwnerQuestionCard({super.key, required this.question});

  final OwnerQuestion question;

  @override
  ConsumerState<OwnerQuestionCard> createState() => _OwnerQuestionCardState();
}

class _OwnerQuestionCardState extends ConsumerState<OwnerQuestionCard> {
  final TextEditingController _answer = TextEditingController();
  bool _answering = false;
  bool _remember = true;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _answer.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final text = _answer.text.trim();
    if (text.isEmpty) {
      setState(() => _error = 'Write an answer first.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final outcome = await ref.read(aiRepositoryProvider).answerQuestion(
            questionId: widget.question.id,
            answer: text,
            remember: _remember && widget.question.canRemember,
          );
      if (!mounted) return;
      setState(() {
        _busy = false;
        if (outcome.isAnswered) {
          _answering = false;
        } else {
          _error = outcome.problemText;
        }
      });
    } on AiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = 'Could not send the answer. Check your connection and try again.';
        });
      }
    }
  }

  Future<void> _dismiss() async {
    final confirmed = await confirmDialog(
      context,
      title: 'Dismiss this question?',
      message: 'The customer will not get a reply from the AI about it.',
      confirmLabel: 'Dismiss',
    );
    if (!confirmed || !mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(aiRepositoryProvider).dismissQuestion(widget.question.id);
      if (mounted) setState(() => _busy = false);
    } on AiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = 'Could not dismiss. Try again.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = widget.question;
    final text = Theme.of(context).textTheme;
    final when = timeAgo(q.createdAt, DateTime.now());

    final String badge;
    switch (q.status) {
      case 'answered':
        badge = 'Answered';
      case 'expired':
        badge = 'Expired';
      case 'dismissed':
        badge = 'Dismissed';
      default:
        badge = q.reasonLabel;
    }

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: AppSpacing.m),
      padding: const EdgeInsets.all(AppSpacing.l),
      decoration: BoxDecoration(
        border: Border.all(color: q.isOpen ? AppColors.black : AppColors.gray200),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              StatusBadge(label: badge, filled: q.isOpen),
              const Spacer(),
              Text(when, style: text.labelSmall?.copyWith(color: AppColors.gray500)),
            ],
          ),
          const SizedBox(height: AppSpacing.s),
          Text(q.question, style: q.isOpen ? text.titleSmall : text.bodyMedium),
          if (q.customerMessage != null && q.customerMessage!.trim().isNotEmpty) ...<Widget>[
            const SizedBox(height: AppSpacing.xs),
            Text(
              'Customer wrote: ${q.customerMessage}',
              style: text.bodyMedium?.copyWith(color: AppColors.gray500),
            ),
          ],
          if (q.status == 'answered' && q.answer != null) ...<Widget>[
            const SizedBox(height: AppSpacing.xs),
            Text('Your answer: ${q.answer}', style: text.bodyMedium?.copyWith(color: AppColors.gray700)),
          ],
          if (q.status == 'expired') ...<Widget>[
            const SizedBox(height: AppSpacing.xs),
            Text(
              'The reply window passed. Write to the customer directly.',
              style: text.bodyMedium?.copyWith(color: AppColors.gray700),
            ),
          ],
          if (q.isOpen && q.reason == 'order_review') ...<Widget>[
            const SizedBox(height: AppSpacing.xs),
            Text(
              'Open the order to approve or reject it. You can also answer here to write to the customer.',
              style: text.bodyMedium?.copyWith(color: AppColors.gray500),
            ),
            if (q.orderId != null) ...<Widget>[
              const SizedBox(height: AppSpacing.s),
              Align(
                alignment: Alignment.centerLeft,
                child: AppButton(
                  label: 'Open order',
                  icon: Icons.receipt_long_outlined,
                  style: AppButtonStyle.outlined,
                  onPressed: () => context.go('/orders/${q.orderId}'),
                ),
              ),
            ],
          ],
          if (q.isOpen) ...<Widget>[
            const SizedBox(height: AppSpacing.m),
            if (!_answering)
              Row(
                children: <Widget>[
                  AppButton(
                    label: 'Answer',
                    onPressed: _busy ? null : () => setState(() => _answering = true),
                  ),
                  const SizedBox(width: AppSpacing.s),
                  AppButton(
                    label: 'Dismiss',
                    style: AppButtonStyle.text,
                    loading: _busy,
                    onPressed: _dismiss,
                  ),
                ],
              )
            else ...<Widget>[
              TextField(
                controller: _answer,
                enabled: !_busy,
                minLines: 2,
                maxLines: 5,
                maxLength: 1000,
                decoration: const InputDecoration(
                  hintText: 'Your answer in one line. The AI writes it to the customer.',
                ),
              ),
              if (q.canRemember)
                // Read as one control: the box and what it does.
                MergeSemantics(
                  child: Row(
                    children: <Widget>[
                      Checkbox(
                        value: _remember,
                        onChanged: _busy ? null : (v) => setState(() => _remember = v ?? true),
                      ),
                      Expanded(
                        child: Text('Remember this answer for next time', style: text.bodyMedium),
                      ),
                    ],
                  ),
                ),
              const SizedBox(height: AppSpacing.s),
              Row(
                children: <Widget>[
                  AppButton(label: 'Send answer', loading: _busy, onPressed: _send),
                  const SizedBox(width: AppSpacing.s),
                  AppButton(
                    label: 'Cancel',
                    style: AppButtonStyle.text,
                    onPressed: _busy ? null : () => setState(() => _answering = false),
                  ),
                ],
              ),
            ],
            if (_error != null) ...<Widget>[
              const SizedBox(height: AppSpacing.m),
              InlineNotice.error(_error!),
            ],
          ],
        ],
      ),
    );
  }
}
