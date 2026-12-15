import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:flutter/material.dart';

/// Standard page layout: safe area, centred content column, title and optional back link.
class ScreenScaffold extends StatelessWidget {
  const ScreenScaffold({
    super.key,
    required this.title,
    this.subtitle,
    this.onBack,
    this.backLabel = 'Back',
    this.children = const <Widget>[],
    this.card = false,
  });

  final String title;
  final String? subtitle;
  final VoidCallback? onBack;
  final String backLabel;
  final List<Widget> children;

  /// Puts all the children in one white card. For long forms.
  final bool card;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;

    return SafeArea(
      bottom: false,
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: AppLayout.maxContentWidth),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.l,
              AppSpacing.l,
              AppSpacing.l,
              AppSpacing.xxl,
            ),
            children: <Widget>[
              if (onBack != null)
                Align(
                  alignment: Alignment.centerLeft,
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: AppSpacing.m),
                    child: Material(
                      color: AppColors.white.withValues(alpha: 0.8),
                      shape: const StadiumBorder(side: BorderSide(color: AppColors.sky)),
                      child: InkWell(
                        onTap: onBack,
                        customBorder: const StadiumBorder(),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: AppSpacing.m,
                            vertical: AppSpacing.s,
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
                              const Icon(Icons.arrow_back, size: 16, color: AppColors.blue),
                              const SizedBox(width: AppSpacing.xs),
                              Text(backLabel, style: text.labelLarge),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              Container(
                width: 28,
                height: 4,
                margin: const EdgeInsets.only(bottom: AppSpacing.s),
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: <Color>[AppColors.blue, AppColors.sky],
                  ),
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                ),
              ),
              Semantics(
                header: true,
                child: Text(title, style: text.headlineMedium),
              ),
              if (subtitle != null) ...<Widget>[
                const SizedBox(height: AppSpacing.xs),
                Text(
                  subtitle!,
                  style: text.bodyMedium?.copyWith(color: AppColors.gray500),
                ),
              ],
              const SizedBox(height: AppSpacing.xl),
              if (card)
                GlassCard(
                  padding: const EdgeInsets.all(AppSpacing.xl),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
                )
              else
                ..._grouped(children),
            ],
          ),
        ),
      ),
    );
  }

  /// Rows of label and value that sit between dividers become one white card, so settings and
  /// detail screens look like the dashboard without each screen being rewritten.
  static List<Widget> _grouped(List<Widget> items) {
    final out = <Widget>[];
    var i = 0;
    while (i < items.length) {
      final w = items[i];
      if (w is! Divider && w is! KeyValueRow) {
        out.add(w);
        i++;
        continue;
      }
      var j = i;
      while (j < items.length && (items[j] is Divider || items[j] is KeyValueRow)) {
        j++;
      }
      final run = items.sublist(i, j);
      if (run.any((e) => e is KeyValueRow)) {
        var a = 0;
        var b = run.length;
        while (a < b && run[a] is Divider) {
          a++;
        }
        while (b > a && run[b - 1] is Divider) {
          b--;
        }
        out.add(
          GlassCard(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
            child: Column(children: run.sublist(a, b)),
          ),
        );
      } else {
        out.addAll(run);
      }
      i = j;
    }
    return out;
  }
}
