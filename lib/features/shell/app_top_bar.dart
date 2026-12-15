import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Wide-screen top bar: search, a bell with how many things need you, and the account with its plan.
class AppTopBar extends StatelessWidget {
  const AppTopBar({
    super.key,
    required this.name,
    required this.planName,
    required this.alerts,
    required this.onSearch,
    required this.onBell,
    required this.onAccount,
  });

  final String name;
  final String planName;
  final int alerts;
  final ValueChanged<String> onSearch;
  final VoidCallback onBell;
  final VoidCallback onAccount;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    OutlineInputBorder border(Color c) => OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.pill),
          borderSide: BorderSide(color: c),
        );
    return SafeArea(
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(AppSpacing.xl, AppSpacing.m, AppSpacing.xl, 0),
        child: Row(
          children: <Widget>[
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
            const SizedBox(width: AppSpacing.l),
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
                    const SizedBox(width: AppSpacing.m),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text('Hello, $name', style: text.labelLarge),
                        Text(
                          planName,
                          style: text.bodySmall?.copyWith(color: AppColors.blue, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                    const SizedBox(width: AppSpacing.s),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
