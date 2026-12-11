import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:flutter/material.dart';

/// A deep-blue glass card on Home that sends the owner to Plan and billing. Shown only when there is
/// no plan, or the plan ends soon or has ended.
class PlanBanner extends StatelessWidget {
  const PlanBanner({super.key, required this.status, required this.onTap});

  final PlanStatus status;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final banner = status.banner;
    if (banner == null) return const SizedBox.shrink();

    final text = Theme.of(context).textTheme;

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.xl),
      child: GlassCard(
        radius: AppRadius.lg,
        padding: const EdgeInsets.all(AppSpacing.l),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: <Color>[AppColors.navy, AppColors.blue],
        ),
        child: Wrap(
          spacing: AppSpacing.l,
          runSpacing: AppSpacing.m,
          crossAxisAlignment: WrapCrossAlignment.center,
          alignment: WrapAlignment.spaceBetween,
          children: <Widget>[
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 520),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(banner.title, style: text.titleMedium?.copyWith(color: AppColors.white)),
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    banner.message,
                    style: text.bodyMedium?.copyWith(color: AppColors.white.withValues(alpha: 0.85)),
                  ),
                ],
              ),
            ),
            FilledButton(
              onPressed: onTap,
              style: FilledButton.styleFrom(
                backgroundColor: AppColors.white,
                foregroundColor: AppColors.navy,
              ),
              child: Text(banner.action),
            ),
          ],
        ),
      ),
    );
  }
}
