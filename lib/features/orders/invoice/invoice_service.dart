import 'dart:typed_data';

import 'package:build_ai/features/orders/invoice/invoice_data.dart';
import 'package:build_ai/features/orders/invoice/invoice_renderer.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

/// Builds the invoice PDF and hands it to the phone or browser to save, share or print.
class InvoiceService {
  const InvoiceService();

  Future<Uint8List> buildPdf(InvoiceData data) async {
    final pages = await const InvoiceRenderer().render(data);
    final document = pw.Document(title: 'Invoice #${data.orderNo}', author: data.shopName);
    for (final png in pages) {
      final image = pw.MemoryImage(png);
      document.addPage(
        pw.Page(
          pageFormat: PdfPageFormat.a4,
          margin: pw.EdgeInsets.zero,
          build: (context) => pw.Image(image, fit: pw.BoxFit.fill),
        ),
      );
    }
    return document.save();
  }

  /// Android: the share sheet. Web: downloads the file.
  Future<void> share(InvoiceData data) async {
    final bytes = await buildPdf(data);
    await Printing.sharePdf(bytes: bytes, filename: data.fileName);
  }

  /// Opens the system print dialog.
  Future<void> print(InvoiceData data) async {
    final bytes = await buildPdf(data);
    await Printing.layoutPdf(name: data.fileName, onLayout: (format) async => bytes);
  }
}
