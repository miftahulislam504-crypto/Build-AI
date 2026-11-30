import 'package:build_ai/features/content/domain/content.dart' show ContentCredits;

/// What the ads are for. Strings are what the server expects.
abstract final class AdPlanGoal {
  static const String whatsapp = 'messages_whatsapp';
  static const String messenger = 'messages_messenger';
  static const String sales = 'sales';
  static const String traffic = 'traffic';
  static const String awareness = 'awareness';
  static const List<String> all = <String>[whatsapp, messenger, sales, traffic, awareness];

  static String label(String goal) => switch (goal) {
        whatsapp => 'Chats on WhatsApp',
        messenger => 'Chats on Messenger',
        sales => 'Sales on my website',
        traffic => 'Visits to my website',
        _ => 'Reach and awareness',
      };

  /// One line under the goal choice.
  static String hint(String goal) => switch (goal) {
        whatsapp => 'Click-to-WhatsApp ads. Your AI agent answers the chats and takes the orders.',
        messenger => 'Click-to-Messenger ads. Your AI agent answers the chats and takes the orders.',
        sales => 'People tap the ad and buy on your website. Needs the Meta Pixel on the site.',
        traffic => 'People tap the ad and visit your website or Page.',
        _ => 'As many of the right people as possible see your shop and product.',
      };

  static bool isMessages(String goal) => goal == whatsapp || goal == messenger;
}

abstract final class AdPlanLanguage {
  static const String bn = 'bn';
  static const String en = 'en';
  static const List<String> all = <String>[bn, en];

  static String label(String language) => language == bn ? 'Bengali' : 'English';
}

abstract final class AdPlanBudgetMode {
  static const String daily = 'daily';
  static const String total = 'total';
  static const List<String> all = <String>[daily, total];

  static String label(String mode) => mode == total ? 'Total budget' : 'Daily budget';
}

class AdPlanDivision {
  const AdPlanDivision(this.key, this.label);

  final String key;
  final String label;

  static const List<AdPlanDivision> all = <AdPlanDivision>[
    AdPlanDivision('dhaka', 'Dhaka'),
    AdPlanDivision('chattogram', 'Chattogram'),
    AdPlanDivision('rajshahi', 'Rajshahi'),
    AdPlanDivision('khulna', 'Khulna'),
    AdPlanDivision('barishal', 'Barishal'),
    AdPlanDivision('sylhet', 'Sylhet'),
    AdPlanDivision('rangpur', 'Rangpur'),
    AdPlanDivision('mymensingh', 'Mymensingh'),
  ];
}

class AdPlanCategory {
  const AdPlanCategory(this.key, this.label);

  final String key;
  final String label;

  static const List<AdPlanCategory> all = <AdPlanCategory>[
    AdPlanCategory('fashion', 'Fashion'),
    AdPlanCategory('electronics', 'Electronics'),
    AdPlanCategory('food', 'Food'),
    AdPlanCategory('beauty', 'Beauty'),
    AdPlanCategory('home', 'Home'),
    AdPlanCategory('grocery', 'Grocery'),
    AdPlanCategory('kids', 'Kids'),
    AdPlanCategory('health', 'Health'),
    AdPlanCategory('gifts', 'Gifts and accessories'),
    AdPlanCategory('other', 'Other'),
  ];
}

class AdPlanException implements Exception {
  AdPlanException(this.message, {this.limitReached = false, this.busy = false});

  final String message;

  /// True when the shop has used all its ad plans this month.
  final bool limitReached;

  /// True when another plan is still being written.
  final bool busy;

  @override
  String toString() => message;
}

String _s(Object? value) => value is String ? value : '';

int _i(Object? value) => value is num ? value.toInt() : 0;

double _d(Object? value) => value is num ? value.toDouble() : 0;

Map<String, dynamic> _map(Object? value) => value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

List<Map<String, dynamic>> _maps(Object? value) =>
    value is List ? value.whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList() : <Map<String, dynamic>>[];

List<String> _strings(Object? value) =>
    value is List ? value.whereType<String>().where((t) => t.trim().isNotEmpty).toList() : <String>[];

/// 7000 -> "7,000".
String groupDigits(int value) {
  final text = value.abs().toString();
  final out = StringBuffer();
  for (var i = 0; i < text.length; i++) {
    if (i > 0 && (text.length - i) % 3 == 0) out.write(',');
    out.write(text[i]);
  }
  return value < 0 ? '-$out' : out.toString();
}

