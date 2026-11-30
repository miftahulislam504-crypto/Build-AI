import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// A plain black bar chart. No colour, no animation. [labels] are shown under the first, the middle
/// and the last bar only, so a long range stays readable.
class BarChartView extends StatelessWidget {
  const BarChartView({
    super.key,
    required this.values,
    required this.labels,
    required this.semanticLabel,
    this.maxLabel,
    this.height = 140,
  });

  final List<double> values;
  final List<String> labels;

  /// Read out by screen readers, since the bars themselves have no text.
  final String semanticLabel;

  /// Text for the top gridline, for example the largest value.
  final String? maxLabel;
  final double height;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final small = text.bodySmall;
    final hasLabels = labels.isNotEmpty && labels.length == values.length;
    final mid = values.length ~/ 2;

    return Semantics(
      label: semanticLabel,
      image: true,
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            if (maxLabel != null) Text(maxLabel!, style: small),
            const SizedBox(height: 4),
            SizedBox(
              height: height,
              child: CustomPaint(painter: _BarPainter(values)),
            ),
            if (hasLabels) ...<Widget>[
              const SizedBox(height: 4),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: <Widget>[
                  Text(labels.first, style: small),
                  if (values.length > 2) Text(labels[mid], style: small),
                  if (values.length > 1) Text(labels.last, style: small),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _BarPainter extends CustomPainter {
  _BarPainter(this.values);

  final List<double> values;

  @override
  void paint(Canvas canvas, Size size) {
    final base = Paint()
      ..color = AppColors.gray300
      ..strokeWidth = 1;
    final top = Paint()
      ..color = AppColors.gray200
      ..strokeWidth = 1;
    canvas.drawLine(Offset(0, size.height), Offset(size.width, size.height), base);
    canvas.drawLine(Offset.zero, Offset(size.width, 0), top);
    if (values.isEmpty) return;

    final maxValue = values.reduce((a, b) => a > b ? a : b);
    final slot = size.width / values.length;
    final barWidth = (slot * 0.62).clamp(2.0, 28.0);
    final bar = Paint()..color = AppColors.black;
    final zero = Paint()
      ..color = AppColors.gray500
      ..strokeWidth = 2;

    for (var i = 0; i < values.length; i++) {
      final x = i * slot + (slot - barWidth) / 2;
      if (values[i] <= 0 || maxValue <= 0) {
        // A day with nothing: a short grey tick so the day is still visible.
        canvas.drawLine(Offset(x, size.height - 1), Offset(x + barWidth, size.height - 1), zero);
        continue;
      }
      final barHeight = (values[i] / maxValue) * (size.height - 2);
      canvas.drawRect(Rect.fromLTWH(x, size.height - barHeight, barWidth, barHeight), bar);
    }
  }

  @override
  bool shouldRepaint(covariant _BarPainter oldDelegate) => oldDelegate.values != values;
}
