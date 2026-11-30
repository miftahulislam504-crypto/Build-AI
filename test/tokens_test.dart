import 'package:build_ai/core/theme/app_theme.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('design tokens', () {
    test('every palette colour is neutral grey, fully opaque', () {
      for (final color in AppColors.palette) {
        final argb = color.toARGB32();
        final alpha = (argb >> 24) & 0xFF;
        final red = (argb >> 16) & 0xFF;
        final green = (argb >> 8) & 0xFF;
        final blue = argb & 0xFF;
        expect(alpha, 255, reason: 'alpha of $color');
        expect(red, green, reason: 'red and green differ in $color');
        expect(green, blue, reason: 'green and blue differ in $color');
      }
    });

    test('motion stays within the 150-200 ms rule', () {
      expect(AppMotion.fast.inMilliseconds, inInclusiveRange(150, 200));
    });

    test('wide layout starts at the breakpoint', () {
      expect(AppLayout.isWide(AppLayout.wideBreakpoint - 1), isFalse);
      expect(AppLayout.isWide(AppLayout.wideBreakpoint), isTrue);
    });

    test('theme uses Inter with Noto Sans Bengali as fallback', () {
      final theme = AppTheme.light();
      final body = theme.textTheme.bodyMedium!;
      expect(body.fontFamily, 'Inter');
      expect(body.fontFamilyFallback, contains('NotoSansBengali'));
    });
  });
}
