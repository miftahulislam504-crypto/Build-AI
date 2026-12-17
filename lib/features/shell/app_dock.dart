import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';

/// Wide-screen navigation: a floating glass pill at the top centre with a highlight that slides
/// between destinations. The brand sits on the left; the Plans button and the account on the right.
class AppDock extends StatelessWidget {
  const AppDock({
    super.key,
    required this.currentIndex,
    required this.onSelect,
    required this.onPlans,
    required this.onAccount,
    this.email,
  });

  final int currentIndex;
  final ValueChanged<int> onSelect;
  final VoidCallback onPlans;
  final VoidCallback onAccount;
  final String? email;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: LayoutBuilder(
        builder: (context, box) {
          final width = box.maxWidth;
          final itemWidth = width < AppLayout.dockCompactBelow
              ? AppLayout.dockItemWidthCompact
              : AppLayout.dockItemWidth;
          final showEmail = email != null && width >= AppLayout.dockShowEmailFrom;

          return Padding(
            padding: const EdgeInsets.fromLTRB(AppSpacing.xl, AppSpacing.l, AppSpacing.xl, AppSpacing.s),
            child: Row(
              children: <Widget>[
                const Expanded(
                  child: Align(alignment: Alignment.centerLeft, child: _Brand()),
                ),
                _DockPill(
                  currentIndex: currentIndex,
                  itemWidth: itemWidth,
                  onSelect: onSelect,
                ),
                Expanded(
                  child: Align(
                    alignment: Alignment.centerRight,
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerRight,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: <Widget>[
                          _PlansButton(onTap: onPlans),
                          const SizedBox(width: AppSpacing.m),
                          _AccountChip(email: email, showEmail: showEmail, onTap: onAccount),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

const LinearGradient _blueGradient = LinearGradient(
  begin: Alignment.topLeft,
  end: Alignment.bottomRight,
  colors: <Color>[AppColors.blue, AppColors.blueSoft],
);

const LinearGradient _pillGradient = LinearGradient(
  begin: Alignment.topLeft,
  end: Alignment.bottomRight,
  colors: <Color>[AppColors.ice, AppColors.sky],
);

class _Brand extends StatelessWidget {
  const _Brand();

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(
            gradient: _blueGradient,
            borderRadius: BorderRadius.circular(12),
            boxShadow: <BoxShadow>[
              BoxShadow(
                color: AppColors.blue.withValues(alpha: 0.35),
                blurRadius: 14,
                offset: const Offset(0, 5),
              ),
            ],
          ),
          child: const Icon(Icons.auto_awesome, size: 19, color: AppColors.white),
        ),
        const SizedBox(width: AppSpacing.m),
        Text('EZ Sales AI', style: text.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
      ],
    );
  }
}

class _DockPill extends StatelessWidget {
  const _DockPill({
    required this.currentIndex,
    required this.itemWidth,
    required this.onSelect,
  });

  final int currentIndex;
  final double itemWidth;
  final ValueChanged<int> onSelect;

  static const double _height = 44;

  @override
  Widget build(BuildContext context) {
    const items = AppDestinations.primary;

    return GlassCard(
      radius: AppRadius.pill,
      strong: true,
      padding: const EdgeInsets.all(6),
      child: SizedBox(
        width: itemWidth * items.length,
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
                  gradient: _pillGradient,
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                  boxShadow: <BoxShadow>[
                    BoxShadow(
                      color: AppColors.blue.withValues(alpha: 0.20),
                      blurRadius: 16,
                      offset: const Offset(0, 6),
                    ),
                  ],
                ),
              ),
            ),
            Row(
              children: <Widget>[
                for (var i = 0; i < items.length; i++)
                  SizedBox(
                    width: itemWidth,
                    height: _height,
                    child: _DockItem(
                      destination: items[i],
                      selected: i == currentIndex,
                      onTap: () => onSelect(i),
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _DockItem extends StatelessWidget {
  const _DockItem({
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

    return Semantics(
      button: true,
      selected: selected,
      label: destination.label,
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        customBorder: const StadiumBorder(),
        child: TweenAnimationBuilder<Color?>(
          tween: ColorTween(end: selected ? AppColors.navy : AppColors.gray700),
          duration: AppMotion.smooth,
          curve: AppMotion.curve,
          builder: (context, color, _) {
            return Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                Icon(destination.icon, size: 19, color: color),
                const SizedBox(width: 7),
                Flexible(
                  child: Text(
                    destination.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: label?.copyWith(color: color),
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

/// The way to buy or renew a plan, on every screen.
class _PlansButton extends StatelessWidget {
  const _PlansButton({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final label = Theme.of(context).textTheme.labelLarge;

    return GlassCard(
      radius: AppRadius.pill,
      gradient: _blueGradient,
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: 11),
      onTap: onTap,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          const Icon(Icons.workspace_premium_outlined, size: 19, color: AppColors.white),
          const SizedBox(width: AppSpacing.s),
          Text('Plans', style: label?.copyWith(color: AppColors.white)),
        ],
      ),
    );
  }
}

class _AccountChip extends StatelessWidget {
  const _AccountChip({required this.email, required this.showEmail, required this.onTap});

  final String? email;
  final bool showEmail;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final address = email ?? '';
    final initial = address.isEmpty ? '?' : address.substring(0, 1).toUpperCase();

    return Tooltip(
      message: 'Account and settings',
      child: GlassCard(
        radius: AppRadius.pill,
        strong: true,
        padding: EdgeInsets.fromLTRB(5, 5, showEmail ? AppSpacing.l : 5, 5),
        onTap: onTap,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Container(
              width: 34,
              height: 34,
              alignment: Alignment.center,
              decoration: const BoxDecoration(gradient: _blueGradient, shape: BoxShape.circle),
              child: Text(
                initial,
                style: text.labelLarge?.copyWith(color: AppColors.white),
              ),
            ),
            if (showEmail) ...<Widget>[
              const SizedBox(width: AppSpacing.s),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 200),
                child: Text(
                  address,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: text.bodyMedium,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
