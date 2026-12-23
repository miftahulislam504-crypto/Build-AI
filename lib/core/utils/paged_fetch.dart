import 'dart:math' as math;

/// Reads up to [max] rows in pages of [pageSize].
///
/// The API cuts every answer at the project's "Max rows" (1000 on a new Supabase project) however large a limit is
/// asked for, and it says nothing when it cuts. A list that asks for 2000 rows therefore got 1000 and looked
/// complete. This asks page by page instead and stops when a page comes back shorter than asked (the end of the
/// data) or [max] rows are in hand.
///
/// The query behind [fetchPage] must have a total order (for example a column and then the id), or a row can come
/// twice or not at all across pages. [pageSize] is the project's cap: do not set it higher than that.
///
/// [fetchPage] gets the first and the last row index of the page, both inclusive, as `range(from, to)` expects.
Future<List<T>> fetchPaged<T>({
  required int max,
  required Future<List<T>> Function(int from, int to) fetchPage,
  int pageSize = 1000,
}) async {
  assert(max >= 0 && pageSize > 0);
  final rows = <T>[];
  while (rows.length < max) {
    final from = rows.length;
    final to = math.min(from + pageSize, max) - 1;
    final page = await fetchPage(from, to);
    rows.addAll(page);
    if (page.length < to - from + 1) break;
  }
  return rows;
}
