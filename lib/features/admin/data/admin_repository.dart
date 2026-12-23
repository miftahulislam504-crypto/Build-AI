import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FunctionException, SupabaseClient;

/// Talks to the `admin` Edge Function. Every call is checked on the server against the admins table;
/// the screens only hide what the server would refuse anyway.
class AdminRepository {
  AdminRepository(this._client);

  final SupabaseClient _client;

  Future<Map<String, dynamic>> _call(Map<String, dynamic> body) async {
    final Map<String, dynamic> data;
    try {
      final response = await _client.functions.invoke('admin', body: body);
      final raw = response.data;
      if (raw is! Map) throw AdminException('The server sent an answer the app could not read.');
      data = Map<String, dynamic>.from(raw);
    } on FunctionException catch (e) {
      final details = e.details;
      if (details is Map && details['message'] is String) throw AdminException(details['message'] as String);
      if (e.status == 403) throw AdminException('This account is not an admin.');
      if (e.status == 401) throw AdminException('Your session has ended. Sign in again.');
      throw AdminException('The server is not reachable right now. Try again.');
    }
    if (data['ok'] == true) return data;
    final message = data['message'];
    throw AdminException(message is String && message.isNotEmpty ? message : 'That did not work. Try again.');
  }

  List<Map<String, dynamic>> _rows(Object? v) {
    if (v is! List) return <Map<String, dynamic>>[];
    return <Map<String, dynamic>>[for (final r in v) if (r is Map) Map<String, dynamic>.from(r)];
  }

  Future<AdminOverview> overview() async {
    final data = await _call(<String, dynamic>{'action': 'overview'});
    return AdminOverview.fromJson(Map<String, dynamic>.from(data['overview'] as Map));
  }

  Future<AdminHealth> health() async {
    final data = await _call(<String, dynamic>{'action': 'ops'});
    return AdminHealth.fromJson(Map<String, dynamic>.from(data['ops'] as Map));
  }

  // ---- payments ----

  Future<List<AdminPayment>> payments(String status) async {
    final data = await _call(<String, dynamic>{'action': 'payments', 'status': status});
    return <AdminPayment>[for (final r in _rows(data['payments'])) AdminPayment.fromJson(r)];
  }

  Future<void> approvePayment(String id) => _call(<String, dynamic>{'action': 'payment_approve', 'id': id});

  Future<void> rejectPayment(String id, String reason) =>
      _call(<String, dynamic>{'action': 'payment_reject', 'id': id, 'reason': reason});

  // ---- shops ----

  Future<List<AdminShopRow>> shops(String query) async {
    final data = await _call(<String, dynamic>{'action': 'shops', 'query': query});
    return <AdminShopRow>[for (final r in _rows(data['shops'])) AdminShopRow.fromJson(r)];
  }

  Future<AdminShopDetail> shop(String shopId) async {
    final data = await _call(<String, dynamic>{'action': 'shop', 'shop_id': shopId});
    return AdminShopDetail.fromJson(Map<String, dynamic>.from(data['shop'] as Map));
  }

  Future<void> grantPlan({required String shopId, required String planId, required int days, String? note}) {
    return _call(<String, dynamic>{
      'action': 'grant_plan',
      'shop_id': shopId,
      'plan_id': planId,
      'days': days,
      if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
    });
  }

  Future<void> endPlan(String shopId, {String? note}) {
    return _call(<String, dynamic>{
      'action': 'end_plan',
      'shop_id': shopId,
      if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
    });
  }

  Future<void> addCredits({required String shopId, required int delta, required String note}) {
    return _call(<String, dynamic>{'action': 'credits', 'shop_id': shopId, 'delta': delta, 'note': note.trim()});
  }

  // ---- plans, packs, billing settings ----

  Future<AdminPlansData> plans() async {
    final data = await _call(<String, dynamic>{'action': 'plans'});
    return AdminPlansData(
      plans: <AdminPlan>[for (final r in _rows(data['plans'])) AdminPlan.fromJson(r)],
      packs: <AdminPack>[for (final r in _rows(data['packs'])) AdminPack.fromJson(r)],
      settings: AdminBillingSettings.fromJson(Map<String, dynamic>.from(data['settings'] as Map)),
    );
  }