/// 7000 -> the taka sign and "7,000".
String taka(int value) => '\u09F3${groupDigits(value)}';

String _plain(double value) => value == value.roundToDouble() ? groupDigits(value.round()) : value.toStringAsFixed(1);

/// What the form needs to know: credits left, the limits of a plan and whether the server can write plans.
class AdPlanStatus {
  const AdPlanStatus({
    required this.configured,
    required this.credits,
    required this.minDailyBudget,
    required this.maxTotalBudget,
    required this.minDays,
    required this.maxDays,
    this.packVersion,
    this.packAsOf,
  });

  factory AdPlanStatus.fromJson(Map<String, dynamic> json) {
    final limits = _map(json['limits']);
    final pack = json['pack'];
    int limit(String key, int fallback) => _i(limits[key]) == 0 ? fallback : _i(limits[key]);
    return AdPlanStatus(
      configured: json['configured'] != false,
      credits: ContentCredits.fromJson(json['credits']),
      minDailyBudget: limit('min_daily_budget', 100),
      maxTotalBudget: limit('max_total_budget', 1000000),
      minDays: limit('min_days', 7),
      maxDays: limit('max_days', 30),
      packVersion: pack is Map ? _i(pack['version']) : null,
      packAsOf: pack is Map ? _s(pack['as_of']) : null,
    );
  }

  final bool configured;
  final ContentCredits credits;
  final int minDailyBudget;
  final int maxTotalBudget;
  final int minDays;
  final int maxDays;
  final int? packVersion;
  final String? packAsOf;
}

class AdStep {
  const AdStep({required this.title, required this.detail});

  factory AdStep.fromJson(Map<String, dynamic> json) => AdStep(title: _s(json['title']), detail: _s(json['detail']));

  final String title;
  final String detail;
}

class AdCopyText {
  const AdCopyText({required this.angle, required this.headline, required this.primaryText, required this.cta});

  factory AdCopyText.fromJson(Map<String, dynamic> json) => AdCopyText(
        angle: _s(json['angle']),
        headline: _s(json['headline']),
        primaryText: _s(json['primary_text']),
        cta: _s(json['cta']),
      );

  final String angle;
  final String headline;
  final String primaryText;
  final String cta;

  /// The copy as one text to paste into Ads Manager.
  String get text => <String>[headline, primaryText, cta].where((p) => p.trim().isNotEmpty).join('\n\n');
}

class AdTargeting {
  const AdTargeting({required this.location, required this.audience, required this.interests, required this.notes});

  factory AdTargeting.fromJson(Map<String, dynamic> json) => AdTargeting(
        location: _s(json['location']),
        audience: _s(json['audience']),
        interests: _strings(json['interests']),
        notes: _s(json['notes']),
      );

  final String location;
  final String audience;
  final List<String> interests;
  final String notes;
}

/// One part of the budget, in exact taka (worked out by the server, not by the AI).
class AdSplit {
  const AdSplit({required this.label, required this.percent, required this.amountTotal, required this.amountPerDay, required this.note});

  factory AdSplit.fromJson(Map<String, dynamic> json) => AdSplit(
        label: _s(json['label']),
        percent: _i(json['percent']),
        amountTotal: _i(json['amount_total']),
        amountPerDay: _i(json['amount_per_day']),
        note: _s(json['note']),
      );

  final String label;
  final int percent;
  final int amountTotal;
  final int amountPerDay;
  final String note;
}

/// A benchmark range from the server's config table. Always shown as an estimate.
class AdBenchmark {
  const AdBenchmark({required this.metric, required this.low, required this.high, required this.unit, required this.basis});

  factory AdBenchmark.fromJson(Map<String, dynamic> json) => AdBenchmark(
        metric: _s(json['metric']),
        low: _d(json['low']),
        high: _d(json['high']),
        unit: _s(json['unit']),
        basis: _s(json['basis']),
      );

  final String metric;
  final double low;
  final double high;
  final String unit;

  /// placeholder: a rough range written without data. measured: from real Ads Manager numbers.
  final String basis;

