/// Page maths for the invoice, kept free of drawing code so it can be tested.
class InvoicePlan {
  const InvoicePlan({required this.pages, required this.tailOnOwnPage});

  /// Row indexes on each page, in order. Always at least one page.
  final List<List<int>> pages;

  /// The totals and footer did not fit under the last rows, so they get a page of their own.
  final bool tailOnOwnPage;

  int get pageCount => pages.length + (tailOnOwnPage ? 1 : 0);
}

/// Splits table rows over pages.
///
/// [firstPageSpace] and [otherPageSpace] are the heights left for rows on the first page (under the
/// header) and on the later pages. [tailHeight] is the height of the totals and footer block that
/// follows the last row. A row taller than a whole page still gets a page, so this always ends.
InvoicePlan planInvoicePages(
  List<double> rowHeights, {
  required double firstPageSpace,
  required double otherPageSpace,
  required double tailHeight,
}) {
  final pages = <List<int>>[<int>[]];
  var space = firstPageSpace;
  var used = 0.0;
  for (var i = 0; i < rowHeights.length; i++) {
    final h = rowHeights[i];
    final isFirstOnPage = pages.last.isEmpty;
    if (!isFirstOnPage && used + h > space) {
      pages.add(<int>[]);
      space = otherPageSpace;
      used = 0;
    }
    pages.last.add(i);
    used += h;
  }
  final tailOnOwnPage = used + tailHeight > space;
  return InvoicePlan(pages: pages, tailOnOwnPage: tailOnOwnPage);
}
