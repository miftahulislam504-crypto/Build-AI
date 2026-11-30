import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:build_ai/core/theme/app_theme.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/features/couriers/label/label_data.dart';
import 'package:flutter/widgets.dart';

/// The text part of a label, drawn as an image (A6 width, black on white).
///
/// Why an image: the customer's name and address are often Bengali, which needs complex text shaping.
/// Flutter's text engine does it correctly with the bundled Noto Sans Bengali; the pdf package does not.
/// The invoice is drawn the same way. The QR code is added to the PDF as a real code (not an image) by
/// the label service, so it scans sharply.
class LabelImage {
  const LabelImage({required this.png, required this.height});

  final Uint8List png;

  /// In PDF points.
  final double height;
}

class LabelRenderer {
  const LabelRenderer();

  /// A6 in PDF points.
  static const double width = 298;
  static const double margin = 16;
  static const double contentWidth = width - 2 * margin;

  static const Color _ink = AppColors.black;
  static const Color _muted = AppColors.gray500;
  static const Color _line = AppColors.gray300;

  TextStyle _style(double size, {FontWeight weight = FontWeight.w400, Color color = _ink}) {
    return TextStyle(
      fontFamily: AppTheme.latinFamily,
      fontFamilyFallback: AppTheme.fallbackFamilies,
      fontSize: size,
      fontWeight: weight,
      height: 1.3,
      color: color,
    );
  }

  TextPainter _text(String text, TextStyle style) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
    );
    painter.layout(minWidth: contentWidth, maxWidth: contentWidth);
    return painter;
  }

  /// The pieces of the label from top to bottom: a text, or a rule, each with space above it.
  List<_Piece> _pieces(ParcelLabelData d) {
    return <_Piece>[
      _Piece.text(_text(d.courierName, _style(20, weight: FontWeight.w700)), 0),
      _Piece.text(_text('Order #${d.orderNo}  |  ${d.shopName}', _style(10.5, color: _muted)), 2),
      _Piece.rule(8),
      _Piece.text(_text('TO', _style(9, color: _muted)), 8),
      _Piece.text(_text(d.customerName.isEmpty ? 'Customer' : d.customerName, _style(16, weight: FontWeight.w700)), 2),
      if (d.customerPhone.isNotEmpty) _Piece.text(_text(d.customerPhone, _style(14, weight: FontWeight.w700)), 2),
      if (d.customerAddress.isNotEmpty) _Piece.text(_text(d.customerAddress, _style(12)), 4),
      _Piece.rule(10),
      if (d.codLine.isNotEmpty) _Piece.text(_text(d.codLine, _style(20, weight: FontWeight.w700)), 8),
      if (d.itemsText.isNotEmpty) _Piece.text(_text(d.itemsText, _style(10.5, color: _muted)), 4),
      if (d.weightLine.isNotEmpty) _Piece.text(_text(d.weightLine, _style(10.5, color: _muted)), 2),
      _Piece.rule(10),
      _Piece.text(_text('TRACKING', _style(9, color: _muted)), 8),
      _Piece.text(_text(d.trackingCode, _style(14, weight: FontWeight.w700)), 2),
    ];
  }

  Future<LabelImage> render(ParcelLabelData data, {double scale = 3}) async {
    final pieces = _pieces(data);
    var height = margin;
    for (final piece in pieces) {
      height += piece.gap + piece.height;
    }
    height += margin;

    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder, Rect.fromLTWH(0, 0, width * scale, height * scale));
    canvas.scale(scale, scale);
    canvas.drawRect(Rect.fromLTWH(0, 0, width, height), Paint()..color = AppColors.white);

    var y = margin;
    for (final piece in pieces) {
      y += piece.gap;
      final painter = piece.painter;
      if (painter == null) {
        canvas.drawLine(Offset(margin, y), Offset(width - margin, y), Paint()..color = _line..strokeWidth = 1);
      } else {
        painter.paint(canvas, Offset(margin, y));
      }
      y += piece.height;
    }

    final picture = recorder.endRecording();
    final image = await picture.toImage((width * scale).round(), (height * scale).round());
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    picture.dispose();
    if (bytes == null) throw StateError('Could not draw the label.');
    return LabelImage(png: bytes.buffer.asUint8List(), height: height);
  }
}

class _Piece {
  _Piece.text(TextPainter this.painter, this.gap);

  _Piece.rule(this.gap) : painter = null;

  final TextPainter? painter;
  final double gap;

  double get height => painter?.height ?? 1;
}
