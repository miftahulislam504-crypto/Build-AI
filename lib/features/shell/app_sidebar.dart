import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:build_ai/features/billing/presentation/upgrade_card.dart';
import 'package:flutter/material.dart';

/// Wide-screen navigation on the left: brand, the five destinations, a plans card and the account.
class AppSidebar extends StatelessWidget {
  const AppSidebar({
    super.key,
    required this.currentIndex,
    required this.onSelect,
    required this.onPlans,
    required this.onAccount,
    required this.status,
    this.email,
  });

  final int currentIndex;
  final ValueChanged<int> onSelect;
  final VoidCallback onPlans;
  final VoidCallback onAccount;
  final PlanStatus status;
  final String? email;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    const items = AppDestinations.primary;
    final initial = (email != null && email!.isNotEmpty) ? email![0].toUpperCase() : '?';

    return SizedBox(
      width: AppLayout.sidebarWidth,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.m),
          child: GlassCard(
            strong: true,
            radius: AppRadius.xl,
            padding: const EdgeInsets.all(AppSpacing.l),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: <Color>[AppColors.blue, AppColors.blueSoft],
                        ),
                        borderRadius: BorderRadius.circular(AppRadius.md),
                      ),
                      child: const Icon(Icons.auto_awesome, size: 20, color: AppColors.white),
                    ),
                    const SizedBox(width: AppSpacing.m),
                    Expanded(child: Text('EZ Sales AI', style: text.titleMedium)),
                  ],
                ),
                const SizedBox(height: AppSpacing.xl),
                for (var i = 0; i < items.length; i++)
                  _SideItem(
                    destination: items[i],
                    selected: i == currentIndex,
                    onTap: () => onSelect(i),
                  ),
                const Spacer(),
                UpgradeCard(status: status, onTap: onPlans),
                const SizedBox(height: AppSpacing.m),
                InkWell(
                  onTap: onAccount,
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: Padding(
                    padding: const EdgeInsets.all(AppSpacing.s),
                    child: Row(
                      children: <Widget>[
                        CircleAvatar(
                          radius: 16,
                          backgroundColor: AppColors.ice,
                          child: Text(initial, style: text.labelLarge),
                        ),
                        const SizedBox(width: AppSpacing.m),
                        Expanded(
                          child: Text(
                            email ?? 'Account',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodySmall,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SideItem extends StatelessWidget {
  const _SideItem({required this.destination, required this.selected, required this.onTap});

  final AppDestination destination;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.xs),
      child: Semantics(
        button: true,
        selected: selected,
        child: Material(
          color: selected ? AppColors.ice : Colors.transparent,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(AppRadius.md),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.m),
              child: Row(
                children: <Widget>[
                  Icon(
                    destination.icon,
                    size: 22,
                    color: selected ? AppColors.blue : AppColors.gray500,
                  ),
                  const SizedBox(width: AppSpacing.m),
                  Text(
                    destination.label,
                    style: text.labelLarge?.copyWith(
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                      color: selected ? AppColors.navy : AppColors.gray700,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
