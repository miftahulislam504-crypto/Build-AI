import 'package:build_ai/features/ad_plan/domain/ad_plan.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FunctionException, SupabaseClient;

/// Talks to the `ad-plan` Edge Function (credits, starting a plan) and reads the owner's plans straight from
/// ad_plans (row level security: only the shop's own).
class AdPlanRepository {
  AdPlanRepository(this._client);

  final SupabaseClient _client;

  Map<String, dynamic> _asMap(Object? data) {
    if (data is Map) return Map<String, dynamic>.from(data);
    throw AdPlanException('The server sent an answer the app could not read.');
  }

  String _describe(FunctionException error) {
    final details = error.details;
    if (details is Map && details['error'] is String) return details['error'] as String;
    if (error.status == 401) return 'Your session has ended. Sign in again.';
    return 'The server is not reachable right now. Try again.';
  }

  /// Calls an action that answers {ok: true, ...}. A refusal {ok: false, code, error} becomes an [AdPlanException].
  Future<Map<String, dynamic>> _call(Map<String, dynamic> body) async {
    final Map<String, dynamic> data;
    try {
      final response = await _client.functions.invoke('ad-plan', body: body);
      data = _asMap(response.data);
    } on FunctionException catch (e) {
      throw AdPlanException(_describe(e));
    }
    if (data['ok'] == true) return data;
    final error = data['error'];
    throw AdPlanException(
      error is String && error.isNotEmpty ? error : 'That did not work. Try again.',
      limitReached: data['code'] == 'limit',
      busy: data['code'] == 'busy',
    );
  }

  Future<AdPlanStatus> status() async {
    return AdPlanStatus.fromJson(await _call(<String, dynamic>{'action': 'status'}));
  }

  /// Starts a plan. Takes one ad plan credit; the plan is written after this returns. Returns the plan's id.
  Future<String> start(Map<String, dynamic> request) async {
    final data = await _call(<String, dynamic>{'action': 'start', ...request});
    final id = data['id'];
    if (id is! String || id.isEmpty) throw AdPlanException('The server sent an answer the app could not read.');
    return id;
  }

  Future<AdPlan?> get(String id) async {
    final row = await _client.from('ad_plans').select(AdPlan.columns).eq('id', id).maybeSingle();
    return row == null ? null : AdPlan.fromRow(Map<String, dynamic>.from(row));
  }

  Future<List<AdPlan>> history(String shopId, {int limit = 50}) async {
    final rows = await _client
        .from('ad_plans')
        .select(AdPlan.columns)
        .eq('shop_id', shopId)
        .order('created_at', ascending: false)
        .limit(limit);
    return (rows as List).whereType<Map>().map((r) => AdPlan.fromRow(Map<String, dynamic>.from(r))).toList();
  }

  /// Removes a finished plan from the history. The credit it used is not given back.
  Future<void> delete(String id) async {
    await _client.from('ad_plans').delete().eq('id', id);
  }
}
