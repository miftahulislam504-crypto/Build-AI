import 'dart:ui' show ImageFilter;

import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// A frosted-glass surface: blurred backdrop, a white veil, a light edge and a soft blue shadow.
/// Used for cards, the navigation dock and the sign-in panel. Give it [onTap] to make it a button.
class GlassCard extends StatelessWidget {
  const GlassCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(AppSpacing.l),
    this.radius = AppRadius.lg,
    this.strong = false,
    this.onTap,
    this.gradient,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;

  /// A more opaque veil, for surfaces that carry a lot of text.
  final bool strong;
  final VoidCallback? onTap;

  /// Replaces the white veil, for example the deep blue hero card. The blur stays.
  final Gradient? gradient;

  @override
  Widget build(BuildContext context) {
    final shape = BorderRadius.circular(radius);

    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: shape,
        boxShadow: <BoxShadow>[
          BoxShadow(
            color: AppColors.glassShadow,
            blurRadius: 32,
            offset: const Offset(0, 12),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: shape,
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: gradient ??
                  LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: <Color>[
                      AppColors.white.withValues(alpha: strong ? 0.88 : 0.72),
                      AppColors.white.withValues(alpha: strong ? 0.60 : 0.42),
                    ],
                  ),
              borderRadius: shape,
              border: Border.all(color: AppColors.glassBorder),
            ),
            child: Material(
              type: MaterialType.transparency,
              child: InkWell(
                onTap: onTap,
                borderRadius: shape,
                child: Padding(padding: padding, child: child),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
