import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';

/// Phone navigation: a floating glass bar. The selected item sits on a deep-blue pill that slides
/// to the next destination.
class AppBottomNav extends StatelessWidget {
  const AppBottomNav({
    super.key,
    required this.currentIndex,
    required this.onSelect,
  });

  final int currentIndex;
  final ValueChanged<int> onSelect;

  static const double _height = 56;

  @override
  Widget build(BuildContext context) {
    const items = AppDestinations.primary;

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(AppSpacing.m, AppSpacing.xs, AppSpacing.m, AppSpacing.s),
        child: GlassCard(
          radius: AppRadius.xl,
          strong: true,
          padding: const EdgeInsets.all(5),
          child: LayoutBuilder(
            builder: (context, box) {
              final itemWidth = box.maxWidth / items.length;
              return SizedBox(
                height: _height,
                child: Stack(
                  children: <Widget>[
                    AnimatedPositioned(
                      duration: AppMotion.smooth,
                      curve: AppMotion.curve,
                      left: itemWidth * currentIndex,
                      top: 0,
                      width: itemWidth,
                      height: _height,
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: const LinearGradient(
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                            colors: <Color>[AppColors.navy, AppColors.blue],
                          ),
                          borderRadius: BorderRadius.circular(AppRadius.lg),
                          boxShadow: <BoxShadow>[
                            BoxShadow(
                              color: AppColors.blue.withValues(alpha: 0.30),
                              blurRadius: 14,
                              offset: const Offset(0, 5),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Row(
                      children: <Widget>[
                        for (var i = 0; i < items.length; i++)
                          Expanded(
                            child: _NavItem(
                              destination: items[i],
                              selected: i == currentIndex,
                              onTap: () => onSelect(i),
                            ),
                          ),
                      ],
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

class _NavItem extends StatelessWidget {
  const _NavItem({
    required this.destination,
    required this.selected,
    required this.onTap,
  });

  final AppDestination destination;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final label = Theme.of(context).textTheme.labelSmall;

    return Semantics(
      button: true,
      selected: selected,
      label: destination.label,
      excludeSemantics: true,
      child: InkResponse(
        onTap: onTap,
        containedInkWell: true,
        highlightShape: BoxShape.rectangle,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        child: TweenAnimationBuilder<Color?>(
          tween: ColorTween(end: selected ? AppColors.white : AppColors.gray500),
          duration: AppMotion.smooth,
          curve: AppMotion.curve,
          builder: (context, color, _) {
            return Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                Icon(destination.icon, size: 22, color: color),
                const SizedBox(height: 3),
                Text(
                  destination.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: label?.copyWith(
                    color: color,
                    fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
