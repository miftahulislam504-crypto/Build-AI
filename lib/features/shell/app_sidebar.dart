import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Wide-screen navigation, placed on the right. The selected item is a filled black block.
class AppSidebar extends StatelessWidget {
  const AppSidebar({
    super.key,
    required this.currentIndex,
    required this.onSelect,
    this.email,
  });

  final int currentIndex;
  final ValueChanged<int> onSelect;
  final String? email;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    const items = AppDestinations.primary;

    return SizedBox(
      width: AppLayout.sidebarWidth,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.l),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Padding(
                padding: const EdgeInsets.fromLTRB(AppSpacing.m, AppSpacing.s, AppSpacing.m, AppSpacing.xl),
                child: Text('Build AI', style: text.titleLarge),
              ),
              for (var i = 0; i < items.length; i++)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.xs),
                  child: _SidebarItem(
                    destination: items[i],
                    selected: i == currentIndex,
                    onTap: () => onSelect(i),
                  ),
                ),
              const Spacer(),
              if (email != null)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.m),
                  child: Text(
                    email!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodySmall,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SidebarItem extends StatelessWidget {
  const _SidebarItem({
    required this.destination,
    required this.selected,
    required this.onTap,
  });

  final AppDestination destination;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final label = Theme.of(context).textTheme.labelLarge;
    final color = selected ? AppColors.white : AppColors.black;

    return Semantics(
      selected: selected,
      child: Material(
        color: selected ? AppColors.black : const Color(0x00000000),
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.m, vertical: 10),
            child: Row(
              children: <Widget>[
                Icon(destination.icon, size: 20, color: color),
                const SizedBox(width: AppSpacing.m),
                Text(destination.label, style: label?.copyWith(color: color)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