  Future<void> updatePlan(String id, Map<String, dynamic> fields) =>
      _call(<String, dynamic>{'action': 'plan_update', 'id': id, ...fields});

  Future<void> updatePack(String id, Map<String, dynamic> fields) =>
      _call(<String, dynamic>{'action': 'pack_update', 'id': id, ...fields});

  Future<void> updateSettings(Map<String, dynamic> fields) =>
      _call(<String, dynamic>{'action': 'settings_update', ...fields});

  // ---- fraud network ----

  Future<List<AdminAppeal>> appeals(String status) async {
    final data = await _call(<String, dynamic>{'action': 'appeals', 'status': status});
    return <AdminAppeal>[for (final r in _rows(data['appeals'])) AdminAppeal.fromJson(r)];
  }

  Future<void> resolveAppeal(String id, {required String status, String? note}) {
    return _call(<String, dynamic>{
      'action': 'appeal_resolve',
      'id': id,
      'status': status,
      if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
    });
  }

  /// The totals the network holds for a number (numbers only).
  Future<Map<String, dynamic>> fraudCheck(String phone) async {
    final data = await _call(<String, dynamic>{'action': 'fraud_check', 'phone': phone});
    return data['check'] is Map ? Map<String, dynamic>.from(data['check'] as Map) : <String, dynamic>{};
  }

  Future<bool> fraudClear(String phone) async {
    final data = await _call(<String, dynamic>{'action': 'fraud_clear', 'phone': phone, 'confirm': true});
    return data['cleared'] == true;
  }

  // ---- AI trace ----

  Future<AdminTrace> trace({String? status}) async {
    final data = await _call(<String, dynamic>{'action': 'ai_runs', if (status != null) 'status': status});
    final summary = <String, int>{};
    for (final r in _rows(data['summary'])) {
      summary['${r['status']}'] = (r['count'] as num?)?.toInt() ?? 0;
    }
    return AdminTrace(runs: <AdminRun>[for (final r in _rows(data['runs'])) AdminRun.fromJson(r)], summary: summary);
  }

  // ---- config ----

  Future<AdminConfig> config() async {
    final data = await _call(<String, dynamic>{'action': 'config'});
    final pack = data['pack'];
    return AdminConfig(
      seasons: <AdminSeason>[
        for (final r in _rows(data['seasons']))
          AdminSeason(
            key: '${r['key']}',
            nameEn: '${r['nameEn']}',
            kind: '${r['kind']}',
            dateAdjustDays: (r['dateAdjustDays'] as num?)?.toInt() ?? 0,
            active: r['active'] == true,
          ),
      ],
      benchmarks: <AdminBenchmark>[
        for (final r in _rows(data['benchmarks']))
          AdminBenchmark(
            metric: '${r['metric']}',
            category: '${r['category']}',
            low: (r['low'] as num?)?.toDouble() ?? 0,
            high: (r['high'] as num?)?.toDouble() ?? 0,
            unit: '${r['unit']}',
            basis: '${r['basis']}',
            note: '${r['note'] ?? ''}',
          ),
      ],
      pack: pack is Map
          ? AdminKnowledgePack(
              version: (pack['version'] as num?)?.toInt() ?? 0,
              asOf: '${pack['asOf']}',
              sections: <String, String>{
                if (pack['sections'] is Map)
                  for (final e in (pack['sections'] as Map).entries)
                    if (e.value is String) '${e.key}': e.value as String,
              },
              sourceNote: '${pack['sourceNote'] ?? ''}',
            )
          : null,
    );
  }

  Future<void> adjustSeason(String key, int days) => _call(<String, dynamic>{'action': 'season_adjust', 'key': key, 'days': days});

  Future<void> updateBenchmark(AdminBenchmark row) {
    return _call(<String, dynamic>{
      'action': 'benchmark_update',
      'metric': row.metric,
      'category': row.category,
      'low': row.low,
      'high': row.high,
      'basis': row.basis,
      'note': row.note,
    });
  }

  Future<int> publishPack(Map<String, String> sections, String sourceNote) async {
    final data = await _call(<String, dynamic>{
      'action': 'pack_publish',
      'sections': sections,
      if (sourceNote.trim().isNotEmpty) 'source_note': sourceNote.trim(),
    });
    return (data['version'] as num?)?.toInt() ?? 0;
  }
}
