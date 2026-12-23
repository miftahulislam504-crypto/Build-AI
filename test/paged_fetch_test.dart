import 'package:build_ai/core/utils/paged_fetch.dart';
import 'package:flutter_test/flutter_test.dart';

/// A stand-in for the API: it holds [total] rows and, like Supabase, never returns more than [cap] rows for one
/// request however large a range is asked for.
class _FakeApi {
  _FakeApi(this.total, {this.cap = 1000});

  final int total;
  final int cap;
  final List<List<int>> calls = <List<int>>[];

  Future<List<int>> page(int from, int to) async {
    calls.add(<int>[from, to]);
    final wanted = to - from + 1;
    final count = wanted < cap ? wanted : cap;
    return <int>[
      for (var i = from; i < total && i < from + count; i++) i,
    ];
  }
}

void main() {
  group('fetchPaged', () {
    test('a short list takes one request and is returned whole', () async {
      final api = _FakeApi(37);
      final rows = await fetchPaged<int>(max: 2000, fetchPage: api.page);
      expect(rows.length, 37);
      expect(api.calls, <List<int>>[
        <int>[0, 999],
      ]);
    });

    test('an empty list takes one request', () async {
      final api = _FakeApi(0);
      final rows = await fetchPaged<int>(max: 2000, fetchPage: api.page);
      expect(rows, <int>[]);
      expect(api.calls.length, 1);
    });

    test('reads 2000 rows in two pages and stops at the limit', () async {
      final api = _FakeApi(2300);
      final rows = await fetchPaged<int>(max: 2000, fetchPage: api.page);
      expect(rows.length, 2000);
      expect(rows.first, 0);
      expect(rows.last, 1999);
      expect(api.calls, <List<int>>[
        <int>[0, 999],
        <int>[1000, 1999],
      ]);
    });

    test('rows come back in order, none twice, none missing', () async {
      final api = _FakeApi(2500);
      final rows = await fetchPaged<int>(max: 5000, fetchPage: api.page);
      expect(rows, <int>[for (var i = 0; i < 2500; i++) i]);
    });

    test('a list of exactly one full page asks for the next page, gets nothing and stops', () async {
      final api = _FakeApi(1000);
      final rows = await fetchPaged<int>(max: 5000, fetchPage: api.page);
      expect(rows.length, 1000);
      expect(api.calls, <List<int>>[
        <int>[0, 999],
        <int>[1000, 1999],
      ]);
    });

    test('a limit above the data and a multiple of the page stops at the limit', () async {
      final api = _FakeApi(9000);
      final rows = await fetchPaged<int>(max: 5000, fetchPage: api.page);
      expect(rows.length, 5000);
      expect(api.calls.length, 5);
      expect(api.calls.last, <int>[4000, 4999]);
    });

    test('a limit under one page asks for exactly that many rows', () async {
      final api = _FakeApi(900);
      final rows = await fetchPaged<int>(max: 300, fetchPage: api.page);
      expect(rows.length, 300);
      expect(api.calls, <List<int>>[
        <int>[0, 299],
      ]);
    });

    test('a smaller page size is used as given', () async {
      final api = _FakeApi(250, cap: 100);
      final rows = await fetchPaged<int>(max: 1000, pageSize: 100, fetchPage: api.page);
      expect(rows.length, 250);
      expect(api.calls.map((c) => c.first).toList(), <int>[0, 100, 200]);
    });

    test('the old way, one request for 2000 rows, got 1000 and no warning; paging gets all of them', () async {
      final api = _FakeApi(1800);
      final oneRequest = await api.page(0, 1999);
      expect(oneRequest.length, 1000);

      final paged = await fetchPaged<int>(max: 2000, fetchPage: api.page);
      expect(paged.length, 1800);
    });
  });
}
