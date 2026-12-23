/// Models for the Admin screens (the operator's tools). Everything here comes from the `admin` Edge
/// Function, which only answers users listed in the admins table.
class AdminException implements Exception {
  AdminException(this.message);

  /// A text the operator can read.
  final String message;

  @override
  String toString() => message;
}

int _whole(Object? v) => (v as num?)?.toInt() ?? 0;
String _text(Object? v) => v is String ? v : '';
String? _textOrNull(Object? v) => v is String && v.isNotEmpty ? v : null;
DateTime? _time(Object? v) => v is String ? DateTime.tryParse(v) : null;

class AdminOverview {
  const AdminOverview({
    required this.pendingPayments,
    required this.openAppeals,
    required this.shops,
    required this.shopsWithPlan,
    required this.runs24h,
    required this.runErrors24h,
  });

  final int pendingPayments;
  final int openAppeals;
  final int shops;
  final int shopsWithPlan;
  final int runs24h;
  final int runErrors24h;

  factory AdminOverview.fromJson(Map<String, dynamic> json) => AdminOverview(
        pendingPayments: _whole(json['pendingPayments']),
        openAppeals: _whole(json['openAppeals']),
        shops: _whole(json['shops']),
        shopsWithPlan: _whole(json['shopsWithPlan']),
        runs24h: _whole(json['runs24h']),
        runErrors24h: _whole(json['runErrors24h']),
      );
}

class AdminPayment {
  const AdminPayment({
    required this.id,
    required this.shopName,
    required this.kind,
    required this.productName,
    required this.amountBdt,
    required this.trxId,
    required this.senderPhone,
    required this.status,
    required this.verifiedBy,
    required this.note,
    required this.createdAt,
  });

  final String id;
  final String shopName;
  final String kind;
  final String productName;
  final int amountBdt;
  final String trxId;
  final String senderPhone;

  /// pending, approved or rejected.
  final String status;
  final String? verifiedBy;

  /// Why an automatic match did not happen, or the reason of a rejection.
  final String? note;
  final DateTime? createdAt;

  factory AdminPayment.fromJson(Map<String, dynamic> json) => AdminPayment(
        id: _text(json['id']),
        shopName: _text(json['shopName']),
        kind: _text(json['kind']),
        productName: _text(json['productName']),
        amountBdt: _whole(json['amountBdt']),
        trxId: _text(json['trxId']),
        senderPhone: _text(json['senderPhone']),
        status: _text(json['status']),
        verifiedBy: _textOrNull(json['verifiedBy']),
        note: _textOrNull(json['note']),
        createdAt: _time(json['createdAt']),
      );
}

class AdminShopRow {
  const AdminShopRow({
    required this.shopId,
    required this.shopName,
    required this.ownerEmail,
    required this.planId,
    required this.planExpiresAt,
    required this.aiState,
  });

  final String shopId;
  final String shopName;
  final String? ownerEmail;
  final String? planId;
  final DateTime? planExpiresAt;
  final String aiState;

  factory AdminShopRow.fromJson(Map<String, dynamic> json) => AdminShopRow(
        shopId: _text(json['shopId']),
        shopName: _text(json['shopName']),
        ownerEmail: _textOrNull(json['ownerEmail']),
        planId: _textOrNull(json['planId']),
        planExpiresAt: _time(json['planExpiresAt']),
        aiState: _text(json['aiState']),
      );
}

class AdminUsageDay {
  const AdminUsageDay({required this.day, required this.aiReplies, required this.creditReplies});

  final String day;
  final int aiReplies;
  final int creditReplies;
}

class AdminGrant {
  const AdminGrant({required this.kind, required this.planId, required this.endsAt, required this.note, required this.createdAt});

  final String kind;
  final String? planId;
  final DateTime? endsAt;
  final String? note;
  final DateTime? createdAt;
}

class AdminShopDetail {
  const AdminShopDetail({
    required this.shopId,
    required this.shopName,
    required this.ownerEmail,
    required this.planId,
    required this.planName,
    required this.planExpiresAt,
    required this.aiState,
    required this.extraMessages,
    required this.usage,
    required this.grants,
    required this.payments,
  });

  final String shopId;
  final String shopName;
  final String? ownerEmail;
  final String? planId;
  final String? planName;
  final DateTime? planExpiresAt;
  final String aiState;
  final int extraMessages;
  final List<AdminUsageDay> usage;
  final List<AdminGrant> grants;
  final List<AdminPayment> payments;

