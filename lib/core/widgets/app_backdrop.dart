import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// The page behind every screen: clean white with two soft blue glows. The glass cards blur
/// this layer, so it is what gives them their depth. Static, so it costs nothing while scrolling.
class AppBackdrop extends StatelessWidget {
  const AppBackdrop({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: AppColors.white,
      child: Stack(
        fit: StackFit.expand,
        children: <Widget>[
          const _Glow(
            alignment: Alignment(-1.1, -1.05),
            color: AppColors.sky,
            opacity: 0.45,
            radius: 1.15,
          ),
          const _Glow(
            alignment: Alignment(1.15, 0.9),
            color: AppColors.blue,
            opacity: 0.09,
            radius: 1.0,
          ),
          const _Glow(
            alignment: Alignment(0.95, -0.95),
            color: AppColors.ice,
            opacity: 0.95,
            radius: 0.9,
          ),
          child,
        ],
      ),
    );
  }
}

class _Glow extends StatelessWidget {
  const _Glow({
    required this.alignment,
    required this.color,
    required this.opacity,
    required this.radius,
  });

  final Alignment alignment;
  final Color color;
  final double opacity;
  final double radius;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: RadialGradient(
            center: alignment,
            radius: radius,
            colors: <Color>[
              color.withValues(alpha: opacity),
              color.withValues(alpha: 0),
            ],
          ),
        ),
        child: const SizedBox.expand(),
      ),
    );
  }
}
