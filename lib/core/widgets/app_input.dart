import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Outline text field decoration in black and grey.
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
    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    border: border(AppColors.gray300),
    enabledBorder: border(AppColors.gray300),
    focusedBorder: border(AppColors.black, 1.5),
    errorBorder: border(AppColors.black),
    focusedErrorBorder: border(AppColors.black, 1.5),
  );
}
