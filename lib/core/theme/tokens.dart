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
  static const Color navy = Color(0xFF0F2B63);

  /// Legacy name for [navy]. Kept so older screens do not change.
  static const Color black = navy;

  /// Brighter blue for highlights, gradients and focus.
  static const Color blue = Color(0xFF1F6BE8);

  /// Slightly lighter blue for the end of brand gradients.
  static const Color blueSoft = Color(0xFF3774EE);

  /// Pressed and hover state of filled buttons.
  static const Color blueDeep = Color(0xFF2558D0);

  /// Pale blue for selected pills, chips and tinted cards.
  static const Color ice = Color(0xFFD9E8FF);

  /// Accents for charts and status icons. Not part of the blue palette.
  static const Color green = Color(0xFF1FA97A);
  static const Color greenDeep = Color(0xFF0B7A52);
  static const Color purple = Color(0xFF7A5AF8);
  static const Color red = Color(0xFFE5484D);
  static const Color redDeep = Color(0xFFB42318);

  /// Whisper of blue, one step above white.
  static const Color mist = Color(0xFFEEF5FF);

  /// Light blue used for the soft glow behind the glass.
  static const Color sky = Color(0xFFA9CBFF);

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
    blueSoft,
    blueDeep,
    ice,
    mist,
    sky,
  ];

  /// Frosted glass: a white veil over whatever is behind it.
  static Color get glassFill => white.withValues(alpha: 0.58);
  static Color get glassFillStrong => white.withValues(alpha: 0.78);
  static Color get glassBorder => ice.withValues(alpha: 0.9);
  static Color get glassShadow => blue.withValues(alpha: 0.10);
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
  static const double maxContentWidth = 1100;
  static const double sidebarWidth = 252;

  /// Width of one item in the top dock, and the width below which the narrower one is used.
  static const double dockItemWidth = 112;
  static const double dockItemWidthCompact = 92;
  static const double dockCompactBelow = 1100;

  /// From this width the dock also shows the account email.
  static const double dockShowEmailFrom = 1240;

  static bool isWide(double width) => width >= wideBreakpoint;
}
