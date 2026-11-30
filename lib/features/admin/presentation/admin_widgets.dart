import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// 1234567 -> "1,234,567".
String groupDigits(int n) {
  final s = n.abs().toString();
  final out = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) out.write(',');
    out.write(s[i]);
  }
  return n < 0 ? '-$out' : out.toString();
}

/// "৳1,199" (the Bengali taka sign).
String taka(int n) => '\u09F3${groupDigits(n)}';

String dateLabel(DateTime? time) => time == null ? '-' : dhakaDateLabel(time);

String dateTimeLabel(DateTime? time) => time == null ? '-' : dhakaDateTimeLabel(time);

void adminSnack(BuildContext context, String text) {
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
}

/// Runs one admin action and says what happened. Returns true when it worked.
Future<bool> runAdminAction(BuildContext context, Future<void> Function() action, {String? done}) async {
  try {
    await action();
    if (done != null && context.mounted) adminSnack(context, done);
    return true;
  } on AdminException catch (e) {
    if (context.mounted) adminSnack(context, e.message);
    return false;
  }
}

/// Loading, error with a retry button, or the data.
Widget adminAsync<T>(AsyncValue<T> value, {required Widget Function(T data) builder, required VoidCallback onRetry}) {
  return value.when(
    data: builder,
    loading: () => const Padding(
      padding: EdgeInsets.all(AppSpacing.xl),
      child: Center(child: CircularProgressIndicator()),
    ),
    error: (error, _) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        InlineNotice.error(error is AdminException ? error.message : 'That did not work. Try again.'),
        const SizedBox(height: AppSpacing.m),
        AppButton(label: 'Try again', style: AppButtonStyle.outlined, onPressed: onRetry),
      ],
    ),
  );
}

/// A bordered block for one row of a list.
class AdminCard extends StatelessWidget {
  const AdminCard({super.key, required this.children, this.onTap});

  final List<Widget> children;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final card = Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.l),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.gray200),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.m),
      child: onTap == null ? card : InkWell(borderRadius: BorderRadius.circular(AppRadius.md), onTap: onTap, child: card),
    );
  }
}

class AdminField {
  const AdminField(this.label, {this.hint, this.initial = '', this.number = false, this.lines = 1, this.maxLength});

  final String label;
  final String? hint;
  final String initial;

  /// Whole numbers, a minus sign allowed.
  final bool number;
  final int lines;
  final int? maxLength;
}

/// Asks for a few values. Returns them trimmed, in the order of [fields], or null when cancelled.
Future<List<String>?> promptFields(
  BuildContext context, {
  required String title,
  required List<AdminField> fields,
  required String confirmLabel,
  String? message,
}) {
  return showDialog<List<String>>(
    context: context,
    builder: (_) => _FieldsDialog(title: title, message: message, fields: fields, confirmLabel: confirmLabel),
  );
}

class _FieldsDialog extends StatefulWidget {
  const _FieldsDialog({required this.title, required this.message, required this.fields, required this.confirmLabel});

  final String title;
  final String? message;
  final List<AdminField> fields;
  final String confirmLabel;

  @override
  State<_FieldsDialog> createState() => _FieldsDialogState();
}

class _FieldsDialogState extends State<_FieldsDialog> {
  late final List<TextEditingController> _controllers = <TextEditingController>[
    for (final f in widget.fields) TextEditingController(text: f.initial),
  ];

  @override
  void dispose() {
    for (final c in _controllers) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            if (widget.message != null) Text(widget.message!),
            for (var i = 0; i < widget.fields.length; i++)
              Padding(
                padding: const EdgeInsets.only(top: AppSpacing.m),
                child: TextField(
                  controller: _controllers[i],
                  maxLines: widget.fields[i].lines,
                  maxLength: widget.fields[i].maxLength,
                  keyboardType: widget.fields[i].number
                      ? const TextInputType.numberWithOptions(signed: true)
                      : (widget.fields[i].lines > 1 ? TextInputType.multiline : TextInputType.text),
                  decoration: appInputDecoration(label: widget.fields[i].label, hint: widget.fields[i].hint),
                ),
              ),
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        TextButton(
          onPressed: () => Navigator.of(context).pop(<String>[for (final c in _controllers) c.text.trim()]),
          child: Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
