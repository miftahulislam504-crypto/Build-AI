import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Outline text field decoration: soft blue border, frosted fill, blue focus ring.
InputDecoration appInputDecoration({
  required String label,
  String? hint,
  Widget? suffixIcon,
}) {
  OutlineInputBorder border(Color color, [double width = 1]) {
    return OutlineInputBorder(
      borderRadius: BorderRadius.circular(AppRadius.md),
      borderSide: BorderSide(color: color, width: width),
    );
  }

  return InputDecoration(
    labelText: label,
    hintText: hint,
    suffixIcon: suffixIcon,
    filled: true,
    fillColor: AppColors.glassFillStrong,
    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    border: border(AppColors.gray300),
    enabledBorder: border(AppColors.gray300),
    focusedBorder: border(AppColors.blue, 1.5),
    errorBorder: border(AppColors.navy),
    focusedErrorBorder: border(AppColors.navy, 1.5),
  );
}
