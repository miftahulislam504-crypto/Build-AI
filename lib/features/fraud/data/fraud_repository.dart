import 'package:build_ai/features/fraud/domain/fraud.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FunctionException, SupabaseClient;

/// Talks to the `fraud` Edge Function (manual check, report a wrong flag) and reads the network's
/// word on the shop's own customers. Nothing here ever receives more than numbers and a flag.
class FraudRepository {
  FraudRepository(this._client);

  final SupabaseClient _client;

  Map<String, dynamic> _asMap(Object? data) {
    if (data is Map) return Map<String, dynamic>.from(data);
    throw FraudException('The server sent an answer the app could not read.');
  }

  String _describe(FunctionException error) {
    final details = error.details;
    if (details is Map && details['error'] is String) return details['error'] as String;
    if (error.status == 401) return 'Your session has ended. Sign in again.';
    return 'The server is not reachable right now. Try again.';
  }

  /// Calls an action that answers {ok: true, ...} or {ok: false, error}.
  Future<Map<String, dynamic>> _call(Map<String, dynamic> body) async {
    final Map<String, dynamic> data;
    try {
      final response = await _client.functions.invoke('fraud', body: body);
      data = _asMap(response.data);
    } on FunctionException catch (e) {
      throw FraudException(_describe(e));
    }
    if (data['ok'] == true) return data;
    final error = data['error'];
    throw FraudException(error is String && error.isNotEmpty ? error : 'That did not work. Try again.');
  }

  Future<FraudStatus> status() async {
    return FraudStatus.fromJson(await _call(<String, dynamic>{'action': 'status'}));
  }

  /// Checks one number. Uses one of the shop's daily lookups.
  Future<FraudCheck> check(String phone) async {
    final data = await _call(<String, dynamic>{'action': 'check', 'phone': phone});
    return FraudCheck.fromJson(_asMap(data['check']));
  }

  /// Reports a wrong flag, or passes on a customer's complaint. The server keeps only a hash.
  Future<void> appeal({required String phone, required String message, String? contact}) async {
    await _call(<String, dynamic>{
      'action': 'appeal',
      'phone': phone,
      'message': message,
      if (contact != null && contact.trim().isNotEmpty) 'contact': contact.trim(),
    });
  }

  /// The shop's customers that the network has something on, by customer id. An empty map when the
  /// network cannot be reached: My Customers must keep working without it.
  Future<Map<String, NetworkInfo>> customerFlags(String shopId) async {
    try {
      final rows = await _client.rpc('customer_network_flags', params: <String, dynamic>{'p_shop_id': shopId});
      if (rows is! List) return const <String, NetworkInfo>{};
      final out = <String, NetworkInfo>{};
      for (final row in rows) {
        if (row is! Map) continue;
        final info = NetworkInfo.fromJson(Map<String, dynamic>.from(row));
        out[info.customerId] = info;
      }
      return out;
    } catch (_) {
      return const <String, NetworkInfo>{};
    }
  }
}
