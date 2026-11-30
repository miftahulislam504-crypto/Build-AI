import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:flutter/material.dart';

/// Plain text and at most one button, used for empty and not-available states.
class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.title,
    required this.message,
    this.icon,
    this.actionLabel,
    this.onAction,
  });

  final String title;
  final String message;
  final IconData? icon;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final hasAction = actionLabel != null && onAction != null;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.xl),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.gray200),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          if (icon != null) ...<Widget>[
            Icon(icon, size: 28),
            const SizedBox(height: AppSpacing.m),
          ],
          Text(title, style: text.titleMedium),
          const SizedBox(height: AppSpacing.xs),
          Text(message, style: text.bodyMedium?.copyWith(color: AppColors.gray700)),
          if (hasAction) ...<Widget>[
            const SizedBox(height: AppSpacing.l),
            AppButton(
              label: actionLabel!,
              onPressed: onAction,
              style: AppButtonStyle.outlined,
            ),
          ],
        ],
      ),
    );
  }
}
