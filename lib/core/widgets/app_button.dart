import 'package:flutter/material.dart';

enum AppButtonStyle { filled, outlined, text }

/// The only button widget in the app. Colours come from the theme (black and white).
class AppButton extends StatelessWidget {
  const AppButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.style = AppButtonStyle.filled,
    this.loading = false,
    this.icon,
    this.expand = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final AppButtonStyle style;
  final bool loading;
  final IconData? icon;

  /// Stretch to the full available width.
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final Widget content = loading
        ? const SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(strokeWidth: 2),
          )
        : Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: <Widget>[
              if (icon != null) ...<Widget>[
                Icon(icon, size: 18),
                const SizedBox(width: 8),
              ],
              Flexible(child: Text(label, textAlign: TextAlign.center)),
            ],
          );

    final VoidCallback? callback = loading ? null : onPressed;

    final Widget button;
    switch (style) {
      case AppButtonStyle.filled:
        button = FilledButton(onPressed: callback, child: content);
      case AppButtonStyle.outlined:
        button = OutlinedButton(onPressed: callback, child: content);
      case AppButtonStyle.text:
        button = TextButton(onPressed: callback, child: content);
    }

    if (!expand) return button;
    return SizedBox(width: double.infinity, child: button);
  }
}
