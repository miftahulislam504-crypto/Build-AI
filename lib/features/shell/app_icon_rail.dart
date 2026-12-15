import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';

/// Wide-screen rail on the left: the More options as icons only. Hover or long-press shows the name.
class AppIconRail extends StatelessWidget {
  const AppIconRail({
    super.key,
    required this.items,
    required this.location,
    required this.onSelect,
    required this.onMore,
  });

  final List<MoreDestination> items;

  /// The current path, to mark the open option.
  final String location;
  final ValueChanged<MoreDestination> onSelect;
  final VoidCallback onMore;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(AppSpacing.m, AppSpacing.m, 0, AppSpacing.m),
        child: SingleChildScrollView(
          child: GlassCard(
            strong: true,
            radius: AppRadius.xl,
            padding: const EdgeInsets.symmetric(vertical: AppSpacing.m, horizontal: AppSpacing.s),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                _RailButton(
                  label: 'More',
                  icon: Icons.apps_outlined,
                  selected: location == '/more',
                  onTap: onMore,
                ),
                const SizedBox(height: AppSpacing.xs),
                Container(width: 24, height: 1, color: AppColors.ice),
                const SizedBox(height: AppSpacing.xs),
                for (final item in items)
                  _RailButton(
                    label: item.title,
                    icon: item.icon,
                    selected: location == item.path || location.startsWith('${item.path}/'),
                    dim: !item.available,
                    onTap: () => onSelect(item),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _RailButton extends StatelessWidget {
  const _RailButton({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
    this.dim = false,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final bool dim;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Tooltip(
        message: dim ? '$label (coming soon)' : label,
        child: Semantics(
          button: true,
          selected: selected,
          label: label,
          child: Material(
            color: selected ? AppColors.ice : Colors.transparent,
            shape: const CircleBorder(),
            child: InkWell(
              onTap: onTap,
              customBorder: const CircleBorder(),
              child: SizedBox(
                width: 48,
                height: 48,
                child: Icon(
                  icon,
                  size: 22,
                  color: selected
                      ? AppColors.blue
                      : (dim ? AppColors.gray300 : AppColors.gray700),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