  String get label => switch (metric) {
        'cpm' => 'Cost of 1,000 views',
        'cpc' => 'Cost of one link click',
        'ctr' => 'Click rate',
        'cost_per_message' => 'Cost of one chat started',
        _ => metric,
      };

  String get range => unit == 'percent' ? '${_plain(low)}% to ${_plain(high)}%' : '${_plain(low)} to ${_plain(high)} taka';

  String get basisLabel => basis == 'measured' ? 'Estimate, from measured data' : 'Estimate, a rough range';
}

/// What the whole budget can be expected to bring (a range from the benchmarks, never a promise).
class AdExpectation {
  const AdExpectation({required this.unit, required this.low, required this.high});

  static AdExpectation? fromJson(Object? json) {
    if (json is! Map) return null;
    return AdExpectation(unit: _s(json['unit']), low: _i(json['low']), high: _i(json['high']));
  }

  final String unit;
  final int low;
  final int high;

  String get label {
    final what = switch (unit) {
      'conversations' => 'chats',
      'clicks' => 'link clicks',
      _ => 'views',
    };
    return 'About ${groupDigits(low)} to ${groupDigits(high)} $what';
  }
}

/// How well the shop's AI agent fits the chat ads (worked out by the server).
class AdAgentCheck {
  const AdAgentCheck({required this.channel, required this.verdict, required this.notes});

  static AdAgentCheck? fromJson(Object? json) {
    if (json is! Map) return null;
    final map = Map<String, dynamic>.from(json);
    return AdAgentCheck(channel: _s(map['channel']), verdict: _s(map['verdict']), notes: _strings(map['notes']));
  }

  final String channel;

  /// ok, tight, over, not_connected, paused, no_plan or unknown.
  final String verdict;
  final List<String> notes;

  /// True when the owner has something to do before the ads go live.
  bool get needsAction => verdict == 'not_connected' || verdict == 'paused' || verdict == 'no_plan' || verdict == 'over';
}

class AdSeason {
  const AdSeason({required this.nameEn, required this.isNow, required this.daysUntil});

  factory AdSeason.fromJson(Map<String, dynamic> json) =>
      AdSeason(nameEn: _s(json['name_en']), isNow: json['phase'] == 'now', daysUntil: _i(json['days_until']));

  final String nameEn;
  final bool isNow;
  final int daysUntil;

  String get label => isNow ? '$nameEn, on now' : '$nameEn, in about $daysUntil days';
}

/// The finished plan.
class AdPlanResult {
  const AdPlanResult({
    required this.daily,
    required this.total,
    required this.days,
    required this.summary,
    required this.day1,
    required this.days2To7,
    required this.day7Plus,
    required this.copies,
    required this.targeting,
    required this.split,
    required this.advantagePlus,
    required this.pixel,
    required this.reels,
    required this.watchOut,
    required this.benchmarks,
    required this.expectation,
    required this.agent,
    required this.seasons,
    required this.packVersion,
    required this.packAsOf,
  });

  factory AdPlanResult.fromJson(Map<String, dynamic> json) {
    final budget = _map(json['budget']);
    final checklist = _map(json['checklist']);
    final guidance = _map(json['guidance']);
    final pack = _map(json['pack']);
    List<AdStep> steps(Object? raw) => _maps(raw).map(AdStep.fromJson).toList();
    return AdPlanResult(
      daily: _i(budget['daily']),
      total: _i(budget['total']),
      days: _i(budget['days']),
      summary: _s(json['summary']),
      day1: steps(checklist['day1']),
      days2To7: steps(checklist['days2_7']),
      day7Plus: steps(checklist['day7_plus']),
      copies: _maps(json['ad_copies']).map(AdCopyText.fromJson).toList(),
      targeting: AdTargeting.fromJson(_map(json['targeting'])),
      split: _maps(json['budget_split']).map(AdSplit.fromJson).toList(),
      advantagePlus: _s(guidance['advantage_plus']),
      pixel: _s(guidance['pixel']),
      reels: _s(guidance['reels']),
      watchOut: _strings(json['watch_out']),
      benchmarks: _maps(json['benchmarks']).map(AdBenchmark.fromJson).toList(),
      expectation: AdExpectation.fromJson(json['expectation']),
      agent: AdAgentCheck.fromJson(json['agent']),
      seasons: _maps(json['seasons']).map(AdSeason.fromJson).toList(),
      packVersion: _i(pack['version']),
      packAsOf: _s(pack['as_of']),
    );
  }

