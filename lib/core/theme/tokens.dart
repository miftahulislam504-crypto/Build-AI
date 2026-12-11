import 'package:flutter/material.dart';

/// Clean white and deep blue. The old grey names are kept so every screen keeps working:
/// `black` is now the deep navy ink and the greys are soft blue tints. New code should
/// prefer [navy], [blue] and the glass tokens.
class AppColors {
  const AppColors._();

  static const Color white = Color(0xFFFFFFFF);

  /// Very light blue-white surfaces (was grey 50).
  static const Color gray50 = Color(0xFFF6F9FF);

  /// Light blue tint for hover and pressed states (was grey 100).
  static const Color gray100 = Color(0xFFEDF3FF);

  /// Soft dividers and quiet borders (was grey 200).
  static const Color gray200 = Color(0xFFDCE6FA);

  /// Field borders and disabled fills (was grey 300).
  static const Color gray300 = Color(0xFFBCCBEA);

  /// Secondary text (was grey 500). 5.4:1 on white.
  static const Color gray500 = Color(0xFF5A6A8C);

  /// Strong secondary text (was grey 700).
  static const Color gray700 = Color(0xFF2E3D63);

  /// The deep blue used for text, filled buttons and the selected state.
  static const Color navy = Color(0xFF0A1F5C);

  /// Legacy name for [navy]. Kept so older screens do not change.
  static const Color black = navy;

  /// Brighter blue for highlights, gradients and focus.
  static const Color blue = Color(0xFF1F4FD8);

  /// Light blue used for the soft glow behind the glass.
  static const Color sky = Color(0xFF8DB4FF);

  /// Every solid colour the app may use. A test checks that each one is opaque
  /// and that the text pairs are readable.
  static const List<Color> palette = <Color>[
    white,
    gray50,
    gray100,
    gray200,
    gray300,
    gray500,
    gray700,
    navy,
    blue,
    sky,
  ];

  /// Frosted glass: a white veil over whatever is behind it.
  static Color get glassFill => white.withValues(alpha: 0.66);
  static Color get glassFillStrong => white.withValues(alpha: 0.82);
  static Color get glassBorder => white.withValues(alpha: 0.9);
  static Color get glassShadow => navy.withValues(alpha: 0.10);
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

  static const double sm = 8;
  static const double md = 14;
  static const double lg = 22;
  static const double xl = 28;
  static const double pill = 999;
}

class AppMotion {
  const AppMotion._();

  /// Fades and small slides between screens.
  static const Duration fast = Duration(milliseconds: 180);

  /// The sliding highlight of the navigation and colour changes on it.
  static const Duration smooth = Duration(milliseconds: 300);

  static const Curve curve = Curves.easeOutCubic;
}

class AppLayout {
  const AppLayout._();

  /// From this width the shell switches from the bottom bar to the floating top dock.
  static const double wideBreakpoint = 900;
  static const double maxContentWidth = 880;

  /// Width of one item in the top dock, and the width below which the narrower one is used.
  static const double dockItemWidth = 112;
  static const double dockItemWidthCompact = 92;
  static const double dockCompactBelow = 1100;

  /// From this width the dock also shows the account email.
  static const double dockShowEmailFrom = 1240;

  static bool isWide(double width) => width >= wideBreakpoint;
}
