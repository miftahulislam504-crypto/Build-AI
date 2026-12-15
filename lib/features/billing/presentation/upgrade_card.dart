import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:flutter/material.dart';

/// The plan option: always visible, and worded for where the shop stands. It opens the billing
/// screen, which says where plans are bought (no price or store link is shown here).
class UpgradeCard extends StatelessWidget {
  const UpgradeCard({super.key, required this.status, required this.onTap});

  final PlanStatus status;
  final VoidCallback onTap;

  (String, String, String) get _words {
    switch (status.state) {
      case PlanState.none:
        return ('Choose a plan', 'Pick a plan so your AI agent can start replying.', 'Choose a plan');
      case PlanState.ended:
        return ('Renew your plan', 'Your plan has ended. Renew to keep replies going.', 'Renew now');
      case PlanState.endingSoon:
        return ('Plan ending soon', 'Renew early so there is no gap.', 'Renew now');
      case PlanState.active:
        return ('Upgrade your plan', 'Unlock higher limits and more messages.', 'Upgrade now');
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final (title, message, button) = _words;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.l),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: <Color>[AppColors.ice, AppColors.mist],
        ),
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(color: AppColors.sky.withValues(alpha: 0.6)),
      ),
      child: Column(
        children: <Widget>[
          const Icon(Icons.auto_awesome, size: 28, color: AppColors.blue),
          const SizedBox(height: AppSpacing.s),
          Text(title, textAlign: TextAlign.center, style: text.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          Text(
            message,
            textAlign: TextAlign.center,
            style: text.bodySmall?.copyWith(color: AppColors.gray700),
          ),
          const SizedBox(height: AppSpacing.m),
          AppButton(label: button, icon: Icons.arrow_forward, expand: true, onPressed: onTap),
        ],
      ),
    );
  }
}
