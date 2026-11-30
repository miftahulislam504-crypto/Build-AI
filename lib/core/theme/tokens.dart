import 'package:flutter/material.dart';

/// Black, white and grey only. Status is shown with text, weight and
/// outline versus filled shapes, never with colour (plan section 5).
class AppColors {
  const AppColors._();

  static const Color white = Color(0xFFFFFFFF);
  static const Color gray50 = Color(0xFFFAFAFA);
  static const Color gray100 = Color(0xFFF4F4F4);
  static const Color gray200 = Color(0xFFE5E5E5);
  static const Color gray300 = Color(0xFFD4D4D4);
  static const Color gray500 = Color(0xFF737373);
  static const Color gray700 = Color(0xFF404040);
  static const Color black = Color(0xFF000000);

  /// Every colour the app may use. A test checks that each one is neutral grey.
  static const List<Color> palette = <Color>[
    white,
    gray50,
    gray100,
    gray200,
    gray300,
    gray500,
    gray700,
    black,
  ];
}

class AppSpacing {
  const AppSpacing._();

  static const double xs = 4;
  static const double s = 8;
  static const double m = 12;
  static const double l = 16;
  static const double xl = 24;
  static const double xxl = 32;
  static const double xxxl = 48;
}

class AppRadius {
  const AppRadius._();

  static const double sm = 6;
  static const double md = 10;
}

class AppMotion {
  const AppMotion._();

  /// Upper bound from the plan: 150-200 ms fades and slides only.
  static const Duration fast = Duration(milliseconds: 180);
}

class AppLayout {
  const AppLayout._();

  /// From this width the shell switches from bottom navigation to a right sidebar.
  static const double wideBreakpoint = 900;
  static const double maxContentWidth = 720;
  static const double sidebarWidth = 240;

  static bool isWide(double width) => width >= wideBreakpoint;
}
