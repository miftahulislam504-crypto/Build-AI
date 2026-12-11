import 'dart:math' as math;

import 'package:build_ai/core/theme/app_theme.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

double _luminance(Color color) {
  double channel(double v) => v <= 0.03928 ? v / 12.92 : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

double _contrast(Color a, Color b) {
  final la = _luminance(a);
  final lb = _luminance(b);
  final hi = math.max(la, lb);
  final lo = math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

void main() {
  group('design tokens', () {
    test('every palette colour is fully opaque', () {
      for (final color in AppColors.palette) {
        final alpha = (color.toARGB32() >> 24) & 0xFF;
        expect(alpha, 255, reason: 'alpha of $color');
      }
    });

    test('the palette is white and deep blue: every colour leans blue or is white', () {
      for (final color in AppColors.palette) {
        if (color == AppColors.white) continue;
        final argb = color.toARGB32();
        final red = (argb >> 16) & 0xFF;
        final blue = argb & 0xFF;
        expect(blue, greaterThan(red), reason: '$color is not blue-leaning');
      }
    });

    test('text colours are readable on white and on the soft surfaces (WCAG AA, 4.5:1)', () {
      const text = <Color>[AppColors.navy, AppColors.gray700, AppColors.gray500];
      const surfaces = <Color>[AppColors.white, AppColors.gray50, AppColors.gray100];
      for (final foreground in text) {
        for (final background in surfaces) {
          expect(
            _contrast(foreground, background),
            greaterThanOrEqualTo(4.5),
            reason: '$foreground on $background',
          );
        }
      }
    });

    test('white text is readable on the deep blue and on the bright blue', () {
      expect(_contrast(AppColors.white, AppColors.navy), greaterThanOrEqualTo(4.5));
      expect(_contrast(AppColors.white, AppColors.blue), greaterThanOrEqualTo(4.5));
    });

    test('the old black name is the deep navy', () {
      expect(AppColors.black, AppColors.navy);
    });

    test('route motion stays within the 150-200 ms rule and the navigation glide is a little slower', () {
      expect(AppMotion.fast.inMilliseconds, inInclusiveRange(150, 200));
      expect(AppMotion.smooth, greaterThan(AppMotion.fast));
    });

    test('wide layout starts at the breakpoint', () {
      expect(AppLayout.isWide(AppLayout.wideBreakpoint - 1), isFalse);
      expect(AppLayout.isWide(AppLayout.wideBreakpoint), isTrue);
    });

    test('the dock leaves room for the brand and the buttons on the narrowest wide screen', () {
      // Five items plus the pill's padding sit in the middle; the brand (left) and the Plans button with
      // the account (right) each get half of what is left after the page padding. About 170 px is needed.
      const items = 5;
      final pill = AppLayout.dockItemWidthCompact * items + 12;
      final side = (AppLayout.wideBreakpoint - 2 * AppSpacing.xl - pill) / 2;
      expect(side, greaterThanOrEqualTo(170));
    });

    test('theme uses Inter with Noto Sans Bengali as fallback', () {
      final theme = AppTheme.light();
      final body = theme.textTheme.bodyMedium!;
      expect(body.fontFamily, 'Inter');
      expect(body.fontFamilyFallback, contains('NotoSansBengali'));
    });

    test('the theme is deep blue on a transparent scaffold (the backdrop shows through)', () {
      final theme = AppTheme.light();
      expect(theme.colorScheme.primary, AppColors.navy);
      expect(theme.scaffoldBackgroundColor, Colors.transparent);
    });
  });
}
