import 'package:build_ai/features/analytics/domain/analytics.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show SupabaseClient;

class AnalyticsRepository {
  AnalyticsRepository(this._client);

  final SupabaseClient _client;

  /// One row per day from [from] to [to] (yyyy-mm-dd, Asia/Dhaka), quiet days included.
  Future<List<DailyStat>> daily(String shopId, {required String from, required String to}) async {
    final rows = await _client.rpc<List<dynamic>>(
      'analytics_daily',
      params: <String, dynamic>{'p_shop_id': shopId, 'p_from': from, 'p_to': to},
    );
    return rows.map<DailyStat>((r) => DailyStat.fromJson(Map<String, dynamic>.from(r as Map))).toList();
  }
}
