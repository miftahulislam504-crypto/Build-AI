import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FunctionException, SupabaseClient;

/// Talks to the `couriers` Edge Function: connect a courier, settings, areas, book, cancel, refresh.
/// A courier's login is sent once (connect) and never comes back.
class CourierRepository {
  CourierRepository(this._client);

  final SupabaseClient _client;

  Map<String, dynamic> _asMap(Object? data) {
    if (data is Map) return Map<String, dynamic>.from(data);
    throw CourierException('The server sent an answer the app could not read.');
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
      final response = await _client.functions.invoke('couriers', body: body);
      data = _asMap(response.data);
    } on FunctionException catch (e) {
      throw CourierException(_describe(e));
    }
    if (data['ok'] == true) return data;
    final error = data['error'];
    throw CourierException(
      error is String && error.isNotEmpty ? error : 'That did not work. Try again.',
      ambiguous: data['ambiguous'] == true,
    );
  }

  List<Map<String, dynamic>> _list(Object? value) {
    if (value is! List) return const <Map<String, dynamic>>[];
    return value.whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList();
  }

  Future<CourierDirectory> fetchDirectory() async {
    final data = await _call(<String, dynamic>{'action': 'list'});
    return CourierDirectory(
      providers: _list(data['providers']).map(CourierProviderInfo.fromJson).toList(),
      accounts: _list(data['accounts']).map(CourierAccount.fromJson).toList(),
    );
  }

  Future<ConnectOutcome> connect({
    required String provider,
    required Map<String, String> fields,
    required bool sandbox,
  }) async {
    final data = await _call(<String, dynamic>{
      'action': 'connect',
      'provider': provider,
      'fields': fields,
      'sandbox': sandbox,
    });
    return ConnectOutcome(
      account: CourierAccount.fromJson(_asMap(data['account'])),
      stores: _list(data['stores']).map(CourierStore.fromJson).toList(),
      needsStore: data['needs_store'] == true,
      message: data['message'] as String?,
    );
  }

  Future<List<CourierStore>> stores(String provider) async {
    final data = await _call(<String, dynamic>{'action': 'stores', 'provider': provider});
    return _list(data['stores']).map(CourierStore.fromJson).toList();
  }

  Future<CourierAccount> updateSettings({
    required String provider,
    String? storeId,
    String? storeName,
    int? defaultWeightGrams,
  }) async {
    final data = await _call(<String, dynamic>{
      'action': 'settings',
      'provider': provider,
      if (storeId != null) 'store_id': storeId,
      if (storeName != null) 'store_name': storeName,
      if (defaultWeightGrams != null) 'default_weight_grams': defaultWeightGrams,
    });
    return CourierAccount.fromJson(_asMap(data['account']));
  }

  Future<void> disconnect(String provider) async {
    await _call(<String, dynamic>{'action': 'disconnect', 'provider': provider});
  }

  Future<List<CourierArea>> areas({
    required String provider,
    required String level,
    int? parentId,
    String? search,
  }) async {
    final data = await _call(<String, dynamic>{
      'action': 'areas',
      'provider': provider,
      'level': level,
      if (parentId != null) 'parent_id': parentId,
      if (search != null && search.trim().isNotEmpty) 'search': search.trim(),
    });
    return _list(data['areas']).map(CourierArea.fromJson).toList();
  }

  Future<BookOutcome> book({
    required String orderId,
    required String provider,
    ParcelArea? area,
    int? weightGrams,
    int? codAmount,
    String? note,
  }) async {
    final data = await _call(<String, dynamic>{
      'action': 'book',
      'order_id': orderId,
      'provider': provider,
      if (area != null && !area.isEmpty) 'area': area.toJson(),
      if (weightGrams != null) 'weight_grams': weightGrams,
      if (codAmount != null) 'cod_amount': codAmount,
      if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
    });
    return BookOutcome(
      trackingCode: (data['tracking_code'] as String?) ?? '',
      status: data['status'] as String?,
    );
  }

  Future<CancelOutcome> cancelParcel(String orderId) async {
    final data = await _call(<String, dynamic>{'action': 'cancel', 'order_id': orderId});
    return CancelOutcome(
      cleared: data['cleared'] == true,
      message: (data['message'] as String?) ?? 'Done.',
    );
  }

  /// Asks the courier for the latest status. Returns the status text.
  Future<String?> refreshParcel(String orderId) async {
    final data = await _call(<String, dynamic>{'action': 'sync', 'order_id': orderId});
    return data['status'] as String?;
  }
}
