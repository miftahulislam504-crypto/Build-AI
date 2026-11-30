import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:build_ai/core/theme/app_theme.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/features/orders/invoice/invoice_data.dart';
import 'package:build_ai/features/orders/invoice/invoice_layout.dart';
import 'package:flutter/widgets.dart';

/// Draws an invoice as page images (A4, black on white).
///
/// Why images: Bengali needs complex text shaping (conjuncts, vowel signs that move). Flutter's own
/// text engine does that correctly with the bundled Noto Sans Bengali, while the pdf package does
/// not shape Bengali. So the pages are drawn here, and the PDF only wraps the images. The text in
/// the PDF is therefore not selectable.
class InvoiceRenderer {
  const InvoiceRenderer();

  // A4 in PDF points. The canvas is scaled up for sharpness when it is turned into an image.
  static const double pageWidth = 595;
  static const double pageHeight = 842;
  static const double margin = 40;
  static const double contentWidth = pageWidth - 2 * margin;

  // Table columns (they add up to contentWidth).
  static const double _itemCol = 255;
  static const double _qtyCol = 50;
  static const double _priceCol = 100;
  static const double _amountCol = 110;

  static const Color _ink = AppColors.black;
  static const Color _muted = AppColors.gray500;
  static const Color _line = AppColors.gray300;

  TextStyle _style(double size, {FontWeight weight = FontWeight.w400, Color color = _ink}) {
    return TextStyle(
      fontFamily: AppTheme.latinFamily,
      fontFamilyFallback: AppTheme.fallbackFamilies,
      fontSize: size,
      fontWeight: weight,
      height: 1.35,
      color: color,
    );
  }

  TextPainter _text(
    String text,
    TextStyle style,
    double width, {
    TextAlign align = TextAlign.left,
  }) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
      textAlign: align,
    );
    painter.layout(minWidth: width, maxWidth: width);
    return painter;
  }

  /// One PNG per page.
  Future<List<Uint8List>> render(InvoiceData data, {double scale = 3}) async {
    final labels = data.labels;

    // ---- measure ----
    final header = _Header(this, data);
    final tableHead = _TableHead(this, labels);
    final rows = <_Row>[for (final line in data.lines) _Row(this, line.label, line.quantity, line.unitPrice)];
    final tail = _Tail(this, data);

    const pageBottom = pageHeight - margin - 16; // keeps room for the page number
    final firstSpace = pageBottom - margin - header.height - tableHead.height;
    final otherSpace = pageBottom - margin - tableHead.height;
    final plan = planInvoicePages(
      <double>[for (final r in rows) r.height],
      firstPageSpace: firstSpace,
      otherPageSpace: otherSpace,
      tailHeight: tail.height,
    );

    // ---- draw ----
    final pages = <Uint8List>[];
    final total = plan.pageCount;
    for (var p = 0; p < total; p++) {
      final recorder = ui.PictureRecorder();
      final canvas = Canvas(recorder, Rect.fromLTWH(0, 0, pageWidth * scale, pageHeight * scale));
      canvas.scale(scale, scale);
      canvas.drawRect(
        const Rect.fromLTWH(0, 0, pageWidth, pageHeight),
        Paint()..color = AppColors.white,
      );
      canvas.save();
      var y = margin;
      final isTailPage = plan.tailOnOwnPage && p == plan.pages.length;
      if (!isTailPage) {
        if (p == 0) y = header.paint(canvas, y);
        y = tableHead.paint(canvas, y);
        for (final index in plan.pages[p]) {
          y = rows[index].paint(canvas, y);
        }
      }
      final isLastRowPage = p == plan.pages.length - 1;
      if (isTailPage || (isLastRowPage && !plan.tailOnOwnPage)) {
        tail.paint(canvas, y + 8);
      }
      if (total > 1) {
        final label = _text('${labels.page} ${p + 1} / $total', _style(9, color: _muted), contentWidth, align: TextAlign.center);
        label.paint(canvas, Offset(margin, pageHeight - margin));
      }
      canvas.restore();

      final picture = recorder.endRecording();
      final image = await picture.toImage((pageWidth * scale).round(), (pageHeight * scale).round());
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      picture.dispose();
      if (bytes == null) throw StateError('Could not draw the invoice.');
      pages.add(bytes.buffer.asUint8List());
    }
    return pages;
  }
}

// ---------------------------------------------------------------------------
// Blocks. Each one measures itself first (height) and paints from a given y, returning the next y.
// ---------------------------------------------------------------------------

