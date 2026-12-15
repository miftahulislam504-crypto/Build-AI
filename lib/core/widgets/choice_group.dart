import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Pick one option. The chosen one is filled pale blue with a blue outline, the others are outlined.
class ChoiceGroup<T> extends StatelessWidget {
  const ChoiceGroup({
    super.key,
    required this.options,
    required this.selected,
    required this.onChanged,
    required this.labelOf,
  });

  final List<T> options;
  final T? selected;
  final ValueChanged<T> onChanged;
  final String Function(T option) labelOf;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: AppSpacing.s,
      runSpacing: AppSpacing.s,
      children: <Widget>[
        for (final option in options)
          _ChoiceChip(
            label: labelOf(option),
            selected: option == selected,
            onTap: () => onChanged(option),
          ),
      ],
    );
  }
}

/// Pick any number of options.
class MultiChoiceGroup<T> extends StatelessWidget {
  const MultiChoiceGroup({
    super.key,
    required this.options,
    required this.selected,
    required this.onChanged,
    required this.labelOf,
  });

  final List<T> options;
  final Set<T> selected;
  final ValueChanged<Set<T>> onChanged;
  final String Function(T option) labelOf;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: AppSpacing.s,
      runSpacing: AppSpacing.s,
      children: <Widget>[
        for (final option in options)
          _ChoiceChip(
            label: labelOf(option),
            selected: selected.contains(option),
            onTap: () {
              final next = Set<T>.of(selected);
              if (!next.remove(option)) next.add(option);
              onChanged(next);
            },
          ),
      ],
    );
  }
}

class _ChoiceChip extends StatelessWidget {
  const _ChoiceChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.labelLarge;
    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? AppColors.ice : AppColors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          side: BorderSide(
            color: selected ? AppColors.blue : AppColors.sky,
            width: selected ? 1.5 : 1,
          ),
        ),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Text(
              label,
              style: style?.copyWith(color: AppColors.black),
            ),
          ),
        ),
      ),
    );
  }
}