  factory AdminShopDetail.fromJson(Map<String, dynamic> json) {
    final billing = json['billing'] is Map ? Map<String, dynamic>.from(json['billing'] as Map) : <String, dynamic>{};
    List<Map<String, dynamic>> rows(Object? v) =>
        v is List ? <Map<String, dynamic>>[for (final r in v) if (r is Map) Map<String, dynamic>.from(r)] : <Map<String, dynamic>>[];
    return AdminShopDetail(
      shopId: _text(billing['shopId']),
      shopName: _text(billing['shopName']),
      ownerEmail: _textOrNull(json['ownerEmail']),
      planId: _textOrNull(billing['planId']),
      planName: _textOrNull(billing['planName']),
      planExpiresAt: _time(billing['planExpiresAt']),
      aiState: _text(billing['aiState']),
      extraMessages: _whole(billing['extraMessages']),
      usage: <AdminUsageDay>[
        for (final r in rows(json['usage']))
          AdminUsageDay(day: _text(r['day']), aiReplies: _whole(r['aiReplies']), creditReplies: _whole(r['creditReplies'])),
      ],
      grants: <AdminGrant>[
        for (final r in rows(json['grants']))
          AdminGrant(
            kind: _text(r['kind']),
            planId: _textOrNull(r['planId']),
            endsAt: _time(r['endsAt']),
            note: _textOrNull(r['note']),
            createdAt: _time(r['createdAt']),
          ),
      ],
      payments: <AdminPayment>[for (final r in rows(json['payments'])) AdminPayment.fromJson(r)],
    );
  }
}

class AdminPlan {
  const AdminPlan({
    required this.id,
    required this.name,
    required this.aiRepliesPerDay,
    required this.channels,
    required this.contentCreditsPerMonth,
    required this.adPlansPerMonth,
    required this.priceBdt,
    required this.isActive,
  });

  final String id;
  final String name;
  final int aiRepliesPerDay;
  final int channels;
  final int contentCreditsPerMonth;
  final int adPlansPerMonth;
  final int priceBdt;
  final bool isActive;

  factory AdminPlan.fromJson(Map<String, dynamic> json) => AdminPlan(
        id: _text(json['id']),
        name: _text(json['name']),
        aiRepliesPerDay: _whole(json['aiRepliesPerDay']),
        channels: _whole(json['channels']),
        contentCreditsPerMonth: _whole(json['contentCreditsPerMonth']),
        adPlansPerMonth: _whole(json['adPlansPerMonth']),
        priceBdt: _whole(json['priceBdt']),
        isActive: json['isActive'] == true,
      );
}

class AdminPack {
  const AdminPack({required this.id, required this.name, required this.replies, required this.priceBdt, required this.isActive});

  final String id;
  final String name;
  final int replies;
  final int priceBdt;
  final bool isActive;

  factory AdminPack.fromJson(Map<String, dynamic> json) => AdminPack(
        id: _text(json['id']),
        name: _text(json['name']),
        replies: _whole(json['replies']),
        priceBdt: _whole(json['priceBdt']),
        isActive: json['isActive'] == true,
      );
}

class AdminBillingSettings {
  const AdminBillingSettings({
    required this.enabled,
    required this.bkashNumber,
    required this.bkashKind,
    required this.instructions,
    required this.periodDays,
    required this.graceDays,
    required this.remindDays,
    required this.submitsPerDay,
    required this.maxPending,
    required this.receiptMaxAgeDays,
    required this.autoApprove,
  });

  final bool enabled;
  final String bkashNumber;
  final String bkashKind;
  final String instructions;
  final int periodDays;
  final int graceDays;
  final int remindDays;
  final int submitsPerDay;
  final int maxPending;
  final int receiptMaxAgeDays;
  final bool autoApprove;

  factory AdminBillingSettings.fromJson(Map<String, dynamic> json) => AdminBillingSettings(
        enabled: json['enabled'] == true,
        bkashNumber: _text(json['bkashNumber']),
        bkashKind: _text(json['bkashKind']).isEmpty ? 'send_money' : _text(json['bkashKind']),
        instructions: _text(json['instructions']),
        periodDays: _whole(json['periodDays']),
        graceDays: _whole(json['graceDays']),
        remindDays: _whole(json['remindDays']),
        submitsPerDay: _whole(json['submitsPerDay']),
        maxPending: _whole(json['maxPending']),
        receiptMaxAgeDays: _whole(json['receiptMaxAgeDays']),
        autoApprove: json['autoApprove'] == true,
      );
}

class AdminPlansData {
  const AdminPlansData({required this.plans, required this.packs, required this.settings});

  final List<AdminPlan> plans;
  final List<AdminPack> packs;
  final AdminBillingSettings settings;
}

class AdminAppeal {
  const AdminAppeal({
    required this.id,
    required this.createdAt,
    required this.source,
    required this.verified,
    required this.status,
    required this.message,
    required this.contact,
  });

  final String id;
  final DateTime? createdAt;

  /// shop (an owner reported) or customer (the number was proved with an SMS code).
  final String source;
  final bool verified;
  final String status;
  final String message;
  final String? contact;

  factory AdminAppeal.fromJson(Map<String, dynamic> json) => AdminAppeal(
        id: _text(json['id']),
        createdAt: _time(json['createdAt']),
        source: _text(json['source']),
        verified: json['verified'] == true,
        status: _text(json['status']),
        message: _text(json['message']),
        contact: _textOrNull(json['contact']),
      );
}

