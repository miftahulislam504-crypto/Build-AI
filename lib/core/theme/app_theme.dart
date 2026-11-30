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
      backgroundColor: WidgetStateProperty.resolveWith<Color?>(
        (states) => states.contains(WidgetState.disabled) ? AppColors.gray300 : AppColors.black,
      ),
      foregroundColor: WidgetStateProperty.resolveWith<Color?>(
        (states) => states.contains(WidgetState.disabled) ? AppColors.gray500 : AppColors.white,
      ),
    );
  }

  static ButtonStyle _outlinedStyle() {
    return _buttonBase().copyWith(
      backgroundColor: const WidgetStatePropertyAll<Color?>(AppColors.white),
      foregroundColor: WidgetStateProperty.resolveWith<Color?>(
        (states) => states.contains(WidgetState.disabled) ? AppColors.gray500 : AppColors.black,
      ),
      side: WidgetStateProperty.resolveWith<BorderSide?>(
        (states) => BorderSide(
          color: states.contains(WidgetState.disabled) ? AppColors.gray300 : AppColors.black,
        ),
      ),
    );
  }

  static ButtonStyle _textStyle() {
    return _buttonBase().copyWith(
      minimumSize: const WidgetStatePropertyAll<Size>(Size(48, 44)),
      foregroundColor: WidgetStateProperty.resolveWith<Color?>(
        (states) => states.contains(WidgetState.disabled) ? AppColors.gray500 : AppColors.black,
      ),
    );
  }

  static ThemeData light() {
    const scheme = ColorScheme(
      brightness: Brightness.light,
      primary: AppColors.black,
      onPrimary: AppColors.white,
      secondary: AppColors.gray700,
      onSecondary: AppColors.white,
      error: AppColors.black,
      onError: AppColors.white,
      surface: AppColors.white,
      onSurface: AppColors.black,
      outline: AppColors.gray300,
      outlineVariant: AppColors.gray200,
    );

    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: AppColors.white,
      canvasColor: AppColors.white,
      textTheme: _textTheme(),
      splashFactory: NoSplash.splashFactory,
      hoverColor: AppColors.gray100,
      highlightColor: AppColors.gray100,
      focusColor: AppColors.gray200,
      dividerTheme: const DividerThemeData(
        color: AppColors.gray200,
        thickness: 1,
        space: 1,
      ),
      iconTheme: const IconThemeData(color: AppColors.black),
      progressIndicatorTheme: const ProgressIndicatorThemeData(color: AppColors.black),
      textSelectionTheme: const TextSelectionThemeData(
        cursorColor: AppColors.black,
        selectionColor: AppColors.gray200,
        selectionHandleColor: AppColors.black,
      ),
      filledButtonTheme: FilledButtonThemeData(style: _filledStyle()),
      outlinedButtonTheme: OutlinedButtonThemeData(style: _outlinedStyle()),
      textButtonTheme: TextButtonThemeData(style: _textStyle()),
    );
  }
}