class _Header {
  _Header(InvoiceRenderer r, InvoiceData d) {
    const left = InvoiceRenderer.contentWidth * 0.58;
    const right = InvoiceRenderer.contentWidth - left;

    _shop = r._text(d.shopName, r._style(20, weight: FontWeight.w700), left);
    final contact = <String>[
      if (d.shopPhone != null) d.shopPhone!,
      if (d.shopAddress != null) d.shopAddress!,
    ].join('\n');
    _contact = contact.isEmpty ? null : r._text(contact, r._style(10.5, color: InvoiceRenderer._muted), left);

    _title = r._text(d.labels.invoice, r._style(20, weight: FontWeight.w700), right, align: TextAlign.right);
    _meta = r._text(
      '${d.labels.number} #${d.orderNo}\n${d.labels.date}: ${d.dateLabel}',
      r._style(11),
      right,
      align: TextAlign.right,
    );

    _billTo = r._text(d.labels.billTo, r._style(9.5, color: InvoiceRenderer._muted), InvoiceRenderer.contentWidth);
    final who = <String>[
      if (d.customerName != null) d.customerName!,
      if (d.customerPhone != null) d.customerPhone!,
      if (d.customerAddress != null) d.customerAddress!,
    ];
    _who = who.isEmpty
        ? null
        : r._text(who.join('\n'), r._style(11.5, weight: FontWeight.w500), InvoiceRenderer.contentWidth);

    final leftHeight = _shop.height + (_contact == null ? 0 : 4 + _contact!.height);
    final rightHeight = _title.height + 4 + _meta.height;
    _topHeight = leftHeight > rightHeight ? leftHeight : rightHeight;
    height = _topHeight + 16 + 1 + 14 + _billTo.height + 2 + (_who?.height ?? 0) + 22;
  }

  late final TextPainter _shop;
  late final TextPainter? _contact;
  late final TextPainter _title;
  late final TextPainter _meta;
  late final TextPainter _billTo;
  late final TextPainter? _who;
  late final double _topHeight;
  late final double height;

  double paint(Canvas canvas, double y) {
    _shop.paint(canvas, Offset(InvoiceRenderer.margin, y));
    if (_contact != null) _contact!.paint(canvas, Offset(InvoiceRenderer.margin, y + _shop.height + 4));
    const rightX = InvoiceRenderer.margin + InvoiceRenderer.contentWidth * 0.58;
    _title.paint(canvas, Offset(rightX, y));
    _meta.paint(canvas, Offset(rightX, y + _title.height + 4));

    var next = y + _topHeight + 16;
    canvas.drawLine(
      Offset(InvoiceRenderer.margin, next),
      Offset(InvoiceRenderer.margin + InvoiceRenderer.contentWidth, next),
      Paint()
        ..color = InvoiceRenderer._ink
        ..strokeWidth = 1,
    );
    next += 14;
    _billTo.paint(canvas, Offset(InvoiceRenderer.margin, next));
    next += _billTo.height + 2;
    if (_who != null) {
      _who!.paint(canvas, Offset(InvoiceRenderer.margin, next));
      next += _who!.height;
    }
    return next + 22;
  }
}

class _TableHead {
  _TableHead(InvoiceRenderer r, InvoiceLabels l) {
    final style = r._style(10, weight: FontWeight.w600);
    _cells = <TextPainter>[
      r._text(l.item, style, InvoiceRenderer._itemCol - 8),
      r._text(l.qty, style, InvoiceRenderer._qtyCol, align: TextAlign.right),
      r._text(l.price, style, InvoiceRenderer._priceCol, align: TextAlign.right),
      r._text(l.amount, style, InvoiceRenderer._amountCol, align: TextAlign.right),
    ];
    height = _cells.map((c) => c.height).reduce((a, b) => a > b ? a : b) + 14;
  }

  late final List<TextPainter> _cells;
  late final double height;

  double paint(Canvas canvas, double y) {
    var x = InvoiceRenderer.margin;
    final widths = <double>[
      InvoiceRenderer._itemCol,
      InvoiceRenderer._qtyCol,
      InvoiceRenderer._priceCol,
      InvoiceRenderer._amountCol,
    ];
    for (var i = 0; i < _cells.length; i++) {
      _cells[i].paint(canvas, Offset(x, y + 4));
      x += widths[i];
    }
    final lineY = y + height - 4;
    canvas.drawLine(
      Offset(InvoiceRenderer.margin, lineY),
      Offset(InvoiceRenderer.margin + InvoiceRenderer.contentWidth, lineY),
      Paint()
        ..color = InvoiceRenderer._ink
        ..strokeWidth = 0.8,
    );
    return y + height;
  }
}