/// One AI turn: which tools ran, which checks failed, how many tokens. Never the words that were said.
class AdminRun {
  const AdminRun({
    required this.id,
    required this.shopId,
    required this.channel,
    required this.model,
    required this.status,
    required this.llmCalls,
    required this.inputTokens,
    required this.outputTokens,
    required this.tools,
    required this.guardFailures,
    required this.latencyMs,
    required this.createdAt,
  });

  final String id;
  final String shopId;
  final String channel;
  final String? model;
  final String status;
  final int llmCalls;
  final int inputTokens;
  final int outputTokens;
  final List<String> tools;
  final List<String> guardFailures;
  final int? latencyMs;
  final DateTime? createdAt;

  factory AdminRun.fromJson(Map<String, dynamic> json) {
    List<String> names(Object? v) => v is List ? <String>[for (final x in v) if (x is String) x] : <String>[];
    return AdminRun(
      id: _text(json['id']),
      shopId: _text(json['shopId']),
      channel: _text(json['channel']),
      model: _textOrNull(json['model']),
      status: _text(json['status']),
      llmCalls: _whole(json['llmCalls']),
      inputTokens: _whole(json['inputTokens']),
      outputTokens: _whole(json['outputTokens']),
      tools: names(json['tools']),
      guardFailures: names(json['guardFailures']),
      latencyMs: json['latencyMs'] is num ? (json['latencyMs'] as num).toInt() : null,
      createdAt: _time(json['createdAt']),
    );
  }
}

class AdminTrace {
  const AdminTrace({required this.runs, required this.summary});

  final List<AdminRun> runs;

  /// Status -> number of runs in the last 24 hours.
  final Map<String, int> summary;
}

class AdminSeason {
  const AdminSeason({required this.key, required this.nameEn, required this.kind, required this.dateAdjustDays, required this.active});

  final String key;
  final String nameEn;
  final String kind;
  final int dateAdjustDays;
  final bool active;
}

class AdminBenchmark {
  const AdminBenchmark({
    required this.metric,
    required this.category,
    required this.low,
    required this.high,
    required this.unit,
    required this.basis,
    required this.note,
  });

  final String metric;
  final String category;
  final double low;
  final double high;
  final String unit;
  final String basis;
  final String note;
}

class AdminKnowledgePack {
  const AdminKnowledgePack({required this.version, required this.asOf, required this.sections, required this.sourceNote});

  final int version;
  final String asOf;
  final Map<String, String> sections;
  final String sourceNote;
}

class AdminConfig {
  const AdminConfig({required this.seasons, required this.benchmarks, required this.pack});

  final List<AdminSeason> seasons;
  final List<AdminBenchmark> benchmarks;
  final AdminKnowledgePack? pack;
}

/// One thing that is wrong right now, as the watchdog reports it.
class AdminProblem {
  const AdminProblem({required this.code, required this.critical, required this.count, required this.detail});

  final String code;
  final bool critical;
  final int count;
  final String detail;

  factory AdminProblem.fromJson(Map<String, dynamic> json) => AdminProblem(
        code: _text(json['code']),
        critical: json['severity'] == 'critical',
        count: _whole(json['count']),
        detail: _text(json['detail']),
      );
}

/// The System health screen. Counts only, no customer data.
class AdminHealth {
  const AdminHealth({
    required this.checkedAt,
    required this.problems,
    required this.parts,
    required this.lastBackupOk,
    required this.lastBackupAt,
    required this.usage,
  });

  final DateTime? checkedAt;

  /// Null when the checks could not run. That is not the same as an empty list.
  final List<AdminProblem>? problems;

  /// Part of the system (channels, queue, ...) to its counts.
  final Map<String, Map<String, int>> parts;

  /// Null when no backup was ever recorded.
  final bool? lastBackupOk;
  final DateTime? lastBackupAt;

  /// Tokens in the last 24 hours by short shop reference, most first.
  final Map<String, int> usage;

  factory AdminHealth.fromJson(Map<String, dynamic> json) {
    final snapshot = json['snapshot'] is Map ? Map<String, dynamic>.from(json['snapshot'] as Map) : <String, dynamic>{};
    final backup = snapshot['backup'] is Map ? snapshot['backup'] as Map : const <String, dynamic>{};
    final problems = json['problems'];
    final usage = snapshot['usage'];
    return AdminHealth(
      checkedAt: _time(json['checkedAt']),
      problems: problems is List
          ? <AdminProblem>[for (final p in problems) if (p is Map) AdminProblem.fromJson(Map<String, dynamic>.from(p))]
          : null,
      parts: <String, Map<String, int>>{
        for (final part in snapshot.entries)
          if (part.key != 'backup' && part.value is Map)
            part.key: <String, int>{for (final e in (part.value as Map).entries) '${e.key}': _whole(e.value)},
      },
      lastBackupOk: backup['last_run_ok'] is bool ? backup['last_run_ok'] as bool : null,
      lastBackupAt: _time(backup['last_success_at']),
      usage: <String, int>{
        if (usage is List)
          for (final r in usage)
            if (r is Map) _text(r['shop']): _whole(r['tokens']),
      },
    );
  }
}
