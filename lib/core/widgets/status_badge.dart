import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Status as text: filled deep blue for the active state, a soft outline for everything else.
class StatusBadge extends StatelessWidget {
  const StatusBadge({super.key, required this.label, this.filled = false});

  final String label;
  final bool filled;

  @override
  Widget build(BuildContext context) {
    final labelStyle = Theme.of(context).textTheme.labelSmall;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: filled ? AppColors.navy : AppColors.glassFillStrong,
        border: Border.all(color: filled ? AppColors.navy : AppColors.gray300),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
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
