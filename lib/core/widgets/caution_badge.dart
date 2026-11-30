import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// A small outline "Caution" tag shown next to a customer the owner marked. Text only, no colour.
class CautionBadge extends StatelessWidget {
  const CautionBadge({super.key});

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.labelSmall;
    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.black, width: 1.5),
        borderRadius: BorderRadius.circular(AppRadius.sm),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
        child: Text('Caution', style: style?.copyWith(fontWeight: FontWeight.w700, color: AppColors.black)),
      ),
    );
  }
}
