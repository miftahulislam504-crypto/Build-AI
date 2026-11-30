import 'package:build_ai/features/analytics/domain/analytics.dart';
import 'package:flutter_test/flutter_test.dart';

DailyStat day(
  String d, {
  int orders = 0,
  double sales = 0,
  int messenger = 0,
  int whatsapp = 0,
  int manual = 0,
  int cancelled = 0,
  int ai = 0,
  int credit = 0,
}) {
  return DailyStat(
    day: d,
    orders: orders,
    sales: sales,
    messenger: messenger,
    whatsapp: whatsapp,
    manual: manual,
    cancelled: cancelled,
    aiReplies: ai,
    creditReplies: credit,
  );
}

void main() {
  test('DailyStat.fromJson reads a row of analytics_daily', () {
    final stat = DailyStat.fromJson(<String, dynamic>{
      'day': '2026-11-20',
      'orders': 4,
      'sales': 5200.5,
      'messenger': 2,
      'whatsapp': 1,
      'manual': 1,
      'cancelled': 1,
      'ai_replies': 30,
      'credit_replies': 5,
    });
    expect(stat.day, '2026-11-20');
    expect(stat.orders, 4);
    expect(stat.sales, 5200.5);
    expect(stat.totalAiReplies, 35);
  });

  test('missing numbers read as zero', () {
    final stat = DailyStat.fromJson(<String, dynamic>{'day': '2026-11-20'});
    expect(stat.orders, 0);
    expect(stat.sales, 0);
    expect(stat.totalAiReplies, 0);
  });

  group('AnalyticsTotals', () {
    final totals = AnalyticsTotals.of(<DailyStat>[
      day('2026-11-18', orders: 2, sales: 1000, messenger: 1, manual: 1, ai: 10),
      day('2026-11-19'),
      day('2026-11-20', orders: 3, sales: 2500.5, messenger: 1, whatsapp: 1, manual: 1, cancelled: 1, ai: 20, credit: 4),
    ]);

    test('adds up the days', () {
      expect(totals.orders, 5);
      expect(totals.sales, 3500.5);
      expect(totals.messenger, 2);
      expect(totals.whatsapp, 1);
      expect(totals.manual, 2);
      expect(totals.cancelled, 1);
      expect(totals.aiReplies, 34);
    });

    test('percent of orders per source', () {
      expect(totals.percent(totals.messenger), 40);
      expect(totals.percent(totals.manual), 40);
      expect(totals.percent(totals.whatsapp), 20);
    });

    test('no orders means no percent and no division by zero', () {
      final empty = AnalyticsTotals.of(<DailyStat>[day('2026-11-20')]);
      expect(empty.percent(0), 0);
      expect(AnalyticsTotals.of(const <DailyStat>[]).orders, 0);
    });
  });
}
