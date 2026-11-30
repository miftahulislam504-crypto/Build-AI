import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// A label above a group of options, with optional help text.
class FormLabel extends StatelessWidget {
  const FormLabel(this.text, {super.key, this.help});

  final String text;
  final String? help;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.l, bottom: AppSpacing.s),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(text, style: style.titleSmall),
          if (help != null) ...<Widget>[
            const SizedBox(height: 2),
            Text(help!, style: style.bodySmall),
          ],
        ],
      ),
    );
  }
}
