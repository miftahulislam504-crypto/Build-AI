import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:flutter/material.dart';

/// Wide-screen top bar. The four everyday destinations are a floating pill: the open one grows to
/// show its name, the others stay as icons. Search, alerts, the plan button and the account follow.
class AppTopBar extends StatelessWidget {
  const AppTopBar({
    super.key,
    required this.currentIndex,
    required this.onSelect,
    required this.name,
    required this.status,
    required this.alerts,
    required this.onSearch,
    required this.onBell,
    required this.onPlans,
    required this.onAccount,
  });

  /// Index in [AppDestinations.primary]. The fifth (More) lives in the icon rail, so it highlights nothing here.
  final int currentIndex;
  final ValueChanged<int> onSelect;
  final String name;
  final PlanStatus status;
  final int alerts;
  final ValueChanged<String> onSearch;
  final VoidCallback onBell;
  final VoidCallback onPlans;
  final VoidCallback onAccount;

  String get _planLabel {
    switch (status.state) {
      case PlanState.none:
        return 'Choose a plan';
      case PlanState.ended:
      case PlanState.endingSoon:
        return 'Renew';
      case PlanState.active:
        return 'Upgrade';
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    OutlineInputBorder border(Color c) => OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.pill),
          borderSide: BorderSide(color: c),
        );
    final items = AppDestinations.primary.take(4).toList();

    return SafeArea(
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(AppSpacing.xl, AppSpacing.m, AppSpacing.xl, 0),
        child: LayoutBuilder(
          builder: (context, box) {
            final roomy = box.maxWidth >= 1100;
            return Row(
              children: <Widget>[
                InkWell(
                  onTap: () => onSelect(0),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: Row(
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
                      const SizedBox(width: AppSpacing.s),
                      Text('EZ Sales AI', style: text.titleMedium),
                    ],
                  ),
                ),
                const SizedBox(width: AppSpacing.xl),
                _PillNav(items: items, currentIndex: currentIndex, onSelect: onSelect),
                if (roomy) ...<Widget>[
                  const SizedBox(width: AppSpacing.xl),
                  Expanded(
                    child: TextField(
                      textInputAction: TextInputAction.search,
                      onSubmitted: onSearch,
                      decoration: InputDecoration(
                        hintText: 'Search orders by name, phone or number',
                        prefixIcon: const Icon(Icons.search, color: AppColors.gray500),
                        filled: true,
                        fillColor: AppColors.white.withValues(alpha: 0.9),
                        contentPadding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
                        border: border(AppColors.ice),
                        enabledBorder: border(AppColors.ice),
                        focusedBorder: border(AppColors.blue),
                      ),
                    ),
                  ),
                ] else
                  const Spacer(),
                const SizedBox(width: AppSpacing.m),
                IconButton(
                  tooltip: alerts == 0 ? 'Nothing needs you' : '$alerts need you',
                  onPressed: onBell,
                  icon: Badge(
                    isLabelVisible: alerts > 0,
                    label: Text('$alerts'),
                    child: const Icon(Icons.notifications_none, size: 26),
                  ),
                ),
                const SizedBox(width: AppSpacing.s),
                Material(
                  color: AppColors.blue,
                  shape: const StadiumBorder(),
                  child: InkWell(
                    onTap: onPlans,
                    customBorder: const StadiumBorder(),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.m),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: <Widget>[
                          const Icon(Icons.auto_awesome, size: 16, color: AppColors.white),
                          const SizedBox(width: AppSpacing.s),
                          Text(_planLabel, style: text.labelLarge?.copyWith(color: AppColors.white)),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: AppSpacing.s),
                InkWell(
                  onTap: onAccount,
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                  child: Padding(
                    padding: const EdgeInsets.all(AppSpacing.xs),
                    child: Row(
                      children: <Widget>[
                        CircleAvatar(
                          radius: 18,
                          backgroundColor: AppColors.ice,
                          child: Text(
                            name.isEmpty ? '?' : name.substring(0, 1).toUpperCase(),
                            style: text.labelLarge,
                          ),
                        ),
                        if (roomy) ...<Widget>[
                          const SizedBox(width: AppSpacing.m),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Text('Hello, $name', style: text.labelLarge),
                              Text(
                                status.planName ?? 'No plan',
                                style: text.bodySmall?.copyWith(
                                  color: AppColors.blue,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(width: AppSpacing.s),
                        ],
                      ],
                    ),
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

class _PillNav extends StatelessWidget {
  const _PillNav({required this.items, required this.currentIndex, required this.onSelect});

  final List<AppDestination> items;
  final int currentIndex;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(AppSpacing.xs),
      decoration: BoxDecoration(
        color: AppColors.white.withValues(alpha: 0.92),
        borderRadius: BorderRadius.circular(AppRadius.pill),
        border: Border.all(color: AppColors.ice),
        boxShadow: <BoxShadow>[
          BoxShadow(
            color: AppColors.blue.withValues(alpha: 0.08),
            blurRadius: 18,
            offset: const Offset(0, 6),
          ),
        ],
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          for (var i = 0; i < items.length; i++)
            _PillItem(
              destination: items[i],
              selected: i == currentIndex,
              onTap: () => onSelect(i),
            ),
        ],
      ),
    );
  }
}

class _PillItem extends StatelessWidget {
  const _PillItem({required this.destination, required this.selected, required this.onTap});

  final AppDestination destination;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Tooltip(
      message: destination.label,
      child: Semantics(
        button: true,
        selected: selected,
        label: destination.label,
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: onTap,
            customBorder: const StadiumBorder(),
            child: AnimatedContainer(
              duration: AppMotion.smooth,
              curve: AppMotion.curve,
              padding: EdgeInsets.symmetric(
                horizontal: selected ? AppSpacing.l : AppSpacing.m,
                vertical: AppSpacing.m,
              ),
              decoration: BoxDecoration(
                gradient: selected
                    ? const LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: <Color>[AppColors.ice, AppColors.sky],
                      )
                    : null,
                borderRadius: BorderRadius.circular(AppRadius.pill),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Icon(
                    destination.icon,
                    size: 22,
                    color: selected ? AppColors.blue : AppColors.gray500,
                  ),
                  AnimatedSize(
                    duration: AppMotion.smooth,
                    curve: AppMotion.curve,
                    child: selected
                        ? Padding(
                            padding: const EdgeInsets.only(left: AppSpacing.s),
                            child: Text(
                              destination.label,
                              style: text.labelLarge?.copyWith(fontWeight: FontWeight.w700),
                            ),
                          )
                        : const SizedBox.shrink(),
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
