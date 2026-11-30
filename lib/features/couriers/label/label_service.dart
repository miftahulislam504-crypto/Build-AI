import 'dart:math' as math;
import 'dart:typed_data';

import 'package:build_ai/features/couriers/label/label_data.dart';
import 'package:build_ai/features/couriers/label/label_renderer.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

/// Builds the parcel label PDF (A6, with a QR code of the tracking code) and hands it to the phone or
/// browser to save, share or print.
class LabelService {
  const LabelService();

  static const double _qrSize = 96;
  static const double _qrSpace = 16 + _qrSize + 16;

  Future<Uint8List> buildPdf(ParcelLabelData data) async {
    final text = await const LabelRenderer().render(data);
    final image = pw.MemoryImage(text.png);
    // A6 unless the address is so long that the label needs more room.
    final pageHeight = math.max(PdfPageFormat.a6.height, text.height + _qrSpace);

    final document = pw.Document(title: 'Label #${data.orderNo}', author: data.shopName);
    document.addPage(
      pw.Page(
        pageFormat: PdfPageFormat(LabelRenderer.width, pageHeight),
        margin: pw.EdgeInsets.zero,
        build: (context) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: <pw.Widget>[
            pw.Image(image, width: LabelRenderer.width, height: text.height),
            pw.SizedBox(height: 8),
            pw.Center(
              child: pw.BarcodeWidget(
                barcode: pw.Barcode.qrCode(),
                data: data.qrText,
                width: _qrSize,
                height: _qrSize,
              ),
            ),
          ],
        ),
      ),
    );
    return document.save();
  }

  /// Android: the share sheet. Web: downloads the file.
  Future<void> share(ParcelLabelData data) async {
    final bytes = await buildPdf(data);
    await Printing.sharePdf(bytes: bytes, filename: data.fileName);
  }

  /// Opens the system print dialog.
  Future<void> print(ParcelLabelData data) async {
    final bytes = await buildPdf(data);
    await Printing.layoutPdf(name: data.fileName, onLayout: (format) async => bytes);
  }
}
