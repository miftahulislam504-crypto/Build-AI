import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

class AppTheme {
  const AppTheme._();

  /// Inter for English, Noto Sans Bengali for Bengali glyphs. Both are bundled.
  static const String latinFamily = 'Inter';
  static const List<String> fallbackFamilies = <String>['NotoSansBengali'];

  static TextStyle _style(
    double size,
    FontWeight weight, {
    double height = 1.45,
    Color color = AppColors.black,
  }) {
    return TextStyle(
      fontFamily: latinFamily,
      fontFamilyFallback: fallbackFamilies,
      fontSize: size,
      fontWeight: weight,
      height: height,
      color: color,
    );
  }

  static TextTheme _textTheme() {
    return TextTheme(
      displayLarge: _style(40, FontWeight.w700, height: 1.2),
      displayMedium: _style(34, FontWeight.w700, height: 1.2),
      displaySmall: _style(28, FontWeight.w600, height: 1.25),
      headlineLarge: _style(26, FontWeight.w600, height: 1.3),
      headlineMedium: _style(22, FontWeight.w600, height: 1.3),
      headlineSmall: _style(20, FontWeight.w600, height: 1.35),
      titleLarge: _style(18, FontWeight.w600),
      titleMedium: _style(16, FontWeight.w600),
      titleSmall: _style(14, FontWeight.w600),
      bodyLarge: _style(16, FontWeight.w400, height: 1.5),
      bodyMedium: _style(14, FontWeight.w400, height: 1.5),
      bodySmall: _style(12, FontWeight.w400, color: AppColors.gray500),
      labelLarge: _style(14, FontWeight.w600),
      labelMedium: _style(12, FontWeight.w500),
      labelSmall: _style(11, FontWeight.w500),
    );
  }

  static ButtonStyle _buttonBase() {
    return ButtonStyle(
      minimumSize: const WidgetStatePropertyAll<Size>(Size(64, 48)),
      padding: const WidgetStatePropertyAll<EdgeInsetsGeometry>(
        EdgeInsets.symmetric(horizontal: 20, vertical: 12),
      ),
      shape: WidgetStatePropertyAll<OutlinedBorder>(
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.md)),
      ),
      elevation: const WidgetStatePropertyAll<double>(0),
      textStyle: WidgetStatePropertyAll<TextStyle>(_style(14, FontWeight.w600)),
    );
  }

  static ButtonStyle _filledStyle() {
    return _buttonBase().copyWith(
      backgroundColor: WidgetStateProperty.resolveWith<Color?>((states) {
        if (states.contains(WidgetState.disabled)) return AppColors.gray200;
        if (states.contains(WidgetState.hovered) || states.contains(WidgetState.pressed)) {
          return AppColors.blueDeep;
        }
        return AppColors.blue;
      }),
      foregroundColor: WidgetStateProperty.resolveWith<Color?>(
        (states) => states.contains(WidgetState.disabled) ? AppColors.gray500 : AppColors.white,
      ),
      shadowColor: WidgetStatePropertyAll<Color?>(AppColors.blue.withValues(alpha: 0.35)),
      elevation: WidgetStateProperty.resolveWith<double?>(
        (states) => states.contains(WidgetState.hovered) ? 6 : 0,
      ),
      animationDuration: AppMotion.smooth,
    );
  }

  static ButtonStyle _outlinedStyle() {
    return _buttonBase().copyWith(
      backgroundColor: WidgetStateProperty.resolveWith<Color?>((states) {
        if (states.contains(WidgetState.hovered) || states.contains(WidgetState.pressed)) {
          return AppColors.gray100;
        }
        return AppColors.glassFillStrong;
      }),
      foregroundColor: WidgetStateProperty.resolveWith<Color?>(
        (states) => states.contains(WidgetState.disabled) ? AppColors.gray500 : AppColors.navy,
      ),
      side: WidgetStateProperty.resolveWith<BorderSide?>((states) {
        if (states.contains(WidgetState.disabled)) return const BorderSide(color: AppColors.gray200);
        if (states.contains(WidgetState.hovered)) return const BorderSide(color: AppColors.blue);
        return const BorderSide(color: AppColors.gray300);
      }),
      animationDuration: AppMotion.smooth,
    );
  }

  static ButtonStyle _textStyle() {
    return _buttonBase().copyWith(
      minimumSize: const WidgetStatePropertyAll<Size>(Size(48, 44)),
      foregroundColor: WidgetStateProperty.resolveWith<Color?>(
        (states) => states.contains(WidgetState.disabled) ? AppColors.gray500 : AppColors.blue,
      ),
    );
  }

  static ThemeData light() {
    const scheme = ColorScheme(
      brightness: Brightness.light,
      primary: AppColors.navy,
      onPrimary: AppColors.white,
      secondary: AppColors.blue,
      onSecondary: AppColors.white,
      error: AppColors.navy,
      onError: AppColors.white,
      surface: AppColors.white,
      onSurface: AppColors.navy,
      outline: AppColors.gray300,
      outlineVariant: AppColors.gray200,
    );

    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      // Transparent so the soft blue backdrop (AppBackdrop, set in app.dart) shows behind every screen.
      scaffoldBackgroundColor: Colors.transparent,
      canvasColor: AppColors.white,
      textTheme: _textTheme(),
      splashFactory: InkRipple.splashFactory,
      splashColor: AppColors.blue.withValues(alpha: 0.08),
      hoverColor: AppColors.blue.withValues(alpha: 0.05),
      highlightColor: AppColors.blue.withValues(alpha: 0.04),
      focusColor: AppColors.blue.withValues(alpha: 0.10),
      dialogTheme: DialogThemeData(
        backgroundColor: AppColors.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.lg)),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: AppColors.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: AppColors.navy,
        contentTextStyle: _style(14, FontWeight.w500, color: AppColors.white),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.md)),
      ),
      dividerTheme: const DividerThemeData(
        color: AppColors.ice,
        thickness: 1,
        space: 1,
      ),
      iconTheme: const IconThemeData(color: AppColors.navy),
      listTileTheme: const ListTileThemeData(iconColor: AppColors.blue),
      progressIndicatorTheme: const ProgressIndicatorThemeData(color: AppColors.blue),
      textSelectionTheme: const TextSelectionThemeData(
        cursorColor: AppColors.blue,
        selectionColor: AppColors.ice,
        selectionHandleColor: AppColors.blue,
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith<Color?>(
          (states) => states.contains(WidgetState.selected) ? AppColors.white : AppColors.gray500,
        ),
        trackColor: WidgetStateProperty.resolveWith<Color?>(
          (states) => states.contains(WidgetState.selected) ? AppColors.blue : AppColors.gray200,
        ),
        trackOutlineColor: WidgetStateProperty.resolveWith<Color?>(
          (states) => states.contains(WidgetState.selected) ? AppColors.blue : AppColors.gray300,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(style: _filledStyle()),
      outlinedButtonTheme: OutlinedButtonThemeData(style: _outlinedStyle()),
      textButtonTheme: TextButtonThemeData(style: _textStyle()),
    );
  }
}
