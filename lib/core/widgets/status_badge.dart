import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Status as text: filled black for the active state, outline for everything else.
class StatusBadge extends StatelessWidget {
  const StatusBadge({super.key, required this.label, this.filled = false});

  final String label;
  final bool filled;

  @override
  Widget build(BuildContext context) {
    final labelStyle = Theme.of(context).textTheme.labelSmall;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: filled ? AppColors.black : AppColors.white,
        border: Border.all(color: filled ? AppColors.black : AppColors.gray500),
        borderRadius: BorderRadius.circular(AppRadius.sm),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
        child: Text(
          label,
          style: labelStyle?.copyWith(
            fontWeight: FontWeight.w600,
            color: filled ? AppColors.white : AppColors.gray700,
          ),
        ),
      ),
    );
  }
}