class _Row {
  _Row(InvoiceRenderer r, String label, int quantity, double unitPrice) {
    final style = r._style(11);
    _name = r._text(label, style, InvoiceRenderer._itemCol - 8);
    _qty = r._text('$quantity', style, InvoiceRenderer._qtyCol, align: TextAlign.right);
    _price = r._text(formatTaka(unitPrice), style, InvoiceRenderer._priceCol, align: TextAlign.right);
    _amount = r._text(formatTaka(quantity * unitPrice), style, InvoiceRenderer._amountCol, align: TextAlign.right);
    final tallest = <double>[_name.height, _qty.height, _price.height, _amount.height]
        .reduce((a, b) => a > b ? a : b);
    height = tallest + 14;
  }

  late final TextPainter _name;
  late final TextPainter _qty;
  late final TextPainter _price;
  late final TextPainter _amount;
  late final double height;

  double paint(Canvas canvas, double y) {
    var x = InvoiceRenderer.margin;
    _name.paint(canvas, Offset(x, y + 6));
    x += InvoiceRenderer._itemCol;
    _qty.paint(canvas, Offset(x, y + 6));
    x += InvoiceRenderer._qtyCol;
    _price.paint(canvas, Offset(x, y + 6));
    x += InvoiceRenderer._priceCol;
    _amount.paint(canvas, Offset(x, y + 6));
    final lineY = y + height;
    canvas.drawLine(
      Offset(InvoiceRenderer.margin, lineY),
      Offset(InvoiceRenderer.margin + InvoiceRenderer.contentWidth, lineY),
      Paint()
        ..color = InvoiceRenderer._line
        ..strokeWidth = 0.5,
    );
    return y + height;
  }
}

/// Totals, the note and the thank-you line.
class _Tail {
  _Tail(InvoiceRenderer r, InvoiceData d) {
    const boxWidth = 250.0;
    const labelWidth = 130.0;
    const valueWidth = boxWidth - labelWidth;
    final normal = r._style(11);
    final bold = r._style(13, weight: FontWeight.w700);

    void add(String label, String value, TextStyle style) {
      _totals.add(r._text(label, style, labelWidth));
      _totals.add(r._text(value, style, valueWidth, align: TextAlign.right));
    }

    add(d.labels.subtotal, formatTaka(d.subtotal), normal);
    add(d.labels.delivery, formatTaka(d.deliveryCharge), normal);
    if (d.discount > 0) add(d.labels.discount, '-${formatTaka(d.discount)}', normal);
    _lastRowStart = _totals.length;
    add(d.labels.total, formatTaka(d.total), bold);

    var h = 0.0;
    for (var i = 0; i < _totals.length; i += 2) {
      h += _totals[i].height + 4;
    }
    // 10 below the rows, 8 more for the rule above the total.
    _totalsHeight = h + 18;

    if (d.note != null) {
      _noteLabel = r._text(d.labels.note, r._style(9.5, color: InvoiceRenderer._muted), InvoiceRenderer.contentWidth);
      _note = r._text(d.note!, r._style(11), InvoiceRenderer.contentWidth);
    }
    _thanks = r._text(
      d.labels.thanks,
      r._style(10.5, color: InvoiceRenderer._muted),
      InvoiceRenderer.contentWidth,
      align: TextAlign.center,
    );
    height = _totalsHeight +
        (_note == null ? 0 : 16 + _noteLabel!.height + _note!.height) +
        28 +
        _thanks.height;
  }

  final List<TextPainter> _totals = <TextPainter>[];
  late final int _lastRowStart;
  late final double _totalsHeight;
  TextPainter? _noteLabel;
  TextPainter? _note;
  late final TextPainter _thanks;
  late final double height;

  double paint(Canvas canvas, double y) {
    const boxWidth = 250.0;
    final boxX = InvoiceRenderer.margin + InvoiceRenderer.contentWidth - boxWidth;
    var cursor = y;
    for (var i = 0; i < _totals.length; i += 2) {
      if (i == _lastRowStart) {
        canvas.drawLine(
          Offset(boxX, cursor + 2),
          Offset(boxX + boxWidth, cursor + 2),
          Paint()
            ..color = InvoiceRenderer._ink
            ..strokeWidth = 0.8,
        );
        cursor += 8;
      }
      _totals[i].paint(canvas, Offset(boxX, cursor));
      _totals[i + 1].paint(canvas, Offset(boxX + 130, cursor));
      cursor += _totals[i].height + 4;
    }
    cursor = y + _totalsHeight;
    if (_note != null) {
      cursor += 16;
      _noteLabel!.paint(canvas, Offset(InvoiceRenderer.margin, cursor));
      cursor += _noteLabel!.height;
      _note!.paint(canvas, Offset(InvoiceRenderer.margin, cursor));
      cursor += _note!.height;
    }
    cursor += 28;
    _thanks.paint(canvas, Offset(InvoiceRenderer.margin, cursor));
    return cursor + _thanks.height;
  }
}
