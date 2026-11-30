import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

enum NoticeKind { error, info }

/// A message shown inside a form. Meaning is carried by an icon and a label,
/// not by colour: errors have a black outline and bold text, info is grey.
class InlineNotice extends StatelessWidget {
  const InlineNotice({super.key, required this.kind, required this.text});

  const InlineNotice.error(String text, {Key? key})
      : this(key: key, kind: NoticeKind.error, text: text);

  const InlineNotice.info(String text, {Key? key})
      : this(key: key, kind: NoticeKind.info, text: text);

  final NoticeKind kind;
  final String text;

  @override
  Widget build(BuildContext context) {
    final isError = kind == NoticeKind.error;
    final bodyStyle = Theme.of(context).textTheme.bodyMedium;

    return Semantics(
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(AppSpacing.m),
        decoration: BoxDecoration(
          border: Border.all(color: isError ? AppColors.black : AppColors.gray300),
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Icon(isError ? Icons.error_outline : Icons.info_outline, size: 20),
            const SizedBox(width: AppSpacing.s),
            Expanded(
              child: Text(
                text,
                style: bodyStyle?.copyWith(
                  fontWeight: isError ? FontWeight.w600 : FontWeight.w400,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
