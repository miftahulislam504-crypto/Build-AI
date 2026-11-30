/// One Asia/Dhaka day of the analytics (a row of analytics_daily).
class DailyStat {
  const DailyStat({
    required this.day,
    required this.orders,
    required this.sales,
    required this.messenger,
    required this.whatsapp,
    required this.manual,
    required this.cancelled,
    required this.aiReplies,
    required this.creditReplies,
  });

  /// yyyy-mm-dd.
  final String day;
  final int orders;

  /// Confirmed, booked, in transit and delivered orders created that day.
  final double sales;
  final int messenger;
  final int whatsapp;
  final int manual;
  final int cancelled;

  /// Replies counted against the plan.
  final int aiReplies;

  /// Replies counted against extra messages.
  final int creditReplies;

  int get totalAiReplies => aiReplies + creditReplies;

  factory DailyStat.fromJson(Map<String, dynamic> json) {
    int whole(Object? v) => (v as num?)?.toInt() ?? 0;
    return DailyStat(
      day: (json['day'] as String?) ?? '',
      orders: whole(json['orders']),
      sales: (json['sales'] as num?)?.toDouble() ?? 0,
      messenger: whole(json['messenger']),
      whatsapp: whole(json['whatsapp']),
      manual: whole(json['manual']),
      cancelled: whole(json['cancelled']),
      aiReplies: whole(json['ai_replies']),
      creditReplies: whole(json['credit_replies']),
    );
  }
}

/// Totals over a range of days.
class AnalyticsTotals {
  const AnalyticsTotals({
    required this.orders,
    required this.sales,
    required this.messenger,
    required this.whatsapp,
    required this.manual,
    required this.cancelled,
    required this.aiReplies,
  });

  final int orders;
  final double sales;
  final int messenger;
  final int whatsapp;
  final int manual;
  final int cancelled;
  final int aiReplies;

  factory AnalyticsTotals.of(List<DailyStat> days) {
    var orders = 0;
    var sales = 0.0;
    var messenger = 0;
    var whatsapp = 0;
    var manual = 0;
    var cancelled = 0;
    var ai = 0;
    for (final d in days) {
      orders += d.orders;
      sales += d.sales;
      messenger += d.messenger;
      whatsapp += d.whatsapp;
      manual += d.manual;
      cancelled += d.cancelled;
      ai += d.totalAiReplies;
    }
    return AnalyticsTotals(
      orders: orders,
      sales: sales,
      messenger: messenger,
      whatsapp: whatsapp,
      manual: manual,
      cancelled: cancelled,
      aiReplies: ai,
    );
  }

  /// Share of orders that came from [count], as a whole percent (0 when there are no orders).
  int percent(int count) => orders == 0 ? 0 : ((count * 100) / orders).round();
}