  final int daily;
  final int total;
  final int days;
  final String summary;
  final List<AdStep> day1;
  final List<AdStep> days2To7;
  final List<AdStep> day7Plus;
  final List<AdCopyText> copies;
  final AdTargeting targeting;
  final List<AdSplit> split;
  final String advantagePlus;
  final String pixel;
  final String reels;
  final List<String> watchOut;
  final List<AdBenchmark> benchmarks;
  final AdExpectation? expectation;
  final AdAgentCheck? agent;
  final List<AdSeason> seasons;
  final int packVersion;
  final String packAsOf;

  /// The whole plan as one text to copy or share.
  String asText(String title) {
    final out = StringBuffer()
      ..writeln('Ad plan: $title')
      ..writeln()
      ..writeln(summary)
      ..writeln()
      ..writeln('Budget: ${taka(daily)} a day, ${taka(total)} in total, $days days');
    for (final part in split) {
      out.writeln('- ${part.label}: ${taka(part.amountTotal)} (${part.percent}%)${part.note.isEmpty ? '' : ', ${part.note}'}');
    }
    void group(String heading, List<AdStep> steps) {
      if (steps.isEmpty) return;
      out
        ..writeln()
        ..writeln(heading);
      for (var i = 0; i < steps.length; i++) {
        out.writeln('${i + 1}. ${steps[i].title}: ${steps[i].detail}');
      }
    }

    group('Day 1: set up', day1);
    group('Days 2 to 7: learn', days2To7);
    group('Day 7 onward: read and scale', day7Plus);
    for (var i = 0; i < copies.length; i++) {
      out
        ..writeln()
        ..writeln('Ad copy ${i + 1} (${copies[i].angle})')
        ..writeln(copies[i].text);
    }
    out
      ..writeln()
      ..writeln('Targeting')
      ..writeln('Where: ${targeting.location}')
      ..writeln('Who: ${targeting.audience}');
    if (targeting.interests.isNotEmpty) out.writeln('Interests: ${targeting.interests.join(', ')}');
    if (targeting.notes.isNotEmpty) out.writeln(targeting.notes);
    out
      ..writeln()
      ..writeln('Advantage+: $advantagePlus')
      ..writeln('Pixel: $pixel')
      ..writeln('Reels: $reels');
    if (watchOut.isNotEmpty) {
      out
        ..writeln()
        ..writeln('Watch out');
      for (final w in watchOut) {
        out.writeln('- $w');
      }
    }
    return out.toString().trimRight();
  }
}

/// One plan: running, done or failed.
class AdPlan {
  const AdPlan({
    required this.id,
    required this.title,
    required this.goal,
    required this.language,
    required this.status,
    this.error,
    this.createdAt,
    this.result,
  });

  /// A row of ad_plans.
  factory AdPlan.fromRow(Map<String, dynamic> row) {
    final result = row['result'];
    final created = row['created_at'];
    return AdPlan(
      id: _s(row['id']),
      title: _s(row['title']),
      goal: _s(row['goal']),
      language: _s(row['language']),
      status: _s(row['status']),
      error: row['error'] is String ? row['error'] as String : null,
      createdAt: created is String ? DateTime.tryParse(created)?.toLocal() : null,
      result: result is Map ? AdPlanResult.fromJson(Map<String, dynamic>.from(result)) : null,
    );
  }

  /// The columns the app reads.
  static const String columns = 'id, title, goal, language, status, error, created_at, result';

  final String id;
  final String title;
  final String goal;
  final String language;
  final String status;
  final String? error;
  final DateTime? createdAt;
  final AdPlanResult? result;

  bool get isRunning => status == 'running';
  bool get isDone => status == 'done' && result != null;
  bool get isFailed => status == 'failed';

  /// What to tell the owner when the plan could not be made. A failed plan keeps no credit.
  String get failureMessage => switch (error) {
        'timeout' => 'The plan took too long to write. No credit was used. Try again.',
        'unsafe' => 'The AI could not write a plan that passed the checks. No credit was used. Try again, or change the product details.',
        'ai_failed' => 'The AI service did not answer. No credit was used. Try again.',
        _ => 'The plan could not be made. No credit was used. Try again.',
      };
}
